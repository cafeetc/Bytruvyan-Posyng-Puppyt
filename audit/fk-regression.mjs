import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
let chromium;
try { ({chromium}=await import('playwright')); }
catch { ({chromium}=createRequire('/tmp/fk-audit-runtime/package.json')('playwright')); }
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browser=await chromium.launch({channel:process.env.FK_BROWSER_CHANNEL||'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1100}}),errors=[];
page.on('pageerror',e=>errors.push(e.message));
try {
 await page.goto('file://'+path.join(root,'Bytruvyus-FK-Bitruvyja-Confirm-Audited.html'));
 const result=await page.evaluate(()=>{
  const initial=snapshot(),results=[],test=(label,pass,detail)=>results.push({label,pass:!!pass,...(detail?{detail}: {})});
  const near=(a,b,t=1e-5)=>Math.abs(wrap(a-b))<t;
  const stable=()=>{const a=JSON.stringify(poseSnapshot());render();render();return a===JSON.stringify(poseSnapshot());};
  results.push(...coreChecks());
  test('Rendering does not mutate pose or detector memory',stable());
  let collar=true,maxStep=0;
  for(const side of ['R','L']){let previous=null;for(let k=0;k<=1600;k++){
   const phi=-maxPhi+2*maxPhi*k/1600,g=collarLocal(phi);
   collar&&=Math.abs(Math.hypot(g.ex,g.ey)-innerLen)<1e-5&&Math.abs(Math.hypot(g.sx-g.ex,g.sy-g.ey)-outerLen)<1e-5;
   if(previous)maxStep=Math.max(maxStep,Math.hypot(g.ex-previous.ex,g.ey-previous.ey));previous=g;
   byId['brace'+side].angle=(side==='L'?1:-1)*(phi-restPhi);solve();collar&&=validRuntime();
  }}test('Dense collar sweep preserves links and attachments',collar);test('Collar sweep has no branch jump',maxStep<3,{maxStep});restore(initial);
  let closure=true,finiteAll=true,stableAll=true,hard=true;let samples=0;
  for(const pin of ['pelvis','footR','footL','toeR','toeL'])for(const mode of ['neutral','asymmetric'])for(const direction of [-1,1]){
   restore(initial);if(mode==='asymmetric'){byId.lumbar.angle=24;byId.head.angle=-18;byId.humerusR.angle=37;byId.forearmR.angle=61;byId.femurL.angle=-31;byId.shinL.angle=45;sync();}setPin(pin);sync();
   const start=snapshot(),turn=beginTurn();
   for(let travel=0;travel<=720;travel+=5){applyTurn(turn,direction*travel);sync();finiteAll&&=validRuntime();stableAll&&=stable();samples++;}
   for(const j of authored)closure&&=near(j.angle,start.pose.angles[j.id]);
   closure&&=Math.abs(byId[pin].wx-pinTarget.x)<1e-6&&Math.abs(byId[pin].wy-pinTarget.y)<1e-6;
  }
  test('Full rotations preserve invariants across pins and poses',finiteAll,{samples});test('Full rotations close authored angles',closure);test('Rendering remains pure across turn samples',stableAll);
  restore(initial);controlProfile.global.limit='hard';const t=beginTurn();for(let a=0;a<=360;a+=5){applyTurn(t,a);sync();for(const side of ['R','L'])for(const key of ['femur','shin']){const j=byId[key+side];hard&&=j.angle>=j.balanceRestLimits[0]-1e-6&&j.angle<=j.balanceRestLimits[1]+1e-6;}}test('Compensation respects explicit hard leg limits',hard);
  restore(initial);const memory=JSON.stringify(poseSnapshot().memory);for(let i=0;i<20;i++)sync();test('Repeated neutral evaluation is deterministic',memory===JSON.stringify(poseSnapshot().memory));
  let seed=0x5eed,valid=true,firstFailure=null;const rnd=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
  for(let i=0;i<1000;i++){const j=authored[Math.floor(rnd()*authored.length)];commandAngle(j.id,(rnd()-.5)*720);valid&&=validRuntime();if(i%50===0){const a=snapshot();restore(JSON.parse(JSON.stringify(a)));const reason=validateSnapshot(snapshot());if((!validRuntime()||reason)&&!firstFailure)firstFailure={i,id:j.id,reason,pose:poseSnapshot()};valid&&=validRuntime()&&!reason;}}
  test('Seeded 1000-command stress and JSON replay',valid,firstFailure);
  restore(initial);controlProfile.joints.hipL={edit:false};const before=JSON.stringify(snapshot()),q=commandAngle('braceR',10);test('Denied coupled edit rolls back pose and memory',!q.ok&&before===JSON.stringify(snapshot()));
  restore(initial);
  let combinations=true,pathIndependent=true;const flags=['crossLink','balance','armSwing','matchLegs','posture','faceFollow','legPerspective'];
  for(let mask=0;mask<128;mask++){
   restore(initial);flags.forEach((key,i)=>controlProfile.features[key]=!!(mask&(1<<i)));sync();const start=snapshot(),t=beginTurn();
   for(const a of [0,30,90,180,270,360,720,-90,0]){applyTurn(t,a);sync();combinations&&=validRuntime()&&!validateSnapshot(snapshot());}
   restore(start);const coarse=beginArmSwing('R');driveShoulder('braceR',12);applyArmSwing(coarse);sync();const goal=core(poseSnapshot());
   restore(start);const fine=beginArmSwing('R');for(let a=1;a<=12;a++){driveShoulder('braceR',a);applyArmSwing(fine);sync();}const actual=poseSnapshot();
   const expected=JSON.parse(goal);pathIndependent&&=Object.keys(expected.angles).every(id=>near(expected.angles[id],actual.angles[id]));
  }
  test('128 compensation combinations preserve invariants',combinations);test('Coarse/fine shoulder gestures agree across combinations',pathIndependent);
  restore(initial);const bad=clone(initial);bad.pose.angles.neck=NaN;test('Malformed pose rejected',!!validateSnapshot(bad));
  restore(initial);test('Original version-1 schema preserved',!validateSnapshot(initial));
  const a=core(poseSnapshot());commandAngle('neck',20);const b=core(poseSnapshot());travelHistory(undoStack,redoStack,'Undo');const undone=core(poseSnapshot())===a;travelHistory(redoStack,undoStack,'Redo');test('Undo/redo preserves authored pose',undone&&core(poseSnapshot())===b);
  const posed=snapshot();restore({...posed,pose:mirrorPose(posed.pose)});const reflected=validRuntime();restore({...posed,pose:mirrorPose(poseSnapshot())});test('Mirror twice preserves posed transforms and geometry',reflected&&core(poseSnapshot())===core(posed.pose));
  restore(initial);
  return results;
 });
 // Native pointer capture plus real browser pointer events, with controlled SVG-space paths.
 const reset=async()=>{await page.locator('#reset').click();await page.evaluate(()=>{clearIntro();frameHead(false);byId.lumbar.angle=25;sync();});};
 const screen=async id=>page.evaluate(id=>{const j=byId[id],p=stage.createSVGPoint();p.x=j.wx;p.y=j.wy;const q=p.matrixTransform(stage.getScreenCTM());return {x:q.x,y:q.y};},id);
 await reset();const p=await screen('clavOuterL');await page.mouse.move(p.x,p.y);await page.mouse.down();
 const hinge=await page.evaluate(()=>{
  const near=(a,b)=>Math.abs(wrap(a-b))<1e-5;
  if(!drag?.hinge)return {pass:false,reason:'No collar capture'};
  const saved=clone({...drag,j:drag.j.id}),start=snapshot(),h=drag.hinge;
  const move=dy=>{const p=stage.createSVGPoint();p.x=saved.start.x-Math.sin(h.frame)*dy;p.y=saved.start.y+Math.cos(h.frame)*dy;const q=p.matrixTransform(stage.getScreenCTM());stage.dispatchEvent(new PointerEvent('pointermove',{pointerId:drag.id,clientX:q.x,clientY:q.y,bubbles:true}));};
  move(10);const local=near(byId.braceL.angle,hingeDrive(h,10));
  const apex=collarLocal(0).ey,travel=apex-h.height;move(travel-12);const handoff=!!drag.torsoHandoff&&near(byId.lumbar.angle,25-3);move(0);const reversed=!!drag.hinge&&near(byId.lumbar.angle,25)&&near(byId.braceL.angle,start.pose.angles.braceL);
  return {pass:local&&handoff&&reversed,local,handoff,reversed};
 });result.push({label:'Native tilted collar drag, apex overshoot and reversal',...hinge});await page.mouse.up();
 await reset();const socket=await screen('humerusR');await page.mouse.move(socket.x,socket.y);await page.mouse.down();
 const rejected=await page.evaluate(()=>{
  if(!drag?.armSwing)return {pass:false,reason:'No shoulder capture'};
  controlProfile.joints.hipL={edit:false};const before=JSON.stringify(snapshot()),input=JSON.stringify({...drag,j:drag.j.id});
  const p=stage.createSVGPoint();p.x=byId.swivelR.wx-150;p.y=byId.swivelR.wy-200;const q=p.matrixTransform(stage.getScreenCTM());
  const event=()=>stage.dispatchEvent(new PointerEvent('pointermove',{pointerId:drag.id,clientX:q.x,clientY:q.y,bubbles:true}));event();
  const rollback=before===JSON.stringify(snapshot())&&input===JSON.stringify({...drag,j:drag.j.id});delete controlProfile.joints.hipL;event();return {pass:rollback&&validRuntime()&&lastTrace.status==='accepted',rollback};
 });result.push({label:'Denied native pointer move restores gesture input and recovers',...rejected});await page.mouse.up();
 await reset();const face=await screen('lip');await page.mouse.move(face.x,face.y);await page.mouse.down();
 const modifiers=await page.evaluate(()=>{
  if(!drag?.faceGesture)return {pass:false,reason:'No face capture'};
  const event=(angle,shift,type='pointermove')=>{const p=stage.createSVGPoint();p.x=byId.lip.wx+80*Math.cos(angle*D);p.y=byId.lip.wy+80*Math.sin(angle*D);const q=p.matrixTransform(stage.getScreenCTM());stage.dispatchEvent(new PointerEvent(type,{pointerId:drag.id,clientX:q.x,clientY:q.y,shiftKey:shift,bubbles:true}));};
  event(-90,false);event(-85,false);const before=core(poseSnapshot());event(-85,true);const engaged=before===core(poseSnapshot())&&!!drag.turn;event(-80,true);const middle=core(poseSnapshot());event(-80,false);const released=middle===core(poseSnapshot())&&!drag.turn;event(-75,false,'pointercancel');return {pass:engaged&&released&&!drag&&validRuntime(),engaged,released};
 });result.push({label:'Face modifier switching preserves pose; cancellation releases gesture',...modifiers});await page.mouse.up();
 console.log(JSON.stringify({results:result,pageErrors:errors},null,2));
 await page.locator('#reset').click();await page.evaluate(()=>{clearIntro();frameHead(false);});await page.locator('#fit').click();await page.screenshot({path:path.join(root,'audit/fk-audited-full.png')});
 await page.evaluate(()=>{const t=beginTurn();applyTurn(t,90);sync();});await page.screenshot({path:path.join(root,'audit/fk-audited-profile.png')});
 await page.evaluate(()=>{byId.lumbar.angle=25;driveShoulder('braceL',-restPhi+.5);sync();});await page.screenshot({path:path.join(root,'audit/fk-audited-collar.png')});
 if(errors.length||result.some(x=>!x.pass))process.exitCode=1;
} finally {await browser.close();}
