// The stylesheet of index.html, read as it is: selectors by specificity, variables, shorthands.
'use strict'
var __rules = [], __vars = {}
var __byKey = null
function __loadCss(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let order = 0
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = []
    for (const d of m[2].split(';')) { const i = d.indexOf(':'); if (i > 0) decls.push([d.slice(0, i).trim(), d.slice(i + 1).replace(/!important/, '').trim(), /!important/.test(d)]) }
    for (const sel of m[1].split(',')) {
      const s = sel.trim(); if (!s || s.startsWith('@')) continue
      if (s === ':root') { for (const [k, v] of decls) __vars[k] = v; continue }
      const chain = parseSelector(s); let spec = 0; for (const p of chain) spec += (p.id ? 10000 : 0) + (p.cls.length + p.attr.length + p.pseudo.length) * 100 + (p.tag ? 1 : 0)
      __rules.push({ chain, decls, spec, order: order++, before: /::?before/.test(s) })
    }
  }
  __rules.sort((a, b) => a.spec - b.spec || a.order - b.order)
  // index by the last part of each selector, so an element only tries the rules that could match it
  __byKey = new Map(); __rules.forEach((r, i) => { r.i = i; const l = r.chain[r.chain.length - 1], k = l.id ? '#' + l.id : l.cls.length ? '.' + l.cls[0] : l.tag || '*'; if (!__byKey.has(k)) __byKey.set(k, []); __byKey.get(k).push(r) })
}
function rulesFor(el) {
  const out = [], add = k => { const l = __byKey.get(k); if (l) for (const r of l) out.push(r) }
  add('*'); add(el.tag); if (el.id) add('#' + el.id); for (const c of el.cls) add('.' + c)
  return out.sort((a, b) => a.i - b.i)
}
const SIDES = ['Top', 'Right', 'Bottom', 'Left']
function four(v) { const p = v.split(/\s+/); return [p[0], p[1] || p[0], p[2] || p[0], p[3] || p[1] || p[0]] }
function apply(o, k, v) {
  v = v.replace(/var\((--[\w-]+)(?:,[^)]*)?\)/g, (m, n) => __vars[n] || '')
  if (k === 'padding' || k === 'margin') { const f = four(v); SIDES.forEach((s, i) => o[k + s] = f[i]); return }
  if (k === 'inset') { const f = four(v); o.top = f[0]; o.right = f[1]; o.bottom = f[2]; o.left = f[3]; return }
  if (k === 'border' || /^border-(top|right|bottom|left)$/.test(k)) {
    const col = (v.match(/#[0-9a-fA-F]+|rgba?\([^)]*\)|\b(white|black|red)\b/) || [''])[0], w = v === '0' || v === 'none' ? '0' : ((v.match(/([\d.]+)px/) || [0, '1'])[1])
    for (const s of k === 'border' ? SIDES : [k.slice(7)[0].toUpperCase() + k.slice(8)]) { o['bw' + s] = w; if (col) o['bc' + s] = col } return
  }
  if (k === 'border-color') { for (const s of SIDES) o['bc' + s] = v; return }
  if (k === 'border-width') { const f = four(v); SIDES.forEach((s, i) => o['bw' + s] = String(parseFloat(f[i]))); return }
  if (k === 'border-radius') { o.radius = v; return }
  if (k === 'background') { o.backgroundColor = (v.match(/#[0-9a-fA-F]+|rgba?\([^)]*\)|\b(white|none|transparent)\b/) || [''])[0]; return }
  if (k === 'flex') { o.flexGrow = v.split(' ')[0]; return }
  if (k === 'font') { const s = v.match(/([\d.]+)px/); if (s) o.fontSize = s[1] + 'px'; return }
  o[k.replace(/-([a-z])/g, (m, c) => c.toUpperCase())] = v
}
const DEFAULT = { div: 'block', p: 'block', h1: 'block', h2: 'block', h3: 'block', body: 'flex', html: 'block', span: 'inline', b: 'inline', i: 'inline', a: 'inline', label: 'inline', output: 'inline', em: 'inline', code: 'inline', u: 'inline', kbd: 'inline',
  button: 'inline-block', input: 'inline-block', select: 'inline-block', img: 'inline-block', canvas: 'block', option: 'none', optgroup: 'none', head: 'none', meta: 'none', title: 'none', script: 'none', style: 'none', br: 'inline' }
const INHERIT = ['color', 'fontSize', 'fontWeight', 'fontFamily', 'textAlign', 'textTransform', 'letterSpacing', 'whiteSpace', 'lineHeight']
function __computeStyle(el, parent) {
  const o = { display: DEFAULT[el.tag] || 'inline' }; let before = null
  if (el.tag === 'body') o.flexDirection = 'column'
  if (parent) for (const k of INHERIT) if (parent[k] !== undefined) o[k] = parent[k]
  if (el.tag === 'b' || el.tag === 'h2' || el.tag === 'h3') o.fontWeight = '700'
  const imp = []
  for (const r of rulesFor(el)) if (matchChain(el, r.chain)) {
    if (r.before) { before = before || {}; for (const [k, v] of r.decls) apply(before, k, v); continue }
    for (const [k, v, i] of r.decls) if (i) imp.push([k, v]); else apply(o, k, v)
  }
  const own = el.style.__own
  for (const k in own) apply(o, k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), own[k])
  for (const [k, v] of imp) apply(o, k, v)
  if (before && before.content) o.before = before.content.replace(/^['"]|['"]$/g, '')
  return o
}
