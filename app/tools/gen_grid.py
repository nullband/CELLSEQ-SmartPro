#!/usr/bin/env python3
"""gen_grid.py - CELLSEQ performance grid generator.

An 8-column grid, one ROLE per column, each fed by its own source:
  * real-world series from pool.json (earthquakes, solar wind, power grid ...)
  * generated signals (chaos, walk, lfo, noise)
  * math sequences (Fibonacci, primes, Collatz, Thue-Morse, pi ...)
Two families: still (slow, wide, sparse) and restless (every role busy).

OPERATORS: all 37 CELLSEQ operators plus the 0 cell (drop to next row) go into every grid (--ops all, the default),
scattered into free cells exactly like any other cell - L, P, ^, K, ? and the rest
included, no guard cells, no safety pairing. The surprises are the point. After
the guaranteed one-of-each, extra operators are sprinkled in (more for restless,
more with --mutate).

A simulator (bangsim.py, a port of the engine) only helps pick the candidate whose
note density per role best matches its target; it never removes an operator.
No audio is ever played by this script.

usage: gen_grid.py OUT.csv [--family still|restless] [--seed N] [--rows 64]
         [--assign drone=quake_depth,melody=fibonacci,...] [--mutate 0..1]
         [--ops all|none] [--list]
"""
import argparse, json, os, sys, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mathseq
from bangsim import Sim

ROLES = ['drone', 'pad', 'bass', 'chord', 'melody', 'answer', 'sparkle', 'glitch']
ALL_OPS = list('ABCDEFGHIJKLMNOPQRSTUVWXYZ') + ['#', '_', '*', ':', '!', '?', '@', '^', '$20', '~', '%', '0']
TARGET = dict(
    still=dict(drone=.18, pad=.28, bass=.30, chord=.30, melody=.22, answer=.12, sparkle=.06, glitch=.04),
    restless=dict(drone=.30, pad=.40, bass=.55, chord=.55, melody=.65, answer=.50, sparkle=.65, glitch=.55))
LIKES = dict(
    drone=['fuel_', 'sun_temp', 'air_', 'quake_depth', 'sun_dens', 'grid_demand'],
    pad=['sun_bt', 'grid_demand', 'air_', 'quake_latitude', 'fuel_'],
    bass=['walk_', 'grid_demand', 'quake_longitude'],
    chord=['sun_bz', 'air_', 'quake_latitude', 'sun_bt'],
    melody=['sun_speed', 'quake_mag', 'walk_', 'sun_bz'],
    answer=['sun_speed', 'quake_mag', 'walk_'],
    sparkle=['quake_mag', 'sun_xray', 'grid_price', 'walk_'],
    glitch=['grid_price', 'sun_xray', 'quake_depth', 'walk_'])
GENERATED = ['chaos', 'walk', 'lfo', 'noise']
MATH = list(mathseq.SEQUENCES)

def gen_signal(kind, n, rng):
    if kind == 'chaos':
        r = rng.uniform(3.7, 3.99); x = rng.random() * .6 + .2; out = []
        for _ in range(60): x = r * x * (1 - x)
        for _ in range(n): x = r * x * (1 - x); out.append(x)
        return np.array(out)
    if kind == 'walk':
        v = np.cumsum(rng.normal(0, 1, n)); return (v - v.min()) / max(1e-9, np.ptp(v))
    if kind == 'lfo':
        p = rng.uniform(18, 90); return (np.sin(2 * np.pi * np.arange(n) / p + rng.random() * 6.28) + 1) / 2
    return rng.random(n)

def get_series(src, pool, n, rng):
    if src in mathseq.SEQUENCES: return mathseq.series(src, n, rng)
    if src in GENERATED: return gen_signal(src, n, rng)
    v = np.array(pool[src]['values'], float)
    if len(v) < n: v = np.interp(np.linspace(0, len(v) - 1, n), np.arange(len(v)), v)
    st = rng.integers(0, len(v) - n + 1); w = v[st:st + n]
    if rng.random() < .3: w = w[::-1]
    lo, hi = w.min(), w.max()
    return (w - lo) / (hi - lo) if hi > lo else np.full(n, .5)

def pick_auto(role, pool, rng, used):
    r = rng.random()
    if r < .30: cands = MATH
    elif r < .38: cands = GENERATED
    else: cands = [k for k in pool if any(k.startswith(p) or k == p for p in LIKES[role])]
    cands = [c for c in cands if c not in used] or cands or list(pool) or MATH
    return cands[rng.integers(0, len(cands))]

DENSITY = dict(still=.2, restless=.5)       # how full a column is: the same for every column (no column, row or role is favoured)

def pick_any(pool, rng, used):
    r = rng.random()
    cands = MATH if r < .30 else GENERATED if r < .38 else list(pool)
    cands = [c for c in cands if c not in used] or cands or list(pool) or MATH
    return cands[rng.integers(0, len(cands))]

def build_notes(rows, family, sources, pool, rng, maxv=16, cols=8):
    dens = DENSITY[family]; g = [[None] * cols for _ in range(rows)]
    for ci in range(cols):                                                    # every column the same way: the data decides WHEN (where the series changes most), its size decides WHAT
        x = get_series(sources[ci], pool, rows, rng); lo, hi = 1, maxv
        d = np.abs(np.diff(x, prepend=x[-1]))                              # the first row is compared with the last: the grid loops, so no row is left out
        thr = np.quantile(d, 1 - min(.95, dens))
        for r in range(rows):
            if d[r] >= thr and d[r] > 0: g[r][ci] = int(round(lo + x[r] * (hi - lo)))
    return g


# ── RHYTHM: a simple STEP SEQUENCER.  Columns are voices (each gets its own MIDI channel, set on the column), rows are steps (16 or more, top to bottom, looping); a dot "." = that voice
# sounds on that step, empty = silence.  No instrument names: voice 1..8 are just rhythmic elements with their own busyness and offset, set by the data.
# With a melody (style both) the pattern is COMPUTED FROM it: each voice reads one melody column (its values give the voice's rotation and busyness) and a busy melody column makes
# its voice sparser, so the rhythm fills the gaps.  Those voices use channels 9-16 so they never collide with the melody's 1-8.
RHYTHM_ROLES = ['v%d' % (i + 1) for i in range(8)]
R_BASE = [4, 2, 8, 3, 5, 6, 11, 7]                       # hits per 16 steps before the data scales it

def melody_series(g, col, n=16):
    """one melody column as a 16-step series 0..1 (numbers only; anything else = 0) plus how busy the column is (0..1)"""
    vals = [float(v) if isinstance(v, (int, float)) else (float(v) if isinstance(v, str) and v.replace('.', '', 1).isdigit() else None) for v in (row[col] for row in g)]
    nums = [v for v in vals if v is not None]
    if not nums: return np.zeros(n), 0.0
    lo, hi = min(nums), max(nums)
    x = np.array([((v - lo) / (hi - lo) if hi > lo else .5) if v is not None else 0.0 for v in vals])
    chunks = np.array_split(x, n)
    return np.array([c.mean() if len(c) else 0.0 for c in chunks]), len(nums) / max(1, len(vals))

def build_stepseq(rows, family, sources, pool, rng, mutate, melody=None):
    steps = 64 if rows >= 256 else (32 if rows >= 96 else 16)
    g = [[''] * 8 for _ in range(steps)]
    for k in range(8):
        busy = 0.0
        if melody is not None: x, busy = melody_series(melody, k)
        else: x = get_series(sources[ROLES[k]], pool, 16, rng)
        m = float(np.mean(x))
        hits = R_BASE[k] * (0.6 + 0.8 * m) * (min(1.25, max(0.5, 1.25 - busy)) if melody is not None else 1.0) * steps / 16
        if family == 'still': hits *= 0.5
        hits = max(1, min(steps - 1, int(round(hits))))
        rot = int(x[0] * steps) % steps
        for i in range(steps):
            if (i * hits) % steps < hits: g[(i + rot) % steps][k] = '.'               # hits spread evenly over the steps, rotated by the data
        if steps > 16:                                                            # later bars drift away from the first (more with mutation)
            for i in range(16, steps):
                if rng.random() < 0.15 * mutate: g[i][k] = '' if g[i][k] else '.'
    return g

def scatter_ops(g, family, rng, mutate, ops_mode, maxv=999999):
    """every operator at least once, then extras - all dropped into free cells like any other cell."""
    if ops_mode == 'none': return
    rows = len(g)
    W = len(g[0])
    free = [(r, c) for r in range(rows) for c in range(W) if g[r][c] is None or g[r][c] == '#']
    rng.shuffle(free)
    def put(op):
        if not free: return
        r, c = free.pop()
        if op == '~': op = '~1-%d:%d' % (maxv, max(1, maxv // 16))      # drift steps and bounds scale with the number range
        g[r][c] = op
    for op in ALL_OPS:
        if op == '#': continue                                              # anchors already count
        put(op)
    extra = int(len(free) * (0.06 if family == 'still' else 0.12) * (0.4 + 1.2 * mutate))
    for _ in range(extra):
        put(ALL_OPS[rng.integers(0, len(ALL_OPS))])

def ops_present(g):
    s = set()
    for row in g:
        for v in row:
            if isinstance(v, str) and v: s.add(v[0].upper())
    return s

def score(g, family, seeds=(1, 2), ticks=1024):
    tgt = TARGET[family]; tot = 0; notes = 0; rates_acc = np.zeros(8)
    for s in seeds:
        sim = Sim(g, seed=s).run(ticks); rep = sim.report(ticks)
        rates_acc += np.array(rep['rates']) / len(seeds); notes += rep['notes']
        if rep['notes'] == 0: tot += 50
    rates = rates_acc.tolist()
    tot += sum(abs(rates[i] - tgt[ROLES[i]]) for i in range(8))
    tot += 1.0 * sum(1 for i in range(8) if rates[i] == 0 and tgt[ROLES[i]] >= .1)
    return tot, rates

def write_csv(path, g, header=None):
    with open(path, 'w') as f:
        f.write(','.join(header if header is not None else [''] * 8) + '\n')
        for row in g:
            f.write(','.join('' if v is None else str(v) for v in row) + '\n')

RATCHETS = ['/2', '/3', '/4', '/4', '/6', '/3-6', '/2-8', '/?', '/2>6', '/6>2']
MOSHES = ['\\2', '\\3', '\\4', '\\2-6', '\\?', '\\3<', '\\4x2', '\\2x3']
def scatter_glitch(g, rng, p):
    """GLITCH cells: a ratchet (/) goes in an empty cell right before a number (it rolls that note), a datamosh (\\) in an empty cell right after a number (it replays what came before).
    p = the chance each such empty cell gets one.  Nothing is drawn when p is 0, so a grid made without it is the same as before."""
    if p <= 0: return 0
    n = 0
    for row in g:
        for c in range(len(row)):
            if row[c] is not None: continue
            before = c > 0 and isinstance(row[c - 1], int) and not isinstance(row[c - 1], bool) and row[c - 1] > 0
            after = c + 1 < len(row) and isinstance(row[c + 1], int) and not isinstance(row[c + 1], bool) and row[c + 1] > 0
            if not (before or after) or rng.random() >= p: continue
            if after and (not before or rng.random() < 0.75): row[c] = RATCHETS[int(rng.integers(len(RATCHETS)))]
            elif before: row[c] = MOSHES[int(rng.integers(len(MOSHES)))]
            else: continue
            n += 1
    return n

CUT_KINDS = [  # (weight, where it makes sense, tokens)
    (3, 'after', [';2', ';3', ';4', ';?', ';2-5']),                       # dropouts: right after a note, so the line goes quiet
    (3, 'after', ['(4', '(8', '(4x2', '(6<', '(8<', '(?', '(3-6']),       # time-slice repeats and reversed slices: right after notes, so there is something to repeat
    (1, 'after', ['<3', '<4', '<6', '<?', '<4x2']),                       # jump cuts back
    (1, 'after', ['[2', '[3', '[4']),                                     # jump cuts forward
    (2, 'before2', ['{3', '{4', '{?']),                                   # shuffles: before at least two cells
    (2, 'before', [')1', ')2', ')4', ')?']),                              # a note length: right before a note
]
def scatter_cuts(g, rng, p):
    """CUTS: chops and edits (; dropout, ( slice repeat / reverse, < [ jump cuts, { shuffle, ) note length) dropped into empty cells where they make sense.  p = the chance each eligible empty cell gets one;
    nothing is drawn when p is 0, so a grid made without it is the same as before."""
    if p <= 0: return 0
    def num(x): return isinstance(x, int) and not isinstance(x, bool) and x > 0
    n = 0
    for row in g:
        for c in range(len(row)):
            if row[c] is not None or rng.random() >= p: continue
            after = c > 0 and num(row[c - 1]); before = c + 1 < len(row) and num(row[c + 1]); before2 = c + 2 < len(row) and num(row[c + 1]) and num(row[c + 2])
            opts = [(w, t) for (w, where, t) in CUT_KINDS if (where == 'after' and after) or (where == 'before' and before) or (where == 'before2' and before2)]
            if not opts: continue
            tot = sum(w for w, _ in opts); x = rng.random() * tot; acc = 0
            for w, t in opts:
                acc += w
                if x < acc: row[c] = t[int(rng.integers(len(t)))]; n += 1; break
    return n

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out', nargs='?'); ap.add_argument('--family', default='restless', choices=['still', 'restless'])
    ap.add_argument('--seed', type=int, default=None); ap.add_argument('--rows', type=int, default=64); ap.add_argument('--cols', type=int, default=8)
    ap.add_argument('--assign', default=''); ap.add_argument('--mutate', type=float, default=.4)
    ap.add_argument('--ops', default='all', choices=['all', 'none'])
    ap.add_argument('--cuts', type=float, default=0.0)            # chance of a chop / edit cell in each eligible empty cell (0 = none, 0.12 = some, 0.3 = lots)
    ap.add_argument('--glitch', type=float, default=0.0)          # chance of a ratchet / datamosh cell in each eligible empty cell (0 = none, 0.06 = some, 0.15 = lots)
    ap.add_argument('--pool', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pool.json'))
    ap.add_argument('--style', default='melody', choices=['melody', 'rhythm', 'both']); ap.add_argument('--max', type=int, default=999999); ap.add_argument('--candidates', type=int, default=1); ap.add_argument('--list', action='store_true')
    a = ap.parse_args()
    pool = json.load(open(a.pool)) if os.path.exists(a.pool) else {}
    if a.list:
        print(json.dumps({'pool': {k: v['desc'] for k, v in pool.items()}, 'generated': GENERATED,
                          'math': {k: v[0] for k, v in mathseq.SEQUENCES.items()}, 'roles': ROLES, 'rhythm_roles': RHYTHM_ROLES, 'ops': len(ALL_OPS)})); return
    seed = a.seed if a.seed is not None else int(time.time() * 1000) % 1000000
    fixed = dict(kv.split('=') for kv in a.assign.split(',') if '=' in kv)
    best = None
    for k in range(a.candidates):
        rng = np.random.default_rng(seed * 1000 + k)
        used, src, src_cols = set(), {}, []
        for ci in range(max(8, a.cols)):
            sv = fixed.get(ROLES[ci]) if ci < 8 else None
            if not sv or sv == 'auto' or (sv not in pool and sv not in GENERATED and sv not in mathseq.SEQUENCES): sv = pick_any(pool, rng, used)
            src_cols.append(sv); used.add(sv)
        src = {ROLES[i]: src_cols[i] for i in range(8)}
        rhy = None
        if a.style == 'rhythm':
            g = build_stepseq(a.rows, a.family, src, pool, rng, a.mutate)
        else:
            g = build_notes(a.rows, a.family, src_cols, pool, rng, a.max, max(8, a.cols))
            scatter_ops(g, a.family, rng, a.mutate, a.ops, a.max)
            scatter_glitch(g, rng, a.glitch)
            scatter_cuts(g, rng, a.cuts)
            if a.style == 'both': rhy = build_stepseq(a.rows, a.family, src, pool, rng, a.mutate, melody=g)
        sc, rates = (score(g, a.family) if a.candidates > 1 else (0.0, [0.0] * 8))     # one honest candidate by default: nothing is picked for how it plays
        if best is None or sc < best[0]: best = (sc, g, src, rates, rhy)
    sc, g, src, rates, rhy = best
    RH_HEAD = [''] * len(g[0])
    write_csv(a.out, g, RH_HEAD)
    rfile = None
    if rhy is not None: rfile = a.out[:-4] + '_rhythm.csv' if a.out.endswith('.csv') else a.out + '_rhythm.csv'; write_csv(rfile, rhy, RH_HEAD)
    present = ops_present(g)
    print(json.dumps(dict(file=a.out, rhythm_file=rfile, seed=seed, family=a.family, style=a.style, sources=src, ops_used=len(present),
                          score=round(sc, 2))))

if __name__ == '__main__':
    main()
