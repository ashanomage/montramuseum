# The shopper: Microsoft Rocketbox "Business_Male_02" (MIT licence, (c) 2020 Microsoft) on our bone names, with our clips retargeted.
# Run: blender -b -P build-shopper.py -- <rocketbox folder> <anims.glb in> <out folder>
import bpy, sys, os, json, struct, subprocess
import numpy as np
from mathutils import Quaternion as Q, Vector as V, Matrix as M
src, anims, out = sys.argv[-3:]
NAMES = {'Pelvis':'pelvis','Spine':'spine_01','Spine1':'spine_02','Spine2':'spine_03','Neck':'neck_01','Head':'Head'}
for s, d in (('L','l'),('R','r')):
    for a, b in (('Clavicle','clavicle'),('UpperArm','upperarm'),('Forearm','lowerarm'),('Hand','hand'),('Thigh','thigh'),('Calf','calf'),('Foot','foot'),('Toe0','ball')): NAMES[f'{s} {a}'] = f'{b}_{d}'
    for i, f in enumerate(('thumb','index','middle','ring','pinky')):
        for j in range(3): NAMES[f'{s} Finger{i}{j or ""}'] = f'{f}_0{j+1}_{d}'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src + '/Business_Male_02.fbx', use_anim=False)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); mesh = next(o for o in bpy.data.objects if o.type == 'MESH')
for o in list(bpy.data.objects):
    if o not in (arm, mesh): bpy.data.objects.remove(o)
bpy.context.view_layer.objects.active = arm
for b in arm.data.bones:
    k = b.name.replace('Bip01 ', '')
    if k in NAMES: b.name = NAMES[k]
def tex(name, cs='sRGB'):
    im = bpy.data.images.load(name); im.colorspace_settings.name = cs; return im
for m in mesh.data.materials:
    part = m.name.split('_')[1]; m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    o = nt.nodes.new('ShaderNodeOutputMaterial'); p = nt.nodes.new('ShaderNodeBsdfPrincipled'); nt.links.new(p.outputs[0], o.inputs[0])
    size = 2048 if part != 'opacity' else 1024
    def png(kind, vf):
        f = f'{src}/{part}_{kind}.png'; subprocess.run(['ffmpeg','-v','error','-y','-i',f'{src}/m008_{part}_{"specular" if kind=="rough" else kind}.tga','-vf',vf,f], check=True); return f
    c = nt.nodes.new('ShaderNodeTexImage'); c.image = tex(png('color', f'scale={size}:-1')); nt.links.new(c.outputs[0], p.inputs['Base Color'])
    m.name = 'shopper_' + part
    if part == 'opacity':
        nt.links.new(c.outputs[1], p.inputs['Alpha']); p.inputs['Roughness'].default_value = .6
    else:
        n = nt.nodes.new('ShaderNodeTexImage'); n.image = tex(png('normal', f'scale={size}:-1'), 'Non-Color'); nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(n.outputs[0], nm.inputs[1]); nt.links.new(nm.outputs[0], p.inputs['Normal'])
        r = nt.nodes.new('ShaderNodeTexImage'); r.image = tex(png('rough', f"scale={size//2}:-1,format=gbrp,lutrgb=r=0:g='228-val*0.55':b=0"), 'Non-Color'); sp = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(r.outputs[0], sp.inputs[0]); nt.links.new(sp.outputs[1], p.inputs['Roughness'])
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
glb = out + '/shopper.glb'
bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB', export_image_format='WEBP', export_image_quality=88, export_animations=False, export_yup=True)

# ---- retarget, straight on glTF nodes (world space, y up)
class G:
    def __init__(s, f):
        d = open(f,'rb').read(); n = struct.unpack('<I', d[12:16])[0]; s.j = json.loads(d[20:20+n]); s.b = d[28+n:]; s.n = s.j['nodes']; s.par = {c:i for i,x in enumerate(s.n) for c in x.get('children',[])}
        s.id = {x.get('name'):i for i,x in enumerate(s.n)}
        s.order = []; st = [i for i in range(len(s.n)) if i not in s.par]
        while st: i = st.pop(); s.order.append(i); st += s.n[i].get('children',[])
    def acc(s, i):
        a = s.j['accessors'][i]; v = s.j['bufferViews'][a['bufferView']]; k = {'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']]; o = v.get('byteOffset',0)+a.get('byteOffset',0)
        assert a['componentType'] == 5126; return np.frombuffer(s.b, '<f4', a['count']*k, o).reshape(-1,k)
    def rest(s, i):
        x = s.n[i]; r = x.get('rotation',[0,0,0,1]); return V(x.get('translation',[0,0,0])), Q((r[3],*r[:3])), x.get('scale',[1,1,1])[0]
    def world(s, loc=None):
        W = {}
        for i in s.order:
            t, r, k = (loc or {}).get(i) or s.rest(i)
            if i in s.par: pt, pr, pk = W[s.par[i]]; W[i] = (pt + pr @ (t*pk), pr @ r, pk*k)
            else: W[i] = (t, r, k)
        return W
A, T = G(anims), G(glb)
common = [n for n in NAMES.values() if n in A.id and n in T.id]; print('mapped', len(common), 'missing', [n for n in NAMES.values() if n not in common])
AR, TR = A.world(), T.world()
P = lambda g, W, n: W[g.id[n]][0]
print('facing', *(tuple(round(x,2) for x in P(g,W,'ball_l')-P(g,W,'foot_l')) for g,W in ((A,AR),(T,TR))), 'pelvis', P(A,AR,'pelvis')[:], P(T,TR,'pelvis')[:])
nxt = {}
for d in 'lr':
    nxt.update({f'clavicle_{d}':f'upperarm_{d}', f'upperarm_{d}':f'lowerarm_{d}', f'lowerarm_{d}':f'hand_{d}', f'hand_{d}':f'middle_01_{d}', f'thigh_{d}':f'calf_{d}', f'calf_{d}':f'foot_{d}'})
    for f in ('thumb','index','middle','ring','pinky'): nxt.update({f'{f}_01_{d}':f'{f}_02_{d}', f'{f}_02_{d}':f'{f}_03_{d}'})
C = {}
for n in common:
    q = Q()
    if n in nxt and nxt[n] in common and not n.startswith('clavicle'): q = (P(T,TR,nxt[n])-P(T,TR,n)).rotation_difference(P(A,AR,nxt[n])-P(A,AR,n))
    C[n] = q
for d in 'lr':
    for f in ('thumb','index','middle','ring','pinky'): C[f'{f}_03_{d}'] = C[f'{f}_02_{d}']
scale = P(T,TR,'pelvis').y / P(A,AR,'pelvis').y
tid = {T.id[n]:n for n in common}
def solve(locA, fix=None):
    SW = A.world(locA); L = {}; W = {}
    for i in T.order:
        t, r, k = T.rest(i); n = tid.get(i); pt, pr, pk = W[T.par[i]] if i in T.par else (V(), Q(), 1)
        if n:
            wr = SW[A.id[n]][1] @ AR[A.id[n]][1].inverted() @ C[n] @ TR[i][1]
            if n in RELAX: wr = RELAX[n] @ wr
            if n == 'pelvis': t = pr.inverted() @ ((TR[i][0] + (SW[A.id[n]][0]-AR[A.id[n]][0])*scale) - pt) / pk
            if fix and n in fix: wr = fix[n](pt + pr @ (t*pk), TR[i][1], W)
            r = pr.inverted() @ wr
        L[i] = (t, r, k); W[i] = (pt + pr @ (t*pk), pr @ r, pk*k)
    return L, W
# both hands on the trolley's bar: two-bone reach to the handle, palms down, fingers closed round it
fwd = (P(T,TR,'ball_l')-P(T,TR,'foot_l')); fwd.y = 0; fwd.normalize(); up = V((0,1,0)); left = up.cross(fwd)
# our clips were made for a broad cartoon build: let the arms hang closer and the legs stand under the hips
RELAX = {}
for d, g in (('l',1),('r',-1)):
    probe = lambda q: abs((q @ (-up + left*(g*.4))).dot(left))
    def inward(deg):
        a, b = Q(fwd, np.radians(deg)), Q(fwd, -np.radians(deg)); return a if probe(a) < probe(b) else b
    for n in NAMES.values():
        if n.endswith('_'+d):
            if n.split('_')[0] in ('upperarm','lowerarm','hand','thumb','index','middle','ring','pinky'): RELAX[n] = inward(13)
            elif n.split('_')[0] in ('thigh','calf'): RELAX[n] = inward(4.5)
def grip():
    F = {}; rd = lambda a, b: a.rotation_difference(b); mem = {}
    for d, s in (('l',1),('r',-1)):
        wrist = up*1.165 + fwd*.198 + left*(s*.215)
        def ua(p, R, W, d=d, s=s, wrist=wrist):
            u = P(T,TR,f'lowerarm_{d}')-P(T,TR,f'upperarm_{d}'); f = P(T,TR,f'hand_{d}')-P(T,TR,f'lowerarm_{d}'); a, b = u.length, f.length; v = wrist-p; D = min(v.length, (a+b)*.995); v = v.normalized()
            x = (a*a-b*b+D*D)/(2*D); h = max(0, a*a-x*x)**.5; pole = (-up*1.0 + left*(s*.35) - fwd*.25); pole = (pole - v*pole.dot(v)).normalized(); mem[d] = p + v*x + pole*h
            return rd(u, mem[d]-p) @ R
        def la(p, R, W, d=d, wrist=wrist): return rd(P(T,TR,f'hand_{d}')-P(T,TR,f'lowerarm_{d}'), wrist-p) @ R
        # hand frame at rest: along the fingers, and out of the back of the hand
        al = (P(T,TR,f'middle_01_{d}')-P(T,TR,f'hand_{d}')).normalized(); ac = P(T,TR,f'index_01_{d}')-P(T,TR,f'pinky_01_{d}'); bk = (ac.cross(al) if s > 0 else al.cross(ac)).normalized()
        if bk.y < 0: bk = -bk
        side = al.cross(bk).normalized(); a2 = (fwd*1 - up*.12).normalized(); b2 = (up - a2*up.dot(a2)).normalized(); s2 = a2.cross(b2)
        H = (M((a2,b2,s2)).transposed() @ M((al,bk,side))).to_quaternion()
        F[f'upperarm_{d}'] = ua; F[f'lowerarm_{d}'] = la; F[f'hand_{d}'] = lambda p, R, W, H=H: H @ R
        for f in ('index','middle','ring','pinky'):
            for j, g in ((1,48),(2,118),(3,160)): F[f'{f}_0{j}_{d}'] = lambda p, R, W, H=H, g=g, s2=s2: Q(-s2, np.radians(g)) @ H @ R if (Q(-s2, .3) @ a2).y < a2.y else Q(s2, np.radians(g)) @ H @ R
        for j, g in ((1,15),(2,35),(3,55)): F[f'thumb_0{j}_{d}'] = lambda p, R, W, H=H, g=g, s2=s2, a2=a2: (Q(-s2, np.radians(g)) if (Q(-s2, .3) @ a2).y < a2.y else Q(s2, np.radians(g))) @ H @ R
    return F
GR = grip(); buf = bytearray(); js = {'asset':{'version':'2.0','generator':'build-shopper.py'},'scene':0,'scenes':[{'nodes':[i for i in range(len(T.n)) if i not in T.par]}],'nodes':[{k:v for k,v in x.items() if k not in('mesh','skin')} for x in T.n],'animations':[],'accessors':[],'bufferViews':[]}
def acc(a, ty, mm=False):
    a = np.asarray(a,'<f4'); js['bufferViews'].append({'buffer':0,'byteOffset':len(buf),'byteLength':a.nbytes}); buf.extend(a.tobytes())
    x = {'bufferView':len(js['bufferViews'])-1,'componentType':5126,'count':len(a),'type':ty}
    if mm: x['min'] = [float(a.min())]; x['max'] = [float(a.max())]
    js['accessors'].append(x); return len(js['accessors'])-1
def slerp(ts, vs, t, rot):
    k = int(np.clip(np.searchsorted(ts, t)-1, 0, max(0,len(ts)-2))); k2 = min(k+1, len(ts)-1); u = 0 if k2 == k else float(np.clip((t-ts[k])/(ts[k2]-ts[k]),0,1))
    if rot: a, b = (Q((v[3],*v[:3])) for v in (vs[k],vs[k2])); return a.slerp(b, u)
    return V(vs[k]).lerp(V(vs[k2]), u)
for an in A.j['animations']:
    ch = [(c['target']['node'], c['target']['path'], A.acc(an['samplers'][c['sampler']]['input'])[:,0], A.acc(an['samplers'][c['sampler']]['output'])) for c in an['channels']]
    t0 = min(c[2][0] for c in ch); D = max(c[2][-1] for c in ch)-t0; n = max(2, round(D*30)+1); ts = np.linspace(0, D, n); rot = {i:[] for i in tid}; pel = []
    for t in ts:
        loc = {}
        for i, p, tt, v in ch:
            r = loc.get(i) or A.rest(i)
            if p == 'rotation': r = (r[0], slerp(tt,v,t+t0,True), r[2])
            elif p == 'translation': r = (slerp(tt,v,t+t0,False), r[1], r[2])
            loc[i] = r
        L, _ = solve(loc, GR if an['name'] == 'Walk_Carry_Loop' else None)
        for i in tid: q = L[i][1]; pv = rot[i][-1] if rot[i] else None; q = q if pv is None or q.x*pv[0]+q.y*pv[1]+q.z*pv[2]+q.w*pv[3] >= 0 else -q; rot[i].append((q.x,q.y,q.z,q.w))
        pel.append(L[T.id['pelvis']][0][:])
    a = {'name':an['name'],'samplers':[],'channels':[]}; ti = acc(ts,'SCALAR',True)
    for i, v in rot.items(): a['samplers'].append({'input':ti,'output':acc(v,'VEC4')}); a['channels'].append({'sampler':len(a['samplers'])-1,'target':{'node':i,'path':'rotation'}})
    a['samplers'].append({'input':ti,'output':acc(pel,'VEC3')}); a['channels'].append({'sampler':len(a['samplers'])-1,'target':{'node':T.id['pelvis'],'path':'translation'}})
    js['animations'].append(a); print('clip', an['name'], n)
js['buffers'] = [{'byteLength':len(buf)}]; js['nodes'] = [dict(x) for x in js['nodes']]
s = json.dumps(js).encode(); s += b' '*(-len(s)%4); buf += b'\0'*(-len(buf)%4)
open(out+'/anims.glb','wb').write(struct.pack('<4sII',b'glTF',2,28+len(s)+len(buf))+struct.pack('<I4s',len(s),b'JSON')+s+struct.pack('<I4s',len(buf),b'BIN\0')+bytes(buf))
print('DONE', os.path.getsize(glb), os.path.getsize(out+'/anims.glb'))
