// The parts only a handheld needs, drawn in the app's own style: the pointer the stick drives, an on-screen keyboard, the file window,
// pop-up lists for drop-down boxes, and two buttons in the top bar for the built-in synth and ON AIR.
'use strict'
const HH_CSS = `
#osk { position: fixed; left: 0; right: 0; bottom: 0; background: #e6e6e6; border-top: 2px solid #1e7145; padding: 6px 8px; z-index: 60; }
#osk .line { display: flex; gap: 8px; align-items: center; margin-bottom: 4px; }
#osk .what { font-size: 12px; font-weight: 700; color: #155c37; }
#osk .typed { flex: 1; background: white; border: 1px solid #c8c8c8; height: 26px; padding: 3px 8px; font-size: 14px; font-family: Menlo; }
#osk .hint { font-size: 10px; color: #8a8a8a; }
#osk .row { display: flex; gap: 3px; margin-top: 3px; justify-content: center; }
#osk .k { width: 66px; height: 24px; background: white; border: 1px solid #c8c8c8; border-radius: 4px; text-align: center; font-size: 14px; padding: 2px 0; }
#osk .k.wide { width: 110px; font-size: 12px; }
#osk .k.sel { background: #1e7145; color: white; border-color: #155c37; }
#fdlg { position: fixed; left: 0; right: 0; top: 0; bottom: 0; background: rgba(0,0,0,0.35); z-index: 55; }
#fdlg .box { position: absolute; left: 180px; top: 40px; width: 600px; height: 460px; background: white; border: 1px solid #aaa; border-radius: 8px; box-shadow: 0 6px 20px rgba(0,0,0,0.3); display: flex; flex-direction: column; }
#fdlg .head { background: #1e7145; color: white; font-weight: 700; padding: 7px 12px; font-size: 13px; }
#fdlg .where { font-size: 11px; color: #8a8a8a; padding: 5px 12px; border-bottom: 1px solid #dde3df; }
#fdlg .list { flex: 1; overflow: auto; }
#fdlg .f { padding: 5px 14px; font-size: 14px; border-bottom: 1px solid #f0f0f0; }
#fdlg .f.sel { background: #e8f3ec; }
#fdlg .f.dir { color: #155c37; font-weight: 700; }
#fdlg .foot { display: flex; gap: 8px; padding: 8px 12px; border-top: 1px solid #dde3df; align-items: center; }
#fdlg .name { flex: 1; height: 26px; border: 1px solid #c8c8c8; padding: 3px 8px; font-size: 14px; }
`
__loadCss(HH_CSS)
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e }

// ---------- on-screen keyboard: opens whenever a text box has the focus ----------
const OSK_ROWS = [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '.', ','], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'], ['m', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x'],
  ['y', 'z', '=', '+', '-', '*', '/', '(', ')', ':', ';', '!'], ['#', '$', '%', '&', '~', '?', '^', '<', '>', '|', '_', '\\'], ['{', '}', '[', ']', '@', '\u21e7 caps', 'space', '\u232b', 'all', 'esc', 'enter']]
const OSK = { el: null, target: null, r: 0, c: 0, caps: false,
  open(t) {
    this.close(); this.target = t
    const o = this.el = mk('div'); o.id = 'osk'
    const line = mk('div', 'line'); const what = mk('span', 'what', t.id === 'cell-edit' || t.id === 'formula-in' ? 'Cell ' + (document.getElementById('cell-ref').value || '') : (t.title || t.placeholder || t.id || 'Type')); this.typed = mk('div', 'typed'); line.append(what, this.typed, mk('span', 'hint', 'A type  B delete  START enter  SELECT cancel')); o.appendChild(line)
    this.keys = OSK_ROWS.map((row, r) => { const d = mk('div', 'row'); const ks = row.map((k, c) => { const b = mk('div', 'k' + (k.length > 1 ? ' wide' : ''), k); b.addEventListener('mousedown', ev => { ev.preventDefault(); ev.stopPropagation(); this.r = r; this.c = c; this.press() }); d.appendChild(b); return b }); o.appendChild(d); return ks })
    document.body.appendChild(o); this.paint()
  },
  close() { if (this.el) { this.el.remove(); this.el = null; this.target = null } },
  paint() { if (!this.el) return; this.keys.forEach((row, r) => row.forEach((b, c) => { b.classList.toggle('sel', r === this.r && c === this.c); const k = OSK_ROWS[r][c]; if (k.length === 1) b.textContent = this.caps ? k.toUpperCase() : k })); const t = this.target, v = t.value; this.typed.textContent = t.selectionEnd > t.selectionStart && v ? v + '   (typing replaces this)' : v + '\u2502' },
  move(dx, dy) { this.r = (this.r + dy + OSK_ROWS.length) % OSK_ROWS.length; this.c = dy ? Math.min(this.c, OSK_ROWS[this.r].length - 1) : (this.c + dx + OSK_ROWS[this.r].length) % OSK_ROWS[this.r].length; this.paint() },
  put(s) { const t = this.target, a = t.selectionStart, b = t.selectionEnd, v = t.value; t.value = v.slice(0, a) + s + v.slice(b); t.selectionStart = t.selectionEnd = a + s.length; __dispatch(t, { type: 'input' }); this.paint() },
  back() { const t = this.target; let a = t.selectionStart; const b = t.selectionEnd, v = t.value; if (a === b && a > 0) a--; t.value = v.slice(0, a) + v.slice(b); t.selectionStart = t.selectionEnd = a; __dispatch(t, { type: 'input' }); this.paint() },
  press() {
    const k = OSK_ROWS[this.r][this.c]
    if (k === '\u21e7 caps') { this.caps = !this.caps; this.paint() } else if (k === 'space') this.put(' '); else if (k === '\u232b') this.back()
    else if (k === 'all') { this.target.selectionStart = 0; this.target.selectionEnd = this.target.value.length; this.paint() } else if (k === 'esc') this.cancel(); else if (k === 'enter') this.enter()
    else this.put(this.caps ? k.toUpperCase() : k)
  },
  enter() { const t = this.target; __dispatch(t, { type: 'keydown', key: 'Enter' }); if (document.activeElement === t) t.blur() },
  cancel() { const t = this.target; __dispatch(t, { type: 'keydown', key: 'Escape' }); if (document.activeElement === t) { t.value = t._focusValue; t.blur() } },
}
var __onFocus = t => { if (t.tag === 'input' && !['checkbox', 'range', 'button', 'file'].includes(t.type)) OSK.open(t) }

// ---------- file window ----------
const FD = { el: null, done: null, opt: null, dir: '', items: [], sel: 0 }
function __fileDialog(opt) {
  return new Promise(res => {
    FD.close(); FD.opt = opt; FD.done = res; FD.dir = FD.last || __dataDir; FD.sel = 0
    const o = FD.el = mk('div'); o.id = 'fdlg'
    const box = mk('div', 'box'); FD.where = mk('div', 'where'); FD.list = mk('div', 'list'); const foot = mk('div', 'foot')
    const cancel = mk('button', 'btn', 'Cancel'); cancel.addEventListener('click', () => FD.finish(null))
    if (opt.save) { FD.name = mk('input', 'name'); FD.name.value = opt.save; FD.name.title = 'File name'; const ok = mk('button', 'btn on', 'Save'); ok.addEventListener('click', () => { let n = FD.name.value.trim(); if (!n) return; const ext = opt.save.slice(opt.save.lastIndexOf('.')); if (!n.toLowerCase().endsWith(ext)) n += ext; FD.finish(FD.dir + '/' + n.replace(/\//g, '_')) }); foot.append(FD.name, ok, cancel) }
    else { const n = mk('span', 'name', 'Put files in the cellseq/data folder (or anywhere on the card)'); n.style.border = '0'; n.style.fontSize = '11px'; n.style.color = '#8a8a8a'; foot.append(n, cancel) }
    box.append(mk('div', 'head', opt.title), FD.where, FD.list, foot); o.appendChild(box); document.body.appendChild(o); FD.fill()
  })
}
FD.fill = function () {
  const all = __n.readdir(this.dir).filter(n => !n.startsWith('.')), dirs = [], files = []
  for (const n of all) { const s = __n.stat(this.dir + '/' + n); if (s === 2) dirs.push(n); else if (this.opt.save || this.opt.open.includes(n.slice(n.lastIndexOf('.') + 1).toLowerCase())) files.push(n) }
  const cmp = (a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1
  this.items = [{ t: '\u2191  up one folder', up: true, dir: true }, ...dirs.sort(cmp).map(n => ({ t: n + '/', n, dir: true })), ...files.sort(cmp).map(n => ({ t: n, n }))]
  this.sel = Math.min(this.sel, this.items.length - 1); this.where.textContent = this.dir
  this.list.textContent = ''
  this.rows = this.items.map((it, i) => { const d = mk('div', 'f' + (it.dir ? ' dir' : '') + (i === this.sel ? ' sel' : ''), it.t); d.addEventListener('click', () => { this.sel = i; this.pick() }); this.list.appendChild(d); return d })
  if (!files.length && !dirs.length) this.list.appendChild(mk('div', 'f', 'No ' + (this.opt.open || []).join(' / ') + ' files here'))
}
FD.move = function (d) { this.rows[this.sel].classList.remove('sel'); const n = this.items.length; this.sel = ((this.sel + d) % n + n) % n; const r = this.rows[this.sel]; r.classList.add('sel'); __relayout(); const L = this.list.box, B = r.box; if (B.y < L.y) this.list.scrollTop -= L.y - B.y; else if (B.y + B.h > L.y + L.h) this.list.scrollTop += B.y + B.h - L.y - L.h; __touchText() }
FD.pick = function () {
  const it = this.items[this.sel]; if (!it) return
  if (it.up) { this.dir = pathMod.dirname(this.dir); this.sel = 0; this.list.scrollTop = 0; return this.fill() }
  if (it.dir) { this.dir = this.dir.replace(/\/$/, '') + '/' + it.n; this.sel = 0; this.list.scrollTop = 0; return this.fill() }
  if (this.opt.save) { this.name.value = it.n; return }
  this.finish(this.dir + '/' + it.n)
}
FD.close = function () { if (this.el) { this.el.remove(); this.el = null } }
FD.finish = function (p) { this.last = this.dir; const res = this.done; this.close(); OSK.close(); document.activeElement = document.body; if (res) res(p === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [p], filePath: p }) }

// ---------- pointer (stick), buttons, pad ----------
const PTR = { x: VW / 2, y: VH / 2, on: false, down: null, lastClick: 0, lastAt: null }
const mouse = (type, t, extra) => __dispatch(t, Object.assign({ type, clientX: PTR.x, clientY: PTR.y }, extra))
function __pointerMove(dx, dy) {
  PTR.on = true; PTR.x = Math.max(0, Math.min(VW - 1, PTR.x + dx)); PTR.y = Math.max(0, Math.min(VH - 1, PTR.y + dy)); __needPaint = true
  const t = __hit(PTR.x, PTR.y)
  if (t !== __hover) hoverTo(t)
  if (PTR.down && PTR.down.tag === 'input' && PTR.down.type === 'range') slide(PTR.down)
  mouse('mousemove', PTR.down || t, { buttons: PTR.down ? 1 : 0 })
}
// the pointer moved onto something else: restyle only what it left and what it reached, not the whole page
function hoverTo(t) {
  const touched = new Set(); for (let n = __hover; n; n = n.parentElement) touched.add(n); __hover = t; for (let n = t; n; n = n.parentElement) touched.add(n)
  __relayout(); let changed = false
  for (const e of touched) { if (!e.st) continue; const st = __computeStyle(e, e.parentElement && e.parentElement.st); if (JSON.stringify(st) !== JSON.stringify(e.st)) { e.st = st; changed = true } }
  if (changed) __touchText()
}
function slide(r) { const b = r.box, lo = +r.min || 0, hi = +r.max || 100, st = +r.step || 1; const v = String(Math.round((lo + Math.max(0, Math.min(1, (PTR.x - b.x - 7) / (b.w - 14))) * (hi - lo)) / st) * st); if (v !== r.value) { r.value = v; __dispatch(r, { type: 'input' }); __dispatch(r, { type: 'change' }) } }
function listFor(sel) {
  const b = sel.box, opts = sel.options
  showMenu(b.x, b.y + b.h + 2, opts.map(o => ({ label: o.textContent, checked: o.value === sel.value, action: () => { sel.value = o.value; __dispatch(sel, { type: 'change' }) } })))
}
function __mouseDown(shift) {
  __relayout(); const t = __hit(PTR.x, PTR.y); PTR.down = t; __active = t
  const notPrevented = mouse('mousedown', t, { button: 0, buttons: 1, shiftKey: shift })
  if (notPrevented) { const f = t.closest('input') || t.closest('select'); if (f) { if (f.tag === 'input') f.focus() } else if (document.activeElement !== document.body && !t.closest('#osk')) document.activeElement.blur() }
  if (t.tag === 'input' && t.type === 'range') slide(t)
}
function __mouseUp(shift) {
  const d = PTR.down; if (!d) return; PTR.down = null; __active = null; __relayout()
  const t = __hit(PTR.x, PTR.y); mouse('mouseup', t, { button: 0, shiftKey: shift })
  if (t !== d && !d.contains(t) && !t.contains(d)) return
  let dis = d; while (dis instanceof Element) { if (dis.disabled) return; dis = dis.parentNode }
  const box = d.closest('input')
  if (box && box.type === 'checkbox') { box.checked = !box.checked; mouse('click', d, { button: 0 }); __dispatch(box, { type: 'change' }); __touch(); return }
  mouse('click', d, { button: 0, shiftKey: shift })
  const s = d.closest('select'); if (s) listFor(s)
  const now = __n.now(); if (now - PTR.lastClick < 450 && PTR.lastAt && Math.hypot(PTR.lastAt[0] - PTR.x, PTR.lastAt[1] - PTR.y) < 8) { mouse('dblclick', d, { button: 0 }); PTR.lastClick = 0 } else { PTR.lastClick = now; PTR.lastAt = [PTR.x, PTR.y] }
}
function __rightClick() { __relayout(); const t = __hit(PTR.x, PTR.y); mouse('mousedown', t, { button: 2 }); mouse('contextmenu', t, { button: 2 }); mouse('mouseup', t, { button: 2 }) }
function __wheel(dx, dy) { __relayout(); const t = __hit(PTR.x, PTR.y); if (mouse('wheel', t, { deltaX: dx, deltaY: dy })) { for (let n = t; n instanceof Element; n = n.parentNode) { const s = n.st; if (s && (s.overflow === 'auto' || s.overflowY === 'auto') && n.contentH > n.box.h) { n.scrollTop += dy; __touchText(); break } } } }

const key = (k, o) => __dispatch(document.activeElement || document.body, Object.assign({ type: 'keydown', key: k }, o))
const menuOpen = () => document.getElementById('menu').style.display === 'block'
function cellPoint() {                              // where the selected cell is on screen
  const u = ui(active), G = geom(active), rc = cvs.getBoundingClientRect()
  return [rc.left + RNW + (u.cur.c + 0.5) * G.cw - G.u.sx, rc.top + HDR + (u.cur.r + 0.5) * G.ch - G.u.sy]
}
function menuStep(d) {
  __relayout(); const items = document.querySelectorAll('#menu .mi, #menu .chip, #menu .c').filter(e => !e.cls.has('dis')); if (!items.length) return
  let i = items.findIndex(e => e === __hover || e.contains(__hover)); i = i < 0 ? (d > 0 ? 0 : items.length - 1) : (i + d + items.length) % items.length
  const b = items[i].box, m = document.getElementById('menu')
  if (b.y < m.box.y) m.scrollTop -= m.box.y - b.y; else if (b.y + b.h > m.box.y + m.box.h) m.scrollTop += b.y + b.h - m.box.y - m.box.h
  __dirty = true; __relayout(); const c = items[i].box; __pointerMove(c.x + Math.min(30, c.w / 2) - PTR.x, c.y + c.h / 2 - PTR.y)
}
// The d-pad walks the buttons on screen (A presses, B goes back). L2 + A switches to editing the grid cells, B leaves it.
let PADMODE = 'pad'                                  // 'pointer' after the stick was used, 'pad' after the d-pad
let EDIT = false                                     // true = the d-pad moves around the grid cells
const HELD = {}
const FOCUS = { el: null, x: 0, y: 0 }
const openCls = id => document.getElementById(id).cls.has('open')
function visible(e) {
  if (!e.box || e.box.w <= 0 || e.box.h <= 0) return false
  for (let n = e; n; n = n.parentElement) if (n.st && n.st.display === 'none') return false
  const cx = e.box.x + e.box.w / 2, cy = e.box.y + e.box.h / 2
  return cx >= 0 && cy >= 0 && cx < VW && cy < VH
}
// the buttons, boxes and lists that can be reached, row by row, left to right (sheet tabs are reached with L1 / R1; "+" is included)
function focusRows() {
  __relayout()
  const skip = ['formula-in', 'cell-ref', 'cell-edit']
  const list = [...document.querySelectorAll('button, select, input, .mx-name')].filter(e => !skip.includes(e.id) && !e.disabled && !e.closest('#help') && !e.closest('#menu') && !e.closest('#tabbar') && visible(e))
  list.push(...[...document.getElementById('tabbar').children].filter(e => !e.dataset.name && e.tag !== 'input' && visible(e)))
  const mid = e => [e.box.x + e.box.w / 2, e.box.y + e.box.h / 2]
  list.sort((a, b) => mid(a)[1] - mid(b)[1])
  const rows = []
  for (const e of list) { const r = rows[rows.length - 1]; if (r && mid(e)[1] - r.y < 15) r.items.push(e); else rows.push({ y: mid(e)[1], items: [e] }) }
  for (const r of rows) r.items.sort((a, b) => mid(a)[0] - mid(b)[0])
  return rows.map(r => r.items)
}
function setFocus(e) { FOCUS.el = e; FOCUS.x = e.box.x + e.box.w / 2; FOCUS.y = e.box.y + e.box.h / 2; __needPaint = true }
// the highlighted button; if the screen was rebuilt under it, the one now closest to where it was
function focused(rows) {
  const all = (rows || focusRows()).flat(); if (!all.length) return null
  if (all.includes(FOCUS.el)) return FOCUS.el
  if (!FOCUS.el) { setFocus(all[0]); return all[0] }
  const d = e => Math.hypot(e.box.x + e.box.w / 2 - FOCUS.x, e.box.y + e.box.h / 2 - FOCUS.y)
  const best = all.reduce((a, b) => d(b) < d(a) ? b : a); FOCUS.el = best; return best
}
function focusStep(name) {
  const rows = focusRows(), cur = focused(rows); if (!cur) return
  const ri = rows.findIndex(r => r.includes(cur))
  if (name === 'left' || name === 'right') { const all = rows.flat(); return setFocus(all[(all.indexOf(cur) + (name === 'right' ? 1 : -1) + all.length) % all.length]) }
  const row = rows[(ri + (name === 'down' ? 1 : -1) + rows.length) % rows.length], x = cur.box.x + cur.box.w / 2
  setFocus(row.reduce((a, b) => Math.abs(b.box.x + b.box.w / 2 - x) < Math.abs(a.box.x + a.box.w / 2 - x) ? b : a))
}
// what the program outlines in orange: the highlighted button, or the whole grid while editing cells
function __focusRect() {
  if (OSK.el || FD.el || menuOpen() || openCls('help') || PADMODE === 'pointer') return null
  if (EDIT && active && !active.isMixer) { const b = document.getElementById('gridwrap').box; return [b.x, b.y, b.w, b.h] }
  EDIT = false
  const e = focused(); return e ? [e.box.x, e.box.y, e.box.w, e.box.h] : null
}
function setEdit(on) {
  if (on && (!active || active.isMixer)) return toast('Open a sheet tab first (L1 / R1)')
  EDIT = on; PADMODE = 'pad'; PTR.on = false; __needPaint = true
  toast(on ? 'EDIT CELLS: d-pad moves, A types, B goes back' : 'BUTTONS: d-pad moves, A presses, L2 + A edits cells')
}
function pressFocused() {
  const e = focused(); if (!e) return
  if (e.tag === 'input' && e.type === 'range') return toast('Hold L2 and press left or right to change it')
  PTR.x = e.box.x + e.box.w / 2; PTR.y = e.box.y + e.box.h / 2; PTR.lastClick = 0
  __mouseDown(false); __mouseUp(false)
  if (menuOpen()) menuStep(1)
  if (e.id === 'btn-gen' && openCls('gen')) { __relayout(); const f = document.getElementById('gen').querySelector('select'); if (f && visible(f)) setFocus(f) }
}
// name: up down left right a b x y l1 r1 start select menu; down = pressed or released
function __pad(name, down) {
  HELD[name] = down
  const shift = !!HELD.r2, alt = !!HELD.l2
  if (name === 'a' && !down) { if (PTR.down) __mouseUp(shift); return }
  if (!down) return
  if (OSK.el) {
    if (name === 'up') OSK.move(0, -1); else if (name === 'down') OSK.move(0, 1); else if (name === 'left') OSK.move(-1, 0); else if (name === 'right') OSK.move(1, 0)
    else if (name === 'a') { if (PADMODE === 'pointer') __mouseDown(false); else OSK.press() } else if (name === 'b') OSK.back(); else if (name === 'start') OSK.enter(); else if (name === 'select') OSK.cancel(); else if (name === 'x') OSK.put(' '); else if (name === 'y') { OSK.caps = !OSK.caps; OSK.paint() }
    return
  }
  if (FD.el) { if (name === 'up') FD.move(-1); else if (name === 'down') FD.move(1); else if (name === 'left') FD.move(-8); else if (name === 'right') FD.move(8); else if (name === 'a') { if (PADMODE === 'pointer') __mouseDown(false); else FD.pick() } else if (name === 'b' || name === 'select') FD.finish(null); return }
  const help = document.getElementById('help')
  if (name === 'up' || name === 'down' || name === 'left' || name === 'right') {
    PADMODE = 'pad'
    if (menuOpen()) return menuStep(name === 'up' || name === 'left' ? -1 : 1)
    PTR.on = false; __needPaint = true
    if (openCls('help')) { help.scrollTop = Math.max(0, help.scrollTop + (name === 'up' ? -80 : name === 'down' ? 80 : 0)); return __touchText() }
    if (EDIT && active && !active.isMixer) {
      if (alt && (name === 'left' || name === 'right')) return nudge(name === 'right' ? 1 : -1)
      return key('Arrow' + name[0].toUpperCase() + name.slice(1), { shiftKey: shift })
    }
    const f = FOCUS.el
    if (alt && f && f.tag === 'input' && f.type === 'range' && (name === 'left' || name === 'right')) { f.value = String(Math.max(+f.min || 0, Math.min(+f.max || 100, +f.value + (name === 'right' ? 5 : -5)))); __dispatch(f, { type: 'input' }); return __dispatch(f, { type: 'change' }) }
    return focusStep(name)
  }
  if (name === 'a') {
    if (menuOpen() || PADMODE === 'pointer') return __mouseDown(shift)
    if (openCls('help')) return help.classList.remove('open')
    if (alt) return setEdit(!EDIT)
    if (EDIT && active && !active.isMixer) return key('Enter')                   // type into the selected cell
    return pressFocused()
  }
  if (name === 'b') {                                                            // always "back"
    if (menuOpen()) { PTR.on = false; return hideMenu() }
    if (openCls('help')) return help.classList.remove('open')
    if (EDIT) return alt ? key('Delete') : setEdit(false)
    if (openCls('gen')) { const g = document.getElementById('btn-gen'); g.click(); __relayout(); setFocus(g) }
    return
  }
  if (name === 'x') {
    if (alt) return key('z', { metaKey: true, ctrlKey: true })
    if (PADMODE === 'pointer') return __rightClick()
    if (EDIT && active && !active.isMixer) { const p = cellPoint(); PTR.x = p[0]; PTR.y = p[1] }
    else { const t = [...document.querySelectorAll('#tabbar .tab')].find(t => t.cls.has('active')); if (!t || !active || active.isMixer) return; __relayout(); PTR.x = t.box.x + t.box.w / 2; PTR.y = t.box.y + t.box.h / 2 }      // options for this sheet tab
    __rightClick(); menuStep(1); return
  }
  if (name === 'y') { if (alt) return key('z', { metaKey: true, ctrlKey: true, shiftKey: true }); if (EDIT && active && !active.isMixer) return key('Enter'); return }
  if (name === 'start') return (playing ? document.getElementById('btn-stop') : document.getElementById('btn-play')).click()
  if (name === 'l1' || name === 'r1') { const list = [...document.querySelectorAll('#tabbar .tab')].filter(t => t.dataset.name); let i = list.findIndex(t => t.cls.has('active')); i = (i + (name === 'r1' ? 1 : -1) + list.length) % list.length; if (list[i]) { hideMenu(); EDIT = false; list[i].click() } return }
  if (name === 'menu') { if (menuOpen()) { PTR.on = false; return hideMenu() } const b = document.getElementById('btn-file'); PADMODE = 'pad'; b.click(); menuStep(1) }
}
// L2 + left / right: the number (or letter) in each selected cell goes down / up one
function nudge(d) {
  if (!active || active.isMixer) return
  const s = selNorm(), e = active.engine, changes = []
  for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) {
    const t = e.displayText(r, c)
    if (t === '') { if (s.r1 === s.r2 && s.c1 === s.c2) changes.push([r, c, d > 0 ? '1' : '0']) }
    else if (/^\d{1,6}$/.test(t)) changes.push([r, c, String(Math.max(0, +t + d))])
    else if (/^[A-Z]$/.test(t)) changes.push([r, c, String.fromCharCode(65 + (t.charCodeAt(0) - 65 + d + 26) % 26)])
  }
  if (changes.length) { editCells(active, changes); selectInfo() }
}

// ---------- the two handheld buttons, and start-up ----------
function __handheldInit() {
  const bar = document.getElementById('topbar'), help = document.getElementById('btn-help')
  const synth = mk('button', 'btn', 'Synth \u25be'); synth.title = 'The built-in synth: mixer and sounds for channels 1-16'; synth.addEventListener('click', () => __n.sound())
  const air = mk('button', 'btn', '\u25cf ON AIR'); air.id = 'btn-air'; air.title = 'Send the synth live to NULLBAND'
  air.addEventListener('click', ev => {
    ev.stopPropagation(); const b = air.getBoundingClientRect(), st = __n.air(0)
    showMenu(b.left, b.bottom + 2, st === 1 ? [{ head: 'You are broadcasting' }, { label: 'Keep broadcasting' }, { label: 'Stop broadcasting', action: () => __n.air(2) }]
      : [{ head: 'NULLBAND is public: anyone can listen' }, { label: 'Cancel' }, { label: 'Go live on NULLBAND (gets its own token)', action: () => __n.air(1) }])
  })
  bar.insertBefore(synth, help); bar.insertBefore(air, help)
  setInterval(() => __n.bpm(bpm), 200)
  setInterval(() => { const st = __n.air(0); air.classList.toggle('warn', st === 1); air.classList.toggle('on', st === 1) }, 500)
}
function __hideOverlays() { hideMenu(); OSK.close(); if (FD.el) FD.finish(null); document.activeElement = document.body }
function __type(ch) { if (OSK.el) OSK.put(ch) }
// on leaving: the same autosave the app writes every 30 seconds
function __quitSave() { try { if (playing) stop(); fsMod.mkdirSync(AUTO_DIR); fsMod.writeFileSync(AUTO_DIR + '/autosave.cellwb', JSON.stringify(wb.toJSON())) } catch (e) { console.error(e) } }
// as in a browser, a box that disappears loses the focus: that closes the keyboard after Enter. Pop-up messages move above it.
function __oskCheck() {
  const toast = document.getElementById('toast')
  if (OSK.el) {
    __relayout(); let gone = document.activeElement !== OSK.target
    for (let n = OSK.target; n; n = n.parentElement) if (n.st && n.st.display === 'none') gone = true
    if (gone) { if (document.activeElement === OSK.target) OSK.target.blur(); OSK.close() }
  }
  const b = OSK.el ? '245px' : ''; if (toast.style.bottom !== b) toast.style.bottom = b
}
