'use strict'
// CELLSEQ core for the Mac app: a line-for-line port of CellseqCore (Engine.swift, Formula.swift, Workbook.swift, Plugin.swift) so the Mac app and the iPad plugin behave identically.
// No DOM, no MIDI: it only turns grids + ticks into note events.  test/parity.js checks it against the Swift core with the same seeded random numbers.
//
//  CELLSEQ language: a CSV grid.  Row 1 = headers.  A bang walks east one cell per tick (a 16th note).  A number n plays scale step n (0 = the root; 1 = the second note of the scale),
//  and the bang then hops n-1 cells.  0 drops the bang to the next row.  Letters are operators (A-Z and symbols).  =A1 / =NAME!C4*2 are Excel-style formulas.
const SCALE_LIST = require('./scales.json')
const SCALES = {}; const SCALE_ORDER = []
for (const [n, s] of SCALE_LIST) { SCALES[n] = s; SCALE_ORDER.push(n) }
const ROOT_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// ── random numbers ─────────────────────────────────────────────────────
// SplitMix64 (BigInt, identical to the Swift core: used by the tests) and a fast Math.random version for the app.
function splitMix(seed) {
  const M = (1n << 64n) - 1n; let s = BigInt.asUintN(64, BigInt(seed))
  const next = () => { s = (s + 0x9E3779B97F4A7C15n) & M; let z = s; z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M; z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M; return z ^ (z >> 31n) }
  const double = () => Number(next() >> 11n) / 9007199254740992
  return { double, int: n => n <= 0 ? 0 : Math.floor(double() * n) }
}
function fastRandom() { const double = () => Math.random(); return { double, int: n => n <= 0 ? 0 : Math.floor(Math.random() * n) } }

const roundHalfAway = x => (x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5))      // Swift's .rounded()
const roundHalfUp = x => F.safeInt(Math.floor(x + 0.5))      // (clamped like the Swift core, which would trap on a huge number)

// ── cells ──────────────────────────────────────────────────────────────
//   {t:'e'} empty   {t:'n', v}   {t:'o', op, raw}   {t:'f', raw} (a formula)
const EMPTY = Object.freeze({ t: 'e' })
function parseDouble(raw) {
  const s = String(raw).trim()
  let i = 0, neg = false
  if (i >= s.length) return null
  if (s[i] === '-') { neg = true; i++ }
  if (i >= s.length || !(s[i] >= '0' && s[i] <= '9')) return null
  let num = '', dot = false
  for (; i < s.length; i++) { const ch = s[i]; if (ch >= '0' && ch <= '9') num += ch; else if (ch === '.' && !dot) { dot = true; num += ch } else break }
  const v = Number(num); if (!isFinite(v)) return null
  return neg ? -v : v
}
function parseCell(raw) {
  if (raw === null || raw === undefined) return EMPTY
  const s = String(raw).trim()
  if (!s || s === 'nan' || s === 'N/A' || s === '-' || s === 'null') return EMPTY
  if (s[0] === '=' && s.length > 1) return { t: 'f', raw: s }
  const v = parseDouble(s); if (v !== null) return { t: 'n', v: roundHalfUp(v) }
  const mu = parseMusic(s); if (mu) return mu
  return { t: 'o', op: s[0].toUpperCase(), raw: s }
}
// note names (C#4, Bb3: letter, optional # or b, octave) and chord names (Am7, Cmaj7@3: root + quality, optional @octave)
const CHORDS = [['maj7', [0, 4, 7, 11]], ['maj9', [0, 4, 7, 11, 14]], ['min7', [0, 3, 7, 10]], ['dom7', [0, 4, 7, 10]], ['add9', [0, 4, 7, 14]], ['sus2', [0, 2, 7]], ['sus4', [0, 5, 7]], ['maj', [0, 4, 7]], ['min', [0, 3, 7]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['m7', [0, 3, 7, 10]], ['M7', [0, 4, 7, 11]], ['m9', [0, 3, 7, 10, 14]], ['m6', [0, 3, 7, 9]], ['m', [0, 3, 7]], ['M', [0, 4, 7]], ['5', [0, 7]]]
function parseMusic(s) {
  const c = Array.from(s)
  if (!c.length || !'ABCDEFG'.includes(c[0])) return null
  const pcs = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  let pc = pcs[c[0]], i = 1
  if (i < c.length && c[i] === '#') { pc += 1; i++ } else if (i < c.length && c[i] === 'b' && i + 1 < c.length) { pc -= 1; i++ }
  pc = ((pc % 12) + 12) % 12
  const rest = c.slice(i).join('')
  if (/^-?\d{1,2}$/.test(rest)) { const o = parseInt(rest, 10); if (rest.length <= 2 && o >= -1 && o <= 9) return { t: 'm', midi: (o + 1) * 12 + pc, raw: s } }
  let q = rest, oct = -99
  const at = rest.indexOf('@')
  if (at >= 0) { q = rest.slice(0, at); const ot = rest.slice(at + 1); if (!/^-?\d+$/.test(ot)) return null; const o = parseInt(ot, 10); if (o < -1 || o > 9) return null; oct = o }
  if (!q) return null
  const hit = CHORDS.find(x => x[0] === q); if (!hit) return null
  return { t: 'c', pc, oct, ivs: hit[1], raw: s }
}
function letterToCol(L) { let n = 0; for (const ch of L.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }
function colLetter(c) { let s = ''; c++; while (c > 0) { s = String.fromCharCode(65 + ((c - 1) % 26)) + s; c = Math.floor((c - 1) / 26) } return s }
const sendRegex = /^\}\s*(?:([A-Za-z0-9_]+)!)?([A-Za-z]{1,2})(\d+)/
function regexParts(re, s) { const m = re.exec(s); if (!m) return null; return [m[1] || null, parseInt(m[3], 10) - 1, letterToCol(m[2])] }

// ── triggers  ">3/8c4%60v90once" ───────────────────────────────────────
function parseTrigger(raw) {
  const s = String(raw).toLowerCase().replace(/\s+/g, '')
  const p = { off: s.includes('off'), once: s.includes('once'), loop: true, every: 0, hits: 0, steps: 0, prob: 100, vmax: 110, ch: null }
  let m
  if ((m = /(\d+)\/(\d+)/.exec(s))) { p.hits = parseInt(m[1], 10); p.steps = Math.max(1, parseInt(m[2], 10)) }
  else if ((m = /^>(\d+)/.exec(s))) p.every = Math.max(1, parseInt(m[1], 10))
  if ((m = /%(\d+)/.exec(s))) p.prob = Math.min(100, parseInt(m[1], 10))
  if ((m = /c(\d+)/.exec(s))) p.ch = Math.max(1, Math.min(16, parseInt(m[1], 10))) - 1
  if ((m = /v(\d+)/.exec(s))) p.vmax = Math.max(1, Math.min(127, parseInt(m[1], 10)))
  p.loop = p.hits === 0 && p.every === 0 && !p.once
  return p
}

const F = require('./formula.js')
const { shiftFormula, numToStr } = F

// ── the engine (one tab) ───────────────────────────────────────────────
class Engine {
  static nextEid = 0
  constructor(rng) {
    this.rng = rng || fastRandom()
    this.rows = 0; this.cols = 0; this.grid = []; this.headers = []; this.gMin = 0; this.gMax = 35; this.gridVersion = 0; this.loadedGrid = []
    this.bpm = 70; this.scale = 'minor'; this.root = 0; this.octMin = 2; this.octMax = 5
    this.loopBars = 8                                // loop escape: a bang that visits no NEW cell for this many bars leaves the loop (always on, per tab)
    this.dataMode = 'raw'                            // raw | x10 | x100 | x1000 | fit
    this.numText = []; this.fitLo = 0; this.fitHi = 0; this._sig = 'raw'
    this.colMask = null; this.rowMask = null         // Set of switched-on columns / rows (null = all)
    this.startR = 0; this.startC = 0; this.multiChannel = false; this.midiChannel = 0; this.colChannel = []; this.chanLock = null; this.colNote = []
    this.isMaster = false; this.autoStart = true
    this.trigState = new Map(); this.portState = new Map(); this.sendsThisTick = 0
    this.trigCache = []; this.trigVersion = -1; this.trigRows = -1
    this.host = null; this.parse = parseCell
    this.polyCap = 2; this.density = 1
    this.tick = 0; this.bangCount = 0; this.bangs = []; this.bangId = 0
    this.interrupted = false; this.interruptTicks = 0; this.respawnAt = []; this.pending = []
    this.channelBands = []; this.maxBangs = 512; this.fastJump = true
    this.rowEndCache = []; this.rowEndVersion = -1; this.cycleLen = 0
    // the active cells (play columns / rows): a bang is CONTAINED to them - it walks only over active cells, as if the others were not in the sheet
    this.rhythmVersion = -1; this.rhythmFlag = false
    this.aRows = []; this.aCols = []; this.rowIdx = []; this.colIdx = []; this.rowEndC = []; this.cycleLenM = 0; this.activeVersion = -1; this.activeRowsN = -1; this.activeColsN = -1
    this.hits = []                                   // cells where a note fired during the last step (for the screen)
    this.stepSeq = false; this.seqRow = -1           // STEP SEQUENCER sheet: no bangs. Each tick plays the next ROW (top to bottom, looping): every dot (or number / note) in it sounds, on its column's MIDI channel. Rows = steps, columns = voices.
    this.noteLen = 0; this.ccMode = false; this.lastCC = new Map(); this.ccOut = []; this.astCache = new Map()
    this.stepEnv = { depth: 0, cache: new Map(), rand: () => this.rng.double() }
    this.eid = ++Engine.nextEid
    this.zones = []; this.zoneProps = []; this.zoneKids = []; this.zoneParent = null; this.zoneRect = null; this.zoneRngMake = null; this.scaleOverride = null; this.zoneIdx = -1; this.zoneRatio = 1; this.zoneAcc = 0        // ZONES: rectangles whose bangs and Gloops are shut in (and everyone else shut out); each zone runs as a small contained engine on the same cells
    this.gloopEvents = []; this.blobs = []; this.homeBlobs = []; this.blobCool = new Map(); this.blobId = 0; this.blobHomeCache = []; this.blobHomeVersion = -1; this.blobHomeRows = -1; this.booms = []; this.boomSeq = 0     // Gloop
  }
  // loading: rows of raw strings WITHOUT the header row
  load(headers, rawRows) {
    const cols = Math.min(headers.length, 1000), rowsN = Math.min(rawRows.length, 10000)
    const g = [], texts = []
    for (let r = 0; r < rowsN; r++) {
      const row = [], trow = []
      for (let c = 0; c < cols; c++) {
        const raw = c < rawRows[r].length ? rawRows[r][c] : null
        const cell = this.parse(raw === null ? '' : String(raw))
        trow.push(cell.t === 'n' ? String(raw).trim() : null)
        row.push(cell)
      }
      g.push(row); texts.push(trow)
    }
    this.grid = g; this.numText = texts; this.rows = rowsN; this.cols = cols; this.headers = headers.slice(0, cols)
    this.colMask = null; this.rowMask = null
    this.startR = Math.min(this.startR, Math.max(0, rowsN - 1)); this.startC = Math.min(this.startC, Math.max(0, cols - 1))
    this.recomputeSteps()
    this.loadedGrid = this.grid.map(r => r.slice())
    this.buildBands()
  }
  sig() { return this.dataMode + (this.dataMode === 'fit' ? '|' + this.scale + '|' + this.octMin + '|' + this.octMax : '') }
  stepFor(v) {
    switch (this.dataMode) {
      case 'raw': return roundHalfUp(v)
      case 'x10': return roundHalfUp(v * 10)
      case 'x100': return roundHalfUp(v * 100)
      case 'x1000': return roundHalfUp(v * 1000)
      default: {
        const sc = SCALES[this.scale] || SCALES.minor
        const n = Math.max(2, sc.length * Math.max(1, this.octMax - this.octMin + 1))
        if (this.fitHi <= this.fitLo) return 1
        return 1 + roundHalfAway((v - this.fitLo) / (this.fitHi - this.fitLo) * (n - 1))
      }
    }
  }
  recomputeSteps() {
    this._sig = this.sig()
    if (this.dataMode === 'fit') {
      let lo = Infinity, hi = -Infinity
      for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) { const t = this.numText[r][c]; const v = t === null ? null : parseDouble(t); if (v !== null) { lo = Math.min(lo, v); hi = Math.max(hi, v) } }
      if (lo === Infinity) { lo = 0; hi = 0 }
      this.fitLo = lo; this.fitHi = hi
    }
    let lo = Infinity, hi = -Infinity
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
      const t = this.numText[r][c]; const v = t === null ? null : parseDouble(t)
      if (v !== null) this.grid[r][c] = { t: 'n', v: this.stepFor(v) }
      const x = this.grid[r][c]; if (x.t === 'n') { lo = Math.min(lo, x.v); hi = Math.max(hi, x.v) }
    }
    if (lo === Infinity) { lo = 0; hi = 35 }
    this.gMin = lo; this.gMax = hi; this.gridVersion++
  }
  formulaStep(v) { const n = this.stepFor(v); return n === 0 ? null : n }
  buildBands() {
    const cols = this.cols
    const numCh = Math.max(1, Math.min(cols, 8)), base = Math.floor(cols / numCh), rem = cols % numCh
    this.channelBands = []; let ci = 0
    for (let ch = 0; ch < numCh; ch++) { const w = base + (ch < rem ? 1 : 0); this.channelBands.push({ ch, start: ci, end: ci + w - 1 }); ci += w }
  }
  voiceFor(col) { for (const b of this.channelBands) if (col >= b.start && col <= b.end) return b.ch; return 0 }
  midiChannelFor(col) { return this.multiChannel ? this.voiceFor(col) : this.midiChannel }
  channelFor(b) {
    if (b.tp && b.tp.ch !== null) return b.tp.ch
    if (b.c < this.colChannel.length && this.colChannel[b.c] !== null && this.colChannel[b.c] !== undefined) return this.colChannel[b.c]
    return this.midiChannelFor(b.c)
  }
  // pitch: step n -> MIDI note (always in the scale: folds modulo scale length x octave range)
  scl() { return this.scaleOverride || SCALES[this.scale] || SCALES.minor }       // the notes this engine plays in (a zone can play in a related key)
  valueToNote(v) {
    const sc = this.scl()
    const total = sc.length * (this.octMax - this.octMin + 1)
    const folded = ((v % total) + total) % total
    const octIdx = Math.floor(folded / sc.length), noteIdx = folded % sc.length
    return Math.max(0, Math.min(127, (this.octMin + octIdx + 1) * 12 + this.root + sc[noteIdx]))
  }
  cell(r, c) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return EMPTY
    if (this.colMask && !this.colMask.has(c)) return EMPTY
    if (this.rowMask && !this.rowMask.has(r)) return EMPTY
    if (this.zones.length && this.zoneAt(r, c) >= 0) return EMPTY                  // the cells of a zone do not exist for anything outside it
    return this.grid[r][c]
  }
  // a RHYTHM sheet: nothing in it but dots (hits) and empty cells. Its rows keep their full width (an empty cell is a rest, a row never ends early) and Gloop never enters it.
  get isRhythm() {
    if (this.rhythmVersion !== this.gridVersion) {
      let dots = 0, other = false
      outer: for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) { const x = this.grid[r][c]; if (x.t === 'e') continue; if (x.t === 'o' && x.op === '.') dots++; else { other = true; break outer } }
      this.rhythmFlag = dots > 0 && !other; this.rhythmVersion = this.gridVersion
    }
    return this.rhythmFlag
  }
  rowEnd(r) {
    if (r < 0 || r >= this.rows) return -1
    const row = this.grid[r]
    if (this.isRhythm) { if (this.hasMask) { this.refreshActive(); return this.aCols.length ? this.aCols[this.aCols.length - 1] : -1 } return this.cols - 1 }
    if (this.hasMask) { for (let c = this.cols - 1; c >= 0; c--) if (this.cell(r, c).t !== 'e') return c; return -1 }       // only active cells count
    for (let c = this.cols - 1; c >= 0; c--) if (row[c].t !== 'e') return c
    return -1
  }
  // containment to the active cells
  get hasMask() { return this.colMask !== null || this.rowMask !== null }
  refreshActive() {
    if (this.activeVersion === this.gridVersion && this.activeRowsN === this.rows && this.activeColsN === this.cols) return
    this.aRows = []; for (let r = 0; r < this.rows; r++) if (!this.rowMask || this.rowMask.has(r)) this.aRows.push(r)
    this.aCols = []; for (let c = 0; c < this.cols; c++) if (!this.colMask || this.colMask.has(c)) this.aCols.push(c)
    this.rowIdx = new Array(this.rows).fill(-1); this.aRows.forEach((r, i) => { this.rowIdx[r] = i })
    this.colIdx = new Array(this.cols).fill(-1); this.aCols.forEach((c, i) => { this.colIdx[c] = i })
    const rhythm = this.isRhythm
    this.rowEndC = this.aRows.map(r => { if (rhythm) return this.aCols.length - 1; let e = -1; this.aCols.forEach((c, i) => { if (this.grid[r][c].t !== 'e') e = i }); return e })
    this.cycleLenM = this.rowEndC.reduce((a, e) => a + Math.max(e, 0) + 1, 0)
    this.activeVersion = this.gridVersion; this.activeRowsN = this.rows; this.activeColsN = this.cols
  }
  nextCol(c) { this.refreshActive(); for (const x of this.aCols) if (x > c) return x; return null }
  prevCol(c) { this.refreshActive(); for (let i = this.aCols.length - 1; i >= 0; i--) if (this.aCols[i] < c) return this.aCols[i]; return null }
  nextRowWrap(r) { this.refreshActive(); for (const x of this.aRows) if (x > r) return x; return this.aRows.length ? this.aRows[0] : 0 }
  prevRowWrap(r) { this.refreshActive(); for (let i = this.aRows.length - 1; i >= 0; i--) if (this.aRows[i] < r) return this.aRows[i]; return this.aRows.length ? this.aRows[this.aRows.length - 1] : 0 }
  snapActive(b) {                                      // a bang that ended up on an inactive cell (a teleport, a spawn, a mask change) moves on to the next active cell
    if (!this.hasMask) return
    this.refreshActive()
    if (!this.aRows.length || !this.aCols.length || b.r < 0 || b.r >= this.rows || b.c < 0 || b.c >= this.cols) return
    if (this.rowIdx[b.r] >= 0 && this.colIdx[b.c] >= 0) return
    if (this.rowIdx[b.r] >= 0) { const nc = this.nextCol(b.c); if (nc !== null) { b.c = nc; return } }
    b.r = this.nextRowWrap(b.r); b.c = this.aCols[0]
  }
  advanceMasked(b, steps) {                            // a number's jump inside the active cells only (counted in active columns / rows)
    if (steps <= 0) return
    this.refreshActive()
    if (!this.aRows.length || !this.aCols.length) return
    this.snapActive(b)
    let ri = this.rowIdx[b.r], ci = this.colIdx[b.c], k = steps
    const end = Math.max(this.rowEndC[ri], 0), toEnd = ci <= end ? end - ci + 1 : 1
    if (k < toEnd) { b.c = this.aCols[ci + k]; return }
    k -= toEnd; ri = (ri + 1) % this.aRows.length; ci = 0
    if (this.cycleLenM > 0) k %= this.cycleLenM
    for (;;) {
      const t = Math.max(this.rowEndC[ri], 0) + 1
      if (k < t) { b.r = this.aRows[ri]; b.c = this.aCols[k]; return }
      k -= t; ri = (ri + 1) % this.aRows.length
    }
  }
  setCellRaw(r, c, v) { if (this.blockedFor(r, c)) return; this.grid[r][c] = v; if (r < this.numText.length && c < this.numText[r].length) this.numText[r][c] = null; this.gridVersion++ }
  refreshRowEnds() {
    if (this.rowEndVersion === this.gridVersion && this.rowEndCache.length === this.rows) return
    this.rowEndCache = []; for (let r = 0; r < this.rows; r++) this.rowEndCache.push(this.rowEnd(r))
    this.cycleLen = this.rowEndCache.reduce((a, e) => a + Math.max(e, 0) + 1, 0)
    this.rowEndVersion = this.gridVersion
  }
  // exactly `steps` times: c += 1; if c >= cols || c > rowEnd(r) { c = 0; r += 1 }  in O(rows)
  advance(b, steps) {
    if (steps <= 0) return
    this.refreshRowEnds()
    let k = steps
    const re = Math.max(this.rowEndCache[b.r], 0)
    const toEnd = b.c <= re ? re - b.c + 1 : 1
    if (k < toEnd) { b.c += k; return }
    k -= toEnd; b.r = (b.r + 1) % this.rows; b.c = 0
    if (this.cycleLen > 0) k %= this.cycleLen
    for (;;) {
      const t = Math.max(this.rowEndCache[b.r], 0) + 1
      if (k < t) { b.c = k; return }
      k -= t; b.r = (b.r + 1) % this.rows
    }
  }
  advanceHomed(b, steps) {
    if (steps <= 0) return
    if (this.hasMask) {                                  // the same rules, counted in active columns
      this.refreshActive()
      const ri = this.rowIdx[b.r], ci0 = this.colIdx[b.c]
      if (ri === undefined || ri < 0 || ci0 === undefined || ci0 < 0) return
      const endC = this.rowEndC[ri], hi = this.colIdx[b.homeC]
      if (b.homeR >= 0 && b.tp && b.tp.loop && hi !== undefined && hi >= 0 && ci0 >= hi && ci0 <= endC) { const P = endC - hi + 1; b.c = this.aCols[hi + ((ci0 - hi) + steps) % P]; return }
      if (!(b.tp && b.tp.loop) && ci0 <= endC) { if (ci0 + steps > endC) b.dead = true; else b.c = this.aCols[ci0 + steps]; return }
      for (let j = 0; j < Math.min(steps, 100000); j++) { const nc = this.nextCol(b.c); if (nc !== null && nc <= this.rowEnd(b.r)) b.c = nc; else { this.wrapRow(b); if (b.dead) break } }
      return
    }
    const end = this.rowEnd(b.r)
    if (b.homeR >= 0 && b.tp && b.tp.loop && b.c >= b.homeC && b.c <= end) { const P = end - b.homeC + 1; b.c = b.homeC + ((b.c - b.homeC) + steps) % P; return }
    if (!(b.tp && b.tp.loop) && b.c <= end) { if (b.c + steps > end) b.dead = true; else b.c += steps; return }
    for (let j = 0; j < Math.min(steps, 100000); j++) { b.c++; if (b.c >= this.cols || b.c > this.rowEnd(b.r)) { this.wrapRow(b); if (b.dead) break } }
  }
  // ── ZONES ─────────────────────────────────────────────────────────────
  // A zone is a rectangle you select and shut off: a bang inside it stays inside (left to right, row by row, wrapping within the zone), the rest of the sheet carries on around it,
  // and nothing else can get in: bangs skip over its cells as if they were not there, Gloops bounce off its edge, and nothing outside edits it.
  zoneAt(r, c) { for (let i = 0; i < this.zones.length; i++) { const z = this.zones[i]; if (r >= z[0] && r <= z[2] && c >= z[1] && c <= z[3]) return i } return -1 }
  inOwnZone(r, c) { const z = this.zoneRect; return !!z && r >= z[0] && r <= z[2] && c >= z[1] && c <= z[3] }
  blockedFor(r, c) { return this.zoneParent ? !this.inOwnZone(r, c) : (this.zones.length > 0 && this.zoneAt(r, c) >= 0) }       // a cell this engine's Gloops and ops must leave alone
  get allBangs() { return this.zoneKids.length ? this.bangs.concat(...this.zoneKids.map(k => k.bangs)) : this.bangs }
  setZones(list) {                                                          // rebuild the zones: bangs already inside a zone are kept inside it
    const all = this.bangs.concat(...this.zoneKids.map(k => k.bangs))
    const kept = [], props = []
    for (const zi of (list || [])) {
      const z = Array.isArray(zi) ? zi : (zi && Array.isArray(zi.r) ? zi.r.concat(zi.start && zi.start.length === 2 ? zi.start : []) : null), po = (zi && !Array.isArray(zi)) ? zi : {}
      if (!z || (z.length !== 4 && z.length !== 6) || !z.every(Number.isInteger)) continue
      const q = [Math.max(0, Math.min(z[0], z[2])), Math.max(0, Math.min(z[1], z[3])), Math.min(this.rows - 1, Math.max(z[0], z[2])), Math.min(this.cols - 1, Math.max(z[1], z[3]))]
      if (q[0] > q[2] || q[1] > q[3] || kept.some(o => !(q[2] < o[0] || q[0] > o[2] || q[3] < o[1] || q[1] > o[3]))) continue         // no overlapping zones
      if (z.length === 6 && z[4] >= q[0] && z[4] <= q[2] && z[5] >= q[1] && z[5] <= q[3]) q.push(z[4], z[5])          // an optional start cell: the zone starts a bang there on every Play
      kept.push(q)
      const gate = g => (Array.isArray(g) && g.length === 2 && g.every(Number.isInteger) && g[0] >= q[0] && g[0] <= q[2] && g[1] >= q[1] && g[1] <= q[3] && (g[0] === q[0] || g[0] === q[2] || g[1] === q[1] || g[1] === q[3])) ? [g[0], g[1]] : null      // a gate is a cell on the zone's border
      let gin = gate(po.gin), gout = gate(po.gout); if (gin && gout && gin[0] === gout[0] && gin[1] === gout[1]) gout = null
      props.push({ speed: ZONE_SPEEDS.includes(po.speed) ? po.speed : '1', key: ZONE_KEYS.includes(po.key) ? po.key : 'home', ch: Number.isInteger(po.ch) && po.ch >= 0 && po.ch <= 15 ? po.ch : null, gin, gout })
    }
    for (const k of this.zoneKids) for (const b of k.blobs) b.dead = true
    this.zones = this.zoneParent ? [] : kept; this.zoneProps = this.zoneParent ? [] : props
    this.zoneKids = this.zones.map((z, i) => this.makeKid(z, i))
    this.bangs = []
    for (const b of all) { const zi = this.zoneAt(b.r, b.c); if (zi >= 0) this.zoneKids[zi].bangs.push(b); else this.bangs.push(b) }
    for (const b of this.blobs) if (this.zones.length && this.zoneAt(b.r, b.c) >= 0) b.dead = true
    this.gridVersion++
  }
  makeKid(z, i) {
    const k = new Engine(this.zoneRngMake ? this.zoneRngMake(i) : fastRandom())
    k.zoneParent = this; k.zoneIdx = i; k.zoneRect = z.slice(0, 4); k.autoStart = false; k.isMaster = this.isMaster; k.bangId = (i + 1) * 100000; k.blobId = (i + 1) * 100000
    k.startR = z[0]; k.startC = z[1]; k.host = this.host
    this.relinkKid(k)
    k.setMasks(colLetter(z[1]) + '-' + colLetter(z[3]), (z[0] + 1) + '-' + (z[2] + 1))
    return k
  }
  relinkKid(k) {                                                             // a zone engine works on the very same cells and settings as its sheet
    k.rows = this.rows; k.cols = this.cols; k.grid = this.grid; k.numText = this.numText; k.headers = this.headers; k.loadedGrid = this.loadedGrid
    k.scale = this.scale; k.root = this.root; k.octMin = this.octMin; k.octMax = this.octMax; k.bpm = this.bpm; k.polyCap = this.polyCap; k.multiChannel = this.multiChannel; k.midiChannel = this.midiChannel
    k.colChannel = this.colChannel; k.chanLock = this.chanLock; k.noteLen = this.noteLen; k.loopBars = this.loopBars; k.maxBangs = this.maxBangs; k.dataMode = this.dataMode; k.fastJump = this.fastJump; k.host = this.host
    k.gMin = this.gMin; k.gMax = this.gMax; k.fitLo = this.fitLo; k.fitHi = this.fitHi; k.gridVersion = this.gridVersion; k._sig = this._sig
    const p = this.zoneProps[k.zoneIdx]                                      // the zone's own speed, key and channel
    if (p) {
      k.zoneRatio = parseRatio(p.speed)
      if (p.key !== 'home') { const ki = zoneKeyOf(this.scale, this.root, p.key); k.root = ki.root; k.scaleOverride = ki.intervals } else k.scaleOverride = null
      if (p.ch !== null) { k.midiChannel = p.ch; k.multiChannel = false; k.colChannel = [] }
    }
  }
  stepKids(out) {
    for (let i = 0; i < this.zoneKids.length; i++) {
      const k = this.zoneKids[i]; this.relinkKid(k)
      k.zoneAcc += k.zoneRatio; const n = Math.floor(k.zoneAcc); k.zoneAcc -= n          // the zone's own speed: a fraction of the sheet's clock
      for (let j = 0; j < n; j++) {
        const ev = k.step()
        for (const e of ev) out.push(e)
        for (const h of k.hits) this.hits.push(h)
        for (const g of k.gloopEvents) this.gloopEvents.push(g)
        if (k.gridVersion > this.gridVersion) this.gridVersion = k.gridVersion            // what the zone's Gloops and operators did to the cells counts for the sheet too
        this.zoneExit(i, k)
      }
    }
  }
  // GATES: a zone may have ONE exit and ONE entry, each a cell on its border. A bang that reaches the exit leaves into the sheet (carrying on the way out); a bang from outside that lands exactly on the entry goes in.
  zoneExit(i, k) {
    const g = this.zoneProps[i] && this.zoneProps[i].gout; if (!g) return
    const z = this.zones[i]
    for (const b of k.bangs.slice()) {
      if (b.r !== g[0] || b.c !== g[1]) continue
      k.bangs = k.bangs.filter(x => x !== b)
      if (b.c === z[3]) { b.dr = 0; b.dc = 1 } else if (b.c === z[1]) { b.dr = 0; b.dc = -1 } else if (b.r === z[0]) { b.dr = -1; b.dc = 0 } else { b.dr = 1; b.dc = 0 }
      this.bangs.push(b)
    }
  }
  tryEnter(b) {
    const zi = this.zoneAt(b.r, b.c); if (zi < 0) return false
    const g = this.zoneProps[zi].gin; if (!g || g[0] !== b.r || g[1] !== b.c) return false
    this.zoneKids[zi].bangs.push(b); return true
  }
  setZoneProp(i, name, value) {                                             // speed / key / ch of one zone (it keeps its bangs)
    const p = this.zoneProps[i]; if (!p) return
    if (name === 'speed' && ZONE_SPEEDS.includes(value)) p.speed = value
    else if (name === 'key' && ZONE_KEYS.includes(value)) p.key = value
    else if (name === 'ch') p.ch = (value === null || (Number.isInteger(value) && value >= 0 && value <= 15)) ? value : p.ch
    else if (name === 'gin' || name === 'gout') { this.setZones(this.zoneList().map((z, j) => j === i ? { ...z, [name]: value } : z)); return }
    this.gridVersion++
  }
  zoneList() { return this.zones.map((z, i) => ({ r: z.slice(0, 4), start: z.length === 6 ? [z[4], z[5]] : undefined, ...this.zoneProps[i] })) }          // zones with their settings, to hand back to setZones
  adoptStartBang(b) { const zi = this.zoneAt(b.r, b.c); if (zi < 0) return false; this.zoneKids[zi].bangs.push(b); return true }
  skipZone(b) {                                                              // a bang that landed in a zone carries on past it, as if the zone's cells were not there
    let guard = this.rows * this.cols + 4
    while (guard-- > 0 && this.zoneAt(b.r, b.c) >= 0) {
      if (b.dr === 0 && b.dc === -1) { b.c--; if (b.c < 0) { b.c = this.cols - 1; b.r = ((b.r - 1) % this.rows + this.rows) % this.rows } }
      else if (b.dr !== 0) { b.r = ((b.r + b.dr) % this.rows + this.rows) % this.rows }
      else if (this.hasMask) { const nc = this.nextCol(b.c); if (nc !== null && nc <= this.rowEnd(b.r)) b.c = nc; else this.wrapRow(b) }
      else { b.c++; if (b.c >= this.cols || b.c > this.rowEnd(b.r)) { b.c = 0; b.r = (b.r + 1) % this.rows } }
    }
  }
  newBang(r, c, dr, dc) {
    return { id: this.bangId++, r, c, dr, dc, dead: false, pause: 0, accel: 0, orbiting: false, orbitSteps: 0, orbitIdx: 0, lastNorm: null, accentNext: false, ratchetNext: 0, ratchetShape: 0, hist: null, tl: null, mute: 0, lenNext: 0, since: 0, lastPos: -1,
      noMove: false, sent: false, homeR: -1, homeC: -1, tp: null, trigKey: -1, seen: new Set(), loopCells: new Set(), fresh: -1 }
  }
  spawn(r, c, dr = 0, dc = 1) {
    if (this.maxBangs > 0 && this.bangs.length >= this.maxBangs) return
    const nb = this.newBang(Math.max(0, Math.min(this.rows - 1, r)), Math.max(0, Math.min(this.cols - 1, c)), dr, dc); this.snapActive(nb); this.bangs.push(nb)
  }
  spawnFromStart() { if (this.autoStart && !this.stepSeq && !this.hasTriggers()) { this.spawn(this.startR, this.startC, 0, 1); if (this.zones.length && this.bangs.length) { const b = this.bangs[this.bangs.length - 1]; if (this.adoptStartBang(b)) this.bangs.pop() } } }
  // triggers: each ">" cell is a source that starts bangs running east along its own row
  triggers() {
    if (this.trigVersion === this.gridVersion && this.trigRows === this.rows) return this.trigCache
    const out = []
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) { const x = this.grid[r][c]; if (x.t === 'o' && x.op === '>' && (!this.rowMask || this.rowMask.has(r)) && (!this.colMask || this.colMask.has(c)) && !(this.zones.length && this.zoneAt(r, c) >= 0)) out.push({ r, c, p: parseTrigger(x.raw) }) }
    this.trigCache = out; this.trigVersion = this.gridVersion; this.trigRows = this.rows
    return out
  }
  hasTriggers() { return this.rows > 0 && this.triggers().length > 0 }
  runTriggers() {
    for (const T of this.triggers()) {
      const key = T.r * 4096 + T.c
      let st = this.trigState.get(key) || { t: 0, fired: false }
      const tt = st.t; st.t++
      const p = T.p
      if (p.off) { this.trigState.set(key, st); continue }
      let fire
      if (p.hits > 0) fire = (tt * p.hits) % p.steps < p.hits
      else if (p.every > 0) fire = tt % p.every === 0
      else fire = !this.bangs.some(b => b.trigKey === key)
      if (p.once && st.fired) fire = false
      if (fire && p.prob < 100 && this.rng.int(100) >= p.prob) fire = false
      if (fire && (this.maxBangs === 0 || this.bangs.length < this.maxBangs)) {
        const b = this.newBang(T.r, T.c, 0, 1); b.homeR = T.r; b.homeC = T.c; b.tp = p; b.trigKey = key; this.bangs.push(b); st.fired = true
      }
      this.trigState.set(key, st)
    }
  }
  wrapRow(b) {
    if (b.homeR >= 0) { if (b.tp && b.tp.loop) b.c = b.homeC; else b.dead = true; return }
    if (b.sent) { b.dead = true; return }
    if (this.hasMask) { this.refreshActive(); b.c = this.aCols.length ? this.aCols[0] : 0; b.r = this.nextRowWrap(b.r); return }
    b.c = 0; b.r = (b.r + 1) % this.rows
  }
  // formulas ────────────────────────────────────────────────────────────
  // a cell as a formula sees it: a number as written, a formula's result (other tabs through the workbook), text, or blank (null)
  valueAt(r, c, env) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return null
    const x = this.grid[r][c]
    switch (x.t) {
      case 'e': return null
      case 'n': { const t = this.numText[r] && this.numText[r][c]; if (t !== null && t !== undefined) { const v = parseDouble(t); if (v !== null) return v } return x.v }
      case 'f': {
        if (env.depth === 0) env.cache.clear()
        const key = this.eid * 1099511627776 + r * 1048576 + c
        if (env.cache.has(key)) return env.cache.get(key)
        if (env.depth > 24) return F.ERR('#REF!')
        env.cache.set(key, F.ERR('#REF!'))
        const v = this.evalRaw(x.raw, r, c, env)
        env.cache.set(key, v); return v
      }
      default: return x.raw
    }
  }
  evalRaw(raw, r, c, env) {
    if (env.depth === 0) env.cache.clear()
    env.depth++
    try { return this.evalRaw2(raw, r, c, env) } finally { env.depth-- }
  }
  evalRaw2(raw, r, c, env) {
    const node = F.parseFormula(raw, this.astCache)
    const ctx = {
      cell: (sh, rr, cc) => (sh === null || !this.host) ? this.valueAt(rr, cc, env) : this.host.hostCell(sh, rr, cc, this, env),
      range: (sh, r1, c1, r2, c2) => {
        if (sh === null || !this.host) { const out = []; for (let rr = Math.min(r1, r2); rr <= Math.max(r1, r2); rr++) { const row = []; for (let cc = Math.min(c1, c2); cc <= Math.max(c1, c2); cc++) row.push(this.valueAt(rr, cc, env)); out.push(row) } return out }
        return this.host.hostRange(sh, r1, c1, r2, c2, this, env)
      },
      name: n => (this.host ? this.host.hostName(n) : null),
      rand: env.rand, tick: this.host ? this.host.hostTick() : this.tick, tempo: this.bpm, curR: r, curC: c,
    }
    return F.runFormula(node, ctx)
  }
  numberAt(r, c) { const v = this.valueAt(r, c, this.stepEnv); return typeof v === 'number' ? v : null }
  // what a formula cell shows: its result or the error. Uses scratch random numbers so looking never disturbs the music.
  displayValue(r, c) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols || this.grid[r][c].t !== 'f') return this.displayText(r, c)
    const sm = splitMix(r * 977 + c + 1), env = { depth: 0, cache: new Map(), rand: sm.double }
    const v = this.evalRaw(this.grid[r][c].raw, r, c, env)
    if (typeof v === 'number') return numToStr(v)
    if (typeof v === 'string') return v
    if (v === null) return ''
    return v.err
  }
  get formulaCount() { let n = 0; for (const row of this.grid) for (const x of row) if (x.t === 'f') n++; return n }
  snapMidi(m) {                                      // the nearest pitch that is in the key (a tie goes down)
    const sc = this.scl(), pc = (((m - this.root) % 12) + 12) % 12
    if (sc.includes(pc)) return Math.max(0, Math.min(127, m))
    for (let d = 1; d <= 6; d++) {
      if (sc.includes((((pc - d) % 12) + 12) % 12)) return Math.max(0, Math.min(127, m - d))
      if (sc.includes((pc + d) % 12)) return Math.max(0, Math.min(127, m + d))
    }
    return Math.max(0, Math.min(127, m))
  }
  ccSpec(c) {                                        // a CC tab's column header: "CC74" or "CC74:3" (controller 74, channel 3)
    if (c < 0 || c >= this.headers.length) return null
    const h = Array.from(this.headers[c].toLowerCase().replace(/\s+/g, ''))
    if (h.length < 3 || h[0] !== 'c' || h[1] !== 'c') return null
    let i = 2, d = ''; while (i < h.length && isDigitCh(h[i])) { d += h[i]; i++ }
    if (d === '') return null
    const cc = parseInt(d, 10); if (cc > 127) return null
    if (i === h.length) return { cc, ch: null }
    if (h[i] !== ':') return null
    i++; let e = ''; while (i < h.length && isDigitCh(h[i])) { e += h[i]; i++ }
    if (i !== h.length || e === '') return null
    const ch = parseInt(e, 10); if (ch < 1 || ch > 16) return null
    return { cc, ch: ch - 1 }
  }
  ccValue(d) {
    if (this.dataMode === 'fit' && this.fitHi > this.fitLo) return Math.max(0, Math.min(127, F.safeInt(roundHalfAway((d - this.fitLo) / (this.fitHi - this.fitLo) * 127))))
    return Math.max(0, Math.min(127, F.safeInt(roundHalfAway(d))))
  }
  sendCC(b, d) {
    const spec = this.ccSpec(b.c); if (!spec) return
    const ch = spec.ch !== null ? spec.ch : this.channelFor(b), val = this.ccValue(d), key = spec.cc * 16 + ch
    if (this.lastCC.get(key) !== val) { this.lastCC.set(key, val); this.ccOut.push([0xB0 | (ch & 15), spec.cc, val]) }
  }
  // send machine   }  X  Y  D ────────────────────────────────────────────
  portValue(r, c, kind) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return null
    const x = this.grid[r][c]
    switch (x.t) {
      case 'n': return x.v
      case 'f': { const v = this.evalRaw(x.raw, r, c, this.stepEnv); return typeof v === 'number' ? F.safeInt(roundHalfAway(v)) : null }
      case 'm': case 'c': return null
      case 'e': return null
      default: {
        const raw = x.raw, o = x.op
        if (kind === 'd' && Array.from(raw).length === 1) { if (o === 'N') return 3; if (o === 'E') return 0; if (o === 'S') return 1; if (o === 'W') return 2 }
        if (o !== '~' && o !== '?') return null
        let lo = null, hi = null, st = 1
        const m = /^[~?](?:(\d+)-(\d+))?(?::(\d+))?/.exec(raw)
        if (m) { if (m[1] !== undefined) { lo = parseInt(m[1], 10); hi = parseInt(m[2], 10) } if (m[3] !== undefined) st = Math.max(1, parseInt(m[3], 10)) }
        const top = kind === 'x' ? this.cols : (kind === 'y' ? this.rows : 3)
        if (o === '~') {
          const l = lo === null ? 1 : lo, h = Math.max(hi === null ? top : hi, l), key = r * 4096 + c
          let v = this.portState.has(key) ? this.portState.get(key) : l + Math.trunc((h - l) / 2)
          v += this.rng.double() < 0.5 ? -st : st
          if (v < l) v = l + (l - v); if (v > h) v = h - (v - h)
          v = Math.max(l, Math.min(h, v)); this.portState.set(key, v); return v
        }
        const l = lo === null ? (kind === 'd' ? 0 : 1) : lo, h = Math.max(hi === null ? top : hi, l)
        return l + this.rng.int(h - l + 1)
      }
    }
  }
  sendMachine(raw, b) {
    const body = Array.from(raw).slice(1).join('').trim()
    const rel = body.endsWith('+')
    const name = (rel ? body.slice(0, -1) : body).trim()
    let target
    if (!name) target = this
    else { const t = this.host && this.host.hostEngine(name); if (t && !t.isMaster) target = t; else return }
    const r = b.r, c = b.c
    const xv = this.portValue(r, c + 1, 'x'), yv = this.portValue(r, c + 2, 'y'), dv = this.portValue(r, c + 3, 'd')
    const md = (a, n) => n <= 0 ? 0 : ((a % n) + n) % n
    const col = rel ? md(c + (xv === null ? 0 : xv), target.cols) : (xv === null ? Math.min(c, target.cols - 1) : md(xv - 1, target.cols))
    const row = rel ? md(r + (yv === null ? 0 : yv), target.rows) : (yv === null ? Math.min(r, target.rows - 1) : md(yv - 1, target.rows))
    const dirs = [[0, 1], [1, 0], [0, -1], [-1, 0]]
    const d = dirs[md(dv === null ? 0 : dv, 4)]
    target.spawnSent(row, col, d[0], d[1], b.tp)
    b.dead = true
  }
  spawnSent(r, c, dr, dc, tp) {
    if (this.rows <= 0 || r < 0 || r >= this.rows || c < 0 || c >= this.cols) return
    if (this.maxBangs > 0 && this.bangs.length >= this.maxBangs) return
    const nb = this.newBang(r, c, dr, dc); nb.noMove = true; nb.sent = true
    if (tp) nb.tp = Object.assign({}, tp, { loop: false })
    this.sendsThisTick++; if (this.sendsThisTick > 48) nb.pause = 1
    this.bangs.push(nb)
  }
  spawnAt(r, c) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return
    if (this.maxBangs > 0 && this.bangs.length >= this.maxBangs) return
    this.bangs.push(this.newBang(r, Math.max(0, c - 1), 0, 1))
  }
  // transport ───────────────────────────────────────────────────────────
  start() { this.seqRow = -1; this.lastCC = new Map(); this.ccOut = []; for (const b of this.blobs) b.dead = true; for (const b of this.homeBlobs) b.dead = true; this.blobs = []; this.homeBlobs = []; this.blobCool = new Map(); this.blobId = 0; this.booms = []; this.tick = 0; this.ratchetVisits = new Map(); this.cutVisits = new Map(); this.trigState = new Map(); this.portState = new Map(); this.bangs = []; this.bangId = 0; this.interrupted = false; this.interruptTicks = 0; this.respawnAt = []; this.pending = []; this.zoneKids.forEach((k, i) => { k.start(); k.bangs = []; k.zoneAcc = 0; const z = this.zones[i]; if (z.length === 6) k.spawn(z[4], z[5], 0, 1) }); this.spawnFromStart() }
  stop() { this.bangs = []; for (const k of this.zoneKids) k.stop() }
  startPlaying() { this.start(); if (this.density > 1) for (let i = 1; i < this.density; i++) this.spawnFromStart() }
  addBangs(n) { for (let i = 0; i < n; i++) this.spawnFromStart() }
  resetGrid() { this.grid = this.loadedGrid.map(r => r.slice()); this.numText = this.numText.map(r => r.map(() => null)); this.gridVersion++; this.start() }
  step() { const out = this.stepOwn(); if (this.zoneKids.length) this.stepKids(out); return out }
  stepOwn() {
    this.hits = []; this.gloopEvents = []
    if (this.rows <= 0) return []
    if (this._sig !== this.sig()) this.recomputeSteps()
    if (this._moshVer !== this.gridVersion) this.refreshMosh()
    this.tick++
    this.ccOut = []
    const out = []
    if (this.stepSeq) { this.runStepSeq(out); this.bangCount = 0; return out }       // a step sequencer: no bangs, this tick plays the next row
    {                                                                                       // ghost echoes that are due, and bangs that respawn after K
      const keep = []; for (const e of this.pending) { if (e.tick <= this.tick) out.push(e); else keep.push(e) }; this.pending = keep
      const keepR = []; for (const t of this.respawnAt) { if (t <= this.tick) this.spawnFromStart(); else keepR.push(t) }; this.respawnAt = keepR
    }
    if (this.interrupted) { this.interruptTicks--; if (this.interruptTicks <= 0) this.interrupted = false; return out }
    this.sendsThisTick = 0
    this.runTriggers()
    let next = []
    const rows = this.rows, cols = this.cols
    for (let i = 0; i < this.bangs.length; i++) {                                           // the list may grow while we walk it: spawned bangs run this tick
      const b = this.bangs[i]
      if (b.dead) continue
      if (b.pause > 0) { b.pause--; next.push(b); continue }
      if (b.orbiting && b.orbitSteps > 0) {
        const dirs = [[-1, 0], [0, 1], [1, 0], [0, -1]], d = dirs[b.orbitIdx % 4]
        b.r = Math.max(0, Math.min(rows - 1, b.r + d[0])); b.c = Math.max(0, Math.min(cols - 1, b.c + d[1]))
        b.orbitIdx++; b.orbitSteps--; this.snapActive(b)
        if (b.orbitSteps <= 0) b.orbiting = false
        b.since++; next.push(b); continue
      }
      const mutedNow = b.mute > 0; if (mutedNow) b.mute--                                  // a ; dropout: this bang's notes are silent for a few steps (it keeps walking)
      let steps = 1
      if (b.accel > 0) { steps = 2; b.accel-- }
      if (b.noMove) { b.noMove = false; steps = 0 }
      for (let s = 0; s < steps; s++) {
        if (this.hasMask) {
          this.refreshActive()
          if (!this.aRows.length || !this.aCols.length) break
          this.snapActive(b)
          if (b.dr === 0 && b.dc === 1) { const nc = this.nextCol(b.c); if (nc !== null && nc <= this.rowEnd(b.r)) b.c = nc; else this.wrapRow(b) }
          else if (b.dr === 0 && b.dc === -1) {
            const pc = this.prevCol(b.c)
            if (pc !== null) b.c = pc; else { if (b.sent) { b.dead = true; break } b.c = this.aCols[this.aCols.length - 1]; b.r = this.prevRowWrap(b.r) }
          } else {
            const wrapped = b.dr > 0 ? (this.aRows[this.aRows.length - 1] <= b.r) : (this.aRows[0] >= b.r)
            if (b.sent && wrapped) { b.dead = true; break }
            b.r = b.dr > 0 ? this.nextRowWrap(b.r) : this.prevRowWrap(b.r)
          }
        } else if (b.dr === 0 && b.dc === 1) {
          b.c++
          if (b.c >= cols || b.c > this.rowEnd(b.r)) this.wrapRow(b)
        } else if (b.dr === 0 && b.dc === -1) {
          b.c--
          if (b.c < 0) { if (b.sent) { b.dead = true; break } b.c = cols - 1; b.r = ((b.r - 1) % rows + rows) % rows }
        } else {
          const nr = b.r + b.dr, nc = b.c + b.dc
          if (b.sent && (nr < 0 || nr >= rows || nc < 0 || nc >= cols)) { b.dead = true; break }
          b.r = (nr % rows + rows) % rows
          b.c = (nc % cols + cols) % cols
        }
      }
      b.since += steps
      const posKey = b.r * 4096 + b.c
      if (b.homeR < 0 && b.lastPos === posKey) {
        b.c = (b.c + 1) % cols
        if (b.c === 0) b.r = (b.r + 1) % rows
        this.snapActive(b)
        b.dr = 0; b.dc = 1; b.lastPos = -1
      } else b.lastPos = posKey
      // LOOP ESCAPE (always on): no NEW cell for loopBars bars -> jump past the furthest cell of the loop. Looks only at where the bang has been.
      if (b.homeR < 0 && !this.isRhythm) {                                           // a rhythm sheet is a true step sequencer: it never leaves its loop early
        const lk = b.r * 4096 + b.c
        if (b.fresh < 0) b.fresh = this.tick
        if (!b.seen.has(lk)) { b.seen.add(lk); b.fresh = this.tick; if (b.loopCells.size) b.loopCells = new Set() } else b.loopCells.add(lk)
        if (this.loopBars > 0 && this.tick - b.fresh >= Math.max(16, this.loopBars * 16)) {          // loopBars 0 = loop reset OFF: the bang loops for as long as you like
          // the exit is RANDOM every time: any playable cell this bang has not stepped on since its last escape (if it has been everywhere, any playable cell)
          const fresh = [], anyCell = []
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (this.cell(r, c).t !== 'e') { const k = r * 4096 + c; anyCell.push(k); if (!b.seen.has(k)) fresh.push(k) }
          const pool = fresh.length ? fresh : anyCell
          if (pool.length) { const k = pool[this.rng.int(pool.length)]; b.r = Math.floor(k / 4096); b.c = k % 4096 }
          b.dr = 0; b.dc = 1; b.lastPos = -1
          b.seen = new Set(); b.loopCells = new Set(); b.fresh = this.tick
        }
      }
      if (this.zones.length) { if (this.tryEnter(b)) continue; this.skipZone(b) }
      let cl = this.cell(b.r, b.c)
      if (this.ccMode) {                                                       // a CC tab: numbers and formulas are controller values, not notes
        let d = null
        if (cl.t === 'n') { const t = (b.r < this.numText.length && b.c < this.numText[b.r].length) ? this.numText[b.r][b.c] : null; const x = t === null ? null : parseDouble(t); d = x !== null ? x : cl.v }
        else if (cl.t === 'f') { const x = this.evalRaw(cl.raw, b.r, b.c, this.stepEnv); if (typeof x === 'number') d = x; else cl = EMPTY }
        else if (cl.t === 'm' || cl.t === 'c') cl = EMPTY
        if (d !== null) { this.sendCC(b, d); next.push(b); continue }
      }
      if (cl.t === 'f') { const fv = this.evalRaw(cl.raw, b.r, b.c, this.stepEnv); const st = typeof fv === 'number' ? this.formulaStep(fv) : null; cl = st === null ? EMPTY : { t: 'n', v: st } }          // a formula: =NOTES!A1*2
      if (cl.t === 'o' && cl.op === '.') cl = { t: 'n', v: 1 }                 // a dot is a hit: scale step 1 (a rhythm sheet is made of dots and rests)
      switch (cl.t) {
        case 'e': next.push(b); break
        case 'n': {
          const v = cl.v
          if (v === 0) { b.r = (b.r + 1) % rows; b.c = 0; b.dr = 0; b.dc = 1; b.since++ }
          else {
            const accent = b.accentNext; b.accentNext = false
            const rat = b.ratchetNext, shp = b.ratchetShape; b.ratchetNext = 0; b.ratchetShape = 0
            b.lastNorm = v
            const ev = this.fire(b, v, accent ? 127 : null); if (rat > 1) { ev.ratchet = rat; ev.shape = shp }
            if (b.lenNext) { this.setLen(ev, b.lenNext); b.lenNext = 0 }
            if (!mutedNow) { out.push(ev); if (this.moshOn) this.recordHist(b, [ev]) }
            const jump = Math.max(0, v - 1)
            if (b.homeR >= 0 || b.sent) this.advanceHomed(b, jump)
            else if (this.hasMask) this.advanceMasked(b, jump)
            else if (this.fastJump) this.advance(b, jump)
            else for (let j = 0; j < jump; j++) { b.c++; if (b.c >= cols || b.c > this.rowEnd(b.r)) { b.c = 0; b.r = (b.r + 1) % rows } }
          }
          next.push(b); break
        }
        case 'm': {
          const accent = b.accentNext; b.accentNext = false
          const rat = b.ratchetNext, shp = b.ratchetShape; b.ratchetNext = 0; b.ratchetShape = 0
          const ev = this.fireNote(b, this.snapMidi(cl.midi), -1, accent ? 127 : null); if (rat > 1) { ev.ratchet = rat; ev.shape = shp }
          if (b.lenNext) { this.setLen(ev, b.lenNext); b.lenNext = 0 }
          if (!mutedNow) { out.push(ev); if (this.moshOn) this.recordHist(b, [ev]) }
          next.push(b); break
        }
        case 'c': {
          const accent = b.accentNext; b.accentNext = false
          const root = ((cl.oct === -99 ? this.octMin + 1 : cl.oct) + 1) * 12 + cl.pc
          const rat = b.ratchetNext, shp = b.ratchetShape; b.ratchetNext = 0; b.ratchetShape = 0
          const first = this.fireNote(b, this.snapMidi(root + cl.ivs[0]), -1, accent ? 127 : null); if (rat > 1) { first.ratchet = rat; first.shape = shp }
          if (b.lenNext) { this.setLen(first, b.lenNext); b.lenNext = 0 }
          const grp = [first]
          for (let k = 1; k < cl.ivs.length; k++) grp.push(Object.assign({}, first, { note: this.snapMidi(root + cl.ivs[k]) }))
          if (!mutedNow) { for (const g of grp) out.push(g); if (this.moshOn) this.recordHist(b, grp) }
          next.push(b); break
        }
        case 'o': {
          if (cl.op !== '_' && cl.op !== '#') { next = this.exec(cl.op, cl.raw, b, out, next); this.snapActive(b) }
          if (!b.dead) next.push(b)
          break
        }
        default: next.push(b)
      }
    }
    this.bangs = next.filter(b => !b.dead)
    if (this.zones.length) { const keep = []; for (const b of this.bangs) { if (this.zoneAt(b.r, b.c) >= 0 && this.tryEnter(b)) continue; if (this.zoneAt(b.r, b.c) >= 0) this.skipZone(b); keep.push(b) } this.bangs = keep }
    if (this.bangs.length === 0 && !this.zoneKids.some(k => k.bangs.length)) this.spawnFromStart()
    this.bangCount = this.bangs.length
    this.runBlobs()
    return out
  }
  // step sequencer: tick n plays row (n-1) mod (number of active rows); every filled active cell in it sounds (a "." = scale step 1, a number = that step, or a note / chord / formula)
  runStepSeq(out) {
    let rowList, colList
    if (this.hasMask) { this.refreshActive(); rowList = this.aRows; colList = this.aCols } else { rowList = Array.from({ length: this.rows }, (_, i) => i); colList = Array.from({ length: this.cols }, (_, i) => i) }
    if (!rowList.length || !colList.length) { this.seqRow = -1; return }
    if (this.tick === 1) { this.seqIdx = -1; this.padHold = {}; this.padTL = {}; this.padLen = {}; this.cutVisits = new Map(); this.ratchetVisits = null }
    { const keep = []; for (const e of this.pending) { if (e.tick <= this.tick) out.push(e); else keep.push(e) }; this.pending = keep }       // replays from ( and \ that are due
    this.seqIdx = (this.seqIdx === undefined ? -1 : this.seqIdx) + 1
    const n = rowList.length, ix = ((this.seqIdx % n) + n) % n, r = rowList[ix]; this.seqRow = r; this.seqIdx = ix
    let jump = null
    for (const c of colList) {
      let cl = this.cell(r, c)
      const pad = this.colNote[c] !== undefined && this.colNote[c] !== null
      if (pad && (this.padHold[c] || 0) >= this.tick) continue                                                   // this pad is being replayed, or dropped out: its own cells are skipped
      if (cl.t === 'e') { if (pad) this.padRecord(c, []); continue }
      const b = this.newBang(r, c, 0, 1); b.id = -1; b.since = 1; this.bangId--
      if (pad) {
        if (cl.t === 'o' && '(\\;<[{)'.includes(cl.op)) { this.padCut(cl, c, ix, rowList, out, b); if ((cl.op === '<' || cl.op === '[') && jump === null) jump = this.padJump(cl, c, ix, b); continue }
        if (cl.t === 'n' && !(cl.v > 0)) { this.padRecord(c, []); continue }
        const ev = this.fireNote(b, this.colNote[c], 1, null); ev.cap = 0; out.push(ev); if (this.padLen[c]) { this.setLen(ev, this.padLen[c]); this.padLen[c] = 0 }
        const raw = String(cl.raw || '').trim().replace(/^\./, ''); if (raw[0] === '/') { const k = this.ratchetCount(raw, b); if (k > 1) { ev.ratchet = k; ev.shape = this.ratchetShapeOf(raw) } }   // /4 or ./4 (also /3-6, /?, /2>8, /4v, /4^): the pad rolls
        this.padRecord(c, [ev]); continue }
      if (cl.t === 'f') { const fv = this.evalRaw(cl.raw, r, c, this.stepEnv); const st = typeof fv === 'number' ? this.formulaStep(fv) : null; if (st === null) continue; cl = { t: 'n', v: st } }
      if (cl.t === 'n') { if (cl.v > 0) out.push(this.fireNote(b, this.valueToNote(cl.v), cl.v, null)) }
      else if (cl.t === 'm') out.push(this.fireNote(b, this.snapMidi(cl.midi), -1, null))
      else if (cl.t === 'c') {
        const root = ((cl.oct === -99 ? this.octMin + 1 : cl.oct) + 1) * 12 + cl.pc
        const first = this.fireNote(b, this.snapMidi(root + cl.ivs[0]), -1, null); out.push(first)
        for (let k = 1; k < cl.ivs.length; k++) out.push(Object.assign({}, first, { note: this.snapMidi(root + cl.ivs[k]) }))
      } else if (cl.t === 'o' && cl.op === '.') out.push(this.fireNote(b, this.valueToNote(1), 1, null))
    }
    if (jump !== null) this.seqIdx = jump
  }
  // PAD SHEET CUTS (cells in a Drum Rack pad column; each acts on that pad): ( N = repeat the pad's last N steps · \ N = replay its last N hits · ; N = drop it out N steps ·
  //   { N = shuffle the next N steps of the pad · < N / [ N = the whole sheet jumps back / forward N rows.  N | N-M | ? ; xK = times ; < = backwards (for ( and \), as on a normal sheet
  padRecord(c, g) { const a = this.padTL[c] || (this.padTL[c] = []); a.push({ t: this.tick, g }); while (a.length && a[0].t < this.tick - 40) a.shift() }
  padCut(cl, c, ix, rowList, out, b) {
    const T = this.tick, tl = this.padTL[c] || []
    if (cl.op === ';') { const p = this.cutParse(cl.raw, 2, 1, 32, 1, 8); if (p) this.padHold[c] = T + p.n; return }
    if (cl.op === ')') { const p = this.cutParse(cl.raw, 1, 1, 32, 1, 8); if (p) this.padLen[c] = p.n; return }          // the pad's next hit lasts N steps (1 = clipped)
    if (cl.op === '(') {
      const p = this.cutParse(cl.raw, 4, 1, 16, 2, 8); if (!p) return
      const N = p.n, lo = T - N, evs = []
      for (const h of tl) if (h.t >= lo && h.t < T) for (const e of h.g) evs.push([h.t - lo, e])
      if (!evs.length) return
      for (let k = 0; k < p.k; k++) for (const [rel, e] of evs) this.pending.push(Object.assign({}, e, { tick: T + 1 + k * N + (p.rev ? N - 1 - rel : rel), flag: 'm' }))
      this.padHold[c] = T + N * p.k; return
    }
    if (cl.op === '\\') {
      const p = this.cutParse(cl.raw, 4, 1, 8, 1, 8); if (!p) return
      let groups = tl.filter(h => h.g.length).slice(-p.n); if (!groups.length) return; if (p.rev) groups = groups.slice().reverse()
      let t = T; for (let k = 0; k < p.k; k++) for (const h of groups) { t++; for (const e of h.g) this.pending.push(Object.assign({}, e, { tick: t, flag: 'm' })) }
      this.padHold[c] = t; return
    }
    if (cl.op === '{') {
      const p = this.cutParse(cl.raw, 4, 2, 8, 2, 6); if (!p) return
      const rs = []; for (let i = 1; i <= p.n; i++) rs.push(rowList[(ix + i) % rowList.length]); if (new Set(rs).size < 2) return
      const texts = rs.map(r2 => this.displayText(r2, c))
      for (let i = texts.length - 1; i > 0; i--) { const j = this.rng.int(i + 1); const t = texts[i]; texts[i] = texts[j]; texts[j] = t }
      rs.forEach((r2, i) => this.setCell(r2, c, texts[i]))
    }
  }
  padJump(cl, c, ix, b) {
    const p = this.cutParse(cl.raw, 4, 1, 32, 1, 8); if (!p) return null
    const key = b.r * 4096 + b.c, v = this.cutVisits.get(key) || 0; this.cutVisits.set(key, v + 1)
    if (v % (p.k + 1) >= p.k) return null                                                     // after K jumps the next pass goes straight through
    return cl.op === '<' ? ix - p.n - 1 : ix + p.n
  }
  // CUTS AND CHOPS: the edit family.  count = N | N-M (a different N each time) | ? (random) | nothing (the default); xK = how many times; < = backwards
  cutParse(raw, def, lo, hi, rlo, rhi) {
    const m = /^(\?|\d+(?:-\d+)?)?(?:x(\d+))?(<)?$/.exec(String(raw).slice(1).trim()); if (!m) return null
    let n = def
    if (m[1] === '?') n = rlo + this.rng.int(rhi - rlo + 1)
    else if (m[1] && m[1].includes('-')) { const [a, c] = m[1].split('-').map(Number), l2 = Math.max(lo, Math.min(hi, Math.min(a, c))), h2 = Math.max(lo, Math.min(hi, Math.max(a, c))); n = l2 + this.rng.int(h2 - l2 + 1) }
    else if (m[1]) n = Math.max(lo, Math.min(hi, +m[1]))
    return { n, k: m[2] ? Math.max(1, Math.min(8, +m[2])) : 1, rev: !!m[3] }
  }
  setLen(ev, n) { ev.durSteps = n; ev.durMs = n * (60000 / this.bpm) / 4 }
  slice(raw, b) {
    const p = this.cutParse(raw, 4, 1, 16, 2, 8); if (!p || !b.tl || !b.tl.length) return
    const T = this.tick, N = p.n, lo = T - N, evs = []
    for (const h of b.tl) if (h.t >= lo && h.t < T) for (const e of h.g) evs.push([h.t - lo, e])
    if (!evs.length) return
    for (let k = 0; k < p.k; k++) for (const [rel, e] of evs) this.pending.push(Object.assign({}, e, { tick: T + 1 + k * N + (p.rev ? N - 1 - rel : rel), flag: 'm' }))
    b.pause = N * p.k
  }
  jump(raw, b, dir) {
    const p = this.cutParse(raw, 4, 1, 32, 1, 8); if (!p) return
    if (!this.cutVisits) this.cutVisits = new Map()
    const key = b.r * 4096 + b.c, v = this.cutVisits.get(key) || 0; this.cutVisits.set(key, v + 1)
    if (v % (p.k + 1) >= p.k) return                                              // after K jumps the next visit passes through: a slice repeats K times, never forever
    const total = this.rows * this.cols, idx = b.r * this.cols + b.c, ni = (((idx + (dir < 0 ? -p.n - 1 : p.n)) % total) + total) % total
    b.r = Math.floor(ni / this.cols); b.c = ni % this.cols
  }
  shuffle(raw, b) {
    const p = this.cutParse(raw, 4, 2, 8, 2, 6); if (!p) return
    const cs = []; for (let c = b.c + 1; c < Math.min(this.cols, b.c + 1 + p.n); c++) cs.push(c)
    if (cs.length < 2) return
    const texts = cs.map(c => this.displayText(b.r, c))
    for (let i = texts.length - 1; i > 0; i--) { const j = this.rng.int(i + 1); const t = texts[i]; texts[i] = texts[j]; texts[j] = t }
    cs.forEach((c, i) => this.setCell(b.r, c, texts[i]))
  }
  // DATAMOSH (the \ operator): the bang freezes and replays the last N notes it played, one per tick, then carries on.
  //   \4 the last 4 · \2-6 a different N each time · \? any 1 to 8 · \4x3 three times round · \4< backwards (tape reverse) · \ alone = 4.  Recorded only while the grid holds a \ cell.
  refreshMosh() {
    this._moshVer = this.gridVersion; this.moshOn = false
    for (const row of this.grid) { for (const cl of row) if (cl.t === 'o' && (cl.op === '\\' || cl.op === '(')) { this.moshOn = true; return } }
  }
  recordHist(b, group) {
    const g = group.map(e => Object.assign({}, e))
    if (!b.hist) b.hist = []; b.hist.push(g); if (b.hist.length > 8) b.hist.shift()
    if (!b.tl) b.tl = []; b.tl.push({ t: this.tick, g }); while (b.tl.length && b.tl[0].t < this.tick - 40) b.tl.shift()          // the same notes with the step each fell on (for the time-slice repeat)
  }
  mosh(raw, b) {
    if (!b.hist || !b.hist.length) return
    const m = /^(\?|\d+(?:-\d+)?)?(?:x(\d+))?(<)?$/.exec(String(raw).slice(1).trim()); if (!m) return
    let n = 4
    if (m[1] === '?') n = 1 + this.rng.int(8)
    else if (m[1] && m[1].includes('-')) { const [a, c] = m[1].split('-').map(Number), lo = Math.max(1, Math.min(8, Math.min(a, c))), hi = Math.max(1, Math.min(8, Math.max(a, c))); n = lo + this.rng.int(hi - lo + 1) }
    else if (m[1]) n = Math.max(1, Math.min(8, +m[1]))
    const reps = m[2] ? Math.max(1, Math.min(4, +m[2])) : 1
    let groups = b.hist.slice(-n); if (m[3]) groups = groups.slice().reverse()
    let t = this.tick
    for (let k = 0; k < reps; k++) for (const g of groups) { t++; for (const e of g) this.pending.push(Object.assign({}, e, { tick: t, flag: 'm' })) }
    b.pause = t - this.tick
  }
  ratchetShapeOf(raw) { const s = String(raw).trim(); const c = s[s.length - 1]; return c === 'v' || c === 'V' ? 1 : c === '^' ? 2 : 0 }          // /6v the hits fall (gaps close up) · /6^ they spread apart · plain = even
  ratchetCount(raw, b) {                               // /4 always 4 hits · /4-8 a different count (4 to 8) each time · /? anything from 2 to 8 · /2>8 climbs 2,3,4..8 on each visit to this cell, then starts again (/8>2 falls); at most 16
    let s = String(raw).slice(1).trim(); let m
    if (/[vV^]$/.test(s)) s = s.slice(0, -1).trim()
    if ((m = /^(\d+)>(\d+)$/.exec(s))) {
      const lo = Math.max(1, Math.min(16, +m[1])), hi = Math.max(1, Math.min(16, +m[2])), len = Math.abs(hi - lo) + 1, key = b.r * 4096 + b.c
      if (!this.ratchetVisits) this.ratchetVisits = new Map()
      const v = this.ratchetVisits.get(key) || 0; this.ratchetVisits.set(key, v + 1)
      return lo <= hi ? lo + (v % len) : lo - (v % len)
    }
    if (s === '?') return 2 + this.rng.int(7)
    if ((m = /^(\d+)-(\d+)$/.exec(s))) { const lo = Math.max(1, Math.min(16, Math.min(+m[1], +m[2]))), hi = Math.max(1, Math.min(16, Math.max(+m[1], +m[2]))); return lo + this.rng.int(hi - lo + 1) }
    if ((m = /^(\d+)$/.exec(s))) return Math.max(1, Math.min(16, +m[1]))
    return 0
  }
  fire(b, v, forceVel) { return this.fireNote(b, this.valueToNote(v), v, forceVel) }
  fireNote(b, note, v, forceVel) {
    const stepMs = (60000 / this.bpm) / 4
    const durSteps = NOTE_LEN_STEPS[this.noteLen] || 2, dur = durSteps * stepMs                  // this sheet's note length (ribbon): 1/4, 1/2, 1 or 2 beats
    b.since = 0
    this.hits.push(b.r * 4096 + b.c)
    return { tick: this.tick, voice: this.voiceFor(b.c), note, vel: 127, durMs: dur, durSteps, channel: this.channelFor(b), cap: 16, value: v, flag: forceVel !== null ? 'a' : '', r: b.r, c: b.c, bang: b.id }   // velocity is always full
  }
  exec(op, raw, b, out, next) {
    const rows = this.rows, cols = this.cols
    switch (op) {
      case 'A': b.accel = Math.max(2, b.since === 0 ? 4 : b.since); break
      case 'B': b.r = Math.min(rows - 1, b.r + 1); b.dr = 0; b.dc = 1; break
      case 'C': b.r = Math.floor(rows / 2); b.c = Math.floor(cols / 2); break
      case 'D': if (b.lastNorm !== null) b.lastNorm = b.lastNorm >= 18 ? 35 : b.lastNorm * 2; break
      case 'E': b.dr = 0; b.dc = 1; break
      case 'F': b.dr = -b.dr; b.dc = -b.dc; break
      case 'G': if (b.lastNorm !== null) this.pending.push({ tick: this.tick + 4, voice: this.voiceFor(b.c), note: this.valueToNote(b.lastNorm), vel: 127, durMs: 200, durSteps: 1, channel: this.channelFor(b), cap: 16, value: b.lastNorm, flag: 'g', r: b.r, c: b.c }); break
      case 'H': b.pause = 2; break
      case 'I': this.interrupted = true; this.interruptTicks = 1; break
      case 'J': this.spawn(b.r + 1, b.c, 1, 0); b.dr = 0; b.dc = 1; break
      case 'K': b.dead = true; this.respawnAt.push(this.tick + 17); break
      case 'L':
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue
          const nr = b.r + dr, nc = b.c + dc
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) this.setCellRaw(nr, nc, EMPTY)
        }
        break
      case 'M': if (b.lastNorm !== null) { const m = b.lastNorm % 36; b.lastNorm = (m * m) % 36 } break
      case 'N': b.dr = -1; b.dc = 0; break
      case 'O': b.orbiting = true; b.orbitSteps = 4; b.orbitIdx = 0; break
      case 'P': for (const d of [[-1, 0], [1, 0], [0, -1], [0, 1]]) this.spawn(((b.r + d[0]) % rows + rows) % rows, ((b.c + d[1]) % cols + cols) % cols, d[0], d[1]); break
      case 'Q': for (const x of this.bangs) x.c = b.c; for (const x of next) x.c = b.c; break
      case 'R': b.c = 0; b.dr = 0; b.dc = 1; break
      case 'S': b.dr = 1; b.dc = 0; break
      case 'T': { const t = b.dr; b.dr = b.dc; b.dc = -t; break }
      case 'U': { const t = b.dr; b.dr = -b.dc; b.dc = t; break }
      case 'V': { const pr = b.r - b.dr, pc = b.c - b.dc; if (pr >= 0 && pr < rows && pc >= 0 && pc < cols) this.setCellRaw(pr, pc, EMPTY); break }
      case 'W': b.dr = 0; b.dc = -1; break
      case 'X': b.r = rows - 1; b.c = cols - 1; break
      case 'Y': b.r = 0; b.c = cols - 1; break
      case 'Z': b.r = 0; b.c = 0; break
      case '*': this.spawn(rows - 1, 0, 0, 1); break
      case ':': this.spawn(b.r, b.c, 0, 1); this.spawn(b.r, b.c, 0, -1); b.dead = true; break
      case '}':
        if (raw.includes('!')) { const p = regexParts(sendRegex, raw); if (p) { const [sh, r, c] = p; if (sh === null || !this.host) this.spawnAt(r, c); else this.host.hostSend(sh, r, c, this) } }
        else this.sendMachine(raw, b)
        break
      case '!': b.accentNext = true; break
      case '+': if (this.host && this.host.hostKey) this.host.hostKey(String(raw).slice(1).trim().toLowerCase(), this); break          // KEY MARKER: +rel +dom +sub +home ... the tab (or, on the first tab, the whole song) moves to that key at the next 2-bar line
      case '/': { const n = this.ratchetCount(raw, b); if (n > 1) { b.ratchetNext = n; b.ratchetShape = this.ratchetShapeOf(raw) }; break }
      case '\\': this.mosh(raw, b); break
      case '(': this.slice(raw, b); break                                          // CUTS: time-slice repeat (the last N steps, rests and all; < = backwards)
      case ';': { const p = this.cutParse(raw, 2, 1, 32, 1, 8); if (p) b.mute = p.n; break }                // dropout: this bang is silent for N steps
      case '<': this.jump(raw, b, -1); break                                        // jump cut back N cells (a slice repeats, once per pass, or xK times)
      case '[': this.jump(raw, b, 1); break                                         // jump cut forward N cells
      case '{': this.shuffle(raw, b); break                                         // re-order the next N cells of this row
      case ')': { const p = this.cutParse(raw, 1, 1, 32, 1, 8); if (p) b.lenNext = p.n; break }          // the next note lasts N steps (1 = clipped)                                      // DATAMOSH: replay the last notes this bang played          // RATCHET: the next note this bang plays is repeated n times inside its step
      case '?':
        for (let c = 0; c < cols; c++) {
          if (this.grid[b.r][c].t === 'n') {
            const norm = this.rng.int(36)
            this.setCellRaw(b.r, c, { t: 'n', v: roundHalfAway(this.gMin + norm / 35.0 * (this.gMax - this.gMin)) })
          }
        }
        break
      case '@': for (const x of this.bangs) if (x.id !== b.id) x.dead = true; for (const x of next) if (x.id !== b.id) x.dead = true; b.dr = 0; b.dc = 1; break
      case '^': for (const rc of [[0, 0], [0, cols - 1], [rows - 1, 0], [rows - 1, cols - 1]]) this.spawn(rc[0], rc[1], 0, 1); break
      case '$': {
        const mm = /^\$(\d+)/.exec(raw), p = mm ? parseInt(mm[1], 10) : 15
        const run = []
        for (let c = b.c + 1; c < cols && run.length < 16 && this.grid[b.r][c].t === 'n'; c++) run.push(c)
        if (run.length >= 2) {
          const vals = run.map(c => this.grid[b.r][c].v), first = vals.shift()
          const top = Math.max(1, ...vals, first)
          const newv = this.rng.int(100) < Math.min(100, p) ? 1 + this.rng.int(top) : first
          vals.push(newv)
          run.forEach((col, k) => this.setCellRaw(b.r, col, { t: 'n', v: vals[k] }))
        }
        break
      }
      case '~': {
        const [lo, hi, st] = parseDrift(raw)
        const cur = this.cell(b.r, b.c + 1)
        if (cur.t === 'n') {
          let v = cur.v + (this.rng.double() < 0.5 ? -st : st)
          if (v < lo) v = lo + (lo - v)
          if (v > hi) v = hi - (v - hi)
          v = Math.max(lo, Math.min(hi, v))
          this.setCellRaw(b.r, b.c + 1, { t: 'n', v })
        }
        break
      }
      default: break
    }
    return next
  }

  // ── GLOOP: the green blob. Every "&" cell owns one blob that wanders the grid and changes the cell it stands on (see Blobs.swift for the full description) ──
  get blobInfo() { const own = this.ownBlobInfo; return this.zoneKids.length ? own.concat(...this.zoneKids.map(k => k.ownBlobInfo)) : own }
  get ownBlobInfo() { return this.blobs.filter(b => !b.dead && b.engine === this).map(b => ({ id: b.key, r: b.r, c: b.c, dr: b.dr, dc: b.dc, trail: b.trail.map(k => ({ r: Math.floor(k / 4096), c: k % 4096 })) })) }
  blobHomes() {
    if (this.blobHomeVersion === this.gridVersion && this.blobHomeRows === this.rows) return this.blobHomeCache
    const out = []
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) { const x = this.grid[r][c]; if (x.t === 'o' && x.op === '&' && !this.blockedFor(r, c)) out.push([r, c]) }
    this.blobHomeCache = out; this.blobHomeVersion = this.gridVersion; this.blobHomeRows = this.rows
    return out
  }
  killBlob(b, respawn) { b.dead = true; if (respawn && b.home) b.home.blobCool.set(b.key, b.home.tick + 32) }
  receive(b, r, c) {
    if (b.engine) b.engine.blobs = b.engine.blobs.filter(x => x !== b)
    b.engine = this; b.r = r; b.c = c; b.trail = [r * 4096 + c]; b.wait = b.period
    this.blobs.push(b)
  }
  isBlobHome(r, c) { const x = this.grid[r][c]; return x.t === 'o' && x.op === '&' }
  runBlobs() {
    this.blobs = this.blobs.filter(b => !b.dead)
    this.homeBlobs = this.homeBlobs.filter(b => !b.dead)
    for (const b of this.homeBlobs) {
      const x = b.homeR < this.rows && b.homeC < this.cols ? this.grid[b.homeR][b.homeC] : null
      if (x && x.t === 'o' && x.op === '&' && !this.blockedFor(b.homeR, b.homeC)) { const p = parseBlob(x.raw); if ((b.idx || 0) >= p.count) this.killBlob(b, false); else { b.fx = p.fx; b.period = p.period } } else this.killBlob(b, false)
    }
    for (const [r, c] of this.blobHomes()) {
      const x = this.grid[r][c]; if (x.t !== 'o') continue
      const p = parseBlob(x.raw), cellKey = r * 4096 + c
      for (let i = 0; i < p.count; i++) {                                           // a brood (&&&) is let out one at a time: the next one waits until the last has moved three cells
        const key = i * BLOB_IDX + cellKey
        if (this.homeBlobs.some(b => !b.dead && b.key === key)) continue
        if (i > 0) { const pv = this.homeBlobs.find(b => !b.dead && b.key === key - BLOB_IDX); if (!pv || pv.trail.length < 3) break }
        const cool = this.blobCool.get(key); if (cool !== undefined && cool > this.tick) continue
        const d = BLOB_DIRS[this.rng.int(4)]
        const b = { id: this.blobId++, r, c, dr: d[0], dc: d[1], fx: p.fx, period: p.period, wait: p.period, trail: [cellKey], dead: false, key, idx: i, homeR: r, homeC: c, engine: this, home: this }
        this.blobs.push(b); this.homeBlobs.push(b)
        this.logG(b, 8, r, c, 0)                                                     // GLOOP LOG 8 = spawn
      }
    }
    for (const b of this.blobs.slice()) if (!b.dead && b.engine === this) this.blobMove(b)
    const hit = [], live = this.blobs.filter(b => !b.dead && b.engine === this)
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) if (live[i].r === live[j].r && live[i].c === live[j].c) { const k = live[i].r * 4096 + live[i].c; if (!hit.includes(k)) hit.push(k) }
    for (const k of hit) {
      const r = Math.floor(k / 4096), c = k % 4096
      this.logG(null, 7, r, c, live.filter(b => b.r === r && b.c === c).length)    // 7 = crash (STEP = how many blobs met)
      { const tg = this.zoneParent || this; tg.boomSeq++; tg.booms.push({ r, c, seq: tg.boomSeq }); if (tg.booms.length > 8) tg.booms.shift() }
      for (let cc = 0; cc < this.cols; cc++) if (!this.isBlobHome(r, cc) && !this.blockedFor(r, cc)) this.setCell(r, cc, '')
      for (let rr = 0; rr < this.rows; rr++) if (!this.isBlobHome(rr, c) && !this.blockedFor(rr, c)) this.setCell(rr, c, '')
      for (const b of live) if (b.r === r && b.c === c) this.killBlob(b, true)
    }
    this.blobs = this.blobs.filter(b => !b.dead)
  }
  blobMove(b) {
    if (b.wait > 1) { b.wait--; return }
    b.wait = b.period
    if (b.r >= this.rows || b.c >= this.cols) { this.logG(b, 12, b.r, b.c, 0); this.killBlob(b, false); return }          // 12 = died (its cell is gone)
    if (this.rng.double() >= 0.6) { const d = BLOB_DIRS[this.rng.int(4)]; b.dr = d[0]; b.dc = d[1] }
    const nr = b.r + b.dr, nc = b.c + b.dc, rows = this.rows, cols = this.cols
    if (this.blockedFor(nr, nc) && (this.zoneParent || (nr >= 0 && nr < rows && nc >= 0 && nc < cols))) { b.dr = -b.dr; b.dc = -b.dc; return }          // a zone's wall: Gloops bounce off it, from either side
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) {
      const t = this.host && this.host.hostNextTab(this)
      if (t && t.rows > 0) {
        const hopR = (nc < 0 || nc >= cols) ? Math.min(b.r, t.rows - 1) : (nr < 0 ? t.rows - 1 : 0), hopC = (nc < 0 || nc >= cols) ? (nc < 0 ? t.cols - 1 : 0) : Math.min(b.c, t.cols - 1)
        if (t.blockedFor(hopR, hopC)) { b.dr = -b.dr; b.dc = -b.dc; return }
        this.logG(b, 11, b.r, b.c, 0)                                                 // 11 = hopped off the edge into the next tab
        t.receive(b, hopR, hopC)
      } else { b.dr = -b.dr; b.dc = -b.dc }
      return
    }
    const pr = b.r, pc = b.c
    b.r = nr; b.c = nc; b.trail.push(nr * 4096 + nc); if (b.trail.length > 24) b.trail.shift()
    const cl = this.grid[nr][nc]
    if (cl.t === 'o') {
      if (cl.op === '&') { this.logG(b, 1, nr, nc, 0); return }
      if (cl.op === '%' && !this.zoneParent) {                       // portal (not from inside a zone)
        this.logG(b, 10, nr, nc, 0)                                   // 10 = stepped on a portal
        const name = Array.from(cl.raw).slice(1).join('').trim()
        const t = name === '' ? (this.host && this.host.hostNextTab(this)) : (this.host && this.host.hostEngine(name))
        if (t && t !== this && t.rows > 0 && !t.isRhythm && !t.blockedFor(Math.min(nr, t.rows - 1), Math.min(nc, t.cols - 1))) t.receive(b, Math.min(nr, t.rows - 1), Math.min(nc, t.cols - 1))
        return
      }
    }
    const pool = b.fx.length ? b.fx : ['!', '+', '^', '-', '=', '?']
    const f = pool.length === 1 ? pool[0] : pool[this.rng.int(pool.length)]
    let act = 1, val = 0                                              // GLOOP LOG: 1 = just moved, 2 = chomped, 3 = planted, 4 = nudged, 5 = copied, 6 = mutated
    switch (f) {
      case '?': { const t = this.rng.int(100) < 40 ? String(1 + this.rng.int(9)) : BLOB_OPS[this.rng.int(BLOB_OPS.length)]; this.setCell(nr, nc, t); act = 6; val = this.gloopVal(nr, nc); break }          // mutate into ANYTHING: a number, a letter (operator) or a symbol - never another &
      case '!': if (cl.t !== 'e') { val = this.gloopVal(nr, nc); this.setCell(nr, nc, ''); act = 2 } break
      case '+': if (cl.t === 'e') { this.setCell(nr, nc, String(1 + this.rng.int(9))); act = 3; val = this.gloopVal(nr, nc) } break
      case '^': case '-':
        if (cl.t === 'n') {
          const pv = parseDouble(this.displayText(nr, nc)), v = pv === null ? 0 : pv
          const delta = this.dataMode === 'x10' ? 0.1 : this.dataMode === 'x100' ? 0.01 : this.dataMode === 'x1000' ? 0.001 : 1
          this.setCell(nr, nc, fmtNum(f === '^' ? v + delta : Math.max(delta, v - delta))); act = 4; val = this.gloopVal(nr, nc)
        }
        break
      default: {
        const pt = this.displayText(pr, pc)
        if (pt !== '' && !pt.startsWith('&') && !pt.startsWith('%') && pt !== this.displayText(nr, nc)) { this.setCell(nr, nc, pt); act = 5; val = this.gloopVal(nr, nc) }
      }
    }
    this.logG(b, act, nr, nc, val)
  }
  logG(b, act, r, c, val) { this.gloopEvents.push([b ? b.id : -1, act, r + 1, c + 1, val]) }
  gloopVal(r, c) { const v = parseDouble(this.displayText(r, c)); return v === null ? 0 : roundHalfAway(v) }
  // editing ────────────────────────────────────────────────────────────
  setCell(r, c, text) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return
    const cell = this.parse(text)
    this.grid[r][c] = cell
    if (r < this.numText.length && c < this.numText[r].length) this.numText[r][c] = cell.t === 'n' ? String(text).trim() : null
    this.gridVersion++
    if (this.dataMode !== 'raw' && cell.t === 'n') this.recomputeSteps()
  }
  displayText(r, c) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return ''
    const x = this.grid[r][c]
    switch (x.t) { case 'e': return ''; case 'n': { const t = this.numText[r] && this.numText[r][c]; return t !== null && t !== undefined ? t : String(x.v) } default: return x.raw }
  }
  setMasks(columns, rowText) {
    this.colMask = parseMask(columns, true, this.cols); this.rowMask = parseMask(rowText, false, this.rows); this.gridVersion++
  }
  block(r1, c1, r2, c2) {
    const out = []
    for (let r = Math.max(0, Math.min(r1, r2)); r <= Math.min(this.rows - 1, Math.max(r1, r2)); r++) {
      const row = []; for (let c = Math.max(0, Math.min(c1, c2)); c <= Math.min(this.cols - 1, Math.max(c1, c2)); c++) row.push(this.displayText(r, c)); out.push(row)
    }
    return out
  }
  clearBlock(r1, c1, r2, c2) { for (let r = Math.max(0, Math.min(r1, r2)); r <= Math.min(this.rows - 1, Math.max(r1, r2)); r++) for (let c = Math.max(0, Math.min(c1, c2)); c <= Math.min(this.cols - 1, Math.max(c1, c2)); c++) this.setCell(r, c, '') }
  // paste a block; when it came from another place in the workbook (fromRow/fromCol = where its top-left cell was) every formula's relative references move with it, like Excel
  pasteBlock(data, r0, c0, fromRow = null, fromCol = null) {
    data.forEach((row, i) => row.forEach((t, j) => {
      const r = r0 + i, c = c0 + j
      if (r >= this.rows || c >= this.cols) return
      if (fromRow !== null && fromCol !== null && t.startsWith('=')) this.setCell(r, c, shiftFormula(t, r - (fromRow + i), c - (fromCol + j))); else this.setCell(r, c, t)
    }))
  }
  // the fill handle: extend the block (r1,c1)-(r2,c2) down / right / up / left to row toR / column toC. Two or more plain numbers continue as a series (1,2 -> 3,4,5); anything else repeats and formulas shift.
  fill(r1, c1, r2, c2, toR, toC) {
    if (r1 < 0 || c1 < 0 || r2 >= this.rows || c2 >= this.cols || r1 > r2 || c1 > c2) return
    const down = toR > r2, up = toR < r1, right = toC > c2, left = toC < c1
    const numberOf = (r, c) => (this.grid[r][c].t === 'n' ? parseDouble(this.displayText(r, c)) : null)
    const range = (a, b) => { const o = []; for (let k = a; k <= b; k++) o.push(k); return o }
    if (down || up) {
      const n = r2 - r1 + 1
      const targets = down ? range(r2 + 1, Math.min(toR, this.rows - 1)) : range(Math.max(toR, 0), r1 - 1).reverse()
      for (let c = c1; c <= c2; c++) {
        const nums = range(r1, r2).map(r => numberOf(r, c))
        const series = n >= 2 && !nums.includes(null)
        const step = series ? (nums[n - 1] - nums[0]) / (n - 1) : 0
        for (const tr of targets) {
          if (series) { this.setCell(tr, c, numToStr(down ? nums[n - 1] + step * (tr - r2) : nums[0] - step * (r1 - tr))); continue }
          const idx = down ? (tr - r1) % n : n - 1 - ((r1 - 1 - tr) % n), src = r1 + idx, t = this.displayText(src, c)
          this.setCell(tr, c, t.startsWith('=') ? shiftFormula(t, tr - src, 0) : t)
        }
      }
    } else if (right || left) {
      const n = c2 - c1 + 1
      const targets = right ? range(c2 + 1, Math.min(toC, this.cols - 1)) : range(Math.max(toC, 0), c1 - 1).reverse()
      for (let r = r1; r <= r2; r++) {
        const nums = range(c1, c2).map(c => numberOf(r, c))
        const series = n >= 2 && !nums.includes(null)
        const step = series ? (nums[n - 1] - nums[0]) / (n - 1) : 0
        for (const tc of targets) {
          if (series) { this.setCell(r, tc, numToStr(right ? nums[n - 1] + step * (tc - c2) : nums[0] - step * (c1 - tc))); continue }
          const idx = right ? (tc - c1) % n : n - 1 - ((c1 - 1 - tc) % n), src = c1 + idx, t = this.displayText(r, src)
          this.setCell(r, tc, t.startsWith('=') ? shiftFormula(t, 0, tc - src) : t)
        }
      }
    }
  }
  csvText() {
    const esc = s => /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
    const lines = [this.headers.map(esc).join(',')]
    for (let r = 0; r < this.rows; r++) { const row = []; for (let c = 0; c < this.cols; c++) row.push(esc(this.displayText(r, c))); lines.push(row.join(',')) }
    return lines.join('\n') + '\n'
  }
  loadCSV(text) {
    let rows = parseCSV(text); if (!rows.length) return false
    const headers = rows.shift()
    rows = rows.filter(r => r.some(x => x.trim() !== ''))
    this.load(headers, rows); return true
  }
  // resize the grid (keeps what fits)
  resize(newRows, newCols) {
    const g = [], t = [], h = []
    for (let r = 0; r < newRows; r++) { const row = [], trow = []; for (let c = 0; c < newCols; c++) { row.push(r < this.rows && c < this.cols ? this.grid[r][c] : EMPTY); trow.push(r < this.rows && c < this.cols ? this.numText[r][c] : null) } g.push(row); t.push(trow) }
    for (let c = 0; c < newCols; c++) h.push(c < this.headers.length ? this.headers[c] : '')
    this.grid = g; this.numText = t; this.headers = h; this.rows = newRows; this.cols = newCols; this.loadedGrid = g.map(r => r.slice()); this.buildBands(); this.gridVersion++
  }
}
const BLOB_DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]]
const BLOB_OPS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#', '_', '*', ':', '!', '?', '@', '^', '$', '~', '}', '>', '%', '.']
function parseBlob(raw) {
  const fx = []; let digits = '', count = 0, lead = true
  for (const ch of Array.from(raw)) { if (ch === '&' && lead) { count++; continue } lead = false; if (ch >= '0' && ch <= '9') digits += ch; else if ('!+^-=?'.includes(ch) && !fx.includes(ch)) fx.push(ch) }
  const n = digits === '' ? NaN : parseInt(digits, 10)
  return { fx, period: Math.max(1, Math.min(64, isNaN(n) ? 2 : n)), count: Math.max(1, Math.min(8, count)) }      // && = two Gloops from one cell, &&& = three ... up to 8
}
const BLOB_IDX = 67108864                                             // blob key = member number * this + the cell (row * 4096 + column): every Gloop of a brood has its own
function fmtNum(v) { let s = v.toFixed(3); while (s.endsWith('0')) s = s.slice(0, -1); if (s.endsWith('.')) s = s.slice(0, -1); return s }
function parseDrift(raw) {
  let lo = 1, hi = 16, st = 1
  const body = raw.slice(1)
  const parts = splitOnce(body, ':', false)
  if (parts.length) {
    const bits = splitOnce(parts[0], '-', true)
    if (bits.length === 2) { const a = leadingInt(bits[0]), c = leadingInt(bits[1]); if (a !== null && c !== null) { lo = a; hi = Math.max(c, a) } }
  }
  if (parts.length === 2) { const s = leadingInt(parts[1]); if (s !== null) st = Math.max(1, s) }
  return [lo, hi, st]
}
function leadingInt(s) { const m = /^\d+/.exec(s); return m ? parseInt(m[0], 10) : null }
function splitOnce(s, sep, omitEmpty) {
  const i = s.indexOf(sep)
  const pieces = i < 0 ? [s] : [s.slice(0, i), s.slice(i + 1)]
  return omitEmpty ? pieces.filter(p => p.length) : pieces
}
const isDigitCh = ch => ch >= '0' && ch <= '9'
function parseMask(text, columns, limit) {
  const t = String(text).trim().toUpperCase()
  if (!t || t === 'ALL' || t === '*') return null
  const out = new Set()
  const idx = s => columns ? (/^[A-Z]+$/.test(s) ? letterToCol(s) : null) : (/^\d+$/.test(s) ? parseInt(s, 10) - 1 : null)
  for (const part of t.split(/[, ]+/).filter(Boolean)) {
    const k = part.indexOf('-')
    const ends = k < 0 ? [part] : [part.slice(0, k), part.slice(k + 1)].filter(Boolean)
    if (ends.length === 2) { const a = idx(ends[0]), b = idx(ends[1]); if (a !== null && b !== null) for (let q = Math.min(a, b); q <= Math.max(a, b); q++) if (q >= 0 && q < limit) out.add(q) }
    else { const a = idx(part); if (a !== null && a >= 0 && a < limit) out.add(a) }
  }
  return out
}
function maskText(set, columns) {
  const name = i => columns ? colLetter(i) : String(i + 1)
  const v = [...set].sort((a, b) => a - b), parts = []
  for (let i = 0; i < v.length;) { let j = i; while (j + 1 < v.length && v[j + 1] === v[j] + 1) j++; parts.push(j > i ? name(v[i]) + '-' + name(v[j]) : name(v[i])); i = j + 1 }
  return parts.length ? parts.join(',') : '-'
}
// minimal RFC4180 reader (quoted fields, embedded commas/newlines, "" escapes)
function parseCSV(text) {
  const rows = []; let row = [], field = '', inQ = false
  const chars = Array.from(text)
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    if (inQ) {
      if (ch === '"') { if (chars[i + 1] === '"') { field += '"'; i++ } else inQ = false } else field += ch
    } else if (ch === '"' && field === '') inQ = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && chars[i + 1] === '\n') i++
      row.push(field); field = ''
      if (!(row.length === 1 && row[0] === '')) rows.push(row)
      row = []
    } else field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}
function parseRatio(t) {
  const s = String(t).trim(); let v = parseFloat(s); if (!isFinite(v)) v = 1
  const m = /^(.+)\/(.+)$/.exec(s)
  if (m) { const a = parseFloat(m[1]), b = parseFloat(m[2]); if (isFinite(a) && isFinite(b) && b > 0) v = a / b }
  return (isFinite(v) && v > 0) ? Math.max(0.0625, Math.min(8, v)) : 1
}

// ── the workbook: a mixer + CSV tabs ───────────────────────────────────
// the chords that fit a key: every scale degree as a root, with every chord quality whose notes are ALL in the scale (the dropdown on chord cells).  Names are what the cell parser reads.
const CHORD_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const CHORD_QUALITIES = [['maj', [0, 4, 7]], ['m', [0, 3, 7]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['sus2', [0, 2, 7]], ['sus4', [0, 5, 7]],
  ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]], ['dom7', [0, 4, 7, 10]], ['maj9', [0, 4, 7, 11, 14]], ['m9', [0, 3, 7, 10, 14]], ['add9', [0, 4, 7, 14]]]
function chordList(scaleName, rootIdx) {
  const sc = SCALES[scaleName] || SCALES.minor, inKey = new Set(sc.map(x => (rootIdx + x) % 12)), out = []
  sc.forEach((iv, degree) => {
    const rp = (rootIdx + iv) % 12
    for (const [q, ivs] of CHORD_QUALITIES) {
      const tones = ivs.map(i => (rp + i) % 12)
      if (tones.every(t => inKey.has(t))) out.push({ name: CHORD_ROOTS[rp] + q, degree: degree + 1, root: CHORD_ROOTS[rp], tones: tones.map(t => CHORD_ROOTS[t]).join(' ') })
    }
  })
  return out
}
// WHEN each hit of a ratchet falls inside its step, as a fraction 0..1 of the step. shape 0 = even, 1 = FALLING (each gap 72% of the one before: closes up like something bouncing down stairs), 2 = RISING (the same gaps in reverse).
// The first hit is always on the beat and the last always lands one even gap before the next step, so every shape stays locked to the grid.
function ratchetTimes(n, shape) {
  n = Math.max(1, Math.min(16, n | 0)); const t = [0]
  if (n === 1) return t
  const span = (n - 1) / n, g = []; for (let i = 0; i < n - 1; i++) g.push(shape === 0 ? 1 : Math.pow(0.72, shape === 1 ? i : n - 2 - i))
  const tot = g.reduce((a, b) => a + b, 0); let acc = 0
  for (let i = 0; i < n - 1; i++) { acc += g[i]; t.push(span * acc / tot) }
  return t
}
// COMPANION KEYS: the keys that sound good with a home key, so every tab after the first can only choose from these.  Closely related keys: the same notes or one note different.
//   minor home (C minor): relative major (Eb), dominant (G minor), subdominant (F minor), the relative majors of those two (Bb major, Ab major).  Major home: the mirror image.  Any other scale: the home, a fifth up and a fifth down.
const ROOT_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
function companionKeys(scaleName, rootIdx) {
  const nm = r => ROOT_FLAT[((r % 12) + 12) % 12], pretty = s => String(s).replace(/_/g, ' ')
  const mk = (id, off, scale, role) => { const root = (((rootIdx + off) % 12) + 12) % 12; return { id, root, scale, label: nm(root) + ' ' + pretty(scale), role } }
  if (scaleName === 'minor') return [mk('home', 0, 'minor', 'home'), mk('rel', 3, 'major', 'relative major: the same notes'), mk('dom', 7, 'minor', 'dominant: one note different'), mk('sub', 5, 'minor', 'subdominant: one note different'), mk('reldom', 10, 'major', 'relative major of the dominant'), mk('relsub', 8, 'major', 'relative major of the subdominant')]
  if (scaleName === 'major') return [mk('home', 0, 'major', 'home'), mk('rel', 9, 'minor', 'relative minor: the same notes'), mk('dom', 7, 'major', 'dominant: one note different'), mk('sub', 5, 'major', 'subdominant: one note different'), mk('reldom', 4, 'minor', 'relative minor of the dominant'), mk('relsub', 2, 'minor', 'relative minor of the subdominant')]
  return [mk('home', 0, scaleName, 'home'), mk('up5', 7, scaleName, 'a fifth up: one note different'), mk('dn5', 5, scaleName, 'a fifth down: one note different')]
}
class Sheet {
  constructor(name, isMixer, engine) {
    this.keyRel = 'home'; this.pendingKey = null                       // this tab's key as a relation to the first tab's (home) key; pendingKey lands at the next 2-bar boundary
    this.name = name; this.isMixer = isMixer; this.engine = engine; this.note = ''
    this.ratioText = '1'; this.ratio = 1
    this.on = false; this.mute = false; this.solo = false
    this.level = 100                                                   // the tab's level, 0..100 %: scales the velocity of every note it plays (100 = untouched, 0 = silent)
    this.logFor = null; this.logBuf = []; this.logDirty = false; this.logPrev = []; this.logAll = []; this.logCut = false        // logAll = EVERY row of the whole play (flat, 8 numbers a row), the tab itself only shows the last 64   // a BANG LOG sheet: the name of the tab whose bangs it records (live, as ordinary cells other tabs can read)
    this.chordLists = []                              // [[r1, c1, r2, c2]] ranges whose cells get the chord dropdown (UI only; the engine never looks at it)
    this.colText = ''; this.rowText = ''; this.pending = null; this.activity = 0; this.acc = 0; this.hitLog = []
  }
}
const ZONE_SPEEDS = ['1/4', '1/3', '1/2', '2/3', '3/4', '1', '5/4', '4/3', '3/2', '5/3', '2', '3', '4']
const ZONE_KEYS = ['home', 'rel', 'iv', 'v', 'up5', 'dn5']
// the keys a zone may use, all close relatives of the sheet's key: the same notes with a different home (relative, IV, V) or the neighbour key a fifth away (one note different)
function zoneKeyOf(scaleName, rootIdx, key) {
  const sc = SCALES[scaleName] || SCALES.minor, n = sc.length
  if (key === 'up5') return { root: (rootIdx + 7) % 12, intervals: sc }
  if (key === 'dn5') return { root: (rootIdx + 5) % 12, intervals: sc }
  const minorish = n >= 3 && sc[2] === 3
  const idx = key === 'rel' ? Math.min(n - 1, minorish ? 2 : 5) : key === 'iv' ? Math.min(n - 1, 3) : key === 'v' ? Math.min(n - 1, 4) : 0
  return { root: (rootIdx + sc[idx]) % 12, intervals: sc.map(x => ((x - sc[idx]) % 12 + 12) % 12).sort((a, b) => a - b) }
}
function zoneKeyChoices(scaleName, rootIdx) {                              // [{key, label}] for the menus: "Home · C minor", "Relative · Eb major" ...
  const name = (rt, iv) => { const m = SCALE_ORDER.find(k => SCALES[k].length === iv.length && SCALES[k].every((x, i) => x === iv[i])); return ROOT_NAMES[rt] + ' ' + (m ? m.replace(/_/g, ' ') : 'mode') }
  const lab = { home: 'Home', rel: 'Relative', iv: 'IV', v: 'V', up5: 'Fifth up', dn5: 'Fifth down' }
  return ZONE_KEYS.map(k => { const ki = zoneKeyOf(scaleName, rootIdx, k); return { key: k, label: lab[k], note: name(ki.root, ki.intervals) } })
}
const LOG_MAX_ROWS = 400000                  // the whole-play log keeps up to this many rows (a very long dense run is cut there)
const NOTE_LEN_STEPS = [1, 2, 4, 8]       // ribbon note length: 1/4, 1/2, 1, 2 beats = 1, 2, 4, 8 ticks (a tick is a 16th)
class Workbook {
  // opts.rng: (seed) => rng   (tests pass a SplitMix64 factory; the app uses Math.random)
  constructor(seed = 1, rngFactory = null) {
    this.rngFactory = rngFactory || (() => fastRandom())
    this.seedBase = BigInt(seed); this.gtick = 0; this.rawOut = []; this.names = {}
    const e = new Engine(this.rngFactory(1)); e.load([''], [['']]); e.isMaster = true; e.autoStart = false
    this.sheets = [new Sheet('MIXER', true, e)]; e.host = this
  }
  get tabs() { return this.sheets.filter(s => !s.isMixer) }                           // every CSV sheet
  get playTabs() { return this.sheets.filter(s => !s.isMixer) }                        // the sheets that play
  sheet(n) { const l = String(n).toLowerCase(); return this.sheets.find(s => s.name.toLowerCase() === l) || null }
  uniqueName(base = 'S') { let n = 1; while (this.sheet(base + n)) n++; return base + n }
  addSheet(name = null, rows = 8, cols = 16, like = null) {
    this.seedBase = BigInt.asUintN(64, this.seedBase + 7919n)
    const e = new Engine(this.rngFactory(this.seedBase)); e.maxBangs = 512; { const sd = this.seedBase; e.zoneRngMake = i => this.rngFactory(BigInt.asUintN(64, sd + 104729n * BigInt(i + 1))) }
    if (like) { e.scale = like.scale; e.root = like.root; e.octMin = like.octMin; e.octMax = like.octMax; e.multiChannel = like.multiChannel; e.midiChannel = like.midiChannel; e.polyCap = like.polyCap; e.density = like.density; e.loopBars = like.loopBars; e.bpm = like.bpm }
    e.load(Array(cols).fill(''), Array.from({ length: rows }, () => Array(cols).fill('')))
    const sh = new Sheet(name || this.uniqueName(), false, e); e.host = this; this.sheets.push(sh)
    if (this.live) sh.pending = 'on'; else sh.on = true               // a new tab is ON (it used to open OFF and look broken); added mid-play it comes in on the next bar. Saved workbooks also load ON.
    return sh
  }
  duplicate(src) {
    const e = src.engine
    let base = src.name.replace(/\d+$/, ''); if (!base) base = 'S'
    const sh = this.addSheet(this.uniqueName(base), e.rows, e.cols, e); const t = sh.engine
    t.headers = e.headers.slice(); t.dataMode = e.dataMode; t.colChannel = e.colChannel.slice(); t.colNote = e.colNote.slice(); t.stepSeq = e.stepSeq; t.startR = e.startR; t.startC = e.startC
    for (let r = 0; r < e.rows; r++) for (let c = 0; c < e.cols; c++) t.setCell(r, c, e.displayText(r, c))
    t.loadedGrid = t.grid.map(r => r.slice()); if (e.zones.length) t.setZones(e.zones)
    sh.ratioText = src.ratioText; sh.ratio = src.ratio; sh.level = src.level; t.noteLen = e.noteLen; sh.colText = src.colText; sh.rowText = src.rowText; sh.note = src.note
    t.setMasks(sh.colText, sh.rowText)
    return sh
  }
  // close a tab; when the last playing tab goes a blank tab appears
  remove(sh) {
    if (sh.isMixer) return
    this.sheets = this.sheets.filter(x => x !== sh && !(x.logFor && x.logFor.toLowerCase() === sh.name.toLowerCase()))
    if (!this.playTabs.length) this.addSheet(null, 8, 16, null)
    this.applySheetKeys()
  }
  rename(sh, raw) {
    const nn = String(raw).replace(/[^A-Za-z0-9_]/g, '').slice(0, 12)
    if (!nn || sh.isMixer) return false
    const other = this.sheet(nn); if (other && other !== sh) return false
    const old = sh.name; sh.name = nn
    for (const x of this.sheets) if (x.logFor && x.logFor.toLowerCase() === old.toLowerCase()) x.logFor = nn
    for (const k of Object.keys(this.names)) if (this.names[k].toLowerCase().startsWith(old.toLowerCase() + '!')) this.names[k] = nn + this.names[k].slice(old.length)
    return true
  }
  forEachEngine(f) { for (const s of this.sheets) f(s.engine) }
  /// the first tab is the reference: its key is the home key. Every later tab plays in its chosen companion of it (call again whenever the home key changes)
  applySheetKeys() {
    const g = this.tabs[0]; if (!g) return
    const list = companionKeys(g.engine.scale, g.engine.root)
    this.tabs.forEach((sh, i) => { if (i === 0) { sh.keyRel = 'home'; sh.pendingKey = null; return } const k = list.find(x => x.id === sh.keyRel) || list[0]; if (k.id !== sh.keyRel) sh.keyRel = 'home'; sh.engine.root = k.root; sh.engine.scale = k.scale })
  }
  /// ask for a tab's key. Stopped: it changes now. Playing: it waits and lands at the start of the next 2-bar block (32 steps), so the change is in time.
  requestKey(sh, id, playing) {
    const first = this.tabs[0]; if (!sh || sh === first || sh.isMixer) return
    if (!playing) { sh.keyRel = id; sh.pendingKey = null; this.applySheetKeys(); return }
    sh.pendingKey = id === sh.keyRel ? null : id
  }
  isAudible(sh) { if (sh.isMixer || !sh.on || sh.mute) return false; return !this.playTabs.some(t => t.solo) || sh.solo }
  toggleOn(sh, playing) {
    if (!playing) { sh.on = !sh.on; sh.pending = null; return }
    const target = sh.pending === null ? !sh.on : !(sh.pending === 'on')                      // the state it will have after the next bar
    sh.pending = target ? 'on' : 'off'
    if ((sh.pending === 'on' && sh.on) || (sh.pending === 'off' && !sh.on)) sh.pending = null
  }
  // the Gloop kill button: every blob dies and every & cell in every sheet is emptied; returns how many & cells went
  killGloops() {
    let n = 0
    for (const sh of this.sheets) {
      if (sh.isMixer) continue
      const e = sh.engine
      for (let r = 0; r < e.rows; r++) for (let c = 0; c < e.cols; c++) { const x = e.grid[r][c]; if (x.t === 'o' && x.op === '&') { e.setCell(r, c, ''); n++ } }
      for (const b of e.blobs) b.dead = true; for (const b of e.homeBlobs) b.dead = true; e.blobs = []; e.homeBlobs = []; e.blobCool = new Map()
      for (const k of e.zoneKids) { for (const b of k.blobs) b.dead = true; for (const b of k.homeBlobs) b.dead = true; k.blobs = []; k.homeBlobs = []; k.blobCool = new Map() }
      e.loadedGrid = e.loadedGrid.map(row => row.map(x => (x.t === 'o' && x.op === '&' ? EMPTY : x)))
    }
    return n
  }
  start() { this.live = true; this.gtick = 0; this.restoreHome(); { const g = this.tabs[0]; this.homeBase = g ? { root: g.engine.root, scale: g.engine.scale } : null } for (const sh of this.sheets) if (sh.pendingKey) { sh.keyRel = sh.pendingKey; sh.pendingKey = null }; this.applySheetKeys(); for (const sh of this.sheets) { sh.pending = null; sh.engine.start(); sh.acc = 0; sh.logPrev = [] }; for (const L of this.sheets) if (L.logFor) { L.logBuf = []; L.logAll = []; L.logCut = false; this.flushLog(L) } }
  /// RESET ALL: every open tab's cells go back as loaded (nothing else: key, octaves, channels, length stay). While playing it lands on the next bar line; stopped, it is immediate.
  resetAll(playing) { if (playing) this.resetPending = true; else this.doResetAll(false) }
  doResetAll(playing) { this.resetPending = false; for (const sh of this.tabs) { sh.engine.resetGrid(); if (!playing) sh.engine.stop() } }
  startPlaying() { this.start(); for (const sh of this.playTabs) { const e = sh.engine; if (e.density > 1) for (let i = 1; i < e.density; i++) e.spawnFromStart() } }
  stop() { this.live = false; for (const sh of this.sheets) { sh.engine.stop(); if (sh.pending === 'on') { sh.on = true; sh.pending = null } }; this.restoreHome() }
  step() {
    this.gtick++
    if ((this.gtick - 1) % 32 === 0) {
      let kc = false; for (const sh of this.tabs) if (sh.pendingKey) { sh.keyRel = sh.pendingKey; sh.pendingKey = null; kc = true }
      if (this.pendingHome && this.homeBase && this.tabs[0]) { const k = companionKeys(this.homeBase.scale, this.homeBase.root).find(x => x.id === this.pendingHome); if (k) { this.tabs[0].engine.root = k.root; this.tabs[0].engine.scale = k.scale; kc = true } this.pendingHome = null }
      if (kc) this.applySheetKeys()
    }          // a key change lands on the 2-bar line
    const bar = (this.gtick - 1) % 16 === 0
    if (bar && this.resetPending) this.doResetAll(true)
    if (bar) for (const sh of this.playTabs) { if (sh.pending === 'on') { sh.engine.start(); sh.acc = 0; sh.on = true } else if (sh.pending === 'off') sh.on = false; sh.pending = null }
    const out = []; this.rawOut = []
    const anySolo = this.playTabs.some(t => t.solo)
    const logSrc = this.sheets.some(x => x.logFor) ? new Set(this.sheets.filter(x => x.logFor).map(x => x.logFor.toLowerCase())) : null
    for (const sh of this.playTabs) {
      const audible = sh.on && !sh.mute && (!anySolo || sh.solo)
      sh.acc += sh.ratio
      const n = Math.floor(sh.acc); sh.acc -= n
      sh.activity = 0; sh.hitLog = []
      if (n === 0) continue
      for (let k = 0; k < n; k++) {
        const ev = sh.engine.step(); sh.activity += ev.length
        if (logSrc && logSrc.has(sh.name.toLowerCase())) this.logTick(sh, ev)
        for (const h of sh.engine.hits) sh.hitLog.push(h)
        if (audible) {
          for (const m of sh.engine.ccOut) this.rawOut.push(m)
          for (const x of ev) {
            x.cap = sh.engine.stepSeq && x.c >= 0 && sh.engine.colNote[x.c] != null ? 0 : sh.engine.polyCap; x.ratio = sh.ratio; x.sheet = sh
            if (sh.level < 100) { if (sh.level <= 0) continue; x.vel = Math.max(1, Math.min(127, Math.round(x.vel * sh.level / 100))) }          // the tab's level fader
            out.push(x)
          }
        }
      }
    }
    if (logSrc && this.gtick % 16 === 0) for (const L of this.sheets) if (L.logFor && L.logDirty) this.flushLog(L)          // the logs are rewritten at the end of every bar
    return out
  }
  // BANG LOG: one row per bang per tick: TICK, BANG, ROW, COL, STEP (the number it played, 0 = none), NOTE (MIDI, 0 = none). The newest rows sit at the bottom of the sheet.
  logTick(sh, ev) {
    const targets = this.sheets.filter(L => L.logFor && L.logFor.toLowerCase() === sh.name.toLowerCase()); if (!targets.length) return
    const fired = []                                                                   // the first note each bang played this tick, in the order they played
    for (const x of ev) if (x.flag !== 'g' && x.bang !== undefined && !fired.some(f => f.bang === x.bang)) fired.push(x)
    const add = row => { for (const L of targets) { L.logBuf.push(row); L.logDirty = true; if (L.logAll.length < 8 * LOG_MAX_ROWS) { for (let k = 0; k < 8; k++) L.logAll.push(row[k]) } else L.logCut = true } }
    const prev = sh.logPrev, now = []                                                  // the bangs alive last tick [id, row, col]: a new id is BORN (ACT 1), one that is gone has ENDED (ACT 2)
    for (const b of sh.engine.allBangs) { const f = fired.find(x => x.bang === b.id); const rr = f ? f.r + 1 : b.r + 1, cc = f ? f.c + 1 : b.c + 1; now.push([b.id, rr, cc]); add([this.gtick, 1, b.id, rr, cc, f ? Math.max(0, f.value) : 0, f ? f.note : 0, prev.some(p => p[0] === b.id) ? 0 : 1]) }     // KIND 1 = a bang: it sits on the cell it played, or the cell it rests on
    for (const p of prev) if (!now.some(n => n[0] === p[0])) add([this.gtick, 1, p[0], p[1], p[2], 0, 0, 2])
    sh.logPrev = now
    for (const f of fired) if (!sh.engine.allBangs.some(b => b.id === f.bang)) add([this.gtick, 1, f.bang, f.r + 1, f.c + 1, Math.max(0, f.value), f.note, 0])      // a bang that played and then ended
    for (const g of sh.engine.gloopEvents) add([this.gtick, 2, g[0], g[2], g[3], g[4], 0, g[1]])      // KIND 2 = a Gloop: ACT 1 moved, 2 chomped, 3 planted, 4 nudged, 5 copied, 6 mutated, 7 crash, 8 spawn, 10 portal, 11 hopped tab, 12 died; STEP = the number involved
    for (const L of targets) if (L.logBuf.length > 512) L.logBuf.splice(0, L.logBuf.length - 256)
  }
  // the whole play as CSV (BAR, TICK, KIND, ID, ROW, COL, STEP, NOTE, ACT + two plain-language columns)
  logCSV(L) {
    const ACT = { 1: 'moved', 2: 'chomped', 3: 'planted', 4: 'nudged', 5: 'copied', 6: 'mutated', 7: 'crash', 8: 'spawn', 10: 'portal', 11: 'hopped tab', 12: 'died' }, a = L.logAll, out = ['BAR,TICK,KIND,ID,ROW,COL,STEP,NOTE,ACT,KIND_NAME,WHAT']
    for (let i = 0; i + 7 < a.length; i += 8) {
      const t = a[i], kind = a[i + 1], act = a[i + 7], note = a[i + 6]
      const what = kind === 1 ? (act === 1 ? 'born' : act === 2 ? 'ended' : (note > 0 ? 'played' : 'rest')) : (ACT[act] || '')
      out.push(`${Math.floor((t - 1) / 16) + 1},${t},${kind},${a[i + 2]},${a[i + 3]},${a[i + 4]},${a[i + 5]},${note},${act},${kind === 1 ? 'bang' : 'gloop'},${what}`)
    }
    return out.join('\n') + '\n'
  }
  flushLog(L) {
    const e = L.engine, rows = e.rows, buf = L.logBuf, n = Math.min(rows, buf.length), first = buf.length - n
    for (let j = 0; j < rows; j++) { const ent = j >= rows - n ? buf[first + j - (rows - n)] : null; for (let c = 0; c < 8 && c < e.cols; c++) e.setCell(j, c, ent ? String(ent[c]) : '') }
    L.logDirty = false
  }
  addLog(src) {                                          // a new tab that records the bangs of `src`
    if (src.isMixer || src.logFor) return null
    const sh = this.addSheet(this.uniqueName(src.name.slice(0, 8) + '_LOG'), 64, 8, src.engine)
    sh.logPrev = []; sh.logFor = src.name; sh.engine.headers = ['TICK', 'KIND', 'ID', 'ROW', 'COL', 'STEP', 'NOTE', 'ACT']; sh.engine.loadedGrid = sh.engine.grid.map(r => r.slice())
    sh.note = `${sh.name} records the bangs of ${src.name}: one row per bang per tick and one per Gloop event (tick, kind 1 bang / 2 Gloop, id, row, column, the number involved, the MIDI note, and ACT: for a bang 1 = born, 2 = ended; for a Gloop its action). The newest rows are at the bottom and it refreshes every bar. Other tabs can read it (=${sh.name}!C60), you can chart it, and if you switch it ON it plays its own history.`
    this.sheets = this.sheets.filter(x => x !== sh); const i = this.sheets.indexOf(src); this.sheets.splice(i < 0 ? this.sheets.length : i + 1, 0, sh)
    return sh
  }
  hostCell(name, r, c, from, env) { const en = name === null ? from : (this.sheet(name) || {}).engine; return en ? en.valueAt(r, c, env) : F.ERR('#REF!') }
  hostRange(name, r1, c1, r2, c2, from, env) {
    const en = name === null ? from : (this.sheet(name) || {}).engine; if (!en) return [[F.ERR('#REF!')]]
    const out = []
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) { const row = []; for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) row.push(en.valueAt(r, c, env)); out.push(row) }
    return out
  }
  /// a key marker (+rel ...) was hit. On the first tab it moves the HOME key (everyone follows), measured from the key the song started in; on any other tab it moves that tab only.
  hostKey(id, from) {
    let e = from; while (e.zoneParent) e = e.zoneParent
    const sh = this.tabs.find(s => s.engine === e); if (!sh) return
    if (sh === this.tabs[0]) { if (!this.homeBase) this.homeBase = { root: e.root, scale: e.scale }; if (companionKeys(this.homeBase.scale, this.homeBase.root).some(k => k.id === id)) this.pendingHome = id }
    else this.requestKey(sh, id, true)
  }
  /// the ribbon key was changed by hand: it is the new start key of the song
  rebaseHome() { const g = this.tabs[0]; this.homeBase = this.homeBase && g ? { root: g.engine.root, scale: g.engine.scale } : null; this.pendingHome = null }
  restoreHome() { const g = this.tabs[0]; if (this.homeBase && g) { g.engine.root = this.homeBase.root; g.engine.scale = this.homeBase.scale }; this.homeBase = null; this.pendingHome = null; this.applySheetKeys() }
  hostSend(name, r, c, from) { const en = name === null ? from : (this.sheet(name) || {}).engine; if (en) en.spawnAt(r, c) }
  hostEngine(n) { const s = this.sheet(n); return s && !s.isMixer ? s.engine : null }
  hostNextTab(from) { const t = this.playTabs; const i = t.findIndex(x => x.engine === from); if (t.length < 2 || i < 0) return null; for (let k = 1; k < t.length; k++) { const sh = t[(i + k) % t.length], c = sh.engine; if (!c.ccMode && !c.isRhythm && !sh.logFor) return c } return null }
  hostTick() { return this.gtick }
  hostName(n) {
    const t = this.names[n.toUpperCase()]; if (!t) return null
    let sh = null, body = t; const bang = t.indexOf('!'); if (bang >= 0) { sh = t.slice(0, bang); body = t.slice(bang + 1) }
    const parts = body.split(':').filter(x => x.length)
    const a = F.FormulaParser.cellText(parts[0]); if (!a) return null
    if (parts.length === 2) { const b = F.FormulaParser.cellText(parts[1]); if (b) return [sh, a[0], a[1], b[0], b[1]] }
    return [sh, a[0], a[1], a[0], a[1]]
  }
  // name a block of cells (the Name Box)
  defineName(name, sheet, r1, c1, r2, c2) {
    const n = name.toUpperCase().replace(/[^A-Z0-9_]/g, '')
    if (!n || F.FormulaParser.cellText(n)) return false
    const a = F.colLetterStr(Math.min(c1, c2)) + (Math.min(r1, r2) + 1), b = F.colLetterStr(Math.max(c1, c2)) + (Math.max(r1, r2) + 1)
    this.names[n] = sheet + '!' + (a === b ? a : a + ':' + b); return true
  }
  readNumber(sheet, r, c) { const s = this.sheet(sheet); return s ? s.engine.numberAt(r, c) : null }
  // files (.cellwb: JSON, version 2: the same file the iPad plugin reads and writes) ───────────
  toJSON() {
    const g = this.tabs[0] ? this.tabs[0].engine : null
    return {
      version: 2, scale: g ? g.scale : undefined, root: g ? ROOT_NAMES[Math.max(0, Math.min(11, g.root))] : undefined, names: Object.keys(this.names).length ? Object.assign({}, this.names) : undefined,
      sheets: this.tabs.map(s => {
        const e = s.engine
        const o = { name: s.name, kind: 'sheet', rows: e.rows, cols: e.cols, headers: e.headers.slice(), ratio: s.ratioText, on: s.on, mute: s.mute, solo: s.solo, level: s.level < 100 ? s.level : undefined,
          colChannel: e.colChannel.slice(), chanLock: e.chanLock === null || e.chanLock === undefined ? undefined : e.chanLock, colNote: e.colNote.some(x => x !== undefined && x !== null) ? e.colNote.slice() : undefined, cells: Array.from({ length: e.rows }, (_, r) => Array.from({ length: e.cols }, (_, c) => e.displayText(r, c))),
          dataMode: e.dataMode, loopBars: e.loopBars, octMin: e.octMin, octMax: e.octMax, polyCap: e.polyCap, multi: e.multiChannel, channel: e.midiChannel }
        if (s.note) o.note = s.note
        if (s.keyRel && s.keyRel !== 'home') o.keyRel = s.keyRel
        o.noteLen = e.noteLen
        if (e.ccMode) o.ccMode = true
        if (e.stepSeq) o.stepSeq = true
        if (s.colText) o.colMask = s.colText
        if (s.chordLists.length) o.chordLists = s.chordLists.map(a => a.slice())
        if (s.logFor) o.logFor = s.logFor
        if (e.zones.length) o.zones = e.zones.map((z, i) => { const p = e.zoneProps[i], zo = { r: z.slice(0, 4) }; if (z.length === 6) zo.start = [z[4], z[5]]; if (p.speed !== '1') zo.speed = p.speed; if (p.key !== 'home') zo.key = p.key; if (p.ch !== null) zo.ch = p.ch; if (p.gin) zo.gin = p.gin.slice(); if (p.gout) zo.gout = p.gout.slice(); return zo })
        if (s.rowText) o.rowMask = s.rowText
        return o
      }),
    }
  }
  loadObject(f, like = null) {
    const csvs = (f.sheets || []).filter(s => (s.kind || 'sheet') === 'sheet' && !s.layer)      // old VEL / LEN / PAN layer sheets are dropped
    if (!csvs.length) return false
    this.sheets = this.sheets.filter(s => s.isMixer)
    this.names = Object.assign({}, f.names || {})
    const scaleName = f.scale, rootIdx = f.root !== undefined ? ROOT_NAMES.indexOf(f.root) : -1
    for (const s of csvs) {
      const sh = this.addSheet(s.name, Math.max(1, Math.min(10000, s.rows)), Math.max(1, Math.min(1000, s.cols)), like), e = sh.engine
      if (scaleName && SCALES[scaleName]) e.scale = scaleName; if (rootIdx >= 0) e.root = rootIdx
      if (s.octMin !== undefined) e.octMin = s.octMin; if (s.octMax !== undefined) e.octMax = s.octMax
      if (s.polyCap !== undefined) e.polyCap = s.polyCap; if (s.multi !== undefined) e.multiChannel = !!s.multi; if (s.channel !== undefined) e.midiChannel = s.channel
      if (s.loopBars !== undefined) e.loopBars = Math.max(0, Math.min(64, s.loopBars))
      e.noteLen = Math.max(0, Math.min(3, s.noteLen === undefined ? 1 : Math.round(s.noteLen))); e.ccMode = !!s.ccMode
      if (s.dataMode && ['raw', 'x10', 'x100', 'x1000', 'fit'].includes(s.dataMode)) e.dataMode = s.dataMode
      const cells = s.cells || []
      for (let r = 0; r < Math.min(e.rows, cells.length); r++) for (let c = 0; c < Math.min(e.cols, cells[r].length); c++) { const t = cells[r][c]; if (t) e.setCell(r, c, String(t)) }
      if (s.headers && s.headers.length === e.cols) e.headers = s.headers.slice()
      e.chanLock = (s.chanLock === undefined || s.chanLock === null) ? null : s.chanLock
      e.colChannel = (s.colChannel || []).map(x => x === null || x === undefined ? null : x)
      if (e.multiChannel) {                                       // the old 8-band channel mode is gone: each column gets its band's channel explicitly (same sound, now visible on the column)
        while (e.colChannel.length < e.cols) e.colChannel.push(null)
        for (let c = 0; c < e.cols; c++) if (e.colChannel[c] === null) e.colChannel[c] = e.voiceFor(c)
        e.multiChannel = false
      }
      e.stepSeq = !!s.stepSeq; e.colNote = Array.isArray(s.colNote) ? s.colNote.slice() : []
      e.loadedGrid = e.grid.map(r => r.slice()); e.gridVersion++
      sh.ratioText = s.ratio || '1'; sh.ratio = parseRatio(sh.ratioText); sh.on = true; sh.mute = !!s.mute; sh.solo = !!s.solo; sh.level = Number.isFinite(+s.level) && s.level !== null ? Math.max(0, Math.min(100, Math.round(+s.level))) : 100; sh.note = s.note || ''
      sh.colText = s.colMask || ''; sh.rowText = s.rowMask || ''; e.setMasks(sh.colText, sh.rowText)
      sh.keyRel = typeof s.keyRel === 'string' ? s.keyRel : 'home'
      sh.logFor = s.logFor || null; if (s.zones) e.setZones(s.zones)
      sh.chordLists = (s.chordLists || []).filter(a => Array.isArray(a) && a.length === 4 && a.every(Number.isInteger)).map(a => a.slice())
    }
    this.applySheetKeys()
    return true
  }
}

module.exports = { companionKeys, ratchetTimes, zoneKeyOf, zoneKeyChoices, ZONE_SPEEDS, ZONE_KEYS, chordList, SCALES, SCALE_ORDER, ROOT_NAMES, Engine, Workbook, Sheet, EMPTY, parseCell, parseDouble, parseTrigger, parseCSV, parseMask, maskText, parseRatio, colLetter, letterToCol, splitMix, fastRandom, roundAway: roundHalfAway, shiftFormula, numToStr, F }
