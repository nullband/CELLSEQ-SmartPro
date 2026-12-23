'use strict'
// CELLSEQ workbook for the Mac: MIDI only.  A MIXER tab plus CSV tabs, each tab a grid that bangs walk through (core.js = the same engine as the iPad plugin).
const { ipcRenderer, webFrame, clipboard, shell } = require('electron')
const MidiFile = require('./midifile.js')
const fs = require('fs'), os = require('os'), path = require('path')
const Core = require('./core.js')
const { Workbook, ratchetTimes, zoneKeyChoices, ZONE_SPEEDS, chordList, SCALE_ORDER, ROOT_NAMES, parseRatio, parseCSV, colLetter, letterToCol, maskText, shiftFormula } = Core

function tlPad() { document.documentElement.style.setProperty('--tl-pad', Math.ceil(92 / webFrame.getZoomFactor()) + 'px') }
tlPad(); window.addEventListener('resize', tlPad); window.addEventListener('keydown', () => setTimeout(tlPad, 50))
const $ = id => document.getElementById(id)

// ═══ state ═══════════════════════════════════════════════════════════════
const wb = new Workbook(1)
let active = null                  // the Sheet on screen
let bpm = 70, playing = false, midiOn = true
let gScale = 'minor', gRoot = 0
let wbFile = null                  // path of the open .cellwb
const ZOOMS = [1, 1.6, 2.4, 3.6]
const HDR = 38, RNW = 46

function ui(sh) {                  // per-tab view state (not saved)
  if (!sh.u) sh.u = { z: 0, sx: 0, sy: 0, cur: { r: 0, c: 0 }, sel: { r1: 0, c1: 0, r2: 0, c2: 0 }, undo: [], redo: [] }
  return sh.u
}
function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), ms) }
const nowSec = () => performance.now() / 1000

// ═══ popup menu ══════════════════════════════════════════════════════════
// items: {label, action, checked, disabled} | {sep:true} | {head:'text'} | {channels:{value, onPick}} | {label, chips:[{t, v, on, hint}], onPick}
function showMenu(x, y, items) {
  const m = $('menu'); m.innerHTML = ''
  for (const it of items) {
    const d = document.createElement('div')
    if (it.sep) { d.className = 'ms' }
    else if (it.head) { d.className = 'mh'; d.textContent = it.head }
    else if (it.chips) {                                                   // a row of small buttons: one click picks (keepOpen: the menu stays up and is redrawn)
      d.className = 'chiprow'; const lb = document.createElement('span'); lb.className = 'chlab'; lb.textContent = it.label; d.appendChild(lb)
      for (const c of it.chips) { const x = document.createElement('div'); x.className = 'chip' + (c.on ? ' sel' : ''); x.textContent = c.t; if (c.hint) x.title = c.hint; x.addEventListener('click', e => { e.stopPropagation(); if (!it.keepOpen) hideMenu(); it.onPick(c.v) }); d.appendChild(x) }
    }
    else if (it.channels) {
      d.className = 'chgrid'
      const mk = (label, v, cls = '') => { const c = document.createElement('div'); c.className = 'c ' + cls + (it.channels.value === v ? ' sel' : ''); c.textContent = label; c.addEventListener('click', e => { e.stopPropagation(); hideMenu(); it.channels.onPick(v) }); d.appendChild(c) }
      mk('auto', null, 'wide'); for (let i = 0; i < 16; i++) mk(String(i + 1), i)
    } else {
      d.className = 'mi' + (it.checked ? ' chk' : '') + (it.disabled ? ' dis' : '')
      d.innerHTML = '<span></span>'; d.firstChild.textContent = it.label
      if (it.hint) { const h = document.createElement('span'); h.style.color = '#aaa'; h.textContent = it.hint; d.appendChild(h) }
      d.addEventListener('click', e => { e.stopPropagation(); hideMenu(); it.action && it.action() })
    }
    m.appendChild(d)
  }
  m.style.display = 'block'
  const w = m.offsetWidth, h = m.offsetHeight
  m.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px'; m.style.top = Math.max(4, Math.min(y, innerHeight - h - 4)) + 'px'
}
function hideMenu() { $('menu').style.display = 'none' }
window.addEventListener('mousedown', e => { if (!e.target.closest('#menu')) hideMenu() }, true)
window.addEventListener('blur', hideMenu)

// ═══ MIDI ════════════════════════════════════════════════════════════════
let midiOut = null, MIDI_COUNT = 0
function loadMidiLib() { try { return require('@julusian/midi') } catch (e) { return require('midi') } }
function initMidi() {
  const sel = $('midi-port')
  if (process.env.CELLSEQ_NOMIDI) { sel.innerHTML = '<option>(test: no MIDI)</option>'; midiOn = false; $('btn-midi').classList.remove('on'); return }
  try {
    const midi = loadMidiLib(), out = new midi.Output(), n = out.getPortCount()
    sel.innerHTML = ''
    for (let i = 0; i < n; i++) { const o = document.createElement('option'); o.value = i; o.textContent = out.getPortName(i); sel.appendChild(o) }
    out.closePort()
    sel.addEventListener('change', () => openPort(parseInt(sel.value)))
    let def = Array.from(sel.options).findIndex(o => o.textContent.includes('IAC') && o.textContent.includes('Bus 1'))
    if (def < 0) def = 0
    sel.value = String(def); openPort(def)
  } catch (e) { console.warn('MIDI unavailable:', e.message); sel.innerHTML = '<option>MIDI unavailable</option>' }
}
function openPort(idx) {
  try { if (midiOut) { try { midiOut.closePort() } catch (e) {} } midiOut = new (loadMidiLib()).Output(); midiOut.openPort(idx) } catch (e) { console.warn('Port open failed:', e) }
}
function rawSend(msg) { if (midiOut && midiOn) try { midiOut.sendMessage(msg); MIDI_COUNT++ } catch (e) {} }
const sounding = Array.from({ length: 16 }, () => [])         // notes currently held, per channel
function release(entry) {
  clearTimeout(entry.timer)
  const list = sounding[entry.ch], i = list.indexOf(entry); if (i < 0) return
  list.splice(i, 1)
  if (midiOut) try { midiOut.sendMessage([0x80 | entry.ch, entry.note, 0]) } catch (e) {}
}
function sendNote(ev, tickMs) {
  if (ev.ratchet > 1) return sendRatchet(ev, tickMs)
  sendNoteGate(ev, Math.max(40, ev.durSteps * tickMs))
}
// RATCHET (the / operator): the note is repeated n times inside its step, each hit short (80% of its share of the step)
function sendRatchet(ev, tickMs) {
  const n = Math.min(16, ev.ratchet), ts = ratchetTimes(n, ev.shape || 0), ep = runEpoch
  const gate = k => Math.max(6, 0.8 * ((k < n - 1 ? ts[k + 1] - ts[k] : ts[k] - ts[k - 1]) * tickMs))          // 80% of the gap to the next hit (the last one uses the gap before it)
  sendNoteGate(ev, gate(0))
  for (let k = 1; k < n; k++) setTimeout(() => { if (ep === runEpoch && playing) sendNoteGate(ev, gate(k)) }, ts[k] * tickMs)
}
function sendNoteGate(ev, gateMs) {
  const ch = ev.channel & 15, note = Math.max(0, Math.min(127, ev.note)), vel = Math.max(1, Math.min(127, ev.vel))
  const list = sounding[ch]
  const same = list.find(x => x.note === note); if (same) release(same)                   // the same key again: let go first
  if (ev.cap > 0) while (list.length >= ev.cap) release(list[0])                          // polyphony cap: the oldest note gives way
  rawSend([0x90 | ch, note, vel])
  const entry = { ch, note, timer: null }
  entry.timer = setTimeout(() => release(entry), gateMs)
  list.push(entry)
}
function allNotesOff() {
  for (let ch = 0; ch < 16; ch++) { for (const e of sounding[ch].slice()) release(e); if (midiOut) try { midiOut.sendMessage([0xB0 | ch, 123, 0]) } catch (e) {} }
}

// ═══ Ableton Link via Carabiner ══════════════════════════════════════════
let lastLinkPlaying = null, linkSocket = null, linkConnected = false, linkWanted = false, linkRetryTimer = null, carabinerProc = null, linkPeers = 0, lastLocalBpm = 0
function connectCarabiner(port = 17000) {
  const net = require('net')
  linkSocket = new net.Socket()
  linkSocket.connect(port, '127.0.0.1', () => { linkConnected = true; linkSocket.write('enable-link\n'); linkSocket.write('enable-start-stop-sync\n'); linkSocket.write('status\n'); updateLinkStatus() })
  linkSocket.on('data', data => {
    for (const line of data.toString().split('\n')) {
      if (!line.trim()) continue
      try {
        const bpmM = line.match(/:bpm ([\d.]+)/), peersM = line.match(/:peers (\d+)/), beatM = line.match(/:beat ([\d.]+)/), phaseM = line.match(/:phase ([\d.]+)/), playM = line.match(/:playing (true|false)/)
        if (bpmM && performance.now() - lastLocalBpm > 1500) { const nb = Math.round(parseFloat(bpmM[1])); if (nb !== bpm && nb >= 20 && nb <= 300) setBpm(nb, true) }          // a tempo you just typed wins for 1.5 s
        if (beatM && phaseM) alignClockToLink(parseFloat(phaseM[1]))
        if (playM) { const p = playM[1] === 'true'; if (lastLinkPlaying !== null && p !== lastLinkPlaying) { if (p && !playing) play(); else if (!p && playing) stop() } lastLinkPlaying = p }          // only a CHANGE of Link's transport starts/stops us (its idle 'stopped' state must not cancel your own Play)
        if (peersM) { linkPeers = parseInt(peersM[1]); updateLinkStatus() }
      } catch (e) {}
    }
  })
  linkSocket.on('error', e => { linkConnected = false; updateLinkStatus(); if (linkWanted) linkRetry(e && e.code) })
  linkSocket.on('close', () => { linkConnected = false; lastLinkPlaying = null; updateLinkStatus(); if (linkWanted) linkRetry() })
}
function carabinerPath() { return ['/Applications/Carabiner', path.join(os.homedir(), 'Applications', 'Carabiner'), '/usr/local/bin/carabiner', '/opt/homebrew/bin/carabiner'].find(p => { try { return fs.statSync(p).isFile() } catch (e) { return false } }) }
function startCarabiner() {
  if (carabinerProc) return true
  const p = carabinerPath(); if (!p) return false
  try { carabinerProc = require('child_process').spawn(p, [], { stdio: 'ignore' }); carabinerProc.on('exit', () => { carabinerProc = null }); carabinerProc.on('error', () => { carabinerProc = null }); return true } catch (e) { carabinerProc = null; return false }
}
function linkRetry(code) {
  if (linkRetryTimer) return
  if (code === 'ECONNREFUSED') startCarabiner()
  linkRetryTimer = setTimeout(() => { linkRetryTimer = null; if (linkWanted && !linkConnected) connectCarabiner() }, 1500)
}
function setLinkWanted(on) {
  linkWanted = on; try { localStorage.setItem('cellseq.link', on ? '1' : '0') } catch (e) {}
  if (on) { if (!linkConnected) connectCarabiner() }
  else { if (linkSocket) { try { linkSocket.destroy() } catch (e) {} } linkSocket = null; linkConnected = false; if (carabinerProc) { try { carabinerProc.kill() } catch (e) {} carabinerProc = null } }
  updateLinkStatus()
}
window.addEventListener('beforeunload', () => { if (carabinerProc) { try { carabinerProc.kill() } catch (e) {} } })
function alignClockToLink(phase) {                    // nudge the next tick onto the Link grid, gently (10% per poll)
  if (!playing) return
  const secPerBeat = 60 / bpm, sec16 = secPerBeat / 4
  const toNext = sec16 - ((phase * secPerBeat) % sec16)
  const drift = (nowSec() + toNext) - nextTickTime
  if (Math.abs(drift) < sec16) nextTickTime += drift * 0.1
}
function updateLinkStatus() {
  const b = $('btn-link'); b.classList.toggle('on', linkConnected)
  b.textContent = linkConnected ? `Link ${linkPeers}` : (linkWanted ? 'Link…' : 'Link')
  b.title = linkConnected ? `Link on: ${linkPeers} peer(s). Click to turn off` : linkWanted ? 'Waiting for Carabiner (started for you). Click to cancel' : 'Click to turn Ableton Link on'
}
setInterval(() => { if (linkConnected && linkSocket) try { linkSocket.write('status\n') } catch (e) {} }, 100)

// ═══ clock / transport ═══════════════════════════════════════════════════
let nextTickTime = 0, clockTimer = null, runEpoch = 0
const SCHEDULE_AHEAD = 0.1
const flashes = new Map()                   // cell key -> time, for the active tab
let tickMsMax = 0, lastBar = -1
function setBpm(v, fromLink = false) {
  bpm = Math.max(20, Math.min(300, parseInt(v) || 70))
  $('bpm-input').value = bpm
  wb.forEachEngine(e => { e.bpm = bpm })
  if (!fromLink) { lastLocalBpm = performance.now(); if (linkConnected && linkSocket) try { linkSocket.write(`bpm ${bpm}\n`) } catch (e) {} }
}

// ═══ MIDI take recorder ═════════════════════════════════════════════════
// Arm it, press Play: every note is written down by TICK number (not by the clock), so the file is exact: the first tick is bar 1, a note on tick 5 sits at exactly 5 sixteenths.
// It applies the same note rules as sendNote (a repeated note lets go first, the polyphony cap releases the oldest) in ticks, then writes one .mid per channel plus one combined file.
const Rec = {
  armed: false, on: false, tick: 0, events: [], active: new Map(), tempo: [], lastBpm: 0, full: false, lastDir: null,
  begin() { this.on = true; this.tick = 0; this.events = []; this.active = new Map(); this.tempo = [[0, bpm]]; this.lastBpm = bpm; this.full = false; this.startedAt = Date.now() },
  noteOff(key, t) { const a = this.active.get(key); if (!a) return; this.active.delete(key); this.events.push({ frame: t, ch: a.ch, note: a.note, vel: 64, on: false }) },
  step(ev, n) {                                                   // called once per tick, after wb.step()
    const t = this.tick
    if (bpm !== this.lastBpm) { this.lastBpm = bpm; this.tempo.push([t, bpm]) }
    for (const [k, a] of [...this.active]) if (a.off <= t) this.noteOff(k, a.off)          // notes whose length ended (before the new notes, as on the wire)
    for (let i = 0; i < n; i++) {
      const e = ev[i], ch = e.channel & 15, note = Math.max(0, Math.min(127, e.note)), key = ch * 128 + note
      if (this.active.has(key)) this.noteOff(key, t)                                       // the same key again: let go first
      if (e.ratchet > 1) {                                                                  // a ratchet: n short hits at fractions of the step, written exactly
        const nr = Math.min(16, e.ratchet), vel = Math.max(1, Math.min(127, e.vel)), ts = ratchetTimes(nr, e.shape || 0)
        for (let k = 0; k < nr; k++) { const g = (k < nr - 1 ? ts[k + 1] - ts[k] : ts[k] - ts[k - 1]) * 0.8; this.events.push({ frame: t + ts[k], ch, note, vel, on: true }); this.events.push({ frame: t + ts[k] + g, ch, note, vel: 64, on: false }) }
        continue
      }
      if (e.cap > 0) { for (;;) { let c = 0, oldest = null; for (const [k, a] of this.active) if (a.ch === ch) { c++; if (!oldest || a.on < oldest[1].on) oldest = [k, a] } if (c < e.cap || !oldest) break; this.noteOff(oldest[0], t) } }
      this.events.push({ frame: t, ch, note, vel: Math.max(1, Math.min(127, e.vel)), on: true })
      this.active.set(key, { ch, note, on: t, off: t + Math.max(1, Math.round(e.durSteps)) })
    }
    this.tick++
    if (this.events.length > 3000000 && !this.full) { this.full = true; toast('Recording is very long: stopping the take here'); setTimeout(() => stop(), 0) }
  },
  finish() {                                                      // Stop pressed: close the held notes at the end of the take and write the files
    if (!this.on) return null
    this.on = false
    const end = this.tick
    for (const [k, a] of [...this.active]) this.noteOff(k, Math.min(a.off, end))
    if (!this.events.some(e => e.on)) { toast('Nothing was played, so no files were written'); return null }
    const title = (wbFile ? path.basename(wbFile).replace(/\.[^.]+$/, '') : 'CELLSEQ').replace(/[^A-Za-z0-9_ -]/g, '')
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15)
    const dir = path.join(AUTO_DIR, 'Recordings', `${title}_${stamp}`)
    fs.mkdirSync(dir, { recursive: true })
    const r = MidiFile.build(this.events, [[0, 4]], this.tempo, end, title)
    const files = []
    for (const c of r.channels) { const f = path.join(dir, `${title}_ch${String(c.ch + 1).padStart(2, '0')}.mid`); fs.writeFileSync(f, c.data); files.push(f) }
    const all = path.join(dir, `${title}_all.mid`); fs.writeFileSync(all, r.all); files.push(all)
    this.lastDir = dir
    toast(`Saved ${r.channels.length} channel file${r.channels.length === 1 ? '' : 's'} + 1 combined file (${Math.floor(end / 16)} bars). Showing them in Finder.`, 7000)
    try { if (!process.env.CELLSEQ_APPTEST) shell.showItemInFolder(all) } catch (e) {}          // (a test run never opens Finder windows)
    return { dir, files, events: this.events.length, ticks: end }
  },
}
// Every bang log tab keeps the WHOLE play in memory (the tab shows only the last 64 rows). On Stop it is written as a CSV, next to the MIDI files if there are any.
function saveFullLogs(dirHint) {
  const logs = wb.sheets.filter(s => s.logFor && s.logAll.length >= 8); if (!logs.length) return
  const title = (wbFile ? path.basename(wbFile).replace(/\.[^.]+$/, '') : 'CELLSEQ').replace(/[^A-Za-z0-9_ -]/g, '')
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15)
  const dir = dirHint || path.join(AUTO_DIR, 'Recordings', `${title}_${stamp}`); fs.mkdirSync(dir, { recursive: true })
  let last = null, n = 0
  for (const L of logs) { last = path.join(dir, `${title}_${L.name}.csv`); fs.writeFileSync(last, wb.logCSV(L)); n += L.logAll.length / 8 }
  toast(`Saved the whole bang log (${n.toLocaleString()} rows${logs.some(l => l.logCut) ? ', cut at the 400,000-row limit' : ''}).` + (dirHint ? '' : ' Showing it in Finder.'), 7000)
  if (!dirHint && !process.env.CELLSEQ_APPTEST) try { shell.showItemInFolder(last) } catch (e) {}
  return dir
}
function play() {
  if (playing) return
  wb.forEachEngine(e => { e.bpm = bpm })
  wb.startPlaying(); playing = true; runEpoch++; flashes.clear()
  if (Rec.armed) Rec.begin()
  nextTickTime = nowSec(); clockTimer = setInterval(scheduleAhead, 25)
  $('status-dot').classList.add('playing'); $('btn-play').classList.add('on')
  mixDirty = true; refreshTabs()
}
// the speed fields take fractions (3/4, 2/3 ...), so the arrows step through the usual ladder from wherever the value is
function stepSpeedText(text, dir) {
  const ladder = ZONE_SPEEDS.map(s => [s, parseRatio(s)]).sort((a, b) => a[1] - b[1]), cur = parseRatio(text)
  if (dir > 0) { const n = ladder.find(x => x[1] > cur + 1e-9); return n ? n[0] : ladder[ladder.length - 1][0] }
  const p = ladder.slice().reverse().find(x => x[1] < cur - 1e-9); return p ? p[0] : ladder[0][0]
}
function speedSpinner(input) {
  const box = document.createElement('span'); box.className = 'spin'
  const go = dir => { input.value = stepSpeedText(input.value, dir); input.dispatchEvent(new Event('change', { bubbles: true })) }
  const up = document.createElement('button'), dn = document.createElement('button'); up.textContent = '▲'; dn.textContent = '▼'; up.title = 'Faster'; dn.title = 'Slower'; up.tabIndex = dn.tabIndex = -1
  up.addEventListener('click', () => go(1)); dn.addEventListener('click', () => go(-1))
  input.addEventListener('keydown', ev => { if (ev.key === 'ArrowUp') { ev.preventDefault(); go(1) } else if (ev.key === 'ArrowDown') { ev.preventDefault(); go(-1) } })
  box.append(up, dn); return box
}
function stop() {
  if (process.env.CELLSEQ_TRACESTOP) fs.appendFileSync(process.env.CELLSEQ_TRACESTOP, new Error('stop').stack + '\n')
  if (!playing && !clockTimer) return
  playing = false; runEpoch++
  if (clockTimer) { clearInterval(clockTimer); clockTimer = null }
  wb.stop(); for (const sh of wb.tabs) sh.pending = null
  allNotesOff()
  { const took = Rec.on ? Rec.finish() : null; if (Rec.on) updateRecButton(); saveFullLogs(took ? took.dir : null) }
  $('status-dot').classList.remove('playing'); $('btn-play').classList.remove('on')
  mixDirty = true; refreshTabs(); dirty()
}
function restart() { stop(); play() }
function updateRecButton() { const b = $('btn-rec'); b.classList.toggle('on', Rec.armed); b.textContent = Rec.on ? '● REC' : (Rec.armed ? '● Armed' : '● Rec'); b.style.color = Rec.armed ? '#fff' : '#c0392b'; b.style.background = Rec.armed ? '#c0392b' : '' }
function scheduleAhead() {
  const tickDur = (60 / bpm) / 4, epoch = runEpoch
  while (nextTickTime < nowSec() + SCHEDULE_AHEAD) {
    const delay = Math.max(0, (nextTickTime - nowSec()) * 1000)
    setTimeout(() => { if (playing && epoch === runEpoch) globalTick() }, delay)
    nextTickTime += tickDur
  }
}
function globalTick() {
  const t0 = performance.now(), slotMs = (60000 / bpm) / 4
  const ev = wb.step()
  const n = Math.min(ev.length, 96)                                        // hard ceiling per tick: a runaway grid cannot flood the MIDI port
  for (const m of wb.rawOut) rawSend(m)                                    // pan / CC first, so a note's own pan is in place when it sounds
  for (let i = 0; i < n; i++) sendNote(ev[i], slotMs)
  if (Rec.on) Rec.step(ev, n)
  if (active && !active.isMixer) { const t = performance.now(); for (const k of active.hitLog) flashes.set(k, t) }
  const d = performance.now() - t0
  if (d > tickMsMax) tickMsMax = d
  regulate(d, slotMs)
  if ((wb.gtick - 1) % 16 === 0) { mixDirty = true; tabsDirty = true }
}
// keeps each tick inside its time slot: if a tick took a big share of it, halve the bangs (newest first); if ticks are cheap let the ceiling grow back
function regulate(ms, slotMs) {
  for (const sh of wb.tabs) {
    const e = sh.engine
    if (ms > slotMs * 0.85) { e.maxBangs = Math.max(24, Math.floor(e.bangs.length * 0.5)); if (e.bangs.length > e.maxBangs) e.bangs.length = e.maxBangs }
    else if (ms > slotMs * 0.55) { e.maxBangs = Math.max(48, Math.floor(e.bangs.length * 0.9)); if (e.bangs.length > e.maxBangs) e.bangs.length = Math.max(e.maxBangs, Math.floor(e.bangs.length * 0.9)) }
    else if (ms < slotMs * 0.25 && e.maxBangs < 512) e.maxBangs = Math.min(512, Math.ceil(e.maxBangs * 1.03) + 1)
  }
}

// ═══ editing ═════════════════════════════════════════════════════════════
// every change goes through editCells so it can be undone: changes = [[r, c, newText], ...]
function editCells(sh, changes, record = true) {
  copyMark = null
  const e = sh.engine, rec = []
  for (const [r, c, t] of changes) { if (r < 0 || r >= e.rows || c < 0 || c >= e.cols) continue; const old = e.displayText(r, c); if (old === t) continue; rec.push([r, c, old, t]); e.setCell(r, c, t) }
  if (record && rec.length) { const u = ui(sh); u.undo.push(rec); if (u.undo.length > 200) u.undo.shift(); u.redo = [] }
  dirty()
}
function withUndo(sh, r1, c1, r2, c2, fn) {                 // run an engine edit and record what changed so Cmd+Z can undo it
  const e = sh.engine, before = []
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r >= 0 && c >= 0 && r < e.rows && c < e.cols) before.push([r, c, e.displayText(r, c)])
  fn()
  const rec = []
  for (const [r, c, old] of before) { const n = e.displayText(r, c); if (n !== old) rec.push([r, c, old, n]) }
  if (rec.length) { const u = ui(sh); u.undo.push(rec); if (u.undo.length > 200) u.undo.shift(); u.redo = [] }
  dirty()
}
function undo(redo = false) {
  if (!active || active.isMixer) return
  const u = ui(active), from = redo ? u.redo : u.undo, to = redo ? u.undo : u.redo
  const rec = from.pop(); if (!rec) return
  to.push(rec)
  for (const [r, c, o, n] of rec) active.engine.setCell(r, c, redo ? n : o)
  dirty(); selectInfo()
}
const sel = () => ui(active).sel
function selNorm() { const s = sel(); return { r1: Math.min(s.r1, s.r2), r2: Math.max(s.r1, s.r2), c1: Math.min(s.c1, s.c2), c2: Math.max(s.c1, s.c2) } }
let internalClip = null, copyMark = null                          // copyMark: the dashed outline around what was copied / cut (until you paste a cut, edit, or press Esc)
function flashBtn(id, label) {                                      // a quick colour change so you can see the button was pressed
  const b = $(id); if (!b) return
  b.classList.add('flash'); const old = b.textContent; if (label) b.textContent = label
  setTimeout(() => { b.classList.remove('flash'); if (label) b.textContent = old }, 650)
}
function doCopy(cut) {
  if (!active || active.isMixer) return
  const s = selNorm(), data = active.engine.block(s.r1, s.c1, s.r2, s.c2)
  const tsv = data.map(r => r.join('\t')).join('\n')
  clipboard.writeText(tsv)
  internalClip = { tsv, r0: s.r1, c0: s.c1, shift: !cut }
  copyMark = { sh: active, r1: s.r1, c1: s.c1, r2: s.r2, c2: s.c2, cut: !!cut }; overDirty = true
  flashBtn(cut ? 'btn-cut' : 'btn-copy', cut ? '✓ Cut' : '✓ Copied')                 // copy: relative references move with the paste (Excel); cut: they stay
  if (cut) clearSelection()
  toast((cut ? 'Cut ' : 'Copied ') + data.length + '×' + data[0].length + ' cells', 1200)
}
function doPaste() {
  if (!active || active.isMixer) return
  const text = clipboard.readText(); if (!text) return
  let rows
  if (text.includes('\t') || !text.includes(',') || !text.includes('\n')) rows = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(l => l.split('\t'))
  else rows = parseCSV(text)
  const s = selNorm(), ch = []
  const multi = s.r1 !== s.r2 || s.c1 !== s.c2
  if (multi && rows.length === 1 && rows[0].length === 1) { for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) ch.push([r, c, rows[0][0]]) }        // one value pasted over a selection fills it
  else {
    const sh = internalClip && internalClip.shift && internalClip.tsv === text.replace(/\n$/, '') ? internalClip : null
    rows.forEach((row, i) => row.forEach((t, j) => { t = t.trim(); if (sh && t.startsWith('=')) t = shiftFormula(t, (s.r1 + i) - (sh.r0 + i), (s.c1 + j) - (sh.c0 + j)); ch.push([s.r1 + i, s.c1 + j, t]) }))
  }
  const keep = copyMark
  editCells(active, ch); selectInfo(); flashBtn('btn-paste', '✓ Pasted')
  if (keep && !keep.cut) { copyMark = keep; overDirty = true } else copyMark = null
}
function clearSelection() { const s = selNorm(), ch = []; for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) ch.push([r, c, '']); editCells(active, ch); selectInfo(); flashBtn('btn-clear', '✓ Cleared') }
function selectAll() { const e = active.engine, u = ui(active); u.sel = { r1: 0, c1: 0, r2: e.rows - 1, c2: e.cols - 1 }; dirty() }

// ═══ the grid (two canvases: the cells, and the live layer on top) ════════
const wrap = $('gridwrap'), cvs = $('grid'), ovl = document.createElement('canvas')
ovl.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none'
wrap.insertBefore(ovl, $('cell-edit'))
const g = cvs.getContext('2d'), o = ovl.getContext('2d')
let CW = 0, CH = 0, DPR = 1, staticDirty = true, overDirty = true, drawnVersion = -1, lastStatic = 0
function dirty() { staticDirty = true; overDirty = true }
function resizeCanvas() {
  DPR = window.devicePixelRatio || 1
  CW = wrap.clientWidth; CH = wrap.clientHeight
  for (const c of [cvs, ovl]) { c.width = Math.max(1, Math.floor(CW * DPR)); c.height = Math.max(1, Math.floor(CH * DPR)) }
  g.setTransform(DPR, 0, 0, DPR, 0, 0); o.setTransform(DPR, 0, 0, DPR, 0, 0); dirty()
}
new ResizeObserver(resizeCanvas).observe(wrap)

function geom(sh) {
  const e = sh.engine, u = ui(sh), zl = ZOOMS[u.z]
  const availW = Math.max(40, CW - RNW), availH = Math.max(40, CH - HDR)
  let cw = availW / e.cols * zl, ch = availH / e.rows * zl
  if (sh.pictureColors) { const s = Math.min(cw, ch); cw = s; ch = s }        // PICTURE MODE: square cells so the photo's own aspect ratio isn't stretched to fill the pane
  const maxX = Math.max(0, cw * e.cols - availW), maxY = Math.max(0, ch * e.rows - availH)
  u.sx = Math.max(0, Math.min(maxX, u.sx)); u.sy = Math.max(0, Math.min(maxY, u.sy))
  return { e, u, cw, ch, availW, availH, maxX, maxY }
}
function cellAt(sh, x, y) {                       // -> {r, c} (or r/c = -1 over a header)
  const G = geom(sh)
  const c = x < RNW ? -1 : Math.floor((x - RNW + G.u.sx) / G.cw), r = y < HDR ? -1 : Math.floor((y - HDR + G.u.sy) / G.ch)
  return { r: Math.min(r, G.e.rows - 1), c: Math.min(c, G.e.cols - 1), hdrX: x < RNW, hdrY: y < HDR }
}
const GROUP_G = 'CDHP', GROUP_B = 'ASMLERZQ', GROUP_P = 'NWJKVTUFOIXYB'
function styleOf(x) {
  switch (x.t) {
    case 'n': return { fg: '#333', bg: null, bold: false, mini: '#cfd8dc' }
    case 'f': return { fg: '#7e22ce', bg: '#faf5ff', bold: true, mini: '#d8b4fe' }
    case 'm': case 'c': return { fg: '#b45309', bg: '#fffbeb', bold: true, mini: '#fcd34d' }
    case 'o': {
      const op = x.op
      if (op === '>') return { fg: '#087f5b', bg: '#e6fcf5', bold: true, mini: '#7be0bc' }
      if (op === '}') return { fg: '#c2410c', bg: '#fff4ed', bold: true, mini: '#fdba74' }
      if (op === '$') return { fg: '#b5179e', bg: '#fdf2fb', bold: true, mini: '#f0abfc' }
      if (op === '~') return { fg: '#0b7a75', bg: '#effdfc', bold: true, mini: '#5eead4' }
      if (op === '&') return { fg: '#15803d', bg: '#dcfce7', bold: true, mini: '#4ade80' }
      if (op === '%') return { fg: '#0f766e', bg: '#ccfbf1', bold: true, mini: '#5eead4' }
      if (op === '#' || op === '_') return { fg: '#b0b0b0', bg: null, bold: false, mini: '#eeeeee' }
      const fg = GROUP_G.includes(op) ? '#1e7145' : GROUP_B.includes(op) ? '#0055cc' : GROUP_P.includes(op) ? '#7700cc' : '#cc6600'
      return { fg, bg: null, bold: true, mini: fg + '55' }
    }
    default: return null
  }
}
function drawStatic() {
  staticDirty = false; lastStatic = performance.now()
  g.clearRect(0, 0, CW, CH); g.fillStyle = '#fff'; g.fillRect(0, 0, CW, CH)
  if (!active || active.isMixer) return
  const G = geom(active), e = G.e, u = G.u, cw = G.cw, ch = G.ch
  drawnVersion = e.gridVersion
  const c0 = Math.max(0, Math.floor(u.sx / cw)), c1 = Math.min(e.cols - 1, Math.ceil((u.sx + G.availW) / cw))
  const r0 = Math.max(0, Math.floor(u.sy / ch)), r1 = Math.min(e.rows - 1, Math.ceil((u.sy + G.availH) / ch))
  const fs = Math.max(8, Math.min(13, ch * 0.55, cw * 0.42)), showText = cw >= 12 && ch >= 10
  g.save(); g.beginPath(); g.rect(RNW, HDR, CW - RNW, CH - HDR); g.clip()
  g.font = `${fs}px 'SF Mono', Menlo, monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'
  for (let r = r0; r <= r1; r++) {
    const y = HDR + r * ch - u.sy, rowOff = e.rowMask && !e.rowMask.has(r)
    for (let c = c0; c <= c1; c++) {
      const x = RNW + c * cw - u.sx, off = rowOff || (e.colMask && !e.colMask.has(c)), cell = e.grid[r][c], st = styleOf(cell)
      const pic = active.pictureColors && active.pictureColors[r] && active.pictureColors[r][c]        // PICTURE MODE (V2 experiment): paint the photo itself behind the grid
      if (off) { g.fillStyle = '#d9d9d9'; g.fillRect(x, y, cw, ch); if (cw >= 8 && ch >= 8) { g.save(); g.beginPath(); g.rect(x, y, cw, ch); g.clip(); g.strokeStyle = '#c4c4c4'; g.lineWidth = 1; g.beginPath(); for (let k = -ch; k < cw; k += 7) { g.moveTo(x + k, y + ch); g.lineTo(x + k + ch, y) } g.stroke(); g.restore() } }
      else if (pic) { g.fillStyle = `rgb(${pic[0]},${pic[1]},${pic[2]})`; g.fillRect(x, y, cw, ch) }
      else if (st && !showText) { g.fillStyle = st.mini; g.fillRect(x, y, cw, ch) }
      else if (st && st.bg) { g.fillStyle = st.bg; g.fillRect(x, y, cw, ch) }
      if (cell.t === 'o' && cell.op === '.' && cw >= 6 && ch >= 6) { g.fillStyle = off ? '#b5b5b5' : '#1e7145'; g.beginPath(); g.arc(x + cw / 2, y + ch / 2, Math.max(2.5, Math.min(cw, ch) * 0.2), 0, Math.PI * 2); g.fill() }      // a dot is a hit: draw it as a dot
      else if (st && showText) {
        g.fillStyle = off ? '#c4c4c4' : (pic ? (pic[0] + pic[1] + pic[2] < 384 ? '#f5f5f5' : '#111') : st.fg); g.font = `${st.bold ? 'bold ' : ''}${fs}px 'SF Mono', Menlo, monospace`
        const t = cell.t === 'f' ? e.displayValue(r, c) : e.displayText(r, c), avail = cw - 6
        if (cell.t === 'f' && t.startsWith('#') && !off) g.fillStyle = '#dc2626'
        if (t.length <= 2 || t.length * fs * 0.6 <= avail) g.fillText(t, x + cw / 2, y + ch / 2 + 1)
        else {                                                  // too wide: shrink to fit, then wrap onto two lines, and only then cut
          const wFull = g.measureText(t).width, f1 = Math.floor(fs * avail / wFull)
          if (f1 >= Math.max(8, fs * 0.62)) { g.font = `${st.bold ? 'bold ' : ''}${f1}px 'SF Mono', Menlo, monospace`; g.fillText(t, x + cw / 2, y + ch / 2 + 1); g.font = `${st.bold ? 'bold ' : ''}${fs}px 'SF Mono', Menlo, monospace` }
          else if (ch >= fs * 2.3) {
            const f2 = Math.max(7, Math.min(fs * 0.85, fs * avail / (g.measureText(t).width / 2 + 1))), per = Math.max(1, Math.floor(avail / (f2 * 0.6)))
            g.font = `${st.bold ? 'bold ' : ''}${f2}px 'SF Mono', Menlo, monospace`
            const lines = [t.slice(0, per), t.slice(per, per * 2) + (t.length > per * 2 ? '…' : '')]
            g.fillText(lines[0], x + cw / 2, y + ch / 2 - f2 * 0.55); g.fillText(lines[1], x + cw / 2, y + ch / 2 + f2 * 0.65)
            g.font = `${st.bold ? 'bold ' : ''}${fs}px 'SF Mono', Menlo, monospace`
          } else { const maxc = Math.max(1, Math.floor(avail / (fs * 0.6))); g.fillText(t.slice(0, maxc - 1) + (t.length > maxc ? '…' : ''), x + cw / 2, y + ch / 2 + 1) }
        }
      }
    }
  }
  g.strokeStyle = '#e3e3e3'; g.lineWidth = 1; g.beginPath()
  if (cw >= 5) for (let c = c0; c <= c1 + 1; c++) { const x = Math.round(RNW + c * cw - u.sx) + .5; g.moveTo(x, HDR); g.lineTo(x, CH) }
  if (ch >= 5) for (let r = r0; r <= r1 + 1; r++) { const y = Math.round(HDR + r * ch - u.sy) + .5; g.moveTo(RNW, y); g.lineTo(CW, y) }
  g.stroke(); g.restore()
  // column headers
  g.save(); g.beginPath(); g.rect(RNW, 0, CW - RNW, HDR); g.clip()
  g.fillStyle = '#f3f3f3'; g.fillRect(RNW, 0, CW - RNW, HDR)
  g.textAlign = 'center'; g.textBaseline = 'middle'
  const lfs = Math.max(8, Math.min(12, cw * 0.5))
  for (let c = c0; c <= c1; c++) {
    const x = RNW + c * cw - u.sx, off = e.colMask && !e.colMask.has(c)
    const chn = e.colChannel[c]
    g.fillStyle = off ? '#d6d6d6' : '#e9eeea'; if (cw >= 6) g.fillRect(x + 1, 1, cw - 2, HDR - 3)
    g.fillStyle = off ? '#aaa' : '#1e5c3a'; g.font = `bold ${lfs}px -apple-system, sans-serif`; if (cw >= 8) g.fillText(colLetter(c), x + cw / 2, 11)
    if (cw >= 22) { const hn = (e.headers[c] || '').slice(0, Math.max(1, Math.floor(cw / 6))); g.fillStyle = '#888'; g.font = `9px -apple-system, sans-serif`; g.fillText(hn, x + cw / 2, 24) }
    if (chn !== null && chn !== undefined && cw >= 10) { g.fillStyle = '#1e7145'; g.font = 'bold 9px -apple-system, sans-serif'; g.textAlign = 'right'; g.fillText('ch' + (chn + 1), x + cw - 3, 33); g.textAlign = 'center' }
    else if (cw >= 22) { g.fillStyle = '#b5bdb8'; g.font = '9px -apple-system, sans-serif'; g.textAlign = 'right'; g.fillText('ch' + (e.midiChannel + 1), x + cw - 3, 33); g.textAlign = 'center' }
  }
  g.restore()
  // row numbers
  g.save(); g.beginPath(); g.rect(0, HDR, RNW, CH - HDR); g.clip()
  g.fillStyle = '#f3f3f3'; g.fillRect(0, HDR, RNW, CH - HDR)
  g.textAlign = 'center'; g.textBaseline = 'middle'
  for (let r = r0; r <= r1; r++) {
    const y = HDR + r * ch - u.sy, off = e.rowMask && !e.rowMask.has(r)
    g.fillStyle = off ? '#d6d6d6' : '#e9eeea'; if (ch >= 6) g.fillRect(1, y + 1, RNW - 2, ch - 2)
    if (ch >= 9) { g.fillStyle = off ? '#aaa' : '#1e5c3a'; g.font = `bold ${Math.max(8, Math.min(11, ch * 0.6))}px -apple-system, sans-serif`; g.fillText(String(r + 1), RNW / 2, y + ch / 2) }
  }
  g.restore()
  g.fillStyle = '#e3e3e3'; g.fillRect(0, 0, RNW, HDR)
  g.strokeStyle = '#bbb'; g.beginPath(); g.moveTo(RNW + .5, 0); g.lineTo(RNW + .5, CH); g.moveTo(0, HDR + .5); g.lineTo(CW, HDR + .5); g.stroke()
}

// ── GLOOP: the green blob.  drawGloop draws the icon (body, a chomping mouth facing where it is heading, one eye); used on the grid, the tab bar and in Help ──
function drawGloop(ctx, x, y, rad, ang, phase, alpha = 1) {
  // a germ-style blob (think 🦠): a wobbly round body, little cilia around the edge, a few spots inside. No face; it wobbles as it goes.
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y)
  const N = 14, pts = []
  for (let k = 0; k < N; k++) { const a = k / N * Math.PI * 2, rr = rad * (0.84 + 0.09 * Math.sin(k * 2.3 + phase * 6.28) + 0.04 * Math.sin(k * 5 - phase * 12.5)); pts.push([Math.cos(a) * rr, Math.sin(a) * rr]) }
  // cilia (drawn first, behind the body)
  ctx.strokeStyle = '#15803d'; ctx.fillStyle = '#16a34a'; ctx.lineWidth = Math.max(1, rad * .1); ctx.lineCap = 'round'
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * Math.PI * 2 + 0.15, w = 0.06 * Math.sin(phase * 6.28 + k * 1.7), r0 = rad * .86, r1 = rad * (1.22 + w * 2)
    ctx.beginPath(); ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ctx.lineTo(Math.cos(a + w) * r1, Math.sin(a + w) * r1); ctx.stroke()
    ctx.beginPath(); ctx.arc(Math.cos(a + w) * r1, Math.sin(a + w) * r1, rad * .09, 0, Math.PI * 2); ctx.fill()
  }
  // body: smooth closed curve through the wobbly points
  const grad = ctx.createRadialGradient(-rad * .3, -rad * .35, rad * .1, 0, 0, rad * 1.1)
  grad.addColorStop(0, '#bbf7d0'); grad.addColorStop(.5, '#4ade80'); grad.addColorStop(1, '#16a34a')
  ctx.fillStyle = grad; ctx.strokeStyle = '#0f5c2c'; ctx.lineWidth = Math.max(1, rad * .1)
  ctx.beginPath()
  for (let k = 0; k < N; k++) { const p0 = pts[k], p1 = pts[(k + 1) % N], mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2; if (k === 0) ctx.moveTo(mx, my); const p2 = pts[(k + 1) % N], p3 = pts[(k + 2) % N]; ctx.quadraticCurveTo(p2[0], p2[1], (p2[0] + p3[0]) / 2, (p2[1] + p3[1]) / 2) }
  ctx.closePath(); ctx.fill(); ctx.stroke()
  // spots (nucleus + two small ones)
  ctx.fillStyle = 'rgba(21,128,61,.75)'; ctx.beginPath(); ctx.arc(rad * .08, rad * .05, rad * .27, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = 'rgba(240,253,244,.85)'; ctx.beginPath(); ctx.arc(-rad * .42, -rad * .32, rad * .12, 0, Math.PI * 2); ctx.arc(rad * .38, -rad * .38, rad * .08, 0, Math.PI * 2); ctx.arc(rad * .3, rad * .42, rad * .1, 0, Math.PI * 2); ctx.fill()
  // slime hanging off it: stretchy drips that grow and let go, and the odd bubble
  ctx.strokeStyle = 'rgba(34,197,94,.9)'; ctx.fillStyle = 'rgba(34,197,94,.95)'; ctx.lineCap = 'round'
  for (let k = 0; k < 4; k++) {
    const ph = (phase * 2 + k * 0.27) % 1, dx = (-0.55 + k * 0.37) * rad, len = rad * (0.25 + 0.9 * ph), w = rad * (0.16 - 0.08 * ph)
    ctx.lineWidth = Math.max(1, w * 1.6); ctx.beginPath(); ctx.moveTo(dx, rad * 0.7); ctx.lineTo(dx, rad * 0.7 + len); ctx.stroke()
    ctx.beginPath(); ctx.arc(dx, rad * 0.7 + len + w * 0.5, w * 1.2, 0, Math.PI * 2); ctx.fill()
  }
  ctx.fillStyle = 'rgba(220,252,231,.75)'; ctx.strokeStyle = 'rgba(21,128,61,.8)'; ctx.lineWidth = 1
  for (let k = 0; k < 2; k++) { const ph = (phase * 1.5 + k * 0.5) % 1; ctx.beginPath(); ctx.arc(rad * (0.5 + 0.35 * k), -rad * (0.7 + 0.8 * ph), rad * (0.1 + 0.05 * k) * (1 - ph * 0.4), 0, Math.PI * 2); ctx.fill(); ctx.stroke() }
  ctx.restore()
}
// a patch of slime left on a cell: an irregular puddle with a stretchy drip hanging off it; it dries (fades) as the Gloop moves on
function slimePuddle(o, [x, y], cw, ch, a, key, now) {
  const h = n => { const v = Math.sin(key * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v) }, u = Math.min(cw, ch), cx = x + cw / 2 + (h(1) - .5) * cw * .3, cy = y + ch / 2 + (h(2) - .5) * ch * .2
  o.save(); o.globalAlpha = 0.15 + a * 0.6
  o.fillStyle = 'rgba(34,197,94,.55)'; o.strokeStyle = 'rgba(21,128,61,.55)'; o.lineWidth = 1
  for (let k = 0; k < 3; k++) { o.beginPath(); o.ellipse(cx + (h(3 + k) - .5) * u * .5, cy + (h(6 + k) - .5) * u * .3, u * (0.16 + 0.22 * a) * (0.7 + h(9 + k) * .6), u * (0.1 + 0.16 * a) * (0.7 + h(12 + k) * .6), h(15 + k) * 3, 0, Math.PI * 2); o.fill(); o.stroke() }
  const dx = (h(4) - .5) * u * .5, len = u * (0.12 + 0.55 * h(5)) * (0.4 + a) * (0.8 + 0.2 * Math.sin(now / 400 + key)), w = Math.max(1.2, u * 0.05)
  o.strokeStyle = 'rgba(34,197,94,.7)'; o.lineWidth = w; o.lineCap = 'round'; o.beginPath(); o.moveTo(cx + dx, cy); o.lineTo(cx + dx, cy + len); o.stroke()
  o.fillStyle = 'rgba(34,197,94,.8)'; o.beginPath(); o.arc(cx + dx, cy + len + w * 0.4, w * 1.2, 0, Math.PI * 2); o.fill()
  o.fillStyle = 'rgba(240,253,244,.7)'; o.beginPath(); o.arc(cx - u * .1, cy - u * .05, Math.max(1, u * .04), 0, Math.PI * 2); o.fill()
  o.restore()
}
// ── the slime trail: a SPLAT on every cell the Gloop landed on, and the DRAG between them (a smeared ribbon, thin at the tail, fat near the head, with streaks and flung droplets) ──
function slimeH(key, k) { const v = Math.sin(key * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v) }
function splat(o, x, y, ang, r, alpha, key) {
  const N = 11, pts = []
  o.save(); o.translate(x, y); o.rotate(ang); o.scale(1.55, 0.9)                           // stretched along the way it was going
  for (let k = 0; k < N; k++) { const a = k / N * Math.PI * 2, spike = slimeH(key, 20 + k) > 0.74 ? 1.9 : 1, rr = r * (0.5 + 0.65 * slimeH(key, k)) * spike; pts.push([Math.cos(a) * rr, Math.sin(a) * rr]) }
  o.fillStyle = `rgba(34,197,94,${0.55 * alpha})`; o.strokeStyle = `rgba(21,128,61,${0.6 * alpha})`; o.lineWidth = 1 / 1.2
  o.beginPath()
  for (let k = 0; k < N; k++) { const p0 = pts[k], p1 = pts[(k + 1) % N], mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2; if (k === 0) o.moveTo(mx, my); const p2 = pts[(k + 1) % N], p3 = pts[(k + 2) % N]; o.quadraticCurveTo(p2[0], p2[1], (p2[0] + p3[0]) / 2, (p2[1] + p3[1]) / 2) }
  o.closePath(); o.fill(); o.stroke()
  o.restore()
  // droplets flung off behind it
  o.fillStyle = `rgba(34,197,94,${0.7 * alpha})`
  for (let j = 0; j < 4; j++) { const th = ang + Math.PI + (slimeH(key, 50 + j) - 0.5) * 1.8, d = r * (1.5 + 2 * slimeH(key, 40 + j)), rr = Math.max(0.8, r * (0.1 + 0.2 * slimeH(key, 60 + j))); o.beginPath(); o.arc(x + Math.cos(th) * d, y + Math.sin(th) * d, rr, 0, Math.PI * 2); o.fill() }
  // a drip hanging from it
  if (slimeH(key, 70) > 0.35) { const dx = (slimeH(key, 71) - 0.5) * r * 1.4, len = r * (0.8 + 2.2 * slimeH(key, 72)), w = Math.max(1, r * 0.2); o.strokeStyle = `rgba(34,197,94,${0.7 * alpha})`; o.lineWidth = w; o.lineCap = 'round'; o.beginPath(); o.moveTo(x + dx, y); o.lineTo(x + dx, y + len); o.stroke(); o.beginPath(); o.arc(x + dx, y + len + w * 0.5, w * 1.15, 0, Math.PI * 2); o.fill() }
  o.fillStyle = `rgba(240,253,244,${0.6 * alpha})`; o.beginPath(); o.arc(x - r * 0.2, y - r * 0.2, Math.max(0.8, r * 0.12), 0, Math.PI * 2); o.fill()
}
function slimeTrail(o, cells, u) {                              // cells: [[x, y, key]] oldest to newest (the last one is the head's gliding position)
  const n = cells.length; if (n < 2) return
  const L = [], R = [], ang = []
  for (let i = 0; i < n; i++) {
    const a = cells[Math.max(0, i - 1)], b = cells[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1, t = i / (n - 1)
    const w = u * 0.30 * (0.10 + 0.90 * Math.pow(t, 0.8)), key = cells[i][2], wl = w * (0.72 + 0.5 * slimeH(key, 1)), wr = w * (0.72 + 0.5 * slimeH(key, 2))
    L.push([cells[i][0] - dy / d * wl, cells[i][1] + dx / d * wl]); R.push([cells[i][0] + dy / d * wr, cells[i][1] - dx / d * wr]); ang.push(Math.atan2(dy, dx))
  }
  o.save()
  const g = o.createLinearGradient(cells[0][0], cells[0][1], cells[n - 1][0], cells[n - 1][1]); g.addColorStop(0, 'rgba(34,197,94,0.05)'); g.addColorStop(1, 'rgba(34,197,94,0.5)')
  const edge = pts => { for (let i = 1; i < pts.length - 1; i++) o.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2) }
  o.beginPath(); o.moveTo(L[0][0], L[0][1]); edge(L); o.lineTo(L[n - 1][0], L[n - 1][1]); o.lineTo(R[n - 1][0], R[n - 1][1]); edge(R.slice().reverse()); o.lineTo(R[0][0], R[0][1]); o.closePath()
  o.fillStyle = g; o.fill(); o.strokeStyle = 'rgba(21,128,61,.22)'; o.lineWidth = 1; o.stroke()
  o.lineCap = 'round'                                          // drag streaks inside the smear
  for (const f of [-0.45, 0.4]) { o.strokeStyle = 'rgba(220,252,231,.22)'; o.lineWidth = Math.max(1, u * 0.03); o.beginPath(); for (let i = 0; i < n; i++) { const x = cells[i][0] + (L[i][0] - cells[i][0]) * f, y = cells[i][1] + (L[i][1] - cells[i][1]) * f; if (i === 0) o.moveTo(x, y); else o.lineTo(x, y) } o.stroke() }
  for (let i = 0; i < n - 1; i++) { const t = (i + 1) / (n - 1); splat(o, cells[i][0], cells[i][1], ang[i], u * (0.13 + 0.16 * t), 0.15 + 0.7 * t, cells[i][2]) }
  o.restore()
}
const gloopIconURL = (() => { try { const c = document.createElement('canvas'); c.width = c.height = 40; drawGloop(c.getContext('2d'), 20, 20, 12, 0, 0.3); return c.toDataURL() } catch (e) { return '' } })()
const gl = new Map()                                // blob id -> smoothed drawn position, so Gloop glides between cells
const boomSeen = new Map(), booms = []             // engine -> last boom seq; live explosions {r, c, t0}
function drawOverlay() {
  overDirty = false
  o.clearRect(0, 0, CW, CH)
  if (!active || active.isMixer) return
  const G = geom(active), e = G.e, u = G.u, cw = G.cw, ch = G.ch, t = performance.now()
  const rect = (r, c) => [RNW + c * cw - u.sx, HDR + r * ch - u.sy, cw, ch]
  o.save(); o.beginPath(); o.rect(RNW, HDR, CW - RNW, CH - HDR); o.clip()
  // selection
  const s = selNorm()
  o.fillStyle = 'rgba(26,106,204,.14)'; { const [x, y] = rect(s.r1, s.c1); o.fillRect(x, y, (s.c2 - s.c1 + 1) * cw, (s.r2 - s.r1 + 1) * ch) }
  o.strokeStyle = '#1a6acc'; o.lineWidth = 2; { const [x, y] = rect(s.r1, s.c1); o.strokeRect(x + 1, y + 1, (s.c2 - s.c1 + 1) * cw - 2, (s.r2 - s.r1 + 1) * ch - 2) }
  { const ar = chordArrowRect(active); if (ar) { o.fillStyle = '#fff'; o.strokeStyle = '#1a6acc'; o.lineWidth = 1; o.fillRect(ar.x, ar.y, ar.w, ar.h); o.strokeRect(ar.x + .5, ar.y + .5, ar.w - 1, ar.h - 1); o.fillStyle = '#1a6acc'; o.beginPath(); o.moveTo(ar.x + ar.w * .28, ar.y + ar.h * .38); o.lineTo(ar.x + ar.w * .72, ar.y + ar.h * .38); o.lineTo(ar.x + ar.w * .5, ar.y + ar.h * .68); o.fill() } }
  // note flashes (cells that just sounded) fade out
  let live = false
  for (const [k, t0] of flashes) {
    const age = t - t0; if (age > 380) { flashes.delete(k); continue }
    live = true
    const r = Math.floor(k / 4096), c = k % 4096; const [x, y] = rect(r, c)
    o.fillStyle = `rgba(30,113,69,${(1 - age / 380) * 0.85})`; o.fillRect(x, y, cw, ch)
  }
  // ZONES: a dashed teal frame; what is inside is shut in, nothing else gets in
  for (const z of e.zones) {
    const [x, y] = rect(z[0], z[1]), w = (z[3] - z[1] + 1) * cw, h = (z[2] - z[0] + 1) * ch
    o.fillStyle = 'rgba(15,118,110,.07)'; o.fillRect(x, y, w, h)
    o.save(); o.strokeStyle = '#0f766e'; o.lineWidth = 2.5; o.setLineDash([8, 4]); o.strokeRect(x + 1.2, y + 1.2, w - 2.4, h - 2.4); o.restore()
    const zp = e.zoneProps[e.zones.indexOf(z)] || {}, lab = 'ZONE' + (zp.speed && zp.speed !== '1' ? ' ×' + (SPEED_T[zp.speed] || zp.speed) : '') + (zp.key && zp.key !== 'home' ? ' ' + ({ rel: 'REL', iv: 'IV', v: 'V', up5: '+5', dn5: '−5' }[zp.key] || '') : '') + (zp.ch !== null && zp.ch !== undefined ? ' ch' + (zp.ch + 1) : '')
    o.font = '600 9px -apple-system, sans-serif'; o.fillStyle = '#0f766e'; o.fillRect(x + 1, y + 1, o.measureText(lab).width + 9, 13); o.fillStyle = '#fff'; o.fillText(lab, x + 5, y + 11)
    for (const [kind, col] of [['gin', '#2563eb'], ['gout', '#ea580c']]) {                  // gates: a coloured strip on the border and an arrow (in = blue, out = orange)
      const g = zp[kind]; if (!g) continue
      const [gx, gy] = rect(g[0], g[1]), side = zoneBorderSide(z, g[0], g[1]), th = 7; o.fillStyle = col
      if (side === 'right') o.fillRect(gx + cw - th, gy, th, ch); else if (side === 'left') o.fillRect(gx, gy, th, ch); else if (side === 'top') o.fillRect(gx, gy, cw, th); else o.fillRect(gx, gy + ch - th, cw, th)
      const out = kind === 'gout', dir = { right: [1, 0], left: [-1, 0], top: [0, -1], bottom: [0, 1] }[side], sg = out ? 1 : -1, cx = gx + cw / 2, cy = gy + ch / 2, a = Math.min(cw, ch) * 0.22
      const ax = dir[0] * sg, ay = dir[1] * sg; o.beginPath(); o.moveTo(cx + ax * a * 1.4, cy + ay * a * 1.4); o.lineTo(cx - ax * a + ay * a, cy - ay * a - ax * a); o.lineTo(cx - ax * a - ay * a, cy - ay * a + ax * a); o.closePath(); o.fill()
    }
    if (z.length === 6) { const [sx, sy] = rect(z[4], z[5]); o.fillStyle = '#e6a817'; o.beginPath(); o.moveTo(sx, sy); o.lineTo(sx + Math.min(10, cw / 2), sy); o.lineTo(sx, sy + Math.min(10, ch / 2)); o.fill() }
  }
  // bangs (where the playheads are now, even in a tab that is OFF)
  if (playing) {
    o.strokeStyle = '#e8590c'; o.lineWidth = 2
    for (const b of e.allBangs) { const [x, y] = rect(b.r, b.c); o.fillStyle = 'rgba(77,204,102,.38)'; o.fillRect(x, y, cw, ch); o.lineWidth = 3; o.strokeRect(x + 1.5, y + 1.5, cw - 3, ch - 3) }          // the bang's cell is always lit, on top of whatever is in it
  }
  // GLOOP: trail (fading green dots) + the blob itself, gliding between cells; a collision wipes a row and column in a green flash
  {
    const infos = e.blobInfo, now = performance.now(), seen = new Set()
    for (const bo of e.booms) { if (!(boomSeen.get(e) >= bo.seq)) { booms.push({ r: bo.r, c: bo.c, t0: now }); boomSeen.set(e, bo.seq) } }
    for (const bi of infos) {
      const [x, y] = rect(bi.r, bi.c), tx = x + cw / 2, ty = y + ch / 2, id = bi.id; seen.add(id)
      let st = gl.get(id); if (!st) { st = { x: tx, y: ty }; gl.set(id, st) }
      st.x += (tx - st.x) * 0.38; st.y += (ty - st.y) * 0.38
      const cells = bi.trail.slice(0, -1).map(p => { const q = rect(p.r, p.c); return [q[0] + cw / 2, q[1] + ch / 2, p.r * 4096 + p.c] }); cells.push([st.x, st.y, bi.r * 4096 + bi.c])
      slimeTrail(o, cells, Math.min(cw, ch))
    }
    for (const bi of infos) {
      const st = gl.get(bi.id)
      const ang = Math.atan2(bi.dr, bi.dc), rad = Math.max(5, Math.min(cw, ch) * 0.42)
      drawGloop(o, st.x, st.y, rad * 0.95, ang, (now / 900) % 1)
    }
    for (const k of [...gl.keys()]) if (!seen.has(k)) gl.delete(k)
    for (let i = booms.length - 1; i >= 0; i--) {
      const b = booms[i], age = now - b.t0; if (age > 700) { booms.splice(i, 1); continue }
      const f = age / 700, [x, y] = rect(b.r, b.c)
      o.fillStyle = `rgba(34,197,94,${0.35 * (1 - f)})`; o.fillRect(RNW, y, CW - RNW, ch); o.fillRect(x, HDR, cw, CH - HDR)
      o.strokeStyle = `rgba(21,128,61,${1 - f})`; o.lineWidth = 3; o.beginPath(); o.arc(x + cw / 2, y + ch / 2, (0.5 + f * 3) * Math.max(cw, ch), 0, Math.PI * 2); o.stroke()
    }
    if (infos.length || booms.length) overLiveForce = true
  }
  // a step sequencer: the row that is playing now
  if (e.stepSeq && playing && e.seqRow >= 0) { const [x, y] = rect(e.seqRow, 0); o.fillStyle = 'rgba(30,113,69,.22)'; o.fillRect(RNW, y, CW - RNW, ch); o.strokeStyle = '#1e7145'; o.lineWidth = 2; o.strokeRect(RNW + 1, y + 1, CW - RNW - 2, ch - 2) }
  // the copied / cut block: a dashed outline that keeps marching until you paste, edit or press Esc
  if (copyMark && copyMark.sh === active) { const [cx, cy] = rect(copyMark.r1, copyMark.c1); o.save(); o.setLineDash([6, 4]); o.lineDashOffset = -(performance.now() / 60) % 10; o.strokeStyle = copyMark.cut ? '#c2410c' : '#1e7145'; o.lineWidth = 2.5; o.strokeRect(cx + 1, cy + 1, (copyMark.c2 - copyMark.c1 + 1) * cw - 2, (copyMark.r2 - copyMark.r1 + 1) * ch - 2); o.restore(); live = true }
  // fill handle (+ the dashed preview while dragging it)
  { const hr = handleRect(); o.fillStyle = '#1a6acc'; o.fillRect(hr.x - 4, hr.y - 4, 8, 8); o.strokeStyle = '#fff'; o.lineWidth = 1; o.strokeRect(hr.x - 4, hr.y - 4, 8, 8)
    if (fillDrag) { const f = fillDrag, sl = selNorm(); const r1 = Math.min(sl.r1, f.r), r2 = Math.max(sl.r2, f.r), c1 = Math.min(sl.c1, f.c), c2 = Math.max(sl.c2, f.c); const dv = Math.max(f.r - sl.r2, sl.r1 - f.r, 0), dh = Math.max(f.c - sl.c2, sl.c1 - f.c, 0); const [x0, y0] = rect(dv >= dh ? r1 : sl.r1, dv >= dh ? sl.c1 : c1); const rr1 = dv >= dh ? r1 : sl.r1, rr2 = dv >= dh ? r2 : sl.r2, cc1 = dv >= dh ? sl.c1 : c1, cc2 = dv >= dh ? sl.c2 : c2; const [px, py] = rect(rr1, cc1); o.setLineDash([5, 3]); o.strokeStyle = '#1a6acc'; o.lineWidth = 2; o.strokeRect(px, py, (cc2 - cc1 + 1) * cw, (rr2 - rr1 + 1) * ch); o.setLineDash([]) } }
  // start cell marker
  { const [x, y] = rect(e.startR, e.startC); o.fillStyle = '#e6a817'; o.beginPath(); o.moveTo(x, y); o.lineTo(x + Math.min(10, cw / 2), y); o.lineTo(x, y + Math.min(10, ch / 2)); o.fill() }
  o.restore()
  overLive = live || playing || overLiveForce; overLiveForce = false
}
let overLive = false, overLiveForce = false
function frame() {
  if (staticDirty || (active && !active.isMixer && active.engine.gridVersion !== drawnVersion && performance.now() - lastStatic > 60)) drawStatic()
  if (overDirty || overLive || flashes.size) drawOverlay()
  requestAnimationFrame(frame)
}

// fill handle: drag the little square at the corner of the selection (Ctrl+D fills down, Ctrl+R fills right)
function doFill(toR, toC) {
  const sh = active, e = sh.engine, s = selNorm()
  const tr = Math.max(0, Math.min(e.rows - 1, toR)), tc = Math.max(0, Math.min(e.cols - 1, toC))
  withUndo(sh, Math.min(s.r1, tr), Math.min(s.c1, tc), Math.max(s.r2, tr), Math.max(s.c2, tc), () => e.fill(s.r1, s.c1, s.r2, s.c2, tr, tc))
  const u = ui(sh); u.sel = { r1: Math.min(s.r1, tr), c1: Math.min(s.c1, tc), r2: Math.max(s.r2, tr), c2: Math.max(s.c2, tc) }
  selectInfo()
}
function fillDownRight(right) {
  const sh = active, e = sh.engine, s = selNorm(), u = ui(sh)
  if (right) { if (s.c1 === s.c2) return; withUndo(sh, s.r1, s.c1, s.r2, s.c2, () => e.fill(s.r1, s.c1, s.r2, s.c1, s.r2, s.c2)) }
  else { if (s.r1 === s.r2) return; withUndo(sh, s.r1, s.c1, s.r2, s.c2, () => e.fill(s.r1, s.c1, s.r1, s.c2, s.r2, s.c2)) }
  u.sel = { r1: s.r1, c1: s.c1, r2: s.r2, c2: s.c2 }; selectInfo()
}
function handleRect() {                                         // where the fill handle is drawn, in canvas pixels
  const G = geom(active), s = selNorm()
  return { x: RNW + (s.c2 + 1) * G.cw - G.u.sx, y: HDR + (s.r2 + 1) * G.ch - G.u.sy }
}


// ═══ ZONES ═══════════════════════════════════════════════════════════════
const SPEED_T = { '1/4': '¼', '1/3': '⅓', '1/2': '½', '2/3': '⅔', '3/4': '¾', '1': '1', '5/4': '5/4', '4/3': '4/3', '3/2': '3/2', '5/3': '5/3', '2': '2', '3': '3', '4': '4' }
function zoneBorderSide(z, r, c) { return c === z[3] ? 'right' : c === z[1] ? 'left' : r === z[0] ? 'top' : r === z[2] ? 'bottom' : null }
function zoneSetGate(zi, kind, r, c) { const e = active.engine; e.setZoneProp(zi, kind, r === null ? null : [r, c]); dirty(); toast(r === null ? `The ${kind === 'gin' ? 'entry' : 'exit'} is closed again` : kind === 'gin' ? `Entry open at ${colLetter(c)}${r + 1}: a bang from outside that lands on it goes in` : `Exit open at ${colLetter(c)}${r + 1}: a bang that reaches it leaves the zone`, 6000) }
function zoneMenuItems(r, c) {                    // right-click inside a zone: speed, key and channel are one click away
  const e = active.engine, zi = zoneAtCell(r, c); if (zi < 0) return []
  const z = e.zones[zi], p = e.zoneProps[zi], items = [{ head: `Zone ${colLetter(z[1])}${z[0] + 1}:${colLetter(z[3])}${z[2] + 1}` }]
  items.push({ label: 'Speed', chips: ZONE_SPEEDS.map(v => ({ t: SPEED_T[v] || v, v, on: p.speed === v })), onPick: v => { e.setZoneProp(zi, 'speed', v); dirty(); toast(`This zone runs at ${SPEED_T[v] || v} of the sheet's speed`) } })
  items.push({ label: 'Key', chips: zoneKeyChoices(e.scale, e.root).map(k => ({ t: k.label, v: k.key, on: p.key === k.key, hint: k.note })), onPick: v => { e.setZoneProp(zi, 'key', v); dirty(); const k = zoneKeyChoices(e.scale, e.root).find(x => x.key === v); toast(`This zone plays in ${k.note} (${k.label}: it fits the sheet's key)`) } })
  items.push({ head: 'Zone MIDI channel' }, { channels: { value: p.ch, onPick: v => { e.setZoneProp(zi, 'ch', v); dirty(); toast(v === null ? 'This zone uses the sheet / column channels' : `This zone plays on channel ${v + 1}`) } } })
  const side = zoneBorderSide(z, r, c)
  if (side) {
    const isIn = p.gin && p.gin[0] === r && p.gin[1] === c, isOut = p.gout && p.gout[0] === r && p.gout[1] === c
    items.push({ sep: true })
    items.push(isOut ? { label: 'Close the exit', action: () => zoneSetGate(zi, 'gout', null) } : { label: 'Open the exit here (one way out)', action: () => zoneSetGate(zi, 'gout', r, c) })
    items.push(isIn ? { label: 'Close the entry', action: () => zoneSetGate(zi, 'gin', null) } : { label: 'Open the entry here (one way in)', action: () => zoneSetGate(zi, 'gin', r, c) })
  }
  return items
}

// Select cells and press Zone: a bang inside stays inside it, the rest of the sheet carries on around it, and no bang or Gloop can get in or out.
function zoneAtCell(r, c) { return active.engine.zones.findIndex(z => r >= z[0] && r <= z[2] && c >= z[1] && c <= z[3]) }
function toggleZone() {
  if (!active || active.isMixer) return
  const e = active.engine, s = selNorm(), hit = e.zones.filter(z => !(z[2] < s.r1 || z[0] > s.r2 || z[3] < s.c1 || z[1] > s.c2))
  if (hit.length) { e.setZones(e.zoneList().filter((z, i) => !hit.includes(e.zones[i]))); toast(hit.length === 1 ? 'Zone removed: its bang is part of the sheet again' : hit.length + ' zones removed'); dirty(); return }
  if (s.r1 === s.r2 && s.c1 === s.c2) return toast('Select a block of cells first, then press Zone')
  const n0 = e.zones.length; e.setZones(e.zoneList().concat([{ r: [s.r1, s.c1, s.r2, s.c2] }]))
  if (e.zones.length === n0) return toast('That overlaps another zone: zones cannot overlap')
  const kid = e.zoneKids[e.zoneKids.length - 1], n = kid.bangs.length
  toast(`Zone ${colLetter(s.c1)}${s.r1 + 1}:${colLetter(s.c2)}${s.r2 + 1}: ` + (n ? `${n} bang${n === 1 ? '' : 's'} inside stay${n === 1 ? 's' : ''} in it.` : 'nothing can get in or out. No bang is inside: right-click a cell in it, "Zone: start a bang here".'), 7000)
  dirty()
}
function zoneStartHere(r, c) {
  const e = active.engine, zi = zoneAtCell(r, c); if (zi < 0) return
  e.setZones(e.zoneList().map((z, i) => i === zi ? { ...z, start: [r, c] } : z)); if (playing && e.zoneKids[zi]) e.zoneKids[zi].spawn(r, c, 0, 1)
  toast(`The zone starts a bang at ${colLetter(c)}${r + 1} every time you press Play`); dirty()
}
// ═══ chord dropdown ═══════════════════════════════════════════════════════
// Like an Excel list cell: mark cells (right-click > Chord list) and they get a little arrow when selected; or use Chords ▾ on the formula bar for any selection.
// The list is built from the key and scale you have chosen, so it only offers chords whose notes all fit (change the key and the list changes with it).
function isChordCell(sh, r, c) { return sh.chordLists.some(a => r >= a[0] && r <= a[2] && c >= a[1] && c <= a[3]) }
function currentChords() {
  const e = active.engine; let L = chordList(e.scale, e.root)
  if (L.length > 48) L = L.filter(x => ['maj', 'm', 'maj7', 'm7', 'dom7', 'sus4'].some(q => x.name === x.root + q))      // chromatic and other huge scales: the main chords only
  return L
}
// ═══ KEY JOURNEY: right-click, "Key journey…", pick a shape and how long each key lasts: it writes +key markers into the empty cells of the selection, spaced so each key lasts that many bars
const JOURNEYS = [['Lift and back', ['home', 'rel', 'home']], ['Up the circle', ['home', 'dom', 'reldom', 'rel']], ['Down the circle', ['home', 'sub', 'relsub', 'rel']], ['There and back', ['home', 'rel', 'dom', 'sub', 'home']], ['Wander', null]]
function journeyIds(pat, avail) {
  const has = id => avail.includes(id), swap = { dom: 'up5', sub: 'dn5' }
  if (!pat) { const pool = avail.filter(x => x !== 'home'); const out = ['home']; for (let i = 0; i < 5; i++) { let k; do { k = pool[Math.floor(Math.random() * pool.length)] } while (k === out[out.length - 1] && pool.length > 1); out.push(k) } out.push('home'); return out }
  return pat.map(id => has(id) ? id : swap[id]).filter(id => id && has(id))
}
function writeJourney(name, pat, bars) {
  const sh = active, e = sh.engine, u = ui(sh), r1 = Math.min(u.sel.r1, u.sel.r2), r2 = Math.max(u.sel.r1, u.sel.r2), c1 = Math.min(u.sel.c1, u.sel.c2), c2 = Math.max(u.sel.c1, u.sel.c2)
  const list = Core.companionKeys(wb.tabs[0].engine.scale, wb.tabs[0].engine.root), ids = journeyIds(pat, list.map(k => k.id)), cells = []
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cells.push({ r, c, p: r * e.cols + c, empty: e.displayText(r, c) === '' })
  const changes = [], p0 = cells[0].p; let ci = 0
  for (let j = 0; j < ids.length; j++) {
    const target = p0 + j * bars * 16
    while (ci < cells.length && (cells[ci].p < target || !cells[ci].empty)) ci++
    if (ci >= cells.length) break
    changes.push([cells[ci].r, cells[ci].c, '+' + ids[j]]); ci++
  }
  if (!changes.length) return toast('No empty cell in the selection: select a row or column of empty cells first', 6000)
  editCells(sh, changes)
  const names = changes.map(ch => (list.find(k => k.id === ch[2].slice(1)) || {}).label).join(' → ')
  toast(`Journey "${name}", ${bars} bars a key: ${names}` + (changes.length < ids.length ? `.  Only ${changes.length} of ${ids.length} fit: select more cells for the rest.` : '.') + (sh === wb.tabs[0] ? '  These are on the first tab, so they move the whole song.' : '  They move this tab only.'), 9000)
}
function journeyMenu(x, y) {
  showMenu(x, y, [{ head: 'Key journey: writes +key cells into the selection (empty cells only). Each key lasts…' },
    ...JOURNEYS.map(([name, pat]) => ({ label: name, chips: [2, 4, 8].map(b => ({ t: b + ' bars', v: b })), onPick: b => writeJourney(name, pat, b) }))])
}
function chordMenu(x, y) {
  if (!active || active.isMixer) return
  const s = selNorm(), e = active.engine, items = []
  const pick = name => { const ch = []; for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) ch.push([r, c, name]); editCells(active, ch); selectInfo(); toast(`${name} → ${colLetter(s.c1)}${s.r1 + 1}` + (ch.length > 1 ? ` … ${colLetter(s.c2)}${s.r2 + 1}` : '')) }
  let deg = 0
  for (const c of currentChords()) {
    if (c.degree !== deg) { deg = c.degree; if (items.length) items.push({ sep: true }); items.push({ head: `Degree ${deg} · ${c.root} in ${ROOT_NAMES[e.root]} ${e.scale.replace(/_/g, ' ')}` }) }
    items.push({ label: c.name, hint: c.tones, action: () => pick(c.name) })
  }
  items.push({ sep: true }, { label: 'Empty (a rest)', action: () => pick('') })
  showMenu(x, y, items)
}
function chordArrowRect(sh) {                                   // the little ▾ box at the right edge of the cursor cell, in canvas pixels (null when the cell has no chord list)
  const u = ui(sh); if (!isChordCell(sh, u.cur.r, u.cur.c)) return null
  const G = geom(sh), x = RNW + (u.cur.c + 1) * G.cw - G.u.sx, y = HDR + u.cur.r * G.ch - G.u.sy, w = Math.min(16, Math.max(10, G.cw * 0.4)), h = Math.min(G.ch - 2, 16)
  return { x: x - w - 1, y: y + 1, w, h }
}
function openChordAtCursor() { const u = ui(active), G = geom(active), rc = cvs.getBoundingClientRect(); chordMenu(rc.left + RNW + (u.cur.c + 1) * G.cw - G.u.sx - 200, rc.top + HDR + (u.cur.r + 1) * G.ch - G.u.sy + 2) }
function toggleChordList() {
  const s = selNorm(), sh = active, hit = sh.chordLists.some(a => !(a[2] < s.r1 || a[0] > s.r2 || a[3] < s.c1 || a[1] > s.c2))
  if (hit) { sh.chordLists = sh.chordLists.filter(a => a[2] < s.r1 || a[0] > s.r2 || a[3] < s.c1 || a[1] > s.c2); toast('Chord list removed from the selection') }
  else { sh.chordLists.push([s.r1, s.c1, s.r2, s.c2]); toast('Chord list on: select one of these cells and use the ▾ (or Alt+↓) to pick a chord that fits the key') }
  dirty()
}
// grid mouse
let drag = null, fillDrag = null
cvs.addEventListener('mousedown', ev => {
  if (!active || active.isMixer) return
  if (ev.button === 2) return
  commitEdit()
  const rect = cvs.getBoundingClientRect(), x = ev.clientX - rect.left, y = ev.clientY - rect.top, h = cellAt(active, x, y), u = ui(active)
  { const ar = chordArrowRect(active); if (ar && x >= ar.x && x <= ar.x + ar.w && y >= ar.y && y <= ar.y + ar.h) { openChordAtCursor(); return } }
  { const hr = handleRect(); if (Math.abs(x - hr.x) <= 8 && Math.abs(y - hr.y) <= 8 && x > RNW && y > HDR) { fillDrag = { r: ui(active).sel.r2, c: ui(active).sel.c2 }; return } }
  if (h.hdrX && h.hdrY) { selectAll(); return }
  if (h.hdrY && h.c >= 0) { columnMenu(ev, h.c); return }
  if (h.hdrX && h.r >= 0) { rowMenu(ev, h.r); return }
  if (h.r < 0 || h.c < 0) return
  if (ev.shiftKey) { u.sel.r2 = h.r; u.sel.c2 = h.c } else { u.cur = { r: h.r, c: h.c }; u.sel = { r1: h.r, c1: h.c, r2: h.r, c2: h.c } }
  drag = { moved: false }; selectInfo(); dirty()
})
window.addEventListener('mousemove', ev => {
  if (fillDrag && active) { const rect = cvs.getBoundingClientRect(), h = cellAt(active, ev.clientX - rect.left, ev.clientY - rect.top); fillDrag.r = Math.max(0, h.r); fillDrag.c = Math.max(0, h.c); overDirty = true; return }
  if (!drag || !active) return
  const rect = cvs.getBoundingClientRect(), h = cellAt(active, ev.clientX - rect.left, ev.clientY - rect.top), u = ui(active)
  const r = Math.max(0, h.r), c = Math.max(0, h.c)
  if (r !== u.sel.r2 || c !== u.sel.c2) { u.sel.r2 = r; u.sel.c2 = c; drag.moved = true; overDirty = true }
  // edge auto-scroll while dragging
  const G = geom(active); if (ev.clientX - rect.left > CW - 14) u.sx = Math.min(G.maxX, u.sx + 12); if (ev.clientY - rect.top > CH - 14) u.sy = Math.min(G.maxY, u.sy + 12)
})
window.addEventListener('mouseup', () => {
  if (fillDrag && active) {
    const f = fillDrag; fillDrag = null; const s = selNorm()
    const dv = f.r > s.r2 ? f.r - s.r2 : (f.r < s.r1 ? s.r1 - f.r : 0), dh = f.c > s.c2 ? f.c - s.c2 : (f.c < s.c1 ? s.c1 - f.c : 0)
    if (dv >= dh && dv > 0) doFill(f.r, s.c2); else if (dh > 0) doFill(s.r2, f.c); else dirty()
    return
  }
  if (drag) { drag = null; selectInfo() }
})
cvs.addEventListener('dblclick', ev => {
  if (!active || active.isMixer) return
  const rect = cvs.getBoundingClientRect(), h = cellAt(active, ev.clientX - rect.left, ev.clientY - rect.top)
  if (h.r >= 0 && h.c >= 0) startEdit(h.r, h.c, null)
})
cvs.addEventListener('contextmenu', ev => {
  ev.preventDefault(); if (!active || active.isMixer) return
  const rect = cvs.getBoundingClientRect(), h = cellAt(active, ev.clientX - rect.left, ev.clientY - rect.top)
  if (h.hdrY && h.c >= 0) return columnMenu(ev, h.c)
  if (h.hdrX && h.r >= 0) return rowMenu(ev, h.r)
  if (h.r < 0 || h.c < 0) return
  const u = ui(active), s = selNorm()
  if (h.r < s.r1 || h.r > s.r2 || h.c < s.c1 || h.c > s.c2) { u.cur = { r: h.r, c: h.c }; u.sel = { r1: h.r, c1: h.c, r2: h.r, c2: h.c }; dirty(); selectInfo() }
  showMenu(ev.clientX, ev.clientY, [
    { label: 'Cut', hint: '⌘X', action: () => doCopy(true) }, { label: 'Copy', hint: '⌘C', action: () => doCopy(false) }, { label: 'Paste', hint: '⌘V', action: doPaste }, { label: 'Clear', hint: '⌫', action: clearSelection },
    { sep: true }, { label: zoneAtCell(h.r, h.c) >= 0 ? 'Remove this zone' : 'Make a zone of this selection', action: () => { if (zoneAtCell(h.r, h.c) >= 0) { const e = active.engine, zi = zoneAtCell(h.r, h.c); e.setZones(e.zoneList().filter((z, i) => i !== zi)); toast('Zone removed'); dirty() } else toggleZone() } }, ...(zoneAtCell(h.r, h.c) >= 0 ? [{ label: 'Zone: start a bang here', action: () => zoneStartHere(h.r, h.c) }, { sep: true }, ...zoneMenuItems(h.r, h.c)] : []),
    { sep: true }, { label: 'Key journey…  (writes +key cells into the selection)', action: () => journeyMenu(ev.clientX, ev.clientY) }, { label: 'Pick a chord that fits the key…', action: () => chordMenu(ev.clientX, ev.clientY) }, { label: isChordCell(active, h.r, h.c) ? 'Chord list: off for this selection' : 'Chord list for this selection (▾ in the cell)', action: toggleChordList },
    { sep: true }, { label: 'Start the bangs here', action: () => { active.engine.startR = h.r; active.engine.startC = h.c; if (playing) { active.engine.start() } dirty(); toast('Bangs start at ' + colLetter(h.c) + (h.r + 1)) } },
  ])
})
wrap.addEventListener('wheel', ev => {
  if (!active || active.isMixer) return
  ev.preventDefault()
  const u = ui(active)
  if (ev.ctrlKey) {                                                             // pinch on a trackpad: snap to the next zoom level
    zoomAcc += ev.deltaY; const now = performance.now()
    if (Math.abs(zoomAcc) > 18 && now - lastZoom > 160) { setZoom(u.z + (zoomAcc < 0 ? 1 : -1)); zoomAcc = 0; lastZoom = now }
    return
  }
  u.sx += ev.deltaX; u.sy += ev.deltaY; dirty()
}, { passive: false })
let zoomAcc = 0, lastZoom = 0
function setZoom(z) {
  if (!active || active.isMixer) return
  const u = ui(active); z = Math.max(0, Math.min(ZOOMS.length - 1, z)); if (z === u.z) return
  const old = ZOOMS[u.z]; u.z = z
  const f = ZOOMS[z] / old; u.sx = (u.sx + (CW - RNW) / 2) * f - (CW - RNW) / 2; u.sy = (u.sy + (CH - HDR) / 2) * f - (CH - HDR) / 2
  $('zoom-lbl').textContent = z === 0 ? 'fit' : ZOOMS[z] + '×'; dirty()
}
function scrollToCell(r, c) {
  const G = geom(active), u = G.u
  const x0 = c * G.cw, x1 = x0 + G.cw, y0 = r * G.ch, y1 = y0 + G.ch
  if (x0 < u.sx) u.sx = x0; if (x1 > u.sx + G.availW) u.sx = x1 - G.availW
  if (y0 < u.sy) u.sy = y0; if (y1 > u.sy + G.availH) u.sy = y1 - G.availH
}

// header menus
function applyMasks(sh) { sh.engine.setMasks(sh.colText, sh.rowText); syncTabControls(); dirty() }
function toggleMask(sh, kind, i) {
  const e = sh.engine, n = kind === 'col' ? e.cols : e.rows
  let set = kind === 'col' ? e.colMask : e.rowMask
  set = set ? new Set(set) : new Set(Array.from({ length: n }, (_, k) => k))
  if (set.has(i)) set.delete(i); else set.add(i)
  const txt = set.size === n ? '' : maskText(set, kind === 'col')
  if (kind === 'col') sh.colText = txt; else sh.rowText = txt
  applyMasks(sh)
}
function onlyMask(sh, kind, i) { const txt = kind === 'col' ? colLetter(i) : String(i + 1); if (kind === 'col') sh.colText = txt; else sh.rowText = txt; applyMasks(sh) }
function columnMenu(ev, c) {
  const sh = active, e = sh.engine, isOn = !e.colMask || e.colMask.has(c)
  const cur = e.colChannel[c] === undefined ? null : e.colChannel[c]
  showMenu(ev.clientX, ev.clientY, [
    { head: 'Column ' + colLetter(c) + (e.headers[c] ? ' · ' + e.headers[c] : '') },
    { head: 'MIDI channel' }, { channels: { value: cur, onPick: v => { e.chanLock = null; e.colChannel[c] = v; if (v === null) { while (e.colChannel.length && (e.colChannel[e.colChannel.length - 1] === null || e.colChannel[e.colChannel.length - 1] === undefined)) e.colChannel.pop() } for (let i = 0; i < c; i++) if (e.colChannel[i] === undefined) e.colChannel[i] = null; dirty() } } },
    { sep: true },
    { label: isOn ? 'Switch column OFF' : 'Switch column ON', action: () => toggleMask(sh, 'col', c) },
    { label: 'Only this column plays', action: () => onlyMask(sh, 'col', c) },
    { label: 'All columns play', disabled: !e.colMask, action: () => { sh.colText = ''; applyMasks(sh) } },
  ])
}
function rowMenu(ev, r) {
  const sh = active, e = sh.engine, isOn = !e.rowMask || e.rowMask.has(r)
  showMenu(ev.clientX, ev.clientY, [
    { head: 'Row ' + (r + 1) },
    { label: isOn ? 'Switch row OFF' : 'Switch row ON', action: () => toggleMask(sh, 'row', r) },
    { label: 'Only this row plays', action: () => onlyMask(sh, 'row', r) },
    { label: 'All rows play', disabled: !e.rowMask, action: () => { sh.rowText = ''; applyMasks(sh) } },
    { sep: true }, { label: 'Start the bangs on this row', action: () => { e.startR = r; e.startC = 0; if (playing) e.start(); dirty() } },
  ])
}

// cell editing
const editEl = $('cell-edit'); let editing = null
function startEdit(r, c, initial) {
  if (!active || active.isMixer) return
  const G = geom(active); scrollToCell(r, c); drawStatic()
  const x = RNW + c * G.cw - G.u.sx, y = HDR + r * G.ch - G.u.sy
  const w = Math.max(70, G.cw), h = Math.max(22, G.ch)
  editEl.style.cssText = `display:block;left:${Math.min(x, CW - w)}px;top:${Math.min(y, CH - h)}px;width:${w}px;height:${h}px;font-size:${Math.max(11, Math.min(14, G.ch * 0.5))}px`
  editEl.value = initial !== null ? initial : G.e.displayText(r, c)
  editing = { r, c, sheet: active }
  editEl.focus(); if (initial === null) editEl.select(); else editEl.setSelectionRange(editEl.value.length, editEl.value.length)
}
function commitEdit(move) {
  if (!editing) return
  const { r, c, sheet } = editing; editing = null; editEl.style.display = 'none'
  editCells(sheet, [[r, c, editEl.value.trim()]])
  if (sheet === active) { selectInfo(); if (move) moveCursor(move[0], move[1]) }
  $('grid').focus && 0
}
function cancelEdit() { editing = null; editEl.style.display = 'none' }
editEl.addEventListener('keydown', ev => {
  ev.stopPropagation()
  if (ev.key === 'Enter') { ev.preventDefault(); commitEdit([ev.shiftKey ? -1 : 1, 0]) }
  else if (ev.key === 'Tab') { ev.preventDefault(); commitEdit([0, ev.shiftKey ? -1 : 1]) }
  else if (ev.key === 'Escape') { ev.preventDefault(); cancelEdit() }
  else if (ev.key.startsWith('Arrow') && !ev.shiftKey) { const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[ev.key]; if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); commitEdit(d) } }
})
editEl.addEventListener('blur', () => { if (editing) commitEdit() })
function moveCursor(dr, dc, extend) {
  const e = active.engine, u = ui(active)
  const r = Math.max(0, Math.min(e.rows - 1, (extend ? u.sel.r2 : u.cur.r) + dr)), c = Math.max(0, Math.min(e.cols - 1, (extend ? u.sel.c2 : u.cur.c) + dc))
  if (extend) { u.sel.r2 = r; u.sel.c2 = c } else { u.cur = { r, c }; u.sel = { r1: r, c1: c, r2: r, c2: c } }
  scrollToCell(r, c); selectInfo(); dirty()
}
function jumpToEdge(key, extend) {                              // Ctrl+arrow: to the end of the block of data, like Excel
  const e = active.engine, u = ui(active), dr = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0, dc = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
  let r = extend ? u.sel.r2 : u.cur.r, c = extend ? u.sel.c2 : u.cur.c
  const filled = (rr, cc) => rr >= 0 && cc >= 0 && rr < e.rows && cc < e.cols && e.grid[rr][cc].t !== 'e'
  if (filled(r + dr, c + dc) && filled(r, c)) { while (filled(r + dr, c + dc)) { r += dr; c += dc } }
  else { r += dr; c += dc; while (r >= 0 && c >= 0 && r < e.rows && c < e.cols && !filled(r, c)) { r += dr; c += dc } }
  r = Math.max(0, Math.min(e.rows - 1, r)); c = Math.max(0, Math.min(e.cols - 1, c))
  if (extend) { u.sel.r2 = r; u.sel.c2 = c } else { u.cur = { r, c }; u.sel = { r1: r, c1: c, r2: r, c2: c } }
  scrollToCell(r, c); selectInfo(); dirty()
}
function noteName(n) { return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][n % 12] + (Math.floor(n / 12) - 1) }
function selectInfo() {
  if (!active || active.isMixer) return
  const e = active.engine, u = ui(active), { r, c } = u.cur
  if (document.activeElement !== $('cell-ref')) $('cell-ref').value = colLetter(c) + (r + 1)
  if (document.activeElement !== $('formula-in')) $('formula-in').value = e.displayText(r, c)
  const x = e.grid[r] && e.grid[r][c]; let info = '', step = '—'
  if (x && x.t === 'n') { step = String(x.v); info = `step ${x.v} → ${noteName(e.valueToNote(x.v))}` }
  else if (x && x.t === 'f') {
    const dv = e.displayValue(r, c), n = Number(dv)
    if (dv === '' ) info = 'formula: blank (rest)'
    else if (dv.startsWith('#')) info = 'formula error ' + dv + ' (rest)'
    else if (isNaN(n)) info = 'formula text "' + dv + '" (rest)'
    else { const st = e.stepFor(n); step = st === 0 ? 'rest' : String(st); info = `= ${dv}` + (st === 0 ? ' → rest' : ` → step ${st} → ${noteName(e.valueToNote(st))}`) }
  }
  else if (x && x.t === 'm') { info = `note ${x.raw} → ${noteName(e.snapMidi(x.midi))}` + (e.snapMidi(x.midi) !== x.midi ? ' (moved into the key)' : ''); step = 'note' }
  else if (x && x.t === 'c') { const root = ((x.oct === -99 ? e.octMin + 1 : x.oct) + 1) * 12 + x.pc; info = 'chord ' + x.raw + ' → ' + x.ivs.map(iv => noteName(e.snapMidi(root + iv))).join(' '); step = 'chord' }
  else if (x && x.t === 'o') info = 'operator ' + x.op
  $('formula-info').textContent = info; $('st-cursor').textContent = colLetter(c) + (r + 1); $('st-val').textContent = step
}
// the Name Box (left of the formula bar): type a cell (C5) or a block (A1:C8) to jump there, or a new name to name the selection (then use it in formulas: =SUM(BASS))
$('cell-ref').addEventListener('keydown', ev => {
  ev.stopPropagation()
  if (ev.key === 'Escape') { ev.target.blur(); selectInfo(); return }
  if (ev.key !== 'Enter' || !active || active.isMixer) return
  const t = ev.target.value.trim(), u = ui(active), e = active.engine
  const m = /^\$?([A-Za-z]{1,2})\$?(\d+)(?::\$?([A-Za-z]{1,2})\$?(\d+))?$/.exec(t)
  const pick = (r1, c1, r2, c2) => { r1 = Math.max(0, Math.min(e.rows - 1, r1)); r2 = Math.max(0, Math.min(e.rows - 1, r2)); c1 = Math.max(0, Math.min(e.cols - 1, c1)); c2 = Math.max(0, Math.min(e.cols - 1, c2)); u.cur = { r: r1, c: c1 }; u.sel = { r1, c1, r2, c2 }; scrollToCell(r1, c1); dirty() }
  if (m) pick(parseInt(m[2]) - 1, letterToCol(m[1]), m[4] ? parseInt(m[4]) - 1 : parseInt(m[2]) - 1, m[3] ? letterToCol(m[3]) : letterToCol(m[1]))
  else if (wb.names[t.toUpperCase()]) { const n = wb.hostName(t); if (n && (!n[0] || wb.sheet(n[0]))) { if (n[0]) activate(wb.sheet(n[0])); const u2 = ui(active); const e2 = active.engine; u2.cur = { r: n[1], c: n[2] }; u2.sel = { r1: n[1], c1: n[2], r2: n[3], c2: n[4] }; scrollToCell(n[1], n[2]); dirty() } }
  else { const s = selNorm(); if (wb.defineName(t, active.name, s.r1, s.c1, s.r2, s.c2)) toast(`Named the selection ${t.toUpperCase()} — use it in formulas, e.g. =SUM(${t.toUpperCase()})`, 4000); else toast('A name uses letters, digits and _ and cannot look like a cell (A1)', 4000) }
  ev.target.blur(); selectInfo()
})
$('cell-ref').addEventListener('focus', ev => ev.target.select())
$('formula-in').addEventListener('keydown', ev => {
  ev.stopPropagation()
  if (ev.key === 'Enter') { const u = ui(active); editCells(active, [[u.cur.r, u.cur.c, ev.target.value.trim()]]); ev.target.blur(); selectInfo() }
  if (ev.key === 'Escape') { ev.target.blur(); selectInfo() }
})
$('formula-in').addEventListener('focus', () => { if (!active || active.isMixer) $('formula-in').blur() })

// keyboard
window.addEventListener('keydown', ev => {
  const tag = ev.target && ev.target.tagName
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') { if (ev.key === 'Enter' && tag === 'INPUT' && ev.target.id !== 'cell-edit' && ev.target.id !== 'formula-in') ev.target.blur(); return }
  const mod = ev.metaKey || ev.ctrlKey
  if (ev.code === 'Space') { ev.preventDefault(); playing ? stop() : play(); return }
  if (ev.altKey && ev.key === 'ArrowDown' && active && !active.isMixer) { ev.preventDefault(); openChordAtCursor(); return }
  if (mod && ev.key === 's') { ev.preventDefault(); saveWorkbook(ev.shiftKey); return }
  if (mod && ev.key === 'o') { ev.preventDefault(); openDialog(); return }
  if (!active || active.isMixer) return
  if (mod && ev.key === 'c') { ev.preventDefault(); doCopy(false); return }
  if (mod && ev.key === 'x') { ev.preventDefault(); doCopy(true); return }
  if (mod && ev.key === 'v') { ev.preventDefault(); doPaste(); return }
  if (mod && ev.key === 'a') { ev.preventDefault(); selectAll(); return }
  if (mod && ev.key === 'z') { ev.preventDefault(); undo(ev.shiftKey); return }
  if (mod && ev.key === 'd') { ev.preventDefault(); fillDownRight(false); return }
  if (mod && ev.key === 'r') { ev.preventDefault(); fillDownRight(true); return }
  if (mod && ev.key.startsWith('Arrow')) { ev.preventDefault(); jumpToEdge(ev.key, ev.shiftKey); return }
  if (mod) return
  const u = ui(active)
  const mv = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[ev.key]
  if (mv) { ev.preventDefault(); moveCursor(mv[0], mv[1], ev.shiftKey); return }
  if (ev.key === 'Enter' || ev.key === 'F2') { ev.preventDefault(); startEdit(u.cur.r, u.cur.c, null); return }
  if (ev.key === 'Tab') { ev.preventDefault(); moveCursor(0, ev.shiftKey ? -1 : 1); return }
  if (ev.key === 'Backspace' || ev.key === 'Delete') { ev.preventDefault(); clearSelection(); return }
  if (ev.key === 'Escape') { copyMark = null; u.sel = { r1: u.cur.r, c1: u.cur.c, r2: u.cur.r, c2: u.cur.c }; dirty(); return }
  if (ev.key.length === 1 && !ev.altKey) { ev.preventDefault(); startEdit(u.cur.r, u.cur.c, ev.key) }
})

// ═══ mixer ═══════════════════════════════════════════════════════════════
let mixDirty = true
function renderMixer() {
  mixDirty = false
  const box = $('mixer'); box.innerHTML = ''
  const h = document.createElement('div')
  h.innerHTML = `<h2>MIXER</h2><div class="hint">One strip per CSV tab. <b>ON</b> brings a tab in (while playing it comes in on the next bar, from its first cell); an <b>OFF</b> tab keeps running silently so it is still in time when you bring it in. <b>Level</b> sets how hard a tab's notes play (MIDI velocity): 100 leaves them as they are, 0 silences the tab. Click a name to open the tab. <b>+</b> at the bottom adds a tab.</div>`
  box.appendChild(h)
  const head = document.createElement('div'); head.className = 'mx-head'
  head.innerHTML = '<span></span><span>Tab</span><span>State</span><span>Mute</span><span>Solo</span><span>Level</span><span>Speed</span><span>Size</span>'
  box.appendChild(head)
  for (const sh of wb.playTabs) {
    const e = sh.engine, row = document.createElement('div'); row.className = 'mx-row'; row.dataset.name = sh.name
    const led = document.createElement('div'); led.className = 'led'
    const nm = document.createElement('div'); nm.className = 'mx-name'; nm.textContent = sh.name; nm.addEventListener('click', () => activate(sh))
    const on = document.createElement('button'); on.className = 'btn'; on.addEventListener('click', () => { wb.toggleOn(sh, playing); mixDirty = true; refreshTabs() })
    const mu = document.createElement('button'); mu.className = 'btn sq warn'; mu.textContent = 'M'; mu.addEventListener('click', () => { sh.mute = !sh.mute; mixDirty = true; refreshTabs() })
    const so = document.createElement('button'); so.className = 'btn sq solo'; so.textContent = 'S'; so.addEventListener('click', () => { sh.solo = !sh.solo; mixDirty = true; refreshTabs() })
    const sp = document.createElement('input'); sp.className = 'inp'; sp.value = sh.ratioText; sp.title = 'Speed as a fraction of the main clock (1, 3/4, 5/4, 2/3 …)'
    sp.addEventListener('change', () => { sh.ratioText = sp.value.trim() || '1'; sh.ratio = parseRatio(sh.ratioText); syncTabControls() })
    const lv = document.createElement('div'); lv.className = 'mx-lv'; lv.title = "This tab's level: scales the velocity of its notes (100 = as played, 0 = silent)"
    const lr = document.createElement('input'); lr.type = 'range'; lr.min = 0; lr.max = 100; lr.step = 1; lr.value = sh.level
    const lt = document.createElement('span'); lt.textContent = sh.level
    lr.addEventListener('input', () => { sh.level = +lr.value; lt.textContent = sh.level })
    lr.addEventListener('dblclick', () => { sh.level = 100; lr.value = 100; lt.textContent = 100 })          // double-click puts it back to 100
    lv.append(lr, lt)
    const sz = document.createElement('div'); sz.className = 'mx-dim'; sz.textContent = `${e.cols}×${e.rows}`
    const spw = document.createElement('div'); spw.className = 'grp'; spw.append(sp, speedSpinner(sp))
    row.append(led, nm, on, mu, so, lv, spw, sz); box.appendChild(row)
  }
  updateMixerStates()
}
function updateMixerStates() {
  for (const row of document.querySelectorAll('.mx-row')) {
    const sh = wb.sheet(row.dataset.name); if (!sh) continue
    const [led, , on, mu, so] = row.children
    const aud = wb.isAudible(sh)
    on.textContent = sh.pending ? (sh.pending === 'on' ? 'ON next bar' : 'OFF next bar') : (sh.on ? 'ON' : 'OFF')
    on.className = 'btn' + (sh.pending ? ' pend' : sh.on ? ' on' : ''); on.style.minWidth = '88px'
    mu.classList.toggle('on', sh.mute); so.classList.toggle('on', sh.solo)
    row.classList.toggle('off', !sh.on)
    led.className = 'led' + (playing && aud && sh.activity > 0 ? ' live' : (sh.on && aud ? ' armed' : ''))
    if (!(playing && aud && sh.activity > 0) && sh.on && aud) led.className = 'led armed'
  }
}

// ═══ tabs ════════════════════════════════════════════════════════════════
let tabsDirty = true
function refreshTabs() { tabsDirty = true }
function paintTabs() {
  tabsDirty = false
  const bar = $('tabbar'); if (bar.querySelector('input')) return
  bar.innerHTML = ''
  for (const sh of wb.sheets) {
    const t = document.createElement('div'); t.className = 'tab' + (sh === active ? ' active' : '') + (sh.isMixer ? ' mixer' : '') + (!sh.isMixer && (sh.mute || (wb.tabs.some(x => x.solo) && !sh.solo)) ? ' muted' : '')
    if (!sh.isMixer) { const d = document.createElement('span'); d.className = 'dot' + (sh.pending ? ' pend' : sh.on ? ' on' : ''); t.appendChild(d) }
    t.dataset.name = sh.name
    const nm = document.createElement('span'); nm.textContent = sh.name; t.appendChild(nm)
    if (!sh.isMixer && gloopIconURL && sh.engine.blobs.some(b => !b.dead && b.engine === sh.engine)) { const im = document.createElement('img'); im.src = gloopIconURL; im.width = 16; im.height = 16; im.title = 'Gloop is in this tab'; t.appendChild(im) }
    if (!sh.isMixer && sh.ratioText !== '1') { const r = document.createElement('span'); r.style.cssText = 'font-size:10px;opacity:.6'; r.textContent = '×' + sh.ratioText; t.appendChild(r) }
    t.addEventListener('click', () => activate(sh))
    if (!sh.isMixer) {
      t.addEventListener('dblclick', () => renameTab(sh, t, nm))
      t.addEventListener('contextmenu', ev => { ev.preventDefault(); tabMenu(ev, sh, t, nm) })
    }
    bar.appendChild(t)
  }
  const plus = document.createElement('div'); plus.className = 'tab tab-plus'; plus.textContent = '+'; plus.title = 'Add a tab'
  plus.addEventListener('click', ev => { ev.stopPropagation(); const r = plus.getBoundingClientRect(); plusMenu(r.left, r.top - 8, true) })
  bar.appendChild(plus)
}
function renameTab(sh, t, nm) {
  const inp = document.createElement('input'); inp.value = sh.name; nm.replaceWith(inp); inp.focus(); inp.select()
  const done = () => { if (!inp.parentNode) return; if (inp.value.trim() && inp.value.trim() !== sh.name) { if (!wb.rename(sh, inp.value)) toast('That name is taken or empty') } mixDirty = true; tabsDirty = true; paintTabs(); updateTitle() }
  inp.addEventListener('blur', done); inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { inp.value = sh.name; inp.blur() } })
}
function tabMenu(ev, sh, t, nm) {
  showMenu(ev.clientX, ev.clientY - 90, [
    { label: 'Rename', action: () => { activate(sh); setTimeout(() => { paintTabs(); const el = document.querySelector(`#tabbar .tab[data-name="${sh.name}"]`); if (el) renameTab(sh, el, el.querySelector('span:not(.dot)')) }, 0) } },
    { label: 'Duplicate', action: () => { const c = wb.duplicate(sh); mixDirty = true; activate(c); toast('Duplicated as ' + c.name + ' (OFF)') } },
    { label: 'Export as CSV…', action: () => exportCSV(sh) },
    { sep: true }, { label: 'Close tab', action: () => closeTab(sh) },
  ])
}
function closeTab(sh) {
  const i = wb.sheets.indexOf(sh), wasActive = sh === active
  wb.remove(sh); mixDirty = true
  if (wasActive || !wb.sheets.includes(active)) activate(wb.sheets[Math.min(i, wb.sheets.length - 1)] || wb.sheets[0])
  tabsDirty = true
}
const SIZES = [[8, 8], [16, 16], [32, 32], [64, 64]]                      // [cols, rows]
function addBlankTab(cols, rows) {
  const sh = wb.addSheet(null, rows, cols, null); const e = sh.engine
  e.scale = gScale; e.root = gRoot; e.bpm = bpm
  mixDirty = true; activate(sh); toast(`${sh.name}: new ${cols}×${rows} tab (OFF — turn it ON in the mixer or the strip above)`)
}
function addBangLog() {                           // a tab that records this tab's bangs, live, as cells other tabs can read
  if (!active || active.isMixer) return
  if (active.logFor) return toast('This tab is already a bang log. Select the tab you want to record.')
  const L = wb.addLog(active); if (!L) return
  L.engine.scale = gScale; L.engine.root = gRoot; L.engine.bpm = bpm; if (playing) L.engine.start()
  mixDirty = true; tabsDirty = true; activate(L); toast(L.note, 9000)
}
let plusSize = 0                                       // the size picked in the + menu (an index into SIZES); picking it leaves the menu open
function plusMenu(x, y, above) {
  const [pc, pr] = SIZES[plusSize]
  const items = [{ head: 'Size of the new tab (columns × rows)' }, { label: 'Size', keepOpen: true, chips: SIZES.map(([c, r], i) => ({ t: `${c}×${r}`, v: i, on: i === plusSize })), onPick: i => { plusSize = i; plusMenu(x, y, above) } },
    { sep: true }, { label: `New CSV (blank, ${pc} × ${pr})`, action: () => addBlankTab(pc, pr) }, { label: 'New Drum Rack pad sheet (16 pads, C1–D#2, empty)', action: addPadSheet }, { label: 'Open a CSV / Excel file as a tab…', action: openCSVDialog }, { label: 'Open a picture as a tab… (V2 experiment)', action: openImageDialog }, { label: 'Paste the clipboard as a new tab', action: pasteAsTab }]
  showMenu(x, above ? y - 230 : y, items)
}
function addRhythmSheet() {
  const sh = wb.addSheet(null, 16, 8, null), e = sh.engine; e.scale = gScale; e.root = gRoot; e.bpm = bpm
  e.colChannel = Array.from({ length: 8 }, (_, i) => 8 + i); e.loadedGrid = e.grid.map(r => r.slice())
  mixDirty = true; activate(sh); toast(sh.name + ': a rhythm sheet. Type a dot (.) to make a hit; empty cells are rests. Bangs run left to right through it like any sheet; each column is a voice on its own channel (9–16 to start).', 9000)
}
// DRUM RACK PAD SHEET: an empty step sequencer whose 16 columns are the 16 pads of an Ableton Drum Rack (pad 1 = C1 = MIDI 36 ... pad 16 = D#2 = 51), all on channel 9.
// Type a dot (or any number / note) in a cell to hit that pad on that step; 0 or empty = rest. Each tick plays the next row, 16 rows = one bar of 16ths.
function addPadSheet() {
  const NN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], sh = wb.addSheet(null, 16, 16, null), e = sh.engine; e.scale = gScale; e.root = gRoot; e.bpm = bpm
  e.stepSeq = true; e.colNote = Array.from({ length: 16 }, (_, i) => 36 + i); e.colChannel = Array.from({ length: 16 }, () => 8); e.noteLen = e.noteLen
  e.headers = e.colNote.map((n, i) => `P${i + 1} ${NN[n % 12]}${Math.floor(n / 12) - 2}`); e.loadedGrid = e.grid.map(r => r.slice())
  mixDirty = true; activate(sh); toast(sh.name + ': a Drum Rack pad sheet. 16 columns = pads 1–16 (C1–D#2, MIDI 36–51) on channel 9. Put a dot (.) in a cell to hit that pad on that step; /4 rolls it (also /3-6 /? /4v /4^), ( repeats the pad\'s last steps, \\ replays its last hits, ; drops it out, { shuffles it, ) sets hit length, < and [ jump the sheet back / forward. Empty = rest.', 9000)
}
// GEN for a pad sheet (no Python, no names): every pad gets its own kind of lane, then Stutter adds rolls and Cuts adds the edit cells (; ( \\ { ) < [)
window.cellseqIsPad = () => !!(active && !active.isMixer && active.engine.stepSeq && active.engine.colNote.some(x => x !== undefined && x !== null))
window.cellseqGenPad = function (o) {
  const sh = active, e = sh.engine, S = o.steps
  const res = require('./padgen.js').genPad(Object.assign({}, o, { cols: e.cols })), cells = res.cells
  const keepH = e.headers.slice(), keepN = e.colNote.slice(), keepC = e.colChannel.slice()
  if (e.rows !== S) e.resize(S, e.cols)
  e.headers = keepH; e.colNote = keepN; e.colChannel = keepC
  for (let r = 0; r < S; r++) for (let c = 0; c < e.cols; c++) e.setCell(r, c, cells[r][c])
  e.loadedGrid = e.grid.map(r => r.slice()); e.gridVersion++; mixDirty = true; dirty(); activate(sh)
  return res
}
function addStepSequencer() {
  const sh = wb.addSheet(null, 16, 8, null), e = sh.engine; e.scale = gScale; e.root = gRoot; e.bpm = bpm
  e.stepSeq = true; e.headers = Array.from({ length: 8 }, (_, i) => 'v' + (i + 1)); e.loadedGrid = e.grid.map(r => r.slice())
  mixDirty = true; activate(sh); toast(sh.name + ': a step sequencer. Type a dot (.) in a cell to make that voice sound on that step. Each column is a voice: click its letter to pick its MIDI channel (CH1 to start).', 9000)
}
function pasteAsTab() {
  const text = clipboard.readText(); if (!text) return toast('The clipboard is empty')
  const rows = (text.includes('\t') ? text.replace(/\r/g, '').split('\n').map(l => l.split('\t')) : parseCSV(text)).filter(r => r.some(x => x.trim()))
  if (!rows.length) return
  const w = Math.min(1000, Math.max(...rows.map(r => r.length))), h = Math.min(10000, rows.length)
  const sh = wb.addSheet(null, Math.max(1, h), Math.max(1, w), null); const e = sh.engine; e.scale = gScale; e.root = gRoot
  rows.slice(0, h).forEach((row, r) => row.slice(0, w).forEach((t, c) => e.setCell(r, c, t.trim()))); e.loadedGrid = e.grid.map(r => r.slice())
  mixDirty = true; activate(sh)
}
function activate(sh) {
  if (!sh) return
  cancelEdit(); active = sh; flashes.clear()
  $('mixer').style.display = sh.isMixer ? 'block' : 'none'; $('gridwrap').style.display = sh.isMixer ? 'none' : 'block'; $('tabctl').style.display = sh.isMixer ? 'none' : 'flex'; $('formulabar').style.display = sh.isMixer ? 'none' : 'flex'
  if (sh.isMixer) { $('gen').classList.remove('open'); renderMixer(); $('formula-in').value = ''; $('cell-ref').value = '—'; $('formula-info').textContent = '' }
  else { syncTabControls(); selectInfo(); $('zoom-lbl').textContent = ui(sh).z === 0 ? 'fit' : ZOOMS[ui(sh).z] + '×'; $('st-grid').textContent = `${sh.engine.cols}×${sh.engine.rows}`; resizeCanvas() }
  tabsDirty = true; dirty(); updateTitle(); if (window.cellseqGenSync) window.cellseqGenSync()
  if (!sh.isMixer && sh.note && !sh.noteShown) { sh.noteShown = true; toast(sh.note, 9000) }
}
function updateTitle() { $('title-filename').textContent = (wbFile ? path.basename(wbFile) : 'new workbook') + (active ? ' — ' + active.name : '') }

// ═══ per-tab controls ════════════════════════════════════════════════════
function fillSelect(el, opts) { el.innerHTML = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('') }
function syncTabControls() {
  if (!active || active.isMixer) return
  const sh = active, e = sh.engine
  if (document.activeElement !== $('tc-speed')) $('tc-speed').value = sh.ratioText
  $('tc-omin').value = e.octMin; $('tc-omax').value = e.octMax
  {                                                                                       // KEY: tab 1 is the home key; the others choose from its companions
    const home = wb.tabs[0], isHome = home === sh, list = Core.companionKeys(home.engine.scale, home.engine.root), kk = $('tc-key')
    $('grp-key').style.display = e.isRhythm ? 'none' : ''
    const sig = list.map(k => k.id + k.label).join('|')
    if (kk.dataset.sig !== sig) { kk.innerHTML = ''; for (const k of list) { const o = document.createElement('option'); o.value = k.id; o.textContent = k.label + (k.id === 'home' ? '  (home)' : ''); o.title = k.role; kk.appendChild(o) } kk.dataset.sig = sig }
    kk.disabled = isHome; kk.value = isHome ? 'home' : (list.some(k => k.id === sh.keyRel) ? sh.keyRel : 'home')
    const pk = sh.pendingKey && list.find(k => k.id === sh.pendingKey)
    $('tc-key-pend').textContent = pk ? '→ ' + pk.label + ' at the 2-bar line' : ''
  }
  if (document.activeElement !== $('tc-poly')) { const pp = $('tc-poly'); if (![...pp.options].some(o => +o.value === e.polyCap)) { const o = document.createElement('option'); o.value = e.polyCap; o.textContent = e.polyCap === 0 ? 'off' : e.polyCap; pp.appendChild(o) } pp.value = e.polyCap }      // a file saved with another value still shows it
  if (document.activeElement !== $('tc-loop')) $('tc-loop').value = e.loopBars > 0 ? e.loopBars : (sh.lastLoop || 8)
  $('tc-loop-on').textContent = e.loopBars > 0 ? 'ON' : 'OFF'; $('tc-loop-on').classList.toggle('on', e.loopBars > 0); sh.loopOff = e.loopBars === 0
  $('tc-data').value = e.dataMode
  $('tc-len').value = String(e.noteLen); { const eff = Array.from({ length: e.cols }, (_, c) => { const x = e.colChannel[c]; return x !== null && x !== undefined ? x : e.midiChannelFor(c) }); $('tc-chan').value = eff.every(x => x === eff[0]) ? String(eff[0]) : 'x' }
  if (document.activeElement !== $('tc-cols')) $('tc-cols').value = sh.colText
  if (document.activeElement !== $('tc-rows')) $('tc-rows').value = sh.rowText
  if (document.activeElement !== $('tc-bangs')) $('tc-bangs').value = e.density
  $('st-grid').textContent = `${e.cols}×${e.rows}`
}
document.addEventListener('click', ev => { const b = ev.target.closest && ev.target.closest('.btn'); if (b && !b.classList.contains('on') && !b.classList.contains('flash')) { b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 280) } }, true)
function bindControls() {
  fillSelect($('root-select'), ROOT_NAMES.map((n, i) => [i, n])); fillSelect($('scale-select'), SCALE_ORDER.map(n => [n, n.replace(/_/g, ' ')]))
  $('scale-select').value = gScale; $('root-select').value = gRoot
  $('scale-select').addEventListener('change', ev => { gScale = ev.target.value; wb.forEachEngine(e => { e.scale = gScale }); wb.rebaseHome(); wb.applySheetKeys(); dirty(); selectInfo(); syncTabControls() })
  $('root-select').addEventListener('change', ev => { gRoot = parseInt(ev.target.value); wb.forEachEngine(e => { e.root = gRoot }); wb.rebaseHome(); wb.applySheetKeys(); selectInfo(); syncTabControls() })
  const oct = Array.from({ length: 9 }, (_, i) => [i, String(i)]); fillSelect($('tc-omin'), oct); fillSelect($('tc-omax'), oct)
  fillSelect($('tc-chan'), [['x', 'Mixed'], ...Array.from({ length: 16 }, (_, i) => [i, String(i + 1)])]); $('tc-chan').options[0].disabled = true
  $('tc-chan').addEventListener('change', ev => { const e = active.engine, n = parseInt(ev.target.value); if (!(n >= 0)) return; e.midiChannel = n; e.multiChannel = false; e.colChannel = Array.from({ length: e.cols }, () => n); e.chanLock = n; dirty(); syncTabControls() })      // the ribbon sets EVERY column to this channel; click a column letter to change one afterwards
  $('btn-log').addEventListener('click', addBangLog); $('btn-zone').addEventListener('click', toggleZone)
  $('btn-chords').addEventListener('click', ev => { ev.stopPropagation(); const b = $('btn-chords').getBoundingClientRect(); chordMenu(b.left, b.bottom + 2) })
  $('btn-rec').addEventListener('click', () => { Rec.armed = !Rec.armed; updateRecButton(); if (Rec.armed) toast(playing ? 'Record is armed: it starts with the next Play' : 'Record is armed: press Play and the take starts on the first tick') })
  $('btn-play').addEventListener('click', play); $('btn-stop').addEventListener('click', stop); $('btn-restart').addEventListener('click', restart)
  $('btn-gloop').addEventListener('click', () => { const n = wb.killGloops(); mixDirty = true; paintTabs(); dirty(); toast(n ? `Gloop is gone: ${n} & cell${n === 1 ? '' : 's'} removed from every sheet.` : 'No & cells to remove.', 4000) })
  $('btn-bpm-up').addEventListener('click', () => setBpm(bpm + 5)); $('btn-bpm-down').addEventListener('click', () => setBpm(bpm - 5)); $('bpm-input').addEventListener('change', ev => setBpm(ev.target.value))
  $('btn-link').addEventListener('click', () => setLinkWanted(!linkWanted))
  $('btn-midi').addEventListener('click', () => { midiOn = !midiOn; $('btn-midi').classList.toggle('on', midiOn); if (!midiOn) allNotesOff() })
  $('btn-help').addEventListener('click', () => $('help').classList.toggle('open')); $('help-x').addEventListener('click', () => $('help').classList.remove('open'))
  $('btn-file').addEventListener('click', ev => { ev.stopPropagation(); const r = $('btn-file').getBoundingClientRect(); fileMenu(r.left, r.bottom + 2) })
  $('tc-key').addEventListener('change', ev => { const sh = active, id = ev.target.value; wb.requestKey(sh, id, playing); const k = Core.companionKeys(wb.tabs[0].engine.scale, wb.tabs[0].engine.root).find(x => x.id === id); if (playing && sh.pendingKey) toast(`${sh.name}: ${k.label} comes in at the next 2-bar line`); dirty(); syncTabControls(); selectInfo() })
  $('tc-speed').after(speedSpinner($('tc-speed')))
  $('tc-speed').addEventListener('change', ev => { active.ratioText = ev.target.value.trim() || '1'; active.ratio = parseRatio(active.ratioText); syncTabControls(); refreshTabs() })
  const ox = () => { const e = active.engine; let a = parseInt($('tc-omin').value), b = parseInt($('tc-omax').value); if (a > b) { if (document.activeElement === $('tc-omin')) b = a; else a = b } e.octMin = a; e.octMax = b; syncTabControls(); selectInfo() }
  $('tc-omin').addEventListener('change', ox); $('tc-omax').addEventListener('change', ox)
  $('tc-poly').addEventListener('change', ev => { active.engine.polyCap = Math.max(0, Math.min(64, parseInt(ev.target.value))); syncTabControls() })
  $('tc-loop').addEventListener('change', ev => { const v = Math.max(1, Math.min(64, parseInt(ev.target.value) || 8)); active.engine.loopBars = active.loopOff ? 0 : v; active.lastLoop = v; syncTabControls() })
  $('tc-loop-on').addEventListener('click', () => { const e = active.engine; if (e.loopBars > 0) { active.lastLoop = e.loopBars; e.loopBars = 0; active.loopOff = true } else { e.loopBars = active.lastLoop || 8; active.loopOff = false } syncTabControls(); toast(e.loopBars === 0 ? 'Loop reset OFF: a bang that loops keeps looping until something changes it.' : 'Loop reset ON: a stuck bang leaves after ' + e.loopBars + ' bars.', 4000) })
  $('tc-data').addEventListener('change', ev => { active.engine.dataMode = ev.target.value; dirty(); selectInfo() })
  const mk = () => { const sh = active, e = sh.engine; sh.colText = $('tc-cols').value.trim(); sh.rowText = $('tc-rows').value.trim(); e.setMasks(sh.colText, sh.rowText); $('tc-cols').classList.toggle('bad', !!sh.colText && e.colMask && e.colMask.size === 0); $('tc-rows').classList.toggle('bad', !!sh.rowText && e.rowMask && e.rowMask.size === 0); dirty() }
  for (const id of ['tc-cols', 'tc-rows']) { $(id).addEventListener('change', mk); $(id).addEventListener('input', mk) }       // applies as you type
  $('tc-bangs').addEventListener('change', ev => { const e = active.engine, n = Math.max(1, Math.min(16, parseInt(ev.target.value) || 1)), old = e.density; e.density = n; if (playing && n > old) e.addBangs(n - old) })
  $('tc-len').addEventListener('change', ev => { active.engine.noteLen = parseInt(ev.target.value); dirty() })
  $('btn-gen').addEventListener('click', () => { /* ui.js toggles the panel */ })
  $('btn-size').addEventListener('click', ev => { ev.stopPropagation(); const r = $('btn-size').getBoundingClientRect(); sizeMenu(r.left, r.bottom + 2) })
  $('btn-resetall').addEventListener('click', () => { wb.resetAll(playing); dirty(); mixDirty = true; toast(playing ? 'Every grid resets on the next bar' : 'Every grid reset as it was loaded') })
  $('btn-reset').addEventListener('click', () => { active.engine.resetGrid(); if (!playing) active.engine.stop(); dirty(); toast('Grid restored as it was loaded') })
  $('btn-copy').addEventListener('click', () => doCopy(false)); $('btn-cut').addEventListener('click', () => doCopy(true)); $('btn-paste').addEventListener('click', doPaste); $('btn-clear').addEventListener('click', clearSelection)
  $('btn-zin').addEventListener('click', () => setZoom(ui(active).z + 1)); $('btn-zout').addEventListener('click', () => setZoom(ui(active).z - 1))
}
function sizeMenu(x, y) {
  const e = active.engine
  const set = (c, r) => { c = Math.min(1000, Math.max(1, c)); r = Math.min(10000, Math.max(1, r)); e.resize(r, c); active.engine.setMasks(active.colText, active.rowText); const u = ui(active); u.sel = { r1: 0, c1: 0, r2: 0, c2: 0 }; u.cur = { r: 0, c: 0 }; if (playing) e.start(); syncTabControls(); dirty(); mixDirty = true }
  showMenu(x, y, [{ head: `Now ${e.cols} columns × ${e.rows} rows (what is in it stays)` }, ...SIZES.map(([c, r]) => ({ label: `${c} × ${r}`, action: () => set(c, r) })),
    { sep: true }, { label: '+ 8 rows', action: () => set(e.cols, e.rows + 8) }, { label: '+ 8 columns', action: () => set(e.cols + 8, e.rows) }, { label: '+ 1 row', action: () => set(e.cols, e.rows + 1) }, { label: '+ 1 column', action: () => set(e.cols + 1, e.rows) }])
}
setInterval(() => {                                // live bits
  if (Rec.on) { const b = $('btn-rec'), sec = Math.floor(Rec.tick * 60 / bpm / 4), t = '● REC ' + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); if (b.textContent !== t) b.textContent = t }
  if (active && !active.isMixer) { const g = $('tc-chan').parentElement; const hide = active.engine.isRhythm; if ((g.style.display === 'none') !== hide) g.style.display = hide ? 'none' : '' }      // a rhythm sheet sets its channels per column (9-16), so no sheet-wide channel there
  $('st-tick').textContent = wb.gtick; $('st-notes').textContent = MIDI_COUNT
  $('st-bangs').textContent = wb.tabs.reduce((a, s) => a + s.engine.allBangs.length, 0) + (tickMsMax > ((60000 / bpm) / 4) * 0.5 ? ' (busy)' : ''); tickMsMax = 0
  if (active && active.isMixer) { if (mixDirty && !document.activeElement.closest('#mixer')) renderMixer(); else updateMixerStates() }
  else if (active) { syncTabControls() }
  if (tabsDirty || (playing && wb.gtick % 4 === 0)) paintTabs()
  if (playing && active && !active.isMixer && active.engine.formulaCount > 0 && ++liveTick % 3 === 0) staticDirty = true      // formula results move with the clock (TICK, RAND ...)
}, 100)
let liveTick = 0

// ═══ files ═══════════════════════════════════════════════════════════════
function fileMenu(x, y) {
  showMenu(x, y, [
    { label: 'New workbook', action: newWorkbook },
    { label: 'Open…', hint: '⌘O', action: openDialog },
    { label: 'Open picture… (V2 experiment)', action: openImageDialog },
    { label: 'Save', hint: '⌘S', action: () => saveWorkbook(false) },
    { label: 'Save as…', hint: '⇧⌘S', action: () => saveWorkbook(true) },
    { sep: true },
    { label: 'Export this tab as CSV…', disabled: !active || active.isMixer, action: () => exportCSV(active) },
    { label: 'Export the workbook as Excel (.xlsx)…', action: exportXlsx },
    { label: 'Restore the last autosave', action: restoreAutosave },
    { sep: true }, { label: 'Help', action: () => $('help').classList.add('open') },
  ])
}
function loadWorkbookObject(obj, where) {
  if (playing) stop()
  const skipped = (obj.sheets || []).filter(s => (s.kind || 'sheet') !== 'sheet').length
  if (!wb.loadObject(obj, null)) { toast('That file has no CSV tabs'); return false }
  if (obj.scale && Core.SCALES[obj.scale]) { gScale = obj.scale; $('scale-select').value = gScale }
  const ri = obj.root !== undefined ? ROOT_NAMES.indexOf(obj.root) : -1; if (ri >= 0) { gRoot = ri; $('root-select').value = ri }
  wb.forEachEngine(e => { e.bpm = bpm })
  wbFile = where || null; mixDirty = true; activate(wb.playTabs[0] || wb.tabs[0])
  toast(`Opened ${wb.tabs.length} tab${wb.tabs.length === 1 ? '' : 's'}` + (skipped ? ` — ${skipped} Orca/master tab${skipped === 1 ? '' : 's'} from the old version left out (they no longer exist)` : ''), skipped ? 6000 : 2600)
  return true
}
function newWorkbook() {
  if (playing) stop()
  wb.sheets = wb.sheets.filter(s => s.isMixer); wbFile = null
  const sh = wb.addSheet(null, 8, 8, null); sh.engine.scale = gScale; sh.engine.root = gRoot; sh.engine.bpm = bpm
  mixDirty = true; activate(sh)
}
function openWorkbookFile(p) {
  try { loadWorkbookObject(JSON.parse(fs.readFileSync(p, 'utf8')), p) } catch (e) { toast('Could not open workbook: ' + e.message, 5000) }
}
async function openDialog() {
  const r = await ipcRenderer.invoke('open-file-dialog'); if (r.canceled || !r.filePaths.length) return
  openPath(r.filePaths[0])
}
async function openCSVDialog() {
  const r = await ipcRenderer.invoke('open-file-dialog'); if (r.canceled || !r.filePaths.length) return
  addTabFromFile(r.filePaths[0])
}
function openPath(p) { if (/\.cellwb$/i.test(p)) openWorkbookFile(p); else addTabFromFile(p) }
function readTable(p) {                            // -> {headers, rows} from a CSV / Excel file
  let table
  if (/\.csv$/i.test(p) || /\.txt$/i.test(p)) table = parseCSV(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''))
  else {
    const XLSX = require('xlsx'), book = XLSX.readFile(p), ws = book.Sheets[book.SheetNames[0]]
    table = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }).map(r => r.map(v => (v === null || v === undefined) ? '' : String(v)))
    try {                                          // the spreadsheet parser turns "$20" into a currency number: keep the original text of cells that start with $ or ~
      const rg = XLSX.utils.decode_range(ws['!ref'])
      for (let R = rg.s.r; R <= rg.e.r; R++) for (let C = rg.s.c; C <= rg.e.c; C++) { const cl = ws[XLSX.utils.encode_cell({ r: R, c: C })]; if (cl && typeof cl.w === 'string' && /^[$~]/.test(cl.w.trim()) && table[R - rg.s.r]) table[R - rg.s.r][C - rg.s.c] = cl.w.trim() }
    } catch (e) {}
  }
  if (!table.length) throw new Error('the file is empty')
  const headers = table.shift().map(h => String(h)); const w = Math.max(headers.length, ...table.map(r => r.length))
  while (headers.length < w) headers.push('')
  return { headers, rows: table.filter(r => r.some(x => String(x).trim() !== '')) }
}
function addTabFromFile(p) {
  if (/\.xlsx?$/i.test(p)) return importXlsx(p)
  try {
    const t = readTable(p), name = path.basename(p).replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 12) || null
    const sh = wb.addSheet(name && !wb.sheet(name) ? name : null, 1, 1, null), e = sh.engine
    e.scale = gScale; e.root = gRoot; e.bpm = bpm; e.load(t.headers, t.rows)
    if (t.headers.length > 1000 || t.rows.length > 10000) toast('Very large file: the first 1,000 columns × 10,000 rows were loaded', 5000)
    mixDirty = true; activate(sh)
  } catch (err) { toast('Could not load ' + path.basename(p) + ': ' + err.message, 5000) }
}
// PICTURE MODE (V2 experiment): an image becomes a grid. Colour is the picture; each cell's
// number is its brightness (the engine's own 'fit' data mode turns that into a playable note
// range); edge cells get a direction letter (N/S/E/W, already-real CELLSEQ operators) instead
// of a number, so the cursor gets steered along the shapes instead of just reading left to right.
async function openImageDialog() {
  const r = await ipcRenderer.invoke('open-image-dialog'); if (r.canceled || !r.filePaths.length) return
  loadImageAsGrid(r.filePaths[0])
}
function loadImageAsGrid(p) {
  const img = new Image()
  img.onerror = () => toast('Could not open that picture', 4000)
  img.onload = () => {
    try {
      const maxSide = 64, wide = img.naturalWidth >= img.naturalHeight
      const cols = wide ? maxSide : Math.max(12, Math.round(maxSide * img.naturalWidth / img.naturalHeight))
      const rows = wide ? Math.max(8, Math.round(maxSide * img.naturalHeight / img.naturalWidth)) : maxSide
      const cvs2 = document.createElement('canvas'); cvs2.width = cols; cvs2.height = rows
      const cx = cvs2.getContext('2d'); cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high'       // area-average downsample (not point-sampled) so real detail survives instead of single-pixel noise
      cx.drawImage(img, 0, 0, cols, rows)
      const data = cx.getImageData(0, 0, cols, rows).data
      const lum = [], colors = []
      for (let r = 0; r < rows; r++) {
        lum.push([]); colors.push([])
        for (let c = 0; c < cols; c++) {
          const i = (r * cols + c) * 4, R = data[i], G = data[i + 1], B = data[i + 2]
          lum[r].push(Math.round(0.299 * R + 0.587 * G + 0.114 * B)); colors[r].push([R, G, B])
        }
      }
      let lumLo = 255, lumHi = 0                                              // autocontrast: at this cell count a photo is otherwise too flat/murky to read
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { lumLo = Math.min(lumLo, lum[r][c]); lumHi = Math.max(lumHi, lum[r][c]) }
      if (lumHi > lumLo) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) lum[r][c] = Math.round((lum[r][c] - lumLo) / (lumHi - lumLo) * 255)
      const mags = [], vals = []
      for (let r = 0; r < rows; r++) {
        mags.push([])
        for (let c = 0; c < cols; c++) {
          const gx = lum[r][Math.min(cols - 1, c + 1)] - lum[r][Math.max(0, c - 1)]
          const gy = lum[Math.min(rows - 1, r + 1)][c] - lum[Math.max(0, r - 1)][c]
          const m = Math.sqrt(gx * gx + gy * gy); mags[r].push({ m, gx, gy }); vals.push(m)
        }
      }
      vals.sort((a, b) => a - b); const thresh = vals.length ? vals[Math.floor(vals.length * 0.75)] : Infinity     // a wider candidate pool; thinning below (not this threshold) does the real sparsening
      const isPeak = (r, c) => {                       // non-max suppression: only a local peak becomes a letter, so letters end up as thin scattered traces, never solid clumps that strand the cursor with nothing to play
        const m = mags[r][c].m
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue
          const rr = r + dr, cc = c + dc
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue
          if (mags[rr][cc].m > m) return false
        }
        return true
      }
      const rowsOut = []
      for (let r = 0; r < rows; r++) {
        const row = []
        for (let c = 0; c < cols; c++) {
          const { m, gx, gy } = mags[r][c]
          row.push(m > 0 && m >= thresh && isPeak(r, c) ? (Math.abs(gx) >= Math.abs(gy) ? (gx >= 0 ? 'E' : 'W') : (gy >= 0 ? 'S' : 'N')) : String(lum[r][c]))
        }
        rowsOut.push(row)
      }
      const headers = Array.from({ length: cols }, () => '')
      const base = path.basename(p).replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 10) || 'PIC'
      let nm = base, k = 1; while (wb.sheet(nm)) nm = base.slice(0, 8) + (++k)
      const sh = wb.addSheet(nm, 1, 1, null), e = sh.engine
      e.scale = gScale; e.root = gRoot; e.bpm = bpm; e.dataMode = 'fit'
      e.loopBars = 1                                  // a picture's letter cells can still cluster thinly even after thinning: escape fast so the cursor doesn't sit silent for bars at a time
      e.load(headers, rowsOut)
      sh.pictureColors = colors
      mixDirty = true; activate(sh); dirty()
      toast(`Picture loaded as a ${cols}×${rows} grid — colour is the picture, numbers are brightness (notes), letters on the edges steer the cursor.`, 7000)
    } catch (err) { toast('Could not read that picture: ' + err.message, 5000) }
  }
  if (window.CSHOST && window.CSNative && window.CSNative.bin) {                   // inside the VST3/AU plug-in: no real file:// access, the host handed the bytes over as base64
    const b64 = window.CSNative.bin(p)
    if (!b64) { toast('Could not read that picture', 4000); return }
    img.src = 'data:image/*;base64,' + b64
  } else img.src = require('url').pathToFileURL(p).href
}
// An Excel workbook: every sheet becomes a tab and the formulas come with it.  Row 1 is NOT a header row here, so A1 is A1 (formulas keep working exactly as written in Excel).
function importXlsx(p) {
  try {
    const XLSX = require('xlsx'), book = XLSX.readFile(p, { cellFormula: true })
    const taken = new Set(), map = {}
    for (const nm of book.SheetNames) { let n = nm.replace(/[^A-Za-z0-9_]/g, '').slice(0, 12) || 'S'; let k = 1; while (taken.has(n.toLowerCase()) || wb.sheet(n)) n = n.slice(0, 10) + (++k); taken.add(n.toLowerCase()); map[nm] = n }
    const fixRefs = f => { let out = f; for (const nm of book.SheetNames) { out = out.split("'" + nm + "'!").join(map[nm] + '!'); if (nm !== map[nm]) out = out.split(nm + '!').join(map[nm] + '!') } return out }
    let made = [], skipped = 0
    for (const nm of book.SheetNames) {
      const ws = book.Sheets[nm]; if (!ws['!ref']) continue
      const rg = XLSX.utils.decode_range(ws['!ref']), rows = Math.min(10000, rg.e.r + 1), cols = Math.min(1000, rg.e.c + 1)
      const sh = wb.addSheet(map[nm], rows, cols, null), e = sh.engine; e.scale = gScale; e.root = gRoot; e.bpm = bpm
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const cl = ws[XLSX.utils.encode_cell({ r, c })]; if (!cl) continue
        let t = cl.f ? '=' + fixRefs(cl.f) : (cl.v === undefined || cl.v === null ? '' : (typeof cl.v === 'boolean' ? (cl.v ? '1' : '0') : String(cl.v)))
        if (cl.f && (rg.e.r >= 10000 || rg.e.c >= 1000)) skipped++
        e.setCell(r, c, t)
      }
      e.loadedGrid = e.grid.map(r => r.slice()); made.push(sh)
    }
    if (!made.length) return toast('That workbook is empty')
    mixDirty = true; activate(made[0]); toast(`Imported ${made.length} sheet${made.length === 1 ? '' : 's'} as tabs (OFF) with their formulas. Row 1 is data here, so A1 is A1.` + (skipped ? ' (cells beyond 10,000 × 1,000 were left out)' : ''), 7000)
  } catch (err) { toast('Could not read ' + path.basename(p) + ': ' + err.message, 6000) }
}
async function exportXlsx() {
  const r = await ipcRenderer.invoke('save-xlsx-dialog'); if (r.canceled || !r.filePath) return
  try {
    const XLSX = require('xlsx'), book = XLSX.utils.book_new()
    for (const sh of wb.tabs) {
      const e = sh.engine, ws = {}
      for (let rr = 0; rr < e.rows; rr++) for (let c = 0; c < e.cols; c++) {
        const x = e.grid[rr][c], t = e.displayText(rr, c); if (x.t === 'e') continue
        const addr = XLSX.utils.encode_cell({ r: rr, c })
        if (x.t === 'f') { const v = e.displayValue(rr, c); const n = Number(v); ws[addr] = { t: v !== '' && !isNaN(n) ? 'n' : 's', f: t.slice(1), v: v !== '' && !isNaN(n) ? n : v } }
        else if (x.t === 'n' && !isNaN(Number(t))) ws[addr] = { t: 'n', v: Number(t) }
        else ws[addr] = { t: 's', v: t }
      }
      ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, e.rows - 1), c: Math.max(0, e.cols - 1) } })
      XLSX.utils.book_append_sheet(book, ws, sh.name)
    }
    XLSX.writeFile(book, r.filePath); toast('Exported ' + r.filePath + ' (formulas included; the header row is not written, so A1 is A1)', 6000)
  } catch (err) { toast('Could not export: ' + err.message, 6000) }
}
// GEN (ui.js) writes a CSV; it goes into the tab you are on and the tab keeps its settings
// "Melody + rhythm": the rhythm lanes GEN computed from the melody arrive as a second tab next to the melody (OFF, like every new tab)
window.cellseqAddGeneratedTab = function (file) {
  const src = active; if (!src || src.isMixer) return
  const t = readTable(file), base = src.name.slice(0, 8) + '_RHY'
  const old = wb.sheet(base); if (old && !old.isMixer) wb.remove(old)
  const sh = wb.addSheet(base, 1, 1, null), e = sh.engine; e.scale = gScale; e.root = gRoot; e.bpm = bpm
  e.load(t.headers, t.rows); e.loadedGrid = e.grid.map(r => r.slice())
  e.colChannel = Array.from({ length: e.cols }, (_, i) => 8 + i)                            // a rhythm sheet on channels 9-16, set per column
  mixDirty = true; paintTabs(); toast('GEN also made ' + sh.name + ': a rhythm sheet computed from the melody — dots are hits, bangs run left to right, each column is a voice on channels 9–16. It is OFF — turn it ON in the mixer.', 8000)
}
window.cellseqLoadGenerated = function (file, opts = {}) {
  const sh = active; if (!sh || sh.isMixer) return
  const t = readTable(file), e = sh.engine
  if (opts.style === 'chords') {                                          // CHORDS: each number picks a chord that fits the key, so any grid sounds right; slow, held, wide
    const L = chordList(e.scale, e.root); if (L.length) t.rows = t.rows.map(r => r.map(x => { if (/^[\/\\;<\[{)(+]/.test(x)) return x; const n = parseInt(x, 10); return Number.isFinite(n) && n > 0 ? L[(n - 1) % L.length].name : '' }))
  }
  e.load(t.headers, t.rows); e.setMasks(sh.colText, sh.rowText)
  if (opts.style === 'chords') { sh.ratioText = '1/4'; sh.ratio = parseRatio('1/4'); e.noteLen = 3; e.octMin = 3; e.octMax = 4; e.polyCap = 8; sh.chordGen = true }
  else if (sh.chordGen) { sh.ratioText = '1'; sh.ratio = 1; e.noteLen = 0; e.octMin = 2; e.octMax = 5; e.polyCap = 2; sh.chordGen = false }
  e.stepSeq = false
  if (opts.style !== 'rhythm' && opts.cols && opts.rows && (e.cols !== opts.cols || e.rows !== opts.rows)) { e.resize(opts.rows, opts.cols); e.setMasks(sh.colText, sh.rowText) }      // GEN uses the same size choices as the Size menu
  e.colChannel = Array.from({ length: Math.min(8, e.cols) }, (_, i) => (opts.style === 'rhythm' ? 8 : 0) + i)      // GEN's 8 columns, set per column: melody on channels 1-8, a rhythm on 9-16 so it never collides with a melody
  if (e.chanLock !== null && e.chanLock !== undefined) { e.colChannel = Array.from({ length: e.cols }, () => e.chanLock); e.midiChannel = e.chanLock; e.multiChannel = false }      // a channel picked on the ribbon stays put: GEN never changes it
  const seed = opts.seed || Math.floor(Math.random() * 900000) + 1
  if (playing) e.start()
  const u = ui(sh); u.sel = { r1: 0, c1: 0, r2: 0, c2: 0 }; u.cur = { r: 0, c: 0 }; u.undo = []; u.redo = []
  syncTabControls(); selectInfo(); dirty(); mixDirty = true
}
async function saveWorkbook(asNew) {
  let p = wbFile
  if (!p || asNew) { const r = await ipcRenderer.invoke('save-wb-dialog'); if (r.canceled || !r.filePath) return; p = r.filePath }
  try { fs.writeFileSync(p, JSON.stringify(wb.toJSON())); wbFile = p; updateTitle(); toast('Saved ' + p) } catch (e) { toast('Could not save: ' + e.message, 5000) }
}
async function exportCSV(sh) {
  if (!sh || sh.isMixer) return
  const r = await ipcRenderer.invoke('save-csv-dialog'); if (r.canceled || !r.filePath) return
  fs.writeFileSync(r.filePath, sh.engine.csvText()); toast('Exported ' + r.filePath)
}
const AUTO_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'CELLSEQ workbook'); let lastAuto = ''          // not in Documents: macOS asks for permission to write there (every time, for an unsigned app)
setInterval(() => {
  try { const j = JSON.stringify(wb.toJSON()); if (j === lastAuto) return; lastAuto = j; fs.mkdirSync(AUTO_DIR, { recursive: true }); fs.writeFileSync(path.join(AUTO_DIR, 'autosave.cellwb'), j) } catch (e) {}
}, 30000)
function restoreAutosave() { const p = path.join(AUTO_DIR, 'autosave.cellwb'); if (!fs.existsSync(p)) return toast('No autosave yet'); openWorkbookFile(p); wbFile = null; updateTitle() }

// drag and drop
let dragDepth = 0
window.addEventListener('dragenter', ev => { ev.preventDefault(); dragDepth++; $('drop').classList.add('on') })
window.addEventListener('dragleave', ev => { ev.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; $('drop').classList.remove('on') } })
window.addEventListener('dragover', ev => ev.preventDefault())
window.addEventListener('drop', ev => { ev.preventDefault(); dragDepth = 0; $('drop').classList.remove('on'); for (const f of ev.dataTransfer.files) openPath(f.path) })
let initDone = false; const pendOpen = []
ipcRenderer.on('open-path', (ev, p) => { if (initDone) openPath(p); else pendOpen.push(p) })

// ═══ start ═══════════════════════════════════════════════════════════════
function init() {
  { const hi = document.getElementById('gloop-help-icon'); if (hi && gloopIconURL) hi.src = gloopIconURL }
  bindControls(); initMidi()
  const sh = wb.addSheet(null, 8, 8, null); sh.engine.scale = gScale; sh.engine.root = gRoot; sh.engine.bpm = bpm
  active = sh; resizeCanvas(); activate(sh); updateLinkStatus()
  try { if (!process.env.CELLSEQ_NOMIDI && localStorage.getItem('cellseq.link') === '1') setLinkWanted(true) } catch (e) {}
  requestAnimationFrame(frame)
  initDone = true; pendOpen.splice(0).forEach(openPath)
}
window.CS = { addPadSheet, writeJourney, journeyIds, zoneMenuItems, zoneSetGate, toggleZone, zoneStartHere, saveFullLogs, addBangLog, Rec, chordMenu, isChordCell, toggleChordList, currentChords, addStepSequencer, addRhythmSheet, req: require, fillDownRight, doFill, withUndo, exportXlsx, importXlsx, wb, get active() { return active }, activate, play, stop, setBpm, editCells, addBlankTab, loadWorkbookObject, closeTab, undo, ui, setZoom, get playing() { return playing }, doPaste, showMenu, columnMenu, rowMenu, plusMenu, fileMenu, sounding, flashes, toast, drawStatic, drawOverlay, renderMixer, startEdit, commitEdit, newWorkbook, Core }
if (!process.env.CELLSEQ_SELFTEST) setTimeout(init, 30)
if (process.env.CELLSEQ_APPTEST) setTimeout(async () => { try { await require(process.env.CELLSEQ_APPTEST)(window.CS) } catch (e) { fs.appendFileSync(process.env.CELLSEQ_APPOUT || '/tmp/cs_apptest_err.txt', 'ERR ' + e.stack + '\n') } }, 700)
