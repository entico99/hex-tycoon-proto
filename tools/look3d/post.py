"""Turns the rendered pictures into what the game loads. The glow of a kiln is what its lit picture adds. Usage: python post.py renders out"""
import numpy as np, sys, glob, os, shutil
from PIL import Image
a,b=sys.argv[1:3]; os.makedirs(b,exist_ok=True)
for f in sorted(glob.glob(a+'/*.png')):
    n=os.path.basename(f)[:-4]
    if 'lit' in n: continue
    Image.open(f).save(f'{b}/{n}.webp',quality=86,method=4)
for i in range(6):
    if not os.path.exists(f'{a}/kiln-lit-{i}.png') or not os.path.exists(f'{a}/kiln-{i}.png'): continue
    on,off=[np.asarray(Image.open(f'{a}/{n}-{i}.png').convert('RGBA')).astype(float) for n in('kiln-lit','kiln')]
    d=np.clip((on[...,:3]-off[...,:3]).max(-1)-6,0,None); k=np.clip(d/70,0,1)*on[...,3]/255
    Image.fromarray(np.dstack([on[...,:3],k*255]).astype('uint8')).save(f'{b}/kiln-glow-{i}.webp',quality=86,method=4)
for n in('ground','brine'): shutil.copy(f'{a}/{n}.webp',b)
# Clay comes out of the render too pale and pink.
for n in('pile-clay','find-clay'):
    if not os.path.exists(f'{a}/{n}.png'): continue
    c=np.asarray(Image.open(f'{a}/{n}.png').convert('RGBA')).astype(float); c[...,:3]=255*(c[...,:3]/255)**1.25*[.84,.70,.60]
    Image.fromarray(c.astype('uint8')).save(f'{b}/{n}.webp',quality=86,method=4)
