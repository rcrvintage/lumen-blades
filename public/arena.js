// Free-roam 3D view. Three.js uses Y for height; the simulation uses x/y for the ground and z for height.
// So a sim point (x, y, z) sits at Three (x, z, y). Angles: sim angle r faces (cos r, sin r) on the ground = rotation.y of -r.
async function createArena() {
  const T = await import('/vendor/three.module.js');
  const canvas = document.getElementById('world');
  const renderer = new T.WebGLRenderer({canvas, alpha:false, antialias:true});
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(960,540,false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  scene.background = new T.Color(0x9fc8dc);
  scene.fog = new T.FogExp2(0xc4d8d6,0.00026);
  const camera = new T.PerspectiveCamera(58,16/9,4,14000);
  const sky = new T.HemisphereLight(0xfff2d7,0x89998a,1.55);
  const sun = new T.DirectionalLight(0xffe6be,1.9);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera,{left:-700,right:700,top:700,bottom:-700,near:1,far:2600});
  sun.shadow.mapSize.set(2048,2048);sun.shadow.normalBias=0.7;
  scene.add(sky,sun,sun.target);

  const cube=new T.BoxGeometry(1,1,1), ball=new T.SphereGeometry(1,14,10);
  const drum=new T.CylinderGeometry(1,1,1,16), taper=new T.CylinderGeometry(.75,1,1,16);
  const dome=new T.SphereGeometry(1,28,14,0,Math.PI*2,0,Math.PI/2);
  const cone=new T.ConeGeometry(1,1,12);
  const mats=new Map();
  function material(color,glow=false) {
    const key=color+':'+glow;
    if(!mats.has(key)) mats.set(key,glow?new T.MeshBasicMaterial({color}):new T.MeshStandardMaterial({color,roughness:.72}));
    return mats.get(key);
  }
  const loader=new T.TextureLoader();
  const stone=loader.load('limestone.webp');
  stone.wrapS=stone.wrapT=T.RepeatWrapping;stone.colorSpace=T.SRGBColorSpace;
  stone.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const ivory=0xd7c4a1, trim=0xf1e1bd, bronze=0x96764a, teal=0x477b70;

  // the Theed panorama wrapped around the horizon
  const pano=loader.load('theed.webp');
  pano.colorSpace=T.SRGBColorSpace;pano.wrapS=T.RepeatWrapping;pano.repeat.set(-3,1);
  const horizon=new T.Mesh(new T.CylinderGeometry(6500,6500,2900,72,1,true),new T.MeshBasicMaterial({map:pano,side:T.BackSide,fog:false}));
  scene.add(horizon);
  // the lake around the city terrace
  const lake=new T.Mesh(new T.PlaneGeometry(16000,16000),new T.MeshStandardMaterial({color:0x3d8e93,roughness:.25,metalness:.1}));
  lake.rotation.x=-Math.PI/2;lake.position.y=-60;scene.add(lake);

  // Batch repeated static pieces by geometry and finish.
  let batches=new Map();
  const transform=new T.Object3D(), staticGroup=new T.Group();scene.add(staticGroup);
  function scenery(geo,color,x,h,z,w,height,d,rotY=0) {
    const mat=material(color),key=geo.uuid+mat.uuid;
    if(!batches.has(key)) batches.set(key,{geo,mat,matrices:[]});
    transform.position.set(x,h,z);transform.rotation.set(0,rotY,0);transform.scale.set(w,height,d);transform.updateMatrix();
    batches.get(key).matrices.push(transform.matrix.clone());
  }
  function flush(target) {
    for(const {geo,mat,matrices} of batches.values()) {
      const mesh=new T.InstancedMesh(geo,mat,matrices.length);
      matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.castShadow=true;mesh.receiveShadow=true;target.add(mesh);
    }
    batches=new Map();
  }
  function column(x,z,height,r=13) {
    const k=r/13;
    scenery(cube,ivory,x,6,z,34*k,12,34*k);
    scenery(drum,trim,x,15,z,18*k,7,18*k);
    scenery(taper,ivory,x,height/2+9,z,r,height-16,r);
    scenery(drum,trim,x,height-3,z,17*k,8,17*k);
    scenery(cube,trim,x,height+3,z,35*k,7,35*k);
  }
  function cypress(x,z,height) {
    scenery(taper,ivory,x,10,z,18,20,18);
    scenery(drum,trim,x,21,z,19,4,19);
    scenery(ball,0x314e37,x,44,z,13,32,13);
    scenery(cone,0x3e6546,x,40+height*.45,z,15,height*.9,15);
  }
  function balustrade(x0,z0,x1,z1,h) {
    const len=Math.hypot(x1-x0,z1-z0), cx=(x0+x1)/2, cz=(z0+z1)/2, horiz=Math.abs(x1-x0)>=Math.abs(z1-z0);
    const w=horiz?len:Math.abs(x1-x0)||10, d=horiz?Math.abs(z1-z0)||10:len;
    scenery(cube,0xbfae92,cx,3,cz,w,6,d);
    scenery(cube,trim,cx,h,cz,w+4,5,d+4);
    const n=Math.floor(len/22);
    for(let i=0;i<=n;i++){const t=n?i/n:.5;scenery(taper,ivory,x0+(x1-x0)*t,h/2,z0+(z1-z0)*t,4,h-4,4);}
  }
  const zoneRings=[];let gateGroup=null,builtFor=null;
  function setMap(map) {
    if(builtFor===map) return;builtFor=map;
    for(const c of [...staticGroup.children]) staticGroup.remove(c);
    zoneRings.length=0;
    const {w,h}=map;
    horizon.position.set(w/2,900,h/2);
    const tex=stone.clone();tex.needsUpdate=true;tex.repeat.set(w/110,h/110);
    const floor=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshStandardMaterial({map:tex,color:0xf0e7d2}));
    floor.rotation.x=-Math.PI/2;floor.position.set(w/2,0,h/2);floor.receiveShadow=true;staticGroup.add(floor);
    // the terrace edge dropping to the lake
    scenery(cube,0xb9aa92,w/2,-31,h/2,w+40,60,h+40);
    // plaza pattern
    const sp=map.spawn;
    for(let i=0;i<24;i++){const a=i*Math.PI/12;scenery(cube,0xc9b08a,sp.x+Math.cos(a)*260,.4,sp.y-170+Math.sin(a)*260,46,1,10,-a);}
    for(const o of map.obstacles) {
      if(o.t==='rect') {
        const cx=(o.x0+o.x1)/2, cz=(o.y0+o.y1)/2, sw=o.x1-o.x0, sd=o.y1-o.y0;
        if(o.kind==='wall'||o.kind==='rail') balustrade(o.x0+(sw>sd?0:sw/2),o.y0+(sw>sd?sd/2:0),o.x1-(sw>sd?0:sw/2),o.y1-(sw>sd?sd/2:0),o.h);
        else if(o.kind==='hedge') { scenery(cube,0x3e6546,cx,o.h/2,cz,sw,o.h,sd); }
        else if(o.kind==='palace') {
          scenery(cube,ivory,cx,o.h/2,cz,sw,o.h,sd);
          scenery(cube,trim,cx,o.h+4,cz,sw+8,8,sd+10);
          for(let x=o.x0+60;x<o.x1-30;x+=160){
            scenery(cube,trim,x,o.h/2,o.y1+4,26,o.h,8);
            scenery(cube,0x6f8f86,x+80,o.h*.45,o.y1+2,46,o.h*.5,4); // arched windows
          }
          for(let x=o.x0+240;x<o.x1-100;x+=640){scenery(drum,ivory,x,o.h+30,cz,70,60,70);scenery(dome,teal,x,o.h+60,cz,76,56,76);}
        } else if(o.kind==='building') {
          scenery(cube,ivory,cx,o.h/2,cz,sw,o.h,sd);
          scenery(cube,trim,cx,o.h+5,cz,sw+12,10,sd+12);
          scenery(drum,ivory,cx,o.h+40,cz,150,70,150);
          scenery(dome,teal,cx,o.h+75,cz,165,120,165);
          scenery(cone,bronze,cx,o.h+210,cz,8,30,8);
          for(let x=o.x0+40;x<o.x1;x+=80){column(x,o.y1+18,o.h-10,11);column(x,o.y0-18,o.h-10,11);}
        }
        // the gate is drawn separately so it can open
      } else {
        if(o.kind==='column') column(o.x,o.y,o.h,o.r*.75);
        else if(o.kind==='tree') cypress(o.x,o.y,o.h);
        else if(o.kind==='fountain') {
          scenery(drum,ivory,o.x,o.h/2,o.y,o.r,o.h,o.r);
          scenery(drum,0x5fb7c2,o.x,o.h+1,o.y,o.r-8,2,o.r-8);
          scenery(taper,trim,o.x,o.h+30,o.y,10,60,10);
          scenery(ball,trim,o.x,o.h+64,o.y,14,8,14);
        } else if(o.kind==='statue') {
          scenery(cube,ivory,o.x,20,o.y,o.r*2,40,o.r*2);
          scenery(taper,bronze,o.x,62,o.y,9,46,9);
          scenery(ball,bronze,o.x,92,o.y,8,9,8);
        }
      }
    }
    // belvedere roof over the Palace Causeway colonnade
    const cause=map.zones.find(z=>z.id===2);
    if(cause){scenery(cube,ivory,cause.x,138,cause.y,160,14,160);scenery(dome,teal,cause.x,145,cause.y,70,50,70);}
    flush(staticGroup);
    const g=map.obstacles.find(o=>o.id==='gate');
    gateGroup=new T.Group();
    if(g){
      for(let x=g.x0+10;x<g.x1;x+=22) scenery(drum,bronze,x,g.h/2,(g.y0+g.y1)/2,3,g.h,3);
      scenery(cube,bronze,(g.x0+g.x1)/2,g.h-6,(g.y0+g.y1)/2,g.x1-g.x0,8,6);
      scenery(cube,bronze,(g.x0+g.x1)/2,g.h*.5,(g.y0+g.y1)/2,g.x1-g.x0,5,5);
      flush(gateGroup);
    }
    staticGroup.add(gateGroup);
    for(const z of map.zones){
      const ring=new T.Mesh(new T.RingGeometry(z.r-10,z.r,96),new T.MeshBasicMaterial({color:0xe2bd76,transparent:true,opacity:.5,depthWrite:false,side:T.DoubleSide}));
      ring.rotation.x=-Math.PI/2;ring.position.set(z.x,1.5,z.y);staticGroup.add(ring);zoneRings.push(ring);
    }
  }

  function part(parent,geo,color,x,h,z,w,height,d,glow=false) {
    const mesh=new T.Mesh(geo,material(color,glow));mesh.position.set(x,h,z);mesh.scale.set(w,height,d);
    mesh.castShadow=!glow;mesh.receiveShadow=!glow;parent.add(mesh);return mesh;
  }
  function joint(parent,x,h,z) {
    const group=new T.Group();group.position.set(x,h,z);parent.add(group);return group;
  }
  const robes=[0xd2b797,0x63825a,0x594063,0xb78656];
  const accents=[0x745449,0x304c42,0x322943,0xe0c8a0];
  function fighter(type,hero,color) {
    const human=type==='hero',heavy=type==='brute'||type==='boss';
    const root=new T.Group(),body=joint(root,0,0,0);
    scene.add(root);
    const armor=human?robes[hero]:({scrapper:0xd6a760,gunner:0x607984,brute:0x42665d,boss:0x874a41})[type];
    const dark=human?accents[hero]:0x394041;
    const legs=[],arms=[],scale=type==='boss'?1.95:heavy?1.23:1;
    body.scale.setScalar(scale);
    const width=heavy?14:10;
    for(const side of [-1,1]) {
      const hip=joint(body,0,34,side*5.8), knee=joint(hip,0,-15,0);
      part(hip,taper,dark,0,-7.5,0,human?4.5:3,15,human?4.5:3);
      part(knee,ball,armor,0,0,0,4.3,4,4.2);
      part(knee,taper,human?0x54483f:armor,-1,-8,0,4,16,4);
      part(knee,ball,dark,2,-16,0,7,3,4.6);
      legs.push({hip,knee});
    }
    part(body,ball,dark,0,35,0,8,7,width);
    part(body,taper,armor,0,49,0,8,23,width+2);
    if(human) {
      part(body,taper,armor,-1,32,0,10,19,13);
      part(body,drum,dark,0,40,0,9.3,4,12.6);
      const sash=part(body,cube,dark,6,53,0,4,23,5);sash.rotation.x=.52;
      part(body,cube,0xcaa36b,8.7,40,0,2,3,4);
    } else {
      part(body,ball,armor,2,55,0,heavy?12:8,9,width+2);
      part(body,cube,0xff7146,heavy?12:9,54,0,2.4,3.2,7,true);
    }
    part(body,drum,dark,1,65,0,3.5,9,3.5);
    if(human) {
      const skin=[0xc89972,0xd5aa87,0xb88e76,0x956849][hero];
      part(body,ball,skin,2,73,0,7,9,6.7);
      part(body,ball,skin,8.2,73,0,2.2,2.1,2.3);
      part(body,ball,hero===2?dark:0x473428,-.3,77,0,7.6,6.4,7.1);
      for(const side of [-1,1]) {
        part(body,ball,0x332b29,7.2,74.6,side*3.7,1,1,1);
        part(body,cube,0x48392f,6.8,76.3,side*3.6,2,1.1,2.5);
        const lapel=part(body,cube,accents[hero],6.4,54,side*4,3,18,3);
        lapel.rotation.x=side*.32;
      }
      const mantle=part(body,taper,accents[hero],-5.5,44,0,6,39,13);
      mantle.rotation.z=-.13;
      if(hero===2) part(body,ball,dark,-3,73,0,6,9,7);
      if(hero===1) part(body,ball,0x614736,-6,72,0,4,6,4);
    } else {
      part(body,ball,armor,3,72,0,heavy?10:8,7,heavy?10:6);
      part(body,taper,armor,9,70,0,6,6,5);
      part(body,cube,0xffab64,9,74,0,4,2,11,true);
    }
    for(const side of [-1,1]) {
      const shoulder=joint(body,0,59,side*width), elbow=joint(shoulder,0,-12,0);
      part(shoulder,ball,armor,0,0,0,6.3,6,6.3);
      part(shoulder,taper,armor,0,-6,0,4.5,12,4.5);
      part(elbow,taper,dark,0,-6,0,3.6,12,3.6);
      part(elbow,ball,human?0xba9073:armor,0,-13,0,3.8,4,3.7);
      arms.push({shoulder,elbow});
    }
    const wrist=joint(arms[1].elbow,0,-13,0);
    if(human) {
      part(wrist,drum,0x555957,0,0,0,1.9,11,1.9);
      part(wrist,drum,color,0,31,0,2.4,53,2.4,true);
      part(wrist,drum,0xfff8ec,.7,31,1.4,1,52,1,true);
    } else if(type!=='scrapper') {
      part(wrist,cube,dark,3,0,0,18,6,6);
    }
    const shield=part(body,ball,0x7cdded,16,46,0,2,27,15,true);
    shield.material=shieldMaterial;shield.visible=false;
    return {root,body,legs,arms,wrist,shield};
  }
  const shieldMaterial=new T.MeshBasicMaterial({color:0x80d9ff,transparent:true,opacity:.33,depthWrite:false});
  const actors=new Map(), shots=new Map(), hints=new Map();
  const aimMaterial=new T.MeshBasicMaterial({color:0xff4939,transparent:true,opacity:.5,depthWrite:false});
  const vector=new T.Vector3();
  function project(x,y,z) {
    vector.set(x,z,y).project(camera);
    return {x:(1+vector.x)*480,y:(1-vector.y)*270,behind:vector.z>1||vector.z<-1};
  }
  function prune(pool,live) {
    for(const [id,m] of pool) if(!live.has(id)){scene.remove(m.root||m);pool.delete(id);}
  }
  // keep the camera from ending up inside tall walls: shorten the boom if something is in the way
  function boomLength(tx,ty,dx,dy,want,obstacles) {
    for(let d=40;d<=want;d+=20){
      const x=tx-dx*d,y=ty-dy*d;
      for(const o of obstacles){
        if(o.off||o.h<70||o.kind==='tree'||o.kind==='column')continue;
        if(o.t==='rect'?x>o.x0-8&&x<o.x1+8&&y>o.y0-8&&y<o.y1+8:Math.hypot(x-o.x,y-o.y)<o.r+8) return Math.max(60,d-30);
      }
    }
    return want;
  }
  const zoneColors=[0xe2bd76,0xff5a4a,0x7fe08e];
  let focus=null,lastTime=0;
  function render(s,roster,myId,now,bladeAngle,view,map) {
    if(map) setMap(map);
    const dt=Math.min(.1,(now-lastTime)/1000);lastTime=now;
    let me=s.p.find(p=>p.i===myId);
    if(!me||me.s==='dead') me=s.p.find(p=>p.s!=='dead'&&p.s!=='down')||me;
    if(me){
      if(!focus||Math.hypot(focus.x-me.x,focus.y-me.y)>600) focus={x:me.x,y:me.y,z:me.z};
      const k=1-Math.exp(-dt*14);
      focus.x+=(me.x-focus.x)*k;focus.y+=(me.y-focus.y)*k;focus.z+=(me.z-focus.z)*k;
    }
    const f=focus||{x:1600,y:2000,z:0};
    const yaw=view.yaw,pitch=view.pitch;
    const dx=Math.cos(yaw),dy=Math.sin(yaw);
    const boom=boomLength(f.x,f.y,dx,dy,330,builtFor?builtFor.obstacles:[]);
    const flat=boom*Math.cos(pitch);
    camera.position.set(f.x-dx*flat,72+f.z*.5+boom*Math.sin(pitch),f.y-dy*flat);
    camera.lookAt(f.x+dx*40,62+f.z*.5,f.y+dy*40);camera.updateMatrixWorld();
    sun.position.set(f.x-420,900,f.y-320);sun.target.position.set(f.x,0,f.y);
    if(gateGroup) gateGroup.visible=!s.gate;
    zoneRings.forEach((ring,i)=>{const st=s.zs[i]||0;ring.material.color.setHex(zoneColors[st]);ring.material.opacity=st===1?.45+.25*Math.sin(now*.008):.4;});

    const live=new Set(), warnings=new Set();
    function pose(p,type,hero,color) {
      if(p.s==='dead')return;
      live.add(p.i);
      let model=actors.get(p.i);
      if(!model){model=fighter(type,hero,color);actors.set(p.i,model);}
      const {root,body,arms,legs,wrist,shield}=model;
      const human=type==='hero',moving=['run','move','rush','enter','chase','retreat'].includes(p.s);
      const stride=moving?Math.sin(now*.014+p.i):0;
      root.position.set(p.x,p.z,p.y);
      root.rotation.y=-p.r;
      body.rotation.z=p.s==='down'?1.4:p.s==='hurt'?.19:p.s==='windup'?.13:p.s==='swing'?-.25:p.s==='stunned'?.3*Math.sin(now*.02):0;
      body.position.y=p.s==='down'?4:Math.abs(stride)*2;
      for(let i=0;i<2;i++) {
        const swing=stride*(i===0?1:-1);
        legs[i].hip.rotation.z=swing*.58+(p.z>0?.35:0);
        legs[i].knee.rotation.z=-Math.max(0,-swing)*.7-(p.z>0?.62:0);
        arms[i].shoulder.rotation.z=-swing*.32+.1;
        arms[i].elbow.rotation.z=.34;
      }
      const strike=p.s==='attack'?Math.sin(Math.PI*p.at):0;
      arms[1].shoulder.rotation.z=human?.55+strike*.95:p.s==='windup'?1.8:.45;
      arms[1].elbow.rotation.z=human?.87:.85;
      if(human) wrist.rotation.z=-bladeAngle(p)-Math.PI/2-arms[1].shoulder.rotation.z-arms[1].elbow.rotation.z;
      // the finisher spins the whole body
      if(human&&p.s==='attack'&&p.a===3) root.rotation.y=-p.r+Math.PI*2*Math.min(1,p.at*1.2);
      shield.visible=!!p.sh||p.s==='block';
      root.visible=!(p.inv&&Math.floor(now/100)%2&&p.s==='hurt');
      if(p.s==='aim'||p.s==='charge') {
        warnings.add(p.i);
        let line=hints.get(p.i);
        if(!line){line=new T.Mesh(cube,aimMaterial);scene.add(line);hints.set(p.i,line);}
        const len=p.s==='charge'?750:560, dx=Math.cos(p.r), dy=Math.sin(p.r);
        line.scale.set(len,p.s==='charge'?1.2:1.4,p.s==='charge'?90:2.2);
        line.rotation.y=-p.r;
        line.position.set(p.x+dx*len/2,p.s==='charge'?1.5:42,p.y+dy*len/2);
      }
    }
    for(const p of s.p){const hero=roster.get(p.i)?.hero||0;pose(p,'hero',hero,[0x55ceff,0x70ff88,0xd990ff,0xffaf53][hero]);}
    for(const e of s.e)pose(e,e.ty,0,0);
    prune(actors,live);prune(hints,warnings);
    const missiles=new Set();
    for(const b of s.b) {
      missiles.add(b.i);
      let bolt=shots.get(b.i);if(!bolt){bolt=new T.Mesh(ball,material(0xff4842,true));scene.add(bolt);shots.set(b.i,bolt);}
      bolt.material=material(b.o==='e'?0xff4842:b.c||0xffffff,true);
      bolt.position.set(b.x,b.z,b.y);bolt.scale.set(13,1.8,1.8);bolt.rotation.y=-b.a;
    }
    prune(shots,missiles);
    renderer.render(scene,camera);
  }
  return {render,project,setMap};
}

try { window.powerArena=await createArena(); }
catch(error) { console.warn('3D view unavailable:',error); }
await import('./client.js');
