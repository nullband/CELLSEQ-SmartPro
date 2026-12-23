'use strict'
const fsUI = require('fs')
const pathUI = require('path')
// the Python that runs the tools (GEN, M8 export): a Finder-launched app gets a bare PATH whose python3 is Apple's 3.9 without numpy, so look for one that has it
let _pyChosen = null
function pickPython() {
  if (_pyChosen) return _pyChosen
  const cp = require('child_process')
  const cands = ['/Library/Frameworks/Python.framework/Versions/Current/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3', '/opt/homebrew/opt/python@3.13/bin/python3', '/opt/homebrew/opt/python@3.12/bin/python3', 'python3']
  for (const c of cands) {
    if (c !== 'python3' && !fsUI.existsSync(c)) continue
    try { cp.execFileSync(c, ['-c', 'import numpy'], { timeout: 10000, stdio: 'ignore', env: Object.assign({}, process.env, { PATH: (process.env.PATH || '') + ':/opt/homebrew/bin:/usr/local/bin' }) }); _pyChosen = c; return c } catch (e) {}
  }
  return null
}

// the GEN panel hangs under the tab strip; GEN toggles it
function togglePanel(name, force) {
  const el = document.getElementById('gen'), open = force !== undefined ? force : !el.classList.contains('open')
  el.classList.toggle('open', open); document.getElementById('btn-gen').classList.toggle('on', open)
  return open
}
window.cellseqTogglePanel = togglePanel

// ── Generate panel: python tools/gen_grid.py builds a CSV (never plays audio), then the normal loader opens it
;(function () {
  const osG = require('os'), cpG = require('child_process')
  const toolsDir = pathUI.join(__dirname, '..', 'tools')
  const outDir = pathUI.join(osG.homedir(), 'Library', 'Application Support', 'CELLSEQ workbook', 'generated')
  const env = Object.assign({}, process.env, { PATH: (process.env.PATH || '') + ':/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/Current/bin' })
  const panel = document.getElementById('gen'), msg = document.getElementById('gen-msg'), rolesBox = document.getElementById('gen-roles')
  let loaded = false, lastSeed = null, rhythmRoles = null
  const setMsg = t => { msg.textContent = t }
  function py(args) {
    const pyBin = pickPython()
    if (!pyBin) return Promise.reject(new Error('GEN needs a Python 3 with numpy. In Terminal run:  python3 -m pip install numpy'))
    // run the tools from a copy in Application Support: a script that lives inside an app on the Desktop makes macOS ask for Desktop access every time
    let dir = toolsDir; if (typeof window.__csSetPort !== 'function') try { const cp2 = pathUI.join(osG.homedir(), 'Library', 'Application Support', 'CELLSEQ workbook', 'tools'); fsUI.rmSync(cp2, { recursive: true, force: true }); fsUI.cpSync(toolsDir, cp2, { recursive: true }); dir = cp2 } catch (e) {}
    return new Promise((res, rej) => cpG.execFile(pyBin, ['-I', pathUI.join(dir, 'gen_grid.py'), ...args], { cwd: osG.homedir(), timeout: 60000, env, maxBuffer: 5e6 }, (e, so, se) => e ? rej(new Error((se || e.message).split('\n').slice(-3).join(' '))) : res(so)))
  }
  async function init() {
    if (loaded) return
    try {
      const info = JSON.parse(await py(['--list']))
      rolesBox.innerHTML = ''
      info.roles.forEach(role => {
        const d = document.createElement('div')
        const grp = (label, items) => `<optgroup label="${label}">` + items.join('') + '</optgroup>'
        const opts = ['<option value="auto">auto</option>',
          grp('Generated signals', info.generated.map(g => `<option value="${g}">${g}</option>`)),
          grp('Math sequences', Object.keys(info.math).map(k => `<option value="${k}">${k} — ${info.math[k]}</option>`)),
          grp('Real-world data', Object.keys(info.pool).map(k => `<option value="${k}">${k} — ${info.pool[k]}</option>`))].join('')
        d.innerHTML = `<b>${role}</b><select data-role="${role}">${opts}</select><button class="btn" title="Roll a random data source for this column" style="padding:1px 6px;margin-left:4px">🎲</button>`
        d.querySelector('button').addEventListener('click', () => { const s = d.querySelector('select'), o = [...s.options].filter(x => x.value !== 'auto'); s.value = o[Math.floor(Math.random() * o.length)].value; s.title = '' })
        rolesBox.appendChild(d)
      })
      rhythmRoles = info.rhythm_roles; loaded = true; relabel()
    } catch (e) { setMsg('could not read the data pool: ' + e.message) }
  }
  // the 8 role slots are called drone/pad/bass... for melody and kick/snare/hat... for rhythm
  function relabel() {
    const rh = document.getElementById('gen-style').value === 'rhythm'
    ;[...rolesBox.querySelectorAll('b')].forEach((b, i) => { b.textContent = rh ? `Voice ${i + 1} · ch ${i + 9}` : `Column ${i + 1} · ch ${i + 1}`; b.style.width = '104px' })
    document.getElementById('gen-rows').title = rh ? 'Rhythm sheets keep their own step count; the size applies to melody tabs' : 'Same sizes as the Size menu on the ribbon (columns × rows)'
  }
  for (const id of ['glitch', 'cuts']) { const r = document.getElementById('gen-' + id), o = document.getElementById('gen-' + id + '-v'); const f = () => { o.textContent = Math.round(r.value * 100) + '%' }; r.addEventListener('input', f); f() }
  document.getElementById('gen-style').addEventListener('change', relabel)
  const sz = () => document.getElementById('gen-rows').value.split(',').map(Number)      // [cols, rows] from the Size picker
  // a Drum Rack pad sheet gets its own GEN: pad count / busy / steps + the same Stutter and Cuts sliders; the melody controls hide
  const padMode = () => !!(window.cellseqIsPad && window.cellseqIsPad())
  window.cellseqGenSync = function () {
    const pm = padMode()
    document.querySelectorAll('#gen .gen-melody').forEach(el => { el.style.display = pm ? 'none' : '' })
    document.querySelectorAll('#gen .gen-padonly').forEach(el => { el.style.display = pm ? '' : 'none' })
    document.getElementById('gen-msg').textContent = pm ? 'Pad sheet: GEN writes a drum pattern across the pads (no names: every pad gets its own kind of lane), then sprinkles rolls (Stutter) and chops (Cuts) in. Same seed = same pattern. It goes into this tab.' : 'Each column is a role. Pick a data source per role or leave it on auto. Same seed + same sources = same grid. The grid goes into the tab you are on (its settings stay).'
  }
  async function makePad(reroll) {
    const seedBox = document.getElementById('gen-seed'); let seed = parseInt(seedBox.value, 10)
    if (reroll || !Number.isFinite(seed)) seed = Math.floor(Math.random() * 900000) + 1
    const v = id => document.getElementById(id).value
    const rep = window.cellseqGenPad({ seed, pads: +v('gen-pads'), busy: +v('gen-dens'), steps: +v('gen-steps'), glitch: +v('gen-glitch'), cuts: +v('gen-cuts') })
    seedBox.value = seed; setMsg(`pad pattern · seed ${seed} · ${rep.hits} hits, ${rep.rolls} rolls, ${rep.cuts} cuts across ${rep.pads} pads × ${rep.steps} steps`)
  }
  async function make(reroll) {
    if (padMode()) return makePad(reroll)
    await init(); if (!loaded) return
    const seedBox = document.getElementById('gen-seed')
    let seed = parseInt(seedBox.value, 10)
    if (reroll || !Number.isFinite(seed)) seed = Math.floor(Math.random() * 900000) + 1
    const assign = [...rolesBox.querySelectorAll('select')].filter(s => s.value !== 'auto').map(s => `${s.dataset.role}=${s.value}`).join(',')
    const fam = document.getElementById('gen-family').value
    try { fsUI.mkdirSync(outDir, { recursive: true }) } catch (e) {}
    const file = pathUI.join(outDir, `gen_${fam}_${seed}.csv`)
    setMsg('generating…')
    try {
      const rep = JSON.parse((await py([file, '--style', 'melody', '--family', fam, '--seed', String(seed), '--rows', String(sz()[1]), '--cols', String(sz()[0]), '--mutate', document.getElementById('gen-mut').value, '--ops', document.getElementById('gen-style').value === 'chords' ? 'none' : document.getElementById('gen-ops').value, '--max', '999', '--glitch', document.getElementById('gen-glitch').value, '--cuts', document.getElementById('gen-cuts').value, '--assign', assign])).trim().split('\n').pop())
      seedBox.value = rep.seed; lastSeed = rep.seed
      rolesBox.querySelectorAll('select').forEach(s => { if (s.value === 'auto') s.title = 'used: ' + rep.sources[s.dataset.role] })
      if (rep.rhythm_file) window.cellseqAddGeneratedTab(rep.rhythm_file)
      window.cellseqLoadGenerated(file, { seed, style: document.getElementById('gen-style').value, cols: sz()[0], rows: sz()[1] })
      setMsg(`${fam} · seed ${rep.seed} · ` + Object.keys(rep.sources).map(r => `${r}←${rep.sources[r]}`).join('  ') + `   (saved ${file})`)
    } catch (e) { setMsg('generator failed: ' + e.message) }
  }
  document.getElementById('btn-gen').addEventListener('click', () => { if (window.cellseqTogglePanel('gen')) { window.cellseqGenSync(); if (!padMode()) init() } })
    document.getElementById('gen-make').addEventListener('click', () => make(false))
  document.getElementById('gen-again').addEventListener('click', () => make(true))
  if (process.env.CELLSEQ_GENDEMO) setTimeout(() => { document.getElementById('gen-seed').value = process.env.CELLSEQ_GENDEMO; document.getElementById('btn-gen').click(); setTimeout(() => make(false), 400) }, 600)   // screenshot test only: opens the panel and makes one grid, never presses Play
})()
