// What the app's JavaScript asks of the machine (__n.*), the sound overlay pages, the gamepad and the main loop. Included by main.cpp.
static gfx::Surf gScreen; static std::map<int, gfx::Surf> gCanvas; static gfx::Surf* gT = &gScreen;
static JSRuntime* jrt; static JSContext* jcx; static std::vector<std::string> jsErrors;
static double gVirtual = 0; static Uint64 gStart = 0;
static double nowMs() { return gOffline ? gVirtual : (SDL_GetPerformanceCounter() - gStart) * 1000.0 / SDL_GetPerformanceFrequency(); }
static double gLatency = 4000; static std::atomic<double> gOffset{0}; static bool gOffsetSet = false;
static void clockedAudioCb(void* u, Uint8* stream, int len) {      // keeps track of where "now" on the app's clock falls in the sound stream
    double off = gRack.nowS - nowMs() * gRack.e.sr / 1000.0, was = gOffset.load();
    if (!gOffsetSet || std::fabs(off - was) > gRack.e.sr / 4) { gOffset = off; gOffsetSet = true; } else gOffset = was + (off - was) * 0.05;
    audioCb(u, stream, len);
}
static void logLine(const std::string& s) { fprintf(stderr, "%s\n", s.c_str()); if (FILE* f = fopen((dataDir + "/app.log").c_str(), "a")) { if (ftell(f) < 512 * 1024) fprintf(f, "%s\n", s.c_str()); fclose(f); } }

// ---------- JavaScript plumbing ----------
static std::string jstr(JSValueConst v) { size_t n = 0; const char* s = JS_ToCStringLen(jcx, &n, v); std::string out; if (s) { out.assign(s, n); JS_FreeCString(jcx, s); } return out; }
static double jnum(JSValueConst v) { double d = 0; JS_ToFloat64(jcx, &d, v); return std::isfinite(d) ? d : 0; }
static JSValue jS(const std::string& s) { return JS_NewStringLen(jcx, s.data(), s.size()); }
static JSValue jB(const void* p, size_t n) { return JS_NewArrayBufferCopy(jcx, (const uint8_t*)p, n); }
static JSValue jArr(const std::vector<JSValue>& v) { JSValue a = JS_NewArray(jcx); for (size_t i = 0; i < v.size(); i++) JS_SetPropertyUint32(jcx, a, (uint32_t)i, v[i]); return a; }
static void jsFail(const char* where) {
    JSValue e = JS_GetException(jcx); std::string msg = std::string(where) + ": " + jstr(e); JSValue st = JS_GetPropertyStr(jcx, e, "stack"); if (!JS_IsUndefined(st)) msg += "\n" + jstr(st);
    JS_FreeValue(jcx, st); JS_FreeValue(jcx, e); logLine("js " + msg); if (jsErrors.size() < 50) jsErrors.push_back(msg);
}
static void jobs() { JSContext* c; int r; while ((r = JS_ExecutePendingJob(jrt, &c)) > 0) {} if (r < 0) jsFail("job"); }
static bool jsEval(const std::string& src, const char* name) { JSValue r = JS_Eval(jcx, src.c_str(), src.size(), name, JS_EVAL_TYPE_GLOBAL); bool ok = !JS_IsException(r); if (!ok) jsFail(name); JS_FreeValue(jcx, r); jobs(); return ok; }
static JSValue jsCall(const char* name, std::vector<JSValue> a = {}) {
    JSValue g = JS_GetGlobalObject(jcx), f = JS_GetPropertyStr(jcx, g, name), r = JS_UNDEFINED;
    if (JS_IsFunction(jcx, f)) { r = JS_Call(jcx, f, g, (int)a.size(), a.data()); if (JS_IsException(r)) { jsFail(name); r = JS_UNDEFINED; } }
    for (auto& v : a) JS_FreeValue(jcx, v); JS_FreeValue(jcx, f); JS_FreeValue(jcx, g); jobs(); return r;
}
static bool slurp(const std::string& p, std::string& out) { std::ifstream f(p, std::ios::binary); if (!f) return false; std::stringstream ss; ss << f.rdbuf(); out = ss.str(); return true; }

struct Proc { pid_t pid; int out, err; std::string o, e; };
static std::map<int, Proc> gProcs; static int gProcId = 0;
static pid_t launch(const std::vector<std::string>& args, int* outFd, int* errFd) {
    int o[2] = {-1, -1}, e[2] = {-1, -1}; if (outFd && (pipe(o) || pipe(e))) return -1;
    pid_t pid = fork();
    if (pid == 0) { if (outFd) { dup2(o[1], 1); dup2(e[1], 2); close(o[0]); close(e[0]); } else { int n = open("/dev/null", O_WRONLY); dup2(n, 1); dup2(n, 2); }
        std::vector<char*> av; for (auto& s : args) av.push_back(const_cast<char*>(s.c_str())); av.push_back(nullptr); execvp(av[0], av.data()); _exit(127); }
    if (outFd) { close(o[1]); close(e[1]); fcntl(o[0], F_SETFL, O_NONBLOCK); fcntl(e[0], F_SETFL, O_NONBLOCK); *outFd = o[0]; *errFd = e[0]; }
    return pid;
}
static void drain(int fd, std::string& into) { char b[8192]; ssize_t n; while ((n = read(fd, b, sizeof b)) > 0) if (into.size() < 6000000) into.append(b, n); }

#define NATIVE(name) static JSValue n_##name(JSContext* cx, JSValueConst, int argc, JSValueConst* v)
#define NUM(i) (i < argc ? jnum(v[i]) : 0.0)
#define STR(i) (i < argc ? jstr(v[i]) : std::string())
NATIVE(now) { return JS_NewFloat64(cx, nowMs()); }
NATIVE(log) { logLine(STR(0)); return JS_UNDEFINED; }
NATIVE(rect) { gfx::rect(*gT, NUM(0), NUM(1), NUM(2), NUM(3), (uint32_t)NUM(4)); return JS_UNDEFINED; }
NATIVE(line) { gfx::line(*gT, NUM(0), NUM(1), NUM(2), NUM(3), NUM(4), (uint32_t)NUM(5)); return JS_UNDEFINED; }
NATIVE(poly) { std::vector<double> p; if (argc > 0 && JS_IsArray(cx, v[0])) { JSValue l = JS_GetPropertyStr(cx, v[0], "length"); int n = (int)jnum(l); JS_FreeValue(cx, l); if (n > 4096) n = 4096; p.resize(n); for (int i = 0; i < n; i++) { JSValue x = JS_GetPropertyUint32(cx, v[0], i); p[i] = jnum(x); JS_FreeValue(cx, x); } } gfx::poly(*gT, p, (uint32_t)NUM(1)); return JS_UNDEFINED; }
NATIVE(text) { gfx::text(*gT, NUM(0), NUM(1), STR(2), (int)NUM(3) & 3, NUM(4), (uint32_t)NUM(5), NUM(6)); return JS_UNDEFINED; }
NATIVE(width) { return JS_NewFloat64(cx, gfx::width(STR(0), (int)NUM(1) & 3, NUM(2))); }
NATIVE(clip) { gfx::clipPush(*gT, NUM(0), NUM(1), NUM(2), NUM(3)); return JS_UNDEFINED; }
NATIVE(unclip) { if (!gT->clips.empty()) gT->clips.pop_back(); return JS_UNDEFINED; }
NATIVE(target) { int id = (int)NUM(0); gT = id ? &gCanvas[id] : &gScreen; if (id && argc > 2) gT->size(std::max(1, std::min(4096, (int)NUM(1))), std::max(1, std::min(4096, (int)NUM(2)))); return JS_UNDEFINED; }
NATIVE(wipe) { std::fill(gT->px.begin(), gT->px.end(), 0u); return JS_UNDEFINED; }
NATIVE(clear) { gfx::clear(*gT, NUM(0), NUM(1), NUM(2), NUM(3)); return JS_UNDEFINED; }
NATIVE(blit) { auto it = gCanvas.find((int)NUM(0)); if (it != gCanvas.end() && &it->second != gT) gfx::blit(*gT, it->second, NUM(1), NUM(2)); return JS_UNDEFINED; }
NATIVE(imageInfo) { int w, h; if (!gfx::imageInfo(STR(0), w, h)) return JS_NULL; return jArr({JS_NewInt32(cx, w), JS_NewInt32(cx, h)}); }
NATIVE(imageSample) { std::vector<uint8_t> out; if (!gfx::imageSample(STR(0), (int)NUM(1), (int)NUM(2), out)) return JS_NULL; return jB(out.data(), out.size()); }
NATIVE(stat) { struct stat s; if (stat(STR(0).c_str(), &s)) return JS_NewInt32(cx, 0); return JS_NewInt32(cx, S_ISDIR(s.st_mode) ? 2 : 1); }
NATIVE(mtime) { struct stat s; return JS_NewFloat64(cx, stat(STR(0).c_str(), &s) ? 0 : s.st_mtime * 1000.0); }
NATIVE(size) { struct stat s; return JS_NewFloat64(cx, stat(STR(0).c_str(), &s) ? 0 : (double)s.st_size); }
NATIVE(read) { struct stat s; std::string p = STR(0), d; if (stat(p.c_str(), &s) || !S_ISREG(s.st_mode) || s.st_size > 24 * 1024 * 1024 || !slurp(p, d)) return JS_NULL; return jB(d.data(), d.size()); }
NATIVE(readText) { std::string d; if (!slurp(STR(0), d)) return JS_NULL; return jS(d); }
NATIVE(write) {
    std::string p = STR(0); size_t n = 0; uint8_t* d = argc > 1 ? JS_GetArrayBuffer(cx, &n, v[1]) : nullptr; bool append = argc > 2 && JS_ToBool(cx, v[2]); if (!d && n) return JS_FALSE;
    std::string tmp = append ? p : p + ".tmp"; FILE* f = fopen(tmp.c_str(), append ? "ab" : "wb"); if (!f) return JS_FALSE; bool ok = !n || fwrite(d, 1, n, f) == n; if (!append) { fflush(f); fsync(fileno(f)); } ok = fclose(f) == 0 && ok;
    if (!append) ok = ok && rename(tmp.c_str(), p.c_str()) == 0; return JS_NewBool(cx, ok);
}
NATIVE(mkdir) { std::string p = STR(0); for (size_t i = 1; i <= p.size(); i++) if (i == p.size() || p[i] == '/') mkdir(p.substr(0, i).c_str(), 0755); return JS_UNDEFINED; }
NATIVE(readdir) { std::vector<JSValue> out; if (DIR* d = opendir(STR(0).c_str())) { while (dirent* e = readdir(d)) if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..")) out.push_back(jS(e->d_name)); closedir(d); } return jArr(out); }
NATIVE(unlink) { unlink(STR(0).c_str()); return JS_UNDEFINED; }
NATIVE(home) { return jS(dataDir); }
NATIVE(utf8) { std::string s = STR(0); return jB(s.data(), s.size()); }
NATIVE(utf8s) { size_t n = 0; uint8_t* d = argc ? JS_GetArrayBuffer(cx, &n, v[0]) : nullptr; return jS(d ? std::string((char*)d, n) : std::string()); }
static long gNotes = 0;
NATIVE(midi) {
    uint8_t m[3] = {(uint8_t)NUM(0), (uint8_t)NUM(1), (uint8_t)NUM(2)}; int st = m[0] & 0xF0; if (st != 0x90 && st != 0x80 && st != 0xB0) return JS_UNDEFINED; if (st == 0x90 && m[2]) gNotes++;
    double at = NUM(3) * gRack.e.sr / 1000.0 + (gOffline ? 0 : gOffset.load() + gLatency);
    lockA(); gRack.limit(m); if (gAudio || gOffline) gRack.schedule(m, at); unlockA(); return JS_UNDEFINED;
}
NATIVE(bpm) { float b = (float)NUM(0); if (b >= 20 && b <= 300) { lockA(); gRack.e.bpm = b; unlockA(); } return JS_UNDEFINED; }
static std::vector<std::string> argList(JSContext* cx, JSValueConst a) { std::vector<std::string> out; JSValue l = JS_GetPropertyStr(cx, a, "length"); int n = (int)jnum(l); JS_FreeValue(cx, l); for (int i = 0; i < n && i < 64; i++) { JSValue x = JS_GetPropertyUint32(cx, a, i); out.push_back(jstr(x)); JS_FreeValue(cx, x); } return out; }
NATIVE(run) { pid_t p = launch(argList(cx, v[0]), nullptr, nullptr); if (p < 0) return JS_NewInt32(cx, -1); int st = 0; waitpid(p, &st, 0); return JS_NewInt32(cx, WIFEXITED(st) ? WEXITSTATUS(st) : -1); }
NATIVE(spawn) { Proc p{}; p.pid = launch(argList(cx, v[0]), &p.out, &p.err); if (p.pid < 0) return JS_NewInt32(cx, 0); gProcs[++gProcId] = p; return JS_NewInt32(cx, gProcId); }
NATIVE(poll) {
    auto it = gProcs.find((int)NUM(0)); if (it == gProcs.end()) return jArr({JS_NewInt32(cx, -1), jS(""), jS("could not start")}); Proc& p = it->second; drain(p.out, p.o); drain(p.err, p.e);
    int st = 0; if (waitpid(p.pid, &st, WNOHANG) == 0) return JS_NULL; drain(p.out, p.o); drain(p.err, p.e); close(p.out); close(p.err);
    JSValue r = jArr({JS_NewInt32(cx, WIFEXITED(st) ? WEXITSTATUS(st) : -1), jS(p.o), jS(p.e)}); gProcs.erase(it); return r;
}
NATIVE(kill) { auto it = gProcs.find((int)NUM(0)); if (it != gProcs.end()) { kill(it->second.pid, SIGKILL); waitpid(it->second.pid, nullptr, 0); close(it->second.out); close(it->second.err); gProcs.erase(it); } return JS_UNDEFINED; }
NATIVE(quit) { gQuit = true; return JS_UNDEFINED; }
NATIVE(sound) { pg = rack::PG_MIX; mcur = 0; gRedraw = true; return JS_UNDEFINED; }
NATIVE(air) {      // 0 = is it on?  1 = go live (the app has already asked for a yes)  2 = stop
    int what = (int)NUM(0), st = gAir.state.load(); bool on = st == air::ON_AIR || st == air::CONNECTING;
    if (what == 1 && !on) { if (gOffline) toast("Not available in a test run"); else { std::string why; gAir.logPath = dataDir + "/air.log"; if (gAir.begin(std::string(), &why)) toast("Getting a token..."); else toast(why.empty() ? "Could not start" : why); } }
    else if (what == 2 && on) { gAir.note("the user confirmed stopping"); gAir.end(); toast("OFF AIR"); }
    st = gAir.state.load(); return JS_NewInt32(cx, st == air::ON_AIR || st == air::CONNECTING ? 1 : 0);
}

static bool jsOpen() {
    jrt = JS_NewRuntime(); jcx = JS_NewContext(jrt); JS_SetMaxStackSize(jrt, 4 * 1024 * 1024); JS_SetGCThreshold(jrt, 8 * 1024 * 1024);
    JSValue g = JS_GetGlobalObject(jcx), n = JS_NewObject(jcx);
#define REG(name) JS_SetPropertyStr(jcx, n, #name, JS_NewCFunction(jcx, n_##name, #name, 8))
    REG(now); REG(log); REG(rect); REG(line); REG(poly); REG(text); REG(width); REG(clip); REG(unclip); REG(target); REG(wipe); REG(clear); REG(blit); REG(imageInfo); REG(imageSample);
    REG(stat); REG(mtime); REG(size); REG(read); REG(readText); REG(write); REG(mkdir); REG(readdir); REG(unlink); REG(home); REG(utf8); REG(utf8s); REG(midi); REG(bpm); REG(run); REG(spawn); REG(poll); REG(kill); REG(quit); REG(sound); REG(air);
    JS_SetPropertyStr(jcx, g, "__n", n); JS_SetPropertyStr(jcx, g, "__log", JS_NewCFunction(jcx, n_log, "__log", 1));
    JS_SetPropertyStr(jcx, g, "__appDir", jS(appDir)); JS_SetPropertyStr(jcx, g, "__dataDir", jS(dataDir)); JS_FreeValue(jcx, g);
    auto file = [](const std::string& rel) { std::string s; if (!slurp(appDir + "/" + rel, s)) { logLine("missing file " + appDir + "/" + rel); return false; } return jsEval(s, rel.c_str()); };
    for (const char* f : {"web/dom.js", "web/style.js", "web/layout.js", "web/canvas.js", "web/node.js"}) if (!file(f)) return false;
    if (!jsEval("{ const holder = new Element('x'); parseInto(holder, __n.readText(__appDir + '/src/index.html'));"
                " const root = holder.children.find(e => e.tag === 'html'); root.parentNode = null; document.documentElement = root; document.body = root.querySelector('body'); document.activeElement = document.body; __loadCss(__css) }"
                "function __loop() { __runTimers(__n.now()) } function __draw() { __oskCheck(); __frame(); __relayout(); if (!__needPaint) return false; __paint(); return true }"
                "function __pointer() { return [PTR.x, PTR.y, PTR.on] } function __mouse(x, y) { __pointerMove(x - PTR.x, y - PTR.y); PADMODE = 'pointer' } function __stick(dx, dy) { PADMODE = 'pointer'; __pointerMove(dx, dy) }", "boot")) return false;
    for (const char* f : {"web/handheld.js", "src/app.js", "src/ui.js"}) if (!file(f)) return false;
    return jsEval("__handheldInit()", "init");
}

// ---------- overlays drawn by the program ----------
static void panel(int w, int h, const std::string& title) { int x = 640 - w / 2, y = 360 - h / 2; fillRect(0, 0, 1280, 720, Col{0, 0, 0}, 90); fillRect(x, y, w, h, Col{255, 255, 255}); fillRect(x, y, w, 44, B_INV); txt(title, x + 16, y + 8, 28, F_INV); }
static void namePress(Btn b) {
    int rowLen[3] = {13, 13, 12}; static const char* NR[3] = {"ABCDEFGHIJKLM", "NOPQRSTUVWXYZ", "0123456789_-"};
    if (b == UP) nameR = (nameR + 2) % 3; else if (b == DOWN) nameR = (nameR + 1) % 3; else if (b == LEFT) nameC = (nameC + rowLen[nameR] - 1) % rowLen[nameR]; else if (b == RIGHT) nameC = (nameC + 1) % rowLen[nameR];
    nameC = std::min(nameC, rowLen[nameR] - 1);
    if (b == A) { if (nameBuf.size() < 20) nameBuf += NR[nameR][nameC]; } else if (b == B) { if (!nameBuf.empty()) nameBuf.pop_back(); } else if (b == SELECT) { nameActive = false; toast("Save cancelled"); }
    else if (b == START) {
        std::string n = nameBuf; lam::Instrument& in = gRack.e.bank[nameCh];
        if (n.empty()) { n = in.name; for (auto& c : n) if (!(isalnum((unsigned char)c) || c == '_' || c == '-')) c = '_'; if (n.empty()) n = "SYNTH"; }
        mkdir(bankDir().c_str(), 0777); lockA(); bool ok = gRack.saveVoice(bankPath(n).c_str(), nameCh); unlockA(); nameActive = false; gBankName = n; toast(ok ? "Saved " + n : std::string("Save failed"));
    }
}
static void drawNameBox() {
    panel(800, 340, "SAVE SYNTH AS"); txt(nameBuf + "_", 270, 250, 40, F_HIGH); static const char* NR[3] = {"ABCDEFGHIJKLM", "NOPQRSTUVWXYZ", "0123456789_-"};
    for (int r = 0; r < 3; r++) for (int c = 0; NR[r][c]; c++) { int x = 270 + c * 56, y = 310 + r * 52; bool sel = r == nameR && c == nameC; if (sel) fillRect(x - 4, y - 4, 50, 46, B_INV); txt(std::string(1, NR[r][c]), x + 8, y, 34, sel ? F_INV : F_HIGH); }
    txt("A TYPE  B DELETE  START SAVE  SELECT CANCEL", 270, 490, 18, F_MED);
}
static SDL_Texture* gPage; static SDL_Texture* gArrow;
static int tw(const std::string& t, int hs) { return (int)(t.size() * hs * 0.75 * 0.602); }
static void present(const char* shot) {
    SDL_SetRenderDrawColor(R, BG.r, BG.g, BG.b, 255); SDL_RenderClear(R);
    if (pg == rack::PG_NONE) {
        SDL_UpdateTexture(gPage, nullptr, gScreen.px.data(), gScreen.w * 4); SDL_RenderCopy(R, gPage, nullptr, nullptr);
        JSValue p = jsCall("__pointer"); if (JS_IsArray(jcx, p)) { JSValue x = JS_GetPropertyUint32(jcx, p, 0), y = JS_GetPropertyUint32(jcx, p, 1), on = JS_GetPropertyUint32(jcx, p, 2); if (JS_ToBool(jcx, on)) { SDL_Rect d{(int)(jnum(x) * 4 / 3) - 1, (int)(jnum(y) * 4 / 3) - 1, 24, 32}; SDL_RenderCopy(R, gArrow, nullptr, &d); } JS_FreeValue(jcx, x); JS_FreeValue(jcx, y); JS_FreeValue(jcx, on); } JS_FreeValue(jcx, p);
    } else {
        if (pg == rack::PG_VOICE) drawVoicePage(); else if (pg == rack::PG_MIX) drawMixPage(); else if (pg == rack::PG_ETHA) drawEthaPage(); else if (pg == rack::PG_TRIM) drawTrimPage(); else if (pg == rack::PG_BROWSE) drawBrowsePage();
        if (pg == rack::PG_MIX) {      // our own hint lines, on clear ground under the strips
            fillRect(0, 672, 1280, 48, BG); txt("STRIPS 0-F = CELLSEQ CHANNELS 1-16   OCTAVES " + std::to_string(gRack.octLo) + " TO " + std::to_string(gRack.octHi) + "  R2/L2+UP/DOWN", 8, 676, 18, F_MED);
            txt("LEFT/RIGHT CHANNEL  UP/DOWN CHANGE  L1/R1 LEVEL-REVERB-DELAY-CHORUS  A MUTE  X SOLO  Y CHANNEL PAGE  B BACK", 8, 698, 18, F_MED);
        }
    }
    if (pg == rack::PG_NONE) {      // the orange outline: which button the d-pad is on, or that the grid is being edited
        JSValue f = jsCall("__focusRect"); if (JS_IsArray(jcx, f)) { double v[4]; for (int i = 0; i < 4; i++) { JSValue e = JS_GetPropertyUint32(jcx, f, i); v[i] = jnum(e) * 4 / 3; JS_FreeValue(jcx, e); }
            SDL_SetRenderDrawColor(R, 232, 89, 12, 255); for (int k = 0; k < 4; k++) { SDL_Rect d{(int)v[0] - 3 + k, (int)v[1] - 3 + k, (int)v[2] + 6 - 2 * k, (int)v[3] + 6 - 2 * k}; SDL_RenderDrawRect(R, &d); } } JS_FreeValue(jcx, f); }
    if (nameActive) drawNameBox();
    { static int lastAir = 0; static std::string failTxt; static Uint32 failUntil = 0; int st = gAir.state.load(); if (st != lastAir) { if (st == air::FAILED) { failTxt = "AIR STOPPED: " + gAir.error; failUntil = SDL_GetTicks() + 30000; } lastAir = st; } if (st == air::FAILED && SDL_GetTicks() < failUntil) { int w = tw(failTxt, 24) + 24; fillRect(1270 - w, 624, w, 34, Col{0xd0, 0x10, 0x10}); txt(failTxt, 1282 - w, 630, 24, F_INV); } }
    if (SDL_GetTicks() < toastUntil) { int w = tw(toastText, 24) + 36; int ty = pg ? 4 : 640; fillRect(640 - w / 2, ty, w, 38, B_INV); txt(toastText, 658 - w / 2, ty + 8, 24, F_INV); }
    if (shot) {      // a handheld with no screen attached (silent tests) has no renderer: say so rather than crash
        int w = 0, h = 0; SDL_Surface* sf = R && SDL_GetRendererOutputSize(R, &w, &h) == 0 ? SDL_CreateRGBSurfaceWithFormat(0, w, h, 32, SDL_PIXELFORMAT_ARGB8888) : nullptr;
        if (sf && SDL_RenderReadPixels(R, nullptr, SDL_PIXELFORMAT_ARGB8888, sf->pixels, sf->pitch) == 0) { SDL_SaveBMP(sf, shot); printf("shot %s\n", shot); }
        else printf("shot failed: %s\n", SDL_GetError());
        if (sf) SDL_FreeSurface(sf);
    }
    SDL_RenderPresent(R);
}

// ---------- buttons ----------
static const char* BN[N_BTN] = {"up", "down", "left", "right", "a", "b", "x", "y", "l1", "r1", "l2", "r2", "select", "start", "menu"};
static Btn gPadMap[32]; static bool gPadHas[32];
static void press(Btn b) {
    held[b] = true; gRedraw = true;
    if (b == START && (held[MENU] || (held[L2] && held[R2]))) { gQuit = true; return; }      // Menu + Start = back to Ports
    if (nameActive) { namePress(b); return; }
    if (pg && b != START) { pagePress(b); return; }
    if (b == SELECT) { JS_FreeValue(jcx, jsCall("__hideOverlays")); pg = rack::PG_MIX; mcur = 0; return; }
    JS_FreeValue(jcx, jsCall("__pad", {jS(BN[b]), JS_NewBool(jcx, true)}));
}
static void release(Btn b) {
    held[b] = false; gRedraw = true;
    if (b == A && pg == rack::PG_VOICE) { lockA(); gRack.audition(pv, false); unlockA(); }
    JS_FreeValue(jcx, jsCall("__pad", {jS(BN[b]), JS_NewBool(jcx, false)}));
}
static std::string lower(std::string s) { for (auto& c : s) c = (char)tolower((unsigned char)c); return s; }
static void padDefault(const std::string& name) {
    for (int i = 0; i < 32; i++) gPadHas[i] = false;
    auto set = [&](int j, Btn b) { gPadMap[j] = b; gPadHas[j] = true; };
    std::string n = lower(name);
    if (n.find("smart pro") != std::string::npos || n.find("smartpro") != std::string::npos) { set(0, A); set(1, B); set(2, X); set(3, Y); set(4, L1); set(5, R1); set(6, L2); set(7, R2); set(8, SELECT); set(9, START); set(10, MENU); }
    else { set(4, B); set(5, A); set(6, Y); set(7, X); set(8, L1); set(9, R1); set(10, L2); set(11, R2); set(12, SELECT); set(13, START); set(14, MENU); }
}
static void padConfig(const char* path) {
    FILE* f = fopen(path, "r"); if (!f) return; char ln[128];
    while (fgets(ln, sizeof ln, f)) { char nm[32]; int j; if (sscanf(ln, " %31[A-Za-z0-9]=%d", nm, &j) != 2 || j < 0 || j > 31) continue;
        for (int b = 0; b < N_BTN; b++) if (!strcasecmp(nm, BN[b])) { for (int i = 0; i < 32; i++) if (gPadHas[i] && gPadMap[i] == (Btn)b) gPadHas[i] = false; gPadMap[j] = (Btn)b; gPadHas[j] = true; } }
    fclose(f);
}
static bool keyDown(SDL_Keycode k, bool down) {      // keyboard, for trying it on a computer: arrows, Z=A X=B A=X S=Y Q/W=L1/R1 1/2=L2/R2 Tab=Select Return=Start M=Menu
    Btn b; switch (k) { case SDLK_UP: b = UP; break; case SDLK_DOWN: b = DOWN; break; case SDLK_LEFT: b = LEFT; break; case SDLK_RIGHT: b = RIGHT; break; case SDLK_z: b = A; break; case SDLK_x: b = B; break; case SDLK_a: b = X; break; case SDLK_s: b = Y; break;
        case SDLK_q: b = L1; break; case SDLK_w: b = R1; break; case SDLK_1: b = L2; break; case SDLK_2: b = R2; break; case SDLK_TAB: b = SELECT; break; case SDLK_RETURN: b = START; break; case SDLK_m: b = MENU; break; default: return false; }
    if (down) { if (!held[b]) press(b); } else release(b); return true;
}

// ---------- the loop ----------
static std::vector<float> gPcm; static bool gRecordPcm = false;
static void step(double ms) {      // offline: move the app's clock on, running its timers and (for --wav) making the sound
    double until = gVirtual + ms; while (gVirtual < until - 1e-9) { double d = std::min(5.0, until - gVirtual); gVirtual += d; JS_FreeValue(jcx, jsCall("__loop"));
        if (!gProcs.empty()) usleep(5000);      // a tool is running: give it real time too
        if (gRecordPcm) { size_t want = (size_t)(gVirtual * 48.0), have = gPcm.size() / 2; if (want > have) { size_t n = want - have; std::vector<float> b(n * 2, 0.f); serviceEtha(); serviceSamples(true); gRack.render(b.data(), (int)n); gPcm.insert(gPcm.end(), b.begin(), b.end()); } } }
    JS_FreeValue(jcx, jsCall("__draw"));
}
static void writeWav(const char* path, const std::vector<float>& pcm, int sr) {
    FILE* wf = fopen(path, "wb"); if (!wf) return; uint32_t n = (uint32_t)pcm.size() * 2, srr = sr, br = srr * 4; uint16_t fmt = 1, ch = 2, ba = 4, bits = 16; uint32_t sz = 16, tot = 36 + n;
    fwrite("RIFF", 1, 4, wf); fwrite(&tot, 4, 1, wf); fwrite("WAVEfmt ", 1, 8, wf); fwrite(&sz, 4, 1, wf); fwrite(&fmt, 2, 1, wf); fwrite(&ch, 2, 1, wf); fwrite(&srr, 4, 1, wf); fwrite(&br, 4, 1, wf); fwrite(&ba, 2, 1, wf); fwrite(&bits, 2, 1, wf); fwrite("data", 1, 4, wf); fwrite(&n, 4, 1, wf);
    for (float x : pcm) { int16_t v = (int16_t)(std::max(-1.f, std::min(1.f, x)) * 32767); fwrite(&v, 2, 1, wf); } fclose(wf);
}
static void giveDefaultVoices() {      // a first run: every channel has a plain voice, so any grid is heard at once (change them in the mixer: Y)
    int pick[6] = {36, 40, 7, 32, 37, 20};
    for (int c = 0; c < 16; c++) { gRack.initSound(c, lam::E_MACRO, pick[c % 6]); gRack.vch[c] = c; gRack.e.bank[c].revSend = 0.3f; }
    gRack.applyMix();
}
static void installExamples() {      // the examples that come with the app are copied into the data folder the first time
    mkdir(dataDir.c_str(), 0755); std::string flag = dataDir + "/.examples"; struct stat st; if (!stat(flag.c_str(), &st)) return;
    if (DIR* d = opendir("examples")) { while (dirent* e = readdir(d)) { if (e->d_name[0] == '.') continue; std::string s, to = dataDir + "/" + e->d_name; if (stat(to.c_str(), &st) && slurp(std::string("examples/") + e->d_name, s)) { std::ofstream o(to, std::ios::binary); o << s; } } closedir(d); std::ofstream(flag) << "1\n"; }
}

int main(int argc, char** argv) {
    const char* shotPath = nullptr; const char* script = nullptr; const char* open = nullptr; const char* wavPath = nullptr; bool test = false;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--shot") && i + 1 < argc) shotPath = argv[++i]; else if (!strcmp(argv[i], "--wav") && i + 1 < argc) wavPath = argv[++i];
        else if (!strcmp(argv[i], "--script") && i + 1 < argc) script = argv[++i]; else if (!strcmp(argv[i], "--test")) test = true;
        else if (!strcmp(argv[i], "--data") && i + 1 < argc) dataDir = argv[++i]; else if (!strcmp(argv[i], "--app") && i + 1 < argc) appDir = argv[++i]; else if (argv[i][0] != '-') open = argv[i];
    }
    gOffline = shotPath || wavPath || test;
    SDL_Init(SDL_INIT_VIDEO | SDL_INIT_JOYSTICK | (gOffline ? 0 : SDL_INIT_AUDIO)); gStart = SDL_GetPerformanceCounter();
    Uint32 wflags = SDL_WINDOW_SHOWN;
#ifdef __linux__
    wflags |= SDL_WINDOW_FULLSCREEN_DESKTOP;
#else
    wflags |= SDL_WINDOW_RESIZABLE;
#endif
    SDL_Window* win = SDL_CreateWindow("CELLSEQ", SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, 1280, 720, wflags);
    R = SDL_CreateRenderer(win, -1, SDL_RENDERER_ACCELERATED); if (!R) R = SDL_CreateRenderer(win, -1, SDL_RENDERER_SOFTWARE);
    SDL_SetHint(SDL_HINT_RENDER_SCALE_QUALITY, "1"); SDL_RenderSetLogicalSize(R, 1280, 720); SDL_SetRenderDrawBlendMode(R, SDL_BLENDMODE_BLEND);
    { std::vector<uint32_t> px(FONT_W * FONT_H); for (int i = 0; i < FONT_W * FONT_H; i++) px[i] = 0x00FFFFFFu | (uint32_t(FONT_A[i]) << 24);
      gFont = SDL_CreateTexture(R, SDL_PIXELFORMAT_ARGB8888, SDL_TEXTUREACCESS_STATIC, FONT_W, FONT_H); SDL_UpdateTexture(gFont, nullptr, px.data(), FONT_W * 4); SDL_SetTextureBlendMode(gFont, SDL_BLENDMODE_BLEND); SDL_SetTextureScaleMode(gFont, SDL_ScaleModeLinear); }
    gScreen.size(1280, 720); gPage = SDL_CreateTexture(R, SDL_PIXELFORMAT_ARGB8888, SDL_TEXTUREACCESS_STREAMING, 1280, 720);
    { gfx::Surf a; a.size(24, 32); std::vector<double> p{1, 1, 1, 24, 7, 18.5, 11.5, 29, 16, 27, 11.5, 17, 20, 17}; gfx::poly(a, p, 0xffffffff); for (size_t i = 0; i < p.size(); i += 2) gfx::line(a, p[i], p[i + 1], p[(i + 2) % p.size()], p[(i + 3) % p.size()], 1.6, 0x000000ff);
      gArrow = SDL_CreateTexture(R, SDL_PIXELFORMAT_ARGB8888, SDL_TEXTUREACCESS_STATIC, 24, 32); SDL_UpdateTexture(gArrow, nullptr, a.px.data(), 24 * 4); SDL_SetTextureBlendMode(gArrow, SDL_BLENDMODE_BLEND); }
    SDL_Joystick* joy = nullptr; for (int i = 0; i < SDL_NumJoysticks(); i++) { joy = SDL_JoystickOpen(i); if (!joy) continue; const char* nm = SDL_JoystickName(joy); printf("controller %d: %s\n", i, nm ? nm : "?"); padDefault(nm ? nm : ""); break; }
    padConfig("controls.cfg");
    installExamples();
    gAir.name = "CELLSEQ handheld";      // the station name listeners see
    { char full[4096]; if (realpath(dataDir.c_str(), full)) dataDir = full; if (realpath(appDir.c_str(), full)) appDir = full; }      // the file window walks up folders, so it needs whole paths
    if (!gfx::loadFonts(appDir + "/fonts")) { logLine("fonts missing in " + appDir + "/fonts"); return 1; }
    float sr = 48000.f;
    if (!gOffline) { SDL_AudioSpec want{}, have{}; want.freq = 48000; want.format = AUDIO_F32SYS; want.channels = 2; want.samples = 2048; want.callback = clockedAudioCb;
        gAudio = SDL_OpenAudioDevice(nullptr, 0, &want, &have, SDL_AUDIO_ALLOW_FREQUENCY_CHANGE); if (gAudio) { sr = (float)have.freq; gLatency = have.samples * 1.45 + 1200; gCbBudget = 1000.0 * have.samples / have.freq; } else toast("NO AUDIO DEVICE"); }
    printf("audio: %s, %.0f Hz\n", gAudio ? "open" : "none", sr);
    gRack.init(sr); {
        auto isDir = [](const std::string& p) { DIR* d = opendir(p.c_str()); if (!d) return false; closedir(d); return true; };
        std::string sd = getenv("CELLSEQ_SAMPLES") ? getenv("CELLSEQ_SAMPLES") : ""; if (sd.empty() || !isDir(sd)) { sd = "samples"; if (!isDir(sd)) sd = "../orca/samples"; if (!isDir(sd)) sd = "../lamina/samples"; }
        if (isDir(sd)) { gRack.initSamples(sd); printf("samples: %zu files (%s)\n", gRack.e.samples.size(), sd.c_str()); } }
    if (!gRack.load(synthPath().c_str())) giveDefaultVoices();
    if (!jsOpen()) { logLine("the app could not start"); return 1; }
    if (gAudio) SDL_PauseAudioDevice(gAudio, 0);
    gRecordPcm = wavPath != nullptr;
    if (gOffline) step(600); else { for (int i = 0; i < 20; i++) { JS_FreeValue(jcx, jsCall("__loop")); JS_FreeValue(jcx, jsCall("__draw")); SDL_Delay(5); } }
    if (open) { JS_FreeValue(jcx, jsCall("openPath", {jS(open)})); if (gOffline) step(600); }

    if (script) {      // test script, one step per line or space: u d l r a b x y l1 r1 l2 r2 n s m (buttons), name+ / name- hold and release,
        std::stringstream ss(script); std::string tk;                        // wN = wait N ms, @X,Y = pointer, click, rclick, shot:FILE, js:CODE (no spaces), text:STRING
        static const char* nm[N_BTN] = {"u", "d", "l", "r", "a", "b", "x", "y", "l1", "r1", "l2", "r2", "n", "s", "m"};
        while (ss >> tk) {
            if (tk.size() > 1 && tk[0] == 'w' && isdigit((unsigned char)tk[1])) { step(atof(tk.c_str() + 1)); continue; }
            if (tk[0] == '@') { double x = 0, y = 0; if (sscanf(tk.c_str() + 1, "%lf,%lf", &x, &y) == 2) JS_FreeValue(jcx, jsCall("__mouse", {JS_NewFloat64(jcx, x), JS_NewFloat64(jcx, y)})); }
            else if (tk == "click") { JS_FreeValue(jcx, jsCall("__mouseDown", {JS_FALSE})); step(30); JS_FreeValue(jcx, jsCall("__mouseUp", {JS_FALSE})); }
            else if (tk == "rclick") JS_FreeValue(jcx, jsCall("__rightClick"));
            else if (tk.rfind("shot:", 0) == 0) { gRedraw = true; step(50); present(tk.c_str() + 5); }
            else if (tk.rfind("js:", 0) == 0) { std::string code = "__n.log('js> ' + String(" + tk.substr(3) + "))"; jsEval(code, "test"); }
            else if (tk.rfind("text:", 0) == 0) { for (char c : tk.substr(5)) JS_FreeValue(jcx, jsCall("__type", {jS(std::string(1, c))})); }
            else { bool plus = tk.size() > 1 && tk.back() == '+', minus = tk.size() > 1 && tk.back() == '-'; std::string base = (plus || minus) ? tk.substr(0, tk.size() - 1) : tk; int bi = -1; for (int k = 0; k < N_BTN; k++) if (base == nm[k]) bi = k;
                if (bi < 0) { printf("script: unknown step %s\n", tk.c_str()); continue; } if (plus) press((Btn)bi); else if (minus) release((Btn)bi); else { press((Btn)bi); release((Btn)bi); } }
            step(60);
        }
    }
    if (gOffline) {
        if (shotPath) { gRedraw = true; step(50); present(shotPath); }
        if (wavPath) { writeWav(wavPath, gPcm, 48000); float pk = 0; for (float x : gPcm) pk = std::max(pk, std::fabs(x)); printf("wrote %s: %zu samples, %ld notes, peak %.1f dB\n", wavPath, gPcm.size() / 2, gNotes, 20 * log10(pk + 1e-9)); }
        printf("notes %ld, js errors %zu\n", gNotes, jsErrors.size()); gAir.end(); SDL_Quit(); return jsErrors.empty() ? 0 : 2;
    }

    int hatX = 0, hatY = 0; Uint32 hatNext = 0, lastDraw = 0, lastStick = SDL_GetTicks(), lastTick = SDL_GetTicks(); double ax = 0, ay = 0;
#ifdef __linux__
    const Uint32 frameMs = 33;
#else
    const Uint32 frameMs = 16;
#endif
    while (!gQuit) {
        SDL_Event ev;
        while (SDL_PollEvent(&ev)) {
            if (ev.type == SDL_QUIT) gQuit = true;
            else if (ev.type == SDL_KEYDOWN && !ev.key.repeat) keyDown(ev.key.keysym.sym, true); else if (ev.type == SDL_KEYUP) keyDown(ev.key.keysym.sym, false);
            else if (ev.type == SDL_MOUSEMOTION && !pg) JS_FreeValue(jcx, jsCall("__mouse", {JS_NewFloat64(jcx, ev.motion.x * 0.75), JS_NewFloat64(jcx, ev.motion.y * 0.75)}));
            else if (ev.type == SDL_MOUSEBUTTONDOWN && !pg) { if (ev.button.button == SDL_BUTTON_RIGHT) JS_FreeValue(jcx, jsCall("__rightClick")); else JS_FreeValue(jcx, jsCall("__mouseDown", {JS_NewBool(jcx, (SDL_GetModState() & KMOD_SHIFT) != 0)})); }
            else if (ev.type == SDL_MOUSEBUTTONUP && !pg) JS_FreeValue(jcx, jsCall("__mouseUp", {JS_NewBool(jcx, (SDL_GetModState() & KMOD_SHIFT) != 0)}));
            else if (ev.type == SDL_MOUSEWHEEL && !pg) JS_FreeValue(jcx, jsCall("__wheel", {JS_NewFloat64(jcx, -ev.wheel.x * 40), JS_NewFloat64(jcx, -ev.wheel.y * 40)}));
            else if (ev.type == SDL_JOYBUTTONDOWN) { if (ev.jbutton.button < 32 && gPadHas[ev.jbutton.button]) press(gPadMap[ev.jbutton.button]); }
            else if (ev.type == SDL_JOYBUTTONUP) { if (ev.jbutton.button < 32 && gPadHas[ev.jbutton.button]) release(gPadMap[ev.jbutton.button]); }
            else if (ev.type == SDL_JOYHATMOTION) {
                int nx = (ev.jhat.value & SDL_HAT_RIGHT) ? 1 : (ev.jhat.value & SDL_HAT_LEFT) ? -1 : 0, ny = (ev.jhat.value & SDL_HAT_DOWN) ? 1 : (ev.jhat.value & SDL_HAT_UP) ? -1 : 0;
                if (nx != hatX || ny != hatY) { if (hatX) release(hatX > 0 ? RIGHT : LEFT); if (hatY) release(hatY > 0 ? DOWN : UP); hatX = nx; hatY = ny; hatNext = SDL_GetTicks() + 280; if (nx) press(nx > 0 ? RIGHT : LEFT); else if (ny) press(ny > 0 ? DOWN : UP); }
            }
            else if (ev.type == SDL_JOYAXISMOTION && ev.jaxis.axis < 2) (ev.jaxis.axis ? ay : ax) = ev.jaxis.value / 32768.0;
            gRedraw = true;
        }
        Uint32 now = SDL_GetTicks();
        if ((hatX || hatY) && now > hatNext) { hatNext = now + 70; press(hatX ? (hatX > 0 ? RIGHT : LEFT) : (hatY > 0 ? DOWN : UP)); }
        if (now - lastStick >= 16) { double dt = std::min(50u, now - lastStick) / 1000.0; lastStick = now; double m = std::hypot(ax, ay);
            if (m > 0.18 && !pg) { double f = std::min(1.0, (m - 0.18) / 0.8), speed = 60 + 800 * f * f, dx = ax / m * speed * dt, dy = ay / m * speed * dt;
                if (held[L2]) JS_FreeValue(jcx, jsCall("__wheel", {JS_NewFloat64(jcx, dx), JS_NewFloat64(jcx, dy)})); else JS_FreeValue(jcx, jsCall("__stick", {JS_NewFloat64(jcx, dx), JS_NewFloat64(jcx, dy)})); gRedraw = true; } }
        JS_FreeValue(jcx, jsCall("__loop"));
        if (now - lastDraw >= frameMs) {
            lastDraw = now; serviceEtha(); serviceSamples(); gRack.tick((now - lastTick) / 1000.f); lastTick = now;
            bool painted = false; if (!pg) { JSValue p = jsCall("__draw"); painted = JS_ToBool(jcx, p) > 0; JS_FreeValue(jcx, p); }
            static Uint32 lastAll = 0; if (painted || gRedraw || pg || nameActive || (toastUntil && now - lastAll > 200)) { gRedraw = false; lastAll = now; present(nullptr); if (now > toastUntil) toastUntil = 0; }
        }
        SDL_Delay(2);
    }
    JS_FreeValue(jcx, jsCall("__quitSave"));
    gAir.end(); lockA(); gRack.allOff(); unlockA(); gRack.save(synthPath().c_str()); for (auto& p : gProcs) kill(p.second.pid, SIGKILL);
    if (gCbN) printf("audio: %ld blocks, average %.2f ms, slowest %.2f ms, %ld over the %.1f ms available\n", gCbN, gCbSum / gCbN, gCbMax, gCbLate, gCbBudget);
    if (gAudio) SDL_CloseAudioDevice(gAudio); SDL_Quit(); return 0;
}
