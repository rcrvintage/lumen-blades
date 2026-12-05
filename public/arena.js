// Three.js uses Y for height. The simulation uses Y for the lane and Z for height.
async function createArena() {
  const T = await import('/vendor/three.module.js');
  const canvas = document.getElementById('world');
  const renderer = new T.WebGLRenderer({canvas, alpha:true, antialias:true});
  renderer.setSize(960,540,false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(0xcbd9cb,0.00044);
  const camera = new T.PerspectiveCamera(36,16/9,2,4500);
  const sky = new T.HemisphereLight(0xfff2d7,0x89998a,1.65);
  const sun = new T.DirectionalLight(0xffe6be,1.85);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera,{left:-790,right:790,top:620,bottom:-620,near:1,far:2400});
  sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=0.7;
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
  const stone=new T.TextureLoader().load('limestone.webp');
  stone.wrapS=stone.wrapT=T.RepeatWrapping;stone.colorSpace=T.SRGBColorSpace;
  stone.repeat.set(32,4);stone.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const floor=new T.Mesh(new T.PlaneGeometry(5000,700),new T.MeshStandardMaterial({map:stone,color:0xf0e7d2}));
  floor.rotation.x=-Math.PI/2;floor.position.set(1900,-.5,90);floor.receiveShadow=true;scene.add(floor);

  // Batch repeated static pieces by geometry and finish.
  const batches=new Map(), transform=new T.Object3D();
  function scenery(geo,color,x,h,z,w,height,d) {
    const mat=material(color),key=geo.uuid+mat.uuid;
    if(!batches.has(key)) batches.set(key,{geo,mat,matrices:[]});
    transform.position.set(x,h,z);transform.scale.set(w,height,d);transform.updateMatrix();
    batches.get(key).matrices.push(transform.matrix.clone());
  }
  const ivory=0xd7c4a1, trim=0xf1e1bd, bronze=0x96764a, teal=0x477b70;
  for(let x=-600;x<4450;x+=100) scenery(cube,0xb9aa92,x,-.18,105,.9,.5,660);
  for(let z=-210;z<=420;z+=55) scenery(cube,0xbfae92,1900,-.16,z,5000,.5,1);
  for(const z of [-9,326]) {
    scenery(cube,bronze,1900,0,z,5000,1.2,3);
    scenery(cube,ivory,1900,.2,z+5,5000,1.3,2);
  }
  scenery(cube,ivory,1920,18,-65,5000,7,12);
  scenery(cube,trim,1920,24,-65,5000,5,17);
  for(let x=-560;x<4450;x+=40) {
    scenery(taper,ivory,x,10,-65,4,20,4);
    if(x%160===0) {
      scenery(cube,ivory,x,16,-65,17,32,17);
      scenery(cube,trim,x,34,-65,21,5,21);
    }
  }
  function column(x,z,height) {
    scenery(cube,ivory,x,6,z,34,12,34);
    scenery(drum,trim,x,15,z,18,7,18);
    scenery(taper,ivory,x,height/2+9,z,13,height-16,13);
    scenery(drum,trim,x,height-3,z,17,8,17);
    scenery(cube,trim,x,height+3,z,35,7,35);
  }
  for(const x of [-140,960,1950,3020,3880]) {
    // Open-sided belvederes leave windows onto the waterfalls.
    for(const dx of [-67,67]) for(const dz of [-45,45]) column(x+dx,-180+dz,122);
    scenery(cube,ivory,x,132,-180,182,16,142);
    scenery(cube,trim,x,142,-180,190,5,150);
    scenery(drum,ivory,x,154,-180,66,22,60);
    scenery(dome,teal,x,164,-180,72,48,68);
    for(let rib=0;rib<16;rib++) {
      const a=rib*Math.PI/8;
      scenery(drum,bronze,x+65*Math.cos(a),155,-180+59*Math.sin(a),1.8,20,1.8);
    }
    if(x>0) {
      const cloth=x<2000?0x34584c:0x763f42;
      for(const dx of [-66,66]) {
        scenery(cube,cloth,x+dx,99,-129,23,46,1.5);
        scenery(cube,bronze,x+dx,120,-128,29,3,3);
        scenery(cube,trim,x+dx,98,-127,2,26,1);
      }
    }
    scenery(drum,bronze,x,214,-180,3,12,3);
    scenery(cone,bronze,x,228,-180,4,20,4);
  }
  for(let x=-400;x<4300;x+=235) {
    const height=64+22*(1+Math.sin(x));
    scenery(taper,ivory,x,10,-105,18,20,18);
    scenery(drum,trim,x,21,-105,19,4,19);
    scenery(ball,0x314e37,x,44,-105,13,32,13);
    scenery(cone,0x3e6546,x,53+height*.26,-105,13,height*.9,13);
  }
  for(const {geo,mat,matrices} of batches.values()) {
    const mesh=new T.InstancedMesh(geo,mat,matrices.length);
    matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);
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
  const barrier=new T.Mesh(cube,new T.MeshBasicMaterial({color:0xffa76a,transparent:true,opacity:.16,depthWrite:false}));
  barrier.scale.set(2,50,324);scene.add(barrier);
  const vector=new T.Vector3();
  function project(x,y,z) {
    vector.set(x,z,y*2).project(camera);
    return {x:(1+vector.x)*480,y:(1-vector.y)*270};
  }
  function prune(pool,live) {
    for(const [id,m] of pool) if(!live.has(id)){scene.remove(m.root||m);pool.delete(id);}
  }
  let center=null,lastTime=0;
  function render(s,roster,myId,now,bladeAngle) {
    const me=s.p.find(p=>p.i===myId);
    const target=Math.max(s.cam+275,Math.min(s.cam+685,me?.x??s.cam+480));
    const dt=Math.min(.1,(now-lastTime)/1000);lastTime=now;
    center=center===null||Math.abs(center-target)>960?target:center+(target-center)*(1-Math.exp(-dt*8));
    camera.position.set(center+83,269,756);
    camera.lookAt(center,78,105);camera.updateMatrixWorld();
    sun.position.set(center-380,720,420);sun.target.position.set(center,0,100);
    canvas.style.backgroundPositionX=(35+25*s.cam/2880)+'%';
    barrier.visible=s.locked;barrier.position.set(s.mc+960,25,160);
    const live=new Set(), warnings=new Set();
    function pose(p,type,hero,color) {
      if(p.s==='dead')return;
      live.add(p.i);
      let model=actors.get(p.i);
      if(!model){model=fighter(type,hero,color);actors.set(p.i,model);}
      const {root,body,arms,legs,wrist,shield}=model;
      const human=type==='hero',moving=['run','move','rush','enter','chase','retreat'].includes(p.s);
      const stride=moving?Math.sin(now*.014+p.i):0;
      root.position.set(p.x,p.z,p.y*2);
      root.rotation.y=p.f<0?Math.PI+.26:-.26;
      body.rotation.z=p.s==='down'?1.4:p.s==='hurt'?.19:p.s==='windup'?.13:p.s==='swing'?-.25:0;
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
      shield.visible=!!p.sh||p.s==='block';
      root.visible=!(p.inv&&Math.floor(now/100)%2&&p.s==='hurt');
      if(p.s==='aim'||p.s==='charge') {
        warnings.add(p.i);
        let line=hints.get(p.i);
        if(!line){line=new T.Mesh(cube,aimMaterial);scene.add(line);hints.set(p.i,line);}
        const end=p.f<0?s.cam:s.cam+960;
        line.scale.set(Math.max(1,Math.abs(end-p.x)),1.4,p.s==='charge'?56:1.8);
        line.position.set((end+p.x)/2,p.s==='charge'?1.2:41,p.y*2);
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
      bolt.position.set(b.x,b.z,b.y*2);bolt.scale.set(13,1.8,1.8);bolt.rotation.y=-Math.atan2(2*Math.sin(b.a),Math.cos(b.a));
    }
    prune(shots,missiles);
    renderer.render(scene,camera);
  }
  return {render,project};
}

try { window.powerArena=await createArena(); }
catch(error) { console.warn('Using the Canvas renderer:',error); }
await import('./client.js');
