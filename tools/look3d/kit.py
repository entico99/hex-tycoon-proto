"""Renders the pictures of the 3D look. One unit is the side of a hex. Usage: python kit.py out-folder name..."""
import bpy, math, random, sys
from mathutils import Vector, noise
OUT=sys.argv[1]; PX=220; ONLY=()
def reset(seed):
    global S,M
    bpy.ops.wm.read_factory_settings(use_empty=True); S=bpy.context.scene; random.seed(seed); M={}
    su=bpy.data.lights.new('s','SUN'); su.energy=4.6; su.angle=.05; su.color=(1,.90,.76)
    so=bpy.data.objects.new('s',su); d=Vector((1,-1.05,-1.75)); so.rotation_euler=d.to_track_quat('-Z','Y').to_euler(); S.collection.objects.link(so)
    w=bpy.data.worlds.new('w'); S.world=w; w.use_nodes=True
    bg=next(x for x in w.node_tree.nodes if x.type=='BACKGROUND'); bg.inputs[0].default_value=(.50,.58,.72,1); bg.inputs[1].default_value=.75
    S.render.engine='CYCLES'; S.cycles.device='CPU'; S.cycles.samples=28; S.cycles.use_denoising=True; S.cycles.max_bounces=5
    S.render.film_transparent=True; S.render.image_settings.color_mode='RGBA'; S.render.threads_mode='FIXED'; S.render.threads=1
    S.view_settings.view_transform='AgX'; S.view_settings.look='AgX - Medium High Contrast'
def mat(name,c1,c2,scale=8,rough=.85,bump=.4,metal=0,vary=0,trans=0):
    if name in M: return M[name]
    m=bpy.data.materials.new(name); m.use_nodes=True; n=m.node_tree.nodes; l=m.node_tree.links
    b=next(x for x in n if x.type=='BSDF_PRINCIPLED')
    g=n.new('ShaderNodeTexCoord'); o=n.new('ShaderNodeObjectInfo')
    add=n.new('ShaderNodeVectorMath'); geo=n.new('ShaderNodeNewGeometry'); l.new(geo.outputs['Position'],add.inputs[0]); l.new(o.outputs['Random'],add.inputs[1])
    t=n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=scale; t.inputs['Detail'].default_value=8; l.new(add.outputs[0],t.inputs['Vector'])
    ra=n.new('ShaderNodeValToRGB'); e=ra.color_ramp.elements; e[0].position=.33; e[1].position=.68; e[0].color=(*c1,1); e[1].color=(*c2,1); l.new(t.outputs[0],ra.inputs[0])
    hs=n.new('ShaderNodeHueSaturation'); mr=n.new('ShaderNodeMapRange'); mr.inputs['To Min'].default_value=1-vary; mr.inputs['To Max'].default_value=1+vary
    l.new(o.outputs['Random'],mr.inputs['Value']); l.new(mr.outputs[0],hs.inputs['Value']); l.new(ra.outputs[0],hs.inputs['Color']); l.new(hs.outputs[0],b.inputs['Base Color'])
    bu=n.new('ShaderNodeBump'); bu.inputs['Strength'].default_value=bump; bu.inputs['Distance'].default_value=.03; l.new(t.outputs[0],bu.inputs['Height']); l.new(bu.outputs[0],b.inputs['Normal'])
    b.inputs['Roughness'].default_value=rough; b.inputs['Metallic'].default_value=metal
    if trans: b.inputs['Transmission Weight'].default_value=trans
    M[name]=m; return m
def glowing(name,a,b_,power):
    m=mat(name,a,b_,9,.9,.6); n=m.node_tree.nodes; l=m.node_tree.links; b=next(x for x in n if x.type=='BSDF_PRINCIPLED')
    t=next(x for x in n if x.type=='TEX_NOISE'); r=n.new('ShaderNodeValToRGB'); e=r.color_ramp.elements; e[0].position=.36; e[1].position=.66; e[0].color=(.10,.004,0,1); e[1].color=(1,.20,.015,1)
    l.new(t.outputs[0],r.inputs[0]); l.new(r.outputs[0],b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value=power; return m
BRICK=lambda:mat('brick',(.105,.032,.018),(.31,.098,.046),6,.92,.55,vary=.42)
DARK=lambda:mat('soot',(.022,.018,.016),(.07,.055,.045),7,.95,.6)
STONE=lambda:mat('stone',(.085,.092,.098),(.22,.225,.22),8,.85,.5,vary=.22)
IRON=lambda:mat('iron',(.05,.045,.042),(.17,.13,.10),12,.5,.3,metal=.85)
WOOD=lambda:mat('wood',(.10,.055,.026),(.27,.165,.08),11,.85,.6,vary=.25)
PALE=lambda:mat('pale',(.50,.40,.27),(.72,.60,.42),9,.8,.3)
BASALT=lambda:mat('basalt',(.018,.020,.024),(.078,.083,.092),9,.7,.5,vary=.28)
QUARTZ=lambda:mat('quartz',(.45,.64,.74),(.88,.96,1),4,.1,.1,trans=.3)
PEAT=lambda:mat('peat',(.018,.011,.006),(.075,.043,.02),9,1,.9,vary=.3)
CLAY=lambda:mat('clay',(.33,.13,.06),(.55,.25,.13),7,.75,.5,vary=.12)
RESIN=lambda:mat('resin',(.8,.28,.02),(1,.5,.06),3,.1,.1,trans=.3)
boxes={}
def box(x,y,z,sx,sy,sz,m,rot=0,bev=.1,tilt=(0,0)):
    key=(round(sx,2),round(sy,2),round(sz,2),m.name)
    if key not in boxes or boxes[key][0] is not S:
        bpy.ops.mesh.primitive_cube_add(size=1); o=bpy.context.object; o.scale=(sx,sy,sz); bpy.ops.object.transform_apply(scale=True)
        b=o.modifiers.new('b','BEVEL'); b.width=min(sx,sy,sz)*bev*1.6; b.segments=2; bpy.ops.object.modifier_apply(modifier='b'); o.data.materials.append(m); boxes[key]=(S,o.data)
    else: o=bpy.data.objects.new('b',boxes[key][1]); S.collection.objects.link(o)
    o.location=(x,y,z); o.rotation_euler=(tilt[0],tilt[1],rot); return o
def prism(pts,z0,z1,m,bev=.02):
    n=len(pts); me=bpy.data.meshes.new('p'); me.from_pydata([(x,y,z0) for x,y in pts]+[(x,y,z1) for x,y in pts],[],[list(range(n))[::-1],list(range(n,2*n))]+[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)])
    o=bpy.data.objects.new('p',me); S.collection.objects.link(o); me.materials.append(m)
    if bev: b=o.modifiers.new('b','BEVEL'); b.width=bev; b.segments=2
    return o
def cyl(x,y,z,r,h,m,n=24,r2=None):
    bpy.ops.mesh.primitive_cone_add(vertices=n,radius1=r,radius2=r if r2 is None else r2,depth=h,location=(x,y,z+h/2)); o=bpy.context.object; o.data.materials.append(m)
    b=o.modifiers.new('b','BEVEL'); b.width=r*.1; b.segments=2; return o
def rock(x,y,z,r,m,flat=.75,sub=3):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub,radius=r,location=(x,y,z)); o=bpy.context.object; off=Vector((random.random()*99,0,0))
    for v in o.data.vertices:
        k=v.co/r; d,_=noise.voronoi(k*1.2+off); v.co*=.72+.45*d[0]; v.co.z*=flat
    o.data.materials.append(m); o.rotation_euler=(0,0,random.random()*6); return o
def crystal(x,y,z,r,L,m,tilt):
    me=bpy.data.meshes.new('c'); n=6; v=[(r*f*math.cos(i*math.pi/3),r*f*math.sin(i*math.pi/3),h) for f,h in((.8,0),(1,L*.7)) for i in range(n)]+[(0,0,L)]
    me.from_pydata(v,[],[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)]+[(n+i,n+(i+1)%n,2*n) for i in range(n)]); me.materials.append(m)
    o=bpy.data.objects.new('c',me); S.collection.objects.link(o); o.location=(x,y,z); o.rotation_euler=(tilt[0],tilt[1],random.random()*6)
def patch(r,m,edge=.16,h=.05):
    vs=[(0,0,h)];n=72
    for k in range(1,9):
        for i in range(n):
            t=i*2*math.pi/n; q=r*(1+edge*noise.fractal(Vector((math.cos(t)*1.6,math.sin(t)*1.6,random.seed and 3)),1,2,3))*k/8
            vs.append((q*math.cos(t),q*math.sin(t),h*(1-(k/8)**3)+.03*noise.noise(Vector((q*math.cos(t)*5,q*math.sin(t)*5,1)))*(k<8)-.01*(k==8)))
    fs=[(0,1+i,1+(i+1)%n) for i in range(n)]+[(1+(k-1)*n+i,1+k*n+i,1+k*n+(i+1)%n,1+(k-1)*n+(i+1)%n) for k in range(1,8) for i in range(n)]
    me=bpy.data.meshes.new('pa'); me.from_pydata(vs,[],fs); me.materials.append(m)
    for p in me.polygons: p.use_smooth=True
    S.collection.objects.link(bpy.data.objects.new('pa',me))
def shoot(name,wide,angles=(0,),z=0):
    print('built',name,len(S.objects),flush=True)
    bpy.ops.mesh.primitive_plane_add(size=12,location=(0,0,z)); c=bpy.context.object; c.is_shadow_catcher=True
    ca=bpy.data.cameras.new('c'); ca.type='ORTHO'; ca.ortho_scale=wide; co=bpy.data.objects.new('c',ca); co.location=(0,0,8); S.collection.objects.link(co); S.camera=co
    S.render.resolution_x=S.render.resolution_y=round(wide*PX)
    objs=[o for o in S.objects if o.type in('MESH',) and o is not c]+[o for o in S.objects if o.type=='LIGHT' and o.data.type!='SUN']
    e=bpy.data.objects.new('e',None); S.collection.objects.link(e)
    for o in objs: o.parent=e
    for i,a in enumerate(angles):
        if ONLY and i not in ONLY: continue
        e.rotation_euler=(0,0,-a); S.render.filepath=f'{OUT}/{name}{"-"+str(i) if len(angles)>1 else ""}.png'; bpy.ops.render.render(write_still=True)
ONE=250/116; LONG=450/116; SIX=[math.radians(30+60*i) for i in range(6)]
HULL=[(-1.509,.371),(-.866,.741),(-.5,.56),(.5,.56),(.866,.741),(1.509,.371)]; HULL=HULL+[(x,-y) for x,y in HULL[::-1]]
def inside(x,y,P):
    r=False
    for i in range(len(P)):
        (a,b),(c,d)=P[i],P[i-1]
        if (b>y)!=(d>y) and x<(c-a)*(y-b)/(d-b)+a: r=not r
    return r
stad=lambda x,y,h=.62: math.hypot(max(0,abs(x)-h),y)
def stadium(r,h=.62,n=20): return [(h+r*math.cos(t),r*math.sin(t)) for t in [(-.5+i/n)*math.pi for i in range(n+1)]]+[(-h-r*math.cos(t),-r*math.sin(t)) for t in [(-.5+i/n)*math.pi for i in range(n+1)]]
def along(P,step,closed=True):
    for i in range(len(P) if closed else len(P)-1):
        a,b=Vector(P[i]),Vector(P[(i+1)%len(P)]); L=(b-a).length
        if L<1e-6: continue
        k=max(1,round(L/step))
        for j in range(k): p=a+(b-a)*((j+.5)/k); yield p.x,p.y,math.atan2(b.y-a.y,b.x-a.x),L/k
def even(P,step):
    P=[Vector(p) for p in P]; P.append(P[0]); T=sum((P[i+1]-P[i]).length for i in range(len(P)-1)); k=round(T/step); s=T/k; at=s/2; done=0
    for i in range(len(P)-1):
        d=P[i+1]-P[i]; L=d.length
        while at<done+L and L>0: p=P[i]+d*((at-done)/L); yield p.x,p.y,math.atan2(d.y,d.x),s; at+=s
        done+=L
def hewn(name,c1,c2,vary):
    """Basalt with pits and tool marks."""
    if name in M: return M[name]
    m=mat(name,c1,c2,6,.82,.55,vary=vary); n=m.node_tree.nodes; l=m.node_tree.links; t=next(x for x in n if x.type=='TEX_NOISE'); b=next(x for x in n if x.type=='BSDF_PRINCIPLED'); old=next(x for x in n if x.type=='BUMP')
    t.inputs['Roughness'].default_value=.68
    v=n.new('ShaderNodeTexVoronoi'); v.inputs['Scale'].default_value=13; l.new(t.inputs['Vector'].links[0].from_socket,v.inputs['Vector'])
    bu=n.new('ShaderNodeBump'); bu.inputs['Strength'].default_value=.55; bu.inputs['Distance'].default_value=.035; l.new(v.outputs['Distance'],bu.inputs['Height']); l.new(old.outputs[0],bu.inputs['Normal']); l.new(bu.outputs[0],b.inputs['Normal']); return m
HEWN=lambda:hewn('hewn',(.019,.021,.024),(.088,.092,.098),.30)
FIRED=lambda:mat('fired',(.20,.062,.030),(.40,.145,.070),5,.88,.6,vary=.10)
def smooth(o,w,seg=3):
    b=o.modifiers.new('b','BEVEL'); b.width=w; b.segments=seg; b.limit_method='ANGLE'; b.angle_limit=.6; return o
def block(pts,z0,z1,m,gap=.007,w=.028):
    """One hewn block over the outline `pts`, a little smaller than its place, with worn edges."""
    c=[sum(p[i] for p in pts)/len(pts) for i in(0,1)]; out=[]
    for i,(x,y) in enumerate(pts):
        if i and math.hypot(x-pts[i-1][0],y-pts[i-1][1])<1e-4: continue
        d=math.hypot(x-c[0],y-c[1]); k=max(0,1-gap*1.35/d); out.append((c[0]+(x-c[0])*k,c[1]+(y-c[1])*k))
    area=sum(out[i-1][0]*p[1]-p[0]*out[i-1][1] for i,p in enumerate(out))
    return smooth(prism(out if area>0 else out[::-1],z0,z1,m,0),w)
def ring(cuts,inner,outer,z0,z1,m,jitter=.018,**k):
    """A wall of fitted blocks. `inner` and `outer` give a point for each place on the way round, `cuts` are where one block ends."""
    for p,q in zip(cuts,cuts[1:]+[cuts[0]+1]):
        n=max(2,round((q-p)*120)); at=[p+(q-p)*i/n for i in range(n+1)]
        block([inner(t%1) for t in at]+[outer(t%1) for t in at[::-1]],z0,z1+random.uniform(-jitter,jitter),m,**k)
def round_way(r,h=.62):
    """Places on a round of two straights and two bends, and the way out from each."""
    L=4*h+2*math.pi*r
    def at(t):
        d=t*L
        if d<2*h: return (-h+d,-r),(0,-1)
        d-=2*h
        if d<math.pi*r: a=-math.pi/2+d/r; return (h+r*math.cos(a),r*math.sin(a)),(math.cos(a),math.sin(a))
        d-=math.pi*r
        if d<2*h: return (h-d,r),(0,1)
        d-=2*h; a=math.pi/2+d/r; return (-h+r*math.cos(a),r*math.sin(a)),(math.cos(a),math.sin(a))
    return at
def hits(p,d,P):
    """Where the way out from a place meets an outline."""
    best=9
    for i in range(len(P)):
        (x1,y1),(x2,y2)=P[i-1],P[i]; ex,ey=x2-x1,y2-y1; det=d[0]*-ey+d[1]*ex
        if abs(det)<1e-9: continue
        u=((x1-p[0])*-ey+(y1-p[1])*ex)/det; v=(d[0]*(y1-p[1])-d[1]*(x1-p[0]))/det
        if u>0 and -1e-6<=v<=1+1e-6: best=min(best,u)
    return p[0]+d[0]*best,p[1]+d[1]*best
def arch(x,wide,r0,r1,z,m):
    n=14; prof=[(r1*math.cos(t),r1*1.0*math.sin(t)) for t in [math.pi*i/n for i in range(n+1)]]+[(r0*math.cos(t),r0*math.sin(t)) for t in [math.pi*(1-i/n) for i in range(n+1)]]
    k=len(prof); me=bpy.data.meshes.new('ar'); me.from_pydata([(x+s*wide/2,y,z+h) for s in(-1,1) for y,h in prof],[],[(i,(i+1)%k,k+(i+1)%k,k+i) for i in range(k)]+[(i,i+1,k-2-i,k-1-i) for i in range(n)]+[(k+k-1-i,k+k-2-i,k+i+1,k+i) for i in range(n)])
    me.materials.append(m); o=bpy.data.objects.new('ar',me); S.collection.objects.link(o); smooth(o,.016)
def chevron(x,z,m,s=1):
    a,b,t=.085*s,.115*s,.052*s
    block([(x+a,0),(x-a+t*0,b),(x-a-t,b),(x+a-t*1.5,0),(x-a-t,-b),(x-a,-b)],z-.05,z,m,gap=0,w=.008)
def kiln(lit):
    reset(7); j=lambda a:random.uniform(-a,a); m=HEWN(); fired=FIRED(); way=round_way(.435)
    foot=[(x*1.02,y*1.07) for x,y in HULL]; wall=[(x*.95,y*.96) for x,y in HULL]
    smooth(prism(foot[::-1],-.02,.17,m,0),.035)
    smooth(prism([(x*.90,y*.86) for x,y in HULL][::-1],.1,.20,DARK(),0),.01)
    # where blocks end: not at the corners of the building, so that each corner is one big block
    cuts=[0,.09,.18,.275,.335,.40,.5,.59,.68,.775,.835,.90]
    inner=lambda t:way(t)[0]
    ring(cuts,inner,lambda t:hits(*way(t),wall),.12,.46,m,w=.035)
    # a low step outside carries the wall
    ring([c+.045 for c in cuts],lambda t:hits(*way(t),[(x*.93,y*.93) for x,y in HULL]),lambda t:hits(*way(t),[(x*1.0,y*1.05) for x,y in HULL]),.10,.27,m,w=.028)
    prism(stadium(.455),.10,.205,mat('ash',(.07,.058,.047),(.18,.145,.112),7,1,.7),0)
    # the fire box: one fired clay body with thick arches over the coals
    rim=round_way(.170,.56)
    ring([0,.16,.32,.5,.66,.82],lambda t:(lambda p,d:(p[0]-d[0]*.075,p[1]-d[1]*.075))(*rim(t)),lambda t:rim(t)[0],.16,.40,fired,jitter=.004,gap=.004,w=.022)
    coal=glowing('coal',(.012,.010,.010),(.05,.04,.035),2.0 if lit else 0); prism(stadium(.13,.56),.14,.25,coal,0)
    lumps=[rock(0,0,.2,.045,coal,.9,2).data for _ in range(5)]
    for _ in range(95):
        x=random.uniform(-.68,.68); y=random.uniform(-.11,.11)
        if stad(x,y,.56)<.105:
            o=bpy.data.objects.new('l',random.choice(lumps)); S.collection.objects.link(o); o.location=(x,y,.27+j(.02)); o.rotation_euler=(j(3),j(3),j(3)); o.scale=[random.uniform(.75,1.3)]*3
    for x in(-.42,-.14,.14,.42): arch(x,.115,.09,.178,.34,fired)
    if lit:
        for i in range(5):
            li=bpy.data.lights.new('f','POINT'); li.energy=5.5; li.color=(1,.33,.06); li.shadow_soft_size=.07; lo=bpy.data.objects.new('f',li); lo.location=(-.56+i*.28,0,.56); S.collection.objects.link(lo)
    # two stout chimneys at the end where goods come out
    for y in(-.53,.53):
        smooth(cyl(.90,y,.40,.165,.13,m,8),.02); cyl(.90,y,.50,.125,.16,fired,20,.11); cyl(.90,y,.655,.075,.01,DARK() if not lit else glowing('throat',(.02,.01,.01),(.05,.03,.02),1.2),20)
    for x in(-1.22,1.24): chevron(x,.495,PALE())
    shoot('kiln-lit' if lit else 'kiln',LONG,SIX)
def hexa(r,t0=0): return [(r*math.cos(i*math.pi/3+t0),r*math.sin(i*math.pi/3+t0)) for i in range(6)]
def on_hex(r):
    def at(t): a=t*2*math.pi; k=r*math.cos(math.pi/6)/math.cos(a%(math.pi/3)-math.pi/6); return k*math.cos(a),k*math.sin(a)
    return at
def stockpile():
    reset(3); m=HEWN(); floor=hewn('floor',(.016,.017,.019),(.060,.063,.067),.2)
    smooth(prism(hexa(.90),-.02,.07,m,0),.03)
    prism(hexa(.70),.03,.075,DARK(),0)
    # the floor: one slab in the middle and six round it
    block(hexa(.30),.05,.10,floor,w=.014)
    ring([i/6 for i in range(6)],on_hex(.30),on_hex(.72),.05,.10,floor,jitter=.005,w=.014)
    # the wall: a big block on every corner, and one between
    c=.033; cuts=sorted(x%1 for i in range(6) for x in(i/6-c,i/6+c))
    tall=lambda i:.30 if i%2 else .235
    for i,(p,q) in enumerate(zip(cuts,cuts[1:]+[cuts[0]+1])):
        corner=abs(((p+q)/2*6+.5)%1-.5)<.1; r0,r1=(.618,.885) if corner else (.635,.86); n=12; at=[p+(q-p)*k/n for k in range(n+1)]
        block([on_hex(r0)(t%1) for t in (at[:1]+at[-1:] if corner else at)]+[on_hex(r1)(t%1) for t in at[::-1]],.04,(.31 if corner else .245)+random.uniform(-.008,.008),m,w=.034)
    shoot('stockpile',ONE)
def pile(good):
    reset(11); j=lambda a:random.uniform(-a,a); z0=.105
    if good in('basalt','clay','peatx'):
        m={'basalt':BASALT,'clay':CLAY}[good]()
        for k in range(46):
            t=random.random()*6.3; d=.46*math.sqrt(random.random()); rock(d*math.cos(t),d*math.sin(t),z0+.05+.26*(1-d/.5)*random.random(),random.uniform(.07,.13),m,.85)
    if good=='quartz':
        for k in range(60):
            t=random.random()*6.3; d=.42*math.sqrt(random.random()); crystal(d*math.cos(t),d*math.sin(t),z0+.04+.2*(1-d/.45)*random.random(),random.uniform(.03,.055),random.uniform(.14,.26),QUARTZ(),(j(1.5),j(1.5)))
    if good in('block','brick','peat'):
        m={'block':lambda:hewn('cut',(.030,.033,.037),(.115,.12,.128),.22),'brick':BRICK,'peat':PEAT}[good]()
        sx,sy,sz={'block':(.19,.19,.15),'brick':(.21,.10,.08),'peat':(.24,.13,.08)}[good]
        for lay,lim in enumerate((.50,.40,.24) if good=='block' else (.50,.47,.40,.30)):
            turn=lay%2 and good!='block'
            a,b=(sy,sx) if turn else (sx,sy)
            for p in range(-5,6):
                for q in range(-5,6):
                    x=p*(a+.012)+(.03*lay);y=q*(b+.012)
                    if math.hypot(abs(x)+a*.2,abs(y)+b*.2)<lim and random.random()>.06*lay: box(x+j(.006),y+j(.006),z0+sz*(lay+.5),sx,sy,sz-.008,m,(math.pi/2 if turn else 0)+j(.05 if good!='peat' else .1))
    shoot('pile-'+good,ONE,z=.105)
def find(kind,v):
    reset(20+v*7+len(kind)); j=lambda a:random.uniform(-a,a)
    around=lambda lo,hi:(lambda t,d:(d*math.cos(t),d*math.sin(t)))(random.random()*6.3,random.uniform(lo,hi))
    if kind=='basalt':
        a=.155; m=BASALT()
        for i in range(-5,6):
            for k in range(-5,6):
                x=a*1.74*(i+k/2)+j(.01); y=a*1.51*k; d=math.hypot(x+.06*(1-2*v),y)+.12*noise.noise(Vector((x*3,y*3,v*9)))
                if d<.70 and random.random()>.05+.4*(d>.52):
                    h=max(.07,.62*(1-d/.78)*random.uniform(.7,1.15)+.08); o=cyl(x,y,-.03,a*.97,h,m,6,a*.93); o.rotation_euler=(j(.035),j(.035),math.pi/6)
        for _ in range(16): x,y=around(.6,.84); rock(x,y,.02,random.uniform(.025,.06),m)
    if kind=='quartz':
        for c in range(5):
            x0,y0=(0,0) if c==0 else around(.3,.56)
            for k in range(8 if c==0 else 5):
                u=random.random()*6.3; l=random.uniform(.2,.95); crystal(x0,y0,-.03,random.uniform(.045,.09)*(1.2 if c==0 else .85),random.uniform(.25,.62)*(1.1 if c==0 else .75),QUARTZ(),(l*math.cos(u),l*math.sin(u)))
        for _ in range(12): x,y=around(.3,.78); rock(x,y,.01,random.uniform(.02,.05),mat('salt',(.36,.33,.30),(.66,.64,.60),8,.9,.5))
    if kind=='grove':
        patch(.80,PEAT())
        for k in range(3):
            t=k*2.1+v*.9+j(.3); d=random.uniform(.34,.48); x=d*math.cos(t); y=d*math.sin(t); r=random.uniform(.13,.19)
            cyl(x,y,0,r,.30,WOOD(),18,r*.86); cyl(x,y,.285,r*.74,.03,mat('heart',(.30,.17,.08),(.46,.29,.15),16,.9,.5),18)
            for c in range(7):
                u=c*.9+j(.3); L=random.uniform(.16,.30); box(x+(r+L*.38)*math.cos(u),y+(r+L*.38)*math.sin(u),.06,L,.05,.05,WOOD(),u,.3,(0,.3))
            rock(x+r*.85,y-r*.55,.22,r*.42,RESIN(),1).data.polygons.foreach_set('use_smooth',[True]*1280 if False else [True]*len(bpy.context.object.data.polygons))
        for k in range(70):
            x,y=around(.2,.76); box(x,y,.07,.012,.012,.17,mat('grass',(.13,.12,.035),(.30,.27,.08),6,.9,.1,vary=.3),0,.05,(j(.7),j(.7)))
    if kind=='burrow':
        earth=mat('earth',(.10,.065,.042),(.26,.175,.115),8,1,.8)
        for cx,cy,r in((.08,.08,.44),(-.44,-.40,.22)):
            for k in range(int(70*r/.44)):
                t=random.random()*6.3; d=r*random.uniform(.55,1.25); rock(cx+d*math.cos(t),cy+d*math.sin(t),.06+.20*(1-abs(d/r-.8)),random.uniform(.06,.11),earth,.8)
            cyl(cx,cy,.02,r*.52,.10,mat('hole',(.002,.002,.002),(.006,.005,.004),5,1,0),20)
        for k in range(16): x,y=around(.5,.8); rock(x,y,.01,random.uniform(.02,.045),earth)
    if kind=='clay':
        for k in range(40):
            x,y=around(.05,.72); rock(x,y,.01,random.uniform(.035,.11),CLAY(),.55)
    shoot(f'find-{kind}-{v}' if kind!='clay' else 'find-clay',ONE)
for job in sys.argv[2:]:
    a=job.split(':'); ONLY=[int(x) for x in a[1]] if a[0].startswith('kiln') and len(a)>1 else ()
    {'kiln':lambda:kiln(False),'kilnlit':lambda:kiln(True),'stockpile':stockpile,'pile':lambda:pile(a[1]),'find':lambda:find(a[1],int(a[2]))}[a[0]]()
