// Software drawing into surfaces (the page, and one per <canvas>): rectangles, anti-aliased polygons and TrueType text.
#pragma once
#define STB_TRUETYPE_IMPLEMENTATION
#include "vendor/stb/stb_truetype.h"
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#define STBI_ONLY_JPEG
#define STBI_ONLY_BMP
#define STBI_ONLY_GIF
#define STBI_MAX_DIMENSIONS 12000
#include "vendor/stb/stb_image.h"
#include <cmath>
#include <cstdint>
#include <fstream>
#include <map>
#include <string>
#include <unordered_map>
#include <vector>
#include <algorithm>

namespace gfx {
struct Box { int x0, y0, x1, y1; };
struct Surf { int w = 0, h = 0; std::vector<uint32_t> px; std::vector<Box> clips;      // pixels are premultiplied ARGB
    void size(int nw, int nh) { w = nw; h = nh; px.assign((size_t)w * h, 0); clips.clear(); }
    Box clip() const { return clips.empty() ? Box{0, 0, w, h} : clips.back(); } };

static inline uint32_t mul(uint32_t c, uint32_t a) {      // every channel of c times a/255
    uint32_t rb = (c & 0x00FF00FF) * a + 0x00800080, ag = ((c >> 8) & 0x00FF00FF) * a + 0x00800080;
    rb = ((rb + ((rb >> 8) & 0x00FF00FF)) >> 8) & 0x00FF00FF; ag = (ag + ((ag >> 8) & 0x00FF00FF)) & 0xFF00FF00; return rb | ag; }
static inline void over(uint32_t& d, uint32_t s) { uint32_t a = s >> 24; if (a == 255) d = s; else if (a) d = s + mul(d, 255 - a); }
static inline uint32_t prem(uint32_t rgba) { uint32_t a = rgba & 255, c = (a << 24) | (rgba >> 8); return a == 255 ? c : (mul(c | 0xFF000000u, a) & 0x00FFFFFF) | (a << 24); }

static void clipPush(Surf& s, double x, double y, double w, double h) { Box c = s.clip(); Box n{std::max(c.x0, (int)std::floor(x + .5)), std::max(c.y0, (int)std::floor(y + .5)), std::min(c.x1, (int)std::floor(x + w + .5)), std::min(c.y1, (int)std::floor(y + h + .5))}; if (n.x1 < n.x0) n.x1 = n.x0; if (n.y1 < n.y0) n.y1 = n.y0; s.clips.push_back(n); }

static void rect(Surf& s, double x, double y, double w, double h, uint32_t rgba) {
    if (!(rgba & 255) || w <= 0 || h <= 0) return; Box c = s.clip();
    int x0 = (int)std::floor(x + .5), y0 = (int)std::floor(y + .5), x1 = (int)std::floor(x + w + .5), y1 = (int)std::floor(y + h + .5); if (x1 <= x0) x1 = x0 + 1; if (y1 <= y0) y1 = y0 + 1;
    x0 = std::max(x0, c.x0); y0 = std::max(y0, c.y0); x1 = std::min(x1, c.x1); y1 = std::min(y1, c.y1); uint32_t p = prem(rgba);
    for (int j = y0; j < y1; j++) { uint32_t* d = &s.px[(size_t)j * s.w + x0]; if ((p >> 24) == 255) std::fill(d, d + std::max(0, x1 - x0), p); else for (int i = x0; i < x1; i++, d++) over(*d, p); }
}
static void clear(Surf& s, double x, double y, double w, double h) { int x0 = std::max(0, (int)std::floor(x)), y0 = std::max(0, (int)std::floor(y)), x1 = std::min(s.w, (int)std::ceil(x + w)), y1 = std::min(s.h, (int)std::ceil(y + h)); for (int j = y0; j < y1; j++) if (x1 > x0) std::fill(&s.px[(size_t)j * s.w + x0], &s.px[(size_t)j * s.w + x1], 0u); }

static void poly(Surf& s, const std::vector<double>& p, uint32_t rgba) {
    size_t n = p.size() / 2; if (n < 3 || !(rgba & 255)) return; Box c = s.clip();
    double minx = 1e18, miny = 1e18, maxx = -1e18, maxy = -1e18; for (size_t i = 0; i < n; i++) { minx = std::min(minx, p[i * 2]); maxx = std::max(maxx, p[i * 2]); miny = std::min(miny, p[i * 2 + 1]); maxy = std::max(maxy, p[i * 2 + 1]); }
    int x0 = std::max(c.x0, (int)std::floor(minx)), x1 = std::min(c.x1, (int)std::ceil(maxx)), y0 = std::max(c.y0, (int)std::floor(miny)), y1 = std::min(c.y1, (int)std::ceil(maxy)); if (x1 <= x0 || y1 <= y0) return;
    static std::vector<float> cov; static std::vector<std::pair<double, int>> xs; uint32_t col = prem(rgba);
    for (int j = y0; j < y1; j++) {
        cov.assign(x1 - x0, 0.f);
        for (int sub = 0; sub < 4; sub++) {
            double y = j + (sub + 0.5) / 4.0; xs.clear();
            for (size_t i = 0; i < n; i++) { double ax = p[i * 2], ay = p[i * 2 + 1], bx = p[(i + 1) % n * 2], by = p[(i + 1) % n * 2 + 1]; if ((ay <= y) == (by <= y)) continue; xs.push_back({ax + (y - ay) * (bx - ax) / (by - ay), by > ay ? 1 : -1}); }
            std::sort(xs.begin(), xs.end()); int wind = 0;
            for (size_t i = 0; i + 1 < xs.size(); i++) { wind += xs[i].second; if (!wind) continue; double a = std::max((double)x0, xs[i].first), b = std::min((double)x1, xs[i + 1].first); if (b <= a) continue;
                int ia = (int)a, ib = (int)b; if (ia == ib) cov[ia - x0] += float((b - a) * .25); else { cov[ia - x0] += float((ia + 1 - a) * .25); for (int k = ia + 1; k < ib; k++) cov[k - x0] += .25f; if (ib < x1) cov[ib - x0] += float((b - ib) * .25); } }
        }
        uint32_t* d = &s.px[(size_t)j * s.w + x0];
        for (int i = 0; i < x1 - x0; i++) { float v = cov[i]; if (v <= 0) continue; over(d[i], v >= .999f ? col : mul(col, (uint32_t)(v * 255 + .5f))); }
    }
}
static void line(Surf& s, double x0, double y0, double x1, double y1, double w, uint32_t rgba) {
    double dx = x1 - x0, dy = y1 - y0, len = std::hypot(dx, dy); if (len < 1e-6) return; w = std::max(1.0, w);
    if (std::fabs(dx) < 1e-6) { double W = std::max(1.0, std::floor(w + .5)); rect(s, std::floor(x0 - W / 2 + .5), std::min(y0, y1), W, std::fabs(dy), rgba); return; }
    if (std::fabs(dy) < 1e-6) { double W = std::max(1.0, std::floor(w + .5)); rect(s, std::min(x0, x1), std::floor(y0 - W / 2 + .5), std::fabs(dx), W, rgba); return; }
    double nx = -dy / len * w / 2, ny = dx / len * w / 2; poly(s, {x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny}, rgba);
}
static void blit(Surf& d, const Surf& s, double x, double y) {
    Box c = d.clip(); int ox = (int)std::floor(x + .5), oy = (int)std::floor(y + .5);
    for (int j = std::max(0, c.y0 - oy); j < std::min(s.h, c.y1 - oy); j++) { uint32_t* o = &d.px[(size_t)(oy + j) * d.w + ox]; const uint32_t* in = &s.px[(size_t)j * s.w]; for (int i = std::max(0, c.x0 - ox); i < std::min(s.w, c.x1 - ox); i++) over(o[i], in[i]); }
}

// ---------- text ----------
struct Face { std::vector<unsigned char> data; stbtt_fontinfo info; bool ok = false; };
static Face FACES[4];      // sans, sans bold, mono, mono bold
struct Glyph { int w, h, x, y; std::vector<unsigned char> a; };
static std::unordered_map<uint64_t, Glyph> CACHE;
static bool loadFonts(const std::string& dir) {
    const char* n[4] = {"DejaVuSans.ttf", "DejaVuSans-Bold.ttf", "DejaVuSansMono.ttf", "DejaVuSansMono-Bold.ttf"};
    for (int i = 0; i < 4; i++) { std::ifstream f(dir + "/" + n[i], std::ios::binary); if (!f) return false; FACES[i].data.assign(std::istreambuf_iterator<char>(f), {}); FACES[i].ok = stbtt_InitFont(&FACES[i].info, FACES[i].data.data(), 0) != 0; if (!FACES[i].ok) return false; }
    return true;
}
static uint32_t nextCp(const std::string& t, size_t& i) { unsigned char c = t[i++]; if (c < 0x80) return c; int n = c >= 0xF0 ? 3 : c >= 0xE0 ? 2 : 1; uint32_t v = c & (0x3F >> n); while (n-- && i < t.size()) v = (v << 6) | (t[i++] & 0x3F); return v == 0x1F3B2 ? 0x2682 : v; }
static int faceFor(int face, uint32_t cp) { if (stbtt_FindGlyphIndex(&FACES[face].info, cp)) return face; return stbtt_FindGlyphIndex(&FACES[face & 1].info, cp) ? (face & 1) : face; }
static double width(const std::string& t, int face, double size) { double w = 0; for (size_t i = 0; i < t.size();) { uint32_t cp = nextCp(t, i); int f = faceFor(face, cp), adv, lsb; stbtt_GetCodepointHMetrics(&FACES[f].info, cp, &adv, &lsb); w += adv * stbtt_ScaleForMappingEmToPixels(&FACES[f].info, (float)size); } return w; }
static void text(Surf& s, double x, double base, const std::string& t, int face, double size, uint32_t rgba, double spacing) {
    if (!(rgba & 255) || size < 1) return; Box c = s.clip(); uint32_t col = prem(rgba); int q = (int)(size * 4 + .5); int by = (int)std::floor(base + .5);
    for (size_t i = 0; i < t.size();) {
        uint32_t cp = nextCp(t, i); int f = faceFor(face, cp); float sc = stbtt_ScaleForMappingEmToPixels(&FACES[f].info, q / 4.f); int adv, lsb; stbtt_GetCodepointHMetrics(&FACES[f].info, cp, &adv, &lsb);
        int ix = (int)std::floor(x), sub = (int)((x - ix) * 3); uint64_t key = ((uint64_t)cp << 24) | ((uint64_t)q << 8) | (f << 2) | sub;
        auto it = CACHE.find(key);
        if (it == CACHE.end()) { if (CACHE.size() > 6000) CACHE.clear(); Glyph g{}; int x0, y0, x1, y1; stbtt_GetCodepointBitmapBoxSubpixel(&FACES[f].info, cp, sc, sc, sub / 3.f, 0, &x0, &y0, &x1, &y1); g.x = x0; g.y = y0; g.w = x1 - x0; g.h = y1 - y0;
            if (g.w > 0 && g.h > 0) { g.a.assign((size_t)g.w * g.h, 0); stbtt_MakeCodepointBitmapSubpixel(&FACES[f].info, g.a.data(), g.w, g.h, g.w, sc, sc, sub / 3.f, 0, cp); } it = CACHE.emplace(key, std::move(g)).first; }
        const Glyph& g = it->second;
        for (int j = 0; j < g.h; j++) { int Y = by + g.y + j; if (Y < c.y0 || Y >= c.y1) continue; for (int k = 0; k < g.w; k++) { int X = ix + g.x + k; if (X < c.x0 || X >= c.x1) continue; unsigned char a = g.a[(size_t)j * g.w + k]; if (a) over(s.px[(size_t)Y * s.w + X], mul(col, a)); } }
        x += adv * sc + spacing;
    }
}

// ---------- pictures ----------
static int exifTurn(const std::string& path) {      // a phone photo says which way up it is (1..8); the Mac app's picture loader honours that, so this does too
    std::ifstream f(path, std::ios::binary); std::vector<unsigned char> b(131072); f.read((char*)b.data(), b.size()); size_t n = (size_t)f.gcount(); if (n < 12 || b[0] != 0xFF || b[1] != 0xD8) return 1;
    size_t i = 2; while (i + 10 < n && b[i] == 0xFF) { int m = b[i + 1]; size_t len = (b[i + 2] << 8) | b[i + 3];
        if (m == 0xE1 && !memcmp(&b[i + 4], "Exif\0\0", 6)) { size_t t = i + 10; if (t + 8 >= n) return 1; bool le = b[t] == 'I';
            auto u16 = [&](size_t o) { return o + 1 < n ? (le ? b[o] | b[o + 1] << 8 : b[o] << 8 | b[o + 1]) : 0; }; auto u32 = [&](size_t o) { return le ? (uint32_t)u16(o) | (uint32_t)u16(o + 2) << 16 : (uint32_t)u16(o) << 16 | (uint32_t)u16(o + 2); };
            size_t d = t + u32(t + 4); int cnt = u16(d); for (int k = 0; k < cnt && d + 14 + k * 12 < n; k++) if (u16(d + 2 + k * 12) == 0x0112) { int v = u16(d + 10 + k * 12); return v >= 1 && v <= 8 ? v : 1; } return 1; }
        if (m == 0xDA) break; i += 2 + len; }
    return 1;
}
static bool imageInfo(const std::string& path, int& w, int& h) { int c; if (!stbi_info(path.c_str(), &w, &h, &c) || (double)w * h > 40e6) return false; if (exifTurn(path) >= 5) std::swap(w, h); return true; }
// the picture shrunk to exactly tw x th by averaging every source pixel that falls in each cell
static bool imageSample(const std::string& path, int tw, int th, std::vector<uint8_t>& out) {
    int w, h, c; if (tw < 1 || th < 1 || !stbi_info(path.c_str(), &w, &h, &c) || (double)w * h > 40e6) return false;
    unsigned char* px = stbi_load(path.c_str(), &w, &h, &c, 4); if (!px) return false; int turn = exifTurn(path), W = turn >= 5 ? h : w, H = turn >= 5 ? w : h;
    std::vector<double> acc((size_t)tw * th * 4, 0), cnt((size_t)tw * th, 0);
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
        int X = x, Y = y; switch (turn) { case 2: X = w - 1 - x; break; case 3: X = w - 1 - x; Y = h - 1 - y; break; case 4: Y = h - 1 - y; break; case 5: X = y; Y = x; break; case 6: X = h - 1 - y; Y = x; break; case 7: X = h - 1 - y; Y = w - 1 - x; break; case 8: X = y; Y = w - 1 - x; break; }
        size_t k = (size_t)((long long)Y * th / H) * tw + (size_t)((long long)X * tw / W); const unsigned char* p = px + (size_t)(y * (size_t)w + x) * 4; double a = p[3] / 255.0;
        for (int i = 0; i < 3; i++) acc[k * 4 + i] += p[i] * a; cnt[k] += 1;
    }
    stbi_image_free(px); out.assign((size_t)tw * th * 4, 255);
    for (size_t k = 0; k < (size_t)tw * th; k++) for (int i = 0; i < 3; i++) out[k * 4 + i] = cnt[k] ? (uint8_t)std::min(255.0, acc[k * 4 + i] / cnt[k] + .5) : 0;
    return true;
}
}
