# Generates the classic catalog items (3D accessories/hair as .obj + thumbnails, clothes as 585x559 templates) into seed/classic/.
import math, json, os, random
from PIL import Image, ImageDraw
import numpy as np
OUT = os.path.join(os.path.dirname(__file__), '..', 'seed', 'classic'); os.makedirs(OUT, exist_ok=True)

class M:
    def __init__(s): s.v = []; s.f = []
    def add(s, v, f): o = len(s.v); s.v += v; s.f += [[i + o for i in q] for q in f]; return s
    def box(s, cx, cy, cz, sx, sy, sz):
        x, y, z = sx / 2, sy / 2, sz / 2
        v = [(cx + a * x, cy + b * y, cz + c * z) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)]
        f = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]
        return s.add(v, f)
    def lathe(s, prof, cx=0, cz=0, sx=1, sz=1, n=24):   # prof: [(radius, y)] bottom->top, revolved around Y
        v = []; f = []
        for r, y in prof:
            for k in range(n): a = 2 * math.pi * k / n; v.append((cx + r * sx * math.cos(a), y, cz + r * sz * math.sin(a)))
        for i in range(len(prof) - 1):
            for k in range(n):
                a = i * n + k; b = i * n + (k + 1) % n; f.append([a, b, b + n, a + n])
        return s.add(v, f)
    def dome(s, rx, ry, rz, cx=0, cy=0, cz=0, rings=8, n=20, frac=1.0):
        prof = []
        for i in range(rings + 1):
            t = (math.pi / 2) * frac * i / rings; prof.append((math.cos(t), math.sin(t)))
        v = []; f = []
        for c, sn in prof:
            for k in range(n): a = 2 * math.pi * k / n; v.append((cx + rx * c * math.cos(a), cy + ry * sn, cz + rz * c * math.sin(a)))
        for i in range(rings):
            for k in range(n): a = i * n + k; b = i * n + (k + 1) % n; f.append([a, b, b + n, a + n])
        return s.add(v, f)
    def sphere(s, r, cx, cy, cz, sx=1, sy=1, sz=1, rings=10, n=18):
        v = []; f = []
        for i in range(rings + 1):
            t = math.pi * i / rings
            for k in range(n): a = 2 * math.pi * k / n; v.append((cx + r * sx * math.sin(t) * math.cos(a), cy + r * sy * math.cos(t), cz + r * sz * math.sin(t) * math.sin(a)))
        for i in range(rings):
            for k in range(n): a = i * n + k; b = i * n + (k + 1) % n; f.append([a, b, b + n, a + n])
        return s.add(v, f)
    def cone(s, r, h, cx=0, cy=0, cz=0, n=16, sx=1, sz=1, tilt=(0, 0)):
        v = [(cx + r * sx * math.cos(2 * math.pi * k / n), cy, cz + r * sz * math.sin(2 * math.pi * k / n)) for k in range(n)] + [(cx + tilt[0], cy + h, cz + tilt[1])]
        f = [[k, (k + 1) % n, n] for k in range(n)]; return s.add(v, f)
    def wedge(s, pts):  # extruded polygon in XY with thickness in z: pts [(x,y)], z0,z1 given by last two entries
        return s
    def save(s, name):
        with open(os.path.join(OUT, name + '.obj'), 'w') as fh:
            fh.write('# Null classic item\n')
            for x, y, z in s.v: fh.write('v %.4f %.4f %.4f\n' % (x, y, z))
            for q in s.f: fh.write('f ' + ' '.join(str(i + 1) for i in q) + '\n')

def hexc(h): h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
def render(m, color, name, size=256):
    v = np.array(m.v, float); 
    ang = math.radians(-35); ca, sa = math.cos(ang), math.sin(ang); R1 = np.array([[ca, 0, sa], [0, 1, 0], [-sa, 0, ca]])
    ang2 = math.radians(18); cb, sb = math.cos(ang2), math.sin(ang2); R2 = np.array([[1, 0, 0], [0, cb, -sb], [0, sb, cb]])
    p = v @ R1.T @ R2.T
    mn, mx = p.min(0), p.max(0); sc = (size * .8) / max(mx[0] - mn[0], mx[1] - mn[1], 1e-6)
    ctr = (mn + mx) / 2
    pts = [(size / 2 + (q[0] - ctr[0]) * sc, size / 2 - (q[1] - ctr[1]) * sc, q[2]) for q in p]
    base = np.array(hexc(color), float); L = np.array([-.4, .7, -.6]); L /= np.linalg.norm(L)
    polys = []
    for q in m.f:
        P = [p[i] for i in q]; n = np.cross(P[1] - P[0], P[2] - P[0]); ln = np.linalg.norm(n)
        if ln < 1e-9: continue
        n /= ln
        if n[2] < 0: n = -n    # two-sided
        sh = .45 + .55 * max(0, float(n @ L)) + .1 * n[2]
        polys.append((sum(P[i][2] for i in range(len(P))) / len(P), [pts[i][:2] for i in q], tuple(int(min(255, c * sh)) for c in base)))
    polys.sort(key=lambda t: t[0])
    S = 2; im = Image.new('RGBA', (size * S, size * S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    for _, P, c in polys: d.polygon([(a * S, b * S) for a, b in P], fill=c + (255,), outline=tuple(int(x * .75) for x in c) + (255,))
    im.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, name + '.png'))

items = []
def item(key, name, desc, typ, price, color=None, mesh=None, offset=None, scale=None, thumbcolor=None):
    e = dict(key=key, name=name, description=desc, type=typ, price=price)
    if mesh is not None: mesh.save(key); render(mesh, color, key); e.update(file=key + '.obj', image=key + '.png', color=color)
    if offset: e['offset'] = offset
    if scale: e['scale'] = scale
    items.append(e); return e

# ------------------------------------------------------------------ hats
def hat(): return M()
m = hat(); m.lathe([(1.0, 0), (1.0, .2), (.62, .22), (.62, 1.0), (.45, 1.05)], n=24); item('beanie', 'Classic Beanie', 'A cosy knit beanie.', 'Hat', 12, '#2f6fd0', m)
m = hat(); m.lathe([(1.15, 0), (1.15, .12), (.7, .14), (.7, .62)], n=24); m.lathe([(.7, .62), (.55, .7)], n=24); m.dome(.7, .35, .7, cy=.55, rings=5); item('cap', 'Red Baseball Cap', 'The sporty classic.', 'Hat', 20, '#d23b3b', m)
m = hat(); m.cone(.95, 1.9, n=20); m.sphere(.14, 0, 1.95, 0); item('party', 'Party Hat', 'Time to celebrate!', 'Hat', 15, '#e44bb1', m)
m = hat(); m.lathe([(1.9, 0), (1.9, .1), (.7, .25), (.7, 1.0), (.55, 1.1)], n=26); item('cowboy', 'Cowboy Hat', 'Yeehaw.', 'Hat', 35, '#8b5a2b', m, scale=.65)
m = hat(); m.lathe([(1.5, 0), (1.5, .1), (.85, .2)], n=24); m.cone(.85, 2.3, cy=.2, n=22, tilt=(.35, 0)); item('wizard', 'Wizard Hat', 'Casts a spell on style.', 'Hat', 40, '#6a3fb5', m, scale=.75)
m = hat(); m.lathe([(.95, 0), (.95, .3), (1.05, .65), (1.05, .8), (.9, .95), (.9, 1.0)], n=24)
for i in range(5): a = i * 2 * math.pi / 5; m.cone(.12, .45, cx=.95 * math.cos(a), cy=.95, cz=.95 * math.sin(a), n=6)
item('crown', 'Golden Crown', 'For royalty only.', 'Hat', 60, '#f2c230', m, scale=.8)
m = hat(); m.dome(1.12, .8, 1.0, rings=7); m.lathe([(1.12, 0), (1.15, .06)], n=24)
m.cone(.18, .9, cx=1.15, cy=.25, n=8, tilt=(.5, 0)); m.cone(.18, .9, cx=-1.15, cy=.25, n=8, tilt=(-.5, 0)); item('viking', 'Viking Helmet', 'Horns included.', 'Hat', 45, '#9aa0a6', m, scale=.8)
m = hat(); m.dome(.95, .6, .95, rings=5); m.box(0, .75, 0, .12, .25, .12); m.box(0, .9, 0, 1.9, .05, .18); m.box(0, .9, 0, .18, .05, 1.9); item('prop', 'Propeller Cap', 'Spin to win.', 'Hat', 30, '#3aa8e8', m)
m = hat(); m.lathe([(.9, .4), (1.1, .45), (1.1, .5), (.9, .55), (.9, .4)], n=24); item('halo', 'Angel Halo', 'Floating just above.', 'Hat', 50, '#ffe27a', m, offset={'x': 0, 'y': .25, 'z': 0})
m = hat(); m.cone(.22, .75, cx=.7, cy=0, n=8, tilt=(.1, 0)); m.cone(.22, .75, cx=-.7, cy=0, n=8, tilt=(-.1, 0)); item('horns', 'Devil Horns', 'Mischief managed.', 'Hat', 30, '#c1272d', m, offset={'x': 0, 'y': -.1, 'z': 0})
m = hat(); m.cone(.3, .65, cx=.6, cz=0, n=3, sz=.5); m.cone(.3, .65, cx=-.6, cz=0, n=3, sz=.5); item('cat', 'Cat Ears', 'Purrfect.', 'Hat', 20, '#222222', m, offset={'x': 0, 'y': -.1, 'z': 0})
m = hat(); m.sphere(.28, .45, .85, 0, sy=2.6, sz=.7); m.sphere(.28, -.45, .85, 0, sy=2.6, sz=.7); item('bunny', 'Bunny Ears', 'Hop hop.', 'Hat', 20, '#f5f5f5', m, offset={'x': 0, 'y': -.1, 'z': 0})
m = hat(); m.cone(.85, 1.5, n=18); m.lathe([(.95, 0), (.95, .12)], n=18); item('cone', 'Traffic Cone', 'Caution: stylish.', 'Hat', 10, '#f26a1b', m)
m = hat(); m.lathe([(.8, 0), (.8, .5)], n=22); m.sphere(.85, 0, .9, 0, sy=.7, rings=8); item('chef', 'Chef Hat', 'Top chef.', 'Hat', 18, '#fafafa', m)
m = hat(); m.lathe([(1.0, 0), (1.0, .28), (1.0, .3), (.7, .32), (.7, .35)], n=24); m.box(0, .6, 0, 1.5, .5, .2); item('visor', 'Sun Visor', 'Shade on a budget.', 'Hat', 12, '#ffd23f', m)
# top hat uses the project's sample mesh
import shutil, subprocess
src = os.path.join(os.path.dirname(__file__), '..', 'samples', 'top_hat.obj'); shutil.copy(src, os.path.join(OUT, 'tophat.obj'))
verts = []; faces = []
for line in open(src):
    t = line.split()
    if t and t[0] == 'v': verts.append(tuple(map(float, t[1:4])))
    elif t and t[0] == 'f': faces.append([int(x.split('/')[0]) - 1 for x in t[1:]])
tm = M(); tm.v = verts; tm.f = faces; render(tm, '#1b1b1b', 'tophat'); items.append(dict(key='tophat', name='Black Top Hat', description='A gentleman\'s classic.', type='Hat', price=25, file='tophat.obj', image='tophat.png', color='#1b1b1b'))

# ------------------------------------------------------------------ hair   (cap base at y=0, placed over the head with a -0.5 offset)
HO = {'x': 0, 'y': -.5, 'z': 0}
def cap(m, ry=.75): m.dome(1.1, ry, .62, rings=7, n=22); return m
m = cap(M()); m.box(0, .15, -.55, 2.05, .3, .16); item('bowl', 'Bowl Cut', 'Simple and neat.', 'Hair', 15, '#6b4226', m, offset=HO)
m = cap(M()); [m.cone(.2, .55, cx=-.8 + i * .32, cy=.55 + (.15 if i % 2 else 0), cz=-.1 + (i % 3 - 1) * .2, n=6) for i in range(6)]; item('spiky', 'Spiky Hair', 'Gravity-defying.', 'Hair', 20, '#151515', m, offset=HO)
m = cap(M()); m.box(0, -.7, .5, 2.2, 1.7, .22); m.box(1.08, -.5, .1, .2, 1.2, .9); m.box(-1.08, -.5, .1, .2, 1.2, .9); item('long', 'Long Hair', 'Flows past the shoulders.', 'Hair', 30, '#e8c15a', m, offset=HO)
m = M(); m.box(0, .55, 0, .3, .5, 1.1); m.box(0, .9, .25, .3, .35, .8); item('mohawk', 'Red Mohawk', 'Loud and proud.', 'Hair', 22, '#d62828', m, offset={'x': 0, 'y': -.4, 'z': 0})
m = M(); m.sphere(1.0, 0, .25, .1, sx=1.2, sy=.95, sz=1.0, rings=10); item('afro', 'Big Afro', 'Maximum volume.', 'Hair', 28, '#1c1c1c', m, offset={'x': 0, 'y': -.2, 'z': 0})
m = cap(M()); m.sphere(.38, 1.2, -.3, 0, sy=1.8); m.sphere(.38, -1.2, -.3, 0, sy=1.8); item('pigtails', 'Pink Pigtails', 'Cute and bouncy.', 'Hair', 25, '#ff7ac6', m, offset=HO)
m = cap(M()); m.sphere(.35, 0, -.1, .8, sy=2.4, sx=1); m.box(0, .2, .5, .6, .3, .3); item('ponytail', 'Ponytail', 'Sporty and practical.', 'Hair', 22, '#7a4a2a', m, offset=HO)
m = cap(M()); m.sphere(.5, 0, .85, 0); item('bun', 'Top Bun', 'Tied up high.', 'Hair', 20, '#f2f2f2', m, offset=HO)
m = cap(M(), .8); [m.sphere(.28, math.cos(a) * .85, .35 + (i % 2) * .1, math.sin(a) * .5) for i, a in enumerate([k * math.pi / 6 for k in range(0, 13)])]; item('curly', 'Curly Hair', 'Bouncy curls.', 'Hair', 24, '#4b2e1a', m, offset=HO)
m = cap(M()); m.box(0, -.2, .55, 2.2, 1.2, .18); item('bob', 'Blue Bob', 'A sharp bob cut.', 'Hair', 24, '#2b6fd6', m, offset=HO)
m = cap(M()); m.sphere(.3, .95, .1, -.3, sy=1.2); m.sphere(.3, -.95, .1, -.3, sy=1.2); m.box(0, .1, -.57, 2.0, .35, .16); item('emo', 'Side Fringe', 'Swept over the face.', 'Hair', 18, '#2a2a2a', m, offset=HO)
m = M(); m.dome(1.1, .5, .62, rings=5); item('buzz', 'Buzz Cut', 'Short and clean.', 'Hair', 8, '#8a6a3b', m, offset={'x': 0, 'y': -.45, 'z': 0})

# ------------------------------------------------------------------ face / neck / back / shoulder
m = M(); m.box(.48, 0, 0, .8, .32, .08); m.box(-.48, 0, 0, .8, .32, .08); m.box(0, .08, 0, .25, .06, .08); item('shades', 'Cool Shades', 'Look cool, feel cool.', 'Face Accessory', 15, '#111111', m, offset={'x': 0, 'y': .05, 'z': 0})
m = M(); m.sphere(.2, 0, 0, 0); item('nose', 'Clown Nose', 'Honk.', 'Face Accessory', 8, '#e6212b', m, offset={'x': 0, 'y': -.1, 'z': 0})
m = M(); m.box(0, 0, 0, .3, .25, .2); m.cone(.28, .4, cx=.4, n=3); m.cone(.28, .4, cx=-.4, n=3); item('bowtie', 'Red Bow Tie', 'Fancy.', 'Neck', 10, '#cf2330', m)
m = M(); m.box(0, 0, .45, 1.5, 1.8, .55); m.box(0, -.3, .85, 1.1, .8, .25); item('backpack', 'Green Backpack', 'Carries your stuff.', 'Back', 25, '#3f8f4a', m, offset={'x': 0, 'y': .3, 'z': 0})
m = M()
for sgn in (1, -1):
    for i in range(4): m.box(sgn * (1.1 + i * .55), .6 - i * .35, 0, .6, .22, .08 + .02 * i)
item('wings', 'Angel Wings', 'Soar above the rest.', 'Back', 70, '#fafafa', m, offset={'x': 0, 'y': .5, 'z': .2})
m = M(); m.sphere(.5, 0, 0, 0, sy=.6); item('pads', 'Shoulder Pad', 'Armor up.', 'Shoulder', 20, '#7d8590', m, offset={'x': .2, 'y': 0, 'z': 0})
m = M(); m.box(0, 0, 0, 1.2, .35, .5); m.box(0, .02, -.26, .5, .2, .06); item('belt', 'Utility Belt', 'Always prepared.', 'Waist', 18, '#6b4a2b', m)

# ------------------------------------------------------------------ clothing templates (585x559)
TW, TH = 585, 559
REG = dict(tf=(231, 74, 128, 128), tb=(427, 74, 128, 128), tr=(165, 74, 64, 128), tl=(361, 74, 64, 128), tt=(231, 8, 128, 64), tbo=(231, 204, 128, 64),
           rf=(217, 355, 64, 128), rr=(19, 355, 64, 128), rb=(85, 355, 64, 128), rl=(151, 355, 64, 128), rt=(217, 289, 64, 64), rbo=(217, 485, 64, 64),
           lf=(308, 355, 64, 128), lr=(374, 355, 64, 128), lb=(440, 355, 64, 128), ll=(506, 355, 64, 128), lt=(308, 289, 64, 64), lbo=(308, 485, 64, 64))
TORSO = ['tf', 'tb', 'tr', 'tl', 'tt', 'tbo']; ARMS = ['rf', 'rr', 'rb', 'rl', 'rt', 'rbo', 'lf', 'lr', 'lb', 'll', 'lt', 'lbo']
def fill(d, keys, col):
    for k in keys: x, y, w, h = REG[k]; d.rectangle([x, y, x + w - 1, y + h - 1], fill=col)
def thumb_from(tex, kind, name):
    parts = []
    if kind == 'Shirt':
        im = Image.new('RGBA', (256, 128), (0, 0, 0, 0))
        for k, x in (('rf', 0), ('tf', 64), ('lf', 192)): rx, ry, w, h = REG[k]; im.paste(tex.crop((rx, ry, rx + w, ry + h)), (x, 0))
    else:
        im = Image.new('RGBA', (128, 150), (0, 0, 0, 0)); rx, ry, w, h = REG['tf']; im.paste(tex.crop((rx, ry + 88, rx + w, ry + h)), (0, 0))
        for k, x in (('rf', 0), ('lf', 64)): rx, ry, w, h = REG[k]; im.paste(tex.crop((rx, ry, rx + w, ry + h)).crop((0, 0, 64, 110)), (x, 40))
    s = 256 / max(im.size); im = im.resize((int(im.size[0] * s), int(im.size[1] * s)), Image.NEAREST)
    c = Image.new('RGBA', (256, 256), (0, 0, 0, 0)); c.paste(im, ((256 - im.size[0]) // 2, (256 - im.size[1]) // 2)); c.save(os.path.join(OUT, name + '_thumb.png'))
def shirt(key, name, desc, price, body, sleeve, deco=None):
    t = Image.new('RGBA', (TW, TH), (0, 0, 0, 0)); d = ImageDraw.Draw(t); fill(d, TORSO, body); fill(d, ARMS, sleeve)
    if deco: deco(d)
    t.save(os.path.join(OUT, key + '.png')); thumb_from(t, 'Shirt', key); items.append(dict(key=key, name=name, description=desc, type='Shirt', price=price, image=key + '.png', thumb=key + '_thumb.png'))
def pants(key, name, desc, price, col, deco=None):
    t = Image.new('RGBA', (TW, TH), (0, 0, 0, 0)); d = ImageDraw.Draw(t); x, y, w, h = REG['tf']; d.rectangle([x, y + 88, x + w - 1, y + h - 1], fill=col); x, y, w, h = REG['tb']; d.rectangle([x, y + 88, x + w - 1, y + h - 1], fill=col)
    for k in ('tr', 'tl'): x, y, w, h = REG[k]; d.rectangle([x, y + 88, x + w - 1, y + h - 1], fill=col)
    fill(d, ['tbo'], col); fill(d, ARMS, col)
    if deco: deco(d)
    t.save(os.path.join(OUT, key + '.png')); thumb_from(t, 'Pants', key); items.append(dict(key=key, name=name, description=desc, type='Pants', price=price, image=key + '.png', thumb=key + '_thumb.png'))
def tee(key, name, desc, price, draw):
    t = Image.new('RGBA', (128, 128), (0, 0, 0, 0)); d = ImageDraw.Draw(t); draw(d); t.save(os.path.join(OUT, key + '.png'))
    th = Image.new('RGBA', (256, 256), (0, 0, 0, 0)); th.paste(t.resize((200, 200), Image.NEAREST), (28, 28)); th.save(os.path.join(OUT, key + '_thumb.png'))
    items.append(dict(key=key, name=name, description=desc, type='T-Shirt', price=price, image=key + '.png', thumb=key + '_thumb.png'))
def stripes(c):
    def f(d):
        for k in ('tf', 'tb', 'tr', 'tl'):
            x, y, w, h = REG[k]
            for yy in range(y + 8, y + h, 24): d.rectangle([x, yy, x + w - 1, yy + 9], fill=c)
        for k in ('rf', 'rr', 'rb', 'rl', 'lf', 'lr', 'lb', 'll'):
            x, y, w, h = REG[k]
            for yy in range(y + 8, y + h, 24): d.rectangle([x, yy, x + w - 1, yy + 9], fill=c)
    return f
def zipper(d): x, y, w, h = REG['tf']; d.rectangle([x + 62, y, x + 65, y + h - 1], fill=(200, 200, 200)); [d.rectangle([x + 20, y + 30 + i * 30, x + 40, y + 36 + i * 30], fill=(30, 30, 30)) for i in range(3)]
def plaid(d):
    for k in TORSO[:4] + ARMS[:2] + ARMS[6:8]:
        x, y, w, h = REG[k]
        for xx in range(x + 4, x + w, 20): d.rectangle([xx, y, xx + 5, y + h - 1], fill=(170, 30, 30))
        for yy in range(y + 4, y + h, 20): d.rectangle([x, yy, x + w - 1, yy + 5], fill=(20, 20, 20))
def nmark(d):
    x, y, w, h = REG['tf']; d.rectangle([x + 40, y + 36, x + 50, y + 92], fill=(255, 255, 255)); d.rectangle([x + 78, y + 36, x + 88, y + 92], fill=(255, 255, 255)); d.polygon([(x + 40, y + 36), (x + 52, y + 36), (x + 88, y + 92), (x + 76, y + 92)], fill=(255, 255, 255))
shirt('shirt_blue', 'Classic Blue Shirt', 'Simple, clean, classic.', 10, (45, 100, 200), (45, 100, 200))
shirt('shirt_red', 'Red Long Sleeve', 'A bold red shirt.', 10, (200, 40, 45), (200, 40, 45))
shirt('shirt_stripe', 'Striped Shirt', 'Black and white stripes.', 15, (245, 245, 245), (245, 245, 245), stripes((20, 20, 20)))
shirt('shirt_jacket', 'Black Jacket', 'Zip it up.', 25, (28, 28, 30), (28, 28, 30), zipper)
shirt('shirt_plaid', 'Plaid Flannel', 'Cozy flannel.', 20, (205, 205, 200), (205, 205, 200), plaid)
shirt('shirt_green', 'Forest Green Sweater', 'Warm and green.', 15, (40, 120, 70), (40, 120, 70))
shirt('shirt_null', 'Null Hoodie', 'Official Null merch.', 35, (15, 15, 15), (15, 15, 15), nmark)
shirt('shirt_yellow', 'Sunny Yellow Shirt', 'Bright as the sun.', 10, (250, 205, 50), (250, 205, 50))
shirt('shirt_purple', 'Purple Tracksuit Top', 'Sporty.', 18, (110, 60, 170), (110, 60, 170), stripes((240, 240, 240)))
pants('pants_jeans', 'Blue Jeans', 'Never goes out of style.', 12, (40, 70, 130))
pants('pants_black', 'Black Pants', 'Goes with everything.', 12, (25, 25, 28))
pants('pants_khaki', 'Khaki Pants', 'Casual and neat.', 12, (190, 165, 110))
pants('pants_red', 'Red Track Pants', 'Run fast.', 14, (190, 40, 45), lambda d: [d.rectangle([REG[k][0] + 28, REG[k][1], REG[k][0] + 35, REG[k][1] + 127], fill=(245, 245, 245)) for k in ('rf', 'lf')])
pants('pants_camo', 'Camo Pants', 'Hard to spot.', 20, (80, 100, 60), lambda d: [d.ellipse([REG[k][0] + a, REG[k][1] + b, REG[k][0] + a + 22, REG[k][1] + b + 16], fill=(50, 65, 40)) for k in ('rf', 'lf', 'rb', 'lb') for a, b in ((8, 10), (30, 50), (12, 90))])
pants('pants_white', 'White Pants', 'Crisp and clean.', 12, (240, 240, 240))
def smiley(d): d.ellipse([14, 14, 114, 114], fill=(255, 215, 40), outline=(0, 0, 0), width=4); d.ellipse([40, 40, 52, 58], fill=(0, 0, 0)); d.ellipse([76, 40, 88, 58], fill=(0, 0, 0)); d.arc([36, 40, 92, 92], 20, 160, fill=(0, 0, 0), width=5)
def skull(d): d.rectangle([0, 0, 127, 127], fill=(15, 15, 15)); d.ellipse([34, 18, 94, 78], fill=(245, 245, 245)); d.rectangle([48, 70, 80, 98], fill=(245, 245, 245)); d.ellipse([44, 40, 58, 56], fill=(15, 15, 15)); d.ellipse([70, 40, 84, 56], fill=(15, 15, 15))
def heart(d): d.rectangle([0, 0, 127, 127], fill=(250, 235, 240)); d.polygon([(64, 108), (20, 60)] + [(20, 40), (36, 24), (52, 28), (64, 44), (76, 28), (92, 24), (108, 40), (108, 60)], fill=(220, 30, 70))
def nlogo(d): d.rectangle([0, 0, 127, 127], fill=(0, 0, 0)); d.rectangle([32, 28, 44, 100], fill=(255, 255, 255)); d.rectangle([84, 28, 96, 100], fill=(255, 255, 255)); d.polygon([(32, 28), (46, 28), (96, 100), (82, 100)], fill=(255, 255, 255))
def pizza(d): d.rectangle([0, 0, 127, 127], fill=(255, 245, 225)); d.polygon([(64, 112), (16, 28), (112, 28)], fill=(240, 190, 80), outline=(160, 90, 30)); [d.ellipse([x, y, x + 14, y + 14], fill=(200, 40, 40)) for x, y in ((48, 40), (68, 52), (56, 70))]
def star(d): d.rectangle([0, 0, 127, 127], fill=(30, 40, 90)); c = (64, 66); pts = [(c[0] + (50 if i % 2 == 0 else 22) * math.sin(i * math.pi / 5), c[1] - (50 if i % 2 == 0 else 22) * math.cos(i * math.pi / 5)) for i in range(10)]; d.polygon(pts, fill=(255, 215, 40))
def rainbow(d): d.rectangle([0, 0, 127, 127], fill=(255, 255, 255)); [d.arc([14 + i * 8, 24 + i * 8, 114 - i * 8, 130 - i * 8], 180, 360, fill=c, width=8) for i, c in enumerate([(230, 30, 30), (250, 150, 20), (250, 220, 30), (50, 170, 70), (40, 110, 220), (130, 60, 190)])]
tee('tee_smiley', 'Smiley Tee', 'Keep smiling.', 8, smiley); tee('tee_skull', 'Skull Tee', 'Spooky.', 10, skull); tee('tee_heart', 'Heart Tee', 'Spread the love.', 8, heart)
tee('tee_null', 'Null Logo Tee', 'Rep the site.', 12, nlogo); tee('tee_pizza', 'Pizza Tee', 'Slice of life.', 8, pizza); tee('tee_star', 'Star Tee', 'You are a star.', 10, star); tee('tee_rainbow', 'Rainbow Tee', 'Taste the rainbow.', 8, rainbow)
json.dump(items, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)
print(len(items), 'items')
