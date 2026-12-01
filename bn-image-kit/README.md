# BN Image Kit 1.0.0

從你提供的 BN／Shopee 編輯器拆出，供其他 HTML 專案使用。這是原本自製的 Canvas 圖片工具，沒有另外替換成第三方圖片編輯器。

**先開啟 `index.html` 試用。其他專案只需複製並載入 `dist/bn-image-kit.js`。** 不需要 npm、公司字型、版型 HTML、試算表、背景圖庫或原本的側欄。

## 已拆出的功能

- 上傳、批次加入圖片；支援瀏覽器可讀取的 PNG、JPG、WebP、SVG 等靜態影像。
- 自動裁去上、下、左、右透明留白或一致的單色邊緣。
- 自動合成原工具的貼地陰影，保留左／中／右光源、顏色、寬度、長度、位移的實際編輯視窗。
- 原本圖片編輯視窗：手動裁切、橡皮擦、依四角取色自動去背、點選顏色去背、容差、上一步／下一步。
- 畫布拖曳移動、四角等比例縮放、滾輪縮放、旋轉把手、角度設定、前後圖層。
- **點選圖片後才顯示四角與旋轉把手，點空白處隱藏。** Shift 旋轉每 15°，雙擊旋轉把手回到 0°。
- 商品重新排列、拖曳清單互換主品／配品；三張時中間主品較大。
- 保留原圖及無陰影的編輯圖；旋轉從無陰影原圖重算，再合成陰影。
- 編輯這一張圖片時保留既有畫布位置與框尺寸，其他圖片的位置不重排。
- 背景圖片原尺寸／填滿／完整顯示、中心縮放、位移；示範提供方向箭頭。
- 單張含影子的透明 PNG、整張畫布 PNG、透明畫布、JSON 暫存及還原、畫布上一步／下一步。
- 可建立多個互相獨立的畫布；可用 `kind:'person'`、`kind:'logo'` 重用圖片操作，這兩類預設不加商品陰影。

## 最少接入範例

```html
<input id="images" type="file" multiple accept="image/*">
<button id="edit">編輯選取圖片</button>
<button id="shadow">編輯影子</button>
<button id="download">下載 PNG</button>
<div id="canvas" style="max-width:900px"></div>

<script src="dist/bn-image-kit.js"></script>
<script>
const editor = BNImageKit.create('#canvas', {
  width: 1000,
  height: 650,
  autoShadow: true,
  backgroundColor: '#eee9df'
});
const report = error => alert(error.message);
document.getElementById('images').onchange = async event => {
  const result = await editor.addFiles(event.target.files);
  if (result.added.length) editor.arrange();
  if (result.errors.length) alert(result.errors.map(x => x.name + '：' + x.error).join('\n'));
  event.target.value = '';
};
document.getElementById('edit').onclick = () => editor.edit().catch(report);
document.getElementById('shadow').onclick = () => editor.editShadow().catch(report);
document.getElementById('download').onclick = () => editor.download('作品.png').catch(report);
</script>
```

JS 請放在容器之後，或使用 `defer` 並在 DOM 可用後建立畫布。不要再同時載入 `original/` 內的舊外掛。

## 只處理圖片，不建立畫布

```js
const product = await BNImageKit.process(file, {
  name: '商品 A',
  shadow: { enabled: true, angle: 'left', color: '#5a5a5a' }
});
previewImg.src = product.src;                // 已裁邊＋陰影的 PNG
const rotated = await BNImageKit.rotate(product, 25);
const edited = await BNImageKit.edit(rotated); // 取消時回傳 null
const result = edited || rotated;
BNImageKit.downloadURL(result.src, '商品.png');
```

`process()`、`render()`、`rotate()`、`setShadow()` 及直接圖片編輯 API 回傳新的資料，不改寫傳入的商品物件。畫布方法會更新該畫布的狀態。非同步方法需 `await` 或 `.catch()`。

## 主要 API

| 方法 | 用途 |
| --- | --- |
| `BNImageKit.create(elementOrSelector, options)` | 建立獨立畫布 |
| `BNImageKit.process(fileOrSrc, options)` | 匯入、裁邊、旋轉、加影子，取得商品資料 |
| `BNImageKit.trim(fileOrSrc, options)` | 只裁去多餘邊緣，保留原圖解析度 |
| `BNImageKit.rotate(product, degrees)` | 從無陰影原圖重新計算旋轉與陰影 |
| `BNImageKit.setShadow(product, config)` | 直接設定影子；`false` 關閉 |
| `BNImageKit.edit(product)` | 原圖片編輯視窗；取消回傳 `null` |
| `BNImageKit.editShadow(product)` | 貼地陰影編輯視窗；取消回傳 `null` |
| `stage.add(fileOrSrc, options)` | 新增一張圖片，回傳商品資料 |
| `stage.addFiles(fileList, options)` | 批次加入，回傳 `{added, errors}`，失敗的檔案不會擋住其他檔案 |
| `stage.select(id)`／`stage.select(null)` | 選取／取消選取圖片 |
| `stage.selectedId` | 目前選取 ID；沒有選取時為 `null` |
| `stage.edit(id?)`／`stage.editShadow(id?)` | 編輯指定或已選取圖片 |
| `stage.rotate(id, degrees)`／`stage.setShadow(id, config)` | 旋轉／影子設定 |
| `stage.moveSelected(dx,dy)`／`stage.scaleSelected(factor)` | 移動／以中心縮放選取圖片 |
| `stage.getLayout(id?)`／`stage.setLayout(id, layout)` | 讀寫圖片框位置與尺寸 |
| `stage.bringToFront(id?)`／`stage.sendToBack(id?)` | 圖層前移／後移 |
| `stage.arrange()` | 明確重新排列全部商品；一般編輯不會自動呼叫 |
| `stage.swap(idA,idB)` | 互換角色並重新排列；三張時中間主品較大 |
| `stage.reset(id?)` | 從初次匯入原圖重做，保留畫布框位置／尺寸 |
| `stage.remove(id?)` | 移除指定或已選取圖片 |
| `stage.setBackground(fileOrSrc, options?)` | 設定背景，預設 `fit:'natural'`；`null` 移除 |
| `stage.adjustBackground({scale,x,y,fit})` | 背景以中心縮放，`x/y` 為相對畫布中心的 px 位移 |
| `stage.setBackgroundColor(color)` | 設定底色；`null` 代表透明 |
| `stage.downloadProduct(id?, filename?)` | 下載單張透明 PNG，含已設定的影子及旋轉 |
| `stage.download(filename?, options?)` | 下載整張畫布，預設 PNG |
| `stage.exportCanvas(options?)`／`stage.exportBlob(options?)` | 取得實際 Canvas／Blob，供其他專案接入 |
| `stage.toJSON()`／`stage.restore(objectOrJSON)` | 儲存／還原圖片、位置、背景與影子 |
| `stage.undo()`／`stage.redo()` | 畫布層級的上一步／下一步 |
| `stage.getItems()`／`stage.getProduct(id?)` | 取得資料副本 |
| `stage.whenIdle()` | 等待已排入的非同步圖片作業完成 |
| `stage.on(event, callback)` | 監聽事件，回傳取消監聽函式 |
| `stage.destroy()` | 移除畫布及事件，還原容器原本內容 |

可監聽的事件：`change`、`select`、`busy`、`error`。呼叫方法本身的錯誤也需自行處理。

```js
editor.on('change', ({type, id, items}) => {
  // 接到自己的縮圖清單或存檔功能
});
editor.on('select', ({id, product}) => { /* 更新右側設定 */ });
editor.on('busy', ({id, busy}) => { /* 顯示處理狀態 */ });
editor.on('error', ({message}) => console.warn(message));
```

## 尺寸、裁邊與影子設定

```js
const p = await editor.add(file, {
  kind: 'product',                  // product / person / logo
  trim: { padRatio: 0.015, scanMax: 1200, tolerance: 46 },
  shadow: {
    enabled: true, angle: 'left',   // left / top / right；top 是 UI 的「中」
    color: '#5a5a5a',
    offsetX: 0, offsetY: 0,         // 商品尺寸的比例，0.1 代表 10%
    scaleX: 1, scaleY: 1
  }
});
editor.setLayout(p.id, { x: 500, y: 330, w: 180, h: 260 });
```

圖片框的 `x/y` 是**中心點**；`w/h` 是框尺寸，皆為原始畫布座標的 px，不受螢幕上預覽縮放影響。`product.meta.productRect` 記錄商品本體在合成 PNG 裡的範圍，影子可伸出商品框外。

`shadow:false` 可停用陰影，`trim:false` 可停用自動裁邊。透明圖預設只看 alpha，保護透明底上的白色商品；不一致的四角會保留原照片。裁邊不會把圖片內部的白底轉透明。

圖片上限預設 24 百萬像素；掃描找邊界時使用縮圖，最後裁切仍使用原始解析度。可在 `process()`／`add()` 的 `maxPixels` 調整上限。畫布預設最多 50 張、20 步歷史紀錄；暫存包含原圖會佔用記憶體，可用 `maxItems`、`historyLimit` 設定。

`原尺寸` 是原始圖片像素大小；`cover` 填滿、`contain` 完整顯示，再乘上 `scale`。背景縮放以畫布中心加上 `x/y` 位移為固定中心。

## 匯出與暫存

```js
await editor.download('整張.png');
await editor.download('透明底.png', { transparent: true }); // 不畫底色與背景圖
const blob = await editor.exportBlob({ type: 'image/webp', quality: 0.92 });

const state = editor.toJSON();
BNImageKit.downloadBlob(new Blob([JSON.stringify(state)], {
  type: 'application/json'
}), '圖片暫存.json');
await editor.restore(state);
```

匯出直接用相同的商品位置、尺寸、合成 PNG 與背景參數繪製，不用截圖網頁。輸出不含選取框或控制點。畫布邊緣以外的內容會裁掉；單張商品 PNG 則保留合成後的完整商品與陰影。

## PSD 與去背的實際範圍

- 這份可取得的商品原始程式沒有 PSD／PSB 解碼器，因此套件沒有假裝可以直接讀 PSD。需要時可用 `BNImageKit.registerDecoder('psd', async file => ...)` 接入專案核准的解碼器，函式須回傳 PNG data URL、Canvas、Blob 或可讀圖片來源。未接解碼器時會顯示明確提示。
- 「自動去背」沿用原本的**四角取色＋顏色容差**，適合單色背景，不是 AI 主體辨識。點選顏色去背也會去除圖片內相近的顏色，白色商品應先確認預覽，可用上一步復原。
- 自動裁邊不等於去背；帶有完整白底的 JPG 雖然縮掉多餘邊緣，內部白底仍在。要透明陰影效果，先在圖片編輯視窗去背，再套用。
- 不會自動上傳照片或呼叫外部去背服務。遠端圖片網址需伺服器允許 CORS；本機上傳不需要這項設定。
- 動態影像會當作靜態畫面處理；SVG 轉成 PNG 後編輯。字型與連結外部素材不會被封裝進此套件。

## 原本是哪幾支 JS？

| 原始檔 | 原本負責的圖片功能 | 這次整理位置 |
| --- | --- | --- |
| `bn-editor-plugin.js` | 上傳、`autoTrim()` 自動裁邊、商品資料、排序與編輯入口 | `src/image-kit.js`；裁邊新增透明白色保護、原尺寸輸出 |
| `editor-plugin.js` | 裁切、橡皮擦、顏色去背、圖片編輯視窗 | `src/pixel-editor.js`，沿用工具及 UI、改為回傳結果 |
| `bn-shadow-plugin.js` | 陰影編輯視窗、旋轉與陰影 PNG 合成 | `src/ground-shadow.js`，沿用管線與設定 |
| `shadow-plugin.js` | 貼地陰影輪廓、透視、模糊、接地引擎 | `src/shadow-engine.js`，保留原校正參數 |
| `layout-runtime.js` | 正式版位裡的移動、縮放、旋轉把手及商品本體框 | 獨立 `Stage` 接口；去掉版位名稱、iframe 與父頁訊息依賴 |
| `product-zoom-plugin.js` | 另一套特定畫布的滾輪／按鈕縮放，依賴全域 `S`、`push`、`draw` | 本次畫布直接提供滾輪與 `scaleSelected()`；原檔留存參考 |
| `logo-autotrim-plugin.js`、`logo-editor-plugin.js` | 原專案專用 Logo 規則與 Cropper 接口 | 原檔留存參考；通用圖片操作使用 `kind:'logo'` |

原始程式已放在 `original/`，逐檔 SHA-256 在 `original/source-manifest.json`。它們供追溯與比對，**不是接入其他專案時要一起載入的檔案**。沒有替你覆蓋原本的 Shopee 工具。

## 這份獨立套件與原 BN 編輯器的分界

已拆出商品圖片流程與通用畫布互動；原本公司專用的背景搜尋圖庫、字型、廣告版型、試算表匯入、各版位特殊限制、工單圖片比對、版位鎖鏈的跨版位廣播、Logo 80% 內縮及人物數量排版規則仍屬於原 BN 專案，沒有綁進通用圖片套件。需要照搬這些規則時，`original/` 保留完整來源供專案整合。兩個 `Stage` 預設互相獨立。

## 檔案與修改方式

- `dist/bn-image-kit.js`：正式接入用，所有 JS 與必要樣式已合併，不依賴 CDN。
- `dist/bn-image-kit.d.ts`：TypeScript 型別提示。
- `src/`：拆出的可維護原始碼。
- `index.html`、`demo.js`、`assets/sample-images.js`：完整操作範例。
- `README.html`：可用瀏覽器直接閱讀的說明；`README.md`：本說明原文。
- `original/`：未改動的來源檔及校驗清單。
- `SOURCE-NOTES.md`：抽離時的修改紀錄及來源。

修改 `src/` 後，在資料夾中執行 `node scripts/build.cjs` 重新產生合併 JS。不需要安裝套件。現成使用時不用執行這步。

本機可直接開啟示範 HTML；也可以透過 VS Code Live Server 開啟。套件沒有連接 GitLab、上傳伺服器或變更原專案的動作。
