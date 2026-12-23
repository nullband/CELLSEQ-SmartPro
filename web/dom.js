// A small stand-in for the browser: just what CELLSEQ's index.html, app.js and ui.js use. Document tree, the HTML it writes, events.
'use strict'
var __dirty = true, __styleDirty = true
function __touch() { __dirty = true; __styleDirty = true }
function __touchText() { __dirty = true }
const VOID = { input: 1, br: 1, hr: 1, img: 1, meta: 1, link: 1 }
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', times: '\u00d7', rarr: '\u2192', larr: '\u2190', mdash: '\u2014', ndash: '\u2013', middot: '\u00b7', hellip: '\u2026', frac14: '\u00bc', frac12: '\u00bd' }
const decode = s => s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z0-9]+);/g, (m, e) => e[0] === '#' ? String.fromCodePoint(parseInt(e.slice(e[1] === 'x' ? 2 : 1), e[1] === 'x' ? 16 : 10)) : (ENT[e] !== undefined ? ENT[e] : m))

class Node { constructor() { this.parentNode = null; this.childNodes = [] } get parentElement() { return this.parentNode instanceof Element ? this.parentNode : null }
  remove() { const p = this.parentNode; if (!p) return; const i = p.childNodes.indexOf(this); if (i >= 0) p.childNodes.splice(i, 1); this.parentNode = null; __touch() } }
class Text extends Node { constructor(t) { super(); this.text = String(t) } get textContent() { return this.text } set textContent(v) { if (this.text !== String(v)) { this.text = String(v); __touchText() } } }

function makeStyle(el) {
  const own = {}
  return new Proxy(own, {
    get(o, k) { if (k === 'setProperty') return (n, v) => { o[n] = String(v); __touch() }; if (k === '__own') return o; return o[k] === undefined ? '' : o[k] },
    set(o, k, v) {
      if (k === 'cssText') { for (const d of String(v).split(';')) { const i = d.indexOf(':'); if (i > 0) o[d.slice(0, i).trim().replace(/-([a-z])/g, (m, c) => c.toUpperCase())] = d.slice(i + 1).trim() } __touch(); return true }
      v = String(v); if (o[k] !== v) { if (v === '') delete o[k]; else o[k] = v; __touch() } return true
    } })
}

class Element extends Node {
  constructor(tag) {
    super(); this.tagName = tag.toUpperCase(); this.tag = tag; this.attrs = {}; this.id = ''; this.cls = new Set(); this.style = makeStyle(this); this._ev = {}; this.scrollTop = 0; this.scrollLeft = 0
    this.dataset = new Proxy({}, { set: (o, k, v) => { o[k] = String(v); this.attrs['data-' + k] = String(v); return true } })
    this._value = ''; this.checked = false; this._disabled = false; this.box = { x: 0, y: 0, w: 0, h: 0 }; this.files = []
    this.selectionStart = 0; this.selectionEnd = 0
    const self = this
    this.classList = {
      add: (...c) => { for (const x of c) if (!self.cls.has(x)) { self.cls.add(x); __touch() } },
      remove: (...c) => { for (const x of c) if (self.cls.delete(x)) __touch() },
      contains: c => self.cls.has(c),
      toggle: (c, force) => { const want = force === undefined ? !self.cls.has(c) : !!force; if (want !== self.cls.has(c)) { want ? self.cls.add(c) : self.cls.delete(c); __touch() } return want } }
  }
  get className() { return [...this.cls].join(' ') }
  set className(v) { const next = String(v).split(/\s+/).filter(Boolean); if (next.join(' ') !== this.className) { this.cls = new Set(next); __touch() } }
  setAttribute(k, v) {
    v = String(v); this.attrs[k] = v
    if (k === 'id') this.id = v; else if (k === 'class') this.className = v; else if (k === 'value') this._value = v; else if (k === 'disabled') this._disabled = true; else if (k === 'checked') this.checked = true
    else if (k === 'style') this.style.cssText = v; else if (k.startsWith('data-')) this.dataset[k.slice(5)] = v
    __touch()
  }
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k] }
  get title() { return this.attrs.title || '' } set title(v) { this.attrs.title = String(v) }
  get placeholder() { return this.attrs.placeholder || '' } set placeholder(v) { this.attrs.placeholder = String(v) }
  get type() { return this.attrs.type || (this.tag === 'input' ? 'text' : '') } set type(v) { this.attrs.type = String(v); __touch() }
  get min() { return this.attrs.min || '' } set min(v) { this.attrs.min = String(v) }
  get max() { return this.attrs.max || '' } set max(v) { this.attrs.max = String(v) }
  get step() { return this.attrs.step || '' } set step(v) { this.attrs.step = String(v) }
  get tabIndex() { return +this.attrs.tabindex || 0 } set tabIndex(v) { this.attrs.tabindex = String(v) }
  get disabled() { return this._disabled } set disabled(v) { if (this._disabled !== !!v) { this._disabled = !!v; __touch() } }
  get children() { return this.childNodes.filter(c => c instanceof Element) }
  get options() { return this.querySelectorAll('option') }
  get selectedIndex() { return this.options.findIndex(o => o.value === this.value) }
  set selectedIndex(i) { const o = this.options[i]; if (o) this.value = o.value }
  get value() {
    if (this.tag === 'option') return this.attrs.value !== undefined ? this.attrs.value : this.textContent
    if (this.tag === 'select') { const o = this.options; if (!o.length) return ''; if (o.some(x => x.value === this._value)) return this._value; const d = o.find(x => x.attrs.selected !== undefined); return (d || o[0]).value }
    return this._value
  }
  set value(v) { v = String(v); if (this._value !== v) { this._value = v; this.selectionStart = this.selectionEnd = v.length; __touchText() } }
  get firstChild() { return this.childNodes[0] || null }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null }
  _adopt(n, i) { if (!(n instanceof Node)) n = new Text(n); if (n.parentNode) n.remove(); n.parentNode = this; this.childNodes.splice(i, 0, n); __touch(); return n }
  appendChild(n) { return this._adopt(n, this.childNodes.length) }
  append(...n) { for (const x of n) this.appendChild(x) }
  prepend(...n) { n.reverse().forEach(x => this._adopt(x, 0)) }
  insertBefore(n, ref) { const i = ref ? this.childNodes.indexOf(ref) : -1; return this._adopt(n, i < 0 ? this.childNodes.length : i) }
  after(n) { const p = this.parentNode; if (p) p._adopt(n, p.childNodes.indexOf(this) + 1) }
  before(n) { const p = this.parentNode; if (p) p._adopt(n, p.childNodes.indexOf(this)) }
  replaceWith(n) { const p = this.parentNode; if (!p) return; const i = p.childNodes.indexOf(this); this.remove(); p._adopt(n, i) }
  get textContent() { return this.childNodes.map(c => c.textContent).join('') }
  set textContent(v) {
    v = v === null || v === undefined ? '' : String(v)
    if (this.childNodes.length === 1 && this.childNodes[0] instanceof Text) { this.childNodes[0].textContent = v; return }
    for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; if (v !== '') this.appendChild(new Text(v)); __touch()
  }
  get innerHTML() { return this._html || '' }
  set innerHTML(v) { this._html = String(v); for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; parseInto(this, this._html); __touch() }
  contains(n) { while (n) { if (n === this) return true; n = n.parentNode } return false }
  matches(sel) { return sel.split(',').some(s => matchChain(this, parseSelector(s))) }
  closest(sel) { let n = this; while (n instanceof Element) { if (n.matches(sel)) return n; n = n.parentNode } return null }
  querySelectorAll(sel) { const chains = sel.split(',').map(parseSelector), out = []; const walk = e => { for (const c of e.childNodes) if (c instanceof Element) { if (chains.some(ch => matchChain(c, ch))) out.push(c); walk(c) } }; walk(this); return out }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
  addEventListener(t, f, o) { (this._ev[t] || (this._ev[t] = [])).push({ f, capture: o === true || !!(o && o.capture) }) }
  removeEventListener(t, f) { if (this._ev[t]) this._ev[t] = this._ev[t].filter(x => x.f !== f) }
  dispatchEvent(ev) { return __dispatch(this, ev) }
  getBoundingClientRect() { __relayout(); const b = this.box; return { x: b.x, y: b.y, left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h } }
  get offsetWidth() { __relayout(); return this.box.w } get offsetHeight() { __relayout(); return this.box.h }
  get clientWidth() { __relayout(); return this.box.w } get clientHeight() { __relayout(); return this.box.h }
  focus() { if (document.activeElement === this) return; if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); document.activeElement = this; this._focusValue = this.value; __dispatch(this, { type: 'focus', noBubble: true }); __touch(); if (globalThis.__onFocus) __onFocus(this) }
  blur() { if (document.activeElement !== this) return; document.activeElement = document.body; if ((this.tag === 'input') && this.value !== this._focusValue) __dispatch(this, { type: 'change' }); __dispatch(this, { type: 'blur', noBubble: true }); __touch() }
  select() { this.selectionStart = 0; this.selectionEnd = this.value.length }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b }
  click() { __dispatch(this, { type: 'click', button: 0 }) }
  scrollIntoView() {}
  getContext() { return this._ctx || (this._ctx = new Ctx2D(this)) }
  get width() { return this._w === undefined ? 300 : this._w } set width(v) { this._w = Math.floor(v); if (this._ctx) this._ctx.resized() }
  get height() { return this._h === undefined ? 150 : this._h } set height(v) { this._h = Math.floor(v); if (this._ctx) this._ctx.resized() }
  toDataURL() { return '' }
}

// selectors: tag, #id, .class, [data-x="y"], :hover / :active / :focus, descendants
const SELCACHE = new Map()
function parseSelector(s) {
  let c = SELCACHE.get(s); if (c) return c
  c = s.trim().split(/\s+/).map(part => {
    const p = { tag: null, id: null, cls: [], attr: [], pseudo: [] }
    for (const m of part.matchAll(/::?([a-z-]+)(?:\(([^)]*)\))?|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="?([^"\]]*)"?)?\]|([a-zA-Z][\w-]*|\*)/g)) {
      if (m[1]) p.pseudo.push(m[1]); else if (m[3]) p.id = m[3]; else if (m[4]) p.cls.push(m[4]); else if (m[5]) p.attr.push([m[5], m[6]]); else if (m[7] && m[7] !== '*') p.tag = m[7]
    }
    return p
  })
  SELCACHE.set(s, c); return c
}
var __hover = null, __active = null
function matchOne(e, p) {
  if (p.tag && e.tag !== p.tag) return false
  if (p.id && e.id !== p.id) return false
  for (const c of p.cls) if (!e.cls.has(c)) return false
  for (const [k, v] of p.attr) if (v === undefined ? e.attrs[k] === undefined : e.attrs[k] !== v) return false
  for (const s of p.pseudo) {
    if (s === 'hover') { if (!__hover || !e.contains(__hover)) return false }
    else if (s === 'focus') { if (document.activeElement !== e) return false }
    else if (s === 'active') { if (__active !== e) return false }
    else if (s === 'first-child') { if (!e.parentNode || e.parentNode.children[0] !== e) return false }
    else if (s === 'last-child') { if (!e.parentNode || e.parentNode.children[e.parentNode.children.length - 1] !== e) return false }
    else if (s !== 'before') return false
  }
  return true
}
function matchChain(e, chain) {
  if (!matchOne(e, chain[chain.length - 1])) return false
  let i = chain.length - 2, n = e.parentNode
  while (i >= 0 && n instanceof Element) { if (matchOne(n, chain[i])) i--; n = n.parentNode }
  return i < 0
}

function parseInto(root, html) {
  const stack = [root]; const re = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)|(<)/g
  let m
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1]
    if (m[1]) { const t = m[1].toLowerCase(); for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === t) { stack.length = i; break } }
    else if (m[2]) {
      const tag = m[2].toLowerCase()
      if (tag === 'style' || tag === 'script') { const end = html.indexOf('</' + tag, re.lastIndex); if (tag === 'style') __css += html.slice(re.lastIndex, end); re.lastIndex = html.indexOf('>', end) + 1; continue }
      const el = new Element(tag)
      for (const a of m[3].matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) el.setAttribute(a[1], decode(a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : ''))
      top.appendChild(el); if (!VOID[tag] && !m[4]) stack.push(el)
    } else if (m[5] || m[6]) { const t = decode((m[5] || m[6]).replace(/[ \t\r\n]+/g, ' ')); if (t !== ' ' || (top.childNodes.length && !['div', 'body', 'html', 'select'].includes(top.tag))) top.appendChild(new Text(t)) }
  }
}
var __css = ''

// events
const winEv = {}
function __dispatch(target, init) {
  const ev = Object.assign({ target, currentTarget: null, clientX: 0, clientY: 0, button: 0, key: '', code: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, deltaX: 0, deltaY: 0, detail: 1, defaultPrevented: false, _stop: false,
    preventDefault() { this.defaultPrevented = true }, stopPropagation() { this._stop = true } }, init)
  const path = []; for (let n = target; n; n = n.parentNode) if (n instanceof Element) path.push(n)
  path.push(document, window)
  const run = (node, capture) => { const l = node === window ? winEv[ev.type] : node._ev && node._ev[ev.type]; if (!l) return; ev.currentTarget = node; for (const x of l.slice()) if (capture === null || x.capture === capture) { try { x.f.call(node, ev) } catch (e) { __log('event ' + ev.type + ': ' + e + '\n' + e.stack) } } }
  for (let i = path.length - 1; i > 0 && !ev._stop; i--) run(path[i], true)
  if (!ev._stop) run(path[0], null)
  if (!ev.noBubble) for (let i = 1; i < path.length && !ev._stop; i++) run(path[i], false)
  const on = target['on' + ev.type]; if (on) on.call(target, ev)
  return !ev.defaultPrevented
}
class Event { constructor(type, o) { this.type = type; Object.assign(this, o || {}) } }
var document = {
  _ev: {}, documentElement: null, body: null, activeElement: null,
  createElement: t => new Element(String(t).toLowerCase()), createTextNode: t => new Text(t),
  getElementById(id) { const walk = e => { if (e.id === id) return e; for (const c of e.childNodes) if (c instanceof Element) { const r = walk(c); if (r) return r } return null }; return walk(document.documentElement) },
  querySelector: s => document.documentElement.querySelector(s), querySelectorAll: s => document.documentElement.querySelectorAll(s),
  addEventListener(t, f, o) { (this._ev[t] || (this._ev[t] = [])).push({ f, capture: o === true }) }, removeEventListener() {},
}
