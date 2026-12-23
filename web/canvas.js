// The 2D canvas calls the app makes, drawn straight into a texture per canvas element.
'use strict'
let __ctxId = 0
class Gradient { constructor() { this.stops = [] } addColorStop(o, c) { this.stops.push([o, c]) } get mid() { return this.stops.length ? this.stops[Math.floor(this.stops.length / 2)][1] : '#000' } }
class Ctx2D {
  constructor(canvas) { this.canvas = canvas; this.id = ++__ctxId; this.stack = []; this.path = []; this.resized() }
  resized() { this.s = { m: [1, 0, 0, 1, 0, 0], fill: '#000', stroke: '#000', lw: 1, alpha: 1, font: '10px sans-serif', align: 'start', base: 'alphabetic', dash: [], clips: 0, smooth: true }; this.stack = []; this.path = []; __n.target(this.id, Math.max(1, this.canvas.width), Math.max(1, this.canvas.height)); __n.wipe(); __n.target(0); this.px = null }
  get fillStyle() { return this.s.fill } set fillStyle(v) { this.s.fill = v }
  get strokeStyle() { return this.s.stroke } set strokeStyle(v) { this.s.stroke = v }
  get lineWidth() { return this.s.lw } set lineWidth(v) { this.s.lw = v }
  get globalAlpha() { return this.s.alpha } set globalAlpha(v) { this.s.alpha = v }
  get font() { return this.s.font } set font(v) { this.s.font = v }
  get textAlign() { return this.s.align } set textAlign(v) { this.s.align = v }
  get textBaseline() { return this.s.base } set textBaseline(v) { this.s.base = v }
  set lineCap(v) {} set lineJoin(v) {} set lineDashOffset(v) { this.s.dashOff = v } set imageSmoothingEnabled(v) {} set imageSmoothingQuality(v) {}
  setLineDash(d) { this.s.dash = d.slice() }
  save() { this.stack.push(Object.assign({}, this.s, { m: this.s.m.slice(), clips: 0 })) ; this.stack[this.stack.length - 1].parentClips = this.s.clips }
  restore() { const p = this.stack.pop(); if (!p) return; if (this.s.clips) { __n.target(this.id); for (let i = 0; i < this.s.clips; i++) __n.unclip(); __n.target(0) } const c = p.parentClips || 0; this.s = p; this.s.clips = c }
  setTransform(a, b, c, d, e, f) { this.s.m = [a, b, c, d, e, f] }
  translate(x, y) { const m = this.s.m; m[4] += m[0] * x + m[2] * y; m[5] += m[1] * x + m[3] * y }
  scale(x, y) { const m = this.s.m; m[0] *= x; m[1] *= x; m[2] *= y; m[3] *= y }
  rotate(a) { const m = this.s.m, c = Math.cos(a), s = Math.sin(a), [p, q, r, t] = m; m[0] = p * c + r * s; m[1] = q * c + t * s; m[2] = -p * s + r * c; m[3] = -q * s + t * c }
  T(x, y) { const m = this.s.m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] }
  k() { const m = this.s.m; return Math.hypot(m[0], m[1]) }
  col(st) { return fade(color(st instanceof Gradient ? st.mid : st), this.s.alpha) }
  into(f) { __n.target(this.id); f(); __n.target(0); __needPaint = true }
  quad(x, y, w, h, c) { if (!(c & 255)) return; const m = this.s.m; if (!m[1] && !m[2]) { let X = m[0] * x + m[4], Y = m[3] * y + m[5], W = m[0] * w, H = m[3] * h; if (W < 0) { X += W; W = -W } if (H < 0) { Y += H; H = -H } this.into(() => __n.rect(X, Y, W, H, c)) } else this.into(() => __n.poly([...this.T(x, y), ...this.T(x + w, y), ...this.T(x + w, y + h), ...this.T(x, y + h)], c)) }
  fillRect(x, y, w, h) { this.quad(x, y, w, h, this.col(this.s.fill)) }
  clearRect(x, y, w, h) { const p = this.T(x, y), q = this.T(x + w, y + h); this.into(() => __n.clear(p[0], p[1], q[0] - p[0], q[1] - p[1])) }
  strokeRect(x, y, w, h) { const save = this.path; this.path = []; this.rect(x, y, w, h); this.stroke(); this.path = save }
  beginPath() { this.path = [] }
  cur() { return this.path[this.path.length - 1] }
  moveTo(x, y) { this.path.push({ p: [this.T(x, y)], closed: false }) }
  lineTo(x, y) { if (!this.cur()) return this.moveTo(x, y); this.cur().p.push(this.T(x, y)) }
  closePath() { if (this.cur()) { this.cur().closed = true; const f = this.cur().p[0]; this.path.push({ p: [f], closed: false }) } }
  rect(x, y, w, h) { this.path.push({ p: [this.T(x, y), this.T(x + w, y), this.T(x + w, y + h), this.T(x, y + h)], closed: true }); this.path.push({ p: [this.T(x, y)], closed: false }) }
  quadraticCurveTo(cx, cy, x, y) { const sub = this.cur(); if (!sub) return this.moveTo(x, y); const a = sub.p[sub.p.length - 1], c = this.T(cx, cy), b = this.T(x, y); for (let i = 1; i <= 8; i++) { const t = i / 8, u = 1 - t; sub.p.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]) } }
  arc(x, y, r, a0, a1, ccw) { this.ellipse(x, y, r, r, 0, a0, a1, ccw) }
  ellipse(x, y, rx, ry, rot, a0, a1, ccw) {
    let d = a1 - a0; if (ccw) { while (d > 0) d -= Math.PI * 2 } else { while (d < 0) d += Math.PI * 2 } if (Math.abs(a1 - a0) >= Math.PI * 2) d = Math.PI * 2 * (ccw ? -1 : 1)
    const n = Math.max(6, Math.min(40, Math.ceil(Math.abs(d) * Math.sqrt(Math.max(rx, ry) * this.k()) * 1.2))), cr = Math.cos(rot), sr = Math.sin(rot)
    for (let i = 0; i <= n; i++) { const a = a0 + d * i / n, px0 = Math.cos(a) * rx, py0 = Math.sin(a) * ry, X = x + px0 * cr - py0 * sr, Y = y + px0 * sr + py0 * cr; if (i === 0 && (!this.cur() || this.cur().closed)) this.moveTo(X, Y); else this.lineTo(X, Y) }
  }
  fill() { const c = this.col(this.s.fill); if (!(c & 255)) return; this.into(() => { for (const s of this.path) if (s.p.length > 2) __n.poly(s.p.flat(), c) }) }
  stroke() {
    const c = this.col(this.s.stroke); if (!(c & 255)) return
    const w = this.s.lw * this.k(), dash = this.s.dash.map(v => v * this.k())
    this.into(() => { for (const s of this.path) { if (s.p.length < 2) continue; const p = s.closed ? s.p.concat([s.p[0]]) : s.p; let on = true, left = dash.length ? dash[0] : Infinity, di = 0
      for (let i = 1; i < p.length; i++) { let [x0, y0] = p[i - 1]; const [x1, y1] = p[i]; let len = Math.hypot(x1 - x0, y1 - y0); if (!len) continue; const ux = (x1 - x0) / len, uy = (y1 - y0) / len
        while (len > 0.001) { const step = Math.min(len, left), x2 = x0 + ux * step, y2 = y0 + uy * step; if (on) __n.line(x0, y0, x2, y2, w, c); x0 = x2; y0 = y2; len -= step; left -= step; if (left <= 0.001 && dash.length) { di = (di + 1) % dash.length; left = dash[di] || 1; on = !on } } } } })
  }
  clip() { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const s of this.path) if (s.p.length > 2) for (const [x, y] of s.p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) } if (x1 < x0) return; this.s.clips++; this.into(() => __n.clip(x0, y0, x1 - x0, y1 - y0)) }
  parsedFont() { let f = this._f && this._fs === this.s.font ? this._f : null; if (!f) { const m = this.s.font.match(/([\d.]+)px/), bold = /\b(bold|[6-9]00)\b/.test(this.s.font), mono = /mono|menlo/i.test(this.s.font); f = this._f = { size: m ? +m[1] : 10, face: (mono ? 2 : 0) + (bold ? 1 : 0) }; this._fs = this.s.font } return f }
  measureText(t) { const f = this.parsedFont(); return { width: textW(String(t), f.face, f.size) } }
  fillText(t, x, y) {
    t = String(t); const f = this.parsedFont(), c = this.col(this.s.fill); if (!(c & 255) || !t) return
    const w = textW(t, f.face, f.size); if (this.s.align === 'center') x -= w / 2; else if (this.s.align === 'right' || this.s.align === 'end') x -= w
    const by = this.s.base === 'middle' ? y + f.size * 0.34 : this.s.base === 'top' ? y + f.size * 0.8 : y
    const p = this.T(x, by); this.into(() => __n.text(p[0], p[1], t, f.face, f.size * this.k(), c, 0))
  }
  createLinearGradient() { return new Gradient() }
  createRadialGradient() { return new Gradient() }
  // picture mode: shrink the photo to one pixel per cell, then read the pixels back
  drawImage(img, x, y, w, h) { this.px = __n.imageSample(img.__path, w, h) }
  getImageData(x, y, w, h) { return { data: new Uint8Array(this.px || new ArrayBuffer(w * h * 4)), width: w, height: h } }
}
