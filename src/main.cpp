// CELLSEQ on handhelds (TrimUI Smart Pro under Knulli).
// The screen and the sequencer are the Mac app's own files (app/src: index.html, app.js, ui.js, core.js ...), run unchanged in QuickJS.
// This program is what Electron is on the Mac: it lays the page out and draws it, reads files, and takes the app's MIDI into the built-in
// Orca / Lamina synth rack (16 channels, mixer, sounds, ON AIR). The stick drives a pointer; the d-pad moves the cell cursor.
#include <SDL.h>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <dirent.h>
#include <fstream>
#include <sstream>
#include <sys/stat.h>
#include <algorithm>
#include <signal.h>
#include <sys/wait.h>
#include <fcntl.h>
#include <unistd.h>
#include <chrono>
#include <deque>
#include <atomic>
#include <functional>
#include <map>
#include "synth.hpp"
#include "font_data.hpp"
#include "gfx.hpp"
extern "C" {
#include "quickjs.h"
}

struct Col { Uint8 r, g, b; };
// the shared sound pages, in the app's light green Excel colours
static const Col BG{0xf4, 0xf6, 0xf5}, F_HIGH{0x22, 0x22, 0x22}, F_MED{0x6a, 0x72, 0x6e}, F_LOW{0xa8, 0xb0, 0xac}, F_INV{0xff, 0xff, 0xff};
static Col B_HIGH{0x15, 0x5c, 0x37}, B_MED{0x2e, 0x8b, 0x57}, B_LOW{0xdd, 0xe3, 0xdf};
static const Col B_INV{0x1e, 0x71, 0x45};
#define SHADE_DEFINED
static Col shade(float t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return Col{(Uint8)(0xff - t * 0xdd), (Uint8)(0xff - t * 0xcc), (Uint8)(0xff - t * 0xd6)}; }
static Col tint(Col c, float t) { return Col{(Uint8)(255 - (255 - c.r) * t), (Uint8)(255 - (255 - c.g) * t), (Uint8)(255 - (255 - c.b) * t)}; }

static SDL_Renderer* R; static SDL_Texture* gFont;
static std::string dataDir = "data", appDir = "app";
#define patchesDir dataDir
static std::string toastText; static Uint32 toastUntil = 0;
static rack::Rack gRack; static SDL_AudioDeviceID gAudio = 0;
enum Btn { UP, DOWN, LEFT, RIGHT, A, B, X, Y, L1, R1, L2, R2, SELECT, START, MENU, N_BTN };
static int pg = rack::PG_NONE, pv = 0, prow = 0, mcur = 0, pcol = 0, phead = 0, cwin = 0;
static bool held[N_BTN];
static bool gQuit = false, gOffline = false, gRedraw = true;
static std::string synthPath() { return dataDir + "/synth.bin"; }
static void lockA() { if (gAudio) SDL_LockAudioDevice(gAudio); }
static void unlockA() { if (gAudio) SDL_UnlockAudioDevice(gAudio); }
static void toast(const std::string& t) { toastText = t; toastUntil = SDL_GetTicks() + 2500; gRedraw = true; }
static void serviceSamples(bool wait = false) {
    rack::Rack& K = gRack; if (!K.haveSamples) return;
    for (int v = 0; v < rack::NV; v++) { if (K.vch[v] < 0 || K.e.bank[v].engine != lam::E_SAMPLER) continue; int si = K.e.sampleIndex(K.e.bank[v]); if (si < 0 || K.e.sampleReady(si)) continue;
        lockA(); if (wait) K.e.ensureLoaded(si); else if (!K.e.samples[si].loading.load()) K.e.requestLoad(si); unlockA(); }
    if (K.e.loadsPending > 0) { lockA(); K.e.pumpLoads(); unlockA(); }
}
static void serviceEtha() {
    rack::Rack& K = gRack; bool want = K.vch[rack::ETHA_CH] >= 0 && K.fx.c.on;
    if (want && (!K.fx.ready || (K.pendingResp && K.fx.c.response != K.fx.curResp))) { lockA(); K.fx.setup(K.e.sr); unlockA(); }
    else if (!want && K.fx.ready) { lockA(); K.fx.shutdown(); unlockA(); }
    K.pendingResp = false;
}
static void fillRect(int x, int y, int w, int h, Col c, int a = 255) { SDL_SetRenderDrawColor(R, c.r, c.g, c.b, a); SDL_Rect r{x, y, w, h}; SDL_RenderFillRect(R, &r); }
static void drawGlyphPx(char g, int cx, int bottom, int hs, Col c) {
    if (g < 32 || g > 126) return; int i = g - 32; double s = (hs * 0.75) / 60.0;
    SDL_Rect src{(i % 16) * FONT_CW, (i / 16) * FONT_CH, FONT_CW, FONT_CH};
    SDL_Rect dst{int(cx - 19 * s), int(bottom - 70 * s), int(FONT_CW * s + 1), int(FONT_CH * s + 1)};
    SDL_SetTextureColorMod(gFont, c.r, c.g, c.b); SDL_RenderCopy(R, gFont, &src, &dst);
}
static void openBrowse();
static void closePage() { pg = rack::PG_NONE; lockA(); gRack.audition(pv, false); unlockA(); gRack.save(synthPath().c_str()); gRedraw = true; }
#include "transmit.hpp"            // ON AIR: the synth's sound goes live to NULLBAND (same code as the Orca handheld app)
static air::Air gAir;
#define AIR_TAP(st, n) gAir.push(st, n)
#define ORCA_BANK 1
static bool gUserMode[16] = {}; static std::string gBankName;
static bool nameActive = false; static int nameCh = 0, nameR = 0, nameC = 0; static std::string nameBuf; static bool nameLower = false;
static void voiceSaveBox(int v) { nameActive = true; nameCh = v; nameBuf.clear(); nameR = 0; nameC = 0; }
#include "soundui.hpp"
#include "soundui_input.hpp"
#include "host.hpp"
