// What the Mac app gets from Electron and Node, provided by the handheld: files, MIDI (into the built-in synth), timers, dialogs.
'use strict'
var window = globalThis
window.innerWidth = VW; window.innerHeight = VH; window.devicePixelRatio = PIXEL
window.addEventListener = (t, f, o) => { (winEv[t] || (winEv[t] = [])).push({ f, capture: o === true || !!(o && o.capture) }) }
window.removeEventListener = () => {}
var navigator = { platform: 'Linux', userAgent: 'CELLSEQ handheld' }
var console = { log: (...a) => __log(a.join(' ')), warn: (...a) => __log(a.join(' ')), error: (...a) => __log(a.map(x => x && x.stack ? x + '\n' + x.stack : x).join(' ')) }
var performance = { now: () => __n.now() }

// ---------- timers ----------
var __timers = new Map(), __tid = 0, __due = null, __rafs = []
function __addTimer(f, ms, every, args) { const id = ++__tid; ms = Math.max(0, +ms || 0); __timers.set(id, { f, at: (__due !== null ? __due : __n.now()) + ms, every: every ? Math.max(1, ms) : 0, args }); return id }
var setTimeout = (f, ms, ...a) => __addTimer(f, ms, false, a), setInterval = (f, ms, ...a) => __addTimer(f, ms, true, a)
var clearTimeout = id => { __timers.delete(id) }, clearInterval = clearTimeout
var requestAnimationFrame = f => { __rafs.push(f); return 0 }
function __runTimers(now) {
  for (let guard = 0; guard < 500; guard++) {
    let best = null, id = 0
    for (const [i, t] of __timers) if (t.at <= now && (!best || t.at < best.at)) { best = t; id = i }
    if (!best) return
    __due = best.at
    if (best.every) { best.at += best.every; if (best.at < now - 250) best.at = now + best.every } else __timers.delete(id)
    try { best.f(...best.args) } catch (e) { console.error(e) }
    __due = null
  }
}
function __frame() { const r = __rafs; __rafs = []; for (const f of r) try { f(__n.now()) } catch (e) { console.error(e) } }
var queueMicrotask = f => Promise.resolve().then(f)

// ---------- Buffer ----------
class Buffer extends Uint8Array {
  static from(v, enc) {
    if (typeof v === 'string') return new Buffer(enc === 'latin1' || enc === 'binary' ? [...v].map(c => c.charCodeAt(0) & 255) : new Uint8Array(__n.utf8(v)))
    const b = new Buffer(v.length !== undefined ? v.length : v.byteLength); b.set(v.length !== undefined ? v : new Uint8Array(v)); return b
  }
  static alloc(n) { return new Buffer(n) }
  static isBuffer(x) { return x instanceof Buffer }
  static concat(list) { const b = new Buffer(list.reduce((a, x) => a + x.length, 0)); let o = 0; for (const x of list) { b.set(x, o); o += x.length } return b }
  toString(enc) { if (enc === 'latin1' || enc === 'binary') { let s = ''; for (const c of this) s += String.fromCharCode(c); return s } return __n.utf8s(this.buffer.slice(this.byteOffset, this.byteOffset + this.byteLength)) }
}
var TextEncoder = class { encode(s) { return new Uint8Array(__n.utf8(s)) } }

// ---------- modules ----------
const pathMod = {
  join: (...p) => pathMod.normalize(p.filter(x => x !== '').join('/')),
  normalize(p) { const abs = p.startsWith('/'), out = []; for (const s of p.split('/')) { if (!s || s === '.') continue; if (s === '..' && out.length && out[out.length - 1] !== '..') out.pop(); else out.push(s) } return (abs ? '/' : '') + out.join('/') || '.' },
  basename: (p, ext) => { let b = p.slice(p.lastIndexOf('/') + 1); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b },
  dirname: p => { const i = p.lastIndexOf('/'); return i < 0 ? '.' : p.slice(0, i) || '/' },
  extname: p => { const b = pathMod.basename(p), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : '' },
  resolve: (...p) => pathMod.join(...p),
}
const fsMod = {
  existsSync: p => __n.stat(p) !== 0,
  statSync(p) { const s = __n.stat(p); if (!s) throw new Error('ENOENT: ' + p); return { isFile: () => s === 1, isDirectory: () => s === 2, mtimeMs: __n.mtime(p), size: __n.size(p) } },
  readFileSync(p, o) { const a = __n.read(p); if (a === null) throw new Error('ENOENT: no such file ' + p); const b = new Buffer(a); const enc = typeof o === 'string' ? o : o && o.encoding; return enc ? b.toString(enc) : b },
  writeFileSync(p, d) { if (typeof d === 'string') d = new Uint8Array(__n.utf8(d)); else if (d instanceof ArrayBuffer) d = new Uint8Array(d); else if (Array.isArray(d)) d = new Uint8Array(d); if (!__n.write(p, d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength), false)) throw new Error('Could not write ' + p) },
  appendFileSync(p, d) { const u = new Uint8Array(__n.utf8(String(d))); __n.write(p, u.buffer, true) },
  mkdirSync(p) { __n.mkdir(p) },
  readdirSync: p => __n.readdir(p),
  rmSync() {}, cpSync() { throw new Error('the tools run from the app folder') }, unlinkSync: p => __n.unlink(p),
}
const osMod = { homedir: () => __n.home(), tmpdir: () => '/tmp' }
var process = { env: {}, platform: 'linux', versions: {}, resourcesPath: '' }

// the app's MIDI goes into the built-in synth: the same bytes the Mac would send to Ableton
let __midiSent = 0
class MidiOutput { getPortCount() { return 1 } getPortName() { return 'Smart Pro synth' } openPort() {} openVirtualPort() {} closePort() {} sendMessage(m) { __n.midi(m[0], m[1] || 0, m[2] || 0, __due !== null ? __due : __n.now()) } }

const childMod = {
  execFileSync(cmd, args) { if (__n.run([cmd, ...args]) !== 0) throw new Error(cmd + ' failed') },
  execFile(cmd, args, opts, cb) {
    const id = __n.spawn([cmd, ...args]); const t0 = __n.now()
    const poll = () => { const r = __n.poll(id); if (r === null) { if (__n.now() - t0 > ((opts && opts.timeout) || 60000) * 3) { __n.kill(id); return cb(new Error('timed out'), '', '') } return setTimeout(poll, 100) } cb(r[0] ? new Error('exit ' + r[0]) : null, r[1], r[2]) }
    setTimeout(poll, 50)
  },
  spawn() { throw new Error('not on the handheld') },
}

const xlsxFace = () => {
  if (!globalThis.__XLSX) { const module = { exports: {} }; new Function('module', 'exports', __n.readText(__appDir + '/vendor/xlsx.full.min.js'))(module, module.exports); const X = module.exports.utils ? module.exports : globalThis.XLSX; globalThis.__XLSX = X }
  const X = globalThis.__XLSX
  return Object.assign({}, X, {
    readFile: (p, o) => X.read(fsMod.readFileSync(p), Object.assign({ type: 'array' }, o)),
    writeFile: (book, p, o) => fsMod.writeFileSync(p, new Uint8Array(X.write(book, Object.assign({ type: 'array', bookType: 'xlsx' }, o)))),
  })
}

const __modules = new Map()
function __loader(dir) {
  return function require(name) {
    if (name === 'fs') return fsMod; if (name === 'path') return pathMod; if (name === 'os') return osMod; if (name === 'child_process') return childMod
    if (name === 'electron') return electronMod; if (name === 'midi' || name === '@julusian/midi') return { Output: MidiOutput }
    if (name === 'url') return { pathToFileURL: p => ({ href: 'file://' + p }), fileURLToPath: u => u.replace(/^file:\/\//, '') }
    if (name === 'xlsx') return xlsxFace()
    if (name === 'net') throw new Error('no Ableton Link on the handheld')
    const p = pathMod.join(dir, name)
    let m = __modules.get(p); if (m) return m.exports
    m = { exports: {} }; __modules.set(p, m)
    const src = __n.readText(p); if (src === null) throw new Error('missing module ' + p)
    if (p.endsWith('.json')) m.exports = JSON.parse(src)
    else (0, eval)('(function (module, exports, require, __dirname, __filename) {' + src + '\n})\n//# sourceURL=' + p)(m, m.exports, __loader(pathMod.dirname(p)), pathMod.dirname(p), p)
    return m.exports
  }
}

// ---------- electron ----------
let __clip = ''
const __ipc = {}
const DIALOGS = {
  'open-file-dialog': { open: ['cellwb', 'xlsx', 'xls', 'csv', 'txt'], title: 'Open a spreadsheet' },
  'open-image-dialog': { open: ['png', 'jpg', 'jpeg', 'gif', 'bmp'], title: 'Open a picture' },
  'open-orca-dialog': { open: ['orca', 'txt'], title: 'Open an Orca patch' },
  'open-samples-dialog': { open: ['wav', 'aif', 'aiff', 'mp3', 'flac', 'ogg', 'm4a'], title: 'Open a sound' },
  'open-folder-dialog': { open: [], title: 'Choose a folder' },
  'save-wb-dialog': { save: 'workbook.cellwb', title: 'Save workbook' },
  'save-xlsx-dialog': { save: 'workbook.xlsx', title: 'Export as Excel' },
  'save-csv-dialog': { save: 'workbook-grid.csv', title: 'Export this tab as CSV' },
  'save-wav-dialog': { save: 'cellseq-take.wav', title: 'Save recording' },
  'save-take-dialog': { save: 'cellseq-take.json', title: 'Save take' },
}
const electronMod = {
  webFrame: { getZoomFactor: () => 1 },
  ipcRenderer: { invoke: (name, ...a) => DIALOGS[name] ? __fileDialog(DIALOGS[name]) : Promise.resolve({ canceled: true, filePaths: [] }), on: (n, f) => { __ipc[n] = f }, send: n => { if (n === 'quit') __n.quit() } },
  clipboard: { readText: () => __clip, writeText: t => { __clip = String(t) } },
  shell: { showItemInFolder() {} }, webUtils: { getPathForFile: f => f.path },
}

// ---------- browser objects ----------
var localStorage = {
  _d: null, load() { if (!this._d) { try { this._d = JSON.parse(fsMod.readFileSync(__dataDir + '/settings.json', 'utf8')) } catch (e) { this._d = {} } } return this._d },
  getItem(k) { const v = this.load()[k]; return v === undefined ? null : v }, setItem(k, v) { this.load()[k] = String(v); try { fsMod.writeFileSync(__dataDir + '/settings.json', JSON.stringify(this._d)) } catch (e) {} },
}
var ResizeObserver = class { constructor(f) { this.f = f; this.seen = [] } observe(el) { this.seen.push({ el, w: -1, h: -1 }); __observers.push(this) } disconnect() {} }
var __observers = []
function __afterLayout() { for (const o of __observers) for (const s of o.seen) if (s.el.box.w !== s.w || s.el.box.h !== s.h) { s.w = s.el.box.w; s.h = s.el.box.h; setTimeout(() => o.f([{ target: s.el }]), 0) } }
var Image = class { set src(v) { const p = v.replace(/^file:\/\//, ''); this.__path = p; setTimeout(() => { const d = __n.imageInfo(p); if (!d) return this.onerror && this.onerror(); this.naturalWidth = this.width = d[0]; this.naturalHeight = this.height = d[1]; this.onload && this.onload() }, 0) } }

var require = __loader(__appDir + '/src'), __dirname = __appDir + '/src', module = { exports: {} }
