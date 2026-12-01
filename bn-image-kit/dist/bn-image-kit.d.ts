/** Global browser API; load dist/bn-image-kit.js with a script tag. */
export as namespace BNImageKit;
export type Source = File | Blob | string | HTMLCanvasElement | HTMLImageElement;
export type Kind = 'product' | 'person' | 'logo';
export interface Rect { x:number; y:number; w:number; h:number; }
export interface Shadow { enabled?:boolean; angle?:'left'|'top'|'right'; color?:string; offsetX?:number; offsetY?:number; scaleX?:number; scaleY?:number; }
export interface TrimOptions { enabled?:boolean; mode?:'alpha'|'background'; padRatio?:number; scanMax?:number; tolerance?:number; alphaThreshold?:number; maxPixels?:number; }
export interface ImageOptions { id?:string; name?:string; kind?:Kind; trim?:false|TrimOptions; shadow?:boolean|Shadow; rotate?:number; maxPixels?:number; layout?:Partial<Rect>; }
export interface Product {
  id:string; name:string; kind:Kind; originalSrc:string; baseSrc:string; src:string; width:number; height:number; ratio:number;
  layout?:Rect;
  meta:{ rotate:number; groundShadow:Shadow; productRect:Rect; baseSrc?:string; trim?:{box:Rect;trimmed:boolean;reason:string} };
}
export interface Background { src:string; width:number; height:number; fit:'natural'|'cover'|'contain'; scale:number; x:number; y:number; }
export interface State { type:'bn-image-kit'; version:string; width:number; height:number; backgroundColor:string|null; background:Background|null; items:Product[]; }
export interface StageOptions { width?:number; height?:number; autoShadow?:boolean; maxItems?:number; historyLimit?:number; backgroundColor?:string|null; label?:string; onChange?:(detail:ChangeEvent)=>void; }
export interface ExportOptions { transparent?:boolean; type?:'image/png'|'image/jpeg'|'image/webp'; quality?:number; }
export interface ChangeEvent { type:string; id?:string; selectedId:string|null; items:Product[]; }
export const version:string;
export const defaults:{shadow:Shadow};
export function create(element:HTMLElement|string, options?:StageOptions):Stage;
export function process(source:Source,options?:ImageOptions):Promise<Product>;
export function trim(source:Source,options?:TrimOptions):Promise<{src:string;width:number;height:number;ratio:number;trimmed:boolean;box:Rect;reason:string}>;
export function render(product:Product,changes?:{baseSrc?:string;rotate?:number;shadow?:boolean|Shadow}):Promise<Product>;
export function rotate(product:Product,degrees:number):Promise<Product>;
export function setShadow(product:Product,config:boolean|Shadow):Promise<Product>;
export function edit(product:Product):Promise<Product|null>;
export function editShadow(product:Product):Promise<Product|null>;
export function loadImage(src:string):Promise<HTMLImageElement>;
export function registerDecoder(extension:string,handler:(file:Blob)=>Promise<Source>|Source):void;
export function downloadBlob(blob:Blob,filename:string):void;
export function downloadURL(src:string,filename:string):void;
export class Stage extends EventTarget {
  constructor(element:HTMLElement|string,options?:StageOptions);
  width:number; height:number; selectedId:string|null; background:Background|null; backgroundColor:string|null;
  add(source:Source,options?:ImageOptions):Promise<Product>;
  addFiles(files:Iterable<File>|FileList,options?:ImageOptions):Promise<{added:Product[];errors:{name:string;error:string}[]}>;
  getItems():Product[]; getProduct(id?:string):Product; getLayout(id?:string):Rect;
  select(id:string|null):void; setLayout(id:string,layout:Partial<Rect>):void;
  moveSelected(dx:number,dy:number):void; scaleSelected(factor:number):void;
  arrange():void; swap(idA:string,idB:string):void;
  bringToFront(id?:string):void; sendToBack(id?:string):void; remove(id?:string):void;
  rotate(id:string,degrees:number):Promise<Product>;
  setShadow(id:string,config:boolean|Shadow):Promise<Product>;
  edit(id?:string):Promise<Product|null>; editShadow(id?:string):Promise<Product|null>; reset(id?:string):Promise<Product>;
  setBackground(source:Source|null,options?:Partial<Background>):Promise<void>;
  adjustBackground(changes:Partial<Background>):void; setBackgroundColor(color:string|null):void;
  exportCanvas(options?:ExportOptions):Promise<HTMLCanvasElement>; exportBlob(options?:ExportOptions):Promise<Blob>;
  download(filename?:string,options?:ExportOptions):Promise<void>; downloadProduct(id?:string,filename?:string):Promise<void>;
  toJSON():State; restore(state:State|string):Promise<void>; undo():Promise<boolean>; redo():Promise<boolean>;
  whenIdle():Promise<unknown>; on(event:'change',callback:(detail:ChangeEvent)=>void):()=>void;
  on(event:'select',callback:(detail:{id:string|null;product:Product|null})=>void):()=>void;
  on(event:'busy',callback:(detail:{id:string;busy:boolean})=>void):()=>void;
  on(event:'error',callback:(detail:{message:string;error:Error})=>void):()=>void;
  destroy():void;
}
