#!/usr/bin/env python3
"""Regenerates the Classic theme modes inside public/index.html.   python3 tools/gen-themes.py
It reads every <style> block of the dark Aquaration stylesheet, writes light "classic" copies of the rules that use the dark palette
(scoped under html[data-theme^="classic"], colours replaced by --cl-* variables), and adds the hand-made old-Roblox forum / group rules.
The result is stored between the THEME-MODES markers in index.html, so it can be run again after editing the main CSS."""
import re, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); P = os.path.join(HERE, '..', 'public', 'index.html')
src = open(P, encoding='utf8').read()
S, E = '/*THEME-MODES-START*/', '/*THEME-MODES-END*/'
base = re.sub(re.escape(S) + r'.*?' + re.escape(E), '', src, flags=re.S)
css = '\n'.join(re.findall(r'<style[^>]*>(.*?)</style>', base, re.S))
css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)

BG = {}
for c in '0d2747': pass
for c in ['#0d2747']: BG[c] = '--cl-surface'
for c in ['#12335a', '#16324b', '#17344e', '#173651', '#183854', '#183752', '#153048', '#1a3c59', '#142e45', '#153047', '#153149', '#16334d', '#1a3c5a', '#173f8e']: BG[c] = '--cl-alt'
for c in ['#18406c', '#1e4c7c', '#17344e']: BG[c] = '--cl-alt2'
BG['#071a33'] = '--cl-page'; BG['#06284d'] = '--cl-nav'
BG['#163d5a'] = '--cl-btn1'
for c in ['#0fa7c6', '#0e9ebb', '#0d93ad', '#0e9ab6', '#0b8097', '#0ea5c9']: BG[c] = '--cl-btn2'
BG['#0b788e'] = '--cl-btn3'
TX = {}
for c in ['#dbeaf8', '#e3f1ff', '#dcebff', '#d6e6ff']: TX[c] = '--cl-text'
for c in ['#8fb0cf', '#a9c3dc', '#8db0d3', '#a0d0f4', '#aec8e8', '#bcd3f2']: TX[c] = '--cl-muted'
TX['#53d8ea'] = '--cl-link'
BD = {'#1c4573': '--cl-border', '#25507f': '--cl-border', '#0e6a94': '--cl-border'}
OT = {'#153f8a': '--cl-btn3', '#0b1d4d': '--cl-btn3'}

def pick(prop, val):
    p = prop.strip().lower()
    if p.startswith('background'): m = BG
    elif p == 'color': m = TX
    elif p.startswith('border') or p == 'outline' or p.startswith('outline'): m = dict(BD, **BG)
    else: m = dict(OT, **BG)
    def rep(mo):
        h = mo.group(0).lower(); v = m.get(h)
        if not v and m is not TX and (p.startswith('background') or p.startswith('border')):
            r, g, b = int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)       # any other dark navy background -> light panel grey
            if max(r, g, b) < 0x48 and b >= r and p.startswith('background'): v = '--cl-alt'
        return 'var(%s)' % v if v else mo.group(0)
    return re.sub(r'#[0-9a-fA-F]{6}\b', rep, val)

def fix_decl(prop, val):
    p = prop.strip().lower(); v = pick(p, val)
    if p == 'border-radius' or p.startswith('border-') and p.endswith('radius'):
        if re.search(r'999|50%', v) and re.fullmatch(r'\s*50%\s*', v): pass          # circles stay round
        elif re.search(r'\d', v) and not re.fullmatch(r'\s*(0|1px|2px|3px)\s*', v): v = 'var(--cl-radius)'
    if p in ('font', 'font-family') and 'Source Sans Pro' in v: v = v.replace('"Source Sans Pro"', 'var(--cl-font-name)').replace("'Source Sans Pro'", 'var(--cl-font-name)')
    return v

PRE = 'html[data-theme^="classic"]'
def scope(sel):
    out = []
    for part in sel.split(','):
        t = part.strip()
        if not t or t.startswith(':root'): continue
        if t.startswith('html'): out.append(PRE + t[4:])
        elif t.startswith('body'): out.append(PRE + ' ' + t)
        else: out.append(PRE + ' ' + t)
    return ','.join(out)

def rules(text):
    i, n = 0, len(text)
    while i < n:
        j = text.find('{', i)
        if j < 0: break
        head = text[i:j].strip(); depth, k = 1, j + 1
        while k < n and depth:
            if text[k] == '{': depth += 1
            elif text[k] == '}': depth -= 1
            k += 1
        yield head, text[j + 1:k - 1]; i = k

def convert(text):
    out = []
    for head, body in rules(text):
        if head.startswith('@media') or head.startswith('@supports'):
            inner = convert(body)
            if inner: out.append(head + '{' + inner + '}')
            continue
        if head.startswith('@'): continue
        decls = []
        for d in re.split(r';(?![^()]*\))', body):
            if ':' not in d: continue
            prop, val = d.split(':', 1)
            if prop.strip().startswith('--') or 'data:' in val: continue
            nv = fix_decl(prop, val)
            if nv.strip() != val.strip(): decls.append(prop.strip() + ':' + nv.strip())
        if decls:
            s = scope(head)
            if s: out.append(s + '{' + ';'.join(decls) + '}')
    return '\n'.join(out)

gen = convert(css)

# inline style="color:#xxxxxx" colours written by the page scripts
inl = set()
for st in re.findall(r'style=\\?["\']([^"\']*)', base):
    for prop, h in re.findall(r'((?:background|border)?-?color|background|border[\w-]*)\s*:\s*(#[0-9a-fA-F]{6})\b', st): inl.add((prop.strip().lower(), h.lower()))
extra = []
for prop, h in sorted(inl):
    m = BG if prop.startswith('background') else TX if prop == 'color' else BD if prop.startswith('border') else None
    if m and h in m:
        css_prop = 'background' if prop.startswith('background') else ('color' if prop == 'color' else prop)
        extra.append('%s [style*="%s:%s"]{%s:var(%s)!important}' % (PRE, prop, h, css_prop, m[h]))

HAND = open(os.path.join(HERE, 'classic-hand.css'), encoding='utf8').read()
block = S + '\n' + gen + '\n' + '\n'.join(extra) + '\n' + HAND + '\n' + E
tag = '<style id="theme-modes">' + block + '</style>'
if '<style id="theme-modes">' in base:
    out = re.sub(r'<style id="theme-modes">.*?</style>', lambda m: tag, base, flags=re.S)
else:
    k = base.index('</style>', base.index('<style id="aquaration-theme">')) + len('</style>')
    out = base[:k] + '\n' + tag + base[k:]
open(P, 'w', encoding='utf8').write(out)
print('theme css: %d bytes (%d generated rules, %d inline fixes)' % (len(block), gen.count('{'), len(extra)))
