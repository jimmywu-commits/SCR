/* BN Image Kit 1.0.0 — extracted image pipeline + independent canvas adapter.
 * Sources: bn-editor-plugin.js / layout-runtime.js (2026-10-29).
 * No Shopee layout, font, spreadsheet, sidebar, or parent-window dependency.
 */
(function(global){
  'use strict';
  if(global.BNImageKit) return;
  const internal=global.__BN_IMAGE_KIT_INTERNALS__;
  if(!internal?.groundShadow || !internal.pixelEditor) throw new Error('請使用 dist/bn-image-kit.js 載入完整套件。');
  const GS=internal.groundShadow;
  const VERSION='1.0.0';
  const decoders=new Map();
  const copy=value=>JSON.parse(JSON.stringify(value));
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const finite=(v,fallback=0)=>Number.isFinite(Number(v))?Number(v):fallback;
  let serial=0;
  const uid=()=>`image-${Date.now().toString(36)}-${++serial}`;
  const canvas=(w,h)=>Object.assign(document.createElement('canvas'),{width:Math.max(1,Math.ceil(w)),height:Math.max(1,Math.ceil(h))});

  function loadImage(src){
    return new Promise((resolve,reject)=>{
      const image=new Image();
      image.onload=()=>resolve(image);
      image.onerror=()=>reject(new Error('無法讀取圖片；遠端網址需允許 CORS，請改用本機圖片確認。'));
      if(/^https?:/i.test(src)) image.crossOrigin='anonymous';
      image.src=src;
    });
  }
  function readBlob(blob){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(new Error('檔案讀取失敗'));
      reader.readAsDataURL(blob);
    });
  }
  async function readSource(input){
    if(input instanceof Blob){
      const extension=(input.name||'').split('.').pop().toLowerCase();
      if(decoders.has(extension)) return readSource(await decoders.get(extension)(input));
      if(extension==='psd' || extension==='psb') throw new Error('這份原始商品模組未含 PSD 解碼器。請轉成 PNG／WebP，或先用 registerDecoder() 接上專案核准的解碼器。');
      return readBlob(input);
    }
    if(typeof input==='string' && input) return input;
    if(input instanceof HTMLCanvasElement) return input.toDataURL('image/png');
    if(input instanceof HTMLImageElement) return input.currentSrc||input.src;
    throw new TypeError('請傳入 File、Blob、圖片網址、data URL、img 或 canvas。');
  }

  /* Extracted from autoTrim(): corner-background comparison + visible-pixel bounds.
   * Adaptations: transparent white subjects use alpha only; scan thumbnails do
   * not reduce output resolution; mixed corners leave opaque photographs intact.
   * This crops the border, and does not erase the remaining white background.
   */
  async function trim(input,options={}){
    const src=await readSource(input),img=await loadImage(src);
    const nw=img.naturalWidth,nh=img.naturalHeight;
    const maxPixels=finite(options.maxPixels,24000000);
    if(nw*nh>maxPixels) throw new Error(`圖片超過 ${Math.round(maxPixels/1000000)} 百萬像素，請先縮小，或調整 maxPixels。`);
    if(options.enabled===false) return {src,width:nw,height:nh,ratio:nw/nh,trimmed:false,box:{x:0,y:0,w:nw,h:nh},reason:'disabled'};
    const scanScale=Math.min(1,Math.max(32,finite(options.scanMax,1200))/Math.max(nw,nh));
    const scan=canvas(Math.round(nw*scanScale),Math.round(nh*scanScale));
    const cx=scan.getContext('2d',{willReadFrequently:true});cx.drawImage(img,0,0,scan.width,scan.height);
    const w=scan.width,h=scan.height,d=cx.getImageData(0,0,w,h).data;
    const aTh=clamp(finite(options.alphaThreshold,18),0,254);
    const corners=[0,(w-1)*4,(h-1)*w*4,(w*h-1)*4].map(i=>[d[i],d[i+1],d[i+2],d[i+3]]);
    let transparent=0;for(let i=3;i<d.length;i+=4) if(d[i]<=aTh) transparent++;
    const alphaMode=options.mode==='alpha'||(options.mode!=='background' && transparent>Math.max(2,w*h*.001));
    const opaqueCorners=corners.filter(p=>p[3]>200);
    const bg=[0,1,2].map(k=>opaqueCorners.reduce((a,p)=>a+p[k],0)/Math.max(1,opaqueCorners.length));
    const spread=Math.max(...opaqueCorners.map(p=>p.slice(0,3).reduce((sum,v,k)=>sum+Math.abs(v-bg[k]),0)),0);
    const tolerance=Math.max(0,finite(options.tolerance,46));
    let x0=w,y0=h,x1=-1,y1=-1;
    if(!alphaMode && (opaqueCorners.length<4 || spread>Math.max(65,tolerance*1.5))){
      return {src,width:nw,height:nh,ratio:nw/nh,trimmed:false,box:{x:0,y:0,w:nw,h:nh},reason:'mixed-background'};
    }
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4;
      const delta=Math.abs(d[i]-bg[0])+Math.abs(d[i+1]-bg[1])+Math.abs(d[i+2]-bg[2]);
      const visible=d[i+3]>aTh && (alphaMode||d[i+3]<245||delta>tolerance);
      if(visible){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
    }
    if(x1<0) return {src,width:nw,height:nh,ratio:nw/nh,trimmed:false,box:{x:0,y:0,w:nw,h:nh},reason:'empty-or-uniform'};
    const pad=Math.round(Math.max(nw,nh)*clamp(finite(options.padRatio,.015),0,.4));
    const x=Math.max(0,Math.floor(x0*nw/w)-pad),y=Math.max(0,Math.floor(y0*nh/h)-pad);
    const right=Math.min(nw,Math.ceil((x1+1)*nw/w)+pad),bottom=Math.min(nh,Math.ceil((y1+1)*nh/h)+pad);
    const box={x,y,w:right-x,h:bottom-y};
    if(box.w*box.h<nw*nh*.001) return {src,width:nw,height:nh,ratio:nw/nh,trimmed:false,box:{x:0,y:0,w:nw,h:nh},reason:'too-small'};
    const trimmed=box.w!==nw||box.h!==nh;
    const out=canvas(box.w,box.h);out.getContext('2d').drawImage(img,x,y,box.w,box.h,0,0,box.w,box.h);
    return {src:out.toDataURL('image/png'),width:box.w,height:box.h,ratio:box.w/box.h,trimmed,box,reason:alphaMode?'alpha':'background'};
  }

  function shadowConfig(value,fallback=true){
    if(value===false) return GS.normalize({enabled:false});
    return GS.normalize(Object.assign({},GS.DEFAULT,value&&typeof value==='object'?value:{},{enabled:value&&typeof value==='object'?value.enabled!==false:fallback}));
  }
  async function render(product,changes={}){
    const p=copy(product);
    p.meta=p.meta||{};
    p.baseSrc=changes.baseSrc||p.baseSrc||p.meta.baseSrc||p.src;
    if(changes.rotate!==undefined) p.meta.rotate=GS.normalizeRotate(changes.rotate);
    const cfg=changes.shadow!==undefined?shadowConfig(changes.shadow):shadowConfig(p.meta.groundShadow,p.kind==='product');
    await GS.applyToProduct(p,cfg);
    const img=await loadImage(p.src);p.width=img.naturalWidth;p.height=img.naturalHeight;
    return p;
  }
  async function process(input,options={}){
    const originalSrc=await readSource(input);
    const t=await trim(originalSrc,Object.assign({},options.trim||{},{enabled:options.trim!==false&&options.trim?.enabled!==false,maxPixels:options.maxPixels??24000000}));
    const kind=options.kind||'product';
    const p={id:options.id||uid(),kind,name:options.name||input?.name||'圖片',originalSrc,baseSrc:t.src,src:t.src,ratio:t.ratio,width:t.width,height:t.height,
      meta:{rotate:GS.normalizeRotate(options.rotate||0),groundShadow:shadowConfig(options.shadow,kind==='product'),trim:{box:t.box,trimmed:t.trimmed,reason:t.reason}}};
    return render(p);
  }

  let modalQueue=Promise.resolve(),activeModalOwner=null;
  function withModal(job,owner){const next=modalQueue.catch(()=>{}).then(async()=>{if(owner?.destroyed)return null;activeModalOwner=owner;try{return await job();}finally{if(activeModalOwner===owner)activeModalOwner=null;}});modalQueue=next;return next;}
  function editShadow(product,owner){
    return withModal(()=>new Promise((resolve,reject)=>{
      const draft=copy(product);
      GS.openEditor(draft,async()=>{
        try{const img=await loadImage(draft.src);draft.width=img.naturalWidth;draft.height=img.naturalHeight;resolve(draft);}catch(e){reject(e);}
      },accepted=>{if(!accepted)resolve(null);});
    }),owner);
  }
  function editPixels(product,owner){
    return withModal(()=>new Promise((resolve,reject)=>{
      internal.pixelEditor.open(product.baseSrc||product.src,{
        onCancel:()=>resolve(null),onError:reject,
        onApply:async result=>{
          try{
            const draft=await render(product,{baseSrc:result.src});
            if(result.requestShadow){
              GS.openEditor(draft,async()=>{try{const i=await loadImage(draft.src);draft.width=i.naturalWidth;draft.height=i.naturalHeight;resolve(draft);}catch(e){reject(e);}},ok=>{if(!ok)resolve(draft);});
            }else resolve(draft);
          }catch(error){reject(error);}
        }
      });
    }),owner);
  }

  const style=document.createElement('style');style.id='bn-image-kit-style';
  style.textContent=`
  .bnik-host{position:relative;width:100%;isolation:isolate;outline:none;}
  .bnik-surface{position:absolute;left:0;top:0;transform-origin:0 0;overflow:hidden;background:#eee9df;touch-action:none;user-select:none;}
  .bnik-background{position:absolute;pointer-events:none;max-width:none!important;max-height:none!important;}
  .bnik-item{position:absolute;box-sizing:border-box;cursor:grab;touch-action:none;outline:1px solid transparent;overflow:visible;}
  .bnik-item[data-selected=true]{outline-color:#2563eb;}
  .bnik-item>img{position:absolute;pointer-events:none;user-select:none;max-width:none!important;max-height:none!important;}
  .bnik-control{position:absolute!important;z-index:2;display:none;box-sizing:border-box!important;}
  .bnik-item[data-selected=true]>.bnik-control{display:block;}
  .bnik-corner{width:14px;height:14px;border:2px solid #fff!important;background:#2563eb!important;border-radius:50%;padding:0!important;min-width:0!important;min-height:0!important;box-shadow:0 1px 4px #0003;}
  .bnik-corner[data-corner=nw]{left:-7px;top:-7px;cursor:nwse-resize;}.bnik-corner[data-corner=ne]{right:-7px;top:-7px;cursor:nesw-resize;}
  .bnik-corner[data-corner=sw]{left:-7px;bottom:-7px;cursor:nesw-resize;}.bnik-corner[data-corner=se]{right:-7px;bottom:-7px;cursor:nwse-resize;}
  .bnik-rotate{left:50%;top:-38px;transform:translateX(-50%);width:24px;height:24px;padding:0!important;min-width:0!important;min-height:0!important;background:white!important;color:#2563eb!important;border:2px solid #2563eb!important;border-radius:50%;font:bold 17px/20px sans-serif!important;cursor:crosshair;}
  .bnik-rotate:after{content:'';position:absolute;width:1px;height:13px;background:#2563eb;left:10px;top:22px;}
  .bnik-angle{left:50%;top:-65px;transform:translateX(-50%);background:#172133;color:#fff;padding:3px 7px;border-radius:5px;font:12px sans-serif;white-space:nowrap;pointer-events:none;}
  .bnik-item[data-busy=true]{cursor:progress;}.bnik-item[data-busy=true]>.bnik-control{pointer-events:none;}
  `;document.head.appendChild(style);

  class Stage extends EventTarget{
    constructor(container,options={}){
      super();this.host=typeof container==='string'?document.querySelector(container):container;
      if(!this.host)throw new Error('找不到圖片畫布容器');
      if(this.host.dataset.bnImageKitMounted)throw new Error('此容器已建立畫布，請先呼叫 destroy()。');
      this.options=Object.assign({width:1000,height:650,autoShadow:true,maxItems:50,historyLimit:20},options);
      this.width=clamp(finite(this.options.width,1000),1,8192);this.height=clamp(finite(this.options.height,650),1,8192);
      if(this.width*this.height>24000000)throw new Error('畫布面積超過 24 百萬像素');
      this.items=[];this.nodes=new Map();this.selectedId=null;this.background=null;this.backgroundImage=null;
      this.backgroundColor=options.backgroundColor??'#eee9df';this.queue=Promise.resolve();this.destroyed=false;this.busyIds=new Set();
      this.undoStack=[];this.redoStack=[];this.backgroundSeq=0;this.loadSeq=0;this.focusBeforeModal=null;
      this.originalHost={className:this.host.className,style:this.host.getAttribute('style'),tabindex:this.host.getAttribute('tabindex'),role:this.host.getAttribute('role'),aria:this.host.getAttribute('aria-label')};
      this.savedChildren=document.createDocumentFragment();while(this.host.firstChild)this.savedChildren.append(this.host.firstChild);
      this.host.classList.add('bnik-host');this.host.dataset.bnImageKitMounted='true';this.host.tabIndex=0;
      this.host.setAttribute('role','group');this.host.setAttribute('aria-label',options.label||'圖片編輯畫布');
      this.host.style.aspectRatio=`${this.width}/${this.height}`;
      this.surface=document.createElement('div');this.surface.className='bnik-surface';this.surface.style.width=this.width+'px';this.surface.style.height=this.height+'px';
      this.host.append(this.surface);
      this.abort=new AbortController();const eventOptions={signal:this.abort.signal};
      this.surface.addEventListener('pointerdown',event=>this._down(event),eventOptions);
      window.addEventListener('pointermove',event=>this._move(event),eventOptions);
      window.addEventListener('pointerup',event=>this._up(event),eventOptions);
      window.addEventListener('pointercancel',event=>this._cancelGesture(event),eventOptions);
      this.surface.addEventListener('wheel',event=>{const node=event.target.closest('.bnik-item');if(!node)return;event.preventDefault();this.select(node.dataset.id);if(!this.busyIds.has(node.dataset.id))this.scaleSelected(event.deltaY<0?1.08:1/1.08);},{passive:false,signal:this.abort.signal});
      this.surface.addEventListener('dblclick',event=>{const box=event.target.closest('.bnik-item');if(!box)return;if(event.target.closest('[data-rotate]'))this.rotate(box.dataset.id,0).catch(e=>this._error(e));else this.edit(box.dataset.id).catch(e=>this._error(e));},eventOptions);
      this.host.addEventListener('keydown',event=>this._key(event),eventOptions);
      this.resizeObserver=new ResizeObserver(()=>this._fit());this.resizeObserver.observe(this.host);this._fit();this._paint();
      this._record();if(typeof options.onChange==='function')this.on('change',options.onChange);
    }
    on(name,callback){const fn=event=>callback(event.detail);this.addEventListener(name,fn);return()=>this.removeEventListener(name,fn);}
    _emit(type,detail){if(!this.destroyed)this.dispatchEvent(new CustomEvent(type,{detail}));}
    _error(error){this._emit('error',{message:error.message,error});}
    _assert(){if(this.destroyed)throw new Error('此畫布已銷毀');}
    _task(job){this._assert();const next=this.queue.then(()=>{this._assert();return job();});this.queue=next.catch(()=>{});return next;}
    whenIdle(){return this.queue;}
    _fit(){if(this.destroyed)return;const scale=this.host.clientWidth/this.width;this.surface.style.transform=`scale(${scale})`;this.host.style.height=this.height*scale+'px';}
    _point(event){const r=this.surface.getBoundingClientRect();return {x:(event.clientX-r.left)*this.width/r.width,y:(event.clientY-r.top)*this.height/r.height};}
    _item(id=this.selectedId){const item=this.items.find(p=>p.id===id);if(!item)throw new Error('請先點選圖片');return item;}
    _rect(p){return p.meta?.productRect||{x:0,y:0,w:p.width,h:p.height};}
    _record(){const state=JSON.stringify(this.toJSON());if(this.undoStack.at(-1)!==state){this.undoStack.push(state);if(this.undoStack.length>this.options.historyLimit+1)this.undoStack.shift();}this.redoStack=[];}
    _change(type,id,history=true){if(this.destroyed)return;this._paint();if(history)this._record();this._emit('change',{type,id,selectedId:this.selectedId,items:this.getItems()});}
    getItems(){return copy(this.items);}
    getProduct(id=this.selectedId){return copy(this._item(id));}
    getLayout(id=this.selectedId){return copy(this._item(id).layout);}
    select(id){this._assert();this.selectedId=this.items.some(p=>p.id===id)?id:null;for(const [key,node]of this.nodes)node.dataset.selected=String(key===this.selectedId);this._emit('select',{id:this.selectedId,product:this.selectedId?this.getProduct():null});}
    async add(input,options={}){
      return this._task(async()=>{
        if(this.items.length>=this.options.maxItems)throw new Error(`最多 ${this.options.maxItems} 張圖片`);
        const kind=options.kind||'product';const shadow=options.shadow??(kind==='product'?this.options.autoShadow:false);
        const p=await process(input,Object.assign({},options,{shadow,kind}));this._assert();
        if(this.items.some(x=>x.id===p.id))throw new Error('圖片 ID 重複');
        const pr=this._rect(p),s=Math.min(this.width*.28/pr.w,this.height*.55/pr.h);
        p.layout={x:this.width/2+this.items.length*18,y:this.height*.58,w:pr.w*s,h:pr.h*s};
        if(options.layout)p.layout=Object.assign(p.layout,options.layout);
        this.items.push(p);this.selectedId=p.id;this._change('add',p.id);return copy(p);
      });
    }
    async addFiles(files,options={}){const added=[],errors=[];for(const file of Array.from(files)){try{added.push(await this.add(file,options));}catch(error){errors.push({name:file.name,error:error.message});this._error(error);}}return {added,errors};}
    arrange(){this._assert();const n=this.items.length;if(!n)return;const bottom=this.height*.86;
      this.items.forEach((p,i)=>{const r=this._rect(p),ratio=i===0?1:i===1?.85:.72;const s=Math.min(this.width*.25/r.w,this.height*.62/r.h)*ratio;
        const x=n===1?this.width/2:n===2?(i===0?.6:.3)*this.width:i===0?this.width/2:i===1?this.width*.28:i===2?this.width*.73:this.width*(i+.5)/n;
        p.layout={x,y:bottom-r.h*s/2,w:r.w*s,h:r.h*s};});this._change('arrange');}
    swap(idA,idB){this._assert();const a=this.items.findIndex(p=>p.id===idA),b=this.items.findIndex(p=>p.id===idB);if(a<0||b<0||a===b)return;[this.items[a],this.items[b]]=[this.items[b],this.items[a]];this.arrange();}
    remove(id=this.selectedId){this._assert();if(this.busyIds.has(id))throw new Error('圖片處理中，請稍候');this.items=this.items.filter(p=>p.id!==id);if(this.selectedId===id)this.selectedId=null;this._change('remove',id);}
    setLayout(id,layout){this._assert();const p=this._item(id);for(const k of ['x','y','w','h'])if(layout[k]!==undefined)p.layout[k]=finite(layout[k],p.layout[k]);p.layout.w=clamp(p.layout.w,8,32768);p.layout.h=clamp(p.layout.h,8,32768);this._change('layout',id);}
    moveSelected(dx,dy){const p=this._item();this.setLayout(p.id,{x:p.layout.x+finite(dx),y:p.layout.y+finite(dy)});}
    scaleSelected(factor){const p=this._item();const next=clamp(finite(factor,1),.1,10);this.setLayout(p.id,{w:p.layout.w*next,h:p.layout.h*next});}
    bringToFront(id=this.selectedId){const p=this._item(id);this.items=this.items.filter(x=>x.id!==id);this.items.push(p);this._change('layer',id);}
    sendToBack(id=this.selectedId){const p=this._item(id);this.items=this.items.filter(x=>x.id!==id);this.items.unshift(p);this._change('layer',id);}
    _replace(id,next,preservePixelScale=false){
      const p=this._item(id),layout=copy(p.layout);
      if(preservePixelScale){const r=this._rect(p),nr=this._rect(next),s=Math.min(layout.w/r.w,layout.h/r.h);layout.w=nr.w*s;layout.h=nr.h*s;}
      Object.assign(p,next,{layout});this._change('image',id);return copy(p);
    }
    _busy(id,value){value?this.busyIds.add(id):this.busyIds.delete(id);const node=this.nodes.get(id);if(node)node.dataset.busy=String(value);this._emit('busy',{id,busy:value});}
    async rotate(id,angle){return this._task(async()=>{const p=this._item(id);this._busy(id,true);try{const next=await render(p,{rotate:angle});this._assert();return this._replace(id,next,true);}finally{this._busy(id,false);}});}
    async setShadow(id,config){return this._task(async()=>{const p=this._item(id);this._busy(id,true);try{return this._replace(id,await render(p,{shadow:config}));}finally{this._busy(id,false);}});}
    async edit(id=this.selectedId){return this._task(async()=>{const p=this._item(id);this._busy(id,true);try{const next=await editPixels(p,this);this._assert();if(next)return this._replace(id,next);return null;}finally{this._busy(id,false);}});}
    async editShadow(id=this.selectedId){return this._task(async()=>{const p=this._item(id);this._busy(id,true);try{const next=await editShadow(p,this);this._assert();if(next)return this._replace(id,next);return null;}finally{this._busy(id,false);}});}
    async reset(id=this.selectedId){return this._task(async()=>{const p=this._item(id);const next=await process(p.originalSrc,{id:p.id,name:p.name,kind:p.kind,shadow:this.options.autoShadow&&p.kind==='product'});return this._replace(id,next);});}
    async setBackground(input,options={}){
      return this._task(async()=>{
        if(!input){this.background=null;this.backgroundImage=null;this._change('background');return;}
        const src=await readSource(input),img=await loadImage(src);this._assert();
        this.background={src,width:img.naturalWidth,height:img.naturalHeight,fit:'natural',scale:1,x:0,y:0,...options};this.backgroundImage=img;this._change('background');
      });
    }
    adjustBackground(changes={}){this._assert();if(!this.background)throw new Error('請先上傳背景圖');Object.assign(this.background,changes);this.background.scale=clamp(finite(this.background.scale,1),.05,10);this.background.x=finite(this.background.x);this.background.y=finite(this.background.y);this._change('background');}
    setBackgroundColor(color){if(color!==null && !CSS.supports('color',color))throw new Error('背景色格式不正確');this.backgroundColor=color;this._change('background-color');}
    _backgroundRect(){const bg=this.background;if(!bg)return null;let s=bg.scale;
      if(bg.fit==='cover')s*=Math.max(this.width/bg.width,this.height/bg.height);else if(bg.fit==='contain')s*=Math.min(this.width/bg.width,this.height/bg.height);
      const w=bg.width*s,h=bg.height*s;return {x:this.width/2+bg.x-w/2,y:this.height/2+bg.y-h/2,w,h};}
    _paint(){
      if(this.destroyed)return;this.surface.style.backgroundColor=this.backgroundColor||'transparent';
      let bg=this.surface.querySelector('.bnik-background');
      if(this.background){if(!bg){bg=document.createElement('img');bg.className='bnik-background';bg.alt='';this.surface.prepend(bg);}if(bg.getAttribute('src')!==this.background.src)bg.src=this.background.src;
        const r=this._backgroundRect();Object.assign(bg.style,{left:r.x+'px',top:r.y+'px',width:r.w+'px',height:r.h+'px'});
      }else bg?.remove();
      const keep=new Set(this.items.map(p=>p.id));for(const [id,node]of this.nodes)if(!keep.has(id)){node.remove();this.nodes.delete(id);}
      this.items.forEach((p,index)=>{
        let node=this.nodes.get(p.id);
        if(!node){node=document.createElement('div');node.className='bnik-item';node.dataset.id=p.id;
          const image=document.createElement('img');image.draggable=false;node.append(image);
          for(const corner of ['nw','ne','sw','se']){const control=document.createElement('button');control.type='button';control.className='bnik-control bnik-corner';control.dataset.corner=corner;control.setAttribute('aria-label','等比例縮放圖片 '+corner);node.append(control);}
          const rotate=document.createElement('button');rotate.type='button';rotate.className='bnik-control bnik-rotate';rotate.dataset.rotate='true';rotate.textContent='↻';rotate.title='拖曳旋轉；Shift 每 15°；雙擊歸零';rotate.setAttribute('aria-label','旋轉圖片');node.append(rotate);
          const badge=document.createElement('span');badge.className='bnik-control bnik-angle';node.append(badge);
          this.surface.append(node);this.nodes.set(p.id,node);
        }
        node.dataset.selected=String(p.id===this.selectedId);node.dataset.busy=String(this.busyIds.has(p.id));
        const l=p.layout,r=this._rect(p),s=Math.min(l.w/r.w,l.h/r.h),image=node.firstElementChild;
        Object.assign(node.style,{left:(l.x-l.w/2)+'px',top:(l.y-l.h/2)+'px',width:l.w+'px',height:l.h+'px',zIndex:String(index+2)});
        if(image.getAttribute('src')!==p.src)image.src=p.src;image.alt=p.name;
        Object.assign(image.style,{width:p.width*s+'px',height:p.height*s+'px',left:((l.w-r.w*s)/2-r.x*s)+'px',top:((l.h-r.h*s)/2-r.y*s)+'px',transform:''});
        node.querySelector('.bnik-angle').textContent=`${p.meta.rotate||0}°`;
      });
    }
    _down(event){
      if(event.button!==0)return;this.host.focus({preventScroll:true});const node=event.target.closest('.bnik-item');
      if(!node){this.select(null);return;}this.select(node.dataset.id);if(this.busyIds.has(node.dataset.id))return;
      event.preventDefault();const p=this._item(node.dataset.id),point=this._point(event);
      const corner=event.target.dataset.corner,rotate=!!event.target.closest('[data-rotate]');
      this.gesture={id:p.id,pointerId:event.pointerId,point,layout:copy(p.layout),corner,type:rotate?'rotate':corner?'resize':'move',angle:p.meta.rotate||0,delta:0,changed:false};
      this.gesture.startAngle=Math.atan2(point.y-p.layout.y,point.x-p.layout.x);
      node.setPointerCapture?.(event.pointerId);
    }
    _move(event){
      const g=this.gesture;if(!g||g.pointerId!==event.pointerId||this.destroyed)return;
      const p=this._item(g.id),at=this._point(event),dx=at.x-g.point.x,dy=at.y-g.point.y,b=g.layout;
      if(Math.abs(dx)+Math.abs(dy)<.1)return;g.changed=true;
      if(g.type==='move'){p.layout.x=b.x+dx;p.layout.y=b.y+dy;this._paint();}
      if(g.type==='resize'){
        const sx=g.corner.includes('w')?-1:1,sy=g.corner.includes('n')?-1:1;
        const factor=clamp(1+(sx*dx*b.w+sy*dy*b.h)/(b.w*b.w+b.h*b.h),Math.max(8/b.w,8/b.h),20);
        const w=b.w*factor,h=b.h*factor;p.layout={x:b.x+sx*(w-b.w)/2,y:b.y+sy*(h-b.h)/2,w,h};this._paint();
      }
      if(g.type==='rotate'){
        let angle=g.angle+(Math.atan2(at.y-b.y,at.x-b.x)-g.startAngle)*180/Math.PI;
        angle=GS.normalizeRotate(angle);if(event.shiftKey)angle=Math.round(angle/15)*15;else if(Math.abs(angle-Math.round(angle/90)*90)<3)angle=Math.round(angle/90)*90;
        g.delta=GS.normalizeRotate(angle-g.angle);const image=this.nodes.get(g.id).firstElementChild;
        image.style.transformOrigin=(b.w/2-parseFloat(image.style.left))+'px '+(b.h/2-parseFloat(image.style.top))+'px';image.style.transform=`rotate(${g.delta}deg)`;
        this.nodes.get(g.id).querySelector('.bnik-angle').textContent=GS.normalizeRotate(angle)+'°';
      }
    }
    _up(event){const g=this.gesture;if(!g||event.pointerId!==g.pointerId)return;this.gesture=null;
      if(!g.changed){this._paint();return;}
      if(g.type==='rotate'){this.rotate(g.id,g.angle+g.delta).catch(e=>{this._paint();this._error(e);});}else this._change('layout',g.id);
    }
    _cancelGesture(event){const g=this.gesture;if(!g||event.pointerId!==g.pointerId)return;this.gesture=null;const p=this.items.find(x=>x.id===g.id);if(p)p.layout=g.layout;this._paint();}
    _key(event){if(event.target.matches('input,textarea,select,button')||event.target.isContentEditable)return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'){event.preventDefault();(event.shiftKey?this.redo():this.undo()).catch(e=>this._error(e));return;}
      if(event.key==='Escape'){this.select(null);return;}if(!this.selectedId||this.busyIds.has(this.selectedId))return;
      const arrows={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      if(arrows[event.key]){event.preventDefault();const [x,y]=arrows[event.key],step=event.shiftKey?10:1;this.moveSelected(x*step,y*step);}
      if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();this.remove();}
    }
    toJSON(){return {type:'bn-image-kit',version:VERSION,width:this.width,height:this.height,backgroundColor:this.backgroundColor,background:copy(this.background),items:this.getItems()};}
    async _restore(data){
      if(typeof data==='string')data=JSON.parse(data);
      if(data?.type!=='bn-image-kit'||!String(data.version||'').startsWith('1.')||!Array.isArray(data.items))throw new Error('不是 BN Image Kit 1.x 暫存檔');
      if(data.items.length>this.options.maxItems)throw new Error('暫存檔超過圖片數量限制');
      const width=finite(data.width),height=finite(data.height);if(width<1||height<1||width>8192||height>8192||width*height>24000000)throw new Error('畫布尺寸無效');
      const draft=copy(data),ids=new Set();
      for(const p of draft.items){if(!p.id||ids.has(p.id)||!p.baseSrc||!p.src||!p.layout)throw new Error('圖片暫存資料不完整');ids.add(p.id);
        for(const k of ['x','y','w','h'])if(!Number.isFinite(p.layout[k]))throw new Error('圖片位置資料無效');
        if(p.layout.w<1||p.layout.h<1)throw new Error('圖片大小無效');
        const img=await loadImage(p.src);p.width=img.naturalWidth;p.height=img.naturalHeight;
        const r=p.meta?.productRect;if(r&&(![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.w<=0||r.h<=0))throw new Error('商品範圍資料無效');
      }
      const bg=draft.background?await loadImage(draft.background.src):null;this._assert();
      this.width=width;this.height=height;this.items=draft.items;this.background=draft.background;this.backgroundImage=bg;this.backgroundColor=draft.backgroundColor;
      this.selectedId=null;this.gesture=null;this.surface.style.width=width+'px';this.surface.style.height=height+'px';this.host.style.aspectRatio=`${width}/${height}`;this._fit();this._paint();
    }
    restore(data){return this._task(async()=>{await this._restore(data);this._change('restore');});}
    undo(){return this._task(async()=>{if(this.undoStack.length<2)return false;const prev=this.undoStack.at(-2);await this._restore(JSON.parse(prev));this.redoStack.push(this.undoStack.pop());this._change('undo',null,false);return true;});}
    redo(){return this._task(async()=>{if(!this.redoStack.length)return false;const next=this.redoStack.at(-1);await this._restore(JSON.parse(next));this.undoStack.push(this.redoStack.pop());this._change('redo',null,false);return true;});}
    async exportCanvas(options={}){
      await this.whenIdle();this._assert();const out=canvas(this.width,this.height),ctx=out.getContext('2d');
      if(options.transparent!==true && this.backgroundColor){ctx.fillStyle=this.backgroundColor;ctx.fillRect(0,0,this.width,this.height);}
      if(this.background&&this.backgroundImage&&options.transparent!==true){const b=this._backgroundRect();ctx.drawImage(this.backgroundImage,b.x,b.y,b.w,b.h);}
      for(const p of this.items){const img=await loadImage(p.src),r=this._rect(p),l=p.layout,s=Math.min(l.w/r.w,l.h/r.h);
        const x=l.x-l.w/2+(l.w-r.w*s)/2-r.x*s,y=l.y-l.h/2+(l.h-r.h*s)/2-r.y*s;ctx.drawImage(img,x,y,p.width*s,p.height*s);}
      return out;
    }
    async exportBlob(options={}){const out=await this.exportCanvas(options);return new Promise((resolve,reject)=>out.toBlob(blob=>blob?resolve(blob):reject(new Error('圖片匯出失敗')),options.type||'image/png',options.quality??.92));}
    async download(filename='images.png',options={}){downloadBlob(await this.exportBlob(options),filename);}
    async downloadProduct(id=this.selectedId,filename){await this.whenIdle();const p=this._item(id);downloadURL(p.src,filename||p.name.replace(/\.[^.]+$/,'')+'.png');}
    destroy(){if(this.destroyed)return;this.destroyed=true;if(activeModalOwner===this){internal.pixelEditor.close();GS.close();}this.abort.abort();this.resizeObserver.disconnect();this.gesture=null;this.surface.remove();this.nodes.clear();this.host.append(this.savedChildren);
      this.host.className=this.originalHost.className;for(const [name,value]of [['style',this.originalHost.style],['tabindex',this.originalHost.tabindex],['role',this.originalHost.role],['aria-label',this.originalHost.aria]])value===null?this.host.removeAttribute(name):this.host.setAttribute(name,value);delete this.host.dataset.bnImageKitMounted;
    }
  }
  function downloadURL(src,filename){const a=document.createElement('a');a.href=src;a.download=filename;document.body.append(a);a.click();a.remove();}
  function downloadBlob(blob,filename){const url=URL.createObjectURL(blob);downloadURL(url,filename);setTimeout(()=>URL.revokeObjectURL(url),30000);}
  global.BNImageKit={version:VERSION,create:(container,options)=>new Stage(container,options),Stage,process,trim,render,edit:editPixels,editShadow,
    rotate:(product,angle)=>render(product,{rotate:angle}),setShadow:(product,config)=>render(product,{shadow:config}),loadImage,
    registerDecoder:(extension,handler)=>{if(typeof handler!=='function')throw new TypeError('解碼器必須是函式');decoders.set(String(extension).replace(/^\./,'').toLowerCase(),handler);},
    downloadBlob,downloadURL,defaults:{shadow:copy(GS.DEFAULT)}};
})(window);
