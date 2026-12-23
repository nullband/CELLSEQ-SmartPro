'use strict'
// Pad-sheet GEN: a seeded drum pattern for a Drum Rack pad sheet, as plain cell text (no engine needed). The iPad has the same function in Swift, so a seed gives the same pattern on both.
// o = { seed, pads, busy, steps, glitch, cuts, cols }  ->  { cells[steps][cols], hits, rolls, cuts, pads, steps }
function genPad(o) {
  const cols = o.cols || 16, e = { cols }
  let a = o.seed >>> 0; const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const ri = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1)), pick = l => l[Math.floor(rnd() * l.length)]
  const S = o.steps, P = Math.min(o.pads, e.cols), B = o.busy, scale = S / 16
  const euclid = (k, n, rot) => { const r = Array(n).fill(false); for (let i = 0; i < k; i++) r[(Math.floor(i * n / k) + rot) % n] = true; return r }
  const lanes = []
  const kinds = ['anchor', 'backbeat', 'pulse', 'euclid', 'offbeat', 'sparse', 'burst', 'euclid', 'pulse', 'sparse']
  for (let p = 0; p < P; p++) {
    const kind = p === 0 ? 'anchor' : p === 1 ? 'backbeat' : p === 2 ? 'pulse' : pick(kinds); const lane = Array(S).fill(false)
    if (kind === 'anchor') for (let i = 0; i < S; i += 4) { if (i === 0 || rnd() < 0.85 * Math.min(1, B)) lane[i] = true; if (B > 1 && rnd() < 0.25 * B && i + 3 < S) lane[i + 3] = true }
    else if (kind === 'backbeat') for (let i = 4; i < S; i += 8) { lane[i] = true; if (B > 1 && rnd() < 0.3) lane[Math.min(S - 1, i + ri(1, 3))] = true }
    else if (kind === 'pulse') for (let i = 0; i < S; i += 2) { if (rnd() < 0.8 * Math.min(1.1, B)) lane[i] = true }
    else if (kind === 'offbeat') for (let i = 2; i < S; i += 4) { if (rnd() < 0.8 * Math.min(1.1, B)) lane[i] = true }
    else if (kind === 'euclid') { const n = S >= 16 ? 16 : S, r = euclid(Math.max(2, Math.round(ri(3, 7) * B)), n, ri(0, n - 1)); for (let i = 0; i < S; i++) lane[i] = r[i % n] }
    else if (kind === 'sparse') { const k = Math.max(1, Math.round(ri(1, 3) * B * scale)); for (let i = 0; i < k; i++) lane[ri(0, S - 1)] = true }
    else { const st = ri(Math.floor(S * 0.5), S - 3), k = ri(2, 4); for (let i = 0; i < k && st + i < S; i++) lane[st + i] = true }
    lanes.push(lane)
  }
  const cells = Array.from({ length: S }, () => Array(e.cols).fill(''))
  let hits = 0, rolls = 0, cuts = 0
  const RO = ['/2', '/3', '/4', '/2', '/3-6', '/?', '/4v', '/3v', '/4^', '/2>5']
  lanes.forEach((lane, c) => lane.forEach((h, r) => { if (!h) return; hits++; if (rnd() < o.glitch * 1.1) { cells[r][c] = pick(RO); rolls++ } else cells[r][c] = '.' }))
  let jumps = 0
  const CUT = [';2', ';3', '(2', '(4', '(3x2', '\\3', '\\2-4', '{3', '{4', ')3', ')4', ';4', '(4<', '\\4<']
  for (let c = 0; c < P; c++) for (let r = 2; r < S; r++) if (!cells[r][c] && rnd() < o.cuts * 0.28) { const j = rnd() < 0.05 && jumps < 2 && r > 3; if (j) { cells[r][c] = pick(['<2', '<3', '[2']); jumps++ } else cells[r][c] = pick(CUT); cuts++ }
  return { cells, hits, rolls, cuts, pads: P, steps: S }
}
module.exports = { genPad }
