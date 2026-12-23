'use strict'
// Standard MIDI File writer for a recorded take (line-for-line twin of MidiFile.swift: the two must write identical bytes).
// Everything is counted in the engine's own ticks ("frames"): a frame is 1/fpb of a beat, 960 pulses per quarter note (960 divides every fpb the plugin offers).
const PPQ = 960
const vlq = v => { let n = Math.max(0, v | 0); const out = [n & 0x7F]; n >>>= 7; while (n > 0) { out.unshift((n & 0x7F) | 0x80); n >>>= 7 } return out }
const be32 = v => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
const be16 = v => [(v >>> 8) & 255, v & 255]
const chunk = (tag, body) => [...Buffer.from(tag, 'latin1'), ...be32(body.length), ...body]
function pulse(frame, fpb) {
  const segs = (fpb && fpb.length ? fpb.slice() : [[0, 4]]).sort((a, b) => a[0] - b[0])
  let p = 0
  for (let s = 0; s < segs.length; s++) {
    const start = segs[s][0], per = Math.floor(PPQ / Math.max(1, segs[s][1])), end = s + 1 < segs.length ? segs[s + 1][0] : Infinity
    if (frame <= end) return Math.round(p + Math.max(0, frame - start) * per)           // a ratchet's later hits sit at fractions of a frame
    p += (end - start) * per
  }
  return p
}
function trackBytes(name, items, endPulse) {
  const nm = [...Buffer.from(name, 'utf8')]
  let body = [0x00, 0xFF, 0x03, ...vlq(nm.length), ...nm], last = 0
  const sorted = items.map((it, i) => ({ ...it, i })).sort((a, b) => a.pulse - b.pulse || a.order - b.order || a.i - b.i)
  for (const it of sorted) { body = body.concat(vlq(it.pulse - last), it.bytes); last = it.pulse }
  body = body.concat(vlq(Math.max(0, endPulse - last)), [0xFF, 0x2F, 0x00])
  return chunk('MTrk', body)
}
// events: [{frame, ch, note, vel, on}], fpb: [[startFrame, framesPerBeat]], tempo: [[frame, bpm]]  ->  { channels: [{ch, data: Buffer}], all: Buffer }
function build(events, fpb, tempo, endFrame, title) {
  const tempos = (tempo && tempo.length ? tempo.slice() : [[0, 120]]).sort((a, b) => a[0] - b[0])
  const meta = [{ pulse: 0, order: -2, bytes: [0xFF, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08] }]
  for (const [f, bpm] of tempos) { const us = Math.round(60000000 / Math.max(1, bpm)); meta.push({ pulse: pulse(f, fpb), order: -1, bytes: [0xFF, 0x51, 0x03, (us >>> 16) & 255, (us >>> 8) & 255, us & 255] }) }
  let lastPulse = pulse(Math.max(0, endFrame), fpb)
  const byCh = new Map()
  for (const e of events) {
    const p = pulse(e.frame, fpb); lastPulse = Math.max(lastPulse, p)
    const ch = Math.max(0, Math.min(15, e.ch)), note = Math.max(0, Math.min(127, e.note))
    if (!byCh.has(ch)) byCh.set(ch, [])
    byCh.get(ch).push({ pulse: p, order: e.on ? 1 : 0, bytes: e.on ? [0x90 | ch, note, Math.max(1, Math.min(127, e.vel))] : [0x80 | ch, note, 64] })
  }
  const bar = PPQ * 4, endPulse = Math.max(1, Math.floor((lastPulse + bar - 1) / bar)) * bar
  const chans = [], tracks = [trackBytes(title, meta, endPulse)]
  for (const ch of [...byCh.keys()].sort((a, b) => a - b)) {
    const notes = byCh.get(ch)
    chans.push({ ch, data: Buffer.from([...chunk('MThd', [...be16(0), ...be16(1), ...be16(PPQ)]), ...trackBytes(`${title} ch${ch + 1}`, meta.concat(notes), endPulse)]) })
    tracks.push(trackBytes(`ch${ch + 1}`, notes, endPulse))
  }
  return { channels: chans, all: Buffer.from([...chunk('MThd', [...be16(1), ...be16(tracks.length), ...be16(PPQ)]), ...tracks.flat()]) }
}
module.exports = { build, PPQ }
