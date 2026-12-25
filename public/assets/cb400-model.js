// CB400 Super Four: candy red / silver tank panels, black chassis, polished 4-into-1.
// Modelled from the user's reference photo. +Z forward, dimensions in metres.
import { createLampGlow } from './lamp-glow.js';
import { buildRider } from './rider.js';
import { softBox, turned } from './soft-shapes.js';

export function buildCB400(THREE, car, chrome, Reflector) {
  const mirrorSurfaces=[];
  const material = (color, roughness = 0.5, metalness = 0.1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const red = new THREE.MeshPhysicalMaterial({ color: 0xa70820, roughness: 0.22, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.13 });
  const silver = material(0xd5d8dc, 0.3, 0.65), black = material(0x16191d, 0.65, 0.3);
  const rubber = material(0x101215, 0.93, 0), seatMat = material(0x22242a, 0.96, 0);
  const engineMat = material(0x3b3d43, 0.4, 0.58), alloy = material(0x868b92, 0.32, 0.7);
  const polished = material(0xe1e3e7, 0.2, 0.6);
  function named(obj, label) { obj.name = label; obj.userData.partName = label; return obj; }
  function group(parent, label) { const g = named(new THREE.Group(), label); parent.add(g); return g; }
  function mesh(parent, label, geometry, mat, x = 0, y = 0, z = 0) {
    const m = named(new THREE.Mesh(geometry, mat), label); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
  }
  const box = (p, n, w, h, d, m, x, y, z) => mesh(p, n, new THREE.BoxGeometry(w, h, d), m, x, y, z);
  const pad = (p, n, w, h, d, m, x, y, z, power = .5, segments = [16, 12]) => mesh(p, n, softBox(THREE, w, h, d, power, segments), m, x, y, z);
  // Runs a spline through hand-placed sections, so panels curve instead of showing facets.
  function densify(sections, count = 26) {
    const path = axis => new THREE.CatmullRomCurve3(sections.map(s => new THREE.Vector3(s[0], s[axis], 0)), false, 'centripetal');
    const curves = [1, 2, 3].map(path);
    return Array.from({ length: count + 1 }, (_, i) => [curves[0].getPoint(i / count).x, ...curves.map(c => c.getPoint(i / count).y)]);
  }
  function tube(parent, label, points, radius, mat) {
    return mesh(parent, label, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), Math.min(144, Math.max(12, points.length * 6)), radius, radius < .01 ? 6 : 10, false), mat);
  }
  function rod(parent, label, a, b, radius, mat) {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), delta = end.clone().sub(start);
    const m = mesh(parent, label, new THREE.CylinderGeometry(radius, radius, delta.length(), 16), mat);
    m.position.copy(start.add(end).multiplyScalar(0.5)); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); return m;
  }
  function ellipsoid(parent, label, sx, sy, sz, mat, x, y, z) {
    const m = mesh(parent, label, new THREE.SphereGeometry(1, 36, 24), mat, x, y, z); m.scale.set(sx, sy, sz); return m;
  }
  // Smooth longitudinal sections keep the tank and stepped saddle narrow across X.
  function shell(parent, label, sections, mat) {
    const positions = [], indices = [], segments = 28;
    for (const [z, w, low, high] of sections) for (let i = 0; i < segments; i++) {
      const a = i / segments * Math.PI * 2;
      positions.push(Math.cos(a) * w, (high + low) / 2 + Math.sin(a) * (high - low) / 2, z);
    }
    for (let j = 0; j < sections.length - 1; j++) for (let i = 0; i < segments; i++) {
      const a = j * segments + i, b = j * segments + (i + 1) % segments;
      indices.push(a, b, b + segments, a, b + segments, a + segments);
    }
    for (let i = 1; i < segments - 1; i++) { indices.push(0, i + 1, i); const last = (sections.length - 1) * segments; indices.push(last, last + i, last + i + 1); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); geo.setIndex(indices); geo.computeVertexNormals();
    return mesh(parent, label, geo, mat);
  }
  const motorcycleRoot = group(car, 'motorcycleRoot'); motorcycleRoot.userData.previewPathAlias = 'cb400';
  const bikeCockpitRoot = group(car, 'bikeCockpitRoot'); bikeCockpitRoot.userData.previewPathAlias = 'cb400Cockpit';
  const tankSections = densify([[-.28,.065,.77,.86],[-.16,.135,.76,.93],[0,.205,.77,1.02],[.19,.218,.8,1.064],[.34,.184,.83,1.052],[.46,.09,.84,.98],[.49,.025,.87,.93]]);
  const tank = shell(motorcycleRoot, 'candyRedTank', tankSections, red);
  // Surface-following paint livery, sampled from the same tank section surface.
  const doubleSided = new Map([silver, black, red].map(m => { const both = m.clone(); both.side = THREE.DoubleSide; return [m, both]; }));
  function tankPoint(z, angle, side, offset) {
    let i = 0; while (i < tankSections.length - 2 && tankSections[i + 1][0] < z) i++;
    const a = tankSections[i], b = tankSections[i + 1], t = (z - a[0]) / (b[0] - a[0]);
    const w = THREE.MathUtils.lerp(a[1],b[1],t), low = THREE.MathUtils.lerp(a[2],b[2],t), high = THREE.MathUtils.lerp(a[3],b[3],t);
    return [side * (Math.cos(angle) * w + offset), (high + low) / 2 + Math.sin(angle) * (high - low) / 2, z];
  }
  for (const side of [-1,1]) {
    for (const [label, inset, offset, mat] of [['whitePinstripe',0,.004,silver],['blackSweep',.025,.005,black],['silverPanel',.064,.006,silver]]) {
      const positions=[],indices=[];
      const samples=densify([[-.215,-.65,.06,0],[-.15,-.82,.34,0],[0,-.75,.65,0],[.18,-.5,.77,0],[.29,-.24,.65,0],[.38,.05,.22,0]],20);
      for(const [z,bottom,top] of samples)for(let j=0;j<=12;j++)positions.push(...tankPoint(z,THREE.MathUtils.lerp(bottom+inset,top-inset,j/12),side,offset));
      for(let i=0;i<samples.length-1;i++)for(let j=0;j<12;j++){const a=i*13+j,b=a+13;indices.push(a,b,a+1,a+1,b,b+1);}
      const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setIndex(indices);geo.computeVertexNormals();
      mesh(motorcycleRoot,`${label}${side}`,geo,doubleSided.get(mat));
    }
  }
  const fuelCap=mesh(motorcycleRoot,'fuelCap',new THREE.CylinderGeometry(.043,.043,.009,32),silver,0,1.068,.18);
  mesh(fuelCap,'lock',new THREE.BoxGeometry(.018,.004,.008),black,0,.007,0);
  shell(motorcycleRoot,'steppedSaddle',densify([[-.96,.085,.88,.94],[-.85,.145,.855,.966],[-.63,.153,.82,.95],[-.45,.125,.775,.867],[-.27,.108,.775,.837],[-.19,.07,.8,.837]]),seatMat);
  // Welt seams, passenger strap and the lock on the left-hand side.
  for(const side of [-1,1])tube(motorcycleRoot,`seatSeam${side}`,[[side*.108,.845,-.27],[side*.126,.852,-.45],[side*.152,.916,-.63],[side*.143,.94,-.85],[side*.09,.932,-.95]],.0035,black);
  tube(motorcycleRoot,'seatStrap',[[-.152,.88,-.6],[-.12,.935,-.6],[0,.952,-.6],[.12,.935,-.6],[.152,.88,-.6]],.009,black);
  shell(motorcycleRoot,'redTailCowl',densify([[-1.02,.035,.86,.91],[-.93,.11,.815,.88],[-.73,.151,.76,.849],[-.5,.125,.73,.81],[-.31,.08,.725,.77]]),red);
  for(const side of [-1,1]) {
    tube(motorcycleRoot,`tailSilverStripe${side}`,[[side*.11,.85,-.94],[side*.153,.82,-.76],[side*.13,.78,-.52],[side*.09,.75,-.35]],.012,silver);
    tube(motorcycleRoot,`grabRail${side}`,[[side*.14,.87,-.65],[side*.18,.92,-.86],[side*.12,.94,-1.0]],.014,alloy);
    const coverShape=new THREE.Shape();coverShape.moveTo(-.50,.80);coverShape.quadraticCurveTo(-.34,.82,-.17,.78);coverShape.lineTo(-.25,.60);coverShape.quadraticCurveTo(-.37,.60,-.50,.80);
    const coverGeo=new THREE.ExtrudeGeometry(coverShape,{depth:.015,bevelEnabled:true,bevelSegments:3,bevelSize:.008,bevelThickness:.008,curveSegments:16});
    const panel=mesh(motorcycleRoot,`sideCover${side}`,coverGeo,red,side*.14);panel.rotation.y=Math.PI/2;panel.scale.x=-1;
    tube(motorcycleRoot,`frameCradle${side}`,[[side*.12,.94,.38],[side*.16,.72,.3],[side*.18,.3,.15],[side*.17,.29,-.25],[side*.14,.71,-.48],[side*.12,.87,-.7]],.018,black);
    rod(motorcycleRoot,`seatSubframe${side}`,[side*.12,.63,-.35],[side*.12,.88,-.94],.019,black);
    rod(motorcycleRoot,`swingarm${side}`,[side*.13,.43,-.2],[side*.135,.315,-.715],.024,alloy);
    rod(motorcycleRoot,`shockShaft${side}`,[side*.168,.36,-.72],[side*.168,.79,-.55],.017,chrome);
    const spring=[];const start=new THREE.Vector3(side*.168,.39,-.71),end=new THREE.Vector3(side*.168,.74,-.57);
    for(let i=0;i<=144;i++){const t=i/144,a=t*Math.PI*2*12,p=start.clone().lerp(end,t);spring.push([p.x+Math.cos(a)*.033,p.y+Math.sin(a)*.013,p.z+Math.sin(a)*.031]);}
    tube(motorcycleRoot,`redShockSpring${side}`,spring,.0065,red);
    rod(motorcycleRoot,`footpeg${side}`,[side*.15,.44,-.23],[side*.29,.44,-.23],.017,black);
    box(motorcycleRoot,`heelPlate${side}`,.016,.11,.19,silver,side*.19,.45,-.32);
  }
  pad(motorcycleRoot,'crankcase',.4,.27,.46,engineMat,0,.44,-.01,.42,[24,14]);
  pad(motorcycleRoot,'gearbox',.33,.2,.26,engineMat,0,.5,-.2,.4);
  pad(motorcycleRoot,'sump',.24,.13,.28,alloy,0,.32,.04,.45);
  for(const side of [-1,1]) {
    // Generator and clutch covers: stepped, with a polished centre and a ring of bolts.
    const cover=mesh(motorcycleRoot,`engineCover${side}`,turned(THREE,[[0,.046],[.062,.046],[.07,.041],[.076,.034],[.112,.03],[.124,.02],[.127,0]],40),engineMat,side*.2,.45,-.05);if(side<0)cover.rotation.y=Math.PI;
    const badge=mesh(motorcycleRoot,`coverInset${side}`,turned(THREE,[[0,.004],[.05,.004],[.056,0]],32),alloy,side*.245,.45,-.05);if(side<0)badge.rotation.y=Math.PI;
    for(let i=0;i<8;i++){const a=i/8*Math.PI*2;mesh(motorcycleRoot,`caseBolt${side}:${i}`,new THREE.CylinderGeometry(.0065,.0065,.01,6).rotateZ(Math.PI/2),silver,side*.231,.45+Math.sin(a)*.102,-.05+Math.cos(a)*.102);}
    const small=mesh(motorcycleRoot,`pointsCover${side}`,turned(THREE,[[0,.026],[.05,.026],[.062,.018],[.066,0]],28),alloy,side*.2,.4,.13);if(side<0)small.rotation.y=Math.PI;
    rod(motorcycleRoot,`frameEnd${side}`,[side*.2,.83,.12],[side*.24,.83,.12],.018,chrome);
  }
  for(let i=0;i<4;i++) {
    const x=(i-1.5)*.095;
    pad(motorcycleRoot,`cylinder${i}`,.09,.23,.19,engineMat,x,.655,.115,.3,[12,8]);
    for(let j=0;j<8;j++)pad(motorcycleRoot,`coolingFin${i}:${j}`,.097,.007,.215,alloy,x,.572+j*.022,.118,.25,[12,4]);
    // Exhaust flange, carburettor with its trumpet, and the plug lead.
    mesh(motorcycleRoot,`exhaustFlange${i}`,new THREE.CylinderGeometry(.029,.029,.014,18),silver,x,.7,.235).rotation.x=1.0;
    const carb=mesh(motorcycleRoot,`carburettor${i}`,new THREE.CylinderGeometry(.027,.031,.11,16),alloy,x,.7,-.05);carb.rotation.x=Math.PI/2-.12;
    box(motorcycleRoot,`floatBowl${i}`,.045,.05,.045,alloy,x,.655,-.055);
    tube(motorcycleRoot,`plugLead${i}`,[[x,.815,.175],[x,.85,.17],[x*.5,.86,.05],[0,.845,-.04]],.0045,black);
    tube(motorcycleRoot,`header${i}`,[[x,.715,.22],[x,.64,.33],[x,.4,.34],[x,.235,.2],[x*.65,.225,-.13],[-.16,.26,-.37]],.022,polished);
  }
  pad(motorcycleRoot,'camCover',.43,.085,.24,black,0,.8,.12,.3,[24,10]);
  for(const x of [-.14,-.047,.047,.14])mesh(motorcycleRoot,'camBolt',new THREE.CylinderGeometry(.008,.008,.008,6),silver,x,.844,.12);
  box(motorcycleRoot,'airbox',.3,.17,.17,black,0,.72,-.2);
  box(motorcycleRoot,'battery',.2,.16,.13,black,0,.68,-.38);
  box(motorcycleRoot,'radiator',.32,.20,.055,black,0,.70,.335);
  tube(motorcycleRoot,'radiatorHose',[[.13,.63,.33],[.19,.55,.28],[.2,.47,.16]],.014,black);
  for(let i=0;i<10;i++)box(motorcycleRoot,`radiatorFin${i}`,.295,.003,.014,alloy,0,.613+i*.015,.366);
  tube(motorcycleRoot,'collector',[[-.16,.26,-.37],[-.24,.3,-.48],[-.26,.39,-.62]],.041,polished);
  // Megaphone silencer: fine at the joint, full in the middle, stepped at the tip.
  const silencer=mesh(motorcycleRoot,'chromeSilencer',turned(THREE,[[.03,-.3],[.043,-.27],[.056,-.2],[.063,-.1],[.066,.05],[.064,.18],[.056,.24],[.05,.252],[.05,.262],[.036,.262],[.034,.2]],36),polished,-.265,.465,-.735);
  silencer.quaternion.setFromUnitVectors(new THREE.Vector3(1,0,0),new THREE.Vector3(0,.19,-.49).normalize());
  for(const z of [-.57,-.87]){const band=mesh(motorcycleRoot,`mufflerBand${z}`,new THREE.TorusGeometry(.064,.005,8,32),alloy,-.265,.37+(-z-.49)*.388,z);band.rotation.x=.37;}
  // Six tapered spokes cast in one piece with the rim, shared by both wheels.
  function spokeGeometry(width) {
    const position=[],index=[],stations=[[.035,.02,.026],[.07,.015,.024],[.13,.0105,.019],[.18,.012,.022],[.212,.02,.03]];
    for(let k=0;k<6;k++){const first=position.length/3;
      stations.forEach(([radius,half,depth],i)=>{const a=k/6*Math.PI*2+.11*(i/(stations.length-1));
        for(const [o,x] of [[-half,-depth*.6],[-half*.6,-depth],[half*.6,-depth],[half,-depth*.6],[half,depth*.6],[half*.6,depth],[-half*.6,depth],[-half,depth*.6]])position.push(x*width/.12,Math.cos(a)*radius-Math.sin(a)*o,Math.sin(a)*radius+Math.cos(a)*o);});
      for(let i=0;i<stations.length-1;i++)for(let j=0;j<8;j++){const a=first+i*8+j,b=first+i*8+(j+1)%8;index.push(a,b+8,b,a,a+8,b+8);}}
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));geometry.setIndex(index);
    const flat=geometry.toNonIndexed();flat.computeVertexNormals();return flat;
  }
  function wheel(parent,label,width,discSides) {
    const g=group(parent,label),w=width/2;
    // Round motorcycle tread with a centre groove, sidewall and bead.
    const tire=mesh(g,'tire',turned(THREE,[[.214,-w*.62],[.232,-w*.86],[.262,-w],[.284,-w*.93],[.3,-w*.66],[.3105,-w*.32],[.3145,-w*.09],[.3095,-w*.05],[.3095,w*.05],[.3145,w*.09],[.3105,w*.32],[.3,w*.66],[.284,w*.93],[.262,w],[.232,w*.86],[.214,w*.62]],56),rubber);
    const rim=mesh(g,'rim',turned(THREE,[[.226,-w*.66],[.222,-w*.72],[.212,-w*.62],[.204,-w*.35],[.202,0],[.204,w*.35],[.212,w*.62],[.222,w*.72],[.226,w*.66]],48),blackBoth);
    mesh(g,'spokes',spokeGeometry(width),black);
    const hub=mesh(g,'hub',turned(THREE,[[0,-w-.012],[.022,-w-.012],[.03,-w],[.046,-w*.7],[.04,0],[.046,w*.7],[.03,w],[.022,w+.012],[0,w+.012]],24),alloy);
    for(const side of discSides) {
      mesh(g,`brakeDisc${side}`,turned(THREE,[[.098,-.0025],[.148,-.0025],[.148,.0025],[.098,.0025],[.098,-.0025]],48),silver,side*(w+.012));
      const carrier=mesh(g,`discCarrier${side}`,new THREE.RingGeometry(.03,.1,30,1),discMat,side*(w+.0125));carrier.rotation.y=side*Math.PI/2;
      for(let i=0;i<30;i++){const a=i/30*Math.PI*2,radius=i%2?.115:.134;const hole=mesh(g,`discDrill${side}:${i}`,new THREE.CircleGeometry(.0042,6),black,side*(w+.0152),Math.sin(a)*radius,Math.cos(a)*radius);hole.rotation.y=side*Math.PI/2;}
    }
    return {group:g,tire,rim,hub};
  }
  const blackBoth=doubleSided.get(black),discMat=material(0x8d6b2f,.4,.7);
  const bikeFrontWheelPivot=group(motorcycleRoot,'bikeFrontWheelPivot');bikeFrontWheelPivot.position.set(0,.315,.72);
  const bikeFrontWheelAssembly=wheel(bikeFrontWheelPivot,'frontWheel',.12,[-1,1]);
  const bikeRearWheelMount=group(motorcycleRoot,'bikeRearWheelMount');bikeRearWheelMount.position.set(0,.315,-.715);
  const bikeRearWheelAssembly=wheel(bikeRearWheelMount,'rearWheel',.16,[-1]);
  mesh(bikeRearWheelMount,'rearSprocket',new THREE.RingGeometry(.048,.12,40),alloy,.096,0,0).rotation.y=Math.PI/2;
  tube(motorcycleRoot,'driveChain',[[.105,.40,-.71],[.105,.50,-.24],[.105,.42,-.15],[.105,.23,-.69],[.105,.25,-.82],[.105,.35,-.83],[.105,.40,-.71]],.009,alloy);
  // Brand/model markings are the same physical decals in all three locales.
  for(const side of [-1,1]) {
    const canvas=document.createElement('canvas');canvas.width=512;canvas.height=256;const c=canvas.getContext('2d');
    c.fillStyle='#f5f5f4';c.textAlign='center';c.font='bold italic 50px sans-serif';c.fillText('HONDA',256,202);
    for(let i=0;i<5;i++){c.beginPath();c.moveTo(191,132-i*12);c.lineTo(349-i*9,38+i*10);c.lineTo(301-i*11,109+i*3);c.lineTo(204,147);c.closePath();c.fill();}
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
    const decal=mesh(motorcycleRoot,`HondaWing${side}`,new THREE.PlaneGeometry(.103,.052),new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,side:THREE.DoubleSide}),side*.166,.96,.345);decal.rotation.y=side*Math.PI/2;
  }
  for(const side of [-1,1]) {
    rod(bikeFrontWheelPivot,`forkChrome${side}`,[side*.095,.08,-.03],[side*.095,.63,-.27],.021,chrome);
    rod(bikeFrontWheelPivot,`forkSlider${side}`,[side*.095,0,0],[side*.095,.32,-.137],.031,black);
    pad(bikeFrontWheelPivot,`brakeCaliper${side}`,.05,.115,.06,discMat,side*.088,.045,-.12,.4).rotation.x=.4;
    tube(bikeFrontWheelPivot,`brakeHose${side}`,[[side*.095,.1,-.13],[side*.12,.3,-.17],[side*.1,.5,-.26],[side*.04,.62,-.27]],.005,black);
    mesh(bikeFrontWheelPivot,`axleNut${side}`,new THREE.CylinderGeometry(.016,.016,.02,6).rotateZ(Math.PI/2),silver,side*.128,0,0);
  }
  // Front fender follows the wheel pivot; upper circular arc, open below.
  const fenderMat=doubleSided.get(red);
  const fenderPoints=[],fenderIndices=[];
  for(let i=0;i<=40;i++){const a=-1.13+i/40*2.26;for(let j=0;j<=8;j++){const x=(j/8-.5)*.15;fenderPoints.push(x,Math.cos(a)*(.359-.01*(x/.075)**2),Math.sin(a)*.359);}}
  for(let i=0;i<40;i++)for(let j=0;j<8;j++){const a=i*9+j;fenderIndices.push(a,a+9,a+1,a+1,a+9,a+10);}
  const fenderGeometry=new THREE.BufferGeometry();fenderGeometry.setAttribute('position',new THREE.Float32BufferAttribute(fenderPoints,3));fenderGeometry.setIndex(fenderIndices);fenderGeometry.computeVertexNormals();
  mesh(bikeFrontWheelPivot,'redFrontFender',fenderGeometry,fenderMat);
  box(motorcycleRoot,'rearMudguard',.14,.02,.27,black,0,.69,-.94).rotation.x=.5;
  const plateCanvas=document.createElement('canvas');plateCanvas.width=256;plateCanvas.height=160;
  {const c=plateCanvas.getContext('2d');c.fillStyle='#f7f8f4';c.fillRect(0,0,256,160);c.strokeStyle='#0b6b45';c.lineWidth=5;c.strokeRect(5,5,246,150);c.fillStyle='#0b6b45';c.textAlign='center';c.font='bold 34px sans-serif';c.fillText('練習 れ',128,48);c.font='bold 76px sans-serif';c.fillText('20-26',128,128);}
  const plateTexture=new THREE.CanvasTexture(plateCanvas);plateTexture.colorSpace=THREE.SRGBColorSpace;
  const bracket=box(motorcycleRoot,'plateBracket',.2,.13,.012,black,0,.68,-1.05);bracket.rotation.x=-.3;
  const plate=mesh(bracket,'registrationPlate',new THREE.PlaneGeometry(.19,.119),new THREE.MeshStandardMaterial({map:plateTexture,roughness:.5}),0,0,-.0075);plate.rotation.y=Math.PI;
  // Side-cover lettering.
  const nameCanvas=document.createElement('canvas');nameCanvas.width=512;nameCanvas.height=128;
  {const c=nameCanvas.getContext('2d');c.fillStyle='#f2f3f4';c.textAlign='center';c.font='italic bold 74px sans-serif';c.fillText('CB400',256,68);c.font='italic bold 32px sans-serif';c.fillText('SUPER FOUR',256,112);}
  const nameTexture=new THREE.CanvasTexture(nameCanvas);nameTexture.colorSpace=THREE.SRGBColorSpace;
  const nameMat=new THREE.MeshBasicMaterial({map:nameTexture,transparent:true,depthWrite:false});
  for(const side of [-1,1])mesh(motorcycleRoot,`modelName${side}`,new THREE.PlaneGeometry(.17,.0425),nameMat,side*.176,.735,-.31).rotation.y=side*Math.PI/2;
  function makeBar(parent,label,y,z) {
    const g=group(parent,label);g.position.set(0,y,z);
    tube(g,'chromeHandlebar',[[-.36,0,-.06],[-.24,.014,-.04],[-.16,.005,-.01],[-.10,-.035,.025],[.10,-.035,.025],[.16,.005,-.01],[.24,.014,-.04],[.36,0,-.06]],.012,chrome);
    for(const side of [-1,1]) {
      rod(g,`grip${side}`,[side*.26,.009,-.05],[side*.37,0,-.065],.022,rubber);
      box(g,`switchBlock${side}`,.045,.041,.052,black,side*.235,.013,-.04);
      tube(g,`lever${side}`,[[side*.21,.013,-.006],[side*.30,.019,.017],[side*.37,.014,-.005]],.0065,silver);
      // Short riser from the switch housing, then a long outward diagonal stalk.
      rod(g,`mirrorBoot${side}`,[side*.235,.02,-.025],[side*.245,.075,-.02],.012,black);
      tube(g,`mirrorStem${side}`,[[side*.245,.07,-.02],[side*.26,.115,.008],[side*.34,.165,.04],[side*.425,.22,.075]],.0055,polished);
      ellipsoid(g,`roundMirror${side}`,.059,.059,.012,black,side*.465,.245,.085);
      const geo=new THREE.CircleGeometry(1,40);
      const mirrorSurface=named(Reflector?new Reflector(geo,{color:0xb6b6b6,textureWidth:256,textureHeight:256,multisample:0,clipBias:.001}):new THREE.Mesh(geo,material(0xa7bbc8,.08,.8)),`mirrorGlass${side}`);
      mirrorSurface.position.set(side*.465,.245,.071);mirrorSurface.scale.set(.055,.055,1);mirrorSurface.rotation.set(0,Math.PI,0);g.add(mirrorSurface);mirrorSurfaces.push(mirrorSurface);
      const bezel=mesh(g,`mirrorBezel${side}`,new THREE.RingGeometry(1,1.07,40),polished,side*.465,.245,.07);
      bezel.scale.copy(mirrorSurface.scale);bezel.rotation.copy(mirrorSurface.rotation);
      if(Reflector){const reflect=mirrorSurface.onBeforeRender;mirrorSurface.onBeforeRender=function(renderer,scene,camera){
        if(camera.userData.skipCarMirrors)return;
        const now=performance.now(),interval=camera.userData.carMirrorInterval||0;
        if(interval&&now-(this.userData.reflectedAt||0)<interval)return;
        this.userData.reflectedAt=now;
        const visible=mirrorSurfaces.map(m=>m.visible),viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4()),test=renderer.getScissorTest();
        mirrorSurfaces.forEach(m=>{if(m!==mirrorSurface)m.visible=false;});renderer.setScissorTest(false);
        try{reflect.call(this,renderer,scene,camera);}finally{mirrorSurfaces.forEach((m,i)=>m.visible=visible[i]);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(test);}
      };}
    }
    // Continuous mechanical connection: fork crowns -> upper yoke -> risers -> bar.
    box(g,'upperTripleClamp',.25,.028,.105,black,0,-.10,.055);
    for(const side of [-1,1]){
      rod(g,`forkCrown${side}`,[side*.105,-.18,.071],[side*.105,-.075,.071],.026,polished);
      rod(g,`barRiser${side}`,[side*.055,-.088,.025],[side*.055,-.031,.025],.014,polished);
      box(g,`barClamp${side}`,.031,.025,.042,alloy,side*.055,-.025,.025);
      for(const dz of [-.012,.012])mesh(g,`clampBolt${side}:${dz}`,new THREE.CylinderGeometry(.005,.005,.005,6),silver,side*.055,-.009,.025+dz);
    }
    const ignition=mesh(g,'ignitionSwitch',new THREE.CylinderGeometry(.019,.019,.012,24),alloy,0,-.055,.071);
    box(ignition,'keySlot',.013,.003,.003,black,0,.008,0);
    return g;
  }
  const bikeHandlebar=makeBar(motorcycleRoot,'bikeHandlebar',1.035,.40);
  const headBucket=mesh(motorcycleRoot,'roundHeadlightBucket',new THREE.CylinderGeometry(.095,.092,.105,48),chrome,0,.947,.585);headBucket.rotation.x=Math.PI/2;
  const lampMat=new THREE.MeshStandardMaterial({color:0xf4f5ec,emissive:0xffffe1,emissiveIntensity:.5,roughness:.15});
  mesh(motorcycleRoot,'headlightLens',new THREE.CircleGeometry(.086,48),lampMat,0,.947,.64);
  mesh(motorcycleRoot,'headlightRim',new THREE.TorusGeometry(.09,.006,8,48),chrome,0,.947,.645);
  let speed=0,rpm=.22;const displays=[];
  function meter(parent,label,x,y,z,max,isRpm) {
    const g=group(parent,label);g.position.set(x,y,z);g.rotation.x=-.42;
    const bucket=mesh(g,'meterBucket',new THREE.CylinderGeometry(.068,.068,.065,32),black,0,0,.018);bucket.rotation.x=Math.PI/2;
    mesh(g,'chromeMeterRim',new THREE.TorusGeometry(.065,.005,8,40),chrome,0,0,-.019);
    const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;const ctx=canvas.getContext('2d');
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
    const dial=mesh(g,'instrumentFace',new THREE.CircleGeometry(.061,40),new THREE.MeshBasicMaterial({map:texture,toneMapped:false}),0,0,-.02);dial.rotation.y=Math.PI;
    displays.push({ctx,texture,max,isRpm});
    return g;
  }
  function mountedMeters(parent,prefix){
    // Instruments share the steering assembly, so supports cannot drift apart.
    box(parent,`${prefix}InstrumentBridge`,.245,.034,.067,black,0,-.005,.124);
    for(const side of [-1,1]){
      rod(parent,`${prefix}MeterBracket${side}`,[side*.095,-.092,.065],[side*.084,.013,.128],.014,black);
      box(parent,`${prefix}MeterRubberMount${side}`,.042,.035,.047,rubber,side*.083,.012,.132);
    }
    box(parent,`${prefix}CenterPod`,.05,.081,.049,black,0,.051,.137);
    box(parent,`${prefix}IndicatorGlass`,.035,.04,.003,material(0x163d46,.3),0,.06,.11);
    // +X appears on the rider's left looking forward (+Z).
    meter(parent,`${prefix}Speedometer`,.079,.064,.143,180,false);
    meter(parent,`${prefix}Tachometer`,-.079,.064,.143,13,true);
    tube(parent,`${prefix}CableLoom`,[[0,-.012,.137],[.035,-.09,.14],[.055,-.18,.18]],.011,black);
  }
  mountedMeters(bikeHandlebar,'exterior');
  // Same sculpted tank and detailed controls are used in the close rider view.
  const cockpitTank=tank.clone();cockpitTank.name='cockpitTank';cockpitTank.userData.partName='cockpitTank';cockpitTank.position.set(0,.16,.08);bikeCockpitRoot.add(cockpitTank);
  const cockpitCap=named(fuelCap.clone(),'cockpitFuelCap');cockpitCap.position.add(new THREE.Vector3(0,.16,.08));bikeCockpitRoot.add(cockpitCap);
  for(const child of motorcycleRoot.children.filter(o=>/^(whitePinstripe|blackSweep|silverPanel)/.test(o.name))){
    const decal=named(child.clone(),`cockpit${child.name}`);decal.position.add(new THREE.Vector3(0,.16,.08));bikeCockpitRoot.add(decal);
  }
  const bikeCockpitBar=makeBar(bikeCockpitRoot,'bikeCockpitBar',1.17,.52);
  mountedMeters(bikeCockpitBar,'cockpit');
  let old='';
  function updateBikeCockpit(ms,rpmRatio) {
    speed=Math.round(Math.abs(ms)*3.6);rpm=Math.round(rpmRatio*40)/40;const key=`${speed}/${rpm}`;if(key===old)return;old=key;
    for(const d of displays){const c=d.ctx;c.fillStyle='#10171d';c.fillRect(0,0,256,256);c.textAlign='center';
      for(let i=0;i<=12;i++){const a=Math.PI*(.75+1.5*i/12);c.strokeStyle=i>10?'#ee4a50':'#d7e3e9';c.lineWidth=i%2?2:4;c.beginPath();c.moveTo(128+Math.cos(a)*91,128+Math.sin(a)*91);c.lineTo(128+Math.cos(a)*109,128+Math.sin(a)*109);c.stroke();if(i%2===0){c.fillStyle='#e3eaef';c.font='15px sans-serif';c.fillText(String(Math.round(i/12*d.max)),128+Math.cos(a)*76,133+Math.sin(a)*76);}}
      const value=d.isRpm?rpm*12:speed,a=Math.PI*(.75+1.5*Math.min(value/d.max,1));c.strokeStyle='#ff5147';c.lineWidth=4;c.beginPath();c.moveTo(128,128);c.lineTo(128+Math.cos(a)*90,128+Math.sin(a)*90);c.stroke();c.fillStyle='#c5d7df';c.font='14px sans-serif';c.fillText(d.isRpm?'×1000':'km/h',128,176);c.fillStyle='#172c31';c.fillRect(94,189,68,25);c.fillStyle='#b6e2d4';c.font='18px monospace';c.fillText(d.isRpm?String(Math.round(rpm*12000)):String(speed),128,208);d.texture.needsUpdate=true;}
  }
  updateBikeCockpit(0,.22);
  const rider=buildRider(THREE,motorcycleRoot);
  const updateRider=()=>rider.holdBars(bikeHandlebar);
  updateRider();
  function signal(label,x,y,z,color,w=.056) {
    const mat=new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.02,roughness:.18});
    const m=mesh(motorcycleRoot,label,softBox(THREE,w,w>.1?.046:.05,.045,w>.1?.45:.75,[16,12]),mat,x,y,z);
    const back=Math.sign(z)*-.02;
    pad(motorcycleRoot,`${label}Shell`,w+.012,w>.1?.056:.06,.045,w>.1?black:chrome,x,y,z+back,.7);
    if(w<.1)rod(motorcycleRoot,`${label}Stalk`,[Math.sign(x)*.06,y-.004,z+back],[x,y,z+back],.0075,black);
    const light=createLampGlow(THREE,color,.4);light.position.copy(m.position);light.position.z+=Math.sign(z)*.05;motorcycleRoot.add(light);return {mesh:m,light};
  }
  const bikeSignalLamps={left:[signal('frontLeftSignal',.16,.905,.584,0xffa52a),signal('rearLeftSignal',.16,.78,-.985,0xffa52a)],right:[signal('frontRightSignal',-.16,.905,.584,0xffa52a),signal('rearRightSignal',-.16,.78,-.985,0xffa52a)]};
  const bikeBrakeLamp=signal('tailLamp',0,.849,-1.012,0xe51b2b,.16);
  return {motorcycleRoot,bikeCockpitRoot,bikeCockpitBar,bikeHandlebar,bikeFrontWheelPivot,bikeFrontWheelAssembly,bikeRearWheelAssembly,bikeRearWheelMount,bikeSignalLamps,bikeBrakeLamp,updateBikeCockpit,updateRider,riderArms:rider.moving};
}
