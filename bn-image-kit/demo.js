(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  let toastTimer,dragged;
  function toast(message,error=false){const el=$('toast');el.textContent=message;el.classList.toggle('error',error);el.style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.style.display='none',4500);}
  const stage=BNImageKit.create('#stage',{width:1000,height:650,backgroundColor:'#eae5dc'});
  window.demoStage=stage;
  const busy=new Set();
  function update(){
    const items=stage.getItems(),selected=items.find(p=>p.id===stage.selectedId);
    $('count').textContent=items.length+' 張';$('selection').textContent=selected?selected.name:'點選商品，開始調整';
    document.querySelectorAll('[data-selected]').forEach(b=>b.disabled=!selected||busy.has(selected.id));
    $('angle').value=selected?.meta?.rotate||0;
    $('undo').disabled=stage.undoStack.length<2||busy.size>0;$('redo').disabled=stage.redoStack.length===0||busy.size>0;
    $('items').replaceChildren();
    items.forEach((p,i)=>{
      const row=document.createElement('button');row.type='button';row.className='item'+(p.id===stage.selectedId?' selected':'');row.draggable=true;row.dataset.id=p.id;
      const image=document.createElement('img');image.src=p.src;image.alt='';const name=document.createElement('span');name.className='name';name.append(document.createTextNode(p.name));
      const info=document.createElement('small');info.textContent=`${Math.round(p.width)} × ${Math.round(p.height)} px · ${p.meta.rotate||0}°`;name.append(info);
      row.append(image,name);if(i===0){const tag=document.createElement('span');tag.className='badge';tag.textContent='主品';row.append(tag);}
      row.addEventListener('click',()=>stage.select(p.id));row.addEventListener('dragstart',e=>{dragged=p.id;e.dataTransfer.setData('text/plain',p.id);});
      row.addEventListener('dragover',e=>e.preventDefault());row.addEventListener('drop',e=>{e.preventDefault();if(dragged){stage.swap(dragged,p.id);dragged=null;}});
      $('items').append(row);
    });
    if(stage.background){$('bg-fit').value=stage.background.fit;$('bg-scale').value=stage.background.scale*100;$('bg-scale-label').textContent=Math.round(stage.background.scale*100)+'%';}
    document.querySelectorAll('[data-dir],#bg-fit,#bg-scale,#bg-clear').forEach(el=>el.disabled=!stage.background);
    if(stage.backgroundColor)$('bg-color').value=stage.backgroundColor;
  }
  stage.on('change',update);stage.on('select',update);stage.on('error',e=>toast(e.message,true));stage.on('busy',e=>{e.busy?busy.add(e.id):busy.delete(e.id);$('status').textContent=busy.size?'圖片處理中…':'本機處理 · 已就緒';update();});
  function bind(id,action){$(id).addEventListener('click',()=>Promise.resolve().then(action).catch(e=>toast(e.message,true)));}
  async function importFiles(files){$('status').textContent='匯入並裁邊、合成陰影中…';try{const result=await stage.addFiles(files,{shadow:$('auto-shadow').checked});if(result.added.length){stage.arrange();toast(`已匯入 ${result.added.length} 張圖片`);}if(result.errors.length)toast(result.errors.map(e=>`${e.name}：${e.error}`).join('；'),true);}finally{$('status').textContent='本機處理 · 已就緒';}}
  $('files').addEventListener('change',async event=>{await importFiles(event.target.files);event.target.value='';});
  $('drop').addEventListener('dragover',e=>{e.preventDefault();$('drop').classList.add('drag');});$('drop').addEventListener('dragleave',()=>$('drop').classList.remove('drag'));
  $('drop').addEventListener('drop',async e=>{e.preventDefault();$('drop').classList.remove('drag');await importFiles(e.dataTransfer.files);});
  bind('arrange',()=>stage.arrange());bind('edit',()=>stage.edit());bind('shadow',()=>stage.editShadow());bind('zoom-in',()=>stage.scaleSelected(1.1));bind('zoom-out',()=>stage.scaleSelected(1/1.1));
  bind('front',()=>stage.bringToFront());bind('back',()=>stage.sendToBack());bind('angle-apply',()=>stage.rotate(stage.selectedId,Number($('angle').value)));bind('reset',()=>stage.reset());bind('remove',()=>stage.remove());
  bind('undo',()=>stage.undo());bind('redo',()=>stage.redo());bind('download',()=>stage.download('image-kit-canvas.png'));bind('download-product',()=>stage.downloadProduct());
  bind('bg-upload',()=>$('bg-file').click());$('bg-file').addEventListener('change',async event=>{const file=event.target.files[0];if(file){try{await stage.setBackground(file);toast('背景已置中，預設原尺寸');}catch(e){toast(e.message,true);}}event.target.value='';});
  $('bg-color').addEventListener('change',()=>stage.setBackgroundColor($('bg-color').value));
  $('bg-fit').addEventListener('change',()=>{try{stage.adjustBackground({fit:$('bg-fit').value});}catch(e){toast(e.message,true);}});
  $('bg-scale').addEventListener('input',()=>{try{stage.adjustBackground({scale:Number($('bg-scale').value)/100});}catch(e){toast(e.message,true);}});
  document.querySelectorAll('[data-dir]').forEach(btn=>btn.addEventListener('click',()=>{if(!stage.background)return;const d={up:[0,-10],down:[0,10],left:[-10,0],right:[10,0]}[btn.dataset.dir];stage.adjustBackground({x:stage.background.x+d[0],y:stage.background.y+d[1]});}));
  bind('bg-clear',()=>stage.setBackground(null));
  bind('save',()=>BNImageKit.downloadBlob(new Blob([JSON.stringify(stage.toJSON())],{type:'application/json'}),'image-kit-state.json'));
  bind('restore',()=>$('state-file').click());$('state-file').addEventListener('change',async event=>{try{if(event.target.files[0]){await stage.restore(await event.target.files[0].text());toast('圖片與位置已還原');}}catch(e){toast(e.message,true);}event.target.value='';});
  async function samples(){const samples=window.BNImageKitSampleImages;if(stage.items.length){toast('示範會加到現有清單，可先刪除不需要的圖片。');}
    $('status').textContent='建立示範商品…';try{for(const sample of samples)await stage.add(sample.src,{name:sample.name,shadow:$('auto-shadow').checked});stage.arrange();stage.select(null);}finally{$('status').textContent='本機處理 · 已就緒';}}
  bind('samples',samples);update();samples().catch(e=>toast(e.message,true));
})();
