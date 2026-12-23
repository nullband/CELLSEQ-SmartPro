// Box layout and painting for what the stylesheet uses: flex (row / column, wrap, gap), block with inline text, grid, absolute / fixed, scrolling.
// All sizes are CSS pixels; PIXEL turns them into screen pixels when painted.
'use strict'
const VW = 960, VH = 540, PIXEL = 4 / 3
const px = (v, rel) => { if (v === undefined || v === null || v === '' || v === 'auto' || v === 'none') return null; const s = String(v); if (s.endsWith('%')) return rel === undefined || rel === null ? null : parseFloat(s) / 100 * rel; if (s.endsWith('vh')) return parseFloat(s) / 100 * VH; if (s.endsWith('vw')) return parseFloat(s) / 100 * VW; if (s.startsWith('min(')) return Math.min(...s.slice(4, -1).split(',').map(x => px(x.trim(), rel))); const n = parseFloat(s); return isNaN(n) ? null : n }
const n0 = v => px(v) || 0
function faceOf(st) { const mono = /mono|menlo/i.test(st.fontFamily || ''); return (mono ? 2 : 0) + ((+st.fontWeight >= 600 || st.fontWeight === 'bold') ? 1 : 0) }
const fsize = st => px(st.fontSize) || 14
const WIDTHS = new Map()
function textW(s, face, size, spacing) { const k = face + '|' + size + '|' + s; let w = WIDTHS.get(k); if (w === undefined) { w = __n.width(s, face, size); if (WIDTHS.size > 4000) WIDTHS.clear(); WIDTHS.set(k, w) } return w + (spacing || 0) * s.length }
const lineH = st => st.lineHeight ? (st.lineHeight.endsWith('px') ? px(st.lineHeight) : parseFloat(st.lineHeight) * fsize(st)) : Math.round(fsize(st) * 1.3)
const upper = (s, st) => st.textTransform === 'uppercase' ? s.toUpperCase() : s
const pad = st => ({ t: n0(st.paddingTop) + n0(st.bwTop), r: n0(st.paddingRight) + n0(st.bwRight), b: n0(st.paddingBottom) + n0(st.bwBottom), l: n0(st.paddingLeft) + n0(st.bwLeft) })
const mar = st => ({ t: n0(st.marginTop), r: n0(st.marginRight), b: n0(st.marginBottom), l: n0(st.marginLeft), la: st.marginLeft === 'auto' })
const positioned = st => st.position === 'absolute' || st.position === 'fixed'

function style(el, parent) { const st = __restyle || !el.st ? __computeStyle(el, parent) : el.st; el.st = st; for (const c of el.childNodes) if (c instanceof Element) { if (st.display === 'none') continue; style(c, st) } return st }
const kids = el => el.childNodes.filter(c => c instanceof Text ? c.text.trim() !== '' || el.st.display === 'inline' : c.st && c.st.display !== 'none' && !positioned(c.st))
const isInlineFlow = el => { const k = el.childNodes.filter(c => c instanceof Text ? c.text.trim() !== '' : c.st.display !== 'none' && !positioned(c.st)); return k.length > 0 && k.every(c => c instanceof Text || c.st.display === 'inline') }

// preferred (one line) width of an element's border box
function prefW(el) {
  const st = el.st
  if (el instanceof Text) return 0
  const P = pad(st), edge = P.l + P.r
  const ex = st.width && !st.width.endsWith('%') ? px(st.width) : null
  if (ex !== null) return ex
  let w = 0
  const face = faceOf(st), size = fsize(st), sp = n0(st.letterSpacing)
  if (el.tag === 'input') w = el.type === 'checkbox' ? 14 : el.type === 'range' ? 120 : 140
  else if (el.tag === 'select') w = Math.max(0, ...el.options.map(o => textW(o.textContent, face, size))) + 20 + edge
  else if (el.tag === 'canvas') w = el.width / PIXEL
  else if (el.tag === 'img') w = n0(el.attrs.width) || 16
  else if (isInlineFlow(el) && st.display !== 'grid' && !st.display.includes('flex')) { w = inlineRuns(el).reduce((a, r) => a + (r.gap || textW(r.text, r.face, r.size, r.sp)), 0) + edge }
  else {
    const k = kids(el), gap = n0(st.gap)
    const widths = k.map(c => c instanceof Text ? textW(upper(c.text.trim(), st), face, size, sp) : prefW(c) + mar(c.st).l + mar(c.st).r)
    if (st.display.includes('flex') && st.flexDirection !== 'column') w = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, k.length - 1)
    else if (st.display === 'grid') { const cols = gridCols(st, 0); w = cols.reduce((a, b) => a + b, 0) + gap * (cols.length - 1) }
    else if (k.every(c => c instanceof Element && c.st.display === 'inline-block')) w = widths.reduce((a, b) => a + b + 4, 0)
    else w = Math.max(0, ...widths)
    w += edge
  }
  if (st.before) w += textW(st.before, face, size) + n0(st.marginRight)
  const mn = px(st.minWidth), mx = px(st.maxWidth); if (mn !== null) w = Math.max(w, mn); if (mx !== null) w = Math.min(w, mx)
  return Math.ceil(w)
}
const gap = (w, el) => ({ gap: w, text: '', st: el.st, face: 0, size: 12, sp: 0, el })      // the margin of a piece of inline text
function inlineRuns(el) {
  const out = []
  const walk = (e, st) => { for (const c of e.childNodes) { if (c instanceof Text) out.push({ text: upper(c.text, st), st, face: faceOf(st), size: fsize(st), sp: n0(st.letterSpacing), el: e }); else if (c.st && c.st.display !== 'none' && !positioned(c.st)) { if (c.tag === 'br') out.push({ br: true, text: '', st, face: 0, size: 12, sp: 0, el: c }); else { const m = mar(c.st); if (m.l) out.push(gap(m.l, c)); walk(c, c.st); if (m.r) out.push(gap(m.r, c)) } } } }
  walk(el, el.st); return out
}
function gridCols(st, W) {
  const t = st.gridTemplateColumns || '1fr', rep = t.match(/repeat\((\d+),\s*([^)]+)\)/), parts = rep ? Array(+rep[1]).fill(rep[2].includes('minmax') ? '1fr' : rep[2]) : t.split(/\s+/)
  const gap = n0(st.gap), fixed = parts.reduce((a, p) => a + (p.endsWith('px') ? parseFloat(p) : 0), 0), frs = parts.filter(p => p.endsWith('fr')).length
  return parts.map(p => p.endsWith('px') ? parseFloat(p) : Math.max(0, (W - fixed - gap * (parts.length - 1)) / (frs || 1)))
}

// place el's border box at x, y with width w; h is forced or null. Returns the height.
function place(el, x, y, w, h) {
  const st = el.st, P = pad(st), cx = x + P.l, cw = Math.max(0, w - P.l - P.r)
  el.box = { x, y, w, h: 0 }; el.lines = null
  let ex = h !== null ? h : px(st.height, null)
  const innerH = ex !== null ? Math.max(0, ex - P.t - P.b) : null
  const scroll = st.overflow === 'auto' || st.overflowY === 'auto' || st.overflow === 'scroll'
  let cy = y + P.t - (scroll ? el.scrollTop : 0), used = 0
  const gap = n0(st.gap)
  if (el.tag === 'input' || el.tag === 'select' || el.tag === 'canvas' || el.tag === 'img') used = el.tag === 'canvas' ? el.height / PIXEL : el.tag === 'img' ? (n0(el.attrs.height) || 16) : lineH(st)
  else if (isInlineFlow(el) && !st.display.includes('flex') && st.display !== 'grid') {
    const lh = lineH(st), lines = []; let line = [], lw = 0
    const flush = () => { lines.push({ parts: line, w: lw }); line = []; lw = 0 }
    for (const r of inlineRuns(el)) {
      if (r.br) { flush(); continue }
      if (r.gap) { lw += r.gap; continue }
      const words = st.whiteSpace === 'nowrap' || st.whiteSpace === 'pre' ? [r.text] : r.text.split(/(?<= )/)
      for (const word of words) { const ww = textW(word, r.face, r.size, r.sp); if (lw + textW(word.trimEnd(), r.face, r.size, r.sp) > cw + 0.5 && line.length) flush(); if (!line.length && word.trim() === '') continue; line.push({ text: word, r, x: lw, w: ww }); lw += ww }
    }
    if (line.length) flush()
    el.lines = { lines, lh, x: cx, y: cy, w: cw }; used = lines.length * lh
  } else if (st.display === 'grid') {
    const cols = gridCols(st, cw); let col = 0, rowY = cy, rowH = 0, rowItems = []
    const endRow = () => { for (const [c] of rowItems) if (st.alignItems === 'center') shift(c, 0, (rowH - c.box.h) / 2); rowItems = []; rowY += rowH + gap; rowH = 0; col = 0 }
    for (const c of kids(el)) {
      if (c instanceof Text) continue
      const span = c.st.gridColumn ? +(c.st.gridColumn.match(/span (\d+)/) || [0, 1])[1] : 1
      if (col + span > cols.length) endRow()
      let X = cx; for (let i = 0; i < col; i++) X += cols[i] + gap
      let W = 0; for (let i = col; i < col + span; i++) W += cols[i] + (i > col ? gap : 0)
      const kw = c.tag === 'button' || c.st.display === 'inline-block' ? Math.min(W, prefW(c)) : (px(c.st.width) !== null ? px(c.st.width) : W)
      const ch = place(c, X, rowY, kw, null); rowH = Math.max(rowH, ch); rowItems.push([c]); col += span
    }
    if (rowItems.length) endRow()
    used = Math.max(0, rowY - gap - cy)
  } else if (st.display.includes('flex') && st.flexDirection !== 'column') {
    const wrap = st.flexWrap === 'wrap', items = kids(el).map(c => c instanceof Text ? { text: true, c, w: textW(upper(c.text.trim(), st), faceOf(st), fsize(st), n0(st.letterSpacing)), m: { t: 0, r: 0, b: 0, l: 0 }, g: 0 } : { c, w: +c.st.flexGrow ? Math.max(0, n0(c.st.minWidth)) : (px(c.st.width, cw) !== null ? px(c.st.width, cw) : prefW(c)), m: mar(c.st), g: +c.st.flexGrow || 0 })
    const lines = []; let line = [], lw = 0
    for (const it of items) { const need = it.w + it.m.l + it.m.r; if (wrap && line.length && lw + gap + need > cw + 0.5) { lines.push(line); line = []; lw = 0 } lw += (line.length ? gap : 0) + need; line.push(it) }
    if (line.length) lines.push(line)
    let ly = cy
    for (const l of lines) {
      let total = l.reduce((a, it) => a + it.w + it.m.l + it.m.r, 0) + gap * (l.length - 1), free = cw - total
      const grow = l.reduce((a, it) => a + it.g, 0), autos = l.filter(it => it.m.la).length
      if (free > 0 && grow) { for (const it of l) it.w += free * it.g / grow; free = 0 }
      if (free < 0) { const sh = l.filter(it => !it.text && it.c.st.flexShrink !== '0'), tot = sh.reduce((a, it) => a + it.w, 0); if (tot > 0) for (const it of sh) it.w = Math.max(n0(it.c.st.minWidth), it.w + free * it.w / tot) }
      let X = cx, between = gap
      if (free > 0 && !autos) { if (st.justifyContent === 'space-between' && l.length > 1) between += free / (l.length - 1); else if (st.justifyContent === 'center') X += free / 2; else if (st.justifyContent === 'flex-end') X += free }
      let lh = 0
      for (const it of l) { if (it.m.la && free > 0) X += free / autos; X += it.m.l; it.x = X; X += it.w + it.m.r + between; it.h = it.text ? lineH(st) : place(it.c, it.x, ly + it.m.t, it.w, px(it.c.st.height, innerH)); lh = Math.max(lh, it.h + it.m.t + it.m.b) }
      if (lines.length === 1 && innerH !== null) lh = innerH
      for (const it of l) {
        const al = it.text ? (st.alignItems || 'stretch') : (it.c.st.alignSelf || st.alignItems || 'stretch'), off = al === 'center' ? (lh - it.h - it.m.t - it.m.b) / 2 : al === 'flex-end' ? lh - it.h - it.m.b - it.m.t : 0
        if (it.text) it.c.tbox = { x: it.x, y: ly + off, w: it.w, h: it.h }
        else if (al === 'stretch' && px(it.c.st.height, innerH) === null && it.h < lh - it.m.t - it.m.b - 0.5) place(it.c, it.x, ly + it.m.t, it.w, lh - it.m.t - it.m.b)
        else if (off) shift(it.c, 0, off)
      }
      ly += lh + gap
    }
    used = Math.max(0, ly - gap - cy)
  } else {
    // column flex and block: stacked
    const col = st.display.includes('flex'), list = kids(el), items = []
    let fixed = 0, grow = 0
    for (const c of list) {
      if (c instanceof Text) { items.push({ c, text: true, h: lineH(st) }); fixed += lineH(st); continue }
      const m = mar(c.st), g = col ? +c.st.flexGrow || 0 : 0, inline = c.st.display.startsWith('inline')
      let kw = px(c.st.width, cw); if (kw === null) kw = inline || (col && st.alignItems === 'center') ? Math.min(cw, prefW(c)) : cw - m.l - m.r
      const mx = px(c.st.maxWidth, cw); if (mx !== null) kw = Math.min(kw, mx)
      const it = { c, m, g, w: kw, inline }; items.push(it)
      if (g) grow += g; else { it.h = place(c, cx + m.l, cy, kw, px(c.st.height, innerH)); fixed += it.h + m.t + m.b }
    }
    const rest = innerH !== null ? Math.max(0, innerH - fixed - (col ? gap * Math.max(0, items.length - 1) : 0)) : 0
    let Y = cy, ix = cx, ih = 0
    for (const it of items) {
      if (it.text) { it.c.tbox = { x: cx, y: Y, w: cw, h: it.h }; Y += it.h; continue }
      if (it.g) it.h = place(it.c, cx + it.m.l, Y + it.m.t, it.w, innerH !== null ? rest * it.g / grow : null)
      if (!col && it.inline) { if (ix > cx && ix + it.w > cx + cw) { Y += ih; ix = cx; ih = 0 } shift(it.c, ix + it.m.l - it.c.box.x, Y + it.m.t - it.c.box.y); ix += it.w + it.m.l + it.m.r + 3; ih = Math.max(ih, it.h + it.m.t + it.m.b); continue }
      if (ih) { Y += ih; ih = 0; ix = cx }
      shift(it.c, cx + it.m.l - it.c.box.x, Y + it.m.t - it.c.box.y); Y += it.h + it.m.t + it.m.b + (col ? gap : 0)
    }
    used = Y + ih - cy - (col && items.length ? gap : 0)
  }
  let H = ex !== null ? ex : used + P.t + P.b
  const mn = px(st.minHeight), mx = px(st.maxHeight); if (mn !== null) H = Math.max(H, mn); if (mx !== null) H = Math.min(H, mx)
  el.box.h = H; el.contentH = used + P.t + P.b
  if (scroll) el.scrollTop = Math.max(0, Math.min(el.scrollTop, el.contentH - H))
  // positioned children
  for (const c of el.childNodes) if (c instanceof Element && c.st && c.st.display !== 'none' && positioned(c.st)) placeAbs(c, c.st.position === 'fixed' ? { x: 0, y: 0, w: VW, h: H0 } : el.box)
  return H
}
const H0 = VH
function placeAbs(c, B) {
  const s = c.st, l = px(s.left, B.w), r = px(s.right, B.w), t = px(s.top, B.h), b = px(s.bottom, B.h)
  let w = px(s.width, B.w); if (w === null) w = l !== null && r !== null ? B.w - l - r : Math.min(prefW(c), B.w)
  const mn = px(s.minWidth); if (mn !== null) w = Math.max(w, mn); const mx = px(s.maxWidth, B.w); if (mx !== null) w = Math.min(w, mx)
  let h = px(s.height, B.h); if (h === null && t !== null && b !== null) h = B.h - t - b
  let x = l !== null ? l : r !== null ? B.w - r - w : 0
  if (s.marginLeft === 'auto' && s.marginRight === 'auto' && l !== null && r !== null) x = (B.w - w) / 2
  if (/translateX\(-50%\)/.test(s.transform || '')) x -= w / 2
  const H = place(c, B.x + x, B.y + (t !== null ? t : 0), w, h)
  if (t === null && b !== null) shift(c, 0, B.h - b - H)
}
function shift(el, dx, dy) {
  if (!dx && !dy) return
  if (el instanceof Text) { if (el.tbox) { el.tbox.x += dx; el.tbox.y += dy } return }
  el.box.x += dx; el.box.y += dy; if (el.lines) { el.lines.x += dx; el.lines.y += dy }
  for (const c of el.childNodes) if (!(c instanceof Element) || (c.st && c.st.display !== 'none' && c.st.position !== 'fixed')) shift(c, dx, dy)
}

var __laying = false, __restyle = true
function __relayout() {
  if (!__dirty || __laying) return
  __laying = true; __dirty = false; __restyle = __styleDirty; __styleDirty = false
  const root = document.documentElement
  style(root, null); root.box = { x: 0, y: 0, w: VW, h: VH }; place(root, 0, 0, VW, VH)
  __laying = false; __needPaint = true
  if (globalThis.__afterLayout) __afterLayout()
}

// ---------- painting ----------
var __needPaint = true
const COLOR = new Map([['white', 0xffffffff], ['black', 0x000000ff], ['red', 0xff0000ff], ['transparent', 0], ['none', 0]])
function color(s) {
  let c = COLOR.get(s); if (c !== undefined) return c
  s = String(s).trim()
  if (s[0] === '#') { let h = s.slice(1); if (h.length <= 4) h = [...h].map(x => x + x).join(''); if (h.length === 6) h += 'ff'; c = parseInt(h, 16) >>> 0 }
  else { const m = s.match(/rgba?\(([^)]*)\)/); if (!m) c = 0; else { const p = m[1].split(',').map(Number); c = ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | Math.round((p[3] === undefined ? 1 : p[3]) * 255)) >>> 0 } }
  if (isNaN(c)) c = 0; COLOR.set(s, c); return c
}
const fade = (c, a) => a >= 1 ? c : ((c & 0xffffff00) | Math.round((c & 255) * a)) >>> 0
const D = v => v * PIXEL
function rrect(x, y, w, h, r, c) {
  if (!(c & 255) || w <= 0 || h <= 0) return
  if (!r || (Array.isArray(r) && r.every(v => !v))) return __n.rect(D(x), D(y), D(w), D(h), c)
  const R = Array.isArray(r) ? r : [r, r, r, r], pts = []
  const corner = (cx, cy, rad, a0) => { if (!rad) { pts.push(D(cx), D(cy)); return } for (let i = 0; i <= 4; i++) { const a = a0 + i * Math.PI / 8; pts.push(D(cx + Math.cos(a) * rad), D(cy + Math.sin(a) * rad)) } }
  const lim = Math.min(w, h) / 2, q = R.map(v => Math.min(v, lim))
  corner(x + q[0], y + q[0], q[0], Math.PI); corner(x + w - q[1], y + q[1], q[1], -Math.PI / 2); corner(x + w - q[2], y + h - q[2], q[2], 0); corner(x + q[3], y + h - q[3], q[3], Math.PI / 2)
  __n.poly(pts, c)
}
const text = (s, x, y, h, face, size, c, spacing) => { if (s && (c & 255)) __n.text(D(x), D(y + h / 2 + size * 0.34), s, face, D(size), c, D(spacing || 0)) }
function fit(s, face, size, w, sp) { if (textW(s, face, size, sp) <= w + 0.5) return s; while (s.length > 1 && textW(s + '\u2026', face, size, sp) > w) s = s.slice(0, -1); return s + '\u2026' }

function paintEl(el, alpha, later) {
  const st = el.st; if (!st || st.display === 'none') return
  const b = el.box; alpha *= st.opacity !== undefined && st.opacity !== '' ? +st.opacity : 1
  if (alpha <= 0.01) return
  const radius = st.radius ? (() => { const f = four(st.radius).map(n0); return f })() : 0
  const bg = color(st.backgroundColor || 'none')
  if (st.boxShadow) { rrect(b.x - 1, b.y + 2, b.w + 4, b.h + 3, radius, fade(0x00000033, alpha)) }
  const bw = SIDES.map(s => st['bw' + s] ? +st['bw' + s] : 0), bc = SIDES.map(s => color(st['bc' + s] || '#000'))
  const uniform = bw.every(v => v === bw[0]) && bc.every(v => v === bc[0]) && bw[0] > 0
  if (uniform && radius) { rrect(b.x, b.y, b.w, b.h, radius, fade(bc[0], alpha)); rrect(b.x + bw[0], b.y + bw[0], b.w - 2 * bw[0], b.h - 2 * bw[0], radius.map(v => Math.max(0, v - bw[0])), fade(bg & 255 ? bg : 0xffffffff, alpha)) }
  else {
    rrect(b.x, b.y, b.w, b.h, radius, fade(bg, alpha))
    if (bw[0]) rrect(b.x, b.y, b.w, bw[0], 0, fade(bc[0], alpha)); if (bw[2]) rrect(b.x, b.y + b.h - bw[2], b.w, bw[2], 0, fade(bc[2], alpha))
    if (bw[3]) rrect(b.x, b.y, bw[3], b.h, 0, fade(bc[3], alpha)); if (bw[1]) rrect(b.x + b.w - bw[1], b.y, bw[1], b.h, 0, fade(bc[1], alpha))
  }
  const face = faceOf(st), size = fsize(st), col = fade(color(st.color || '#222'), alpha), P = pad(st), sp = n0(st.letterSpacing)
  const clip = st.overflow === 'auto' || st.overflow === 'hidden' || st.overflowY === 'auto' || st.overflowX === 'auto'
  if (clip) __n.clip(D(b.x), D(b.y), D(b.w), D(b.h))
  if (el.tag === 'canvas') { if (el._ctx) __n.blit(el._ctx.id, D(b.x), D(b.y), el.width, el.height) }
  else if (el.tag === 'input') {
    if (el.type === 'range') { const lo = +el.min || 0, hi = +el.max || 100, f = hi > lo ? (+el.value - lo) / (hi - lo) : 0, my = b.y + b.h / 2; rrect(b.x, my - 2, b.w, 4, 2, fade(0xd0d0d0ff, alpha)); rrect(b.x, my - 2, b.w * f, 4, 2, fade(color(st.accentColor || '#1e7145'), alpha)); rrect(b.x + (b.w - 14) * f, my - 7, 14, 14, 7, fade(color(st.accentColor || '#1e7145'), alpha)) }
    else {
      const v = el.value, show = v !== '' ? v : el.placeholder, c = v !== '' ? col : fade(0x999999ff, alpha), inner = b.w - P.l - P.r, s = fit(show, face, size, inner, sp), tw = textW(s, face, size, sp)
      const tx = st.textAlign === 'center' ? b.x + P.l + (inner - tw) / 2 : b.x + P.l
      if (document.activeElement === el && el.selectionEnd > el.selectionStart) rrect(tx, b.y + 3, tw, b.h - 6, 0, 0xb4d5feff)
      text(s, tx, b.y, b.h, face, size, c, sp)
      if (document.activeElement === el) rrect(tx + tw + 1, b.y + 4, 1.5, b.h - 8, 0, 0x222222ff)
    }
  } else if (el.tag === 'select') {
    const o = el.options[el.selectedIndex]; const s = o ? o.textContent : ''
    text(fit(s, face, size, b.w - P.l - 18, sp), b.x + Math.max(5, P.l), b.y, b.h, face, size, col); text('\u25be', b.x + b.w - 14, b.y, b.h, face, size, col)
  } else if (el.lines) {
    const L = el.lines, btn = el.tag === 'button'
    let y = L.y + (btn || st.display === 'inline-block' ? Math.max(0, (b.h - P.t - P.b - L.lines.length * L.lh) / 2) : 0)
    for (const line of L.lines) {
      const align = btn ? 'center' : st.textAlign, off = align === 'center' ? (L.w - line.w) / 2 : align === 'right' ? L.w - line.w : 0
      for (const p of line.parts) { const ps = p.r.st, c = fade(color(ps.color || '#222'), alpha); if (ps !== st && ps.backgroundColor) rrect(L.x + off + p.x, y, p.w, L.lh, 0, fade(color(ps.backgroundColor), alpha)); text(p.text, L.x + off + p.x, y, L.lh, p.r.face, p.r.size, c, p.r.sp) }
      y += L.lh
    }
  }
  if (st.before) text(st.before, b.x + P.l, b.y, b.h, face, size, fade(color('#1e7145'), alpha))
  for (const c of el.childNodes) {
    if (c instanceof Text) { if (!el.lines && c.tbox && c.text.trim() && el.tag !== 'select' && el.tag !== 'input') text(upper(c.text.trim(), st), c.tbox.x, c.tbox.y, c.tbox.h, face, size, col, sp) }
    else if (!el.lines) { if (c.st && c.st.zIndex) later.push([+c.st.zIndex, c, alpha]); else paintEl(c, alpha, later) }
  }
  if (el.lines) for (const c of el.childNodes) if (c instanceof Element && c.st && positioned(c.st)) paintEl(c, alpha, later)
  if (clip) __n.unclip()
}
function __paint() {
  __relayout(); __needPaint = false
  const later = []
  __n.rect(0, 0, D(VW), D(VH), 0xf0f0f0ff)
  paintEl(document.documentElement, 1, later)
  while (later.length) { later.sort((a, b) => a[0] - b[0]); const [, el, a] = later.shift(); paintEl(el, a, later) }
}
// the element under a point, following what is painted on top
function __hit(x, y) {
  __relayout()
  let best = null, bestZ = -1
  const walk = (el, z) => {
    const st = el.st; if (!st || st.display === 'none') return
    if (st.zIndex) z = +st.zIndex
    if (st.pointerEvents === 'none' || (st.opacity !== undefined && +st.opacity === 0)) return
    const b = el.box, inside = x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h
    if (inside && z >= bestZ) { best = el; bestZ = z }
    if (!inside && (st.overflow === 'auto' || st.overflow === 'hidden')) return
    for (const c of el.childNodes) if (c instanceof Element) walk(c, z)
  }
  walk(document.documentElement, 0); return best || document.body
}
