# Music and sound for the first-cards update, 24 s, with the instruments of audio.py. python film/update_audio.py out.wav
import os
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'audio.py'), encoding='utf8').read()
def part(a, b): return src[src.index(a):src.index(b)] if b else src[src.index(a):]
exec(part('import sys', '# opening').replace('D = 48000, 46.0', 'D = 48000, 24.0'))
exec(part('def whoosh', 'for t in (.15, 2.0)'))
# bars of 2 s: beat from the first frame, thin under the burn, a held chord at the end
for b in range(10):
    t0 = b * 2; c = b % 4
    if t0 >= 19: break
    ink = t0 >= 14.9
    put(mus, pad([n - (12 if ink else 0) for n in CH[c]], 2.3), t0, .2)
    for k in range(4 if t0 < 18 else 2): put(mus, kick(), t0 + k * .5, .62 if not ink else .5); kicks.append(t0 + k * .5)
    for k in range(4 if t0 < 18 else 2): put(mus, bass(ROOT[c], .24), t0 + k * .5 + .25, .36)
    if not ink:
        for k in (1, 3): put(mus, clap(), t0 + k * .5, .3)
        for k in range(8): put(mus, hat(.1 if k % 2 else .035), t0 + k * .25, .1 if k % 2 else .05, .25)
        for k in (0, .75, 1.5): put(mus, stab(CH[c], .35), t0 + k, .16, -.2)
    for k in range(8 if t0 < 18 else 4):
        n = MEL[(b % 4) * 8 + k]
        if n and b: put(mus, box(n - (12 if ink else 0)), t0 + k * .25, .15, .35 * (-1) ** k)
put(mus, pad([41, 53, 57, 60, 65, 69], 5), 19, .42); put(mus, kick(), 19, .7)
for i, n in enumerate([65, 69, 72, 77, 81, 84, 89]): put(mus, box(n, 3), 19 + i * .09, .15, -.5 + i / 6)
exec(part('duck = np.ones', '# sound effects'))
put(fx, whoosh(.6), .05, .2); put(fx, boom(), 2.75, .6)
for i in range(26): put(fx, ping(1050 * 2 ** (i / 26)), .2 + i * .09, .045, rng.uniform(0, .7))
for i, t in enumerate((3.5, 4, 4.5, 5)): put(fx, whoosh(.45), t - .38, .24, .6); put(fx, pop(330 + 70 * i, .16), t, .42, .4); put(fx, ping(f(84 + [0, 4, 7, 12][i])), t, .16, .4)
put(fx, whoosh(.7), 8.6, .3)
for i, t in enumerate((9.5, 10, 10.5, 11, 11.5)): put(fx, clunk(), t + .08, .34, -.6 + i * .3); put(fx, ping(f(81 + [0, 3, 7, 10, 15][i])), t + .3, .15 + .03 * i, -.6 + i * .3)
for i in range(8): put(fx, ping(f(93 + [0, 3, 7, 12][i % 4])), 11.95 + i * .07, .08, .6)
put(fx, whoosh(.6)[::-1], 14.45, .32)
for i in range(9): t = 16.1 + (.9 + i * .26 if i else 0); put(fx, plop(1 if i == 0 else 1.7 + .13 * (i % 4)), t, .75 if i == 0 else .3, 0 if i == 0 else rng.uniform(-.7, .7))
for i in range(12): put(fx, tick(), 16.15 + i * .1, .1)
put(fx, whoosh(.7), 18.4, .3); put(fx, boom(), 19, .8)
exec(part('# room, level', None))
