/* ══════════════════════════════════════════════════════════════
   퍼머컬처ON — 3D 텃밭 체험장 (garden3d)
   · gardenkit 과 "같은 설계 데이터"를 읽고 씁니다.
       { bed:{w,h}, sun, paths:[], parts:[], crops:[], groups:[] }
     그래서 2D 편집기 · 저장 · 불러오기와 그대로 이어집니다.
   · 좌표는 전부 미터(m). 설계 x → 동쪽(+X), 설계 y → 남쪽(+Z).
   · 외부 그림·모델 파일 없음. 작물 50종을 코드로 빚습니다.
   필요한 것: window.THREE(vendor/three.min.js), window.PCON_KIT(gardenkit.js)
   여는 법:   PCON_3D.open(design, { plants, comp, kinds, onSave, onClose })
   ══════════════════════════════════════════════════════════════ */
(function(){
"use strict";
const T = window.THREE, K = window.PCON_KIT;
const { SIZE, CAT, CATNAME, PARTS, PATHMAT } = K;
const PI = Math.PI, TAU = PI*2;
const clamp = (v,a,b) => Math.max(a, Math.min(b, v));
const lerp  = (a,b,t) => a + (b-a)*t;
const esc = s => String(s==null?"":s).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const NAME = Object.fromEntries(K.CROPS.map(c=>[c.id, c.name]));
function seeded(s){ let h=2166136261; for(const c of String(s)) h=Math.imul(h^c.charCodeAt(0),16777619);
  return ()=>{ h=Math.imul(h^(h>>>15),2246822507); h=Math.imul(h^(h>>>13),3266489909); h^=h>>>16; return (h>>>0)/4294967296; }; }
const josa = (w,a,b) => { const c=String(w).slice(-1).charCodeAt(0); return w + ((c>=0xAC00&&c<=0xD7A3&&(c-0xAC00)%28) ? a : b); };

/* ── 한 해 살이 [심는 달, 거두기 시작, 거두기 끝] ───────────────
   앱 도감에 수확 달이 있는 작물은 그 값을, 없는 작물은 일반 텃밭
   기준값을 넣었습니다. 어긋나면 이 표만 고치면 됩니다.            */
const YEAR = {
  tomato:[[4,7,9]], pepper:[[4,7,10]], eggplant:[[4,7,10]], cucumber:[[4,6,8]], zucchini:[[4,6,9]],
  pumpkin:[[5,7,10]], strawberry:[[9,5,6]], corn:[[4,7,8]], watermelon:[[4,7,8]], korean_melon:[[4,7,8]],
  lettuce:[[3,5,6],[9,10,11]], spinach:[[3,4,5],[10,12,2]], cabbage:[[3,6,7],[8,11,12]], napa:[[8,11,11]],
  kale:[[3,5,7],[8,10,12]], chard:[[3,5,7],[8,10,11]], perilla:[[5,7,10]], broccoli:[[3,6,6],[8,11,11]],
  celery:[[3,7,8],[8,11,12]], mallow:[[3,5,6],[9,10,11]], ssukgat:[[3,4,5],[9,10,11]], mustard:[[4,5,6],[9,11,12]],
  bokchoy:[[4,5,6],[9,10,11]], young_radish:[[4,5,6],[9,10,11]], kohlrabi:[[3,6,7],[9,11,12]],
  radish:[[8,10,11]], carrot:[[3,6,7],[8,10,11]], onion:[[9,5,6]], garlic:[[9,5,6]], scallion:[[3,7,11],[9,4,5]],
  potato:[[3,6,7]], bean:[[5,7,8]], pea:[[3,5,6]], jjokpa:[[8,10,12]], beet:[[3,6,7]], peanut:[[4,9,10]],
  sweet_potato:[[5,9,10]], ginger:[[4,10,10]], basil:[[5,6,10]], dill:[[4,6,7]], chamomile:[[3,5,6]],
  parsley:[[3,5,11]], marigold:[[4,6,10]], nasturt:[[4,6,10]], sunflower:[[4,7,9]], borage:[[4,6,8]],
  mint:[[4,5,10]], rosemary:[[4,1,12]], lavender:[[4,6,7]], chive:[[3,4,10]]
};
/* 겨울에도 자리를 지키는 여러해살이: 겨울 크기 */
const PEREN = { mint:.25, rosemary:.9, lavender:.7, chive:.25, strawberry:.45 };
const mod12 = v => ((v % 12) + 12) % 12;
/* m: 1.0 ~ 12.99 → {g: 자란 정도 0~1, ripe: 거두는 때} */
function stage(id, m){
  let g = 0, ripe = false;
  for(const [s,h,e] of YEAR[id] || [[4,7,9]]){
    const rel = mod12(m - s), grow = mod12(h - s) || 1, hold = mod12(e - h) + 1;
    if(rel < grow) g = Math.max(g, clamp(.12 + .88*Math.pow(rel/grow, .8), 0, 1));
    else if(rel < grow + hold){ g = 1; ripe = true; }
  }
  if(PEREN[id]) g = Math.max(g, PEREN[id]);
  return { g, ripe };
}
const inYear = (id, m, what) => (YEAR[id]||[]).some(([s,h,e]) => what==="harvest" ? mod12(m-h) <= mod12(e-h) : m === s);

/* ══ 빚기 도구 — 꼭짓점 색을 입힌 삼각형 모음 ═══════════════════ */
const _c = new T.Color();
const colCache = {};
function col(h){ return colCache[h] || (colCache[h] = (_c.set(h), [_c.r,_c.g,_c.b])); }
const mix = (a,b,t) => [lerp(a[0],b[0],t), lerp(a[1],b[1],t), lerp(a[2],b[2],t)];
const shade = (c,k) => [c[0]*k, c[1]*k, c[2]*k];
class Geo {
  constructor(seed){ this.p=[]; this.n=[]; this.c=[]; this.r=seeded(seed||"x"); }
  /* soft: 잎처럼 위를 보게 눕히는 정도 */
  tri(a,b,c, ca,cb,cc, soft){
    let ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2], vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
    let nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx, l=Math.hypot(nx,ny,nz)||1;
    nx/=l; ny/=l; nz/=l;
    if(soft){
      if(ny<0){ nx=-nx; ny=-ny; nz=-nz; [b,c]=[c,b]; [cb,cc]=[cc,cb]; }
      nx*=1-soft; nz*=1-soft; ny=ny*(1-soft)+soft; l=Math.hypot(nx,ny,nz); nx/=l; ny/=l; nz/=l;
    }
    this.p.push(...a,...b,...c); for(let i=0;i<3;i++) this.n.push(nx,ny,nz); this.c.push(...ca,...cb,...cc);
  }
  /* 기본 도형을 자리·크기·회전 주어 붙입니다 */
  add(g, color, x,y,z, sx,sy,sz, rx,ry,rz, jit){
    const m = new T.Matrix4().compose(new T.Vector3(x,y,z), new T.Quaternion().setFromEuler(new T.Euler(rx||0,ry||0,rz||0)), new T.Vector3(sx,sy==null?sx:sy,sz==null?sx:sz));
    const nm = new T.Matrix3().getNormalMatrix(m), q = g.index ? g.toNonIndexed() : g, P=q.attributes.position, N=q.attributes.normal, v=new T.Vector3();
    const base = typeof color==="string" ? col(color) : color; let k=1;
    for(let i=0;i<P.count;i++){
      if(i%3===0) k = 1 + (this.r()-.5)*(jit==null?.12:jit);
      v.fromBufferAttribute(P,i).applyMatrix4(m); this.p.push(v.x,v.y,v.z);
      v.fromBufferAttribute(N,i).applyMatrix3(nm).normalize(); this.n.push(v.x,v.y,v.z);
      this.c.push(base[0]*k,base[1]*k,base[2]*k);
    }
  }
  ball(c,x,y,z,r,ry,rz,j){ this.add(PRIM.ball,c,x,y,z,r,ry==null?r:ry,rz==null?r:rz,0,this.r()*6,0,j); }
  rock(c,x,y,z,r,ry,j){ this.add(PRIM.rock,c,x,y,z,r*(.85+this.r()*.3),ry==null?r:ry,r*(.85+this.r()*.3),this.r()*.5,this.r()*6,this.r()*.5,j==null?.22:j); }
  box(c,x,y,z,w,h,d,ry,rx,rz,j){ this.add(PRIM.box,c,x,y,z,w,h,d,rx,ry,rz,j); }
  rod(c, a, b, r, r2){
    const d=new T.Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2]), L=d.length(), q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0), d.normalize());
    const e=new T.Euler().setFromQuaternion(q);
    this.add(PRIM.cyl,c,(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2,r,L,r2||r,e.x,e.y,e.z,.08);
  }
  /* 잎 한 장: 밑동에서 방위 az, 각도 pit 로 나와 curl 만큼 휩니다 */
  leaf(x,y,z, az,pit,curl,len,wid,c0,c1,seg,fold){
    seg=seg||3; fold=fold==null?.16:fold;
    const A=col(c0),B=col(c1), ca=Math.cos(az),sa=Math.sin(az), dl=len/seg; let p=pit, prev=null;
    const k=.9+this.r()*.2;
    for(let i=0;i<=seg;i++){
      const t=i/seg, w=wid*.5*Math.pow(Math.sin(PI*(t*.86+.1)),.8)*(i===seg?.25:1), up=fold*w;
      const nx=-Math.sin(p)*ca, ny=Math.cos(p), nz=-Math.sin(p)*sa;
      const m=[x,y,z], l=[x-sa*w+nx*up,y+ny*up,z+ca*w+nz*up], r=[x+sa*w+nx*up,y+ny*up,z-ca*w+nz*up];
      const cm=shade(mix(A,B,t),k*1.12), ce=shade(mix(A,B,t),k*.94);
      if(prev){
        this.tri(prev.m,prev.l,l,prev.cm,prev.ce,ce,.45); this.tri(prev.m,l,m,prev.cm,ce,cm,.45);
        this.tri(prev.m,m,r,prev.cm,cm,ce,.45);           this.tri(prev.m,r,prev.r,prev.cm,ce,prev.ce,.45);
      }
      prev={m,l,r,cm,ce};
      x+=Math.cos(p)*ca*dl; y+=Math.sin(p)*dl; z+=Math.cos(p)*sa*dl; p+=curl/seg;
    }
  }
  flower(x,y,z, R,n, cp,cc, tilt,cup){
    const P=col(cp), D=shade(P,.82), az0=this.r()*6, tx=Math.cos(az0)*(tilt||0), tz=Math.sin(az0)*(tilt||0); cup=cup||0;
    const pt=(a,r,h)=>{ const X=Math.cos(a)*r,Z=Math.sin(a)*r; return [x+X, y+h-(X*tx+Z*tz), z+Z]; };
    for(let i=0;i<n;i++){ const a=i/n*TAU, w=PI/n*.95;
      this.tri(pt(a,R*.12,0),pt(a-w,R*.62,R*(.05+cup*.6)),pt(a,R,R*cup),D,P,P,.5); this.tri(pt(a,R*.12,0),pt(a,R,R*cup),pt(a+w,R*.62,R*(.05+cup*.6)),D,P,P,.5); }
    if(cc) this.ball(cc,x,y+R*.08,z,R*.3,R*.18,R*.3);
  }
  geom(){ const g=new T.BufferGeometry(); const F=a=>new T.BufferAttribute(new Float32Array(a),3);
    g.setAttribute("position",F(this.p)); g.setAttribute("normal",F(this.n)); g.setAttribute("color",F(this.c)); g.computeBoundingSphere(); return g; }
}
const PRIM = { ball:new T.IcosahedronGeometry(1,1), rock:new T.DodecahedronGeometry(1,0), box:new T.BoxGeometry(1,1,1),
  cyl:new T.CylinderGeometry(1,1,1,6,1), disc:new T.CylinderGeometry(1,1,1,20,1), cone:new T.ConeGeometry(1,1,7,1) };

/* ══ 작물 50종 ══════════════════════════════════════════════════
   b = 줄기·잎(어릴 때부터), f = 열매·꽃(거둘 때만)
   H = 다 자란 키(m), W = 차지하는 폭(m)                          */
const GA = 2.39996;
function rosette(b,W,H,n,wid,c0,c1,o){ o=o||{};
  for(let i=0;i<n;i++){ const t=i/(n-1||1), p=lerp(o.lo==null?.25:o.lo, o.hi==null?1.25:o.hi, t);
    const L=Math.min(W*.62/Math.max(.3,Math.cos(p)), H*1.25)*(o.k||1)*lerp(1,.75,t);
    b.leaf(0,.01+t*H*.1,0,i*GA,p+.35,o.curl==null?-.7:o.curl,L,wid*lerp(1,.75,t),c0,c1,3,o.fold); } }
function grass(b,H,n,wid,spread,c0,c1){ for(let i=0;i<n;i++) b.leaf(0,0,0,i*GA,PI/2-spread*(.3+.7*(i/n)),-spread*1.1,H*(1.12-.25*b.r()),wid,c0,c1,3,.3); }
function bush(b,H,W,n,len,wid,c0,c1,stem,o){ o=o||{}; const R=W*.5;
  b.rod(stem||"#5C7A3A",[0,0,0],[0,H*.7,0],.006+H*.008);
  for(let i=0;i<5;i++){ const a=i*GA; b.rod(stem||"#5C7A3A",[0,H*.12,0],[Math.cos(a)*R*.6,H*.62,Math.sin(a)*R*.6],.004+H*.004); }
  for(let i=0;i<n;i++){ const t=(i+.5)/n, y=Math.pow(t,o.pow||.75), a=i*GA, r=R*Math.sqrt(Math.max(.02,1-Math.pow(y*1.02-.25,2)*1.15))*(.55+.3*b.r());
    b.leaf(Math.cos(a)*r*.65,H*(.1+.82*y),Math.sin(a)*r*.65,a+(b.r()-.5)*.8,o.pit==null?.25+y*.7:o.pit,o.curl==null?-.6:o.curl,len*(.8+.4*b.r()),wid,c0,c1,2,o.fold); } }
function staked(b,H,W,n,len,wid,c0,c1){
  b.rod("#C9A873",[.035,0,.01],[.035,H*1.04,.01],.011); b.rod("#6B8B3D",[0,0,0],[.012,H*.95,0],.011,.008);
  for(let i=0;i<n;i++){ const t=i/(n-1), a=i*GA, y=H*(.14+.8*t), L=len*lerp(1.1,.6,t);
    b.leaf(0,y,0,a,.5,-1.0,L,wid*lerp(1,.7,t),c0,c1,3);
    const mx=Math.cos(a)*L*.45,mz=Math.sin(a)*L*.45; b.leaf(mx,y+L*.17,mz,a+1,.1,-.6,L*.5,wid*.6,c0,c1,2); b.leaf(mx,y+L*.17,mz,a-1,.1,-.6,L*.5,wid*.6,c0,c1,2); } }
function climber(b,H,W,n,lw,c0,c1){
  b.rod("#C2A06A",[0,0,0],[0,H*1.03,0],.01); const R=.05; let pv=null;
  for(let i=0;i<=16;i++){ const t=i/16,a=t*TAU*2.6,q=[Math.cos(a)*R,H*t*.98,Math.sin(a)*R]; if(pv) b.rod("#7FA04A",pv,q,.006); pv=q; }
  for(let i=0;i<n;i++){ const t=(i+.4)/n,a=i*GA; b.leaf(Math.cos(a)*R,H*(.06+t*.92),Math.sin(a)*R,a,.35,-1.1,W*.42*(1.1-.3*t),lw,c0,c1,3); } }
function vine(b,H,W,n,lw,c0,c1,arms){ const R=W*.5;
  for(let k=0;k<arms;k++){ const a0=k/arms*TAU+.4; let pv=[0,.02,0];
    for(let i=1;i<=5;i++){ const t=i/5,a=a0+Math.sin(t*3+k)*.45,q=[Math.cos(a)*R*t*.95,.03,Math.sin(a)*R*t*.95]; b.rod("#7C9A48",pv,q,.009); pv=q; } }
  for(let i=0;i<n;i++){ const r=R*Math.sqrt((i+.6)/n)*.86,a=i*GA,x=Math.cos(a)*r,z=Math.sin(a)*r,h=H*(.45+.45*b.r())*(1-.35*r/R);
    b.rod("#8CAB57",[x*.94,.02,z*.94],[x,h,z],.005);
    for(let j=0;j<4;j++) b.leaf(x,h,z,a+(j-1.5)*1.05,.18,-.55,lw*.62,lw*.55,c0,c1,2,.1); } }
function pods(f,H,R,n,c,r,len){ for(let i=0;i<n;i++){ const a=i*GA+.5,y=H*(.22+.62*i/n); f.add(PRIM.ball,c,Math.cos(a)*R,y,Math.sin(a)*R,r,len,r,.15,0,.1); } }
function heads(f,H,W,n,R,pet,cp,cc,o){ o=o||{}; for(let i=0;i<n;i++){ const a=i*GA,r=W*.42*Math.sqrt((i+.3)/n),y=H*(o.y||.92)*(1-.25*r/(W*.5))+f.r()*H*.08,x=Math.cos(a)*r,z=Math.sin(a)*r;
    if(o.stem!==0) f.rod("#7C9A4C",[x*.7,H*.4,z*.7],[x,y,z],.003); f.flower(x,y,z,R,pet,cp,cc,o.tilt==null?.35:o.tilt,o.cup); } }

const MAKE = {
  tomato:(b,f,H,W)=>{ staked(b,H,W,11,W*.52,.15,"#3E6B2C","#6FA045"); for(let k=0;k<4;k++){ const a=k*GA+.7,y=H*(.2+.17*k); for(let i=0;i<4;i++) f.ball(k===3?"#E2913A":"#D8402B",Math.cos(a)*(.1+i%2*.04),y-i*.045,Math.sin(a)*(.1+(i>1)*.045),.036,.033,.036); } },
  pepper:(b,f,H,W)=>{ staked(b,H,W,17,W*.46,.11,"#34672E","#5D9A41"); for(let i=0;i<13;i++){ const a=i*GA,r=W*.24+.03*(i%3); f.add(PRIM.cone,i%4===3?"#4F8A34":"#CF2F22",Math.cos(a)*r,H*(.25+.05*i),Math.sin(a)*r,.013,.11,.013,PI+.12,0,.1); } },
  eggplant:(b,f,H,W)=>{ staked(b,H,W,14,W*.5,.18,"#46633A","#7C9A58"); for(let i=0;i<6;i++){ const a=i*GA,r=W*.26; f.add(PRIM.ball,"#4A2358",Math.cos(a)*r,H*(.24+.09*i),Math.sin(a)*r,.034,.095,.034,.1,0,.1); f.ball("#5C7A3A",Math.cos(a)*r,H*(.24+.09*i)+.09,Math.sin(a)*r,.024,.014); } },
  cucumber:(b,f,H,W)=>{ climber(b,H,W,20,.17,"#3F7430","#79AC4B"); pods(f,H,.13,8,"#3F7D2F",.02,.095); for(let i=0;i<4;i++) f.flower(Math.cos(i*2)*.13,H*(.4+.13*i),Math.sin(i*2)*.13,.03,5,"#F2C530","#D99A20",.8); },
  bean:(b,f,H,W)=>{ climber(b,H*1.25,W*1.2,15,.12,"#417A33","#84B653"); pods(f,H*1.2,.09,8,"#8DB553",.009,.06); },
  pea:(b,f,H,W)=>{ climber(b,H*1.2,W*1.2,16,.08,"#5C955A","#A0C987"); pods(f,H*1.15,.08,8,"#7DB948",.013,.045); for(let i=0;i<4;i++) f.flower(Math.cos(i*2.2)*.08,H*(.5+.15*i),Math.sin(i*2.2)*.08,.025,4,"#F7F2F6","#D9B7D2",.8,.4); },
  pumpkin:(b,f,H,W)=>{ vine(b,H*.75,W,17,.3,"#3C6E30","#75A44B",4); const P=(x,z,r)=>{ for(let i=0;i<8;i++){ const a=i/8*TAU; f.ball("#DE7E28",x+Math.cos(a)*r*.45,r*.72,z+Math.sin(a)*r*.45,r*.55,r*.74,r*.55); } f.rod("#6E7A3C",[x,r*1.35,z],[x+.02,r*1.7,z],.014); }; P(W*.25,W*.1,.13); P(-W*.18,W*.22,.1); f.flower(-W*.1,H*.7,-W*.25,.08,5,"#F3B52C","#D98A1E",.5,.5); },
  zucchini:(b,f,H,W)=>{ for(let i=0;i<11;i++){ const a=i*GA,L=W*.36*(.7+.3*b.r()); const x=Math.cos(a)*L*.8,z=Math.sin(a)*L*.8,h=H*(.5+.035*i); b.rod("#8FB262",[0,.02,0],[x,h,z],.011); for(let j=0;j<4;j++) b.leaf(x,h,z,a+(j-1.5)*.95,.25,-.7,.17,.16,"#3F7433","#86AE58",2,.12); } for(let i=0;i<3;i++) f.add(PRIM.ball,"#7FAE4A",Math.cos(i*2.1)*.17,.06,Math.sin(i*2.1)*.17,.04,.12,.04,PI/2,i*2.1,0); f.flower(.05,H*.55,.08,.09,5,"#F3B52C","#D98A1E",.3,.6); },
  watermelon:(b,f,H,W)=>{ vine(b,H*.8,W,17,.21,"#4C7B45","#8BAF69",4); const R=.15,x=W*.2,z=W*.14; f.ball("#2F6B33",x,R*.9,z,R*1.12,R,R); for(let i=0;i<9;i++){ const a=i/9*TAU; f.add(PRIM.ball,"#A9CB74",x,R*.9+Math.sin(a)*R*.955,z+Math.cos(a)*R*.955,R*.9,.012,.012,0,0,0); } },
  korean_melon:(b,f,H,W)=>{ vine(b,H*.8,W,16,.18,"#4A7D37","#8DB457",4); [[.2,.1],[-.18,.18],[.02,-.24]].forEach(([x,z],i)=>f.add(PRIM.ball,"#F2C230",x*W*1.2,.055,z*W*1.2,.055,.085,.055,PI/2,i*1.7,0)); },
  sweet_potato:(b,f,H,W)=>{ vine(b,H*.8,W,20,.13,"#4B6F37","#7F9F4E",5); for(let i=0;i<3;i++) f.add(PRIM.ball,"#A8425A",Math.cos(i*2.1)*.09,.02,Math.sin(i*2.1)*.09,.032,.08,.032,PI/2,i*2.1,0); },
  strawberry:(b,f,H,W)=>{ for(let i=0;i<9;i++){ const a=i*GA,x=Math.cos(a)*W*.27,z=Math.sin(a)*W*.27,h=H*(.55+.04*i); b.rod("#9BBB6A",[0,0,0],[x,h,z],.004); for(let j=-1;j<2;j++) b.leaf(x,h,z,a+j*1.05,.2,-.6,W*.24,W*.2,"#37702F","#69A244",2); } for(let i=0;i<7;i++){ const a=i*GA+1; f.add(PRIM.cone,"#D92B2E",Math.cos(a)*W*.4,.035,Math.sin(a)*W*.4,.022,.045,.022,PI,0,0); } for(let i=0;i<3;i++) f.flower(Math.cos(i*2)*.07,H*.85,Math.sin(i*2)*.07,.022,5,"#FFFFFF","#EFC43A",.3); },
  corn:(b,f,H,W)=>{ b.rod("#7FA04A",[0,0,0],[0,H*.9,0],.017,.013); for(let i=0;i<11;i++) b.leaf(0,H*(.08+.075*i),0,i*PI+.35*(b.r()-.5)+i*.12,1.0,-2.0,H*.36,.075,"#3F7B2F","#86B552",4,.25); for(let i=0;i<7;i++) b.leaf(0,H*.88,0,i*.9,1.25,-.6,H*.13,.012,"#D6B568","#E8CF8C",2,0); [[.45,.3],[.56,3.5]].forEach(([t,a])=>{ const x=Math.cos(a)*.045,z=Math.sin(a)*.045; f.add(PRIM.ball,"#9CBF5B",x,H*t,z,.032,.12,.032,.1,0,.15); f.add(PRIM.ball,"#F1C93F",x*1.15,H*t+.055,z*1.15,.026,.085,.026,.1,0,.15); f.ball("#8A4A2B",x*1.2,H*t+.15,z*1.2,.014,.03,.014); }); },
  sunflower:(b,f,H,W)=>{ b.rod("#6E9440",[0,0,0],[0,H*.93,0],.02,.015); for(let i=0;i<12;i++) b.leaf(0,H*(.12+.062*i),0,i*GA,.55,-1.15,W*.6*(1-.03*i),.17,"#3F742F","#79A648",3); const y=H*.94,z=.05; for(let k=0;k<2;k++) for(let i=0;i<16;i++){ const a=(i+k*.5)/16*TAU,r0=.075,r1=k?.165:.185,w=.17; const q=(aa,r,d)=>[Math.cos(aa)*r,y+Math.sin(aa)*r,z+d]; f.tri(q(a-w,r0,.01),q(a,r1,.02),q(a+w,r0,.01),col("#E9A21F"),col("#FBCB34"),col("#E9A21F"),.15); } f.add(PRIM.disc,"#5B3A1E",0,y,z+.008,.085,.03,.085,PI/2,0,0,.4); f.add(PRIM.disc,"#7A5128",0,y,z+.02,.045,.02,.045,PI/2,0,0,.4); b.ball("#86AC4B",0,y,z-.05,.07,.07,.03); },
  lettuce:(b,f,H,W)=>{ rosette(b,W*1.05,H,16,W*.62,"#A5CF62","#6FA83E",{lo:.15,hi:1.2,curl:-.4,fold:.35}); },
  spinach:(b,f,H,W)=>{ rosette(b,W*1.05,H,12,W*.42,"#6FA049","#2F6A2F",{lo:.3,hi:1.2}); },
  bokchoy:(b,f,H,W)=>{ for(let i=0;i<11;i++){ const t=i/10; b.leaf(0,0,0,i*GA,lerp(1.0,1.4,t),.1,H*.5,W*.3,"#F1F5DF","#CFE3A8",2,.4); b.leaf(Math.cos(i*GA)*W*.15*(1-t*.6),H*.42,Math.sin(i*GA)*W*.15*(1-t*.6),i*GA,lerp(.8,1.3,t),-.8,H*.6,W*.42,"#8DBC55","#35742F",3); } },
  chard:(b,f,H,W)=>{ const c=["#D9427A","#F0A532","#E7E9D0"]; for(let i=0;i<10;i++){ const a=i*GA,x=Math.cos(a)*W*.17,z=Math.sin(a)*W*.17; b.rod(c[i%3],[0,0,0],[x,H*.42,z],.008); b.leaf(x,H*.4,z,a,1.1,-1.0,H*.65,W*.42,"#6B9E44","#2F6830",3); } },
  beet:(b,f,H,W)=>{ b.ball("#7E2748",0,.015,0,.045,.04,.045); for(let i=0;i<10;i++){ const a=i*GA,x=Math.cos(a)*W*.17,z=Math.sin(a)*W*.17; b.rod("#A8325C",[0,.03,0],[x,H*.4,z],.005); b.leaf(x,H*.38,z,a,1.1,-1.0,H*.62,W*.32,"#8B4B4E","#3C6D35",3); } },
  cabbage:(b,f,H,W)=>{ rosette(b,W*1.05,H*.9,12,W*.55,"#9FC29A","#6E9F7C",{lo:.12,hi:.75,curl:-.15,fold:.3}); f.ball("#BFD9A4",0,H*.42,0,W*.25,W*.22,W*.25); for(let i=0;i<5;i++) f.leaf(Math.cos(i*1.26)*W*.12,H*.12,Math.sin(i*1.26)*W*.12,i*1.26,1.1,1.5,W*.5,W*.42,"#C7DEAE","#9BC08B",3,.5); },
  napa:(b,f,H,W)=>{ rosette(b,W*1.0,H,13,W*.5,"#E4EDC4","#6DA845",{lo:.3,hi:1.2,curl:-.35,fold:.35}); f.ball("#DDE79C",0,H*.42,0,W*.21,H*.48,W*.21); for(let i=0;i<7;i++) f.leaf(Math.cos(i*GA)*W*.13,H*.06,Math.sin(i*GA)*W*.13,i*GA,1.45,.35,H*.95,W*.42,"#EFF3D4","#9CC75A",3,.45); },
  kale:(b,f,H,W)=>{ b.rod("#A8BE8A",[0,0,0],[0,H*.55,0],.015); for(let i=0;i<17;i++){ const t=i/16,a=i*GA,y=H*(.15+.45*t); for(let j=-1;j<2;j++) b.leaf(0,y,0,a+j*.28,lerp(.4,1.25,t),-.9,W*.62*(1-.25*t),W*.24,"#6E9478","#2F5F4B",3,j?.5:.1); } },
  broccoli:(b,f,H,W)=>{ b.rod("#A5BD87",[0,0,0],[0,H*.5,0],.022); rosette(b,W*1.05,H,12,W*.32,"#7FA58A","#4B7E66",{lo:.35,hi:1.0,curl:-.5}); for(let i=0;i<19;i++){ const r=W*.17*Math.sqrt(i/19),a=i*GA; f.ball("#3D7440",Math.cos(a)*r,H*.68-r*r*3,Math.sin(a)*r,.035,.032,.035,.35); } },
  celery:(b,f,H,W)=>{ for(let i=0;i<13;i++){ const a=i*GA,r=W*.3*(.3+.7*b.r()),x=Math.cos(a)*r,z=Math.sin(a)*r,h=H*(.62+.25*b.r()); b.rod("#A9CC6B",[x*.25,0,z*.25],[x,h,z],.008); for(let j=-1;j<2;j++) b.leaf(x,h,z,a+j*1.1,.6,-.8,.1,.07,"#7FB24A","#4B8A35",2); } },
  mallow:(b,f,H,W)=>bush(b,H,W,26,W*.3,W*.3,"#86B457","#4C8737","#93B565",{fold:.05}),
  ssukgat:(b,f,H,W)=>{ bush(b,H,W,34,W*.38,W*.1,"#8CC25A","#4A8C3A","#97BB62"); heads(f,H,W,4,.032,10,"#F8DE4C","#E9A820"); },
  mustard:(b,f,H,W)=>rosette(b,W*1.15,H,13,W*.42,"#8CB755","#6B4A5E",{lo:.45,hi:1.3,curl:-.75,fold:.3}),
  young_radish:(b,f,H,W)=>rosette(b,W*1.2,H,11,W*.36,"#A9CC6D","#4C8E38",{lo:.6,hi:1.35,curl:-.6}),
  kohlrabi:(b,f,H,W)=>{ b.ball("#B5D38A",0,.055,0,.055,.05,.055); for(let i=0;i<9;i++){ const a=i*GA,x=Math.cos(a)*W*.3,z=Math.sin(a)*W*.3,h=H*.62; b.rod("#A9C785",[x*.12,.07,z*.12],[x,h,z],.005); b.leaf(x,h,z,a,.7,-.8,W*.42,W*.3,"#83AE79","#4E8357",3); } },
  perilla:(b,f,H,W)=>bush(b,H,W,40,W*.34,W*.29,"#6FA247","#3C742F","#7C8F55",{fold:.05,pit:.2}),
  radish:(b,f,H,W)=>{ b.add(PRIM.disc,"#F4F5EA",0,.01,0,.04,.07,.04); b.ball("#A7CC72",0,.045,0,.04,.022,.04); rosette(b,W*1.1,H,13,W*.32,"#94BD5A","#3E7E33",{lo:.4,hi:1.25,curl:-.8}); },
  carrot:(b,f,H,W)=>{ b.ball("#E8762B",0,.006,0,.018,.016,.018); for(let i=0;i<9;i++){ const a=i*GA,x=Math.cos(a)*W*.35,z=Math.sin(a)*W*.35,h=H*(.6+.3*b.r()); b.rod("#8DB85A",[0,0,0],[x,h,z],.003); for(let j=0;j<4;j++) b.leaf(lerp(0,x,.6+.13*j),lerp(0,h,.6+.13*j),lerp(0,z,.6+.13*j),a+(j%2?1:-1)*1.1,.4,-.4,.06,.025,"#6FAE48","#3F8A35",2); } },
  potato:(b,f,H,W)=>{ bush(b,H,W*1.1,34,W*.36,W*.23,"#5F9340","#2F672E","#7C9A50"); heads(f,H,W,4,.028,5,"#EFE6F4","#EFC63C"); f.ball("#C9A469",.08,.012,.06,.04,.028,.035); f.ball("#C9A469",-.07,.012,.05,.034,.026,.03); },
  peanut:(b,f,H,W)=>{ bush(b,H*.8,W*1.1,40,W*.2,W*.16,"#7FB04C","#457F33","#93A65C",{fold:.05}); for(let i=0;i<5;i++) f.add(PRIM.ball,"#D2AE74",Math.cos(i*GA)*.1,.012,Math.sin(i*GA)*.1,.013,.026,.013,PI/2,i,0); },
  onion:(b,f,H,W)=>{ b.ball("#C98B3E",0,.018,0,.04,.034,.04); grass(b,H,6,.022,.45,"#9CC486","#4F8F55"); },
  garlic:(b,f,H,W)=>{ b.ball("#EFE7DD",0,.008,0,.024,.02,.024); b.rod("#D9E3BE",[0,0,0],[0,H*.3,0],.011); for(let i=0;i<7;i++) b.leaf(0,H*(.12+.06*i),0,i*PI+.2*i,1.0,-1.1,H*.62,.026,"#8DBB74","#4C8A52",3,.35); },
  scallion:(b,f,H,W)=>{ b.rod("#F2F4E2",[0,0,0],[0,H*.28,0],.012); for(let i=0;i<5;i++){ const a=i*GA,s=.03+.018*i; b.rod("#5E9E62",[0,H*.25,0],[Math.cos(a)*s,H*(.75+.06*i),Math.sin(a)*s],.009,.009); } },
  jjokpa:(b,f,H,W)=>{ for(let i=0;i<9;i++){ const a=i*GA,r=W*.32*(.4+.6*b.r()); b.rod("#EFF3DC",[Math.cos(a)*.012,0,Math.sin(a)*.012],[Math.cos(a)*r*.35,H*.25,Math.sin(a)*r*.35],.005); b.rod("#4F9A58",[Math.cos(a)*r*.35,H*.25,Math.sin(a)*r*.35],[Math.cos(a)*r,H*(.8+.2*b.r()),Math.sin(a)*r],.005); } },
  chive:(b,f,H,W)=>{ grass(b,H,16,.012,.5,"#5B9E4A","#357A36"); },
  ginger:(b,f,H,W)=>{ for(let k=0;k<4;k++){ const a=k*1.6,x=Math.cos(a)*W*.16,z=Math.sin(a)*W*.16; b.rod("#7BA64A",[x*.5,0,z*.5],[x,H*.85,z],.008); for(let i=0;i<7;i++) b.leaf(lerp(x*.5,x,i/7),H*(.2+.1*i),lerp(z*.5,z,i/7),a+(i%2?PI/2:-PI/2),.75,-.7,W*.5,.034,"#7DB050","#3F8238",2); } },
  basil:(b,f,H,W)=>bush(b,H,W,42,W*.27,W*.19,"#8CC552","#4D9A35","#86A855",{fold:.3}),
  mint:(b,f,H,W)=>{ for(let k=0;k<8;k++){ const a=k*GA,r=W*.36*Math.sqrt((k+.3)/8),x=Math.cos(a)*r,z=Math.sin(a)*r,h=H*(.75+.25*b.r()); b.rod("#7D8F52",[x*.7,0,z*.7],[x,h,z],.004); for(let i=0;i<5;i++) for(let j=0;j<2;j++) b.leaf(x*(.7+.06*i),h*(.25+.17*i),z*(.7+.06*i),j*PI+i*1.57+k,.4,-.5,W*.17,W*.11,"#7CBF68","#3A8A4A",2); } },
  rosemary:(b,f,H,W)=>{ for(let k=0;k<9;k++){ const a=k*GA,r=W*.4*Math.sqrt((k+.2)/9),x=Math.cos(a)*r,z=Math.sin(a)*r,h=H*(1-.35*r/(W*.4))*(.85+.15*b.r()); b.rod("#8A7355",[x*.3,0,z*.3],[x,h,z],.006); for(let i=0;i<14;i++) b.leaf(lerp(x*.3,x,.2+.058*i),h*(.2+.058*i),lerp(z*.3,z,.2+.058*i),i*GA+k,.75,-.1,.085,.034,"#8FAE8A","#4F7A5F",2,0); } for(let i=0;i<9;i++) f.ball("#9DA8DC",Math.cos(i*GA)*W*.22,H*(.7+.02*i),Math.sin(i*GA)*W*.22,.011); },
  lavender:(b,f,H,W)=>{ for(let i=0;i<22;i++) b.leaf(0,0,0,i*GA,.7+.6*b.r(),-.3,H*.5,.02,"#9DB39A","#7A967F",2,0); for(let i=0;i<18;i++){ const a=i*GA,r=W*.42*Math.sqrt((i+.3)/18),x=Math.cos(a)*r,z=Math.sin(a)*r,h=H*(.95-.25*r/(W*.4)); f.rod("#8FA97F",[x*.25,H*.2,z*.25],[x,h,z],.0025); f.add(PRIM.ball,i%3?"#8E6CC0":"#A98BD6",x,h,z,.012,.045,.012,0,0,0,.3); } },
  dill:(b,f,H,W)=>{ for(let k=0;k<5;k++){ const a=k*GA,r=W*.28,x=Math.cos(a)*r,z=Math.sin(a)*r,h=H*(.8+.2*b.r()); b.rod("#7FA653",[0,0,0],[x,h,z],.005); for(let i=0;i<8;i++) b.leaf(x*(.25+.09*i),h*(.25+.09*i),z*(.25+.09*i),i*GA+k,.5,-.3,.09,.01,"#7DB06A","#4E8F55",2,0); for(let j=0;j<8;j++){ const q=j*GA,rr=.045*Math.sqrt((j+.5)/8); f.rod("#A6BC57",[x,h,z],[x+Math.cos(q)*rr,h+.04,z+Math.sin(q)*rr],.0018); f.ball("#E8D044",x+Math.cos(q)*rr,h+.043,z+Math.sin(q)*rr,.011,.006); } } },
  parsley:(b,f,H,W)=>{ for(let i=0;i<15;i++){ const a=i*GA,r=W*.4*Math.sqrt((i+.4)/15),x=Math.cos(a)*r,z=Math.sin(a)*r,h=H*(.65+.3*b.r()); b.rod("#86B457",[x*.2,0,z*.2],[x,h,z],.0035); for(let j=0;j<4;j++) b.leaf(x,h,z,a+j*1.57,.35,-.7,.055,.05,"#6FB347","#357F32",2,.5); } },
  chamomile:(b,f,H,W)=>{ bush(b,H*.8,W,30,W*.26,W*.05,"#93BE6B","#5E9849","#93B565"); heads(f,H,W,11,.024,9,"#FFFFFF","#F0BE2C",{cup:-.1}); },
  marigold:(b,f,H,W)=>{ bush(b,H*.85,W,34,W*.3,W*.09,"#5E9440","#2F6A33","#6F8F4A"); for(let i=0;i<8;i++){ const a=i*GA,r=W*.38*Math.sqrt((i+.3)/8),x=Math.cos(a)*r,z=Math.sin(a)*r,y=H*(.95-.3*r/(W*.4)); const c=i%3===0?"#F7B52A":"#EE7F1C"; f.flower(x,y,z,.04,10,c,null,.2,.05); f.flower(x,y+.01,z,.029,8,c,"#D9601A",.2,.3); } },
  nasturt:(b,f,H,W)=>{ for(let i=0;i<20;i++){ const a=i*GA,r=W*.46*Math.sqrt((i+.4)/20),x=Math.cos(a)*r,z=Math.sin(a)*r,h=H*(.35+.4*b.r()); b.rod("#A5C878",[x*.5,0,z*.5],[x,h,z],.003); b.add(PRIM.disc,i%2?"#6FA94A":"#5B9640",x,h,z,W*.115,.004,W*.115,.2*(b.r()-.5),0,.2*(b.r()-.5)); } for(let i=0;i<8;i++){ const a=i*GA+1,r=W*.38*Math.sqrt((i+.4)/8); f.flower(Math.cos(a)*r,H*.86,Math.sin(a)*r,.034,5,i%2?"#EE5A24":"#F59A23","#B33A16",.5,.5); } },
  borage:(b,f,H,W)=>{ bush(b,H*.9,W,30,W*.32,W*.18,"#8FB083","#56805A","#93A985"); for(let i=0;i<12;i++){ const a=i*GA,r=W*.4*Math.sqrt((i+.3)/12); f.flower(Math.cos(a)*r,H*(1-.3*r/(W*.4)),Math.sin(a)*r,.028,5,"#4C73D9","#2A2F55",.6); } }
};
const FLOWERS = ["marigold","nasturt","sunflower","borage","lavender","chamomile","dill"];
const LEGUME  = ["bean","pea","peanut"];

const geoCache = {};
function cropGeo(id, info){
  if(geoCache[id]) return geoCache[id];
  const H = ((info && info.height) || 50)/100, W = SIZE[id] || .3, b = new Geo(id), f = new Geo(id+"f");
  (MAKE[id] || ((b,f,H,W)=>bush(b,H,W,28,W*.3,W*.2,"#7FB04C","#457F33")))(b,f,H,W);
  return geoCache[id] = { body:b.geom(), fruit: f.p.length ? f.geom() : null, H, W };
}

/* ══ 두둑·구조물의 땅 모양 ══════════════════════════════════════ */
const GROW = { bedRound:1, bedRect:1, keyhole:1, spiral:1, mandala:1, hugel:1, trellis:1 };
const SPH = r => Math.min(.75, r*1.1);
function notch(dx,dy){ let a=Math.atan2(dy,dx); if(a<0) a+=TAU; const t=a/TAU; return t>.055 && t<.195; }
/* 이 자리의 흙 높이. 두둑 밖이면 -1 */
function top(p, x, y){
  const dx=x-p.x, dy=y-p.y, d=Math.hypot(dx,dy), r=p.r||.5, w=p.w||1, h=p.h||.7;
  switch(p.t){
    case "bedRound": return d<=r ? .16 : -1;
    case "bedRect":  return Math.abs(dx)<=w/2 && Math.abs(dy)<=h/2 ? .2 : -1;
    case "keyhole":  return d<=r && d>=r*.24 && !notch(dx,dy) ? .32+.1*(1-d/r) : -1;
    case "spiral":   return d<=r ? .14+SPH(r)*(1-d/r)*.85 : -1;
    case "mandala": { for(let i=0;i<8;i++){ const a=-PI/2+i/8*TAU, ux=dx-Math.cos(a)*r*.58, uy=dy-Math.sin(a)*r*.58;
        const ra=(ux*Math.cos(a)+uy*Math.sin(a))/(r*.4), ta=(-ux*Math.sin(a)+uy*Math.cos(a))/(r*.235); if(ra*ra+ta*ta<=1) return .14; } return -1; }
    case "hugel": { const L=Math.max(w,h)/2, s=Math.min(w,h)/2, u=w>=h?dx:dy, v=w>=h?dy:dx, q=Math.hypot(Math.max(0,Math.abs(u)-(L-s)),v)/s;
        return q<=1 ? .05+Math.min(.7,s*1.35)*Math.pow(1-q*q,.75) : -1; }
    case "trellis":  return Math.abs(dx)<=w/2 && Math.abs(dy)<=.12 ? .06 : -1;
  }
  return -1;
}
const half = p => p.r!=null ? [p.r,p.r] : [(p.w||1)/2, p.t==="trellis" ? .12 : p.t==="bench" ? .15 : (p.h||.7)/2];

const SOIL=["#694930","#62432C","#704E34"], STONE=["#B9B2A2","#A79F8E","#C9C3B4","#978F80"], WOOD=["#A47C50","#8E6A43","#B58D60"];
function skin(g, p, ring, na, fy, color, skip){
  const pt=(t,a)=>{ const q=ring(t,a); return [q[0]-p.x, Math.max(0,fy(q[0],q[1])), q[1]-p.y]; }, C=color.map(col);
  for(let i=0;i<na;i++){ const a0=i/na*TAU,a1=(i+1)/na*TAU; if(skip&&skip((a0+a1)/2)) continue;
    const N=ring.n||7; for(let j=0;j<N;j++){ const s=ring.s||0,t0=lerp(s,1,j/N),t1=lerp(s,1,(j+1)/N);
      const A=pt(t0,a0),B=pt(t1,a0),D=pt(t0,a1),E=pt(t1,a1),c1=shade(C[Math.floor(g.r()*C.length)],.94+g.r()*.12),c2=shade(C[Math.floor(g.r()*C.length)],.94+g.r()*.12);
      if(t0>0.001) g.tri(A,B,D,c1,c1,c1,.12); g.tri(D,B,E,c2,c2,c2,.12); } } }
function partGeo(p){
  const g=new Geo(p.t+(p.w||"")+(p.r||"")), R=g.r, pick=a=>a[Math.floor(R()*a.length)], r=p.r||.5, w=p.w||1, h=p.h||.7, wt=new Geo("w");
  const disc=n=>{ const f=(t,a)=>[p.x+Math.cos(a)*r*t*.995,p.y+Math.sin(a)*r*t*.995]; f.n=n||6; return f; };
  const inside=(x,y)=>top(p,p.x+(x-p.x)*.99,p.y+(y-p.y)*.99);
  const stones=(rr,n,y0,layers,s,skip)=>{ for(let k=0;k<layers;k++) for(let i=0;i<n;i++){ const a=(i+(k%2)*.5)/n*TAU; if(skip&&skip(a)) continue; g.rock(pick(STONE),Math.cos(a)*rr,y0+k*s*1.25,Math.sin(a)*rr,s,s*.78); } };
  switch(p.t){
    case "bedRound": skin(g,p,disc(5),36,inside,SOIL); stones(r,Math.max(14,Math.round(r*TAU/.13)),.07,1,.075); break;
    case "bedRect": {
      const nx=Math.max(2,Math.round(w/.12)), ny=Math.max(2,Math.round(h/.12)), J=(i,j)=>.185+.02*Math.sin(i*12.9+j*7.3);
      for(let i=0;i<nx;i++) for(let j=0;j<ny;j++){ const q=(a,b)=>[-w/2+w*a/nx,J(a,b),-h/2+h*b/ny],c=shade(col(pick(SOIL)),.92+R()*.16); g.tri(q(i,j),q(i,j+1),q(i+1,j),c,c,c,.12); g.tri(q(i+1,j),q(i,j+1),q(i+1,j+1),c,c,c,.12); }
      for(const k of [0,1]){ const c=WOOD[k]; g.box(c,0,.055+k*.105,-h/2,w+.05,.098,.035); g.box(c,0,.055+k*.105,h/2,w+.05,.098,.035); g.box(c,-w/2,.055+k*.105,0,.035,.098,h); g.box(c,w/2,.055+k*.105,0,.035,.098,h); }
      for(const sx of [-1,1]) for(const sz of [-1,1]) g.box("#7C5C3A",sx*(w/2-.03),.12,sz*(h/2-.03),.05,.25,.05);
      break; }
    case "keyhole": {
      const f=disc(6); f.s=.24; const nk=a=>notch(Math.cos(a),Math.sin(a));
      skin(g,p,f,48,(x,y)=>{ const d=Math.hypot(x-p.x,y-p.y); return .32+.1*(1-d/r); },SOIL,nk);
      stones(r,Math.max(18,Math.round(r*TAU/.15)),.07,3,.085,nk);
      for(const t of [.055,.195]) for(let k=0;k<3;k++) for(let i=0;i<Math.round(r*.7/.14);i++){ const d=r*.32+i*.14; g.rock(pick(STONE),Math.cos(t*TAU)*d,.07+k*.105,Math.sin(t*TAU)*d,.075,.06); }
      const rc=r*.24, hc=.68; g.add(PRIM.disc,"#4B3825",0,hc*.42,0,rc*.9,hc*.84,rc*.9);
      for(let i=0;i<16;i++){ const a=i/16*TAU; g.rod(pick(WOOD),[Math.cos(a)*rc,0,Math.sin(a)*rc],[Math.cos(a)*rc,hc,Math.sin(a)*rc],.011); }
      for(let k=0;k<4;k++) for(let i=0;i<16;i++){ const a=i/16*TAU,b=(i+1)/16*TAU; g.rod("#B99767",[Math.cos(a)*rc,.44+k*.06,Math.sin(a)*rc],[Math.cos(b)*rc,.44+k*.06,Math.sin(b)*rc],.009); }
      for(let i=0;i<9;i++) g.ball(["#7FA04A","#D98A3A","#A5B95C","#8A5A33"][i%4],Math.cos(i*GA)*rc*.6*R(),hc*.86,Math.sin(i*GA)*rc*.6*R(),.035,.02);
      break; }
    case "spiral": {
      skin(g,p,disc(9),44,inside,SOIL);
      let L=0,pv=null; for(let i=0;i<=400;i++){ const t=i/400,a=t*PI*3.1-PI/2,rad=r*(.97-t*.76),x=Math.cos(a)*rad,z=Math.sin(a)*rad;
        if(pv) L+=Math.hypot(x-pv[0],z-pv[1]); pv=[x,z]; if(L>.105||i===0){ L=0; const y=Math.max(0,top(p,p.x+x*.995,p.y+z*.995)); g.rock(pick(STONE),x,y+.02,z,.068,.062); if(y>.2) g.rock(pick(STONE),x*1.05,y-.06,z*1.05,.06,.055); } }
      stones(r*1.0,Math.max(14,Math.round(r*TAU/.14)),.05,1,.075); break; }
    case "mandala": {
      g.add(PRIM.disc,"#D9CDB0",0,.012,0,r,.02,r,0,0,0,.05);
      for(let i=0;i<8;i++){ const a=-PI/2+i/8*TAU, cx=p.x+Math.cos(a)*r*.58, cy=p.y+Math.sin(a)*r*.58;
        const f=(t,b)=>{ const u=Math.cos(b)*r*.4*t,v=Math.sin(b)*r*.235*t; return [cx+u*Math.cos(a)-v*Math.sin(a),cy+u*Math.sin(a)+v*Math.cos(a)]; }; f.n=3;
        skin(g,p,f,20,()=>.14,SOIL);
        for(let k=0;k<16;k++){ const q=f(1,k/16*TAU); g.rock(pick(STONE),q[0]-p.x,.055,q[1]-p.y,r*.05+.015,.06); } }
      for(let k=0;k<12;k++) g.rock(pick(STONE),Math.cos(k/12*TAU)*r*.17,.05,Math.sin(k/12*TAU)*r*.17,.05,.045);
      wt.add(PRIM.disc,"#5FA6B4",0,.05,0,r*.15,.02,r*.15,0,0,0,.05); break; }
    case "hugel": {
      const L=Math.max(w,h)/2,s=Math.min(w,h)/2,hz=w>=h, f=(t,a)=>{ const u=Math.cos(a)*s*t+Math.sign(Math.cos(a))*(L-s)*t,v=Math.sin(a)*s*t; return hz?[p.x+u,p.y+v]:[p.x+v,p.y+u]; }; f.n=7;
      skin(g,p,f,36,(x,y)=>top(p,p.x+(x-p.x)*.985,p.y+(y-p.y)*.985),["#6F4E33","#7C6A3E","#5E4129","#86794A"]);
      for(let i=0;i<5;i++){ const z=(i-2)*s*.36,y=.07+(i%2)*.09,q=hz?[[-L*1.03,y,z],[-L*.55,y,z]]:[[z,y,-L*1.03],[z,y,-L*.55]],o=q.map(e=>hz?[-e[0],e[1],e[2]]:[e[0],e[1],-e[2]]); g.rod(pick(["#7A5B3A","#8C6B45"]),...q,.055); g.rod(pick(["#7A5B3A","#8C6B45"]),...o,.055); }
      for(let i=0;i<26;i++){ const a=i*GA,t=.55+.4*R(),q=f(t,a); g.leaf(q[0]-p.x,Math.max(0,top(p,q[0],q[1])),q[1]-p.y,a+R()*2,.35,-.5,.1,.012,"#D9C182","#B99B58",2,0); }
      break; }
    case "trellis": {
      const H=1.75,n=Math.max(2,Math.round(w/.6)); for(let i=0;i<10;i++) g.box(pick(SOIL),-w/2+w*(i+.5)/10,.025,0,w/10,.07,.24);
      for(let i=0;i<=n;i++){ const x=-w/2+w*i/n; g.rod("#C0A069",[x,0,.0],[x,H,.0],.019); }
      for(const y of [.35,1.05,H-.03]) g.rod("#B48F58",[-w/2-.05,y,0],[w/2+.05,y,0],.014);
      for(let i=1;i<w/.15;i++) g.rod("#DCCBA0",[-w/2+i*.15,.05,0],[-w/2+i*.15,H-.03,0],.0028); for(let y=.2;y<H;y+=.17) g.rod("#DCCBA0",[-w/2,y,0],[w/2,y,0],.0028);
      break; }
    case "compost": { const s=r*.92,hc=.55; for(const x of [-1,1]) for(const z of [-1,1]) g.box("#7C5C3A",x*s,hc/2+.02,z*s,.045,hc+.04,.045);
      for(let k=0;k<5;k++){ const y=.06+k*.108; g.box(WOOD[k%3],0,y,-s,s*2,.075,.02); g.box(WOOD[(k+1)%3],0,y,s,s*2,.075,.02); g.box(WOOD[k%3],-s,y,0,.02,.075,s*2); g.box(WOOD[(k+2)%3],s,y,0,.02,.075,s*2); }
      g.box("#4F3B26",0,.2,0,s*1.9,.4,s*1.9); for(let i=0;i<14;i++) g.ball(["#7FA04A","#C98A3A","#6B4A2C","#A5B95C"][i%4],(R()-.5)*s*1.5,.41,(R()-.5)*s*1.5,.05,.022); break; }
    case "water": stones(r,Math.max(9,Math.round(r*TAU/.12)),.05,2,.06); g.add(PRIM.disc,"#6E7F78",0,.04,0,r*.92,.05,r*.92); wt.add(PRIM.disc,"#5FA6B4",0,.11,0,r*.9,.02,r*.9,0,0,0,.05); for(let i=0;i<3;i++) g.add(PRIM.disc,"#6FA052",Math.cos(i*2.2)*r*.45,.125,Math.sin(i*2.2)*r*.45,r*.2,.008,r*.2); break;
    case "bench": for(let i=0;i<3;i++) g.box(WOOD[i%3],0,.42,-.11+i*.11,w,.035,.095); for(const x of [-1,1]) g.box("#7C5C3A",x*(w/2-.1),.2,0,.06,.4,.28); break;
    case "stone": g.add(PRIM.rock,pick(STONE),0,.012,0,r,.03,r*.92,0,R()*6,0,.1); break;
    case "shrub": g.rod("#7A5B3A",[0,0,0],[0,r*.8,0],.025); for(let i=0;i<13;i++){ const a=i*GA,q=r*.62*Math.sqrt((i+.2)/13); g.ball(["#5F9448","#74A857","#4E8240"][i%3],Math.cos(a)*q,r*(.95-.5*q/r)+.05*R(),Math.sin(a)*q,r*.4,r*.36,r*.4,.25); }
      for(let i=0;i<16;i++){ const a=i*GA,q=r*.9*Math.sqrt((i+.5)/16); g.ball("#4C5FA8",Math.cos(a)*q,r*(1.28-.75*(q/r)*(q/r)),Math.sin(a)*q,.02); } break;
  }
  return { g:g.geom(), w: wt.p.length ? wt.geom() : null };
}

/* ══ 해 ═════════════════════════════════════════════════════════
   위도 34.6° (전남 고흥). 한국 표준시를 태양시로 바꿔 계산합니다.  */
const LAT = 34.6*PI/180, LON = 127.3;
function sunAt(month, kst){
  const n = 30.42*(month-.5), B = TAU*(n-81)/365, eot = (9.87*Math.sin(2*B)-7.53*Math.cos(B)-1.5*Math.sin(B))/60;
  const H = (kst - (135-LON)/15 + eot - 12)*PI/12, d = 23.45*PI/180*Math.sin(TAU*(284+n)/365);
  const up = Math.sin(LAT)*Math.sin(d)+Math.cos(LAT)*Math.cos(d)*Math.cos(H);
  return { x:-Math.cos(d)*Math.sin(H), y:up, z:Math.sin(LAT)*Math.cos(d)*Math.cos(H)-Math.cos(LAT)*Math.sin(d), alt:Math.asin(up)*180/PI };
}
const WALL = { E:"W", W:"E", N:"S" };         // 해 드는 쪽의 반대편에 담장·건물
const WH = 2.6, WD = 1.0;
const sunCache = {};
function sunTimes(m){ return sunCache[m] || (sunCache[m] = (()=>{ const a=[]; for(let h=5;h<20;h+=.5){ const s=sunAt(m,h+.25); if(s.alt>4){ const k=Math.hypot(s.x,s.z)||1e-6; a.push({x:s.x/k,z:s.z/k,t:s.y/k}); } } return a; })()); }

/* ══ 예시 텃밭 ══════════════════════════════════════════════════ */
function spacing(info,id){ return Math.max(.08, ((info[id]&&info[id].spacing) || (SIZE[id]||.3)*100)/100); }
/* 간격을 지키며 n포기를 놓습니다. ok=놓아도 되는 자리, score=작을수록 먼저 */
function sowInto(S, info, id, n, cx, cy, ok, score, reach){
  const st=spacing(info,id), cand=[], R=Math.ceil((reach||3)/st)+1; let k=0;
  for(let row=-R;row<=R;row++) for(let c=-R;c<=R;c++){ const x=cx+(c+(row&1?.5:0))*st, y=cy+row*st*.866; if(x<.04||y<.04||x>S.bed.w-.04||y>S.bed.h-.04||!ok(x,y)) continue; cand.push([score?score(x,y):Math.hypot(x-cx,y-cy),x,y]); }
  cand.sort((a,b)=>a[0]-b[0]);
  for(const [,x,y] of cand){ if(k>=n||S.crops.length>=420) break;
    if(S.crops.some(q=>{ const g=(st+spacing(info,q.t))*.42; return (q.x-x)**2+(q.y-y)**2<g*g; })) continue;
    S.crops.push({t:id,x:+x.toFixed(3),y:+y.toFixed(3)}); k++; }
  return k;
}
function presets(info){
  const mk=(w,h,parts,paths)=>({bed:{w,h},sun:"S",paths:paths||[],parts,crops:[]});
  const fill=(S,i,list,out)=>{ const p=S.parts[i]; list.forEach(([id,n,far])=>sowInto(S,info,id,n,p.x,p.y,(x,y)=>top(p,p.x+(x-p.x)*1.08,p.y+(y-p.y)*1.08)>=0,(x,y)=>(far?-1:1)*Math.hypot(x-p.x,y-p.y),2.5)); return S; };
  return [
    { id:"plan", name:"기본 제시안", sub:"4 × 3 m, 네 가지 두둑을 한 번에", make:()=>K.defaultDesign() },
    { id:"school", name:"어린이 체험 텃밭", sub:"6 × 4.5 m, 만다라와 허브 나선", make(){
      const S=mk(6,4.5,[{t:"mandala",x:3,y:2.35,r:1.15},{t:"spiral",x:.95,y:3.45,r:.72},{t:"keyhole",x:.98,y:1.15,r:.8},{t:"bedRect",x:5.05,y:1.0,w:1.6,h:.75},{t:"bedRect",x:5.05,y:2.3,w:1.6,h:.75},{t:"hugel",x:4.95,y:3.7,w:1.75,h:.9},{t:"trellis",x:3,y:.2,w:2.2},{t:"compost",x:.35,y:2.3,r:.25},{t:"water",x:5.7,y:.3,r:.2},{t:"bench",x:2.9,y:4.2,w:1.1},{t:"stone",x:2.2,y:4.1,r:.12},{t:"stone",x:2.05,y:3.85,r:.12}],
        [{mat:"chip",w:.5,pts:[[2.1,4.45],[1.95,3.6],[1.75,2.4],[1.95,1.4],[3,.85],[4,1.4],[4.15,2.4],[3.95,3.4],[3,3.8],[2.1,3.6]]}]);
      fill(S,0,[["lettuce",16],["marigold",9,1],["basil",8],["bokchoy",10]]); fill(S,1,[["rosemary",1],["lavender",2],["chamomile",4],["basil",3],["parsley",5,1],["mint",2,1]]); fill(S,2,[["kale",3],["tomato",2],["scallion",8,1],["marigold",3,1]]);
      fill(S,3,[["carrot",26],["onion",14]]); fill(S,4,[["strawberry",12]]); fill(S,5,[["zucchini",1],["potato",3],["nasturt",4,1]]);
      for(let i=0;i<5;i++) S.crops.push({t:i%2?"bean":"cucumber",x:2.05+i*.47,y:.2}); [.25,5.2].forEach((x,i)=>S.crops.push({t:"sunflower",x:i?4.35:1.65,y:.22})); return S; } },
    { id:"three", name:"세 자매 밭", sub:"3 × 3 m, 옥수수와 콩과 호박", make(){
      const S=mk(3,3,[{t:"bedRound",x:1.5,y:1.45,r:1.08},{t:"stone",x:1.52,y:1.9,r:.13},{t:"stone",x:1.52,y:2.25,r:.13},{t:"compost",x:.3,y:2.7,r:.24},{t:"water",x:2.72,y:2.72,r:.18}],[{mat:"chip",w:.4,pts:[[.7,2.95],[1.5,2.8],[2.35,2.95]]}]);
      [[1.2,1.0],[1.55,1.0],[1.9,1.0],[1.38,1.32],[1.73,1.32]].forEach(q=>S.crops.push({t:"corn",x:q[0],y:q[1]})); [[1.0,1.22],[1.55,1.2],[2.08,1.22],[1.55,1.55],[1.2,1.53]].forEach(q=>S.crops.push({t:"bean",x:q[0],y:q[1]})); [[1.0,1.93],[2.05,1.9]].forEach(q=>S.crops.push({t:"pumpkin",x:q[0],y:q[1]})); [[.42,1.2],[2.6,1.2],[1.86,2.36]].forEach((q,i)=>S.crops.push({t:i<2?"marigold":"nasturt",x:q[0],y:q[1]})); return S; } },
    { id:"box", name:"상자텃밭", sub:"1.2 × 0.6 m, 베란다와 마당 한쪽", make(){ const S=mk(1.2,.6,[{t:"bedRect",x:.6,y:.3,w:1.14,h:.54}]); [["tomato",.3,.17],["tomato",.85,.17],["basil",.57,.2],["marigold",1.05,.42],["lettuce",.18,.44],["lettuce",.42,.44],["lettuce",.64,.44],["scallion",.8,.45],["scallion",.88,.45]].forEach(([t,x,y])=>S.crops.push({t,x,y})); return S; } },
    { id:"blank", name:"빈 밭", sub:"4 × 3 m, 처음부터 직접", make:()=>K.blankDesign(4,3) }
  ];
}

const PART_TIP = {
  bedRound:"둥글게 두르면 어느 쪽에서도 손이 닿습니다. 지름 1.2m 안팎이 편합니다.", bedRect:"가장 다루기 쉬운 두둑입니다. 폭은 1.2m를 넘기지 않아야 가운데까지 손이 닿습니다.",
  keyhole:"가운데 퇴비통에 부엌 찌꺼기를 넣고 물을 부으면 양분이 두둑 전체로 스밉니다. 터진 쪽으로 들어가 섭니다.", spiral:"꼭대기는 마르고 아래는 축축합니다. 로즈마리는 위에, 민트와 파슬리는 아래에 심습니다.",
  mandala:"꽃잎마다 다른 작물을 심고 사이로 걸어 다닙니다. 가운데 물이 벌과 새를 부릅니다.", hugel:"통나무와 가지를 묻고 흙을 덮은 언덕입니다. 나무가 썩으며 물을 머금고 양분을 냅니다.",
  trellis:"덩굴 작물을 위로 올려 땅을 아낍니다. 북쪽에 세워야 다른 작물이 그늘지지 않습니다.", compost:"마른 갈색 재료와 젖은 초록 재료를 켜켜이 쌓습니다. 밭 가까이 둘수록 자주 쓰게 됩니다.",
  water:"빗물을 받아 두면 물주기가 쉽고, 개구리와 벌이 찾아와 해충을 줄여 줍니다.", bench:"앉아서 바라보는 자리입니다. 퍼머컬처는 관찰에서 시작합니다.", stone:"흙을 밟아 다지지 않도록 디딜 곳을 정해 둡니다.", shrub:"블루베리 같은 떨기나무입니다. 바람을 막고 여러 해 열매를 줍니다."
};

/* ══ 화면 ═══════════════════════════════════════════════════════ */
const CSS = `
.g3{position:fixed;inset:0;z-index:125;display:grid;grid-template:auto minmax(0,1fr) auto/minmax(0,1fr);background:#FCFAF1;color:#3A3327;font:400 15px/1.5 var(--body,'Pretendard Variable',Pretendard,-apple-system,sans-serif);padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);-webkit-user-select:none;user-select:none}
.g3 *{box-sizing:border-box;margin:0;-webkit-tap-highlight-color:transparent}
.g3 button{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation;border:0;background:none;padding:0}
.g3 button:focus-visible,.g3 input:focus-visible{outline:3px solid #DD9A35;outline-offset:2px}
.g3 svg.i{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}
.g3-top{display:flex;align-items:center;gap:4px;padding:6px 8px;background:#26492F;color:#FCFAF1}
.g3-top h2{font:700 17px/1.2 var(--display,'Gowun Batang',serif);margin-right:auto!important;padding-left:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.g3-top button{min-width:44px;height:44px;display:grid;place-items:center;border-radius:12px}.g3-top button:disabled{opacity:.35}
.g3-top .sv{background:#F2C14E;color:#2b2a1c;font-weight:700;padding:0 16px}
.g3-stage{position:relative;overflow:hidden;background:#CFE3E4}
.g3-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none}
.g3-views{position:absolute;right:10px;top:10px;display:grid;grid-auto-flow:column;gap:6px}
.g3-views button,.g3-exit{background:#FCFAF1;border-radius:13px;box-shadow:0 2px 8px #0003;min-width:52px;height:50px;display:grid;place-items:center;font-size:11.5px;font-weight:700;line-height:1.1;padding:5px 7px 4px}
.g3-views .on{background:#2F5D3F;color:#fff}
.g3 .g3-exit{position:absolute;left:10px;top:10px;height:44px;padding:0 14px;font-size:14px}
.g3-compass{position:absolute;left:12px;top:12px;width:46px;height:46px;pointer-events:none}
.g3-say{position:absolute;left:50%;top:70px;transform:translateX(-50%);max-width:calc(100% - 40px);background:#26492FF2;color:#fff;border-radius:12px;padding:8px 13px;font-size:14px;font-weight:600;text-align:center;pointer-events:none;transition:opacity .25s;opacity:0;width:max-content}
.g3-say.on{opacity:1}
.g3-tag{position:absolute;left:50%;top:70px;transform:translateX(-50%);max-width:calc(100% - 40px);width:max-content;border-radius:12px;padding:9px 15px;font-size:15px;font-weight:700;text-align:center;pointer-events:none;opacity:0;background:#FCFAF1;color:#3A3327;box-shadow:0 2px 10px #0004;z-index:2}
.g3-tag.on{opacity:1}.g3-tag.good{background:#1F7A3E;color:#fff}.g3-tag.bad{background:#B93A22;color:#fff}
.g3-klass{position:absolute;left:10px;right:10px;top:68px;height:40px;display:flex;align-items:center;gap:10px;background:#F2C14E;color:#2b2a1c;border-radius:12px;padding:0 5px 0 13px;font-weight:700;font-size:14.5px;box-shadow:0 2px 8px #0003}
.g3-klass b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:auto}.g3-klass span{white-space:nowrap;font-variant-numeric:tabular-nums}.g3-klass.late{background:#B93A22;color:#fff}.g3-klass button{height:44px;margin:-2px 0;padding:0 12px;text-decoration:underline;text-underline-offset:3px;font-weight:700}
.g3.klass .g3-say,.g3.klass .g3-tag{top:118px}
.g3-ask input{width:100%;height:46px;border:1.5px solid #CFC7AA;border-radius:12px;padding:0 13px;font:inherit;font-size:16px;background:#fff;color:inherit;-webkit-user-select:text;user-select:text}.g3-ask label{display:block;font-weight:700;font-size:14.5px;margin:12px 0 5px}.g3-ask>div{max-height:100%;overflow:auto}.g3-ask .g3-row{flex-wrap:wrap}
.g3-card{position:absolute;left:10px;right:10px;bottom:10px;max-width:460px;margin:auto!important;background:#FCFAF1;border-radius:16px;box-shadow:0 5px 22px #0004;padding:12px 14px;max-height:78%;overflow:auto}
.g3-card h3{font:700 18px/1.25 var(--display,'Gowun Batang',serif);padding-right:44px}.g3-card p{font-size:14px;margin-top:4px}
.g3-card .x{position:absolute;right:4px;top:4px;width:44px;height:44px;display:grid;place-items:center}
.g3-facts{display:flex;flex-wrap:wrap;gap:3px 14px;font-size:13px;margin-top:7px!important}.g3-facts b{color:#2F5D3F}
.g3-acts{display:flex;gap:7px;margin-top:10px!important;flex-wrap:wrap}
.g3 .b{min-height:44px;padding:0 14px;border-radius:12px;background:#E3EDDC;font-weight:700;font-size:14px;display:inline-flex;align-items:center;gap:6px;justify-content:center}
.g3-card.mini p,.g3-card.mini .g3-facts,.g3-card.mini .g3-acts:last-child{display:none}.g3-acts.nud{align-items:center}.g3-acts.nud span{font-size:13px;font-weight:600;color:#66644f}.g3-acts.nud .b{width:46px;padding:0}
.g3 .c.mv{position:sticky;left:0;z-index:1;display:inline-flex;align-items:center;gap:5px;border-color:#DD9A35;box-shadow:6px 0 8px -4px #FCFAF1}.g3 .c.mv.on{background:#DD9A35;border-color:#DD9A35;color:#2b2a1c}
.g3 .b.k{background:#2F5D3F;color:#fff}.g3 .b.r{background:#F6E0D8;color:#94321F}
.g3-dock{background:#FCFAF1;min-height:0;display:flex;flex-direction:column}
.g3-modes{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));background:#EFEBD9}
.g3-modes button{height:48px;font-weight:700;font-size:14px;color:#6b6a55}.g3-modes .on{background:#FCFAF1;color:#26492F;box-shadow:inset 0 3px #2F5D3F}
.g3-pane{height:210px;overflow:auto;padding:10px 12px 12px;overscroll-behavior:contain}
.g3-row{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;align-items:center}.g3-row::-webkit-scrollbar{display:none}
.g3 .c{flex:none;min-height:40px;padding:0 13px;border-radius:999px;border:1.5px solid #D9D2B8;font-weight:600;font-size:14px;white-space:nowrap;background:#fff}
.g3 .c.on{background:#2F5D3F;border-color:#2F5D3F;color:#fff}
.g3-shelf{display:grid;grid-auto-flow:column;grid-auto-columns:78px;gap:7px;overflow-x:auto;padding:9px 0 7px;scrollbar-width:none}
.g3-shelf button{border:2px solid #E4DDC5;border-radius:14px;background:#fff;height:92px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;font-size:13px;font-weight:600;padding-bottom:5px;overflow:hidden;white-space:nowrap}
.g3-shelf .on{border-color:#2F5D3F;background:#E3EDDC}.g3-shelf canvas{width:62px;height:62px}
.g3-hint{font-size:13.5px;color:#66644f}
.g3-lab{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-weight:700;font-size:15px}.g3-lab span{font-weight:500;font-size:13.5px;color:#66644f}
.g3 input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:36px;background:none;display:block}
.g3 input[type=range]::-webkit-slider-runnable-track{height:8px;border-radius:9px;background:var(--tr,#D9D2B8)}.g3 input[type=range]::-moz-range-track{height:8px;border-radius:9px;background:var(--tr,#D9D2B8)}
.g3 input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:28px;height:28px;margin-top:-10px;border-radius:50%;background:#DD9A35;border:3px solid #fff;box-shadow:0 1px 5px #0005}.g3 input[type=range]::-moz-range-thumb{width:24px;height:24px;border-radius:50%;background:#DD9A35;border:3px solid #fff}
.g3-heat{display:flex;align-items:center;gap:8px;font-size:13px;margin-top:6px!important}.g3-heat i{flex:1;height:11px;border-radius:9px;background:linear-gradient(90deg,#3B3F7A,#7D5A92,#D9735B,#F2B544,#FFF0A0)}
.g3-heat.wt i{background:linear-gradient(90deg,#1F4A78,#4A6F88,#94806A,#CBA46F,#EFD9A8)}
.g3-gantt{display:grid;grid-template-columns:62px repeat(12,minmax(0,1fr));gap:3px 1px;font-size:13px;align-items:center;margin-top:8px!important;position:relative}
.g3-gantt em{font-style:normal;text-align:center;font-size:13px;color:#66644f}.g3-gantt em.now{color:#fff;background:#2F5D3F;border-radius:6px;font-weight:700}
.g3-gantt u{height:14px;background:#F0ECDB}.g3-gantt .s{background:#C59A62}.g3-gantt .g{background:#9CC285}.g3-gantt .h{background:#DD9A35}
.g3-key{display:flex;gap:12px;font-size:13px;flex-wrap:wrap}.g3-key i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:4px;vertical-align:-1px}
.g3-todo{font-size:14px;margin-top:4px!important}.g3-todo b{color:#2F5D3F}
.g3-score{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;align-items:center}.g3-score strong{font:700 46px/1 var(--display,'Gowun Batang',serif);color:#2F5D3F}
.g3-bars{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:3px 8px;font-size:13px;align-items:center}.g3-bars i{height:8px;border-radius:9px;background:#EAE4CE;overflow:hidden}.g3-bars i::before{content:"";display:block;height:100%;width:var(--v);background:#5B9A68}.g3-bars .lo::before{background:#D9735B}
.g3-list{list-style:none;padding:0;margin-top:10px!important}.g3-list button{width:100%;text-align:left;display:flex;gap:10px;padding:10px 2px;border-top:1px solid #E4DDC5;font-size:14px;align-items:flex-start;min-height:44px}
.g3-list .m{flex:none;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;color:#fff;margin-top:1px}.g3-list .m svg{width:14px;height:14px;stroke-width:3}
.g3-list .bad{background:#C4553D}.g3-list .ok{background:#5B9A68}.g3-list .no{background:#C9C2A6}
.g3-list small{display:block;font-size:13px;color:#66644f}
.g3-log{list-style:none;padding:0}.g3-log li{display:flex;justify-content:space-between;gap:10px;padding:9px 2px;border-top:1px solid #E4DDC5;font-size:14px;flex-wrap:wrap}.g3-log span{color:#66644f}
.g3-lobby{position:absolute;inset:0;background:linear-gradient(#26492F00,#1D3A26E8 46%);display:flex;flex-direction:column;justify-content:flex-end;padding:20px 16px 18px;color:#fff;overflow:auto;z-index:3}
.g3-lobby>div{max-width:620px;width:100%;margin:auto auto 0!important}
.g3-lobby h2{font:700 32px/1.15 var(--display,'Gowun Batang',serif)}.g3-lobby p{margin:6px 0 14px;font-size:15px;max-width:34em}
.g3-lobby .pick{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.g3-lobby .pick button{background:#FCFAF1;color:#3A3327;border-radius:14px;padding:11px 13px;text-align:left;font-weight:700;min-height:66px;font-size:15px;line-height:1.3}.g3-lobby .pick small{display:block;font-weight:500;font-size:13px;color:#66644f}
.g3-lobby .pick .go{background:#F2C14E;grid-column:1/-1}.g3-lobby .pick .go small{color:#5b4a14}
.g3-lobby .pick .ph{grid-column:1/-1;background:#DCEBD0}
.g3-stage:has(>.g3-lobby)>.g3-views,.g3-stage:has(>.g3-lobby)>.g3-compass{visibility:hidden}
.g3-views [data-v=over]{padding-inline:4px}
.g3-wipe{position:absolute;left:12px;right:12px;bottom:12px;max-width:460px;margin:auto!important;display:flex;align-items:center;gap:10px;background:#FCFAF1;border-radius:14px;padding:3px 14px;font-size:13.5px;font-weight:700;box-shadow:0 2px 10px #0004}.g3-wipe span{flex:none}
.g3.over .g3-compass{display:none}.g3.over .g3-card{bottom:64px}
.g3-photo{position:absolute;inset:0;z-index:5;background:#1D3A26;color:#FCFAF1;display:grid;grid-template-rows:auto minmax(0,1fr);padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}
.g3-photo .hd{display:flex;align-items:center;gap:4px;padding:6px 8px}.g3-photo .hd button{width:44px;height:44px;display:grid;place-items:center}.g3-photo h2{font:700 18px/1.2 var(--display,'Gowun Batang',serif)}
.g3-photo .one{height:100%;overflow:auto;max-width:460px;margin:auto!important;padding:10px 22px 26px;display:flex;flex-direction:column;gap:11px;justify-content:center}.g3-photo .one svg:first-child{width:100%;border-radius:14px}.g3-photo h3{font:700 23px/1.3 var(--display,'Gowun Batang',serif)}.g3-photo .one p{font-size:15px}.g3-photo .sm{font-size:13.5px!important;opacity:.85}
.g3-photo .b{color:#26492F;min-height:50px;font-size:15.5px}.g3-photo .b.k{background:#F2C14E;color:#2b2a1c}.g3-photo .pickf{position:relative;cursor:pointer}.g3-photo .pickf input{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}.g3-photo .pickf:focus-within{outline:3px solid #fff;outline-offset:2px}
.g3-photo .bd{min-height:0;display:grid;grid-template-rows:minmax(0,1fr) auto}.g3-photo .one{grid-row:1/-1}
.g3-photo .im{display:grid;place-items:center;margin:6px 26px!important}.g3-photo .fr{position:relative}.g3-photo .fr img{width:100%;height:100%;display:block;border-radius:6px;pointer-events:none}.g3-photo .fr svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
.g3-photo .h{position:absolute;width:48px;height:48px;margin:-24px!important;touch-action:none!important;cursor:grab}.g3-photo .h::before{content:"";position:absolute;inset:13px;border-radius:50%;border:3px solid #fff;background:#F2C14Ecc;box-shadow:0 1px 5px #0008}
.g3-photo .lp{position:absolute;top:8px;width:120px;height:120px;border-radius:50%;border:3px solid #fff;box-shadow:0 3px 12px #0008;pointer-events:none}
.g3-photo .ct{padding:12px 16px 14px;max-width:640px;width:100%;margin:auto!important;display:grid;gap:9px;font-size:14.5px}.g3-photo .fs{display:flex;gap:18px;flex-wrap:wrap}.g3-photo .fs label{font-weight:700;display:flex;align-items:center;gap:8px}.g3-photo .fs input{width:68px;height:44px;border:0;border-radius:10px;padding:0 10px;font:inherit;font-size:16px;background:#fff;color:#3A3327;-webkit-user-select:text;user-select:text}.g3-photo .c{color:#3A3327}.g3-photo .c.on{background:#F2C14E;border-color:#F2C14E;color:#2b2a1c}.g3-photo .g3-hint{color:#DCE8D4}.g3-photo .er{color:#FFD0BF;font-weight:600}.g3-photo .er:empty{display:none}
.g3-ask{position:absolute;inset:0;background:#1D3A2699;display:grid;place-items:center;padding:20px;z-index:4}.g3-ask>div{background:#FCFAF1;border-radius:18px;padding:18px;max-width:350px;width:100%}.g3-ask h3{font:700 19px/1.3 var(--display,'Gowun Batang',serif)}.g3-ask p{margin:6px 0 14px;font-size:14.5px}.g3-ask img{width:100%;border-radius:12px;display:block;margin-top:10px;-webkit-user-select:auto;user-select:auto}
.g3-size{display:flex;gap:16px;flex-wrap:wrap;margin:8px 0!important}.g3-size div{display:flex;align-items:center;gap:6px;font-weight:600}.g3-size b{min-width:52px;text-align:center}.g3-size .b{padding:0;width:44px;font-size:20px}
.g3.walk .g3-dock,.g3.walk .g3-compass{display:none}
.g3 [hidden]{display:none!important}
@media(min-width:860px){.g3{grid-template:auto minmax(0,1fr)/minmax(0,1fr) 380px}.g3-top{grid-column:1/-1}.g3-pane{height:auto;flex:1;padding:14px 16px}.g3-shelf{grid-auto-flow:row;grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-columns:auto;overflow:visible}.g3-row.wrap{flex-wrap:wrap}.g3.walk{grid-template-columns:minmax(0,1fr) 0}.g3-lobby{padding:32px 40px}.g3-lobby .pick{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-height:620px){.g3-pane{height:168px}.g3-modes button{height:44px}}
@media(prefers-reduced-motion:reduce){.g3 *{transition:none!important}}`;
const IC = {
  x:'<path d="M6 6l12 12M18 6L6 18"/>', undo:'<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>', redo:'<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>',
  top:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>', iso:'<path d="M12 3l9 5v8l-9 5-9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>', walk:'<circle cx="13" cy="4.5" r="1.8"/><path d="M9 21l3-6-2-3 1-5 4 3 3 1M10 7l-3 2-1 3M12 15l3 2 1 4"/>',
  move:'<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>', over:'<rect x="3" y="3" width="13" height="13" rx="2"/><path d="M8 21h11a2 2 0 002-2V8M5 13l3-4 3 4 2-2 3 2"/>', cam:'<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.4"/>', copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5h10"/>', del:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', play:'<path d="M7 4l13 8-13 8z"/>', stop:'<path d="M7 5v14M17 5v14"/>', ok:'<path d="M5 13l4 4L19 7"/>', bang:'<path d="M12 5v9M12 18.5v.5"/>', dot:'<path d="M12 12v.01"/>'
};
const ic = k => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${IC[k]}</svg>`;
const SAVE = { get(k,d){ try{ const v=localStorage.getItem(k); return v==null?d:JSON.parse(v); }catch(e){ return d; } }, set(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){} } };

const GROUND = ["#C9BC8E","#C2BC8A","#B4BE7C","#A0C46E","#8DBB66","#80B25E","#76AA56","#7AAA57","#95AE5E","#B8B064","#C4B074","#C8B888"];
const LEAFS  = ["#8C7C64","#94836A","#D8B7B4","#9CC46A","#7BB257","#5F9E48","#548F41","#588F42","#7E9A48","#D08F3C","#B96C3A","#8E7258"];

let styled = false;
function open(design, opts){
  opts = opts || {};
  if(!styled){ const s=document.createElement("style"); s.textContent=CSS; document.head.appendChild(s); styled=true; }
  const INFO = Object.fromEntries((opts.plants||[]).map(p=>[p.id,p]));
  const COMP = opts.comp || {}, KIND = opts.kinds || {};
  const nm = id => (INFO[id]&&INFO[id].name) || NAME[id] || id;
  const calm = window.matchMedia && matchMedia("(prefers-reduced-motion:reduce)").matches;

  /* WebGL 을 먼저 열어 봅니다. 안 되면 던져서 앱이 안내하게 합니다 */
  const canvas = document.createElement("canvas");
  const rd = new T.WebGLRenderer({ canvas, antialias:true, powerPreference:"high-performance" });

  const clean = d => { const o=JSON.parse(JSON.stringify(d)); o.paths=o.paths||[]; o.parts=o.parts||[]; o.crops=(o.crops||[]).filter(c=>SIZE[c.t]); o.sun=o.sun||"S"; delete o.groups; return o; };
  const SETS = presets(INFO);
  const draft = SAVE.get("pcon_3d_draft", null);
  let S = clean(design || SETS[1].make());
  let START = JSON.stringify(S), hist=[], redo=[];
  let mode="build", sel=null, brush=null, tab="part", amount="one", tool="", month=6, hour=10.5, heat=false, playing="", walk=false, dead=false, dirty=true, shadowDirty=true, links=null;

  const root=document.createElement("div"); root.className="g3"; root.setAttribute("role","dialog"); root.setAttribute("aria-label","3D 텃밭 체험장");
  root.innerHTML=`<div class="g3-top"><button data-a="close" aria-label="닫기">${ic("x")}</button><h2>3D 텃밭 체험장</h2>
    <button data-a="undo" aria-label="되돌리기">${ic("undo")}</button><button data-a="redo" aria-label="다시 하기">${ic("redo")}</button><button data-a="save" class="sv">저장</button></div>
  <div class="g3-stage"><svg class="g3-compass" viewBox="-24 -24 48 48" aria-hidden="true"><circle r="22" fill="#FCFAF1E6"/><g><path d="M0-17L5 2 0-1-5 2z" fill="#C4553D"/><path d="M0 17L5-2 0 1-5-2z" fill="#B9B08F"/><text y="-6" x="0" font-size="0"></text></g></svg>
    <div class="g3-views"><button data-v="iso" class="on">${ic("iso")}비스듬</button><button data-v="top">${ic("top")}위에서</button><button data-v="walk">${ic("walk")}걷기</button><button data-v="over" hidden>${ic("over")}겹쳐보기</button><button data-v="cam">${ic("cam")}찍기</button></div>
    <label class="g3-wipe" hidden><span>꾸민 밭</span><input type="range" id="g3Wipe" min="0" max="1" step=".01" value="0" aria-label="원래 사진과 견주기"><span>원래 사진</span></label>
    <button class="g3-exit" data-v="iso" hidden>걷기 끝내기</button><div class="g3-say" role="status"></div><div class="g3-tag" role="status"></div><div class="g3-klass" hidden></div><div class="g3-card" hidden></div></div>
  <div class="g3-dock"><div class="g3-modes" role="tablist">${[["build","꾸미기"],["sun","햇빛"],["water","물"],["year","한 해"],["check","진단"],["quest","미션"]].map(([k,n])=>`<button role="tab" data-m="${k}">${n}</button>`).join("")}</div><div class="g3-pane"></div></div>`;
  const $=q=>root.querySelector(q), stageEl=$(".g3-stage"), pane=$(".g3-pane"), card=$(".g3-card");
  stageEl.prepend(canvas); document.body.appendChild(root);
  const oldOverflow=document.body.style.overflow; document.body.style.overflow="hidden";

  /* ── 장면 ── */
  const small=Math.min(innerWidth,innerHeight)<700;
  rd.shadowMap.enabled=true; rd.shadowMap.type=T.PCFSoftShadowMap; rd.shadowMap.autoUpdate=false; rd.setPixelRatio(Math.min(window.devicePixelRatio||1,2)); rd.autoClear=true;
  const scene=new T.Scene(); scene.fog=new T.Fog("#DCEBE6",26,95);
  const cam=new T.PerspectiveCamera(40,1,.08,170);
  const mat=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}), cropMat=mat.clone(), waterMat=new T.MeshPhongMaterial({vertexColors:true,shininess:120,specular:"#BFE6EC",emissive:"#0C2A30"});
  const hemi=new T.HemisphereLight("#E8F3FF","#8D8058",1.7), sun=new T.DirectionalLight("#FFF1D2",3.0); sun.castShadow=true; sun.shadow.mapSize.setScalar(small?1536:2048); sun.shadow.bias=-.0004; sun.shadow.normalBias=.018; scene.add(hemi,sun,sun.target);
  const tex={};
  function canvasTex(k,fn,n){ if(tex[k]) return tex[k]; const c=document.createElement("canvas"); c.width=c.height=n||256; fn(c.getContext("2d"),c.width,seeded(k)); const t=new T.CanvasTexture(c); t.wrapS=t.wrapT=T.RepeatWrapping; t.colorSpace=T.SRGBColorSpace; t.anisotropy=4; return tex[k]=t; }
  const PATHTEX={
    chip:()=>canvasTex("chip",(g,n,r)=>{ g.fillStyle="#B98E5C"; g.fillRect(0,0,n,n); for(let i=0;i<520;i++){ g.save(); g.translate(r()*n,r()*n); g.rotate(r()*6); g.fillStyle=["#D9B483","#A4784A","#C99E69","#8E6540","#E3C79C"][i%5]; g.fillRect(-9,-3,8+r()*14,3+r()*5); g.restore(); } }),
    grav:()=>canvasTex("grav",(g,n,r)=>{ g.fillStyle="#B8B1A0"; g.fillRect(0,0,n,n); for(let i=0;i<620;i++){ g.fillStyle=["#D8D3C6","#A19A8A","#C9C3B4","#8F897B","#E6E1D5"][i%5]; g.beginPath(); g.ellipse(r()*n,r()*n,3+r()*6,3+r()*4,r()*6,0,7); g.fill(); } }),
    grass:()=>canvasTex("grass",(g,n,r)=>{ g.fillStyle="#8DB862"; g.fillRect(0,0,n,n); for(let i=0;i<900;i++){ g.strokeStyle=["#A5CC74","#77A44F","#96C069"][i%3]; g.lineWidth=2; const x=r()*n,y=r()*n; g.beginPath(); g.moveTo(x,y); g.lineTo(x+(r()-.5)*7,y-5-r()*8); g.stroke(); } })
  };
  const mulch=()=>canvasTex("mulch",(g,n,r)=>{ g.fillStyle="#DDD9C8"; g.fillRect(0,0,n,n); for(let i=0;i<1500;i++){ const k=r(); g.strokeStyle=k<.35?"#F4F1E2":k<.7?"#C2BEA9":"#ABA98F"; g.lineWidth=1.6; const x=r()*n,y=r()*n,a=r()*6; g.beginPath(); g.moveTo(x,y); g.lineTo(x+Math.cos(a)*11,y+Math.sin(a)*11); g.stroke(); } });

  /* 흙에 배는 지도: 볕·젖은 정도를 표면 색으로 칠합니다(위를 보는 면에만) */
  const GM={on:{value:0},map:{value:null},size:{value:new T.Vector2(1,1)}};
  function soak(m){ m.onBeforeCompile=q=>{ q.uniforms.gOn=GM.on; q.uniforms.gMap=GM.map; q.uniforms.gSize=GM.size;
    q.vertexShader=q.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 vGP; varying float vGU;").replace("#include <project_vertex>","#include <project_vertex>\nvec4 gp=vec4(transformed,1.0);\n#ifdef USE_INSTANCING\ngp=instanceMatrix*gp;\n#endif\nvGP=(modelMatrix*gp).xyz; vGU=normalize(objectNormal).y;");
    q.fragmentShader=q.fragmentShader.replace("#include <common>","#include <common>\nuniform float gOn; uniform sampler2D gMap; uniform vec2 gSize; varying vec3 vGP; varying float vGU;").replace("#include <color_fragment>","#include <color_fragment>\nif(gOn>0.5){ vec2 u=vGP.xz/gSize+0.5; if(u.x>0.0&&u.y>0.0&&u.x<1.0&&u.y<1.0&&vGP.y<0.95) diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(gMap,u).rgb,0.86*smoothstep(0.45,0.8,abs(vGU))); }"); }; return m; }
  soak(mat);
  function gridMap(cells){ const {w,h}=S.bed,d=Math.max(.07,Math.sqrt(w*h/cells)),nx=Math.max(6,Math.round(w/d)),ny=Math.max(6,Math.round(h/d)); if(GM.map.value) GM.map.value.dispose(); const t=new T.DataTexture(new Uint8Array(nx*ny*4).fill(255),nx,ny,T.RGBAFormat); t.colorSpace=T.SRGBColorSpace; t.magFilter=t.minFilter=T.LinearFilter; GM.map.value=t; GM.size.value.set(w,h); const pts=[]; for(let j=0;j<ny;j++) for(let i=0;i<nx;i++) pts.push([(i+.5)*w/nx,(j+.5)*h/ny]); return pts; }
  function paintMap(vals,ramp){ const t=GM.map.value,D=t.image.data,n=ramp.length-1; vals.forEach((v,i)=>{ const q=clamp(v,0,1)*n,k=Math.min(n-1,Math.floor(q)),f=q-k; for(let c=0;c<3;c++) D[i*4+c]=lerp(ramp[k][c],ramp[k+1][c],f); }); t.needsUpdate=true; dirty=true; }
  const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));

  /* 하늘 */
  const skyG=new T.SphereGeometry(120,24,16); skyG.setAttribute("color",new T.BufferAttribute(new Float32Array(skyG.attributes.position.count*3),3));
  const sky=new T.Mesh(skyG,new T.MeshBasicMaterial({vertexColors:true,side:T.BackSide,fog:false,depthWrite:false})); scene.add(sky);
  const sunBall=new T.Mesh(new T.SphereGeometry(4,20,14),new T.MeshBasicMaterial({color:"#FFF3C2",fog:false})); scene.add(sunBall);
  const cloudG=(()=>{ const g=new Geo("cloud"); for(let k=0;k<9;k++){ const a=k*.72+.3,R=88,x=Math.cos(a)*R,z=Math.sin(a)*R,y=26+(k*7)%15; for(let i=0;i<5;i++) g.ball("#FFFFFF",x+(i-2)*4.6*Math.sin(a),y+(i%2)*1.6,z-(i-2)*4.6*Math.cos(a),5-Math.abs(i-2)*1.1,2.6-Math.abs(i-2)*.5,5-Math.abs(i-2),.03); } return g.geom(); })();
  const cloudM=new T.Mesh(cloudG,new T.MeshBasicMaterial({vertexColors:true,fog:false,transparent:true,opacity:.85})); scene.add(cloudM);

  const world=new T.Group(), decor=new T.Group(), partsG=new T.Group(), pathsG=new T.Group(), cropsG=new T.Group(), overlay=new T.Group(); scene.add(world); world.add(decor,partsG,pathsG,cropsG,overlay);
  const grassTex=canvasTex("meadow",(g,n,r)=>{ g.fillStyle="#D6D6CC"; g.fillRect(0,0,n,n); for(let i=0;i<70;i++){ const x=r()*n,y=r()*n,q=20+r()*60,w=g.createRadialGradient(x,y,0,x,y,q); const c=r()<.5?"255,255,240":"150,160,130"; w.addColorStop(0,`rgba(${c},.28)`); w.addColorStop(1,`rgba(${c},0)`); g.fillStyle=w; g.fillRect(0,0,n,n); } for(let i=0;i<5200;i++){ g.strokeStyle=["#FFFFF0","#AEB59E","#C3C8B2","#EDF0D8"][i%4]; g.lineWidth=1.3; const x=r()*n,y=r()*n; g.beginPath(); g.moveTo(x,y); g.lineTo(x+(r()-.5)*5,y-4-r()*7); g.stroke(); } },512); grassTex.repeat.set(62,62);
  const meadowMat=new T.MeshLambertMaterial({color:"#7EB058",map:grassTex}), plotMat=soak(new T.MeshLambertMaterial({map:mulch()})), treeMat=new T.MeshLambertMaterial({color:"#7BB257",flatShading:true});
  const meadow=new T.Mesh(new T.CircleGeometry(118,48).rotateX(-PI/2),meadowMat); meadow.receiveShadow=true; meadow.position.y=-.03; scene.add(meadow);
  let plot=null;
  const wipe=(g,keep)=>{ for(const o of [...g.children]){ g.remove(o); if(o.isInstancedMesh) o.dispose(); if(!(keep&&o.userData.shared)&&o.geometry&&!o.userData.shared) o.geometry.dispose(); } };

  let wall=null; const wallMat=mat.clone();
  function buildDecor(){
    wipe(decor); if(plot){ world.remove(plot); plot.geometry.dispose(); }
    const {w,h}=S.bed, M=.0;
    const pg=new T.PlaneGeometry(w,h).rotateX(-PI/2), uv=pg.attributes.uv; const pic=photoOn()&&lay; for(let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)*w/(pic?PH.pw:1.1),pic?1-(1-uv.getY(i))*h/PH.ph:uv.getY(i)*h/1.1); photoUI();
    plot=new T.Mesh(pg,plotMat); plot.position.set(w/2,.004,h/2); plot.receiveShadow=true; world.add(plot);
    const g=new Geo("decor"+w+h), r=g.r;
    /* 밭 테두리: 통나무 */
    for(const y of [-.05,h+.05]) g.rod("#94704A",[-.08,.03,y],[w+.08,.03,y],.05); for(const x of [-.05,w+.05]) g.rod("#A07B52",[x,.03,-.08],[x,.03,h+.08],.05);
    /* 북쪽 돌담 */
    const z=-1.5; for(let x=-2.6;x<w+2.6;x+=.27) for(let k=0;k<3;k++) g.rock(STONE[Math.floor(r()*4)],x+(k%2)*.13,.1+k*.17,z+(r()-.5)*.08,.15,.11);
    /* 풀포기와 들꽃 */
    for(let i=0;i<190;i++){ const a=r()*TAU,d=1+r()*9,x=w/2+Math.cos(a)*(w/2+d),y=h/2+Math.sin(a)*(h/2+d); if(x>-.4&&x<w+.4&&y>-.4&&y<h+.4) continue; for(let j=0;j<4;j++) g.leaf(x,0,y,r()*6,1.15,-.7,.13+r()*.16,.02,"#6E9A48","#A9C873",2,0); if(i%5===0) g.flower(x,.17,y,.035,6,["#FFFFFF","#F5D24A","#E9A7C1"][i%3],"#E7B32E",.2); }
    /* 키 재기용 아이 (약 120cm) */
    { const x=w+.75,y=-.35; g.rod("#4A6AA0",[x-.055,0,y],[x-.055,.46,y],.045); g.rod("#4A6AA0",[x+.055,0,y],[x+.055,.46,y],.045); g.ball("#E5683F",x,.62,y,.13,.2,.1,.05); g.rod("#E5683F",[x-.11,.74,y],[x-.24,.5,y+.05],.032); g.rod("#E5683F",[x+.11,.74,y],[x+.25,.92,y+.04],.032); g.ball("#F2C7A0",x+.26,.95,y+.04,.035); g.ball("#F2C7A0",x,.97,y,.115,.12,.11,.03); g.add(PRIM.disc,"#E2BE6E",x,1.06,y,.21,.018,.21); g.ball("#E2BE6E",x,1.09,y,.12,.09,.12,.05); g.ball("#3A2A20",x-.04,.97,y+.105,.013); g.ball("#3A2A20",x+.04,.97,y+.105,.013); for(const q of [-.055,.055]) g.ball("#5B3A2A",x+q,.03,y+.03,.055,.04,.08); }
    /* 해를 가리는 건물 쪽 */
    wall=null; const side=WALL[S.sun]; if(side){ const L=(side==="S"?w:h)+4, c="#E7DFCB", q=new Geo("wall"); const put=(px,pz,sx,sz)=>{ q.box(c,px,WH/2,pz,sx,WH,sz,0,0,0,.03); q.box("#6D7B80",px,WH+.06,pz,sx+.25,.14,sz+.25,0,0,0,.05); }; if(side==="W") put(-WD-.1,h/2,.2,L); if(side==="E") put(w+WD+.1,h/2,.2,L); if(side==="S") put(w/2,h+WD+.1,L,.2); wall=new T.Mesh(q.geom(),wallMat); wall.castShadow=wall.receiveShadow=true; wall.userData.side=side; decor.add(wall); }
    const m=new T.Mesh(g.geom(),mat); m.castShadow=m.receiveShadow=true; decor.add(m);
    /* 먼 산과 나무 */
    const hg=new Geo("hills"); for(let i=0;i<13;i++){ const a=i/13*TAU+.2,R=78+(i%3)*9; hg.ball(["#7FA377","#8FB08A","#6F9670"][i%3],Math.cos(a)*R,-4,Math.sin(a)*R,26+(i%4)*5,14+(i*5)%11,24,.04); } decor.add(new T.Mesh(hg.geom(),mat));
    const base=Math.max(w,h)/2+7, tg=new Geo("tree"), kg=new Geo("trunk"); for(let i=0;i<22;i++){ const a=i/22*TAU+r()*.2; if(Math.sin(a)>.35&&i%3) continue; const R=base+3+r()*15,x=w/2+Math.cos(a)*R,y=h/2+Math.sin(a)*R,H=2.6+r()*2.2; kg.rod("#6E5640",[x,0,y],[x,H*.6,y],.12); if(i%4===0){ for(let k=0;k<3;k++) kg.add(PRIM.cone,"#3F6B48",x,H*(.55+.32*k),y,1.25-.3*k,1.9,1.25-.3*k); } else for(let k=0;k<5;k++) tg.ball([1,1,1],x+Math.cos(k*GA)*.75,H*.8+(k%2)*.7,y+Math.sin(k*GA)*.75,1.15,1.0,1.15,.18); }
    treeMat.vertexColors=true; decor.add(new T.Mesh(tg.geom(),treeMat),new T.Mesh(kg.geom(),mat));
    world.position.set(-w/2,0,-h/2);
    const R=Math.hypot(w,h)/2+1.6, sc=sun.shadow.camera; sc.left=sc.bottom=-R; sc.right=sc.top=R; sc.near=1; sc.far=50; sc.updateProjectionMatrix(); shadowDirty=true;
  }
  const partCache=new Map();
  function buildParts(){
    for(const o of [...partsG.children]) partsG.remove(o); const seen=new Set();
    S.parts.forEach((p,i)=>{ const key=[p.t,p.r,p.w,p.h].join(); seen.add(key); let G=partCache.get(key); if(!G){ G=partGeo(p); partCache.set(key,G); }
      const m=new T.Mesh(G.g,mat); m.castShadow=m.receiveShadow=true; m.position.set(p.x,p.t==="stone"?hostOf(p.x,p.y).y:0,p.y); m.userData={k:"part",i,shared:1}; partsG.add(m);
      if(G.w){ const q=new T.Mesh(G.w,waterMat); q.position.copy(m.position); q.receiveShadow=true; q.userData={k:"part",i,shared:1}; partsG.add(q); } });
    for(const [k,G] of partCache) if(!seen.has(k)&&partCache.size>40){ G.g.dispose(); G.w&&G.w.dispose(); partCache.delete(k); }
  }
  function smooth(pts){ if(pts.length<3) return pts; const c=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(p[0],0,p[1])),false,"centripetal"); return c.getPoints(pts.length*8).map(v=>[v.x,v.z]); }
  const pathMats={};
  function ribbon(p,i){
    const q=smooth(p.pts), pos=[],uv=[], y=.012+i*.004, r=p.w/2; const V=(x,z)=>{ pos.push(x,y,z); uv.push(x/.8,z/.8); };
    for(let k=0;k<q.length-1;k++){ const [ax,az]=q[k],[bx,bz]=q[k+1],L=Math.hypot(bx-ax,bz-az)||1,nx=-(bz-az)/L*r,nz=(bx-ax)/L*r; V(ax+nx,az+nz);V(bx+nx,bz+nz);V(ax-nx,az-nz); V(ax-nx,az-nz);V(bx+nx,bz+nz);V(bx-nx,bz-nz); }
    for(let k=0;k<q.length;k+=2) for(let j=0;j<14;j++){ const a=j/14*TAU,b=(j+1)/14*TAU; V(q[k][0],q[k][1]);V(q[k][0]+Math.cos(b)*r,q[k][1]+Math.sin(b)*r);V(q[k][0]+Math.cos(a)*r,q[k][1]+Math.sin(a)*r); }
    const g=new T.BufferGeometry(); g.setAttribute("position",new T.Float32BufferAttribute(pos,3)); g.setAttribute("uv",new T.Float32BufferAttribute(uv,2)); g.setAttribute("normal",new T.Float32BufferAttribute(pos.map((_,k)=>k%3===1?1:0),3));
    const mk=PATHTEX[p.mat]?p.mat:"chip", M=pathMats[mk]||(pathMats[mk]=soak(new T.MeshLambertMaterial({map:PATHTEX[mk](),side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1})));
    const m=new T.Mesh(g,M); m.receiveShadow=true; m.userData={k:"path",i}; return m;
  }
  function buildPaths(){ wipe(pathsG); S.paths.forEach((p,i)=>{ if(p.pts.length>1) pathsG.add(ribbon(p,i)); }); }

  function hostOf(x,y){ let b=-1,bh=-1; S.parts.forEach((p,i)=>{ if(!GROW[p.t]) return; const t=top(p,x,y); if(t>bh){ bh=t; b=i; } }); return { i:b, y:Math.max(0,bh) }; }
  const growth=id=>mode==="year" ? stage(id,month) : {g:1,ripe:true};
  const discG=new T.CylinderGeometry(1,1.12,.035,14).translate(0,.017,0), discM=soak(new T.MeshLambertMaterial({color:"#6A4930"}));
  function buildCrops(){
    wipe(cropsG); const by={}; S.crops.forEach((c,i)=>(by[c.t]=by[c.t]||[]).push(i));
    const M=new T.Matrix4(),q=new T.Quaternion(),U=new T.Vector3(0,1,0),P=new T.Vector3(),Z=new T.Vector3(), free=[];
    for(const id in by){ const G=cropGeo(id,INFO[id]), L=by[id], st=growth(id); if(st.g<=0) continue;
      const body=new T.InstancedMesh(G.body,cropMat,L.length), fr=G.fruit&&st.ripe ? new T.InstancedMesh(G.fruit,cropMat,L.length) : null;
      L.forEach((ci,k)=>{ const c=S.crops[ci],hst=hostOf(c.x,c.y),rr=seeded(id+k); rr(); q.setFromAxisAngle(U,id==="sunflower"?(rr()-.5)*.7:rr()*TAU); const v=.92+rr()*.16; P.set(c.x,hst.y,c.y); Z.set(lerp(.35,1,st.g)*v,st.g*v,lerp(.35,1,st.g)*v); M.compose(P,q,Z); body.setMatrixAt(k,M); fr&&fr.setMatrixAt(k,M); if(hst.i<0) free.push([c,G.W]); });
      for(const m of [body,fr]) if(m){ m.castShadow=m.receiveShadow=true; m.userData={k:"crop",list:L,shared:1}; m.frustumCulled=false; cropsG.add(m); } }
    if(free.length){ const d=new T.InstancedMesh(discG,discM,free.length); q.identity(); free.forEach(([c,W],k)=>{ const s=clamp(W*.42,.07,.3); M.compose(P.set(c.x,.002,c.y),q,Z.set(s,1,s)); d.setMatrixAt(k,M); }); d.receiveShadow=true; d.userData={shared:1}; d.frustumCulled=false; cropsG.add(d); }
    shadowDirty=true; dirty=true;
  }

  /* ── 고른 것 표시 ── */
  const ringG=new T.RingGeometry(.92,1,48).rotateX(-PI/2), ring=new T.Mesh(ringG,new T.MeshBasicMaterial({color:"#FFD54A",side:T.DoubleSide,depthTest:false,transparent:true})); ring.renderOrder=9; ring.visible=false; world.add(ring);
  function showSel(){ ring.visible=!!sel&&!walk; if(sel){ if(sel.k==="crop"){ const c=S.crops[sel.i],r=Math.max(.1,(SIZE[c.t]||.3)*.6); ring.scale.set(r,1,r); ring.position.set(c.x,hostOf(c.x,c.y).y+.03,c.y); } else if(sel.k==="part"){ const p=S.parts[sel.i],[a,b]=half(p); ring.scale.set(a+.12,1,b+.12); ring.position.set(p.x,.05,p.y); } else ring.visible=false; } dirty=true; }

  /* ── 하늘빛·계절 ── */
  const C=h=>new T.Color(h);
  function light(){
    const s=sunAt(Math.floor(month),hour), day=clamp((s.alt+2)/22,0,1), low=1-clamp(s.alt/28,0,1);
    sun.position.set(s.x,Math.max(.06,s.y),s.z).multiplyScalar(22); sun.intensity=3.1*clamp(s.alt/9,0,1); sun.color.copy(C("#FFF3DC")).lerp(C("#FFB46B"),low*.8); hemi.intensity=lerp(.75,1.75,day); hemi.color.copy(C("#E6F1FF")).lerp(C("#F0C6B0"),low*.4);
    const hi=C("#9DB5D6").lerp(C("#5CA9DC"),day), lo=C("#F3B98C").lerp(C("#E3EFE6"),clamp(day*1.25-low*.3,0,1)); if(s.alt<0){ hi.lerp(C("#3F527E"),.6); lo.lerp(C("#B77F86"),.5); }
    const p=skyG.attributes.position,c=skyG.attributes.color,q=new T.Color(); for(let i=0;i<p.count;i++){ q.copy(lo).lerp(hi,Math.pow(clamp(p.getY(i)/95,0,1),.6)); c.setXYZ(i,q.r,q.g,q.b); } c.needsUpdate=true; scene.fog.color.copy(lo);
    sunBall.position.set(s.x,s.y,s.z).multiplyScalar(105); sunBall.visible=s.alt>-2;
    const a=Math.floor(month)-1,f=month-1-a, sea=A=>C(A[a%12]).lerp(C(A[(a+1)%12]),f); meadowMat.color.copy(sea(GROUND)); plotMat.color.copy(sea(GROUND)).lerp(C("#FFFFFF"),.45); if(photoOn()&&lay) plotMat.color.set("#FFFFFF"); treeMat.color.copy(sea(LEAFS));
    if(playing==="rain"&&rainT>=0&&rainT<1){ sun.intensity*=.18; hemi.intensity*=.8; const G=C("#8E9DA6"); for(let i=0;i<p.count;i++) c.setXYZ(i,lerp(c.getX(i),G.r,.8),lerp(c.getY(i),G.g,.8),lerp(c.getZ(i),G.b,.8)); scene.fog.color.lerp(G,.8); sunBall.visible=false; }
    shadowDirty=true; dirty=true;
  }

  /* ══ 볕 계산 — 맑은 날 하루 몇 시간 직사광이 닿나 ══ */
  function blockers(m){ const a=[]; S.crops.forEach((c,i)=>{ const G=cropGeo(c.t,INFO[c.t]), g=m==null?1:stage(c.t,m+.5).g; if(g*G.H<.12) return; const y=hostOf(c.x,c.y).y; a.push({x:c.x,z:c.y,r:Math.max(.05,G.W*.4*lerp(.35,1,g)),y0:y,y1:y+G.H*g,i}); }); S.parts.forEach(p=>{ if(p.t==="shrub") a.push({x:p.x,z:p.y,r:p.r*.8,y0:0,y1:p.r*1.4,i:-1}); if(p.t==="compost") a.push({x:p.x,z:p.y,r:p.r,y0:0,y1:.55,i:-1}); if(p.t==="keyhole") a.push({x:p.x,z:p.y,r:p.r*.24,y0:0,y1:.68,i:-1}); }); return a; }
  function hours(x,z,y,m,B,skip){
    const side=WALL[S.sun],{w,h}=S.bed; let sum=0;
    for(const s of sunTimes(m)){ let v=1;
      if(side){ let d=-1; if(side==="W"&&s.x<0) d=(x+WD)/-s.x; if(side==="E"&&s.x>0) d=(w+WD-x)/s.x; if(side==="S"&&s.z>0) d=(h+WD-z)/s.z;
        if(d>0&&y+d*s.t<WH){ const o=side==="S"?x+d*s.x:z+d*s.z, L=side==="S"?w:h; if(o>-2&&o<L+2) v=0; } }
      if(v) for(const b of B){ if(b.i===skip&&skip!=null) continue; if(b.y1<=y) continue; const dx=b.x-x,dz=b.z-z,al=dx*s.x+dz*s.z; if(al<=0) continue; const pr=Math.abs(dx*s.z-dz*s.x); if(pr>b.r) continue; const near=Math.max(0,al-Math.sqrt(b.r*b.r-pr*pr)), H=y+near*s.t; if(H<b.y1&&y+(al+b.r)*s.t>b.y0){ v*=.25; if(v<.1) break; } }
      sum+=v*.5; }
    return sum;
  }
  let heatAvg=0; const RAMP=["#3B3F7A","#7D5A92","#D9735B","#F2B544","#FFF0A0"].map(rgb);
  const ghost=v=>{ cropMat.transparent=v<1; cropMat.opacity=v; cropMat.depthWrite=v===1; cropMat.needsUpdate=true; dirty=true; };
  function buildHeat(){ GM.on.value=heat?1:0; ghost(heat?.4:1); if(!heat) return; const m=Math.floor(month),B=blockers(m),v=gridMap(1500).map(([x,y])=>hours(x,y,hostOf(x,y).y+.03,m,B)); heatAvg=v.reduce((a,b)=>a+b,0)/v.length; paintMap(v.map(q=>q/10),RAMP); }


  /* ══ 비와 물 ══
     흙이 머금은 물을 0~1 로 보는 간단한 비교 모형입니다(실측값 아님).
     a = 비가 갠 직후 젖은 정도, k = 하루에 마르는 빠르기.
     k 는 땅 모양 × 그 달의 볕 × 덮은 잎으로 정해집니다.            */
  const EVAP=[.4,.45,.6,.8,.95,1,1.05,1.1,.85,.65,.5,.4];
  let rainMm=20, wetDay=0, rainT=-1, wet=null; const WET=["#EFD9A8","#CBA46F","#94806A","#4A6F88","#1F4A78"].map(rgb);
  function soilAt(x,y){ const h=hostOf(x,y); if(h.i>=0){ const p=S.parts[h.i],d=Math.hypot(x-p.x,y-p.y)/(p.r||1); switch(p.t){ case "spiral": return [lerp(.62,.98,d),lerp(.32,.11,d)]; case "hugel": { const q=clamp((h.y-.05)/Math.max(.1,Math.min(.7,Math.min(p.w,p.h)/2*1.35)),0,1); return [lerp(1,.8,q),lerp(.07,.11,q)]; } case "keyhole": return [lerp(1,.84,d),lerp(.1,.17,d)]; case "bedRect": return [.82,.21]; case "bedRound": return [.85,.18]; case "mandala": return [.88,.16]; default: return [.86,.16]; } }
    for(const p of S.parts) if((p.t==="water"||p.t==="mandala")&&Math.hypot(x-p.x,y-p.y)<(p.t==="water"?p.r+.22:p.r*.2)) return [1,.06];
    for(const p of S.paths) for(let i=0;i<p.pts.length-1;i++){ const [ax,ay]=p.pts[i],[bx,by]=p.pts[i+1],l=(bx-ax)**2+(by-ay)**2||1,t=clamp(((x-ax)*(bx-ax)+(y-ay)*(by-ay))/l,0,1); if(Math.hypot(x-ax-t*(bx-ax),y-ay-t*(by-ay))<p.w/2) return p.mat==="grav"?[.4,.3]:p.mat==="chip"?[.88,.11]:[.82,.17]; }
    return [.84,.15]; }
  function wetAt(x,y,m,B){ const [a,k]=soilAt(x,y), sun=hours(x,y,hostOf(x,y).y+.03,m,B), cover=S.crops.some(c=>Math.hypot(c.x-x,c.y-y)<(SIZE[c.t]||.3)*.45); return { a:a*({5:.5,20:.95,50:1}[rainMm]), k:k*EVAP[m-1]*lerp(.55,1.2,clamp(sun/11,0,1))*(cover?.78:1) }; }
  const DRY=.4, wetNow=q=>{ if(rainT>=0&&rainT<1) return lerp(.12,q.a,rainT); return q.a*Math.exp(-q.k*wetDay); }, dryDay=(q,id)=>{ const n=INFO[id]&&INFO[id].water, v=n==="dry"?.25:n==="wet"?.5:DRY; return q.a<=v?0:Math.log(q.a/v)/q.k; };
  function buildWet(){ const on=mode==="water"; if(!on){ GM.on.value=heat?1:0; wet=null; beads(false); dirty=true; return; }
    GM.on.value=1; ghost(1); const m=Math.floor(month),B=blockers(m),cell=gridMap(1500).map(([x,y])=>wetAt(x,y,m,B));
    const by={}; S.crops.forEach((c,i)=>{ const q=wetAt(c.x,c.y,m,B),o=by[c.t]=by[c.t]||{t:c.t,i,n:0,day:99,w:0}; o.n++; const dd=dryDay(q,c.t); if(dd<o.day){ o.day=dd; o.i=i; } o.w+=q.a*Math.exp(-q.k*3); }); wet={cell,list:Object.values(by).map(o=>({...o,w:o.w/o.n})).sort((a,b)=>a.day-b.day)}; paintWet(); beads(true); }
  function paintWet(){ if(wet) paintMap(wet.cell.map(wetNow),WET); }
  /* 빗줄기와, 나선·키홀·언덕을 타고 흐르는 물방울 */
  const drops=(()=>{ const n=420,a=new Float32Array(n*6),g=new T.BufferGeometry(); g.setAttribute("position",new T.BufferAttribute(a,3)); const m=new T.LineSegments(g,new T.LineBasicMaterial({color:"#D8ECFA",transparent:true,opacity:.75,fog:false})); m.visible=false; m.frustumCulled=false; m.userData.f=Array.from({length:n},()=>[Math.random()-.5,Math.random(),Math.random()-.5]); world.add(m); return m; })();
  let beadM=null, beadF=[]; function beads(on){ if(beadM){ world.remove(beadM); beadM.dispose(); beadM=null; } beadF=[]; if(!on) return;
    S.parts.forEach(p=>{ if(p.t==="spiral") for(let i=0;i<26;i++) beadF.push(t=>{ const u=1-((t*.16+i/26)%1),a=u*PI*3.1-PI/2,q=p.r*(.9-u*.74); return [p.x+Math.cos(a)*q,p.y+Math.sin(a)*q]; }); if(p.t==="keyhole") for(let i=0;i<22;i++) beadF.push(t=>{ let a=i*GA; if(notch(Math.cos(a),Math.sin(a))) a+=PI; const q=p.r*lerp(.27,.94,(t*.3+i*.31)%1); return [p.x+Math.cos(a)*q,p.y+Math.sin(a)*q]; }); if(p.t==="hugel") for(let i=0;i<20;i++) beadF.push(t=>{ const z=p.w>=p.h,l=(i%10-4.5)/10*Math.max(p.w,p.h)*.8,v=(i<10?1:-1)*((t*.3+i*.37)%1)*Math.min(p.w,p.h)*.46; return z?[p.x+l,p.y+v]:[p.x+v,p.y+l]; }); });
    if(beadF.length){ beadM=new T.InstancedMesh(beadG,beadMat,beadF.length); beadM.visible=false; beadM.frustumCulled=false; world.add(beadM); } }
  const beadG=new T.SphereGeometry(.017,7,5), beadMat=new T.MeshBasicMaterial({color:"#D5F1FF"}), _m4=new T.Matrix4();
  function stepRain(t,dt){ const on=playing==="rain"; if(on){ if(rainT<1){ rainT+=dt/4.2; wetDay=0; if(rainT>=1){ rainT=1; light(); } } else { wetDay+=dt*1.15; if(wetDay>=7){ wetDay=7; playing=""; rainT=-1; drawPane(); } } paintWet(); wetLab(); }
    const fall=on&&rainT<1; if(drops.visible!==fall){ drops.visible=fall; light(); } if(fall){ const {w,h}=S.bed,p=drops.geometry.attributes.position,H=Math.max(3,view.dist*.75); drops.userData.f.forEach((f,i)=>{ f[1]-=dt*(1.5+(i%5)*.12)*({5:.8,20:1,50:1.25}[rainMm]); if(f[1]<0) f[1]+=1; const x=w/2+f[0]*(w+3),z=h/2+f[2]*(h+3),y=f[1]*H,l=rainMm===5?.1:rainMm===20?.18:.28; p.setXYZ(i*2,x,y,z); p.setXYZ(i*2+1,x+.015,y+l,z); }); p.needsUpdate=true; dirty=true; }
    const run=on&&(rainT>.3)&&wetDay<1.6; if(beadM){ if(beadM.visible!==run){ beadM.visible=run; dirty=true; } if(run){ beadF.forEach((f,i)=>{ const [x,y]=f(t/1000); beadM.setMatrixAt(i,_m4.makeTranslation(x,hostOf(x,y).y+.075,y)); }); beadM.instanceMatrix.needsUpdate=true; dirty=true; } } }
  const dayName=d=>rainT>=0&&rainT<1?"비가 내립니다":d<.5?"비가 막 갠 뒤":`비 온 뒤 ${Math.round(d)}일째`;
  function wetLab(){ const e=pane.querySelector(".w1"); if(!e) return; e.textContent=dayName(wetDay); const q=pane.querySelector("#g3Day"); if(q&&document.activeElement!==q) q.value=wetDay; }
  function wetPane(){ const L=S.bed.w*S.bed.h*rainMm, seas=[[4,"봄"],[7,"여름"],[10,"가을"],[1,"겨울"]], W=wet?wet.list:[], bad=W.filter(o=>{ const n=INFO[o.t]&&INFO[o.t].water; return n==="dry"?o.w>.62:n==="wet"?o.w<.42:false; });
    pane.innerHTML=`<div class="g3-lab"><b class="w1"></b><button class="b ${playing==="rain"?"k":""}" data-play="rain">${ic(playing==="rain"?"stop":"play")}비 내리기</button></div><input type="range" id="g3Day" aria-label="비 온 뒤 지난 날" min="0" max="7" step=".1" value="${wetDay}"><div class="g3-heat wt">젖음<i></i>마름</div>
      <div class="g3-row wrap" style="margin-top:9px">${[[5,"가랑비 5mm"],[20,"단비 20mm"],[50,"큰비 50mm"]].map(([k,n])=>`<button class="c ${rainMm===k?"on":""}" data-mm2="${k}">${n}</button>`).join("")}</div><div class="g3-row wrap" style="margin-top:7px">${seas.map(([k,n])=>`<button class="c ${Math.floor(month)===k?"on":""}" data-se="${k}">${n}</button>`).join("")}</div>
      <p class="g3-hint" style="margin-top:9px">이 밭에 떨어지는 빗물은 약 <b>${Math.round(L).toLocaleString("ko-KR")}리터</b>입니다. (${S.bed.w} × ${S.bed.h}m에 ${rainMm}mm)</p>
      ${bad.length?`<ul class="g3-list">${bad.map(o=>{ const dry=INFO[o.t].water==="dry"; return `<li><button data-go2="${o.i}"><span class="m bad">${ic("bang")}</span><span><b>${esc(nm(o.t))}, ${dry?"자리가 축축합니다":"자리가 금세 마릅니다"}</b><small>${dry?"마른 땅을 좋아합니다. 나선 꼭대기나 높은 두둑이 어울립니다.":"물을 좋아합니다. 나선 아래쪽, 후겔, 키홀 가운데가 어울립니다."}</small></span></button></li>`; }).join("")}</ul>`:""}
      ${W.length?`<div class="g3-lab" style="margin-top:12px"><b>물 줄 차례</b><span>먼저 마르는 순서</span></div><ul class="g3-log">${W.slice(0,8).map(o=>`<li><b>${esc(nm(o.t))}</b><span>${o.day<.5?"비가 모자라 바로":o.day>14?"2주 넘게 버팀":`비 온 뒤 ${Math.round(o.day)}일쯤`}</span></li>`).join("")}</ul>`:""}<p class="g3-hint" style="margin-top:9px">두둑 모양, 볕, 덮은 잎으로 견준 어림값입니다. 실제로는 손가락 한 마디 깊이의 흙을 만져 보고 물을 주세요.</p>`; wetLab();
    pane.querySelector("#g3Day").oninput=e=>{ wetDay=+e.target.value; rainT=-1; if(playing){ playing=""; light(); drawPane(); } paintWet(); wetLab(); }; }

  /* ══ 진단 ══ */
  const needSun=id=>{ const s=INFO[id]&&INFO[id].sun; return s==="part"?3.5:s==="shade"?2:6; };
  const peakMonth=id=>{ const y=(YEAR[id]||[[4,7,9]])[0]; return mod12(y[1]-2)+1; };
  function walkable(){ const pts=S.parts.filter(p=>p.t==="stone").map(p=>[p.x,p.y]),{w,h}=S.bed,d=Math.max(.12,Math.sqrt(w*h)/45); for(let x=-.25;x<=w+.25;x+=d) for(let y=-.25;y<=h+.25;y+=d){ const out=x<-.05||y<-.05||x>w+.05||y>h+.05; if(!out){ if(hostOf(x,y).i>=0) continue; if(S.parts.some(p=>!GROW[p.t]&&p.t!=="stone"&&Math.abs(x-p.x)<half(p)[0]&&Math.abs(y-p.y)<half(p)[1])) continue; if(S.crops.some(c=>Math.hypot(c.x-x,c.y-y)<.18)) continue; } pts.push([x,y]); } return pts; }
  function pairs(maxd){ const o={}; const C=S.crops; for(let i=0;i<C.length;i++) for(let j=i+1;j<C.length;j++){ const a=C[i],b=C[j]; if(a.t===b.t) continue; const r=COMP[a.t]&&COMP[a.t][b.t]; if(!r) continue; const d=Math.hypot(a.x-b.x,a.y-b.y); if(d>maxd) continue; const k=a.t<b.t?a.t+"|"+b.t:b.t+"|"+a.t; if(!o[k]||d<o[k].d) o[k]={d,i,j,r}; } return Object.values(o).sort((a,b)=>a.d-b.d); }
  function check(){
    const C=S.crops,N=C.length,iss=[],good=[]; const P=pairs(1), bad=P.filter(p=>p.r.type==="bad"), ok=P.filter(p=>p.r.type==="good");
    const cache={}; const dark={}; let sunny=0; C.forEach((c,i)=>{ const m=peakMonth(c.t); const B=cache[m]||(cache[m]=blockers(m)), G=cropGeo(c.t,INFO[c.t]), v=hours(c.x,c.y,hostOf(c.x,c.y).y+G.H*.65,m,B,i); if(v>=needSun(c.t)) sunny++; else{ const q=dark[c.t]=dark[c.t]||{n:0,s:0,i,m}; q.n++; q.s+=v; } });
    for(const t in dark){ const q=dark[t]; iss.push({i:q.i,h:`${nm(t)} ${q.n}포기, 볕이 모자랍니다`,s:`${q.m}월 맑은 날 약 ${(q.s/q.n).toFixed(1)}시간. ${needSun(t)}시간은 필요합니다. 키 큰 작물의 남쪽으로 옮겨 보세요.`}); }
    bad.forEach(p=>iss.push({i:p.i,j:p.j,h:`${josa(nm(C[p.i].t),"과","와")} ${nm(C[p.j].t)}, 떨어뜨려 주세요`,s:`${p.r.why}. 지금 ${Math.round(p.d*100)}cm 거리입니다.`}));
    let tight=0; const tt={}; C.forEach((c,i)=>{ for(let j=0;j<N;j++){ if(i===j) continue; const e=C[j],lim=(spacing(INFO,c.t)+spacing(INFO,e.t))*.3; if(Math.abs(e.x-c.x)<lim&&Math.hypot(e.x-c.x,e.y-c.y)<lim){ tight++; (tt[c.t]=tt[c.t]||{n:0,i}).n++; break; } } });
    for(const t in tt) iss.push({i:tt[t].i,h:`${nm(t)} ${tt[t].n}포기, 너무 붙어 있습니다`,s:`포기 사이 ${Math.round(spacing(INFO,t)*100)}cm가 알맞습니다.`});
    const W=walkable(), far=[]; C.forEach((c,i)=>{ let m=9; for(const q of W){ const d=Math.hypot(q[0]-c.x,q[1]-c.y); if(d<m) m=d; } if(m>.65) far.push(i); }); if(far.length) iss.push({i:far[0],h:`${far.length}포기는 손이 닿지 않습니다`,s:"서 있는 자리에서 60cm 안이라야 편합니다. 통로를 하나 더 내 보세요."});
    const kinds=new Set(C.map(c=>c.t)), has=t=>S.parts.some(p=>p.t===t), fl=[...kinds].filter(k=>FLOWERS.includes(k)), lg=[...kinds].filter(k=>LEGUME.includes(k)); let dv=0;
    const D=[[kinds.size>=5,5,`작물 ${kinds.size}종`,"작물이 5종보다 적습니다","섞어 심을수록 병해충이 한꺼번에 번지지 않습니다."],[fl.length>0,5,`벌을 부르는 꽃 ${fl.length}종`,"벌을 부르는 꽃이 없습니다","메리골드나 보리지를 가장자리에 심어 보세요."],[lg.length>0,4,"흙을 살리는 콩과 작물","콩과 작물이 없습니다","강낭콩이나 완두 뿌리가 질소를 붙잡아 줍니다."],[has("compost")||has("keyhole"),3,"퇴비 자리","퇴비 만들 자리가 없습니다","퇴비통이나 키홀 베드를 놓아 보세요."],[has("water")||has("mandala"),3,"물 자리","물 자리가 없습니다","작은 물확 하나가 익충과 새를 부릅니다."]];
    D.forEach(([y,n,g,h,s])=>{ if(y){ dv+=n; good.push({h:g}); } else iss.push({h,s}); });
    ok.slice(0,12).forEach(p=>good.push({i:p.i,j:p.j,h:`${josa(nm(C[p.i].t),"과","와")} ${nm(C[p.j].t)}`,s:p.r.why}));
    const want=clamp(Math.round(S.bed.w*S.bed.h*2.5),6,14), fill=Math.min(1,N/want); if(N&&fill<1) iss.unshift({h:"아직 밭이 비어 있습니다",s:`이 크기의 밭이면 ${want}포기는 심어야 점수가 다 나옵니다. 지금 ${N}포기입니다.`});
    const sc=N?[["볕",Math.floor(20*fill*sunny/N)],["이웃",Math.floor(fill*clamp(12+ok.length*2-bad.length*5,0,20))],["간격",Math.floor(20*fill*(1-tight/N))],["손 닿기",Math.floor(20*fill*(1-far.length/N))],["다양성과 순환",dv]]:[["볕",0],["이웃",0],["간격",0],["손 닿기",0],["다양성과 순환",dv]];
    return { sc, total:sc.reduce((a,b)=>a+b[1],0), iss, good, bad, ok, N, allSun:sunny===N };
  }
  function drawLinks(L){
    if(links){ overlay.remove(links); links.children.forEach(m=>m.geometry.dispose()); links=null; dirty=true; } if(!L) return; links=new T.Group();
    const G=new T.MeshBasicMaterial({color:"#3FA35B",depthTest:false,transparent:true,opacity:.9}),B=new T.MeshBasicMaterial({color:"#E0432B",depthTest:false,transparent:true,opacity:.95});
    L.forEach(p=>{ const a=S.crops[p.i],b=S.crops[p.j],hh=c=>hostOf(c.x,c.y).y+cropGeo(c.t,INFO[c.t]).H*.75, A=new T.Vector3(a.x,hh(a),a.y),E=new T.Vector3(b.x,hh(b),b.y),m=A.clone().add(E).multiplyScalar(.5); m.y=Math.max(A.y,E.y)+.18+p.d*.25; const t=new T.Mesh(new T.TubeGeometry(new T.QuadraticBezierCurve3(A,m,E),14,p.r.type==="bad"?.03:.022,6),p.r.type==="bad"?B:G); t.renderOrder=8; links.add(t); }); overlay.add(links); dirty=true;
  }

  /* ══ 옮기는 동안 바로 알려주기 ══
     한 포기: 1m 안의 짝 · 간격 · 볕 / 두둑: 함께 가는 작물과 바깥 작물의 짝 */
  let live=null, tagT=0; const tag=()=>$(".g3-tag");
  function tell(it,keep){
    if(it.path||sel.k==="path") return; const C=S.crops, L=[], seen={}; let v="", t="";
    const add=(i,j)=>{ const a=C[i],b=C[j]; if(a.t===b.t) return; const q=COMP[a.t]&&COMP[a.t][b.t]; if(!q||(q.type!=="good"&&q.type!=="bad")) return; const d=Math.hypot(a.x-b.x,a.y-b.y); if(d>1) return; const k=a.t<b.t?a.t+b.t:b.t+a.t; if(!seen[k]||d<seen[k].d) seen[k]={i,j,d,r:q}; };
    if(sel.k==="crop"){ const i=sel.i,c=C[i],st=spacing(INFO,c.t); let near=null; C.forEach((e,j)=>{ if(j===i) return; add(i,j); const d=Math.hypot(e.x-c.x,e.y-c.y); if(d<(st+spacing(INFO,e.t))*.3&&(!near||d<near.d)) near={d,t:e.t}; });
      L.push(...Object.values(seen)); const bad=L.filter(q=>q.r.type==="bad").sort((a,b)=>a.d-b.d)[0], good=L.filter(q=>q.r.type==="good").sort((a,b)=>a.d-b.d);
      const m=peakMonth(c.t); if(!live||live.i!==i||live.o!==c) live={i,o:c,B:blockers(m).filter(b=>b.i!==i)}; const G=cropGeo(c.t,INFO[c.t]),h=hours(c.x,c.y,hostOf(c.x,c.y).y+G.H*.65,m,live.B),nd=needSun(c.t);
      if(near){ v="bad"; t=`${josa(nm(near.t),"과","와")} 너무 붙었어요 (${Math.round(near.d*100)}cm)`; } else if(bad){ v="bad"; t=`${nm(C[bad.j].t)}에서 떨어뜨려 주세요 (${Math.round(bad.d*100)}cm)`; } else if(h<nd){ v="bad"; t=`볕이 모자라요: ${h.toFixed(1)}시간, 필요한 볕은 ${nd}시간`; }
      else if(good.length){ v="good"; t=`${josa(good.slice(0,2).map(q=>nm(C[q.j].t)).join(", "),"과","와")} 좋은 짝`; } else { v="ok"; t=`볕 ${h.toFixed(1)}시간, 괜찮은 자리`; }
    } else { const on=new Set(it.on), I=[],O=[]; C.forEach((c,i)=>(on.has(c)?I:O).push(i)); if(!I.length) return; I.forEach(i=>O.forEach(j=>add(i,j))); L.push(...Object.values(seen)); const bad=L.filter(q=>q.r.type==="bad"),good=L.filter(q=>q.r.type==="good"); v=bad.length?"bad":good.length?"good":"ok"; const q=bad[0]||good[0]; t=q?`${josa(nm(C[q.i].t),"과","와")} ${nm(C[q.j].t)}, ${bad.length?"떨어뜨려 주세요":"좋은 짝"}`:"둘레에 부딪히는 작물이 없어요"; }
    drawLinks(L); ring.material.color.set(v==="bad"?"#FF4B2E":v==="good"?"#36C35A":"#FFD54A"); const e=tag(); e.textContent=t; e.className="g3-tag on "+v; $(".g3-say").classList.remove("on"); clearTimeout(tagT); if(!keep) tagT=setTimeout(hush,2600); }
  function hush(){ live=null; clearTimeout(tagT); tag().className="g3-tag"; ring.material.color.set("#FFD54A"); drawLinks(mode==="check"&&last?[...last.ok,...last.bad]:null); dirty=true; }

  /* ══ 미션 ══ */
  const near=(a,b,d)=>{ const A=S.crops.filter(c=>c.t===a),B=S.crops.filter(c=>c.t===b); return A.some(x=>B.some(y=>Math.hypot(x.x-y.x,x.y-y.y)<=d)); };
  const QUEST=[
    ["pal","토마토의 단짝을 찾아라","토마토 곁 50cm 안에 바질을 심으세요. 서로 자리를 나눠 쓰는 사이입니다.",()=>near("tomato","basil",.5)],
    ["three","세 자매를 한자리에","옥수수, 강낭콩, 호박을 1m 안에 함께 심으세요. 옥수수가 기둥, 콩이 거름, 호박이 이불이 됩니다.",()=>S.crops.some(c=>c.t==="corn"&&["bean","pumpkin"].every(k=>S.crops.some(e=>e.t===k&&Math.hypot(e.x-c.x,e.y-c.y)<=1)))],
    ["bees","벌 손님 부르기","꽃 피는 작물을 세 가지 넘게 심으세요. 메리골드, 보리지, 캐모마일, 라벤더가 있습니다.",()=>new Set(S.crops.map(c=>c.t).filter(t=>FLOWERS.includes(t))).size>=3],
    ["spiral","허브 나선의 비밀","마른 꼭대기에는 로즈마리나 라벤더를, 촉촉한 아래에는 민트나 파슬리를 심으세요.",()=>S.parts.some(p=>p.t==="spiral"&&S.crops.some(c=>["rosemary","lavender"].includes(c.t)&&Math.hypot(c.x-p.x,c.y-p.y)<p.r*.5)&&S.crops.some(c=>["mint","parsley"].includes(c.t)&&Math.hypot(c.x-p.x,c.y-p.y)>p.r*.55&&Math.hypot(c.x-p.x,c.y-p.y)<=p.r))],
    ["loop","버릴 것 없는 밭","퇴비 자리와 물 자리를 모두 마련하세요. 키홀 베드의 퇴비통도 됩니다.",()=>S.parts.some(p=>p.t==="compost"||p.t==="keyhole")&&S.parts.some(p=>p.t==="water"||p.t==="mandala")],
    ["shade","그늘을 피하는 키다리","키 1.5m가 넘는 작물을 심고도 모든 작물이 필요한 볕을 받게 하세요.",()=>S.crops.some(c=>cropGeo(c.t,INFO[c.t]).H>=1.5)&&S.crops.length>=8&&last&&last.allSun],
    ["peace","사이좋은 밭","5종 넘게 심고, 좋은 짝은 세 쌍 이상, 나쁜 짝은 하나도 없게 하세요.",()=>new Set(S.crops.map(c=>c.t)).size>=5&&last&&last.ok.length>=3&&!last.bad.length],
    ["year","쉬지 않는 밭","작물을 4종 넘게 심고, 봄, 여름, 가을에 모두 거둘 것이 있게 하세요.",()=>new Set(S.crops.map(c=>c.t)).size>=4&&[[3,4,5],[6,7,8],[9,10,11]].every(ms=>S.crops.some(c=>ms.some(m=>inYear(c.t,m,"harvest"))))]
  ];
  let last=null, doneQ=new Set(SAVE.get("pcon_3d_quest",[])), touched=false, baseQ=new Set();
  function base(){ last=check(); baseQ=new Set(QUEST.filter(q=>q[3]()).map(q=>q[0])); }
  function quests(){ if(!touched) return; for(const [id,n,,f] of QUEST) if(!f()) baseQ.delete(id); else if(!Q().has(id)&&!baseQ.has(id)){ Q().add(id); if(klass){ keepKlass(); klassBar(); } else SAVE.set("pcon_3d_quest",[...doneQ]); hush(); say(`미션 완료: ${n}`,2800); } }

  /* ══ 모둠 수업 ══  이름과 기록은 이 기기에만 남습니다 */
  let klass=null, klassT=0; const Q=()=>klass?klass.done:doneQ;
  const keepKlass=()=>SAVE.set("pcon_3d_klass",klass?{...klass,done:[...klass.done]}:null);
  const mmss=s=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,"0")}`;
  function klassBar(){ const e=$(".g3-klass"); root.classList.toggle("klass",!!klass); e.hidden=!klass; if(!klass) return; const left=Math.max(0,(klass.end-Date.now())/1000); if(!e.firstChild) e.innerHTML=`<b></b><span></span><button data-kend="1">끝내기</button>`; e.children[0].textContent=klass.name; e.children[1].textContent=`${mmss(left)} · 미션 ${klass.done.size}`; e.classList.toggle("late",left<=60); if(left<=0) endKlass(); }
  function runKlass(k){ klass={...k,done:new Set(k.done)}; $(".g3-klass").innerHTML=""; keepKlass(); clearInterval(klassT); klassT=setInterval(klassBar,500); klassBar(); }
  function askKlass(){ let mins=20,from="beds"; const d=document.createElement("div"); d.className="g3-ask"; const chips=(k,a,v)=>a.map(([x,n])=>`<button class="c ${x===v?"on":""}" data-${k}="${x}">${n}</button>`).join("");
    d.innerHTML=`<div role="dialog" aria-label="모둠 수업"><h3>모둠 수업 시작하기</h3><p style="margin-bottom:0">정한 시간 안에 밭을 꾸미고 미션을 풉니다. 끝나면 결과 카드가 나옵니다.</p><label for="g3Kname">모둠 이름이나 별명</label><input id="g3Kname" maxlength="14" autocomplete="off" placeholder="해바라기 모둠"><label>시간</label><div class="g3-row a">${chips("mn",[[10,"10분"],[20,"20분"],[30,"30분"],[40,"40분"]],20)}</div><label>시작하는 밭</label><div class="g3-row z">${chips("fr",[["beds","두둑만 있는 밭"],["blank","빈 밭"],["now","지금 밭"]],"beds")}</div><div class="g3-acts" style="margin-top:18px!important"><button class="b k" data-go="1">시작</button><button class="b" data-no="1">그만두기</button></div></div>`;
    d.onclick=e=>{ const b=e.target.closest("button"); if(!b) return; const q=b.dataset; if(q.no) d.remove(); else if(q.mn){ mins=+q.mn; b.parentNode.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b)); } else if(q.fr){ from=q.fr; b.parentNode.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b)); }
      else if(q.go){ const name=d.querySelector("input").value.trim()||"우리 모둠"; d.remove(); const lb=$(".g3-lobby"); lb&&lb.remove(); if(walk){ setWalk(false); } snap(); if(from==="blank") S=clean(K.blankDesign(4,3)); if(from==="beds"){ S=clean(SETS.find(x=>x.id==="school").make()); S.crops=[]; S.parts=S.parts.filter(x=>x.t!=="compost"&&x.t!=="water"); } after(true); base(); tab=from==="blank"?"part":"fruit"; runKlass({name,mins,end:Date.now()+mins*60000,done:[]}); setMode("quest"); setView("iso"); say(`${name}, 시작!`,2200); } };
    root.appendChild(d); }
  async function endKlass(){ if(!klass) return; clearInterval(klassT); const k=klass; klass=null; keepKlass(); klassBar(); if(walk) setWalk(false); root.querySelectorAll(".g3-ask,.g3-lobby,.g3-photo").forEach(x=>x.remove()); down=null; ptr.clear(); setMode("build"); hush(); last=check();
    const kinds=new Set(S.crops.map(c=>c.t)).size, log=SAVE.get("pcon_3d_groups",[]); log.push({name:k.name,at:Date.now(),total:last.total,done:[...k.done],kinds,n:S.crops.length}); SAVE.set("pcon_3d_groups",log.slice(-60));
    const url=await resultCard(k,last,kinds); const A=[["next","다음 모둠","k"],["","닫기"]]; if(opts.share!==false) A.splice(1,0,["dl","카드 저장"]); const go=await ask(`${esc(k.name)}, 수고했어요`,"카드를 길게 누르면 저장할 수 있습니다.",A,url); if(go==="dl") await shareImg(url,`${k.name}_3D텃밭.jpg`); if(go==="next") askKlass(); else if(!dead) setMode("quest"); }
  async function resultCard(k,c,kinds){ const f=getComputedStyle(root), disp=(getComputedStyle(document.documentElement).getPropertyValue("--display")||"").trim()||"serif", body=f.fontFamily; try{ await Promise.all([document.fonts.load(`700 60px ${disp}`,k.name+"점"),document.fonts.load(`700 30px ${body}`,"미션")]); }catch(_){}
    setOver(false); setView("iso",true); ring.visible=false; rd.shadowMap.needsUpdate=true; draw(); const W=1000,H=1400,o=document.createElement("canvas"); o.width=W; o.height=H; const g=o.getContext("2d"); g.fillStyle="#FCFAF1"; g.fillRect(0,0,W,H);
    const ph=600,q=Math.max(W/canvas.width,ph/canvas.height),sw=W/q,sh=ph/q; g.drawImage(canvas,(canvas.width-sw)/2,(canvas.height-sh)*.62,sw,sh,0,0,W,ph); dirty=true;
    g.fillStyle="#26492F"; g.fillRect(0,ph,W,210); g.fillStyle="#fff"; g.textBaseline="alphabetic"; let z=74; do{ g.font=`700 ${z}px ${disp}`; z-=4; }while(g.measureText(k.name).width>640&&z>34); g.fillText(k.name,56,ph+104); g.font=`500 32px ${body}`; g.fillStyle="#DCE8D4"; g.fillText(`작물 ${kinds}종 ${S.crops.length}포기 · 미션 ${k.done.size}개 완료`,56,ph+162);
    g.textAlign="right"; g.fillStyle="#F2C14E"; g.font=`700 118px ${disp}`; const sx=W-108; g.fillText(c.total,sx,ph+140); g.font=`700 36px ${body}`; g.fillText("점",W-56,ph+138); g.textAlign="left";
    QUEST.forEach(([id,n],i)=>{ const y=ph+276+Math.floor(i/2)*92,x=i%2?530:56,on=k.done.has(id); g.beginPath(); g.arc(x+24,y,24,0,TAU); g.fillStyle=on?"#5B9A68":"#E2DBC2"; g.fill(); if(on){ g.strokeStyle="#fff"; g.lineWidth=6; g.lineCap=g.lineJoin="round"; g.beginPath(); g.moveTo(x+13,y+1); g.lineTo(x+21,y+10); g.lineTo(x+36,y-9); g.stroke(); } g.fillStyle=on?"#3A3327":"#7d7760"; g.font=`${on?700:500} 30px ${body}`; g.fillText(n,x+64,y+11); });
    g.fillStyle="#E4DDC5"; g.fillRect(56,ph+634,W-112,3); g.fillStyle="#66644f"; g.font=`500 29px ${body}`; const D=new Date(); g.fillText(`${D.getFullYear()}년 ${D.getMonth()+1}월 ${D.getDate()}일`,56,ph+694); g.textAlign="right"; g.font=`700 33px ${disp}`; g.fillStyle="#2F5D3F"; g.fillText("퍼머컬처ON 3D 텃밭 체험장",W-56,ph+694); g.font=`500 24px ${body}`; g.fillStyle="#7d7760"; g.fillText("점수는 앱 기준으로 셈한 참고값입니다",W-56,ph+738); showSel(); return o.toDataURL("image/jpeg",.9); }
  async function shareImg(url,name){ try{ const f=new File([await (await fetch(url)).blob()],name,{type:"image/jpeg"}); if(navigator.canShare&&navigator.canShare({files:[f]})) await navigator.share({files:[f]}); else { const a=document.createElement("a"); a.href=url; a.download=f.name; a.click(); } }catch(_){} }

  /* ══ 바꾸고 되돌리기 ══ */
  let ckT=0;
  function refresh(all){ if(all) buildDecor(); buildParts(); buildPaths(); buildCrops(); if(heat) buildHeat(); if(mode==="water") buildWet(); showSel(); light(); }
  function after(all){ touched=true; refresh(all); btns(); clearTimeout(ckT); ckT=setTimeout(()=>{ if(dead) return; last=check(); quests(); SAVE.set("pcon_3d_draft",S); if(mode==="check"||mode==="quest"||mode==="year"||mode==="water"){ const y=pane.scrollTop; drawPane(); pane.scrollTop=y; } },180); }
  const snap=()=>{ hist.push(JSON.stringify(S)); if(hist.length>60) hist.shift(); redo=[]; };
  function edit(fn,all){ snap(); fn(); after(all); }
  function jump(from,to){ if(!from.length) return; to.push(JSON.stringify(S)); S=JSON.parse(from.pop()); pickSel(null); baseQ=new Set(QUEST.filter(q=>q[3]()).map(q=>q[0])); after(true); if(tab==="field") drawPane(); }
  const btns=()=>{ $('[data-a="undo"]').disabled=!hist.length; $('[data-a="redo"]').disabled=!redo.length; };
  let sayT=0; function say(t,ms){ const e=$(".g3-say"); e.textContent=t; e.classList.add("on"); clearTimeout(sayT); sayT=setTimeout(()=>e.classList.remove("on"),ms||1900); }
  function ask(h,p,acts,img){ return new Promise(ok=>{ const d=document.createElement("div"); d.className="g3-ask"; d.innerHTML=`<div role="alertdialog"><h3>${h}</h3><p>${p}</p><div class="g3-acts">${acts.map(([k,n,c])=>`<button class="b ${c||""}" data-k="${k}">${n}</button>`).join("")}</div></div>`; if(img){ const i=new Image(); i.src=img; i.alt="내 텃밭 사진"; d.querySelector("p").after(i); i.style.marginBottom="12px"; } d.onclick=e=>{ const b=e.target.closest("[data-k]"); if(b||e.target===d){ d.remove(); ok(b?b.dataset.k:""); } }; root.appendChild(d); d.querySelector("button").focus(); }); }

  /* ══ 카메라 ══ */
  const view={az:.55,pol:.92,dist:7,tx:0,ty:.15,tz:0}; let goal=null; const W={x:0,z:0,yaw:0,pit:-.18,to:null};
  const fit=()=>{ const v=cam.fov*PI/360,a=cam.aspect,hf=Math.atan(Math.tan(v)*a),{w,h}=S.bed; return Math.max((w*.5+h*.2+.2)/Math.tan(hf),(h*.42+w*.12+.7)/Math.tan(v)); };
  function setView(k,quick){ const d=fit(); goal=k==="top"?{az:0,pol:.02,dist:Math.max((S.bed.h/2+.35)/Math.tan(cam.fov*PI/360),(S.bed.w/2+.3)/(Math.tan(cam.fov*PI/360)*cam.aspect)),tx:0,ty:0,tz:0}:{az:.42,pol:cam.aspect<1?1.0:1.08,dist:d,tx:0,ty:.2,tz:0}; if(quick||calm){ Object.assign(view,goal); goal=null; } dirty=true; }
  function focusOn(i){ const c=S.crops[i]; if(!c) return; if(!over) goal={az:view.az,pol:clamp(view.pol,.6,1.1),dist:Math.max(1.8,fit()*.45),tx:c.x-S.bed.w/2,ty:.3,tz:c.y-S.bed.h/2}; pickSel({k:"crop",i},true); }
  function wallSee(){ if(!wall) return; const d=wall.userData.side,p=cam.position,out=d==="S"?p.z>S.bed.h/2+WD:d==="E"?p.x>S.bed.w/2+WD:p.x<-S.bed.w/2-WD; if(wallMat.transparent!==out){ wallMat.transparent=out; wallMat.opacity=out?.16:1; wallMat.depthWrite=!out; wallMat.needsUpdate=true; } }
  function placeCam(){
    if(walk){ const y=1.15; cam.position.set(W.x,y,W.z); cam.lookAt(W.x+Math.sin(W.yaw)*Math.cos(W.pit),y+Math.sin(W.pit),W.z-Math.cos(W.yaw)*Math.cos(W.pit)); }
    else { const s=Math.sin(view.pol); cam.position.set(view.tx+Math.sin(view.az)*s*view.dist,Math.max(.12,view.ty+Math.cos(view.pol)*view.dist),view.tz+Math.cos(view.az)*s*view.dist); cam.up.set(0,1,0); if(view.pol<.05) cam.up.set(-Math.sin(view.az),0,-Math.cos(view.az)); cam.lookAt(view.tx,view.ty,view.tz); $(".g3-compass g").setAttribute("transform",`rotate(${view.az*180/PI})`); }
  }
  function setWalk(on){ if(on) setOver(false); walk=on; root.classList.toggle("walk",on); $(".g3-exit").hidden=!on; $(".g3-views").hidden=on; pickSel(null); brush=null; if(on){ const gate=S.paths.flatMap(p=>p.pts).sort((a,b)=>b[1]-a[1])[0]; W.x=gate&&gate[1]>S.bed.h*.8?gate[0]-S.bed.w/2:0; W.z=S.bed.h/2+(WALL[S.sun]==="S"?.6:1.2);  W.yaw=0; W.pit=-.2; W.to=null; cam.fov=62; say("바닥을 누르면 걸어가고, 끌면 둘러봅니다",3200); } else { cam.fov=40; } resize(); showSel(); }

  /* ══ 내 밭 사진 ══
     네 귀퉁이와 실제 크기로 사진의 원근을 풉니다. H: 밭 좌표(m) → 사진 좌표(가운데가 0).
     같은 H 에서 카메라까지 되짚어 3D 밭을 사진 위에 그대로 겹칩니다.
     사진은 이 기기 안에서만 다루고 어디로도 보내지 않습니다.              */
  let PH=null, over=false, split=0, lay=true; const DIRS=["N","E","S","W"];
  const photoOn=()=>!!(PH&&PH.tex&&S.photo===PH.id);
  function solve(A,b){ const n=b.length; for(let i=0;i<n;i++){ let q=i; for(let k=i+1;k<n;k++) if(Math.abs(A[k][i])>Math.abs(A[q][i])) q=k; [A[i],A[q]]=[A[q],A[i]]; [b[i],b[q]]=[b[q],b[i]]; if(Math.abs(A[i][i])<1e-12) return null; for(let k=i+1;k<n;k++){ const f=A[k][i]/A[i][i]; for(let j=i;j<n;j++) A[k][j]-=f*A[i][j]; b[k]-=f*b[i]; } } const x=Array(n); for(let i=n-1;i>=0;i--){ let v=b[i]; for(let j=i+1;j<n;j++) v-=A[i][j]*x[j]; x[i]=v/A[i][i]; } return x; }
  /* pts: 사진 속 [먼 왼쪽, 먼 오른쪽, 앞 오른쪽, 앞 왼쪽] (0~1), dir: 먼 쪽 방위 */
  function homo(P){ const W=P.w,H=P.h,c=[[0,0],[P.pw,0],[P.pw,P.ph],[0,P.ph]],k=DIRS.indexOf(P.dir),A=[],b=[]; P.pts.forEach((q,i)=>{ const [x,y]=c[(k+i)%4],u=q[0]*W-W/2,v=q[1]*H-H/2; A.push([x,y,1,0,0,0,-u*x,-u*y]); b.push(u); A.push([0,0,0,x,y,1,-v*x,-v*y]); b.push(v); }); const h=solve(A,b); return h&&[...h,1]; }
  function eye(P){ const h=P.H, L=Math.max(P.w,P.h), a1=h[0]*h[1]+h[3]*h[4],b1=h[6]*h[7],a2=h[0]*h[0]+h[3]*h[3]-h[1]*h[1]-h[4]*h[4],b2=h[6]*h[6]-h[7]*h[7], g=-(a1*b1+a2*b2)/(a1*a1+a2*a2||1); let f=g>0?1/Math.sqrt(g):0; if(!(f>L*.55&&f<L*1.8)) f=L*.78;
    const c1=[h[0]/f,h[3]/f,h[6]],c2=[h[1]/f,h[4]/f,h[7]],n=v=>Math.hypot(...v),k=2/(n(c1)+n(c2)),u=c1.map(v=>v/n(c1)),v=c2.map(q=>q/n(c2)); let up=[-(u[1]*v[2]-u[2]*v[1]),-(u[2]*v[0]-u[0]*v[2]),-(u[0]*v[1]-u[1]*v[0])]; const l=n(up); up=up.map(q=>q/l); return { k, up:[up[0]*f,up[1]*f,up[2]] }; }
  const ocam=new T.Camera(); ocam.matrixAutoUpdate=false; let ORect=[0,0,1,1]; const floor=new T.Mesh(new T.PlaneGeometry(40,40).rotateX(-PI/2),new T.ShadowMaterial({opacity:.4})); floor.receiveShadow=true; floor.position.y=.003; floor.visible=false; scene.add(floor);
  function aimEye(){ const P=PH,h=P.H,{k,up}=P.eye,ox=S.bed.w/2,oy=S.bed.h/2, row=(a,b,c,u)=>[a*k,u,b*k,(a*ox+b*oy+c)*k], U=row(h[0],h[1],h[2],up[0]),V=row(h[3],h[4],h[5],up[1]),Z=row(h[6],h[7],h[8],up[2]), n=.15,f=140,A=(f+n)/(f-n),B=-2*f*n/(f-n);
    ocam.projectionMatrix.set(...U.map(v=>v*2/P.w),...V.map(v=>-v*2/P.h),Z[0]*A,Z[1]*A,Z[2]*A,Z[3]*A+B,...Z); ocam.projectionMatrixInverse.copy(ocam.projectionMatrix).invert(); const cw=canvas.clientWidth,ch=canvas.clientHeight,q=Math.min(cw/P.w,ch/P.h),w=P.w*q,hh=P.h*q; ORect=[(cw-w)/2,(ch-hh)/2,w,hh]; }
  /* 화면 그리기: 보통은 그대로, 겹쳐 보기면 사진을 깔고 밭만 얹습니다 */
  const stageOnly=()=>[sky,sunBall,cloudM,meadow,decor];
  function draw(){ placeCam(); wallSee(); const z=rd.getSize(new T.Vector2()); rd.setViewport(0,0,z.x,z.y); rd.setScissorTest(false); if(!over||!photoOn()){ rd.render(scene,cam); return; }
    aimEye(); const [x,y,w,h]=ORect, fog=scene.fog, was=stageOnly().map(o=>o.visible); rd.setClearColor("#1D3A26",1); rd.clear(); stageOnly().forEach(o=>o.visible=false); scene.fog=null; plot.visible=GM.on.value>.5; floor.visible=true; scene.background=PH.bg; rd.setViewport(x,z.y-y-h,w,h); rd.setScissorTest(true);
    if(split>0){ rd.setScissor(x,z.y-y-h,w,h); world.visible=false; floor.visible=false; rd.render(scene,ocam); world.visible=true; floor.visible=true; } const cut=w*split; if(split<1){ rd.setScissor(x+cut,z.y-y-h,w-cut,h); rd.render(scene,ocam); }
    rd.setScissorTest(false); rd.setViewport(0,0,z.x,z.y); scene.background=null; scene.fog=fog; floor.visible=false; plot.visible=true; stageOnly().forEach((o,i)=>o.visible=was[i]); }
  /* 그린 화면을 사진으로: 겹쳐 보기면 사진 테두리만 오려 냅니다 */
  function grabShot(){ const rv=ring.visible; ring.visible=false; draw(); let u; if(over){ const pr=rd.getPixelRatio(),o=document.createElement("canvas"),[x,y,w,h]=ORect; o.width=Math.round(w*pr); o.height=Math.round(h*pr); o.getContext("2d").drawImage(canvas,x*pr,y*pr,w*pr,h*pr,0,0,o.width,o.height); u=o.toDataURL("image/jpeg",.92); } else u=canvas.toDataURL("image/jpeg",.9); ring.visible=rv; dirty=true; return u; }
  function setOver(on){ on=on&&photoOn(); if(on===over) return; if(on&&walk) setWalk(false); over=on; goal=null; root.classList.toggle("over",on); $(".g3-wipe").hidden=!on; pickSel(null); if(on){ say("3D 밭을 사진 위에 겹쳤습니다. 아래 막대를 밀면 원래 모습과 견줄 수 있습니다",3600); markView("over"); } dirty=true; }
  function photoUI(){ const on=photoOn(); $('[data-v="over"]').hidden=!on; if(!on&&over) setOver(false); plotMat.map=on&&lay?PH.tex:mulch(); }
  /* 비스듬한 사진을 위에서 본 모습으로 폅니다 */
  function flatten(P,cv){ const q=Math.min(110,900/Math.max(P.pw,P.ph)),w=Math.round(P.pw*q),h=Math.round(P.ph*q),src=cv.getContext("2d").getImageData(0,0,P.w,P.h).data,o=document.createElement("canvas"); o.width=w; o.height=h; const g=o.getContext("2d"),D=g.createImageData(w,h),d=D.data,H=P.H; for(let j=0;j<h;j++) for(let i=0;i<w;i++){ const x=(i+.5)/q,y=(j+.5)/q,z=H[6]*x+H[7]*y+1,u=(H[0]*x+H[1]*y+H[2])/z+P.w/2,v=(H[3]*x+H[4]*y+H[5])/z+P.h/2,a=clamp(Math.floor(u),0,P.w-2),b=clamp(Math.floor(v),0,P.h-2),s=clamp(u-a,0,1),t=clamp(v-b,0,1),k=(b*P.w+a)*4,n=k+P.w*4,e=(j*w+i)*4; for(let c=0;c<3;c++) d[e+c]=(src[k+c]*(1-s)+src[k+4+c]*s)*(1-t)+(src[n+c]*(1-s)+src[n+4+c]*s)*t; d[e+3]=255; } g.putImageData(D,0,0); return o; }
  function readyPhoto(P,cv){ P.w=cv.width; P.h=cv.height; P.H=homo(P); if(!P.H) return false; P.eye=eye(P); if(PH&&PH.tex){ PH.tex.dispose(); PH.bg.dispose(); } P.flat=flatten(P,cv); P.tex=new T.CanvasTexture(P.flat); P.tex.colorSpace=T.SRGBColorSpace; P.tex.anisotropy=8; P.bg=new T.CanvasTexture(cv); P.bg.colorSpace=T.SRGBColorSpace; PH=P; return true; }
  /* 펼친 사진에서 두둑 찾기: 흙빛·풀빛으로 나눠 네모난 덩어리를 고릅니다 */
  function findBeds(P){ const d=.06,nx=Math.max(8,Math.round(P.pw/d)),ny=Math.max(8,Math.round(P.ph/d)),c=document.createElement("canvas"); c.width=nx; c.height=ny; const g=c.getContext("2d"); g.imageSmoothingQuality="high"; g.drawImage(P.flat,0,0,nx,ny); const D=g.getImageData(0,0,nx,ny).data, kind=[]; for(let i=0;i<nx*ny;i++){ const R=D[i*4],G=D[i*4+1],B=D[i*4+2],l=(R+G+B)/3; kind.push(G>R*1.04&&G>B*1.12&&G-B>14?2:R>=G&&G>=B*.98&&R-B>14&&l<150?1:0); }
    const morph=(m,on)=>m.map((_,i)=>{ const x=i%nx,y=(i-x)/nx; let k=0,n=0; for(let b=-1;b<2;b++) for(let a=-1;a<2;a++){ const X=x+a,Y=y+b; if(X<0||Y<0||X>=nx||Y>=ny) continue; n++; k+=m[Y*nx+X]; } return on?(k>0?1:0):(k===n?1:0); });
    const pick=want=>{ let m=kind.map(k=>want.includes(k)?1:0); m=morph(morph(m,true),false); m=morph(morph(m,false),true); const seen=new Uint8Array(nx*ny),out=[]; let tot=0; for(let i=0;i<nx*ny;i++){ if(!m[i]||seen[i]) continue; const st=[i]; seen[i]=1; let n=0,x0=nx,x1=0,y0=ny,y1=0; while(st.length){ const q=st.pop(),x=q%nx,y=(q-x)/nx; n++; x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y); for(const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]){ const X=x+a,Y=y+b,k=Y*nx+X; if(X>=0&&Y>=0&&X<nx&&Y<ny&&m[k]&&!seen[k]){ seen[k]=1; st.push(k); } } } const w=(x1-x0+1)*P.pw/nx,h=(y1-y0+1)*P.ph/ny,fill=n/((x1-x0+1)*(y1-y0+1)); if(w<.3||h<.25||w*h<.15) continue; tot+=n; if(fill<.58||w*h>P.pw*P.ph*.8) continue; const x=(x0+x1+1)/2*P.pw/nx,y=(y0+y1+1)/2*P.ph/ny; out.push(fill<.86&&Math.abs(w/h-1)<.22?{t:"bedRound",x,y,r:(w+h)/4}:{t:"bedRect",x,y,w,h}); } return {out:out.sort((a,b)=>half(b)[0]*half(b)[1]-half(a)[0]*half(a)[1]).slice(0,10),tot:tot/(nx*ny)}; };
    const A=[[1],[1,2],[2]].map(pick).filter(q=>q.out.length&&q.tot<.75); if(!A.length) return []; const area=q=>q.out.reduce((a,p)=>a+half(p)[0]*half(p)[1]*4,0); return A.sort((a,b)=>area(b)-area(a))[0].out.map(p=>{ for(const k of ["x","y","r","w","h"]) if(k in p) p[k]=+p[k].toFixed(3); return p; }); }
  const loadImg=src=>new Promise((ok,no)=>{ const i=new Image(); i.onload=()=>ok(i); i.onerror=no; i.src=src; });
  async function toCanvas(src,max){ const i=await loadImg(src),q=Math.min(1,max/Math.max(i.naturalWidth,i.naturalHeight)),c=document.createElement("canvas"); c.width=Math.round(i.naturalWidth*q); c.height=Math.round(i.naturalHeight*q); if(c.width<40||c.height<40) throw 0; c.getContext("2d",{willReadFrequently:true}).drawImage(i,0,0,c.width,c.height); return c; }
  /* 예시 사진: 엔진으로 빈 밭을 찍어 만듭니다 */
  function samplePhoto(){ const keep=S,kw=walk; S={bed:{w:5,h:3.5},sun:"S",paths:[],crops:[],parts:[{t:"bedRect",x:1.3,y:1,w:1.8,h:.8},{t:"bedRect",x:1.3,y:2.4,w:1.8,h:.8},{t:"bedRound",x:3.7,y:1.7,r:.75}]}; const km=month,kh=hour,o=over; over=false; month=5; hour=10; refresh(true); drops.visible=false; const c=new T.PerspectiveCamera(48,4/3,.1,170); c.position.set(-1,3.1,5.3); c.lookAt(0,0,-.1); c.updateMatrixWorld(); const pr=rd.getPixelRatio(); rd.setPixelRatio(1); rd.setSize(1200,900,false); ring.visible=false; rd.shadowMap.needsUpdate=true; rd.render(scene,c); const url=canvas.toDataURL("image/jpeg",.9), pts=[[0,0],[5,0],[5,3.5],[0,3.5]].map(([x,y])=>{ const v=new T.Vector3(x-2.5,0,y-1.75).project(c); return [(v.x+1)/2,(1-v.y)/2]; }); rd.setPixelRatio(pr); S=keep; month=km; hour=kh; over=o; resize(); refresh(true); return {url,pts,pw:5,ph:3.5}; }
  function photoFlow(){ const d=document.createElement("div"); d.className="g3-photo"; d.innerHTML=`<div class="hd"><button data-x="1" aria-label="닫기">${ic("x")}</button><h2>내 밭 사진으로 만들기</h2></div><div class="bd"></div>`; root.appendChild(d); const bd=d.querySelector(".bd"); let cv=null,url="",pts=[[.28,.42],[.72,.42],[.94,.88],[.06,.88]],pw=4,ph=3,dir="N",sample=false; d.querySelector("[data-x]").onclick=()=>d.remove();
    const err=t=>{ const e=bd.querySelector(".er"); if(e) e.textContent=t; };
    const one=()=>{ bd.innerHTML=`<div class="one"><svg viewBox="0 0 320 200" aria-hidden="true"><rect width="320" height="200" rx="14" fill="#9CC5DC"/><path d="M0 84q80-34 160-12t160-8v136H0z" fill="#7BA85C"/><path d="M104 92h112l74 88H30z" fill="#8B6242"/><path d="M132 104h30l-10 26h-34zM176 104h30l22 26h-44zM106 142h38l-14 30H78zM180 142h52l34 30h-76z" fill="#6A9A48"/>${[[104,92],[216,92],[290,180],[30,180]].map(q=>`<circle cx="${q[0]}" cy="${q[1]}" r="9" fill="#F2C14E" stroke="#fff" stroke-width="3"/>`).join("")}</svg><h3>밭 네 귀퉁이가 모두 보이게 찍어 주세요</h3><p>높이 서서 비스듬히 내려다보며 찍을수록 잘 맞습니다. 낮게 찍으면 두둑끼리 겹쳐 보입니다. 네모난 자리면 빈터도, 이미 심은 밭도 됩니다.</p><label class="b k pickf">사진 고르기<input type="file" id="g3File" accept="image/*"></label><button class="b" data-s="1">예시 사진으로 해보기</button><p class="er" role="alert"></p><p class="sm">사진은 이 기기 안에서만 쓰이고 밖으로 보내지 않습니다.</p></div>`;
      bd.querySelector("input").onchange=async e=>{ const f=e.target.files[0]; if(!f) return; err("사진을 여는 중입니다…"); const o=URL.createObjectURL(f); try{ cv=await toCanvas(o,1400); url=cv.toDataURL("image/jpeg",.8); sample=false; two(); }catch(_){ err("이 사진은 열 수 없습니다. JPG나 PNG 사진으로 다시 골라 주세요."); } URL.revokeObjectURL(o); };
      bd.querySelector("[data-s]").onclick=async()=>{ const q=samplePhoto(); cv=await toCanvas(q.url,1400); url=q.url; pts=q.pts; pw=q.pw; ph=q.ph; sample=true; two(); }; };
    const two=()=>{ const N=["먼 왼쪽","먼 오른쪽","앞 오른쪽","앞 왼쪽"]; bd.innerHTML=`<div class="im"><div class="fr"><img alt="고른 밭 사진" src="${url}"><svg><polygon fill="#F2C14E40" stroke="#F2C14E" stroke-width="3"/></svg>${N.map((n,i)=>`<button class="h" data-i="${i}" aria-label="${n} 귀퉁이"></button>`).join("")}<canvas class="lp" width="120" height="120" hidden></canvas></div></div><div class="ct"><p><b>노란 점 네 개를 밭 귀퉁이에 맞춰 주세요.</b>${sample?" 예시 사진은 미리 맞춰 두었습니다.":" 끄는 동안 확대경이 나옵니다."}</p><div class="fs"><label>앞쪽 가로 <span><input id="g3Pw" inputmode="decimal" value="${pw}"> m</span></label><label>안쪽 깊이 <span><input id="g3Ph" inputmode="decimal" value="${ph}"> m</span></label></div><div class="g3-row"><span class="g3-hint" style="flex:none">사진 속 먼 쪽은</span>${[["N","북쪽"],["E","동쪽"],["S","남쪽"],["W","서쪽"]].map(([k,n])=>`<button class="c ${dir===k?"on":""}" data-dir="${k}">${n}</button>`).join("")}</div><p class="er" role="alert"></p><div class="g3-acts"><button class="b k" data-ok="1">3D 밭으로 만들기</button><button class="b" data-re="1">다른 사진</button></div></div>`;
      const im=bd.querySelector(".im"),fr=bd.querySelector(".fr"),pg=bd.querySelector("polygon"),lp=bd.querySelector(".lp"),hs=[...bd.querySelectorAll(".h")]; const lay2=()=>{ const q=Math.min(im.clientWidth/cv.width,im.clientHeight/cv.height); fr.style.width=cv.width*q+"px"; fr.style.height=cv.height*q+"px"; put(); }; const put=()=>{ const w=fr.clientWidth,h=fr.clientHeight; pg.setAttribute("points",pts.map(p=>p[0]*w+","+p[1]*h).join(" ")); hs.forEach((b,i)=>{ b.style.left=pts[i][0]*100+"%"; b.style.top=pts[i][1]*100+"%"; }); };
      const ro2=new ResizeObserver(()=>{ if(!d.isConnected||!im.isConnected){ ro2.disconnect(); return; } lay2(); }); ro2.observe(im); lay2();
      hs.forEach((b,i)=>{ const mv=e=>{ const q=fr.getBoundingClientRect(); pts[i]=[clamp((e.clientX-q.left-off[0])/q.width,0,1),clamp((e.clientY-q.top-off[1])/q.height,0,1)]; put(); const g=lp.getContext("2d"),R=cv.width/fr.clientWidth*24; g.fillStyle="#1D3A26"; g.fillRect(0,0,120,120); g.drawImage(cv,pts[i][0]*cv.width-R,pts[i][1]*cv.height-R,R*2,R*2,0,0,120,120); g.strokeStyle="#F2C14E"; g.lineWidth=2; g.beginPath(); g.moveTo(60,38); g.lineTo(60,82); g.moveTo(38,60); g.lineTo(82,60); g.stroke(); lp.hidden=false; lp.style.left=pts[i][0]<.5?"auto":"8px"; lp.style.right=pts[i][0]<.5?"8px":"auto"; }; let off=[0,0]; b.onpointerdown=e=>{ e.preventDefault(); b.setPointerCapture(e.pointerId); const q=fr.getBoundingClientRect(); off=[e.clientX-q.left-pts[i][0]*q.width,e.clientY-q.top-pts[i][1]*q.height]; b.onpointermove=mv; mv(e); }; b.onpointerup=b.onpointercancel=()=>{ b.onpointermove=null; lp.hidden=true; }; b.onkeydown=e=>{ const k={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]; if(k){ e.preventDefault(); e.stopPropagation(); pts[i]=[clamp(pts[i][0]+k[0]*.004,0,1),clamp(pts[i][1]+k[1]*.004,0,1)]; put(); } }; });
      bd.querySelector(".ct").onclick=e=>{ const b=e.target.closest("button"); if(!b) return; if(b.dataset.dir){ dir=b.dataset.dir; bd.querySelectorAll("[data-dir]").forEach(x=>x.classList.toggle("on",x===b)); } else if(b.dataset.re) one(); else if(b.dataset.ok) make(); }; };
    const make=async()=>{ const num=q=>parseFloat(String(bd.querySelector(q).value).replace(",",".")); pw=num("#g3Pw"); ph=num("#g3Ph"); if(!(pw>=.6&&pw<=12&&ph>=.6&&ph<=12)){ err("가로와 깊이는 0.6m에서 12m 사이로 적어 주세요."); return; }
      const cr=pts.map((p,i)=>{ const a=pts[(i+1)%4],b=pts[(i+2)%4]; return (a[0]-p[0])*(b[1]-a[1])-(a[1]-p[1])*(b[0]-a[0]); }); if(!cr.every(v=>v>.002)){ err("점의 순서가 꼬였거나 너무 붙어 있습니다. 먼 쪽 두 점은 위에, 앞쪽 두 점은 아래에 두어 주세요."); return; }
      const side=dir==="E"||dir==="W", P={id:"p"+Date.now().toString(36),pts:pts.map(q=>q.slice()),pw:side?ph:pw,ph:side?pw:ph,dir}; if(!readyPhoto(P,cv)){ err("귀퉁이 자리로는 원근을 풀 수 없습니다. 점을 조금 옮겨 주세요."); return; }
      SAVE.set("pcon_3d_photo",{id:P.id,pts:P.pts,pw:P.pw,ph:P.ph,dir,img:cv.toDataURL("image/jpeg",.72)}); d.remove(); const lb=$(".g3-lobby"); lb&&lb.remove(); if(walk) setWalk(false); snap(); S=clean({bed:{w:+P.pw.toFixed(1),h:+P.ph.toFixed(1)},sun:"S",paths:[],parts:[],crops:[],photo:P.id}); lay=true; split=0; $("#g3Wipe").value=0; after(true); base(); tab="part"; setMode("build"); setView("iso",true); photoUI(); dirty=true;
      const B=findBeds(P); if(!B.length){ await ask("사진을 밭 바닥에 깔았습니다","사진에서 뚜렷한 두둑은 찾지 못했습니다. 바닥 사진을 보면서 두둑을 직접 놓아 주세요.",[["","꾸미기 시작","k"]]); return; }
      const k=await ask(`두둑으로 보이는 자리 ${B.length}곳을 찾았습니다`,"흙과 풀 색으로 짐작한 것이라 틀릴 수 있습니다. 놓은 뒤 옮기거나 지울 수 있습니다.",[["y","두둑 놓기","k"],["","직접 놓을게요"]]); if(k==="y"){ edit(()=>S.parts.push(...B.map(p=>({...p})))); tab="leaf"; drawPane(); say("작물을 심고 겹쳐보기를 눌러 보세요",3200); } };
    one(); }
  (async()=>{ const q=SAVE.get("pcon_3d_photo",null); if(!q||!q.img) return; try{ const cv=await toCanvas(q.img,1400); if(dead||PH) return; if(readyPhoto({id:q.id,pts:q.pts,pw:q.pw,ph:q.ph,dir:q.dir},cv)&&photoOn()){ refresh(true); } }catch(_){} })();

  /* ══ 손가락·마우스 ══ */
  const ray=new T.Raycaster(), ptr=new Map(); let down=null, pinch=null;
  function aim(e){ const b=canvas.getBoundingClientRect(); if(over){ aimEye(); const [x,y,w,h]=ORect,u=(e.clientX-b.left-x)/w*2-1,v=1-(e.clientY-b.top-y)/h*2,f=z=>new T.Vector3(u,v,z).applyMatrix4(ocam.projectionMatrixInverse),A=f(-1),B=f(.99); ray.ray.origin.copy(A); ray.ray.direction.copy(B.sub(A).normalize()); ray.camera=ocam; return; } ray.setFromCamera(new T.Vector2((e.clientX-b.left)/b.width*2-1,1-(e.clientY-b.top)/b.height*2),cam); }
  function onPlane(e,y){ aim(e); const o=ray.ray.origin,d=ray.ray.direction,t=(y-o.y)/d.y; if(!(t>0)||t>60) return null; return [o.x+d.x*t+S.bed.w/2,o.z+d.z*t+S.bed.h/2]; }
  /* 흙 표면과 만나는 자리: 두둑 높이를 따라 두 번 다듬습니다 */
  function onSoil(e){ let q=onPlane(e,0); if(!q) return null; for(const y of [.7,.5,.35,.2,.1]){ const r=onPlane(e,y); if(r&&hostOf(r[0],r[1]).y>=y) return r; } return q; }
  function hit(e){ aim(e); const L=ray.intersectObjects([...cropsG.children.filter(m=>m.userData.list),...partsG.children,...pathsG.children],false)[0]; if(L){ const u=L.object.userData; if(u.k==="crop") return {k:"crop",i:u.list[L.instanceId]}; if(u.k==="part"){ const q=onSoil(e); let b=-1,bd=.09; q&&S.crops.forEach((c,i)=>{ const d=Math.hypot(c.x-q[0],c.y-q[1]); if(d<bd){ bd=d; b=i; } }); return b>=0?{k:"crop",i:b}:{k:"part",i:u.i}; } return {k:"path",i:u.i}; } return null; }
  const inBed=q=>q&&q[0]>-.15&&q[1]>-.15&&q[0]<S.bed.w+.15&&q[1]<S.bed.h+.15;
  const clampIn=(x,y,a,b)=>[clamp(x,Math.min(a,S.bed.w/2),Math.max(S.bed.w-a,S.bed.w/2)),clamp(y,Math.min(b,S.bed.h/2),Math.max(S.bed.h-b,S.bed.h/2))];
  canvas.addEventListener("pointerdown",e=>{ try{ canvas.setPointerCapture(e.pointerId); }catch(_){} ptr.set(e.pointerId,e); goal=null;
    if(ptr.size===2){ if(down&&down.item) finishDrag(); if(down&&down.path){ overlayPath(null); } down=null; const [a,b]=[...ptr.values()]; pinch={d:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2}; return; }
    down={x:e.clientX,y:e.clientY,lx:e.clientX,ly:e.clientY,t:performance.now(),moved:false};
    if(walk) return;
    if(tool==="path"){ const q=onPlane(e,0); if(inBed(q)) down.path=[q]; return; }
    if(tool==="move"){ const h=hit(e)||nearCrop(e); if(h){ sel=h; card.hidden=true; showSel(); grab(e); } return; }
    if(sel&&sel.k!=="path"&&!tool){ const h=hit(e); if(h&&h.k===sel.k&&h.i===sel.i) grab(e); }
  });
  function nearCrop(e){ const q=onSoil(e); let b=-1,bd=.16; q&&S.crops.forEach((c,i)=>{ const d=Math.hypot(c.x-q[0],c.y-q[1]); if(d<bd){ bd=d; b=i; } }); return b<0?null:{k:"crop",i:b}; }
  function grab(e){ if(sel.k==="path"){ const q=onPlane(e,0); if(q) down.item={path:S.paths[sel.i],q,on:[]}; return; }
    const o=sel.k==="crop"?S.crops[sel.i]:S.parts[sel.i],y=sel.k==="crop"?hostOf(o.x,o.y).y:0,q=onPlane(e,y); if(q) down.item={o,y,dx:o.x-q[0],dy:o.y-q[1],on:sel.k==="part"?riders(sel.i):[]}; }
  /* 두둑을 옮길 때 함께 갈 작물. "두둑만"이면 작물은 제자리에 남습니다 */
  let carry=true; const riders=i=>carry&&GROW[S.parts[i].t]?S.crops.filter(c=>hostOf(c.x,c.y).i===i):[];
  function slide(it,x,y){ const mx=x-it.o.x,my=y-it.o.y; it.o.x=x; it.o.y=y; it.on.forEach(c=>{ c.x+=mx; c.y+=my; }); }
  let tmpPath=null; function overlayPath(p){ if(tmpPath){ overlay.remove(tmpPath); tmpPath.geometry.dispose(); tmpPath=null; } if(p&&p.length>1){ tmpPath=ribbon({pts:p,w:pw,mat:pm},9); overlay.add(tmpPath); } dirty=true; }
  canvas.addEventListener("pointermove",e=>{ if(!ptr.has(e.pointerId)) return; ptr.set(e.pointerId,e);
    if(pinch&&ptr.size===2){ const [a,b]=[...ptr.values()],d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),x=(a.clientX+b.clientX)/2,y=(a.clientY+b.clientY)/2; if(!walk&&!over){ view.dist=clamp(view.dist*pinch.d/Math.max(20,d),.8,fit()*2.2); pan(x-pinch.x,y-pinch.y); } pinch={d,x,y}; dirty=true; return; }
    if(!down) return; const dx=e.clientX-down.lx,dy=e.clientY-down.ly; if(!down.moved&&Math.hypot(e.clientX-down.x,e.clientY-down.y)<8) return; if(!down.moved&&down.item) snap(); down.moved=true; down.lx=e.clientX; down.ly=e.clientY;
    if(walk){ W.yaw-=dx*.0045; W.pit=clamp(W.pit+dy*.0035,-1.1,.6); dirty=true; return; }
    if(down.path){ const q=onPlane(e,0); if(q){ q[0]=clamp(q[0],0,S.bed.w); q[1]=clamp(q[1],0,S.bed.h); const l=down.path[down.path.length-1]; if(Math.hypot(q[0]-l[0],q[1]-l[1])>.1){ down.path.push(q); overlayPath(down.path); } } return; }
    if(down.item&&down.item.path){ const it=down.item,q=onPlane(e,0); if(q){ const P=it.path.pts,X=P.map(v=>v[0]),Y=P.map(v=>v[1]),mx=clamp(q[0]-it.q[0],-Math.min(...X),S.bed.w-Math.max(...X)),my=clamp(q[1]-it.q[1],-Math.min(...Y),S.bed.h-Math.max(...Y)); P.forEach(v=>{ v[0]+=mx; v[1]+=my; }); it.q=[it.q[0]+mx,it.q[1]+my]; buildPaths(); dirty=true; } return; }
    if(down.item){ const it=down.item,q=onPlane(e,it.y); if(q){ const a=sel.k==="part"?half(it.o):[.04,.04],[x,y]=clampIn(q[0]+it.dx,q[1]+it.dy,a[0],a[1]); slide(it,x,y); if(sel.k==="part") buildParts(); buildCrops(); showSel(); tell(it,true); } return; }
    if(over) return; if(e.buttons===2){ pan(dx,dy); return; } view.az-=dx*.0065; view.pol=clamp(view.pol-dy*.0055,.02,1.45); markView(); dirty=true; });
  function pan(dx,dy){ const k=view.dist*2*Math.tan(cam.fov*PI/360)/canvas.clientHeight,c=Math.cos(view.az),s=Math.sin(view.az),L=Math.max(S.bed.w,S.bed.h)*.7; view.tx=clamp(view.tx-(dx*c+dy*s)*k,-L,L); view.tz=clamp(view.tz+(dx*s-dy*c)*k,-L,L); dirty=true; }
  const markView=k=>root.querySelectorAll(".g3-views [data-v]").forEach(b=>b.classList.toggle("on",b.dataset.v===k));
  function finishDrag(){ const it=down.item; if(it.path) it.path.pts.forEach(v=>{ v[0]=+v[0].toFixed(2); v[1]=+v[1].toFixed(2); }); else [it.o,...it.on].forEach(o=>{ o.x=+o.x.toFixed(3); o.y=+o.y.toFixed(3); }); if(down.moved){ after(); live=null; tell(it); } }
  function up(e){ if(!ptr.has(e.pointerId)) return; ptr.delete(e.pointerId); if(pinch){ if(ptr.size<2) pinch=null; down=null; return; } if(!down) return; const d=down;
    if(d.path){ overlayPath(null); if(d.path.length>1&&e.type==="pointerup") edit(()=>S.paths.push({mat:pm,w:pw,pts:d.path.map(q=>[+q[0].toFixed(2),+q[1].toFixed(2)])})); }
    else if(d.item&&d.moved) finishDrag(); else if(!d.moved&&e.type==="pointerup") tap(e); down=null; }
  canvas.addEventListener("pointerup",up); canvas.addEventListener("pointercancel",up); canvas.addEventListener("contextmenu",e=>e.preventDefault());
  canvas.addEventListener("wheel",e=>{ e.preventDefault(); if(walk||over) return; goal=null; view.dist=clamp(view.dist*Math.exp(e.deltaY*.0011),.8,fit()*2.2); dirty=true; },{passive:false});
  function tap(e){
    const h=hit(e);
    if(walk){ if(h&&h.k==="crop"){ const c=S.crops[h.i]; if(Math.hypot(c.x-S.bed.w/2-W.x,c.y-S.bed.h/2-W.z)<2.2){ pickSel(h); return; } } pickSel(null); const q=onPlane(e,0); if(q){ const L=Math.max(S.bed.w,S.bed.h)/2+4; W.to=[clamp(q[0]-S.bed.w/2,-L,L),clamp(q[1]-S.bed.h/2,-L,L)]; } return; }
    if(tool==="erase"){ if(h) remove(h); return; } if(tool==="path") return;
    if(brush){ const q=onSoil(e); if(!inBed(q)){ say("밭 안쪽을 눌러 주세요"); return; } plantAt(q,h); return; }
    pickSel(h&&h.k!=="path"?h:null); }
  function plantAt(q,h){
    const [x,y]=clampIn(q[0],q[1],.04,.04);
    if(brush.k==="part"){ const p={t:brush.t,...PARTS[brush.t]}; delete p.name; const a=half(p); if(a[0]*2>S.bed.w+.02||a[1]*2>S.bed.h+.02){ if(p.r) p.r=Math.min(S.bed.w,S.bed.h)/2*.95; if(p.w) p.w=Math.min(p.w,S.bed.w*.95); if(p.h) p.h=Math.min(p.h,S.bed.h*.95); } const b=half(p); [p.x,p.y]=clampIn(x,y,b[0],b[1]).map(v=>+v.toFixed(3)); edit(()=>S.parts.push(p)); sel={k:"part",i:S.parts.length-1}; showSel(); hintDrag(); return; }
    if(S.crops.length>=420){ say("작물은 420포기까지 심을 수 있어요"); return; }
    let n=0; const id=brush.t, st=spacing(INFO,id), host=hostOf(x,y).i; snap();
    if(amount==="one"){ const c=S.crops.find(c=>Math.hypot(c.x-x,c.y-y)<(st+spacing(INFO,c.t))*.25); if(c){ hist.pop(); btns(); pickSel({k:"crop",i:S.crops.indexOf(c)}); return; } S.crops.push({t:id,x:+x.toFixed(3),y:+y.toFixed(3)}); n=1; }
    else if(amount==="row") n=sowInto(S,INFO,id,6,x,y,(a,b)=>Math.abs(b-y)<.01&&(host<0||top(S.parts[host],a,b)>=0),null,st*4);
    else if(amount==="group") n=sowInto(S,INFO,id,7,x,y,(a,b)=>host<0||top(S.parts[host],a,b)>=0,null,st*3);
    else { if(host<0){ hist.pop(); say("채울 두둑을 눌러 주세요"); btns(); return; } const p=S.parts[host]; n=sowInto(S,INFO,id,200,p.x,p.y,(a,b)=>top(p,p.x+(a-p.x)*1.06,p.y+(b-p.y)*1.06)>=0,null,Math.max(...half(p))+st); }
    if(!n){ hist.pop(); say("간격이 모자라 더 심을 자리가 없어요"); btns(); return; } say(`${nm(id)} ${n}포기를 심었어요`,1300); sel=n===1?{k:"crop",i:S.crops.length-1}:null; after(); if(n===1){ live=null; if(SAVE.get("pcon_3d_tip2",0)) tell({on:[]}); else hintDrag(); } }
  function hintDrag(){ if(SAVE.get("pcon_3d_tip2",0)) return; SAVE.set("pcon_3d_tip2",1); say("노란 고리가 뜬 동안 바로 끌어서 옮길 수 있습니다",3200); }
  function remove(h){ edit(()=>{ if(h.k==="crop"){ say(`${josa(nm(S.crops[h.i].t),"을","를")} 뽑았어요`); S.crops.splice(h.i,1); } else if(h.k==="path") S.paths.splice(h.i,1); else { const p=S.parts[h.i],n=S.crops.length; if(GROW[p.t]) S.crops=S.crops.filter(c=>hostOf(c.x,c.y).i!==h.i); S.parts.splice(h.i,1); say(n>S.crops.length?`${PARTS[p.t].name}과 작물 ${n-S.crops.length}포기를 치웠어요`.replace(PARTS[p.t].name+"과",josa(PARTS[p.t].name,"과","와")):`${josa(PARTS[p.t].name,"을","를")} 치웠어요`); } sel=null; }); pickSel(null); }

  /* ══ 고른 것 카드 ══ */
  function pickSel(h,quiet){ if(tag().classList.contains("on")) hush(); sel=h; showSel(); if(!h||h.k==="path"){ card.hidden=true; return; } let t="";
    const X=`<button class="x" data-c="x" aria-label="닫기">${ic("x")}</button>`;
    const NUD=`<div class="g3-acts nud"><span>5cm씩</span>${[["l","왼쪽","M19 12H5M11 6l-6 6 6 6"],["u","위쪽","M12 19V5M6 11l6-6 6 6"],["d","아래쪽","M12 5v14M6 13l6 6 6-6"],["r","오른쪽","M5 12h14M13 6l6 6-6 6"]].map(([k,n,d])=>`<button class="b" data-c="n${k}" aria-label="${n}으로 5cm"><svg class="i" viewBox="0 0 24 24"><path d="${d}"/></svg></button>`).join("")}</div>`;
    if(h.k==="crop"){ const c=S.crops[h.i],p=INFO[c.t]||{},ns=pairs(1).filter(q=>S.crops[q.i].t===c.t||S.crops[q.j].t===c.t), other=q=>nm(S.crops[q.i].t===c.t?S.crops[q.j].t:S.crops[q.i].t), g=[...new Set(ns.filter(q=>q.r.type==="good").map(other))],b=[...new Set(ns.filter(q=>q.r.type==="bad").map(other))]; const ys=(YEAR[c.t]||[]).map(y=>`${y[0]}월 심어 ${y[1]===y[2]?y[1]:y[1]+"~"+y[2]}월`).join(", ");
      t=`${X}<h3>${esc(nm(c.t))}</h3><p>${esc(p.note||"")}</p><div class="g3-facts"><span><b>키</b> ${p.height||50}cm</span><span><b>간격</b> ${Math.round(spacing(INFO,c.t)*100)}cm</span><span><b>거두기</b> ${ys}</span>${g.length?`<span><b>곁의 좋은 짝</b> ${esc(g.join(", "))}</span>`:""}${b.length?`<span><b style="color:#B4412C">떨어뜨릴 짝</b> ${esc(b.join(", "))}</span>`:""}</div>${walk?"":`${NUD}<div class="g3-acts"><button class="b" data-c="more">${ic("copy")}더 심기</button><button class="b r" data-c="del">${ic("del")}뽑기</button></div>`}`; }
    else { const p=S.parts[h.i],n=S.crops.filter(c=>hostOf(c.x,c.y).i===h.i).length,a=half(p); t=`${X}<h3>${PARTS[p.t].name}</h3><p>${PART_TIP[p.t]}</p><div class="g3-facts"><span><b>크기</b> ${p.r?`지름 ${(p.r*2).toFixed(1)}m`:p.h?`${p.w.toFixed(1)} × ${p.h.toFixed(1)}m`:`${p.w.toFixed(1)}m`}</span>${GROW[p.t]?`<span><b>심은 작물</b> ${n}포기</span>`:""}</div>${walk?"":`${NUD}${GROW[p.t]&&n?`<div class="g3-acts"><button class="c ${carry?"on":""}" data-c="with">작물과 함께 옮기기</button><button class="c ${carry?"":"on"}" data-c="only">두둑만 옮기기</button></div>`:""}<div class="g3-acts"><button class="b" data-c="sm" aria-label="작게">작게</button><button class="b" data-c="lg" aria-label="크게">크게</button><button class="b r" data-c="del">${ic("del")}치우기</button></div>`}`; }
    card.innerHTML=t; card.classList.toggle("mini",tool==="move"); card.hidden=false; clearView(); if(!quiet&&!walk&&!SAVE.get("pcon_3d_tip",0)){ SAVE.set("pcon_3d_tip",1); say("노란 고리가 뜬 것을 끌면 옮겨집니다",3000); } }
  /* 고른 것이 카드 밑에 깔리면 화면을 비켜 줍니다 */
  function clearView(){ if(walk||over||goal||!sel) return; const o=sel.k==="crop"?S.crops[sel.i]:S.parts[sel.i]; placeCam(); cam.updateMatrixWorld(); const v=new T.Vector3(o.x-S.bed.w/2,.1,o.y-S.bed.h/2).project(cam),y=(1-v.y)/2*stageEl.clientHeight; if(y<card.offsetTop-45) return;
    const k=view.dist*Math.tan(cam.fov*PI/360)*(1-Math.max(90,card.offsetTop*.62)/stageEl.clientHeight*2)/Math.max(.45,Math.cos(view.pol)); goal={...view,tx:o.x-S.bed.w/2+Math.sin(view.az)*k,tz:o.y-S.bed.h/2+Math.cos(view.az)*k}; }
  card.onclick=e=>{ const b=e.target.closest("[data-c]"); if(!b) return; const a=b.dataset.c; if(a==="x") pickSel(null); else if(a==="del") remove(sel); else if(a==="with"||a==="only"){ carry=a==="with"; pickSel(sel,true); }
    else if(a[0]==="n"){ const o=sel.k==="crop"?S.crops[sel.i]:S.parts[sel.i],t=view.az+{u:0,l:PI/2,d:PI,r:-PI/2}[a[1]],vx=-Math.sin(t),vy=-Math.cos(t),hz=Math.abs(vx)>Math.abs(vy),h=sel.k==="part"?half(o):[.04,.04],[x,y]=clampIn(o.x+(hz?Math.sign(vx)*.05:0),o.y+(hz?0:Math.sign(vy)*.05),h[0],h[1]); if(Math.hypot(x-o.x,y-o.y)<.001){ say("밭 끝입니다"); return; } edit(()=>{ const it={o,on:sel.k==="part"?riders(sel.i):[]}; slide(it,x,y); [o,...it.on].forEach(q=>{ q.x=+q.x.toFixed(3); q.y=+q.y.toFixed(3); }); }); live=null; tell({on:sel.k==="part"?riders(sel.i):[]}); } else if(a==="more"){ const t=S.crops[sel.i].t; brush={k:"crop",t}; tab=Object.keys(CAT).find(k=>CAT[k].includes(t))||tab; tool=""; pickSel(null); setMode("build"); say(`밭을 누르면 ${josa(nm(t),"을","를")} 심습니다`); }
    else if(a==="sm"||a==="lg"){ const i=sel.i,p=S.parts[i],k=a==="lg"?1.12:1/1.12; snap(); const on=GROW[p.t]?S.crops.filter(c=>hostOf(c.x,c.y).i===i):[], lim=Math.min(S.bed.w,S.bed.h); if(p.r) p.r=+clamp(p.r*k,p.t==="stone"?.08:.15,lim/2).toFixed(3); if(p.w) p.w=+clamp(p.w*k,.4,S.bed.w).toFixed(3); if(p.h) p.h=+clamp(p.h*k,.3,S.bed.h).toFixed(3); const q=half(p); [p.x,p.y]=clampIn(p.x,p.y,q[0],q[1]); if(a==="sm") on.forEach(c=>{ c.x=p.x+(c.x-p.x)/1.12; c.y=p.y+(c.y-p.y)/1.12; }); after(); pickSel({k:"part",i},true); } };

  /* ══ 아래 판 ══ */
  let pm="chip", pw=.5;
  function thumb(kind,id){ const c=document.createElement("canvas"); c.width=c.height=124; queue.push([kind,id,c]); return c; }
  let queue=[]; const tScene=new T.Scene(), tCam=new T.PerspectiveCamera(26,1,.05,60), thumbs={}; tScene.add(new T.HemisphereLight("#FFFFFF","#B9AE8A",2.2)); { const l=new T.DirectionalLight("#FFF1D2",2.6); l.position.set(2,4,3); tScene.add(l); }
  function drawThumb([kind,id,c]){ const key=kind+id; if(!thumbs[key]){ const n=124, pr=rd.getPixelRatio(), g=new T.Group(); if(kind==="crop"){ const G=cropGeo(id,INFO[id]); g.add(new T.Mesh(G.body,mat)); G.fruit&&g.add(new T.Mesh(G.fruit,mat)); } else { const G=partGeo({t:id,...PARTS[id],x:0,y:0}); g.add(new T.Mesh(G.g,mat)); G.w&&g.add(new T.Mesh(G.w,waterMat)); }
      const b=new T.Box3().setFromObject(g),s=b.getBoundingSphere(new T.Sphere()); if(kind==="crop"&&s.radius>.42){ s.center.y+=s.radius*.38; s.radius*=.58; } tCam.position.set(.55,kind==="part"?.95:.55,1).normalize().multiplyScalar(s.radius/Math.sin(13*PI/180)*.92).add(s.center); tCam.lookAt(s.center); tScene.add(g);
      rd.setViewport(0,0,n/pr,n/pr); rd.setScissor(0,0,n/pr,n/pr); rd.setScissorTest(true); rd.setClearColor("#FFFFFF",1); rd.render(tScene,tCam); const o=document.createElement("canvas"); o.width=o.height=n; o.getContext("2d").drawImage(canvas,0,canvas.height-n,n,n,0,0,n,n); thumbs[key]=o; rd.setScissorTest(false); tScene.remove(g); const z=rd.getSize(new T.Vector2()); rd.setViewport(0,0,z.x,z.y); dirty=true; }
    c.getContext("2d").drawImage(thumbs[key],0,0); }
  const mname=m=>`${Math.floor(m)}월`, clock=h=>{ const H=Math.floor(h),M=Math.round((h-H)*60); return `${H<12?"오전":"오후"} ${H%12||12}:${String(M).padStart(2,"0")}`; };
  function sunText(){ const s=sunAt(Math.floor(month),hour); return s.alt>0?`해 높이 ${Math.round(s.alt)}°`:"해가 졌습니다"; }
  function drawPane(){
    queue=[]; root.querySelectorAll("[data-m]").forEach(b=>{ b.classList.toggle("on",b.dataset.m===mode); b.setAttribute("aria-selected",b.dataset.m===mode); });
    if(mode==="build"){
      const cats=[["field","밭"],["part","두둑·구조"],...Object.keys(CAT).map(k=>[k,CATNAME[k]])];
      pane.innerHTML=`<div class="g3-row wrap"><button class="c mv ${tool==="move"?"on":""}" data-t="move">${ic("move")}옮기기</button>${cats.map(([k,n])=>`<button class="c ${k===tab&&!tool?"on":""}" data-t="${k}">${n}</button>`).join("")}<button class="c ${tool==="path"?"on":""}" data-t="path">통로 긋기</button><button class="c ${tool==="erase"?"on":""}" data-t="erase">지우개</button></div><div class="in"></div>`; const box=pane.querySelector(".in");
      if(tool==="path") box.innerHTML=`<p class="g3-hint" style="margin:10px 0 8px">밭 위를 손가락으로 그으면 길이 납니다.</p><div class="g3-row wrap">${Object.keys(PATHMAT).map(k=>`<button class="c ${pm===k?"on":""}" data-pm="${k}">${PATHMAT[k].name}</button>`).join("")}</div><div class="g3-row wrap" style="margin-top:7px">${[.35,.5,.7].map(v=>`<button class="c ${pw===v?"on":""}" data-pw="${v}">폭 ${v*100}cm</button>`).join("")}</div>`;
      else if(tool==="move") box.innerHTML=`<p class="g3-hint" style="margin-top:10px">작물 한 포기, 두둑, 길을 바로 끌어 옮기세요. 빈 땅을 끌면 화면이 돌아갑니다. 짧게 누르면 5cm씩 옮기는 단추가 나옵니다.</p>`;
      else if(tool==="erase") box.innerHTML=`<p class="g3-hint" style="margin-top:10px">지울 작물, 두둑, 길을 누르세요. 두둑을 지우면 그 위의 작물도 함께 치워집니다. 잘못 지웠다면 위쪽 화살표로 되돌립니다.</p>`;
      else if(tab==="field") box.innerHTML=`<div class="g3-size">${[["w","가로"],["h","세로"]].map(([k,n])=>`<div>${n}<button class="b" data-sz="${k}-" aria-label="${n} 줄이기">−</button><b>${S.bed[k].toFixed(1)}m</b><button class="b" data-sz="${k}+" aria-label="${n} 늘리기">+</button></div>`).join("")}</div><div class="g3-row wrap"><span class="g3-hint" style="flex:none">트인 쪽</span>${[["S","남쪽"],["E","동쪽"],["W","서쪽"],["N","북쪽"]].map(([k,n])=>`<button class="c ${S.sun===k?"on":""}" data-sun="${k}">${n}</button>`).join("")}</div><p class="g3-hint" style="margin-top:6px">남쪽이 아니면 반대편에 높이 2.6m 벽이 서고, 볕 계산에 들어갑니다.</p><div class="g3-row wrap" style="margin-top:9px"><button class="b" data-lobby="1">예시 텃밭 고르기</button><button class="b" data-ph="1">내 밭 사진으로 만들기</button>${photoOn()?`<button class="c ${lay?"on":""}" data-ly="1">바닥 사진 ${lay?"끄기":"켜기"}</button>`:""}<button class="b r" data-clear="1">모두 치우기</button></div>`;
      else { const ids=tab==="part"?Object.keys(PARTS):CAT[tab]; box.innerHTML=`<div class="g3-shelf">${ids.map(id=>`<button data-b="${id}" class="${brush&&brush.t===id?"on":""}"><span></span>${tab==="part"?PARTS[id].name:nm(id)}</button>`).join("")}</div>${tab==="part"?`<p class="g3-hint">${brush&&brush.k==="part"?PART_TIP[brush.t]:"고른 뒤 밭을 누르면 놓입니다."}</p>`:`<div class="g3-row wrap">${[["one","한 포기"],["row","한 줄"],["group","한 무리"],["bed","두둑 채우기"]].map(([k,n])=>`<button class="c ${amount===k?"on":""}" data-am="${k}">${n}</button>`).join("")}</div>`}`;
        box.querySelectorAll("[data-b] span").forEach((s,i)=>s.replaceWith(thumb(tab==="part"?"part":"crop",ids[i]))); }
    } else if(mode==="sun"){
      pane.innerHTML=`<div class="g3-lab"><b class="m1"></b><span class="m2"></span></div><input type="range" id="g3Hour" aria-label="시각" min="5" max="20" step=".25" value="${hour}" style="--tr:linear-gradient(90deg,#8A7DA8,#F2C14E 30%,#FFE9A3 50%,#F2C14E 72%,#C76F5A)"><div class="g3-lab"><b class="m3"></b><span>전남 고흥 하늘 기준</span></div><input type="range" id="g3Mon" aria-label="달" min="1" max="12" step="1" value="${Math.floor(month)}"><div class="g3-row wrap"><button class="b ${playing==="day"?"k":""}" data-play="day">${ic(playing==="day"?"stop":"play")}하루 돌려보기</button><button class="b ${heat?"k":""}" data-heat="1">볕 지도 ${heat?"끄기":"보기"}</button></div>${heat?`<div class="g3-heat">0시간<i></i>10시간 이상</div><p class="g3-hint">맑은 날 직사광이 닿는 시간입니다. 밭 평균 ${heatAvg.toFixed(1)}시간. 그 달에 자라는 작물의 그늘까지 셉니다.</p>`:`<p class="g3-hint" style="margin-top:7px">열매채소는 하루 6시간 넘는 볕이 필요합니다.</p>`}`; sunLab();
      pane.querySelector("#g3Hour").oninput=e=>{ hour=+e.target.value; playing=""; light(); sunLab(); }; pane.querySelector("#g3Mon").oninput=e=>{ month=+e.target.value; light(); sunLab(); if(heat){ clearTimeout(ckT); ckT=setTimeout(()=>{ buildHeat(); drawPane(); },120); } };
    } else if(mode==="water"){ wetPane();
    } else if(mode==="year"){
      const kinds=[...new Set(S.crops.map(c=>c.t))];
      pane.innerHTML=`<div class="g3-lab"><b class="m3"></b><button class="b ${playing==="year"?"k":""}" data-play="year">${ic(playing==="year"?"stop":"play")}한 해 돌려보기</button></div><input type="range" id="g3Mon" aria-label="달" min="1" max="12.95" step=".05" value="${month}"><div class="todo"></div>${kinds.length?`<div class="g3-gantt"><span></span>${Array.from({length:12},(_,i)=>`<em data-mm="${i+1}">${i+1}</em>`).join("")}${kinds.map(k=>`<span>${esc(nm(k))}</span>${Array.from({length:12},(_,i)=>{ const m=i+1,s=stage(k,m+.01); return `<u class="${inYear(k,m,"harvest")?"h":inYear(k,m,"sow")&&!(PEREN[k])?"s":s.g>0?"g":""}"></u>`; }).join("")}`).join("")}</div><p class="g3-key" style="margin-top:9px"><span><i style="background:#C59A62"></i>심기</span><span><i style="background:#9CC285"></i>자람</span><span><i style="background:#DD9A35"></i>거두기</span></p>`:`<p class="g3-hint">작물을 심으면 열두 달 달력이 여기에 나옵니다.</p>`}`; yearLab();
      pane.querySelector("#g3Mon").oninput=e=>{ month=+e.target.value; playing=""; light(); buildCrops(); yearLab(); };
    } else if(mode==="check"){
      last=check(); const c=last; drawLinks([...c.ok,...c.bad]);
      pane.innerHTML=c.N?`<div class="g3-score"><div><strong>${c.total}</strong><span>점</span></div><div class="g3-bars">${c.sc.map(([n,v])=>`<span>${n}</span><i class="${v<12?"lo":""}" style="--v:${v*5}%"></i><span>${v}</span>`).join("")}</div></div><p class="g3-hint" style="margin-top:8px">초록 줄은 좋은 짝, 빨간 줄은 떨어뜨릴 짝입니다. 점수는 앱 기준으로 셈한 참고값입니다.</p><ul class="g3-list">${c.iss.map((q,i)=>`<li><button data-iss="${i}"><span class="m bad">${ic("bang")}</span><span><b>${esc(q.h)}</b><small>${esc(q.s)}</small></span></button></li>`).join("")}${c.good.map((q,i)=>`<li><button data-good="${i}"><span class="m ok">${ic("ok")}</span><span><b>${esc(q.h)}</b>${q.s?`<small>${esc(q.s)}</small>`:""}</span></button></li>`).join("")}</ul>`:`<p class="g3-hint">아직 심은 작물이 없습니다. 꾸미기에서 몇 포기 심고 돌아오세요.</p>`;
    } else {
      last=last||check(); const log=SAVE.get("pcon_3d_groups",[]); pane.innerHTML=`<div class="g3-lab"><b>${Q().size} / ${QUEST.length} 완료</b>${klass?"":`<button class="b k" data-kl="1">모둠 수업 시작하기</button>`}</div><ul class="g3-list">${QUEST.map(([id,n,d])=>`<li><button data-q="${id}"><span class="m ${Q().has(id)?"ok":"no"}">${ic(Q().has(id)?"ok":"dot")}</span><span><b>${n}</b><small>${d}${baseQ.has(id)&&!Q().has(id)?" 불러온 밭에 이미 들어 있습니다. 빈 밭에서 도전해 보세요.":""}</small></span></button></li>`).join("")}</ul>${klass?"":`${log.length?`<div class="g3-lab" style="margin-top:14px"><b>모둠 기록</b><button class="b r" data-kc="1">기록 지우기</button></div><ul class="g3-log">${log.slice().reverse().map(q=>{ const D=new Date(q.at); return `<li><b>${esc(q.name)}</b><span>${D.getMonth()+1}월 ${D.getDate()}일 · 미션 ${q.done.length}개 · ${q.total}점</span></li>`; }).join("")}</ul>`:""}${doneQ.size?`<button class="b" data-qr="1" style="margin-top:12px">내 미션 처음부터 다시</button>`:""}`}`;
    }
  }
  function sunLab(){ const q=k=>pane.querySelector(k); if(q(".m1")) q(".m1").textContent=clock(hour); if(q(".m2")) q(".m2").textContent=sunText(); if(q(".m3")) q(".m3").textContent=mname(month); const h=q("#g3Hour"); if(h&&document.activeElement!==h) h.value=hour; }
  function yearLab(){ const m=Math.floor(month),kinds=[...new Set(S.crops.map(c=>c.t))],a=kinds.filter(k=>inYear(k,m,"sow")).map(nm),b=kinds.filter(k=>inYear(k,m,"harvest")).map(nm),up=kinds.filter(k=>stage(k,month).g>0).length; const q=pane.querySelector(".todo"); if(!q) return; pane.querySelector(".m3").textContent=mname(month); q.innerHTML=kinds.length?`<p class="g3-todo"><b>심기</b> ${esc(a.join(", ")||"없음")}</p><p class="g3-todo"><b>거두기</b> ${esc(b.join(", ")||"없음")}</p>${up<kinds.length/3?`<p class="g3-todo">빈 땅이 많은 때입니다. 풋거름이나 볏짚으로 흙을 덮어 주세요.</p>`:""}`:""; pane.querySelectorAll("[data-mm]").forEach(e=>e.classList.toggle("now",+e.dataset.mm===m)); const s=pane.querySelector("#g3Mon"); if(s&&document.activeElement!==s) s.value=month; }
  function setMode(m){ const was=mode; mode=m; playing=""; if(m!=="build"){ brush=null; tool=""; } if(m!=="sun"&&heat){ heat=false; buildHeat(); } if(m!=="check") drawLinks(null); if(m==="sun") month=Math.floor(month); if(m==="water"){ month=7; hour=10.5; wetDay=0; rainT=-1; } if(m==="build"||m==="check"||m==="quest"){ month=6; hour=10.5; } if(m==="year") hour=11; pickSel(null); light(); if(was==="year"||m==="year") buildCrops(); if(was==="water"||m==="water") buildWet(); drops.visible=false; pane.scrollTop=0; drawPane(); }
  pane.onclick=e=>{ const b=e.target.closest("button"); if(!b) return; const d=b.dataset, keep=()=>{ const s=pane.querySelector(".g3-row"),x=s?s.scrollLeft:0,f=pane.querySelector(".g3-shelf"),y=f?f.scrollLeft:0; drawPane(); const s2=pane.querySelector(".g3-row"),f2=pane.querySelector(".g3-shelf"); if(s2) s2.scrollLeft=x; return [f2,y]; };
    if(d.t){ if(d.t==="path"||d.t==="erase"||d.t==="move"){ tool=tool===d.t?"":d.t; } else { tool=""; tab=d.t; } brush=null; pickSel(null); keep(); }
    else if(d.b){ const k=tab==="part"?"part":"crop"; brush=brush&&brush.t===d.b?null:{k,t:d.b}; pickSel(null); const [f,y]=keep(); if(f) f.scrollLeft=y; if(brush) say(`밭을 누르면 ${josa(k==="part"?PARTS[d.b].name:nm(d.b),"을","를")} ${k==="part"?"놓습니다":"심습니다"}`,1500); }
    else if(d.am){ amount=d.am; const [f,y]=keep(); if(f) f.scrollLeft=y; } else if(d.pm){ pm=d.pm; keep(); } else if(d.pw){ pw=+d.pw; keep(); }
    else if(d.sz){ edit(()=>{ const k=d.sz[0],v=S.bed[k]; S.bed[k]=+clamp(v+(d.sz[1]==="+"?1:-1)*(v<2||(v===2&&d.sz[1]==="-")?.2:.5),.6,Math.max(12,v)).toFixed(1); S.parts.forEach(p=>{ const lim=Math.min(S.bed.w,S.bed.h)/2; if(p.r>lim) p.r=lim; if(p.w>S.bed.w) p.w=S.bed.w; if(p.h>S.bed.h) p.h=S.bed.h; const a=half(p); [p.x,p.y]=clampIn(p.x,p.y,a[0],a[1]); }); S.crops=S.crops.filter(c=>c.x<=S.bed.w&&c.y<=S.bed.h); S.paths.forEach(p=>p.pts.forEach(q=>{ q[0]=clamp(q[0],0,S.bed.w); q[1]=clamp(q[1],0,S.bed.h); })); },true); setView("iso"); keep(); }
    else if(d.sun){ edit(()=>S.sun=d.sun,true); keep(); } else if(d.lobby) lobby(true); else if(d.ph) photoFlow(); else if(d.ly){ lay=!lay; refresh(true); keep(); } else if(d.clear){ edit(()=>{ S.parts=[]; S.crops=[]; S.paths=[]; },true); say("밭을 비웠어요. 위쪽 화살표로 되돌릴 수 있습니다",2600); }
    else if(d.play){ playing=playing===d.play?"":d.play; if(playing==="day"&&hour>19) hour=5.5; if(playing==="year"){ month=1; } if(d.play==="rain"){ rainT=playing?0:-1; wetDay=0; light(); paintWet(); } drawPane(); }
    else if(d.mm2||d.se){ if(d.mm2) rainMm=+d.mm2; else month=+d.se; playing=""; rainT=-1; light(); buildWet(); const y=pane.scrollTop; drawPane(); pane.scrollTop=y; } else if(d.go2) focusOn(+d.go2);
    else if(d.heat){ heat=!heat; buildHeat(); drawPane(); } else if(d.iss||d.good){ const q=d.iss?last.iss[+d.iss]:last.good[+d.good]; if(q.i!=null) focusOn(q.i); }
    else if(d.kl) askKlass(); else if(d.kc) ask("모둠 기록을 모두 지울까요?","이 기기에 남은 모둠 이름과 점수가 지워지고, 되돌릴 수 없습니다.",[["y","지우기","r"],["","그만두기"]]).then(k=>{ if(k==="y"){ SAVE.set("pcon_3d_groups",[]); drawPane(); } });
    else if(d.qr){ doneQ.clear(); SAVE.set("pcon_3d_quest",[]); drawPane(); } else if(d.q) setMode("build"); };
  root.querySelector(".g3-modes").onclick=e=>{ const b=e.target.closest("[data-m]"); if(b) setMode(b.dataset.m); };
  stageEl.addEventListener("click",e=>{ if(e.target.closest("[data-kend]")){ ask("수업을 끝낼까요?","지금까지 꾸민 밭으로 결과 카드를 만듭니다.",[["y","끝내고 카드 보기","k"],["","계속하기"]]).then(k=>{ if(k==="y") endKlass(); }); return; } const b=e.target.closest("[data-v]"); if(!b) return; const v=b.dataset.v; if(v==="walk") setWalk(true); else if(v==="over") setOver(true); else if(v==="cam") photo(); else { setOver(false); if(walk) setWalk(false); setView(v); markView(v); } });

  $("#g3Wipe").oninput=e=>{ split=+e.target.value; dirty=true; };
  async function photo(){ const url=grabShot(); const k=await ask("내 텃밭 사진","사진을 길게 누르면 저장할 수 있습니다.",opts.share===false?[["","닫기"]]:[["dl","사진 저장","k"],["","닫기"]],url);
    if(k==="dl") await shareImg(url,"퍼머컬처ON_3D텃밭.jpg"); }

  /* 저장할 모양: 2D 도면이 쓰는 묶음(groups)과 번호까지 채워 돌려줍니다 */
  function result(){ const d=JSON.parse(JSON.stringify(S)),by={}; d.crops.forEach(c=>{ const h=hostOf(c.x,c.y).i,k=c.t+"@"+h; (by[k]=by[k]||{t:c.t,part:h,n:0,x:0,y:0}); by[k].n++; by[k].x+=c.x; by[k].y+=c.y; });
    const G=Object.values(by).map(g=>({t:g.t,name:nm(g.t),emoji:(INFO[g.t]&&INFO[g.t].emoji)||"",count:g.n,shown:g.n,part:g.part,x:+(g.x/g.n).toFixed(3),y:+(g.y/g.n).toFixed(3)})).sort((a,b)=>a.y-b.y||a.x-b.x),no={}; let n=0; G.forEach(g=>g.no=no[g.t]||(no[g.t]=++n)); d.groups=G; return d; }

  /* ══ 첫 화면 ══ */
  function lobby(back){ const L=document.createElement("div"); L.className="g3-lobby"; const kl=!back&&SAVE.get("pcon_3d_klass",null), live2=kl&&kl.end>Date.now(); const mine=!back&&!design&&draft&&draft.bed&&(draft.crops||[]).length+(draft.parts||[]).length>0;
    L.innerHTML=`<div><h2>${back?"예시 텃밭 고르기":"3D 텃밭 체험장"}</h2><p>${back?"고르면 지금 밭이 바뀝니다. 되돌리기로 언제든 돌아올 수 있습니다.":"두둑을 놓고 작물을 심은 다음, 해를 돌리고 한 해를 넘겨 보세요. 밭 사이를 직접 걸어 볼 수도 있습니다."}</p><div class="pick">${back?"":`<button data-p="photo" class="ph">내 밭 사진으로 만들기<small>사진을 바닥에 깔고, 완성한 모습을 사진 위에 겹쳐 보기</small></button>`}${mine?`<button class="go" data-p="draft">${live2?esc(kl.name)+" 수업 이어가기":"이어서 하기"}<small>${draft.bed.w} × ${draft.bed.h} m, 작물 ${draft.crops.length}포기</small></button>`:""}${SETS.map(p=>`<button data-p="${p.id}">${p.name}<small>${p.sub}</small></button>`).join("")}${back?"":`<button data-p="klass">모둠 수업<small>시간을 재고 미션을 풀어 결과 카드 받기</small></button>`}${back?`<button data-p="">그만두기<small>지금 밭으로 돌아갑니다</small></button>`:""}</div></div>`;
    L.onclick=e=>{ const b=e.target.closest("[data-p]"); if(!b) return; const id=b.dataset.p; if(id==="klass"){ askKlass(); return; } if(id==="photo"){ photoFlow(); return; } L.remove(); if(!id) return; if(back) snap(); S=clean(id==="draft"?draft:SETS.find(p=>p.id===id).make()); if(!back){ hist=[]; redo=[]; START=JSON.stringify(S); } if(back) after(true); else { refresh(true); btns(); } base(); touched=true; if(id==="blank") tab="part"; setMode("build"); setView("iso"); if(id==="draft"&&live2){ runKlass(kl); baseQ=new Set(); setMode("quest"); return; } if(!back) say(id==="blank"?"두둑부터 하나 놓아 보세요":"끌면 돌아가고, 누르면 이름이 나옵니다",2800); }; stageEl.appendChild(L); }

  async function close(force){ if(!force&&JSON.stringify(S)!==START){ const k=await ask("저장하지 않고 나갈까요?","고친 내용은 이 기기에 임시로 남아, 체험장에서 이어서 할 수 있습니다.",[["stay","계속 꾸미기","k"],["go","나가기"]]); if(k!=="go") return; }
    dead=true; clearInterval(klassT); clearTimeout(tagT); clearTimeout(ckT); cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener("keydown",keys); Object.values(tex).forEach(t=>t.dispose()); partCache.forEach(G=>{ G.g.dispose(); G.w&&G.w.dispose(); }); if(PH&&PH.tex){ PH.tex.dispose(); PH.bg.dispose(); } rd.dispose(); if(rd.forceContextLoss) rd.forceContextLoss(); document.body.style.overflow=oldOverflow; root.remove(); if(opts.onClose) opts.onClose(); }
  $(".g3-top").onclick=e=>{ const b=e.target.closest("[data-a]"); if(!b) return; const a=b.dataset.a; if(a==="close") close(); if(a==="undo") jump(hist,redo); if(a==="redo") jump(redo,hist); if(a==="save"){ if(!S.crops.length){ say("작물을 한 포기라도 심고 저장해 주세요"); return; } const d=result(); SAVE.set("pcon_3d_draft",S); START=JSON.stringify(S); if(opts.onSave&&opts.onSave(d)!==false) close(true); else say("저장했어요"); } };
  function keys(e){ if(root.querySelector(".g3-photo")){ if(e.key==="Escape"&&!root.querySelector(".g3-ask")) root.querySelector(".g3-photo").remove(); return; } if(root.querySelector(".g3-ask")){ if(e.key==="Escape") root.querySelector(".g3-ask").remove(); return; } if(e.key==="Escape"){ if(walk){ setWalk(false); setView("iso"); } else if(brush||tool||sel){ brush=null; tool=""; pickSel(null); drawPane(); } return; } if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){ e.preventDefault(); e.shiftKey?jump(redo,hist):jump(hist,redo); } if((e.key==="Delete"||e.key==="Backspace")&&sel&&!walk) remove(sel);
    if(walk&&/^Arrow|^[wasd]$/.test(e.key)){ e.preventDefault(); const k=e.key,f=k==="ArrowUp"||k==="w"?1:k==="ArrowDown"||k==="s"?-1:0; if(f) W.to=[W.x+Math.sin(W.yaw)*f*.7,W.z-Math.cos(W.yaw)*f*.7]; if(k==="ArrowLeft"||k==="a") W.yaw-=.14; if(k==="ArrowRight"||k==="d") W.yaw+=.14; dirty=true; } }
  window.addEventListener("keydown",keys);

  /* 나비: 걷기와 한 해 보기에서만 (배터리를 아끼려고 평소엔 멈춰 둡니다) */
  const flies=[]; { for(let i=0;i<5;i++){ const g=new T.Group(),c=["#FFFFFF","#F6C445","#F2F0D0","#E98A3A","#8FA8E8"][i]; for(const s of [-1,1]){ const w=new T.Mesh(new T.CircleGeometry(.038,8).scale(1,1.3,1).translate(.036,0,0).rotateX(-PI/2),new T.MeshBasicMaterial({color:c,side:T.DoubleSide})); w.scale.x=s; g.add(w); } g.visible=false; world.add(g); flies.push(g); } }
  function fly(t){ const F=S.crops.filter(c=>FLOWERS.includes(c.t)&&growth(c.t).ripe), on=(walk||playing==="year")&&F.length&&month>=3.5&&month<11; flies.forEach((g,i)=>{ g.visible=!!on; if(!on) return; const a=F[(i*7+Math.floor(t/5200+i*.37))%F.length],H=cropGeo(a.t,INFO[a.t]).H,k=t*.001+i*2; const tx=a.x+Math.sin(k*1.3)*.22,ty=hostOf(a.x,a.y).y+H+.12+Math.sin(k*2.1)*.07,tz=a.y+Math.cos(k*1.1)*.22; g.position.lerp(new T.Vector3(tx,ty,tz),.03); g.rotation.y=Math.atan2(tx-g.position.x,tz-g.position.z)+PI/2; const f=.35+Math.abs(Math.sin(t*.018+i))*1.0; g.children[0].rotation.z=f; g.children[1].rotation.z=-f; }); return on; }

  function resize(){ const b=stageEl.getBoundingClientRect(); if(!b.width||!b.height) return; rd.setSize(b.width,b.height,false); const a=cam.aspect; cam.aspect=b.width/b.height; cam.updateProjectionMatrix(); if(!walk&&Math.abs(a-cam.aspect)>.02) setView("iso",true); dirty=true; }
  const ro=new ResizeObserver(resize); ro.observe(stageEl);
  let raf=0, prev=0;
  function tick(t){ if(dead) return; raf=requestAnimationFrame(tick); const dt=Math.min(.06,(t-prev)/1000||.016); prev=t;
    for(let i=0;i<3&&queue.length;i++) drawThumb(queue.shift());
    if(goal){ let d=0; const k=1-Math.exp(-dt*7); for(const q in goal){ let e=goal[q]-view[q]; if(q==="az") e=Math.atan2(Math.sin(e),Math.cos(e)); view[q]+=e*k; d+=Math.abs(e); } if(d<.004){ Object.assign(view,goal); goal=null; } dirty=true; }
    if(walk&&W.to){ const dx=W.to[0]-W.x,dz=W.to[1]-W.z,l=Math.hypot(dx,dz),s=Math.min(l,dt*1.5); if(l<.02) W.to=null; else { W.x+=dx/l*s; W.z+=dz/l*s; } dirty=true; }
    if(playing==="day"){ hour+=dt*1.7; if(hour>=19.8){ hour=5.2; } light(); sunLab(); }
    if(playing==="year"){ const o=Math.floor(month*10); month+=dt*.75; if(month>=12.95){ month=12.95; playing=""; drawPane(); } if(Math.floor(month*10)!==o||!playing){ light(); buildCrops(); yearLab(); } }
    if(mode==="water") stepRain(t,dt); if(fly(t)) dirty=true;
    if(dirty){ dirty=false; if(shadowDirty){ rd.shadowMap.needsUpdate=true; shadowDirty=false; } draw(); } }

  refresh(true); btns(); base(); touched=true; drawPane(); resize(); setView("iso",true); if(!design) lobby(false); raf=requestAnimationFrame(tick);
  return { close:()=>close(true), get design(){ return result(); },
    /* 검사용 창구 */
    _t:{ get S(){return S;}, get wet(){return wet;}, get PH(){return PH;}, get over(){return over;}, findBeds:()=>findBeds(PH), oscreen(x,y,h){ aimEye(); const v=new T.Vector3(x-S.bed.w/2,h||0,y-S.bed.h/2).applyMatrix4(ocam.projectionMatrix),b=canvas.getBoundingClientRect(); return [b.left+ORect[0]+(v.x+1)/2*ORect[2],b.top+ORect[1]+(1-v.y)/2*ORect[3],(v.x+1)/2,(1-v.y)/2]; }, get klass(){return klass;}, endAt(ms){ klass.end=Date.now()+ms; }, setDay(d){ wetDay=d; paintWet(); wetLab(); }, soilAt, get tag(){ return tag().className+"|"+tag().textContent; }, get st(){ return {mode,month,hour,walk,sel,brush,hist:hist.length,heatAvg,done:[...doneQ]}; }, check, hours:(x,y,m)=>hours(x,y,.03,m,blockers(m)), sunAt, stage, setMode, setView:k=>setView(k,true), rd, scene, view, info:()=>rd.info.render,
      screen(x,y,h){ placeCam(); cam.updateMatrixWorld(); const v=new T.Vector3(x-S.bed.w/2,h||0,y-S.bed.h/2).project(cam),b=canvas.getBoundingClientRect(); return [b.left+(v.x+1)/2*b.width,b.top+(1-v.y)/2*b.height]; }, set(o){ if("hour" in o) hour=o.hour; if("month" in o) month=o.month; light(); buildCrops(); } } };
}
window.PCON_3D = { open, YEAR, sunAt };
})();
