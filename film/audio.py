# Music and sound effects for the intro, all made here from sums and noise. python film/audio.py out.wav
import sys, wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
SR, D = 48000, 46.0
rng = np.random.default_rng(7)
N = int(SR * D); mus = np.zeros((N, 2)); fx = np.zeros((N, 2)); kicks = []
T = lambda d: np.arange(int(SR * d)) / SR
f = lambda n: 440 * 2 ** ((n - 69) / 12)
def flt(x, kind, hz): return sosfilt(butter(2, hz, kind, fs=SR, output='sos'), x)
def put(bus, x, t, g=1, pan=0):
    i = int(t * SR); x = x[:max(0, N - i)]; a = (pan + 1) * np.pi / 4
    bus[i:i + len(x), 0] += x * g * np.cos(a) * 1.414; bus[i:i + len(x), 1] += x * g * np.sin(a) * 1.414
def noise(d): return rng.standard_normal(int(SR * d))
# instruments
def kick(): t = T(.32); return np.sin(2 * np.pi * (48 * t + 9 * (1 - np.exp(-t * 26)))) * np.exp(-t * 11) + flt(noise(.32), 'high', 3000) * np.exp(-t * 300) * .12
def clap(): t = T(.22); return flt(noise(.22), 'band', [900, 3800]) * (np.exp(-t * 24) + .6 * np.exp(-np.abs(t - .012) * 300)) * .7
def hat(d=.05): t = T(d); return flt(noise(d), 'high', 7500) * np.exp(-t * 3.6 / d)
def bass(n, d): t = T(d); p = f(n) * t; return flt(np.tanh(2 * (np.sin(2 * np.pi * p) + .45 * (2 * (p % 1) - 1))), 'low', 520) * np.minimum(1, t * 200) * np.exp(-t * 2.2) * np.minimum(1, (d - t) * 60)
def box(n, d=1.3): t = T(d); w = 2 * np.pi * f(n) * t; return (np.sin(w) + .32 * np.sin(2 * w) * np.exp(-t * 6) + .22 * np.sin(5.4 * w) * np.exp(-t * 22)) * np.exp(-t * 4.4) * np.minimum(1, t * 900)
def stab(ns, d): t = T(d); return flt(sum(2 * ((f(n) * k * t) % 1) - 1 for n in ns for k in (1, 1.006)), 'low', 2600) * np.exp(-t * 7) * np.minimum(1, t * 400) / 6
def pad(ns, d): t = T(d); return flt(sum(np.sin(2 * np.pi * f(n) * k * t + n) for n in ns for k in (.997, 1.003)), 'low', 1500) * np.minimum(1, t * 1.6) * np.minimum(1, (d - t) * 2) / 7
CH = [[53, 57, 60, 64], [57, 60, 64, 67], [50, 53, 57, 60], [58, 62, 65, 69]]; ROOT = [41, 45, 38, 34]
MEL = [77, None, 81, 84, None, 81, 79, 77, 76, None, 79, 84, None, 83, 79, 76, 74, None, 77, 81, None, 77, 76, 74, 74, None, 77, 82, None, 81, 77, 72]
# opening: a music box on its own
for i in range(16):
    n = MEL[i * 2 % 32] or MEL[i * 2 + 1]
    put(mus, box(n), .3 + i * .25, .13, (-1) ** i * .4)
put(mus, pad([41, 53, 57, 60, 64], 4.6), .1, .22)
# bars of 2 s from the landing of the machine at 4.9 s
for b in range(18):
    t0 = 4.9 + b * 2; c = b % 4; full = t0 < 20.8 or 26.8 < t0 < 35.8; crank = 20.8 < t0 < 24.8; tense = 24.8 < t0 < 26.8; ink = 35.8 < t0
    put(mus, pad([n + (0 if not ink else -12) for n in CH[c]], 2.3), t0, .2 if not crank else .07)
    if full:
        for k in range(4): put(mus, kick(), t0 + k * .5, .62); kicks.append(t0 + k * .5)
        for k in (1, 3): put(mus, clap(), t0 + k * .5, .3)
        for k in range(8): put(mus, hat(.1 if k % 2 else .035), t0 + k * .25 + (0 if k % 2 else .012), .1 if k % 2 else .05, .25)
        for k in range(4): put(mus, bass(ROOT[c], .24), t0 + k * .5 + .25, .36)
        for k in (0, .75, 1.5): put(mus, stab(CH[c], .35), t0 + k, .16, -.2)
        if b >= 2:
            for k in range(8):
                n = MEL[(b % 4) * 8 + k]
                if n: put(mus, box(n), t0 + k * .25, .15, .35 * (-1) ** k)
    if crank:
        for k in (0, 1): put(mus, kick(), t0 + k, .5)
        for k in range(8): put(mus, hat(.03), t0 + k * .25, .05, .3)
    if tense:
        for k in range(16): put(mus, clap(), t0 + k * .125, .03 + .012 * k)
    if ink:
        for k in (0, 1): put(mus, kick(), t0 + k, .45); kicks.append(t0 + k)
        for k in (0, .75, 1.25): put(mus, bass(ROOT[c], .4), t0 + k, .3)
        for k in range(4): n = MEL[(b % 4) * 8 + k * 2] or 72; put(mus, box(n - 12, 2), t0 + k * .5, .12, .3)
# last chord
put(mus, pad([41, 53, 57, 60, 65, 69], 5), 41, .42); put(mus, kick(), 41, .7)
for i, n in enumerate([65, 69, 72, 77, 81, 84, 89]): put(mus, box(n, 3), 41 + i * .09, .15, -.5 + i / 6)
for i, n in enumerate([77, 81, 84, 89]): put(mus, box(n, 2.5), 43 + i * .25, .09, .4 - i * .2)
duck = np.ones(N)
for k in kicks: i = int(k * SR); n = min(N - i, int(.28 * SR)); duck[i:i + n] = np.minimum(duck[i:i + n], .55 + .45 * np.linspace(0, 1, n))
mus *= duck[:, None] * .5 + .5
# sound effects
def whoosh(d, lo=300, hi=4500):
    x, t = noise(d), T(d); out = np.zeros_like(x); env = np.sin(np.pi * t / d) ** 2
    for k in range(6): c = lo * (hi / lo) ** (k / 5); out += flt(x, 'band', [c * .75, c * 1.3]) * np.exp(-((t / d - (k + .5) / 6) * 5) ** 2)
    return out * env
def boom(): t = T(1.3); return np.sin(2 * np.pi * (36 * t + 11 * (1 - np.exp(-t * 14)))) * np.exp(-t * 3.6) + flt(noise(1.3), 'low', 1400) * np.exp(-t * 16) * .7
def pop(hz=700, d=.09): t = T(d); return np.sin(2 * np.pi * (hz * t + hz * .5 * t * t / d)) * np.exp(-t * 38) * np.minimum(1, t * 1500)
def tick(): t = T(.05); return flt(noise(.05), 'band', [1800, 6000]) * np.exp(-t * 130) + np.sin(2 * np.pi * 1500 * t) * np.exp(-t * 160) * .4
def ping(hz): t = T(.5); return (np.sin(2 * np.pi * hz * t) + .5 * np.sin(2 * np.pi * hz * 2.76 * t) * np.exp(-t * 12)) * np.exp(-t * 11)
def clunk(): t = T(.4); return np.sin(2 * np.pi * 92 * t) * np.exp(-t * 19) + flt(noise(.4), 'band', [500, 2600]) * np.exp(-t * 48) * 1.1 + np.sin(2 * np.pi * 410 * t) * np.exp(-t * 40) * .5
def plop(k=1): t = T(.7); return np.sin(2 * np.pi * (110 * k * t + 160 * k * t * t)) * np.exp(-t * 7) * np.minimum(1, t * 300) + flt(noise(.7), 'band', [700, 5000]) * np.exp(-t * 9) * .22
def riser(d): t = T(d); return (flt(noise(d), 'high', 1500) * .5 + np.sin(2 * np.pi * (200 * t + 500 * t * t / d))* .4) * (t / d) ** 2.5
for t in (.15, 2.0): put(fx, whoosh(.7), t, .2)
put(fx, whoosh(.95, 200, 2500)[::-1], 3.95, .4); put(fx, boom(), 4.9, .85)
for i in range(110): put(fx, tick(), 5.35 + rng.beta(2, 2) * 1.15, .05 + .06 * rng.random(), rng.uniform(-.8, .8))
for t in (8.2, 14.4, 17.1, 20.6, 25.1, 31.4, 33.0): put(fx, whoosh(.6), t, .2)
for i in range(60): put(fx, pop(500 + 90 * (i % 9)), 9 + i * .1 + rng.random() * .05, .05, rng.uniform(-.2, .9))
put(fx, pop(420, .16), 10.65, .4, .4); put(fx, ping(1568), 11.3, .16, .4)
for i in range(45): put(fx, ping(1050 * 2 ** (i / 45)), 15.75 + i * .085, .055, rng.uniform(0, .7))
for k, n in enumerate((84, 88, 91, 96)): put(fx, ping(f(n)), 19.3 + k * .09, .2, .3)
for t in (21.6, 22.4, 23.2):
    put(fx, clunk(), t + .16, .62, -.3)
    for k in range(6): put(fx, tick(), t + k * .028, .14, -.3)
put(fx, clunk(), 24.2, .3, .3)
for t, g in ((24.95, .5), (25.5, .32), (26.05, .18)): put(fx, pop(190, .14), t, g, .3); put(fx, tick(), t, g * .5, .3)
put(fx, riser(1.0), 26.05, .2); put(fx, boom(), 27.05, .55); put(fx, pop(330, .2), 27.05, .5)
for i in range(12): put(fx, ping(f(84 + [0, 4, 7, 11, 12, 16][i % 6])), 27.1 + i * .07, .1, rng.uniform(-.7, .7))
put(fx, pop(600, .12), 32.0, .25, .4)
for i in range(15): put(fx, tick(), 32.35 + i * .13, .13, .4)
put(fx, whoosh(.6)[::-1], 35.6, .32)
HIT = [37.1] + [37.1 + .9 + i * .26 for i in range(1, 9)]
for i, t in enumerate(HIT): put(fx, plop(1 if i == 0 else 1.7 + .13 * (i % 4)), t, .75 if i == 0 else .3, 0 if i == 0 else rng.uniform(-.7, .7))
put(fx, whoosh(.8), 40.3, .3); put(fx, boom(), 41, .8)
# room, level, soft limit
t = T(1.6); ir = np.stack([flt(rng.standard_normal(len(t)), 'low', 5200) * np.exp(-t * 4.2) for _ in range(2)], 1); ir /= np.sqrt((ir ** 2).sum(0))
mix = mus * .95 + fx
mix += np.stack([fftconvolve((mus * .35 + fx * .5)[:, c], ir[:, c])[:N] for c in range(2)], 1) * .3
mix = np.tanh(flt(mix.T, 'high', 28).T * 1.25); mix *= 10 ** (-1.4 / 20) / np.abs(mix).max()
e = np.ones(N); e[-int(.7 * SR):] = np.linspace(1, 0, int(.7 * SR)); e[:480] = np.linspace(0, 1, 480); mix *= e[:, None]
with wave.open(sys.argv[1], 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype('<i2').tobytes())
