const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const chromePath=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&fs.existsSync(p));
const delay=ms=>new Promise(r=>setTimeout(r,ms));

async function browser(){
  const server=http.createServer((req,res)=>{
    try{
      let file=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
      if(file!==root&&!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
      if(fs.statSync(file).isDirectory())file=path.join(file,'index.html');
      const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'};
      res.setHeader('Content-Type',mime[path.extname(file).toLowerCase()]||'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    }catch{res.writeHead(404);res.end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const tempRoot=path.resolve(os.tmpdir()),profile=fs.mkdtempSync(path.join(tempRoot,'scr-shadow-test-'));
  const child=spawn(chromePath,['--headless=new','--remote-debugging-pipe','--user-data-dir='+profile,'--no-first-run','--disable-gpu','--disable-background-networking'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
  const exited=new Promise(r=>child.once('exit',r)),pending=new Map();let id=0,buffer='',session;
  child.stdio[4].on('data',chunk=>{
    buffer+=chunk.toString();let end;
    while((end=buffer.indexOf('\0'))>=0){
      const raw=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!raw)continue;
      const message=JSON.parse(raw),p=pending.get(message.id);
      if(p){clearTimeout(p.timer);pending.delete(message.id);message.error?p.reject(new Error(JSON.stringify(message.error))):p.resolve(message.result);}
    }
  });
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const requestId=++id,timer=setTimeout(()=>{pending.delete(requestId);reject(new Error('CDP timeout: '+method));},90000);
    pending.set(requestId,{resolve,reject,timer});child.stdio[3].write(JSON.stringify({id:requestId,method,params,...(sessionId?{sessionId}:{})})+'\0');
  });
  const evaluate=async expression=>{
    const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},session);
    if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));return result.result.value;
  };
  const close=async()=>{
    try{await send('Browser.close');}catch{child.kill();}
    child.stdio[3].end();await exited;await new Promise(r=>server.close(r));
    if(path.dirname(path.resolve(profile))===tempRoot&&path.basename(profile).startsWith('scr-shadow-test-')){
      try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch{}
    }
  };
  try{
    await send('Browser.getVersion');
    const target=await send('Target.createTarget',{url:'http://127.0.0.1:'+server.address().port});
    session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId;
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},session);
    for(let n=0;n<200;n++){if(await evaluate('!!(globalThis.PMAXShadowMask&&globalThis.PMAXBackgrounds&&globalThis.BNImageKit)'))break;await delay(50);}
    return {evaluate,send:(method,params)=>send(method,params,session),close};
  }catch(error){await close();throw error;}
}

async function inspectMasks(){
  const samples={
    '600x400':{leftTop:[205,328],leftSide:[205,360],rightTop:[400,295],rightSide:[450,325],floor:[250,395]},
    '1200x628':{leftTop:[739,460],leftSide:[740,506],rightTop:[994,374],rightSide:[1030,433],floor:[800,570]},
    '1080x1080':{leftTop:[358,907],leftSide:[360,980],rightTop:[750,775],rightSide:[840,860],floor:[700,1050]},
    '1200x1200':{leftTop:[394,1010],leftSide:[399,1090],rightTop:[838,858],rightSide:[940,950],floor:[820,1160]},
    '960x1200':{leftTop:[317,980],leftSide:[322,1048],rightTop:[671,860],rightSide:[760,945],floor:[700,1140]}
  };
  const failures=[];let variants=0,checks=0;
  for(const theme of ['all','mall'])for(const [size,points]of Object.entries(samples))for(const variant of ['both','left','right','empty']){
    const [width,height]=size.split('x').map(Number),layout={width,height};
    const off={left:variant==='right'||variant==='empty',right:variant==='left'||variant==='empty'};
    const surfaces=PMAXBackgrounds.shadowSurfaces(theme,layout,off);
    const file=PMAXBackgrounds.file(theme,layout,off),src='img/'+file.split('/').map(encodeURIComponent).join('/');
    const mask=await PMAXShadowMask.getMask(src,{width,height,surfaces}),ctx=mask.canvas.getContext('2d');
    if(mask.kind!=='surfaces')failures.push(theme+'/'+size+'/'+variant+': missing strict surface mask');
    const alpha=([x,y])=>ctx.getImageData(x,y,1,1).data[3];
    const expect=(label,point,value)=>{checks++;const actual=alpha(point);if(actual!==value)failures.push({theme,size,variant,label,point,actual,expected:value});};
    expect('floor',points.floor,255);
    if(!off.left){expect('left top',points.leftTop,255);expect('left side',points.leftSide,0);}
    if(!off.right){
      const top=variant==='right'&&size==='600x400'?[417,315]:variant==='right'&&size==='1200x628'?[995,390]:points.rightTop;
      const side=variant==='right'&&size==='600x400'?[450,350]:variant==='right'&&size==='1200x628'?[1030,450]:points.rightSide;
      expect('right top',top,255);expect('right side',side,0);
    }
    if(off.left)expect('floor after left removal',points.leftSide,255);
    if(size==='1080x1080'&&variant==='both')expect('front top overlaps rear face',[550,910],255);
    if(size==='600x400')expect('decorative white sphere is not floor',[5,160],0);
    const exported=document.createElement('canvas');exported.width=width;exported.height=height;
    const out=exported.getContext('2d');out.fillStyle='#000';out.fillRect(0,0,width,height);out.globalCompositeOperation='destination-in';out.drawImage(mask.canvas,0,0);
    if(!off.left){checks++;if(out.getImageData(...points.leftSide,1,1).data[3]!==0)failures.push('Export canvas retained a left side shadow');}
    exported.width=exported.height=0;variants++;
  }
  if(PMAXBackgrounds.shadowSurfaces('day',{width:600,height:400},{})!==null)failures.push('Day background must keep its existing behavior');
  return {variants,checks,failures};
}

test('authored shadow masks retain tops and floors, exclude vertical faces, and follow every background variant',{skip:!chromePath,timeout:180000},async()=>{
  const app=await browser();
  try{
    const result=await app.evaluate('('+inspectMasks.toString()+')()');
    assert.deepEqual(result.failures,[]);assert.equal(result.variants,40);console.log('Verified '+result.variants+' backgrounds with '+result.checks+' pixel checks.');
  }finally{await app.close();}
});

async function prepareLiveProduct(){
  window.__coverageCalls=0;
  PMAXShadowMask.coverage=async()=>{window.__coverageCalls++;return 0;};
  document.querySelector('#addTabBtn').click();
  document.querySelector('#startThemes button').click();
  const canvas=document.createElement('canvas');canvas.width=150;canvas.height=240;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#8caca2';ctx.fillRect(30,45,90,175);ctx.fillStyle='#425d55';ctx.fillRect(46,20,58,25);ctx.fillStyle='#f7f3e8';ctx.fillRect(40,110,70,55);
  const blob=await new Promise(r=>canvas.toBlob(r,'image/png')),transfer=new DataTransfer();transfer.items.add(new File([blob],'shadow-regression-product.png',{type:'image/png'}));
  const input=document.querySelector('#startFileInput');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#startDone').click();
}
async function inspectExport(){
  const samples={'PMAX600x400':[205,360],'PMAX1200x628':[740,506],'PMAX1080x1080':[360,980],'PMAX1200x1200':[399,1090],'PMAX960x1200':[322,1048]},results=[];
  for(const {id,blob}of window.__pngOutputs){
    const board=document.querySelector('.canvas-card[data-view="'+id+'"] .artboard'),bg=board.querySelector('.canvas-background');
    const bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0);const point=samples[id],output=Array.from(ctx.getImageData(...point,1,1).data);
    ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(bg,0,0,canvas.width,canvas.height);const background=Array.from(ctx.getImageData(...point,1,1).data);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    for(const image of board.querySelectorAll('.role-image[data-product-rendered]')){const css=getComputedStyle(image);ctx.drawImage(image,parseFloat(css.left),parseFloat(css.top),parseFloat(css.width),parseFloat(css.height));}
    const bodyAlpha=ctx.getImageData(...point,1,1).data[3];
    results.push({id,width:bitmap.width,height:bitmap.height,sideMatchesBackground:output.every((v,i)=>v===background[i]),bodyAlpha});bitmap.close();canvas.width=canvas.height=0;
  }
  return results;
}

test('live product previews and native PNG exports keep side clipping through linked stage removal and undo',{skip:!chromePath,timeout:180000},async()=>{
  const app=await browser();
  const waitFor=async expression=>{for(let n=0;n<300;n++){if(await app.evaluate(expression))return;await delay(50);}throw new Error('UI did not become ready: '+expression);};
  try{
    await waitFor("!!document.querySelector('#addTabBtn')&&!document.body.classList.contains('restoring-local')");
    await app.evaluate('('+prepareLiveProduct.toString()+')()');
    await waitFor("document.querySelectorAll('.product-shadow-image[data-shadow-masked=true]').length===5");
    assert.equal(await app.evaluate('window.__coverageCalls'),0,'Known geometry must not use the low-coverage fallback');
    assert.equal(await app.evaluate("document.querySelector('.product-shadow-image').pmaxMaskCanvas.getContext('2d').getImageData(205,360,1,1).data[3]"),0);
    await app.evaluate("document.querySelector('.stage-toggle[data-side=left]').click()");
    await waitFor("document.querySelectorAll('.product-shadow-image[data-shadow-masked=true]').length===5");
    assert.equal(await app.evaluate("document.querySelector('.product-shadow-image').pmaxMaskCanvas.getContext('2d').getImageData(205,360,1,1).data[3]"),255,'Removing the table restores floor shadows');
    await app.evaluate("document.querySelector('#undoBtn').click()");
    await waitFor("document.querySelectorAll('.product-shadow-image[data-shadow-masked=true]').length===5&&!document.querySelector('.stage-toggle[data-side=left]').classList.contains('off')");
    assert.equal(await app.evaluate("document.querySelector('.product-shadow-image').pmaxMaskCanvas.getContext('2d').getImageData(205,360,1,1).data[3]"),0,'Undo restores the table face exclusion');
    await app.evaluate(`window.__pngOutputs=[];window.__exportDone=false;
      const realClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(!this.download)return realClick.call(this);};
      PMAXExport.build=async options=>{for(const group of options.groups){await group.prepare();for(const id of group.ids){const result=await options.render(id);window.__pngOutputs.push({id,blob:result.blob});}}window.__exportDone=true;return {blob:new Blob([],{type:'application/zip'}),filename:'shadow-test.zip'};};
      document.querySelector('#downloadAllBtn').click();`);
    await waitFor('window.__exportDone');
    const exported=await app.evaluate('('+inspectExport.toString()+')()');assert.equal(exported.length,5);
    for(const item of exported){assert.equal(item.bodyAlpha,0,item.id+': side sample must not be covered by the product body');assert.equal(item.sideMatchesBackground,true,item.id+': exported side pixels changed');assert.equal(item.id,'PMAX'+item.width+'x'+item.height);}
    assert.equal(await app.evaluate('window.__coverageCalls'),0);
    console.log('Verified live product shadows, linked removal, undo, and five native-size exported PNGs.');
  }finally{await app.close();}
});

test('background picker switches every canvas in the current tab, including an independent canvas, as one undo step',{skip:!chromePath,timeout:180000},async()=>{
  const app=await browser();
  const waitFor=async expression=>{for(let n=0;n<300;n++){if(await app.evaluate(expression))return;await delay(50);}throw new Error('UI did not become ready: '+expression);};
  const sources=()=>app.evaluate("Array.from(document.querySelectorAll('.canvas-background'),image=>decodeURIComponent(image.src))");
  try{
    await waitFor("!!document.querySelector('#addTabBtn')&&!document.body.classList.contains('restoring-local')");
    await app.evaluate("document.querySelector('#addTabBtn').click();document.querySelector('#startThemes button').click();document.querySelector('#startDone').click()");
    await waitFor("document.querySelectorAll('.canvas-background').length===5&&document.querySelector('#startScreen').hidden");

    await app.evaluate("document.querySelectorAll('.layout-lock')[1].click()");
    await waitFor("document.querySelectorAll('.layout-lock')[1].getAttribute('aria-pressed')==='false'");
    await app.evaluate("document.querySelector('#backgroundPicker [data-theme=mall]').click()");
    await waitFor("Array.from(document.querySelectorAll('.canvas-background')).every(image=>decodeURIComponent(image.src).includes('/商城/'))");
    assert.equal((await sources()).length,5);
    assert.equal(await app.evaluate("document.querySelectorAll('.layout-lock')[1].getAttribute('aria-pressed')"),'false','Background switching must not relock an independent canvas');
    assert.equal(await app.evaluate("document.querySelector('#backgroundPicker [data-theme=mall]').getAttribute('aria-pressed')"),'true');

    await app.evaluate("document.querySelector('#undoBtn').click()");
    await waitFor("Array.from(document.querySelectorAll('.canvas-background')).every(image=>decodeURIComponent(image.src).includes('/全站/'))");
    assert.equal((await sources()).length,5,'One undo restores every canvas together');

    await app.evaluate("document.querySelector('#backgroundPicker [data-theme=day]').click()");
    await waitFor("Array.from(document.querySelectorAll('.canvas-background')).every(image=>decodeURIComponent(image.src).includes('/當日到貨/'))");
    assert.equal((await sources()).length,5);
    console.log('Verified all five canvases switch together across all, mall, and day backgrounds, including an independent canvas and undo.');
  }finally{await app.close();}
});

test('first-entry tutorial temporarily replaces the chooser with realistic canvases and restores it on close',{skip:!chromePath,timeout:180000},async()=>{
  const app=await browser();
  const waitFor=async expression=>{for(let n=0;n<600;n++){if(await app.evaluate(expression))return;await delay(50);}throw new Error('UI did not become ready: '+expression);};
  try{
    await waitFor("!document.body.classList.contains('restoring-local')&&!document.querySelector('#startScreen').hidden");
    assert.equal(await app.evaluate("document.querySelector('.start-pane:not([hidden]) h2').textContent"),'選擇背景');
    await app.evaluate("document.querySelector('#startTutorial').click()");
    await waitFor("document.querySelector('#pmax-tutorial-root')?.dataset.live==='true'&&!document.querySelector('#pmax-tutorial-root').hidden");
    await waitFor("document.querySelectorAll('[data-canvas-product-role]').length>=3");
    assert.equal(await app.evaluate("document.querySelector('#startScreen').hidden"),true,'Chooser must not cover the live tutorial');
    assert.equal(await app.evaluate("new Set(Array.from(document.querySelectorAll('[data-canvas-product-role]'),node=>node.dataset.canvasProductRole)).size>=3"),true,'Tutorial canvas must contain three realistic products');
    assert.match(await app.evaluate("document.querySelector('#pmt-title').textContent"),/新增版位/);

    await app.evaluate(`(()=>{const select=document.querySelector('.pmt-jump'),option=Array.from(select.options).find(item=>item.textContent.includes('拿掉或加回舞台'));select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await waitFor("document.querySelector('#pmt-title').textContent==='拿掉或加回舞台'");
    assert.equal(await app.evaluate("document.querySelectorAll('.stage-toggle').length>=2"),true);

    await app.evaluate(`(()=>{const select=document.querySelector('.pmt-jump'),option=Array.from(select.options).find(item=>item.textContent.includes('商品圖、情境圖'));select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await waitFor("document.querySelector('#pmt-title').textContent.includes('調整情境圖')");
    assert.match(await app.evaluate("document.querySelector('#pmt-body').textContent"),/25%～300%/);
    await app.evaluate("document.querySelector('.pmt-close').click()");
    await waitFor("document.querySelector('#pmax-tutorial-root').hidden&&!document.querySelector('#startScreen').hidden");
    assert.equal(await app.evaluate("document.querySelector('.start-pane:not([hidden]) h2').textContent"),'選擇背景');
    assert.equal(await app.evaluate("document.querySelector('.topbar').inert&&document.querySelector('.workspace').inert"),true,'Restored chooser must remain modal');
    console.log('Verified first-entry chooser, realistic tutorial products, podium and scene-editor chapters, and modal restoration.');
  }finally{await app.close();}
});

test('scene editor minus control reaches and persists the new 25% minimum',{skip:!chromePath,timeout:180000},async()=>{
  const app=await browser();
  const waitFor=async expression=>{for(let n=0;n<600;n++){if(await app.evaluate(expression))return;await delay(50);}throw new Error('UI did not become ready: '+expression);};
  try{
    await waitFor("!document.body.classList.contains('restoring-local')&&!document.querySelector('#startScreen').hidden");
    await app.evaluate('('+prepareLiveProduct.toString()+')()');
    await waitFor("document.querySelectorAll('[data-product-mode=scene]').length>0&&document.querySelector('#startScreen').hidden");
    await app.evaluate("document.querySelector('[data-product-mode=scene]').click()");
    await waitFor("document.querySelector('[data-product-action=scene-edit]')&&!document.querySelector('[data-product-action=scene-edit]').hidden");
    await app.evaluate("document.querySelector('[data-product-action=scene-edit]').click()");
    await waitFor("document.querySelector('#pmax-scene-editor')?.open");
    await app.evaluate("for(let i=0;i<30;i++)document.querySelector('#pmax-scene-editor [data-action=smaller]').click()");
    await waitFor("document.querySelector('#pmax-scene-editor output').textContent==='25%'");
    assert.equal(await app.evaluate("document.querySelector('#pmax-scene-editor output').textContent"),'25%');
    assert.equal(await app.evaluate("document.querySelector('#pmax-scene-editor [data-action=smaller]').disabled"),true);
    await app.evaluate("document.querySelector('#pmax-scene-editor [data-action=confirm]').click()");
    await waitFor("!document.querySelector('#pmax-scene-editor')&&document.querySelector('[data-product-action=scene-edit]')&&!document.querySelector('[data-product-action=scene-edit]').disabled");
    await app.evaluate("document.querySelector('[data-product-action=scene-edit]').click()");
    await waitFor("document.querySelector('#pmax-scene-editor')?.open&&document.querySelector('#pmax-scene-editor output').textContent==='25%'");
    await app.evaluate("document.querySelector('#pmax-scene-editor [data-action=cancel]').click()");
    console.log('Verified scene editor reaches, disables at, and persists the 25% minimum.');
  }finally{await app.close();}
});
