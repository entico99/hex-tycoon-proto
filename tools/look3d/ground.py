"""The ground and the brine: seamless tiles, made from height maps. Usage: python ground.py out-folder"""
import numpy as np, sys
from PIL import Image
N=2048; rng=np.random.default_rng(5); U=N/14  # pixels per side of a hex
fx=np.fft.fftfreq(N)*N; FX,FY=np.meshgrid(fx,fx); K=np.hypot(FX,FY); K[0,0]=1
def noise(beta,lo=0,hi=1e9):
    f=np.fft.fft2(rng.standard_normal((N,N)))*K**(-beta/2)*(K>=lo)*(K<=hi); f[0,0]=0; n=np.fft.ifft2(f).real; return (n-n.mean())/n.std()
def blur(a,s): return np.fft.ifft2(np.fft.fft2(a)*np.exp(-2*(np.pi*K/N*s)**2)).real
def cells(cnt,warp):
    from scipy.spatial import cKDTree
    p=rng.random((cnt,2))*N; yy,xx=np.mgrid[0:N,0:N].astype(float)
    q=np.stack([(xx+warp*noise(3.2,2,60))%N,(yy+warp*noise(3.2,2,60))%N],-1)
    d,i=cKDTree(p,boxsize=N).query(q.reshape(-1,2),k=2,workers=4); return (d[:,1]-d[:,0]).reshape(N,N),i[:,0].reshape(N,N)
def shade(h,c,amb=.62,sun=.60,ao=14):
    gx=(np.roll(h,-1,1)-np.roll(h,1,1))/2; gy=(np.roll(h,-1,0)-np.roll(h,1,0))/2
    L=np.array([-1,-1.05,1.75]); L/=np.linalg.norm(L); n=1/np.sqrt(gx**2+gy**2+1); l=np.clip((-gx*L[0]-gy*L[1]+L[2])*n,0,None)/L[2]
    o=np.clip(1+(h-blur(h,ao))*.035,.45,1.12); return c*(amb*o+sun*l*o)[...,None]
def mix(a,b,t): t=np.clip(t,0,1)[...,None]; return np.array(a)*(1-t)+np.array(b)*t
def save(img,name): Image.fromarray(np.clip(img,0,255).astype('uint8')).save(f'{sys.argv[1]}/{name}.webp',quality=88,method=6)
big=noise(3,1,9); mid=noise(3.1,3,70); fine=noise(1.6,40)
e1,_=cells(210,18); where=np.clip(noise(3,1,6)*.55+.45,0,1)
e2,i2=cells(2600,9)
h=mid*4.2+fine*.38+np.clip(big,-2,2)*3
crack=np.exp(-(e1/5.0)**2)*(.12+.88*where**2)
h-=crack*5; h-=np.exp(-(e2/2.6)**2)*1.0*where
h+=np.clip(e1/26,0,1)*4*where   # plates stand up a little at their edges
pe,pi=cells(5200,0); r=rng.random(5200)[pi]; peb=(r>.955)*np.clip(pe-5,0,5)*.8; h+=peb
t=.5+.22*mid+.13*fine+.10*big
c=mix((70,57,46),(95,79,63),t); c=c*(1-.26*crack[...,None]); c=np.where((peb>.3)[...,None],mix((74,68,62),(112,104,94),.5+.3*fine),c)
save(shade(h,c),'ground')
w=noise(3.2,2,40); rip=noise(3.4,14,60)
save(shade(rip*2.2,mix((17,66,70),(33,98,98),.5+.28*w),.8,.3),'brine')
