const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m=>!m[1].includes('src=')).map(m=>m[2]);
const context=vm.createContext({atob,btoa,console,structuredClone});
for(const marker of ['function defaultState(layout','globalThis.PMAXImageCache = class','root.PMAXProducts={','root.PMAXSnapshot={','root.PMAXImagePresentation={','root.PMAXLogoFrame={']){
  const matches=scripts.filter(s=>s.includes(marker));assert.equal(matches.length,1,marker);
  vm.runInContext(matches[0],context,{filename:marker});
}
const plain=value=>JSON.parse(JSON.stringify(value));
const frame=()=>({ref:'logo',shape:'horizontal',plate:true,plateColor:'#e4c58a',editorPosition:{zoom:1.08,offsetX:.2,offsetY:-.1}});
function project(){return {contexts:[{id:'one',name:'Test',states:{PMAX600x400:{layoutId:'PMAX600x400',images:{product1:'a.png',vendor:'logo.png'},title:{text:''},subtitle:{text:''},vendorFrame:frame(),sceneViews:{product1:{ref:'a',zoom:1.21,x:.05,y:-.01}}}}}],currentId:'one',activeId:'PMAX600x400'};}

test('every inline JavaScript module parses',()=>{
  for(const [i,script]of scripts.entries())new vm.Script(script,{filename:'index inline '+i});
});
test('LOGO fitting uses the full source aspect ratio, regardless of chosen shape',()=>{
  assert.deepEqual(plain(context.PMAXLogoFrame.rect(320,160,1)),{x:80,y:0,w:160,h:160});
  assert.deepEqual(plain(context.PMAXLogoFrame.rect(320,320,4)),{x:0,y:120,w:320,h:80});
  const r=context.PMAXLogoFrame.rect(640,320,1,frame().editorPosition);
  assert.ok(Math.abs(r.x-211.2)<1e-8&&Math.abs(r.y+44.8)<1e-8);
  assert.ok(Math.abs(r.w-345.6)<1e-8&&r.w===r.h);
});
test('scene crop fills the real aperture and stores offsets relative to that aperture',()=>{
  const box={x:10,y:20,width:200,height:100},size={width:400,height:100};
  assert.deepEqual(plain(context.PMAXImagePresentation.sceneRect(box,size)),{x:-90,y:20,w:400,h:100});
  assert.deepEqual(plain(context.PMAXImagePresentation.sceneRect(box,size,{zoom:2,x:.25,y:-.1})),{x:-240,y:-40,w:800,h:200});
  assert.deepEqual(plain(context.PMAXImagePresentation.sceneRect(box,size,{zoom:.25})),{x:60,y:57.5,w:100,h:25});
  const r=context.PMAXImagePresentation.sceneRect(box,size,{zoom:100,x:100,y:-100});
  assert.deepEqual(plain(r),{x:-290,y:-180,w:1200,h:300});
});
test('swapping products keeps each crop with its own image, including a previously empty crop',()=>{
  const s={images:{product1:'a.png',product2:'b.png'},sceneViews:{product1:{ref:'a',zoom:2,x:.2,y:.1}},productTransforms:{product1:{ref:'a',scale:2,x:4,y:5}}};
  context.PMAXProducts.swap(s,'product1','product2');
  assert.equal(s.images.product2,'a.png');assert.equal(s.sceneViews.product1,undefined);
  assert.deepEqual(s.sceneViews.product2,{ref:'a',zoom:2,x:.2,y:.1});
  assert.deepEqual(s.productTransforms.product2,{ref:'a',scale:2,x:0,y:0});
  context.PMAXProducts.swap(s,'product1','product2');assert.equal(s.sceneViews.product1.ref,'a');
});
test('snapshots round-trip LOGO shape, fill, normalized position and scene crop',async()=>{
  const original=project(),snapshot=await context.PMAXSnapshot.create(original,[]);
  const restored=context.PMAXSnapshot.restore(snapshot);
  assert.deepEqual(plain(restored.project),original);
  original.contexts[0].states.PMAX600x400.vendorFrame.editorPosition.zoom=5;
  assert.equal(restored.project.contexts[0].states.PMAX600x400.vendorFrame.editorPosition.zoom,1.08);
});
test('scene zoom accepts 25% but rejects values below it; older crop/plate snapshots still load',async()=>{
  const snapshot=await context.PMAXSnapshot.create(project(),[]);
  const minimum=structuredClone(snapshot);minimum.project.contexts[0].states.PMAX600x400.sceneViews.product1.zoom=.25;
  assert.equal(context.PMAXSnapshot.validate(minimum),true);
  for(const mutate of [s=>s.sceneViews.product1.zoom=.249,s=>s.sceneViews.product1.zoom=4,s=>s.sceneViews.product1.x=2,s=>s.vendorFrame.shape='portrait',s=>s.vendorFrame.editorPosition.zoom=0,s=>s.vendorFrame.plateColor='red']){
    const damaged=structuredClone(snapshot);mutate(damaged.project.contexts[0].states.PMAX600x400);
    assert.throws(()=>context.PMAXSnapshot.validate(damaged));
  }
  const legacy=structuredClone(snapshot),state=legacy.project.contexts[0].states.PMAX600x400;
  delete state.vendorFrame;delete state.sceneViews;state.vendorCrop={ref:'logo',x:.1,y:.1,width:.8,height:.8,basis:'auto'};state.vendorPlate={ref:'logo',color:'#ffffff'};
  assert.equal(context.PMAXSnapshot.validate(legacy),true);
});
test('first-entry chooser and tutorial cover podium and scene-editor workflows',()=>{
  assert.match(html,/id="startTutorial"/);
  assert.match(html,/if\(startScreen\.hidden\)openStart\(\{closable:contexts\.some/);
  assert.match(html,/id:"stage",title:"拿掉或加回舞台"/);
  assert.match(html,/toggleStage\(activeId,'left'\)/);
  assert.match(html,/示範縮到 25% 並拖曳取景/);
  assert.doesNotMatch(html,/\|\|!startScreen\.hidden\|\|document\.querySelector\('dialog\[open\]/);
});
