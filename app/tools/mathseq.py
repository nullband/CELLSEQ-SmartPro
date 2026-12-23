"""mathseq.py - integer / number-theory sequences as 0..1 sources for gen_grid.py.
Each entry: name -> (description, function(n_terms, rng) -> list of floats in 0..1)."""
import math
import numpy as np

def _norm_mod(seq, m):
    return [(int(x) % m) / (m - 1) for x in seq]

def _runsum_mod(seq, m):
    out, s = [], 0
    for x in seq:
        s += int(x); out.append((s % m) / (m - 1))
    return out

def fibonacci(n, rng):
    a, b, o = 0, 1, []
    for _ in range(n + 40): o.append(a); a, b = b, a + b
    return _norm_mod(o[20:], 13)

def lucas(n, rng):
    a, b, o = 2, 1, []
    for _ in range(n + 40): o.append(a); a, b = b, a + b
    return _norm_mod(o[20:], 11)

def pell(n, rng):
    a, b, o = 0, 1, []
    for _ in range(n + 40): o.append(a); a, b = b, 2 * b + a
    return _norm_mod(o[20:], 14)

def padovan(n, rng):
    p = [1, 1, 1]
    for i in range(n + 40): p.append(p[-2] + p[-3])
    return _norm_mod(p[10:], 11)

def _primes(k):
    out, c = [], 2
    while len(out) < k:
        if all(c % p for p in out if p * p <= c): out.append(c)
        c += 1
    return out

def primes(n, rng):
    return _norm_mod(_primes(n + 60)[30:], 17)

def primegaps(n, rng):
    p = _primes(n + 90)
    return _norm_mod([(p[i + 1] - p[i]) // 2 for i in range(len(p) - 1)][40:], 8)

def collatz(n, rng):
    out, s = [], int(rng.integers(7, 97))
    while len(out) < n + 20:
        x = s
        while x != 1 and len(out) < n + 20:
            out.append(x); x = x // 2 if x % 2 == 0 else 3 * x + 1
        s += int(rng.integers(1, 9))
    return _norm_mod(out[:n + 20], 16)

def thuemorse(n, rng):
    t = lambda k: bin(k).count('1') & 1
    return _runsum_mod([t(i) + 2 * t(i // 3) + 3 * t(i // 5) for i in range(n + 20)], 9)

def recaman(n, rng):
    seen, a, o = {0}, 0, [0]
    for i in range(1, n + 40):
        b = a - i
        if b < 0 or b in seen: b = a + i
        seen.add(b); a = b; o.append(a)
    return _norm_mod(o[20:], 16)

def vandercorput(n, rng):
    def vdc(k):
        x, d = 0.0, 0.5
        while k: x += d * (k & 1); k >>= 1; d /= 2
        return x
    return [vdc(i + int(rng.integers(0, 64))) for i in range(n)]

def golden(n, rng):
    phi = (math.sqrt(5) - 1) / 2; s = rng.random()
    return [((i + 1) * phi + s) % 1.0 for i in range(n)]

def _pi_digits(k):
    q, r, t, kk, m, x = 1, 0, 1, 1, 3, 3; out = []
    while len(out) < k:
        if 4 * q + r - t < m * t:
            out.append(m); q, r, m = 10 * q, 10 * (r - m * t), (10 * (3 * q + r)) // t - 10 * m
        else:
            q, r, t, kk, m, x = q * kk, (2 * q + r) * x, t * x, kk + 1, (q * (7 * kk + 2) + r * x) // (t * x), x + 2
    return out

def pi_digits(n, rng):
    return [d / 9 for d in _pi_digits(n + 400)[int(rng.integers(0, 380)):][:n]]

def e_digits(n, rng):
    N = n + 420; scale = 10 ** (N + 10); tot, term, k = 0, scale, 1
    while term:
        tot += term; term //= k; k += 1
    s = str(tot)[:N]
    return [int(ch) / 9 for ch in s[int(rng.integers(1, 380)):][:n]]

def sqrt2_digits(n, rng):
    N = n + 420; s = str(math.isqrt(2 * 10 ** (2 * N)))
    return [int(ch) / 9 for ch in s[int(rng.integers(1, 380)):][:n]]

def kolakoski(n, rng):
    k = [1, 2, 2]; i = 2
    while len(k) < n + 40:
        k += [1 + (len(k) % 2 == 0 and 1 or 0) if False else (3 - k[-1])] * k[i]; i += 1
    return _runsum_mod(k[20:n + 20], 8)

def lookandsay(n, rng):
    s, digits = '1', ''
    while len(digits) < n + 20:
        digits += s
        out, i = '', 0
        while i < len(s):
            j = i
            while j < len(s) and s[j] == s[i]: j += 1
            out += str(j - i) + s[i]; i = j
        s = out
    return _runsum_mod([int(c) for c in digits[:n + 20]], 9)[10:]

def hofstadterq(n, rng):
    q = [0, 1, 1]
    for i in range(3, n + 40):
        q.append(q[i - q[i - 1]] + q[i - q[i - 2]])
    return _norm_mod(q[20:], 12)

def stern(n, rng):
    s = [0, 1]
    for i in range(2, n + 40):
        s.append(s[i // 2] if i % 2 == 0 else s[i // 2] + s[i // 2 + 1])
    return _norm_mod(s[10:], 10)

def graycode(n, rng):
    o = int(rng.integers(0, 64))
    return _norm_mod([(i + o) ^ ((i + o) >> 1) for i in range(n)], 16)

def sierpinski(n, rng):
    flat, r = [], 0
    while len(flat) < n + 40:
        flat += [1 if (r & k) == k else 0 for k in range(r + 1)]; r += 1
    return _runsum_mod(flat[10:n + 10], 8)

def golomb(n, rng):
    g = [0, 1, 2, 2]
    for i in range(4, n + 40): g.append(1 + g[i - g[g[i - 1]]])
    return _norm_mod(g[10:], 12)

def triangular(n, rng):
    return _norm_mod([i * (i + 1) // 2 for i in range(n)], 12)

def squares(n, rng):
    return _norm_mod([i * i for i in range(n)], 11)

def euclid_rhythm(n, rng):
    k, m = int(rng.integers(3, 8)), int(rng.integers(8, 17))
    bits = [((i * k) % m) < k for i in range(m)]
    return _runsum_mod([int(bits[i % m]) * (1 + i // m % 3) for i in range(n)], 5)

def debruijn(n, rng):
    k, m = 4, 3; a = [0] * k * m; seq = []
    def db(t, p):
        if t > m:
            if m % p == 0: seq.extend(a[1:p + 1])
        else:
            a[t] = a[t - p]; db(t + 1, p)
            for j in range(a[t - p] + 1, k): a[t] = j; db(t + 1, t)
    db(1, 1)
    return [seq[(i + int(rng.integers(0, len(seq)))) % len(seq)] / (k - 1) for i in range(n)]

SEQUENCES = {
    'fibonacci': ('Fibonacci mod 13 - golden-ratio growth folded onto the scale', fibonacci),
    'lucas': ('Lucas numbers mod 11 - Fibonacci\'s darker sibling', lucas),
    'pell': ('Pell numbers mod 14 - silver-ratio growth', pell),
    'padovan': ('Padovan mod 11 - plastic-number spiral', padovan),
    'primes': ('prime numbers mod 17 - irregular but never random', primes),
    'primegaps': ('gaps between primes - a rhythm that never repeats', primegaps),
    'collatz': ('Collatz 3n+1 orbits - climbs, crashes, always resolves', collatz),
    'thuemorse': ('Thue-Morse (layered) - fair, never periodic', thuemorse),
    'recaman': ('Recaman - hops back and forth, revisiting pitches', recaman),
    'vandercorput': ('van der Corput - fills the range evenly, no clumps', vandercorput),
    'golden': ('golden-ratio steps - the most even spread possible', golden),
    'pi': ('digits of pi', pi_digits),
    'e': ('digits of e', e_digits),
    'sqrt2': ('digits of the square root of 2', sqrt2_digits),
    'kolakoski': ('Kolakoski - a sequence that describes itself', kolakoski),
    'lookandsay': ('look-and-say - 1, 11, 21, 1211 ...', lookandsay),
    'hofstadterq': ('Hofstadter Q - chaotic self-referencing recurrence', hofstadterq),
    'stern': ('Stern diatomic - fractal, from the Calkin-Wilf tree', stern),
    'graycode': ('Gray code - one bit changes at a time', graycode),
    'sierpinski': ('Sierpinski (Pascal mod 2) - fractal triangle read as a line', sierpinski),
    'golomb': ('Golomb - the sequence counts its own repeats', golomb),
    'triangular': ('triangular numbers mod 12', triangular),
    'squares': ('square numbers mod 11', squares),
    'euclid_rhythm': ('Euclidean rhythm k-of-n', euclid_rhythm),
    'debruijn': ('de Bruijn B(4,3) - every 3-note phrase exactly once', debruijn),
}

def series(name, n, rng):
    x = np.array(SEQUENCES[name][1](n + 8, rng), float)[:n]
    lo, hi = x.min(), x.max()
    return (x - lo) / (hi - lo) if hi > lo else np.full(n, .5)
