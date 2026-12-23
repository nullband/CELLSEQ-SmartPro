"""bangsim.py - a faithful Python port of CELLSEQ's bang engine (cellseq.js tick/execOperator),
used by gen_grid.py to TEST generated grids without ever starting the app or making a sound.

Cells: None = empty, int = number, str = operator (first char, e.g. 'S', '~1-4:1', '$20').
Voice of a note = the column it fires in (8 columns -> 8 voices).
"""
import random, re

LOOP_PATIENCE = 16

class Bang:
    __slots__ = ('id', 'r', 'c', 'dr', 'dc', 'dead', 'pause', 'accel', 'orbit', 'oidx', 'osteps', 'lastNorm',
                 'accent', 'since', 'lastPos', 'visits')
    def __init__(self, i, r, c, dr=0, dc=1):
        self.id = i; self.r = r; self.c = c; self.dr = dr; self.dc = dc; self.dead = False; self.pause = 0
        self.accel = 0; self.orbit = False; self.oidx = 0; self.osteps = 0; self.lastNorm = None
        self.accent = False; self.since = 0; self.lastPos = None; self.visits = {}

class Sim:
    def __init__(self, grid, seed=0, cols=8):
        self.g = [list(row) for row in grid]
        self.rows = len(self.g); self.cols = cols
        self.rnd = random.Random(seed)
        self.tick = 0; self.ver = 0; self.nid = 0
        self.bangs = []; self.later = []                   # later: (tick, 'respawn')
        self.interrupt = 0
        self.events = []                                   # (tick, voice, value, kind)
        self.max_bangs = 1
        self.spawn(0, 0, 0, 1)

    # -- helpers ------------------------------------------------------------
    def cell(self, r, c):
        if r < 0 or r >= self.rows or c < 0 or c >= self.cols: return None
        return self.g[r][c]
    def set(self, r, c, v):
        self.g[r][c] = v; self.ver += 1
    def row_end(self, r):
        for c in range(self.cols - 1, -1, -1):
            if self.g[r][c] is not None: return c
        return -1
    def spawn(self, r, c, dr=0, dc=1):
        if len(self.bangs) >= 48: return                      # sim only: keeps a runaway pile of bangs from stalling the test
        r = max(0, min(self.rows - 1, r)); c = max(0, min(self.cols - 1, c))
        self.nid += 1; self.bangs.append(Bang(self.nid, r, c, dr, dc))

    # -- operators ----------------------------------------------------------
    def exec_op(self, op, b, raw):
        rows, cols = self.rows, self.cols
        if op == 'A': b.accel = max(2, b.since or 4)
        elif op == 'B': b.r = min(rows - 1, b.r + 1); b.dr = 0; b.dc = 1
        elif op == 'C': b.r = rows // 2; b.c = cols // 2
        elif op == 'D':
            if b.lastNorm is not None: b.lastNorm = min(35, b.lastNorm * 2)
        elif op == 'E': b.dr = 0; b.dc = 1
        elif op == 'F': b.dr = -b.dr; b.dc = -b.dc
        elif op == 'G':
            if b.lastNorm is not None: self.events.append((self.tick, b.c, b.lastNorm, 'g'))
        elif op == 'H': b.pause = 2
        elif op == 'I': self.interrupt = 1
        elif op == 'J': self.spawn(b.r + 1, b.c, 1, 0); b.dr = 0; b.dc = 1
        elif op == 'K': b.dead = True; self.later.append(self.tick + 4)
        elif op == 'L':
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    if dr == 0 and dc == 0: continue
                    nr, nc = b.r + dr, b.c + dc
                    if 0 <= nr < rows and 0 <= nc < cols: self.set(nr, nc, None)
        elif op == 'M':
            if b.lastNorm is not None: b.lastNorm = (b.lastNorm * b.lastNorm) % 36
        elif op == 'N': b.dr = -1; b.dc = 0
        elif op == 'O': b.orbit = True; b.osteps = 4; b.oidx = 0
        elif op == 'P':
            for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                self.spawn((b.r + dr) % rows, (b.c + dc) % cols, dr, dc)
        elif op == 'Q':
            for x in self.bangs: x.c = b.c
        elif op == 'R': b.c = 0; b.dr = 0; b.dc = 1
        elif op == 'S': b.dr = 1; b.dc = 0
        elif op == 'T': t = b.dr; b.dr = b.dc; b.dc = -t
        elif op == 'U': t = b.dr; b.dr = -b.dc; b.dc = t
        elif op == 'V':
            pr, pc = b.r - b.dr, b.c - b.dc
            if 0 <= pr < rows and 0 <= pc < cols: self.set(pr, pc, None)
        elif op == 'W': b.dr = 0; b.dc = -1
        elif op == 'X': b.r = rows - 1; b.c = cols - 1
        elif op == 'Y': b.r = 0; b.c = cols - 1
        elif op == 'Z': b.r = 0; b.c = 0
        elif op in '#_': pass
        elif op == '*': self.spawn(rows - 1, 0, 0, 1)
        elif op == ':':
            self.spawn(b.r, b.c, 0, 1); self.spawn(b.r, b.c, 0, -1); b.dead = True
        elif op == '!': b.accent = True
        elif op == '?':
            for c in range(cols):
                if isinstance(self.g[b.r][c], int): self.set(b.r, c, self.rnd.randint(1, 12))
        elif op == '@':
            for x in self.bangs:
                if x.id != b.id: x.dead = True
            b.dr = 0; b.dc = 1
        elif op == '^':
            for r, c in ((0, 0), (0, cols - 1), (rows - 1, 0), (rows - 1, cols - 1)): self.spawn(r, c, 0, 1)
        elif op == '$':
            m = re.match(r'^\$(\d+)', raw); p = min(100, int(m.group(1))) if m else 15
            run = []
            c = b.c + 1
            while c < cols and len(run) < 16 and isinstance(self.g[b.r][c], int): run.append(c); c += 1
            if len(run) >= 2:
                vals = [self.g[b.r][c] for c in run]; first = vals.pop(0)
                top = max(1, max(self.g[b.r][c] for c in run))
                vals.append(1 + self.rnd.randrange(top) if self.rnd.random() * 100 < p else first)
                for c, v in zip(run, vals): self.set(b.r, c, v)
        elif op == '~':
            m = re.match(r'^~(?:(\d+)-(\d+))?(?::(\d+))?', raw)
            lo = int(m.group(1)) if m and m.group(1) else 1
            hi = max(int(m.group(2)), lo) if m and m.group(2) else 16
            st = max(1, int(m.group(3))) if m and m.group(3) else 1
            x = self.cell(b.r, b.c + 1)
            if isinstance(x, int):
                v = x + (-st if self.rnd.random() < .5 else st)
                if v < lo: v = lo + (lo - v)
                if v > hi: v = hi - (v - hi)
                self.set(b.r, b.c + 1, max(lo, min(hi, v)))
        # '%' tempo offset: no effect on note order

    # -- one tick -----------------------------------------------------------
    def step(self):
        self.tick += 1
        for t in [t for t in self.later if t <= self.tick]:
            self.later.remove(t); self.spawn(0, 0, 0, 1)
        if self.interrupt > 0:
            self.interrupt -= 1; return
        nxt = []
        i = 0
        while i < len(self.bangs):                          # list can grow while we walk it (as in the JS for-of)
            b = self.bangs[i]; i += 1
            if b.dead: continue
            if b.pause > 0: b.pause -= 1; nxt.append(b); continue
            if b.orbit and b.osteps > 0:
                dr, dc = ((-1, 0), (0, 1), (1, 0), (0, -1))[b.oidx % 4]
                b.r = max(0, min(self.rows - 1, b.r + dr)); b.c = max(0, min(self.cols - 1, b.c + dc))
                b.oidx += 1; b.osteps -= 1
                if b.osteps <= 0: b.orbit = False
                b.since += 1; nxt.append(b); continue
            steps = 1
            if b.accel > 0: steps = 2; b.accel -= 1
            for _ in range(steps):
                if b.dr == 0 and b.dc == 1:
                    b.c += 1
                    if b.c >= self.cols or b.c > self.row_end(b.r): b.c = 0; b.r = (b.r + 1) % self.rows
                elif b.dr == 0 and b.dc == -1:
                    b.c -= 1
                    if b.c < 0: b.c = self.cols - 1; b.r = (b.r - 1) % self.rows
                else:
                    b.r = (b.r + b.dr) % self.rows; b.c = (b.c + b.dc) % self.cols
            b.since += steps
            pos = (b.r, b.c)
            if b.lastPos == pos:
                b.c = (b.c + 1) % self.cols
                if b.c == 0: b.r = (b.r + 1) % self.rows
                b.dr = 0; b.dc = 1; b.lastPos = None
            else:
                b.lastPos = pos
            if LOOP_PATIENCE > 0:
                lc = self.cell(b.r, b.c)
                sig = 'e' if lc is None else ('n%d' % lc if isinstance(lc, int) else 'o' + lc)
                key = b.r * 4096 + b.c; e = b.visits.get(key)
                if e and e['sig'] == sig and e['ver'] == self.ver and self.tick - e['t'] < 512:
                    e['n'] += 1; e['t'] = self.tick
                else:
                    b.visits[key] = dict(n=1, sig=sig, t=self.tick, ver=self.ver)
                cur = b.visits[key]
                if cur['n'] >= LOOP_PATIENCE:
                    far = max(b.visits)
                    b.r = far // 4096; b.c = far % 4096
                    edge = self.cell(b.r, b.c)
                    while isinstance(edge, str) and b.c + 1 <= self.row_end(b.r) and isinstance(self.cell(b.r, b.c + 1), str) and self.cell(b.r, b.c + 1)[0].upper() == edge[0].upper():
                        b.c += 1
                    b.c += 1
                    if b.c >= self.cols or b.c > self.row_end(b.r): b.c = 0; b.r = (b.r + 1) % self.rows
                    b.dr = 0; b.dc = 1; b.visits = {}; b.lastPos = None
            cell = self.cell(b.r, b.c)
            if cell is None: nxt.append(b); continue
            if isinstance(cell, int):
                if cell == 0:
                    b.r = (b.r + 1) % self.rows; b.c = 0; b.dr = 0; b.dc = 1; b.since += 1
                else:
                    b.accent = False; b.lastNorm = cell
                    self.events.append((self.tick, b.c, cell, 'n')); b.since = 0
                    for _ in range(max(0, cell - 1)):
                        b.c += 1
                        if b.c >= self.cols or b.c > self.row_end(b.r): b.c = 0; b.r = (b.r + 1) % self.rows
                nxt.append(b); continue
            op = cell[0].upper()
            if op not in '#_': self.exec_op(op, b, cell)
            if not b.dead: nxt.append(b)
        self.bangs = [b for b in nxt if not b.dead]
        if not self.bangs:
            self.spawn(0, 0, 0, 1)
        self.max_bangs = max(self.max_bangs, len(self.bangs))

    def run(self, ticks):
        for _ in range(ticks): self.step()
        return self

    # -- report -------------------------------------------------------------
    def report(self, ticks):
        hits = [0] * 8; last = 0; longest = 0
        for t, v, val, kind in self.events:
            if kind == 'n': hits[v] += 1
            longest = max(longest, t - last); last = t
        longest = max(longest, ticks - last)
        return dict(rates=[h / (ticks / 8.0) for h in hits], max_bangs=self.max_bangs, longest_silence=longest,
                    notes=sum(hits), ops_seen=0)
