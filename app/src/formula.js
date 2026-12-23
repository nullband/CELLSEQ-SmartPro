'use strict'
// Excel-style formulas for cells (line-for-line port of Formula.swift).  =A1  =NOTES!C4*2  =IF(A1>3,A1,B1)  =SIN(TICK()/8)*5+8  =INDEX(DATA!A1:D8,3,2)
// Values: number | string | null (blank) | {err:'#DIV/0!'}.   TRUE = 1, FALSE = 0.   A formula that gives 0, text or an error is a rest when a bang lands on it.
const roundAway = x => (x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5))
const safeInt = d => (isNaN(d) ? 0 : Math.trunc(Math.max(-1e9, Math.min(1e9, d))))
const isErr = v => v !== null && typeof v === 'object'
const ERR = code => ({ err: code })
class FErr { constructor(code) { this.code = code } }

function letterToCol(L) { let n = 0; for (const ch of L.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }
function colLetterStr(c) { let s = '', n = c + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26) } return s }
function numToStr(v) {
  if (v === Math.round(v) && Math.abs(v) < 1e15) return String(v === 0 ? 0 : v)
  let s = v.toFixed(6); while (s.endsWith('0')) s = s.slice(0, -1); if (s.endsWith('.')) s = s.slice(0, -1); return s
}
function fullNumber(str) {
  const s = Array.from(str.trim()); let i = 0
  if (i < s.length && s[i] === '-') i++
  const d0 = i; while (i < s.length && s[i] >= '0' && s[i] <= '9') i++
  if (i === d0) return null
  if (i < s.length && s[i] === '.') { i++; while (i < s.length && s[i] >= '0' && s[i] <= '9') i++ }
  return i === s.length ? Number(s.join('')) : null
}
const isDigit = c => c !== undefined && c >= '0' && c <= '9'
const isAsciiLetter = c => c !== undefined && /^[A-Za-z]$/.test(c)
const isWordChar = c => c !== undefined && (isAsciiLetter(c) || isDigit(c) || c === '_' || c === '$' || c === '.')

// AST: {k:'num',v} {k:'str',v} {k:'ref',sh,r,c} {k:'range',sh,r1,c1,r2,c2} {k:'name',v} {k:'call',name,args} {k:'unary',op,a} {k:'bin',op,a,b} {k:'pct',a}
const MISSING = { k: 'str', v: '\u0000empty' }
const isMissing = n => n === MISSING
class FormulaParser {
  constructor(text) { this.s = Array.from(text); this.i = 0 }
  skip() { while (this.i < this.s.length && this.s[this.i] === ' ') this.i++ }
  peek() { this.skip(); return this.i < this.s.length ? this.s[this.i] : null }
  parseAll() { const e = this.expr(); if (!e) return null; this.skip(); return this.i >= this.s.length ? e : null }
  expr() {
    let l = this.concat(); if (!l) return null
    for (;;) {
      this.skip(); let op = null; const s = this.s, i = this.i
      if (i + 1 < s.length && s[i] === '<' && s[i + 1] === '>') op = '<>'
      else if (i + 1 < s.length && s[i] === '<' && s[i + 1] === '=') op = '<='
      else if (i + 1 < s.length && s[i] === '>' && s[i + 1] === '=') op = '>='
      else if (i < s.length && (s[i] === '<' || s[i] === '>' || s[i] === '=')) op = s[i]
      if (!op) return l
      this.i += op.length
      const r = this.concat(); if (!r) return null
      l = { k: 'bin', op, a: l, b: r }
    }
  }
  concat() { let l = this.add(); if (!l) return null; while (this.peek() === '&') { this.i++; const r = this.add(); if (!r) return null; l = { k: 'bin', op: '&', a: l, b: r } } return l }
  add() { let l = this.mul(); if (!l) return null; for (let c = this.peek(); c === '+' || c === '-'; c = this.peek()) { this.i++; const r = this.mul(); if (!r) return null; l = { k: 'bin', op: c, a: l, b: r } } return l }
  mul() { let l = this.pow(); if (!l) return null; for (let c = this.peek(); c === '*' || c === '/'; c = this.peek()) { this.i++; const r = this.pow(); if (!r) return null; l = { k: 'bin', op: c, a: l, b: r } } return l }
  pow() { let l = this.unary(); if (!l) return null; while (this.peek() === '^') { this.i++; const r = this.unary(); if (!r) return null; l = { k: 'bin', op: '^', a: l, b: r } } return l }
  unary() {
    const c = this.peek()
    if (c === '-' || c === '+') { this.i++; const u = this.unary(); if (!u) return null; return { k: 'unary', op: c, a: u } }
    let p = this.primary(); if (!p) return null
    while (this.peek() === '%') { this.i++; p = { k: 'pct', a: p } }
    return p
  }
  primary() {
    const c = this.peek(); if (c === null) return null
    const s = this.s
    if (c === '(') { this.i++; const e = this.expr(); if (this.peek() === ')') { this.i++; return e } return null }
    if (c === '"') {
      this.i++; let str = ''
      while (this.i < s.length) { if (s[this.i] === '"') { if (this.i + 1 < s.length && s[this.i + 1] === '"') { str += '"'; this.i += 2; continue } break } str += s[this.i]; this.i++ }
      if (this.i >= s.length) return null
      this.i++; return { k: 'str', v: str }
    }
    if (isDigit(c) || c === '.') {
      let str = ''; while (this.i < s.length && (isDigit(s[this.i]) || s[this.i] === '.')) { str += s[this.i]; this.i++ }
      const v = Number(str); if (str !== '.' && !isNaN(v) && /^\d*\.?\d*$/.test(str) && /\d/.test(str)) return { k: 'num', v }; return null
    }
    if (c === "'") {
      this.i++; let nm = ''; while (this.i < s.length && s[this.i] !== "'") { nm += s[this.i]; this.i++ }
      if (this.i >= s.length) return null
      this.i++; if (!(this.i < s.length && s[this.i] === '!')) return null
      this.i++; return this.cellOrRange(nm, false)
    }
    if (isAsciiLetter(c) || c === '_' || c === '$') {
      const save = this.i
      let word = ''; while (this.i < s.length && isWordChar(s[this.i])) { word += s[this.i]; this.i++ }
      if (this.i < s.length && s[this.i] === '(') { this.i++; return this.call(word.toUpperCase()) }
      if (this.i < s.length && s[this.i] === '!') { this.i++; return this.cellOrRange(word, false) }
      this.i = save
      return this.cellOrRange(null, true)
    }
    return null
  }
  cellOrRange(sheet, allowName) {
    const save = this.i, s = this.s
    let word = ''; while (this.i < s.length && isWordChar(s[this.i])) { word += s[this.i]; this.i++ }
    const a = FormulaParser.cellText(word)
    if (a) {
      if (this.i < s.length && s[this.i] === ':') {
        const sv = this.i; this.i++
        let w2 = ''; while (this.i < s.length && isWordChar(s[this.i])) { w2 += s[this.i]; this.i++ }
        const b = FormulaParser.cellText(w2)
        if (b) return { k: 'range', sh: sheet, r1: a[0], c1: a[1], r2: b[0], c2: b[1] }
        this.i = sv
      }
      return { k: 'ref', sh: sheet, r: a[0], c: a[1] }
    }
    if (allowName && word) {
      const up = word.toUpperCase()
      if (up === 'TRUE') return { k: 'num', v: 1 }; if (up === 'FALSE') return { k: 'num', v: 0 }
      return { k: 'name', v: up }
    }
    this.i = save; return null
  }
  static cellText(w) {
    const c = Array.from(w); let i = 0
    if (i < c.length && c[i] === '$') i++
    let letters = ''; while (i < c.length && isAsciiLetter(c[i])) { letters += c[i]; i++ }
    if (i < c.length && c[i] === '$') i++
    let digits = ''; while (i < c.length && isDigit(c[i])) { digits += c[i]; i++ }
    const row = digits === '' ? NaN : parseInt(digits, 10)
    if (i !== c.length || !letters || letters.length > 2 || !(row >= 1)) return null
    return [row - 1, letterToCol(letters)]
  }
  call(name) {
    const args = []
    if (this.peek() === ')') { this.i++; return { k: 'call', name, args } }
    for (;;) {
      if (this.peek() === ',') { this.i++; args.push(MISSING); continue }
      const a = this.expr(); if (!a) return null
      args.push(a)
      const c = this.peek(); if (c === null) return null
      if (c === ',') { this.i++; if (this.peek() === ')') { this.i++; args.push(MISSING); break } continue }
      if (c === ')') { this.i++; break }
      return null
    }
    return { k: 'call', name, args }
  }
}

// ── evaluation ──
function toNum(v) {
  if (typeof v === 'number') return v
  if (v === null) return 0
  if (typeof v === 'string') { const d = fullNumber(v); if (d !== null) return d; throw new FErr('#VALUE!') }
  throw new FErr(v.err)
}
function toStr(v) {
  if (typeof v === 'number') return numToStr(v)
  if (v === null) return ''
  if (typeof v === 'string') return v
  throw new FErr(v.err)
}
function feval(n, x) {
  switch (n.k) {
    case 'num': return n.v
    case 'str': return n.v
    case 'ref': return x.cell(n.sh, n.r, n.c)
    case 'range': if (n.r1 === n.r2 && n.c1 === n.c2) return x.cell(n.sh, n.r1, n.c1); throw new FErr('#VALUE!')
    case 'name': { const t = x.name(n.v); if (!t) throw new FErr('#NAME?'); if (t[1] === t[3] && t[2] === t[4]) return x.cell(t[0], t[1], t[2]); throw new FErr('#VALUE!') }
    case 'pct': return toNum(feval(n.a, x)) / 100
    case 'unary': { const v = toNum(feval(n.a, x)); return n.op === '-' ? -v : v }
    case 'bin': {
      const l = feval(n.a, x), r = feval(n.b, x)
      switch (n.op) {
        case '+': return toNum(l) + toNum(r)
        case '-': return toNum(l) - toNum(r)
        case '*': return toNum(l) * toNum(r)
        case '/': { const a = toNum(l), d = toNum(r); if (d === 0) throw new FErr('#DIV/0!'); return a / d }
        case '^': { const p = Math.pow(toNum(l), toNum(r)); if (!isFinite(p)) throw new FErr('#NUM!'); return p }
        case '&': return toStr(l) + toStr(r)
        default: return compare(n.op, l, r) ? 1 : 0
      }
    }
    case 'call': return fcall(n.name, n.args, x)
  }
  throw new FErr('#ERR!')
}
const lower = s => s.toLowerCase()
function compare(op, l0, r0) {
  if (isErr(l0)) throw new FErr(l0.err); if (isErr(r0)) throw new FErr(r0.err)
  let l = l0, r = r0
  if (l === null) l = typeof r === 'string' ? '' : 0
  if (r === null) r = typeof l === 'string' ? '' : 0
  let cmp
  if (typeof l === 'string' && typeof r === 'string') { const a = lower(l), b = lower(r); cmp = a === b ? 0 : (a < b ? -1 : 1) }
  else if (typeof l === 'number' && typeof r === 'number') cmp = l === r ? 0 : (l < r ? -1 : 1)
  else if (typeof l === 'number') cmp = -1
  else cmp = 1
  switch (op) { case '=': return cmp === 0; case '<>': return cmp !== 0; case '<': return cmp < 0; case '>': return cmp > 0; case '<=': return cmp <= 0; default: return cmp >= 0 }
}
function flatNums(args, x) {
  const out = []
  const addRange = t => { for (const row of t) for (const v of row) { if (typeof v === 'number') out.push(v); else if (isErr(v)) throw new FErr(v.err) } }
  for (const a of args) {
    if (isMissing(a)) continue
    if (a.k === 'range') addRange(x.range(a.sh, a.r1, a.c1, a.r2, a.c2))
    else if (a.k === 'name') { const t = x.name(a.v); if (!t) throw new FErr('#NAME?'); addRange(x.range(t[0], t[1], t[2], t[3], t[4])) }
    else out.push(toNum(feval(a, x)))
  }
  return out
}
function table(n, x) {
  if (n.k === 'range') return x.range(n.sh, n.r1, n.c1, n.r2, n.c2)
  if (n.k === 'name') { const t = x.name(n.v); if (!t) throw new FErr('#NAME?'); return x.range(t[0], t[1], t[2], t[3], t[4]) }
  if (n.k === 'ref') return [[x.cell(n.sh, n.r, n.c)]]
  return [[feval(n, x)]]
}
function critMatch(v, crit) {
  let op = '=', rhs = crit
  if (typeof crit === 'string') {
    for (const o of ['<>', '<=', '>=', '<', '>', '=']) if (crit.startsWith(o)) { op = o; const rest = crit.slice(o.length); const d = fullNumber(rest); rhs = d !== null ? d : rest; break }
  }
  if (typeof rhs === 'number' && typeof v !== 'number') return op === '<>'
  if (typeof rhs === 'string' && typeof v === 'number') return op === '<>'
  try { return compare(op, v, rhs) } catch (e) { return false }
}
const flat = t => [].concat(...t)

function fcall(name, args, x) {
  const arg = k => (k < args.length && !isMissing(args[k]) ? feval(args[k], x) : null)
  const num = (k, def) => { if (k < args.length && !isMissing(args[k])) return toNum(feval(args[k], x)); if (def !== undefined) return def; throw new FErr('#VALUE!') }
  const need = n => { if (args.length < n) throw new FErr('#VALUE!') }
  const cond = k => toNum(feval(args[k], x)) !== 0
  const tryVal = n => { try { return feval(n, x) } catch (e) { if (e instanceof FErr) return ERR(e.code); throw e } }
  switch (name) {
    case 'TICK': return x.tick
    case 'BEAT': return Math.floor(Math.max(0, x.tick - 1) / 4)
    case 'BAR': return Math.floor(Math.max(0, x.tick - 1) / 16)
    case 'STEP': return Math.max(0, x.tick - 1) % 16
    case 'TEMPO': return x.tempo
    case 'RAND': return x.rand()
    case 'RANDBETWEEN': { need(2); const a = safeInt(Math.ceil(num(0))), b = safeInt(Math.floor(num(1))); if (b < a) throw new FErr('#NUM!'); return a + Math.trunc(x.rand() * (b - a + 1)) }
    case 'ROW': { if (!args.length) return x.curR + 1; const a = args[0]; if (a.k === 'ref') return a.r + 1; if (a.k === 'range') return a.r1 + 1; throw new FErr('#VALUE!') }
    case 'COLUMN': { if (!args.length) return x.curC + 1; const a = args[0]; if (a.k === 'ref') return a.c + 1; if (a.k === 'range') return a.c1 + 1; throw new FErr('#VALUE!') }
    case 'ROWS': need(1); return table(args[0], x).length
    case 'COLUMNS': { need(1); const t = table(args[0], x); return t.length ? t[0].length : 0 }
    case 'IF': need(2); if (cond(0)) return feval(args[1], x); return args.length > 2 && !isMissing(args[2]) ? feval(args[2], x) : 0
    case 'IFERROR': { need(2); try { const v = feval(args[0], x); if (isErr(v)) return feval(args[1], x); return v } catch (e) { if (e instanceof FErr) return feval(args[1], x); throw e } }
    case 'AND': { need(1); let all = true; for (const a of args) { if (toNum(feval(a, x)) === 0) all = false } return all ? 1 : 0 }
    case 'OR': { need(1); let any = false; for (const a of args) { if (toNum(feval(a, x)) !== 0) any = true } return any ? 1 : 0 }
    case 'NOT': need(1); return cond(0) ? 0 : 1
    case 'TRUE': return 1
    case 'FALSE': return 0
    case 'ISNUMBER': { need(1); const v = tryVal(args[0]); return typeof v === 'number' ? 1 : 0 }
    case 'ISBLANK': { need(1); const v = tryVal(args[0]); return v === null ? 1 : 0 }
    case 'ISERROR': { need(1); const v = tryVal(args[0]); return isErr(v) ? 1 : 0 }
    case 'CHOOSE': { need(2); const i = safeInt(num(0)); if (i < 1 || i >= args.length) throw new FErr('#VALUE!'); return feval(args[i], x) }
    case 'SUM': return flatNums(args, x).reduce((a, b) => a + b, 0)
    case 'PRODUCT': return flatNums(args, x).reduce((a, b) => a * b, 1)
    case 'AVERAGE': case 'AVG': { const v = flatNums(args, x); if (!v.length) throw new FErr('#DIV/0!'); return v.reduce((a, b) => a + b, 0) / v.length }
    case 'MIN': { const v = flatNums(args, x); return v.length ? Math.min(...v) : 0 }
    case 'MAX': { const v = flatNums(args, x); return v.length ? Math.max(...v) : 0 }
    case 'COUNT': return flatNums(args, x).length
    case 'MEDIAN': { const v = flatNums(args, x).sort((a, b) => a - b); if (!v.length) throw new FErr('#NUM!'); return v.length % 2 === 1 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2 }
    case 'SUMIF': case 'COUNTIF': case 'AVERAGEIF': {
      need(2)
      const rng = flat(table(args[0], x)), crit = feval(args[1], x)
      const sumr = (name !== 'COUNTIF' && args.length > 2) ? flat(table(args[2], x)) : rng
      let total = 0, n = 0
      rng.forEach((v, k) => { if (critMatch(v, crit)) { n++; if (k < sumr.length && typeof sumr[k] === 'number') total += sumr[k] } })
      if (name === 'COUNTIF') return n
      if (name === 'AVERAGEIF') { if (n === 0) throw new FErr('#DIV/0!'); return total / n }
      return total
    }
    case 'ABS': return Math.abs(num(0))
    case 'INT': return Math.floor(num(0))
    case 'SIGN': { const v = num(0); return v > 0 ? 1 : (v < 0 ? -1 : 0) }
    case 'SQRT': { const v = num(0); if (v < 0) throw new FErr('#NUM!'); return Math.sqrt(v) }
    case 'EXP': return Math.exp(num(0))
    case 'LN': { const v = num(0); if (v <= 0) throw new FErr('#NUM!'); return Math.log(v) }
    case 'LOG10': { const v = num(0); if (v <= 0) throw new FErr('#NUM!'); return Math.log10(v) }
    case 'LOG': { const v = num(0), b = num(1, 10); if (v <= 0 || b <= 0 || b === 1) throw new FErr('#NUM!'); return Math.log(v) / Math.log(b) }
    case 'SIN': return Math.sin(num(0))
    case 'COS': return Math.cos(num(0))
    case 'TAN': return Math.tan(num(0))
    case 'ASIN': { const v = num(0); if (Math.abs(v) > 1) throw new FErr('#NUM!'); return Math.asin(v) }
    case 'ACOS': { const v = num(0); if (Math.abs(v) > 1) throw new FErr('#NUM!'); return Math.acos(v) }
    case 'ATAN': return Math.atan(num(0))
    case 'PI': return Math.PI
    case 'POWER': { need(2); const p = Math.pow(num(0), num(1)); if (!isFinite(p)) throw new FErr('#NUM!'); return p }
    case 'MOD': { need(2); const a = num(0), b = num(1); if (b === 0) throw new FErr('#DIV/0!'); return a - b * Math.floor(a / b) }
    case 'ROUND': case 'ROUNDUP': case 'ROUNDDOWN': case 'TRUNC': {
      const v = num(0), d = safeInt(num(1, 0)), m = Math.pow(10, d)
      if (name === 'ROUND') return roundAway(v * m) / m
      const t = v * m
      if (name === 'ROUNDUP') return (t < 0 ? -Math.ceil(-t) : Math.ceil(t)) / m
      return (t < 0 ? -Math.floor(-t) : Math.floor(t)) / m
    }
    case 'FLOOR': { const v = num(0), sg = num(1, 1); if (sg === 0) throw new FErr('#DIV/0!'); return Math.floor(v / sg) * sg }
    case 'CEILING': { const v = num(0), sg = num(1, 1); if (sg === 0) throw new FErr('#DIV/0!'); return Math.ceil(v / sg) * sg }
    case 'INDEX': {
      need(2); const t = table(args[0], x); const ri = safeInt(num(1)), ci = args.length > 2 ? safeInt(num(2)) : 0
      const rowsN = t.length, colsN = t.length ? t[0].length : 0
      let r = ri, c = ci
      if (args.length < 3) { if (rowsN === 1) { r = 1; c = ri } else c = 1 }
      if (r < 1 || c < 1 || r > rowsN || c > colsN) throw new FErr('#REF!')
      return t[r - 1][c - 1]
    }
    case 'MATCH': {
      need(2); const v = feval(args[0], x), fl = flat(table(args[1], x)), ty = safeInt(num(2, 1))
      if (ty === 0) { for (let k = 0; k < fl.length; k++) { let ok = false; try { ok = compare('=', fl[k], v) } catch (e) {} if (ok) return k + 1 } throw new FErr('#N/A') }
      let best = -1, bestV = 0
      for (let k = 0; k < fl.length; k++) {
        const ev = fl[k]; if (typeof ev !== 'number' || typeof v !== 'number') continue
        if (ty > 0) { if (ev <= v && (best < 0 || ev >= bestV)) { best = k; bestV = ev } }
        else { if (ev >= v && (best < 0 || ev <= bestV)) { best = k; bestV = ev } }
      }
      if (best < 0) throw new FErr('#N/A')
      return best + 1
    }
    case 'VLOOKUP': {
      need(3); const v = feval(args[0], x), t = table(args[1], x), ci = safeInt(num(2)), approx = args.length > 3 ? cond(3) : true
      if (ci < 1 || ci > (t.length ? t[0].length : 0)) throw new FErr('#REF!')
      let hit = -1
      if (!approx) { for (let k = 0; k < t.length; k++) { let ok = false; try { ok = compare('=', t[k][0], v) } catch (e) {} if (ok) { hit = k; break } } }
      else { for (let k = 0; k < t.length; k++) { const ev = t[k][0]; if (typeof ev === 'number' && typeof v === 'number' && ev <= v) hit = k } }
      if (hit < 0) throw new FErr('#N/A')
      return t[hit][ci - 1]
    }
    case 'XLOOKUP': {
      need(3); const v = feval(args[0], x), a = flat(table(args[1], x)), b = flat(table(args[2], x))
      for (let k = 0; k < a.length; k++) { let ok = false; try { ok = compare('=', a[k], v) } catch (e) {} if (ok) return k < b.length ? b[k] : null }
      if (args.length > 3) return feval(args[3], x)
      throw new FErr('#N/A')
    }
    case 'LEN': return Array.from(toStr(arg(0))).length
    case 'UPPER': return toStr(arg(0)).toUpperCase()
    case 'LOWER': return toStr(arg(0)).toLowerCase()
    case 'LEFT': { const s = Array.from(toStr(arg(0))), n = Math.max(0, safeInt(num(1, 1))); return s.slice(0, n).join('') }
    case 'RIGHT': { const s = Array.from(toStr(arg(0))), n = Math.max(0, safeInt(num(1, 1))); return n === 0 ? '' : s.slice(-n).join('') }
    case 'MID': { need(3); const s = Array.from(toStr(arg(0))), st = safeInt(num(1)), n = Math.max(0, safeInt(num(2))); if (st < 1) throw new FErr('#VALUE!'); return s.slice(st - 1, st - 1 + n).join('') }
    case 'CONCAT': { let out = ''; for (const a of args) out += toStr(feval(a, x)); return out }
    case 'VALUE': { const s = toStr(arg(0)); const d = fullNumber(s); if (d !== null) return d; throw new FErr('#VALUE!') }
    default: throw new FErr('#NAME?')
  }
}
// parse (cached) and run
function parseFormula(text, cache) {
  if (cache.has(text)) return cache.get(text)
  const p = new FormulaParser(text.slice(1)), node = p.parseAll(); cache.set(text, node); return node
}
function runFormula(node, x) {
  if (!node) return ERR('#ERR!')
  try { const v = feval(node, x); if (typeof v === 'number' && !isFinite(v)) return ERR('#NUM!'); return v }
  catch (e) { if (e instanceof FErr) return ERR(e.code); throw e }
}
// references that move when a formula is copied: =A1+$B$2 one row down -> =A2+$B$2 (text in quotes, sheet names and function names are left alone)
function shiftFormula(text, dr, dc) {
  const s = Array.from(text); let out = '', i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '"') { out += c; i++; while (i < s.length) { out += s[i]; if (s[i] === '"') { i++; break } i++ } continue }
    if (c === "'") { out += c; i++; while (i < s.length) { out += s[i]; if (s[i] === "'") { i++; break } i++ } continue }
    if (isAsciiLetter(c) || c === '$' || c === '_') {
      let j = i, word = ''; while (j < s.length && isWordChar(s[j])) { word += s[j]; j++ }
      const nextc = j < s.length ? s[j] : null
      const a = (nextc !== '(' && nextc !== '!') ? shiftOneRef(word, dr, dc) : null
      out += a !== null ? a : word
      i = j; continue
    }
    out += c; i++
  }
  return out
}
function shiftOneRef(w, dr, dc) {
  const c = Array.from(w); let i = 0, absC = false, absR = false
  if (i < c.length && c[i] === '$') { absC = true; i++ }
  let letters = ''; while (i < c.length && isAsciiLetter(c[i])) { letters += c[i]; i++ }
  if (i < c.length && c[i] === '$') { absR = true; i++ }
  let digits = ''; while (i < c.length && isDigit(c[i])) { digits += c[i]; i++ }
  const row = digits === '' ? NaN : parseInt(digits, 10)
  if (i !== c.length || !letters || letters.length > 2 || !(row >= 1)) return null
  const nc = absC ? letterToCol(letters) : letterToCol(letters) + dc, nr = absR ? row : row + dr
  if (nc < 0 || nr < 1) return '#REF!'
  return (absC ? '$' : '') + colLetterStr(nc) + (absR ? '$' : '') + String(nr)
}
module.exports = { FormulaParser, parseFormula, runFormula, shiftFormula, numToStr, fullNumber, roundAway, safeInt, isErr, ERR, colLetterStr, letterToCol }
