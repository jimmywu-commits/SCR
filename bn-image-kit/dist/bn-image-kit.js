/*! BN Image Kit 1.0.0 | 2026-10-30 | Derived from user-provided BN image tools. See SOURCE-NOTES.md. */
(function(){ if(window.BNImageKit) return;

/* SOURCE: src/shadow-engine.js */
/*
  ShadowPlugin v4
  - 商品(product)：貼地陰影（原本的斜切/擠壓效果），參數固定好，不對外開放調整，只留光源角度可切換
  - 代言人(person)：光暈陰影（不倒地、後方縮小微變形+模糊），允許超出畫布下緣

  ★ 新增：state.rot（旋轉角度，單位度，選填，預設0）
    做法「旋轉解耦」：旋轉只發生在「畫出來的視覺」，不影響任何拖曳/縮放判定──
    shadow-layout-receiver.js 那邊的 itemBounds/控制點/拖曳數學完全不用因為加了
    旋轉而改寫，一律照原本的軸對齊矩形算，只有真正呼叫 ctx.drawImage 之前才用
    ctx.rotate() 把「陰影+照片」這個整體繞著自己的中心點轉過去。
    影響範圍：drawGroundShadow / drawPersonGlow / renderPhotosOnly，
    以及 renderScene 裡拿去算「誰擋住誰」的遮罩繪製（不轉的話，旋轉過的商品，
    遮罩範圍會對不上實際畫出來的形狀，後面商品的陰影/光暈可能該被擋住的地方沒被擋住）。
*/
(window.__BN_IMAGE_KIT_INTERNALS__ = window.__BN_IMAGE_KIT_INTERNALS__ || {}).shadowEngine = (function () {
  'use strict';

  // ---- 固定死的預設值（不對外開放調整）----
  // 2026-09 用skbn-shadow-test.html模擬器實測調過的新數字（soft/fade/occlude/squash
  // 這組），另外新增了尾端模糊(tailBlur系列，跟shopee-3c-appliance-report那邊同一套
  // 做法)、「中」角度的柔霧主陰影(topMainShadowAlpha)、以及接地陰影改成「碰地線上下
  // 各展開一段+左右橫向模糊」，都是你在模擬器上調出來的。
  /* 2026-09你抓到一個更根本的問題：soft/tailBlur/contactUpPx/contactDownPx/
     contactBlurX這五個原本都是寫死的「絕對px」，跟商品實際畫多大完全沒關係。
     你在測試工具上用細長商品調出一組數字，套在寬扁商品上「往後」那段陰影
     幾乎完全消失(或反過來糊成一片)——因為這幾個px值不會隨商品尺寸縮放，
     細長商品通常比較高(ph大)，同一個px值相對商品本身就顯得小/淡；寬扁商品
     矮(ph小)，同一個px值相對就顯得誇張/過量。
     改法：這五個都改成「佔商品尺寸的百分比」，畫的時候即時乘回商品當下的
     pw/ph，同一組百分比不管商品多大多扁多瘦都會維持相同的視覺比例：
       softPct/tailBlurPct/contactUpPct/contactDownPct：吃ph(商品高度)，
       跟shear*ph、squash*ph這些原本就用ph當基準的項目一致；
       contactBlurXPct：吃pw(商品寬度)，因為這是「左右橫向」模糊的幅度，
       比照寬度縮放比較合理。
     下面這組百分比數字，是拿你給的「細長商品」校正值(soft4/tailBlur17/
     contactUp4/contactDown2/contactBlurX3)，用ph≈260/pw≈150反推回來的。
     ⚠ 2026-09你一度提出「同一版位塞不同形狀商品」的refH/refW修正（百分比
     改吃版位目標尺寸而不是商品自己的pw/ph），試過之後你反饋「越來越糟糕」，
     已經整個退回：現在跟以前一樣，百分比單純吃商品自己當下的pw/ph，不管
     版位/refH/refW這件事——先求單一商品尺寸下視覺正確，形狀差異的問題
     之後再說。 */
  var FIXED = {
    softPct: 1.5,     // 原soft:4，估算基準ph≈260
    fade: 82,
    occlude: 0,
    squash: 0.41,
    // 尾端模糊：根部維持清楚邊緣，越往尾端越換成模糊版本，避免商品輪廓頂端留下一條銳利硬邊
    tailMid: 0.34,
    tailMidAlpha: 0.68,
    tailBlurPct: 6.5, // 原tailBlur:17，估算基準ph≈260
    tailBlurStart: 0.27,
    tailBlurSpan: 0.36,
    // 接地陰影：從商品實際碰到地面那條線，往上(疊在商品自己底部)、往下(貼合輪廓的細線)
    // 各展開一段，兩段拼成一條再套左右橫向模糊，做法跟舊版CONTACT_GROW_PX/0.55完全不同
    contactUpPct: 1.5,    // 原contactUpPx:4，估算基準ph≈260
    contactDownPct: 0.8,  // 原contactDownPx:2，估算基準ph≈260
    contactAlpha: 0.7,
    contactBlurXPct: 2    // 原contactBlurX:3，估算基準pw≈150
  };
  var ANGLE_PRESETS = { left: -35, top: 0, right: 35 };

  var opts = { angle: ANGLE_PRESETS.top, presetName: 'top', topY: null, bottomY: null };
  var products = {}; // id -> { img, silhouette, tinted, trim, type }
  var shadowRGB = '90,90,90'; // #5a5a5a，備用預設值——正式值改由configs/theme.json的shadow欄位載入後，app init時呼叫setShadowColorRGB()覆蓋過去，這裡的值只在theme.json載入失敗時當退路，兩邊要記得對得起來
  var rawBgRGB = null; // 未乘0.8的原始背景取樣色，供拍立得框底色使用；還沒 setBackground 過就是 null
  var fixedColor = false;

  function setAngle(preset) {
    if (typeof preset === 'number') { opts.angle = preset; opts.presetName = null; return; }
    if (ANGLE_PRESETS[preset] != null) { opts.angle = ANGLE_PRESETS[preset]; opts.presetName = preset; }
  }
  function configureZone(topY, bottomY) { opts.topY = topY; opts.bottomY = bottomY; }

  /* 2026-10 效能：這裡原本會把「所有」註冊過的商品輪廓全部重新上色一次。
     SKBN每一格的陰影色都跟著自己的底色算，product-module.js每次重畫任何一格
     之前都會呼叫這支——整份工單匯入後有21格商品，等於畫一格就要把21張輪廓
     （每張都是原圖大小）重新上色，整個主畫面重畫一次要上色四百多張，拖曳、
     選色、拉陰影滑桿時會卡主要就是卡在這裡。
     改成只記下顏色，真的要畫某一格的陰影時才幫「那一格」上色(tintProduct
     會自己判斷顏色有沒有變，沒變就沿用上次的結果，見drawGroundShadow開頭)。 */
  function setShadowColorRGB(rgbStr) {
    shadowRGB = rgbStr; fixedColor = true;
  }
  function getShadowColorRGB() { return shadowRGB; }
  function unlockShadowColor() { fixedColor = false; }

  function setBackground(bgImg) {
    if (fixedColor) return;
    if (!bgImg || !bgImg.naturalWidth) return;
    try {
      var c = document.createElement('canvas');
      c.width = 40; c.height = 40;
      var cctx = c.getContext('2d');
      var sampleH = Math.max(1, Math.floor(bgImg.naturalHeight * 0.35));
      cctx.drawImage(bgImg, 0, bgImg.naturalHeight - sampleH, bgImg.naturalWidth, sampleH, 0, 0, 40, 40);
      var d = cctx.getImageData(0, 0, 40, 40).data;
      var r = 0, g = 0, b = 0, n = 0;
      for (var i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      r = r / n; g = g / n; b = b / n;
      /* 原始平均色（沒乘0.8）另外留一份給拍立得框底色用（getRawBackgroundRGB）——
         shadowRGB 是刻意調暗過的貼地陰影顏色，直接拿來當拍立得的紙底色會髒髒暗暗的，不對。 */
      rawBgRGB = Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b);
      shadowRGB = Math.round(r * 0.8) + ',' + Math.round(g * 0.8) + ',' + Math.round(b * 0.8);
    } catch (e) {
      console.warn('ShadowPlugin.setBackground: 無法取樣背景顏色，改用預設色', e);
    }
    Object.keys(products).forEach(function (id) { tintProduct(id); });
  }
  function getRawBackgroundRGB() { return rawBgRGB; }

  function buildSilhouette(img) {
    var c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    var ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, c.width, c.height);
    return c;
  }
  function tintProduct(id) { tintWhole(products[id]); }
  /* 把整張(跟原圖一樣大的)輪廓上色。2026-10之後平常已經不走這裡——畫陰影改用
     tintedAtSize()縮小後再上色，只有要畫的尺寸比輪廓還大時才會用到整張的。 */
  function tintWhole(p) {
    if (!p || !p.silhouette) return;
    if (p.tinted && p.tintedRGB === shadowRGB) return; // 顏色沒變，沿用上次上好色的輪廓
    var tinted = document.createElement('canvas');
    tinted.width = p.silhouette.width; tinted.height = p.silhouette.height;
    var tctx = tinted.getContext('2d');
    tctx.drawImage(p.silhouette, 0, 0);
    tctx.globalCompositeOperation = 'source-in';
    tctx.fillStyle = 'rgb(' + shadowRGB + ')';
    tctx.fillRect(0, 0, tinted.width, tinted.height);
    p.tinted = tinted;
    p.tintedRGB = shadowRGB;
  }

  /* 2026-10 效能：畫陰影時是把商品輪廓上好陰影色之後縮小蓋印很多次——主陰影
     28次、接地陰影3次。原本每次都拿「跟原圖一樣大」的上色輪廓(p.tinted)去縮，
     而且每換一次顏色就要把整張大圖重新上色。改成：
       1. 先把黑色輪廓(p.silhouette)縮到「這次要畫的大小」存起來(p.silScaled)。
          這張跟顏色無關，商品大小沒變就一直沿用，只有縮放商品時才重做。
       2. 上色改在這張小圖上做(p.tintedScaled)，換底色時只要重新上色這張小的。
     「先縮小再上色」跟原本「先上色再縮小」畫出來是一樣的——上色只是把不透明
     的地方換成同一個顏色，透明度不變。
     要畫的尺寸比輪廓本身還大時(放大沒有意義)，退回用原本整張上色的p.tinted。 */
  function tintedAtSize(p, w, h) {
    var tw = Math.max(1, Math.ceil(w)), th = Math.max(1, Math.ceil(h));
    if (tw >= p.silhouette.width || th >= p.silhouette.height) {
      tintWhole(p);
      return p.tinted;
    }
    var sc = p.silScaled;
    if (!(sc && sc.width === tw && sc.height === th)) {
      sc = document.createElement('canvas');
      sc.width = tw; sc.height = th;
      var sctx = sc.getContext('2d');
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(p.silhouette, 0, 0, tw, th);
      p.silScaled = sc;
      p.tintedScaled = null;
    }
    var t = p.tintedScaled;
    if (t && t.width === tw && t.height === th && p.tintedScaledRGB === shadowRGB) return t;
    t = document.createElement('canvas');
    t.width = tw; t.height = th;
    var tctx = t.getContext('2d');
    tctx.drawImage(sc, 0, 0);
    tctx.globalCompositeOperation = 'source-in';
    tctx.fillStyle = 'rgb(' + shadowRGB + ')';
    tctx.fillRect(0, 0, tw, th);
    p.tintedScaled = t;
    p.tintedScaledRGB = shadowRGB;
    return t;
  }

  function detectAlphaTrim(img) {
    var c = document.createElement('canvas');
    var maxDim = 300;
    var scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    var w = Math.max(1, Math.round(img.naturalWidth * scale));
    var h = Math.max(1, Math.round(img.naturalHeight * scale));
    c.width = w; c.height = h;
    var cctx = c.getContext('2d');
    cctx.drawImage(img, 0, 0, w, h);
    var top = 0, bottom = 0, left = 0, right = 0;
    try {
      var d = cctx.getImageData(0, 0, w, h).data;
      var minY = h, maxY = -1, minX = w, maxX = -1;
      var alphaThresh = 10;
      /* 2026-07-28 跟 Iona 確認新增：左右也一併偵測（不再像原本只找 y 就 break），
         算法比照 shadow-layout-receiver.js 的 calcTightBoundsRatio()，只是這裡回傳的是
         上下左右各自的留白比例，不是單一個緊密框物件——drawGroundShadow() 只需要
         left/right 拿來算水平置中修正，不需要完整的 tight bounds。 */
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var a = d[(y * w + x) * 4 + 3];
          if (a > alphaThresh) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
      if (maxY >= 0) {
        top = minY / h; bottom = (h - 1 - maxY) / h;
        left = minX / w; right = (w - 1 - maxX) / w;
      }
    } catch (e) {
      console.warn('ShadowPlugin: 無法偵測透明留白，影子支點改用圖片原始邊界', e);
    }
    return { top: top, bottom: bottom, left: left, right: right };
  }

  // type: 'product'（貼地陰影，預設） 或 'person'（光暈陰影，可超出畫布下緣）
  function registerProduct(id, imgEl, type) {
    return new Promise(function (resolve) {
      function build() {
        try {
          var silhouette = buildSilhouette(imgEl);
          var trim = detectAlphaTrim(imgEl);
          products[id] = { img: imgEl, silhouette: silhouette, tinted: null, trim: trim, type: type || 'product' };
          // 2026-10：註冊時不再先把整張輪廓上色(每張都跟原圖一樣大，21格就是21張)，
          // 等真的要畫陰影時再由tintedAtSize()依要畫的大小上色。
          resolve(products[id]);
        } catch (e) {
          // 建輪廓失敗（例如跨網域圖片污染畫布）也要讓 Promise 結束，呼叫端才不會一直等
          console.warn('ShadowPlugin: 商品註冊失敗', e);
          resolve(null);
        }
      }
      if (imgEl.complete && imgEl.naturalWidth) build();
      else if (imgEl.complete) resolve(null); // 已載入但壞圖：onload 永遠不會來
      else { imgEl.onload = build; imgEl.onerror = function () { resolve(null); }; }
    });
  }

  function removeProduct(id) { delete products[id]; }
  function getType(id) { return products[id] ? products[id].type : null; }

  function stampLayer(targetCtx, tinted, ox, oy, pw, ph, shear, squash, spread, totalAlpha, samples) {
    if (!tinted) return;
    targetCtx.save();
    targetCtx.globalCompositeOperation = 'multiply';
    targetCtx.globalAlpha = totalAlpha / samples;
    for (var i = 0; i < samples; i++) {
      var ang = (i / samples) * Math.PI * 2 * 2.4;
      var rad = spread * Math.sqrt((i + 0.5) / samples);
      var dx = Math.cos(ang) * rad;
      var dy = Math.sin(ang) * rad * 0.4;
      targetCtx.save();
      targetCtx.translate(ox + dx, oy + dy);
      targetCtx.transform(1, 0, shear, squash, 0, 0);
      targetCtx.drawImage(tinted, -pw / 2, -ph, pw, ph);
      targetCtx.restore();
    }
    targetCtx.restore();
  }

  /* 接地陰影「左右橫向模糊」專用：canvas的filter:blur()本身是上下左右等比例
     模糊，沒辦法只挑一個方向。做法是先把來源畫面垂直拉高很多倍貼到暫存canvas，
     這時候同一個blur(px)套上去，因為畫面被拉高了，等比例模糊在「拉高後的垂直
     方向」上造成的視覺模糊幅度會被稀釋到幾乎看不出來，但水平方向沒被拉伸、
     模糊幅度不變——等於變相做出「只有水平方向在暈」的效果，再把畫面壓回原本
     高度貼回去。跟主陰影柔化(soft/tailBlur那組)完全獨立，只影響接地陰影本身。 */
  function blurHorizontalOnly(srcCanvas, radiusPx) {
    if (radiusPx <= 0) return srcCanvas;
    var STRETCH = 14;
    var w = srcCanvas.width, h = srcCanvas.height;
    var tall = document.createElement('canvas');
    tall.width = w; tall.height = h * STRETCH;
    var tctx = tall.getContext('2d');
    tctx.imageSmoothingEnabled = false;
    tctx.drawImage(srcCanvas, 0, 0, w, h, 0, 0, w, h * STRETCH);

    var blurred = document.createElement('canvas');
    blurred.width = w; blurred.height = h * STRETCH;
    var bctx = blurred.getContext('2d');
    bctx.filter = 'blur(' + radiusPx + 'px)';
    bctx.drawImage(tall, 0, 0);
    bctx.filter = 'none';

    var out = document.createElement('canvas');
    out.width = w; out.height = h;
    var octx = out.getContext('2d');
    octx.imageSmoothingEnabled = false;
    octx.drawImage(blurred, 0, 0, w, h * STRETCH, 0, 0, w, h);
    return out;
  }

  /* 旋轉輔助：繞 (cx,cy) 把 ctx 轉 rotDeg 度，執行 fn()，再還原。
     rotDeg 為 0 或 undefined 時直接呼叫 fn()，不做多餘的 save/restore。 */
  function withRotation(ctx, cx, cy, rotDeg, fn) {
    if (!rotDeg) { fn(); return; }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rotDeg * Math.PI / 180);
    ctx.translate(-cx, -cy);
    fn();
    ctx.restore();
  }

  // ---- 商品：貼地陰影（原本效果，參數已固定） ----
  function drawGroundShadow(ctx, id, state, occluderMask, skipPhoto) {
    var p = products[id];
    if (!p || !p.silhouette) return;

    var pw = state.w, ph = state.h;
    var cx = state.x;
    var squash = FIXED.squash;
    var trimBottomPad = p.trim ? p.trim.bottom * ph : 0;
    var py = state.y + trimBottomPad; // 貼照片本體用：1:1 沒有形變，留白要整段補回去才會對齊
    /* 影子錨點跟貼照片的錨點不能共用同一個 py──
       貼地陰影會整張被 squash（0.32）壓扁，PNG 下緣的透明留白也會被同比例壓扁，
       所以影子錨點只需要補回「壓扁後」的留白量（trimBottomPad*squash），
       如果比照貼照片那樣補回整段沒壓縮的 trimBottomPad，留白越多錨點就會被推得越低，
       壓扁後影子的可視範圍反而懸空浮在商品下方（PNG 留白比例小的圖幾乎看不出來，比例大的就會明顯脫開）。 */
    var shadowGroundY = state.y + trimBottomPad * squash;

    /* 2026-07-28 跟 Iona 確認新增：水平置中修正——只影響「影子」的水平支點，
       商品照片本身的位置（py、cx - pw/2 那段）完全不動。如果商品PNG左右留白不對稱
       （例如商品整個偏在圖片左邊、右邊留白比較多），影子的傾斜支點原本是抓整張
       原圖的中心，會跟商品視覺上的真正中心對不齊，讓斜切看起來像整個偏移，不只是
       刻意的斜切角度而已。這裡用 trim.left/trim.right 算出偏移量，只套用在
       shadowCx（下面畫影子用），pivotX／cx（商品照片、旋轉樞紐）維持原樣。 */
    var trimCenterOffsetX = p.trim ? (p.trim.left - p.trim.right) * pw / 2 : 0;
    var shadowCx = cx + trimCenterOffsetX;

    /* 2026-07-28 跟 Iona 確認新增：陰影不跟著商品旋轉。
       原本 withRotation() 包住整段（補強陰影＋主陰影＋照片），旋轉商品時陰影會
       跟著轉。現在改成：陰影（補強陰影、主斜切陰影）直接畫在未旋轉的 ctx 上，
       只有商品照片本身包在 withRotation() 裡面旋轉。旋轉樞紐 pivotX/pivotY 只
       給照片旋轉用，不影響陰影的錨點計算（shadowCx/shadowGroundY 維持原樣）。 */
    var pivotX = cx, pivotY = state.y - ph / 2;
    var rot = state.rot || 0;

    /* 陰影獨立 X/Y 縮放（跟商品照片本體大小/位置完全脫鉤）：
       spw/sph 只給下面「主斜切陰影」那一段使用，商品照片本體（withRotation()裡
       drawImage(p.img,...)那行）跟緊接在下面的「接地補強陰影」永遠吃原始 pw/ph，
       不受這兩個倍率影響——接地補強陰影是模擬商品實際接地的那一小條，不管左右
       主陰影怎麼調，接地的地方視覺上都該維持一致。 */
    var shadowScaleX = state.shadowScaleX || 1;
    var shadowScaleY = state.shadowScaleY || 1;
    var spw = pw * shadowScaleX;
    var sph = ph * shadowScaleY;

    /* 2026-07-28 跟 Iona 確認新增／調整：接地補強陰影，改成固定 3px（原本試過
       用比例、5px、都覺得太厚，最後定案固定 3px）。
       做法：把商品去背輪廓整張稍微「往下拉長」3px，上緣固定不動、只有下緣往外
       延伸，這樣多出來的部分才會從商品照片底下露出來，形成補強陰影；商品照片
       畫在最上層蓋掉其餘部分，不影響原本外觀。
       2026-07-28 再跟 Iona 確認：商品一旦旋轉，這層補強陰影就不畫——它是貼著
       商品「未旋轉」的原始輪廓算的，旋轉之後商品實際角度變了，這層陰影不會
       跟著轉，位置會兜不起來，乾脆直接跳過，只保留原本的主斜切陰影。 */
    /* 2026-09 跟你確認整個改版：接地陰影從「固定2px、只往下、alpha寫死0.55」
       改成可調的「往上/往下各展開一段」，用skbn-shadow-test.html模擬器調出來
       的contactUpPx/contactDownPx/contactAlpha/contactBlurX這組數字。
       ⚠ py不是商品視覺上碰到地面的那條線——py是連同PNG底部透明留白一起算的
       完整方框底邊，真正碰地的輪廓邊緣在py往上trimBottomPad那麼多px的地方
       (也就是groundY，等於state.y本身)。一開始拿py當基準算「往上」的話，
       PNG留白比例大的商品，「往上」那段會整個落在透明留白裡完全看不到——
       這裡改用groundY，商品本體的輪廓形狀才會準確對到接地線上。
       ⚠ 這段畫在商品旋轉之前的ctx上、且SKBN這裡實際呼叫時skipPhoto永遠是
       true（商品照片本身由product-module.js自己另外畫，見那邊的
       _applyShadowColorFromBg），也就是這段畫完之後，product-module.js
       才會把商品照片畫上去蓋在最上層——所以陰影天生就在商品「後面」，
       「往上」那段只有商品邊緣半透明的羽化像素會透出一點點接地暗邊，
       實心部分不會被蓋到，不會有陰影跑到商品前面的問題。
       跟原本一樣：商品一旦旋轉就整段跳過（跟輪廓沒對齊，位置會兜不起來）。 */
    /* 2026-09再跟你確認：接地陰影不能跟著「陰影左右位移/陰影上下位移」那兩個
       滑桿一起移動——那兩個滑桿(shadowOffsetX/Y)是給主斜切陰影/中角度柔霧用的
       藝術性調整，接地陰影代表「商品實際碰到地面」的位置，商品本身沒有跟著
       滑桿移動，接地陰影當然也不該離開商品腳下，不然會變成「商品飄在半空、
       陰影卻黏在旁邊」的錯誤視覺。product-module.js那邊呼叫renderScene時，
       state.x/state.y已經是「商品原始位置 + 滑桿位移」疊加後的值(shx/shy)，
       這個plugin內部沒辦法反推位移量，所以請product-module.js額外多帶一組
       groundAnchorX/groundAnchorY(商品原始、沒有加位移的位置)進來，接地陰影
       這段專門吃這組值；沒有帶的話(例如代言人光暈那邊、或舊版呼叫端)就退回
       用cx/groundY，跟以前行為一樣，不會壞掉。 */
    var upPx = FIXED.contactUpPct / 100 * ph;
    var downPx = FIXED.contactDownPct / 100 * ph;
    if (!rot && (upPx > 0 || downPx > 0) && FIXED.contactAlpha > 0) {
      var trueCx = (state.groundAnchorX != null) ? state.groundAnchorX : cx;
      var trueGroundY = (state.groundAnchorY != null) ? state.groundAnchorY : (py - trimBottomPad);
      var bw = Math.ceil(pw) + 2, bh = Math.ceil(upPx + downPx) + 2;
      var imgYInTemp = trimBottomPad - ph + upPx; // p.tinted畫在temp canvas裡的y位置，讓輪廓真正的接地邊緣對齊temp的第upPx列
      /* 2026-10 效能：接地陰影這一小條分兩層快取。
         1. 形狀(contactMask)：剪裁+挖空+橫向模糊做出來的那一條，只跟商品大小
            有關，跟顏色、位置都無關。直接用黑色輪廓(p.silhouette，跟原圖一樣大，
            縮圖方式跟改版前完全相同)去做，商品大小沒變就一直沿用。
         2. 上色(contactCache)：把形狀整條換成陰影色。這一段全程只有單一顏色，
            「先做形狀再上色」跟原本「先上色再做形狀」結果一樣；換底色時只要
            重做這一步(一次填色)，不用重新剪裁+模糊。
         拖曳移動、拉陰影滑桿時兩層都沿用，只是貼到新位置。 */
      var maskKey = pw + '|' + ph;
      var contactMask = (p.contactMask && p.contactMask.key === maskKey) ? p.contactMask.canvas : null;
      if (!contactMask) {
        var contactSil = p.silhouette;

        // 往上那一半：商品自己的輪廓，剪裁只留最下面upPx那一條
        var aboveCanvas = document.createElement('canvas');
        aboveCanvas.width = bw; aboveCanvas.height = bh;
        var actx = aboveCanvas.getContext('2d');
        if (upPx > 0) {
          actx.save();
          actx.beginPath();
          actx.rect(0, 0, bw, upPx);
          actx.clip();
          actx.drawImage(contactSil, 0, imgYInTemp, pw, ph);
          actx.restore();
        }

        // 往下那一半：原本「位移+挖空」技巧，貼合輪廓、不是死板矩形
        var belowCanvas = document.createElement('canvas');
        belowCanvas.width = bw; belowCanvas.height = bh;
        var bctx2 = belowCanvas.getContext('2d');
        if (downPx > 0) {
          bctx2.globalCompositeOperation = 'source-over';
          bctx2.drawImage(contactSil, 0, imgYInTemp + downPx, pw, ph);
          bctx2.globalCompositeOperation = 'destination-out';
          bctx2.drawImage(contactSil, 0, imgYInTemp, pw, ph);
          bctx2.globalCompositeOperation = 'source-over';
        }

        var combinedContact = document.createElement('canvas');
        combinedContact.width = bw; combinedContact.height = bh;
        var comCtx = combinedContact.getContext('2d');
        comCtx.drawImage(aboveCanvas, 0, 0);
        comCtx.drawImage(belowCanvas, 0, 0);

        contactMask = blurHorizontalOnly(combinedContact, FIXED.contactBlurXPct / 100 * pw);
        p.contactMask = { key: maskKey, canvas: contactMask };
        p.contactCache = null;
      }
      var contactKey = maskKey + '|' + shadowRGB;
      var combinedBlurred = (p.contactCache && p.contactCache.key === contactKey) ? p.contactCache.canvas : null;
      if (!combinedBlurred) {
        combinedBlurred = document.createElement('canvas');
        combinedBlurred.width = contactMask.width; combinedBlurred.height = contactMask.height;
        var cbctx = combinedBlurred.getContext('2d');
        cbctx.drawImage(contactMask, 0, 0);
        cbctx.globalCompositeOperation = 'source-in';
        cbctx.fillStyle = 'rgb(' + shadowRGB + ')';
        cbctx.fillRect(0, 0, combinedBlurred.width, combinedBlurred.height);
        p.contactCache = { key: contactKey, canvas: combinedBlurred };
      }
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = FIXED.contactAlpha;
      ctx.drawImage(combinedBlurred, trueCx - pw / 2, trueGroundY - upPx);
      ctx.restore();
    }

    var angle = opts.angle * Math.PI / 180;
    var soft = FIXED.softPct / 100 * ph;
    var fadeMul = FIXED.fade / 100;
    var occludeStrength = FIXED.occlude / 100;
    var shear = Math.tan(angle * 0.55);
    var maxSpread = soft * 1.8;

    /* 2026-08 光源角度選「中」（光源正上方、angle=0、完全沒有斜切）時，只要
       接地補強陰影那一小條就好，不要再疊主斜切陰影——主斜切陰影在angle=0時
       視覺上就是一坨直直往下的模糊陰影，跟接地陰影疊在一起反而顯得厚重/多餘，
       所以選「中」整段跳過主陰影，只留最單純的接地陰影。
       2026-09一度加過一個「topMainShadowAlpha」柔霧主陰影(拿商品輪廓放大/
       壓扁/模糊墊在商品下方)，你試過之後反饋「越來越糟糕」，已經整個拿掉、
       退回原本「中角度只留接地陰影」的做法，不再有這個參數。 */
    var isTop = (opts.presetName === 'top');
    if (!isTop) {
      var halfW = spw / 2 + Math.abs(shear) * sph + maxSpread * 2 + 20;
      var tempW = Math.ceil(halfW * 2);
      var tempH = Math.ceil(sph * squash * 2 + maxSpread * 2 + 40);
      var anchorX = halfW;
      var anchorY = Math.ceil(tempH * 0.5);

      /* 2026-10 效能：主陰影這張圖(蓋印28次+尾端模糊+淡出)長什麼樣子，只跟
         商品大小、光源角度、陰影顏色有關，跟畫在哪個位置無關。拖曳移動商品、
         拉「陰影左右/上下位移」滑桿都只是換位置——這幾樣沒變就直接沿用上次
         算好的那張，貼到新位置就好；只有縮放商品、換角度、換底色才需要重算。
         有開遮擋(occlude，目前是0沒在用)時形狀會跟位置有關，那種情況不快取。 */
      var mainKey = spw + '|' + sph + '|' + opts.angle + '|' + shadowRGB;
      var canCacheMain = !(occludeStrength > 0 && occluderMask);
      var tmp = (canCacheMain && p.mainShadowCache && p.mainShadowCache.key === mainKey) ? p.mainShadowCache.canvas : null;
      if (!tmp) {
      tmp = document.createElement('canvas');
      tmp.width = tempW; tmp.height = tempH;
      var tctx = tmp.getContext('2d');

      var stampTint = tintedAtSize(p, spw, sph); // 2026-10：先縮到要畫的大小再蓋印，見tintedAtSize
      stampLayer(tctx, stampTint, anchorX, anchorY, spw, sph, shear, squash, soft * 1.8, 0.28, 12);
      stampLayer(tctx, stampTint, anchorX, anchorY, spw, sph, shear, squash, soft * 0.8, 0.4, 10);
      stampLayer(tctx, stampTint, anchorX, anchorY, spw, sph, shear, squash, soft * 0.25, 0.35, 6);

      if (occludeStrength > 0 && occluderMask) {
        tctx.save();
        tctx.globalCompositeOperation = 'destination-out';
        tctx.globalAlpha = occludeStrength;
        tctx.drawImage(occluderMask, -(shadowCx - anchorX), -(shadowGroundY - anchorY));
        tctx.restore();
      }

      /* ⚠ 2026-09你抓到的bug：尾端淡出的漸層原本用(anchorX+tipX, anchorY+tipY)
         這條斜線當漸層軸——tipX是shear*sph算出來的，跟商品「寬度」完全無關，
         但漸層的方向卻同時有X跟Y分量，導致同一列(row)裡，離錨點X越遠的像素
         (也就是商品越寬、離中心越遠的部分)，投影到這條斜線上的t值也跟著跑，
         寬商品左右兩側還沒開始往後延伸，投影就已經算到接近1(全透明)，等於
         寬商品的陰影還沒真的「畫出多遠」，光是自己的寬度就先把自己淡出去了
         ——這就是為什麼細長商品的尾巴還看得到、寬扁商品的陰影卻整個消失。
         修法：漸層改成純垂直方向(只留tipY，拿掉tipX)。因為stampLayer裡的
         transform(1,0,shear,squash,0,0)讓canvas的Y座標本來就只吃squash*y，
         跟X完全無關(shear只影響X)──也就是說「同一個canvasY」對應的本來就是
         商品輪廓上「同一個高度」，不管那一列多寬。改成純垂直漸層後，淡出程度
         只跟「這個點原本在商品輪廓上多高」有關，同一列不管多寬都用同一個透明度，
         寬扁商品跟細長商品的尾巴淡出速度才會一致。 */
      var tipY = -squash * sph * fadeMul - soft * 0.6;

      /* 2026-09新增：尾端漸進模糊。根部維持原本較清楚的邊緣(接地感)，越往
         尾端越換成模糊版本，尾巴才不會在商品輪廓頂端留下一條銳利硬邊。
         tailBlur=0時整段不執行，畫面跟原本完全一樣。做法照抄
         shopee-3c-appliance-report專案shadow-plugin.js同一套。 */
      var tailBlurPx = FIXED.tailBlurPct / 100 * ph;
      if (tailBlurPx > 0) {
        var bs = Math.max(0, Math.min(0.9, FIXED.tailBlurStart));
        var be = Math.min(1, bs + Math.max(0.05, FIXED.tailBlurSpan));
        var blurred = document.createElement('canvas');
        blurred.width = tempW; blurred.height = tempH;
        var bctx = blurred.getContext('2d');
        bctx.filter = 'blur(' + tailBlurPx + 'px)';
        bctx.drawImage(tmp, 0, 0);
        bctx.filter = 'none';
        var gb = bctx.createLinearGradient(anchorX, anchorY, anchorX, anchorY + tipY);
        gb.addColorStop(0, 'rgba(255,255,255,0)');
        gb.addColorStop(bs, 'rgba(255,255,255,0)');
        gb.addColorStop(be, 'rgba(255,255,255,1)');
        gb.addColorStop(1, 'rgba(255,255,255,1)');
        bctx.globalCompositeOperation = 'destination-in';
        bctx.fillStyle = gb; bctx.fillRect(0, 0, tempW, tempH);
        var gs = tctx.createLinearGradient(anchorX, anchorY, anchorX, anchorY + tipY);
        gs.addColorStop(0, 'rgba(255,255,255,1)');
        gs.addColorStop(bs, 'rgba(255,255,255,1)');
        gs.addColorStop(be, 'rgba(255,255,255,0)');
        gs.addColorStop(1, 'rgba(255,255,255,0)');
        tctx.globalCompositeOperation = 'destination-in';
        tctx.fillStyle = gs; tctx.fillRect(0, 0, tempW, tempH);
        tctx.globalCompositeOperation = 'lighter';
        tctx.drawImage(blurred, 0, 0);
        /* 模糊版會往接地線下方暈開，下面統一的5px硬裁切會在那邊留一條直線邊，
           所以這裡先把接地線下緣做一小段羽化，硬裁切就看不出來了。 */
        tctx.globalCompositeOperation = 'destination-in';
        var gf = tctx.createLinearGradient(0, anchorY - 2, 0, anchorY + 5);
        gf.addColorStop(0, 'rgba(255,255,255,1)');
        gf.addColorStop(1, 'rgba(255,255,255,0)');
        tctx.fillStyle = gf; tctx.fillRect(0, 0, tempW, tempH);
        tctx.globalCompositeOperation = 'source-over';
      }

      tctx.globalCompositeOperation = 'destination-in';
      var grad = tctx.createLinearGradient(anchorX, anchorY, anchorX, anchorY + tipY);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(FIXED.tailMid, 'rgba(255,255,255,' + FIXED.tailMidAlpha + ')');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      tctx.fillStyle = grad;
      tctx.fillRect(0, 0, tempW, tempH);
      tctx.globalCompositeOperation = 'source-over';
      if (canCacheMain) p.mainShadowCache = { key: mainKey, canvas: tmp };
      }

      /* 柔化用的「霧化取樣」（stampLayer 裡的 spread 抖動）本來就會讓陰影邊緣稍微
         超出接地線一點點，商品底部以下超過約5px的部分裁掉，避免陰影明顯滲到商品
         下緣之外。裁切範圍用畫布寬度*3當左右保險值（涵蓋斜切後可能跑到很旁邊的
         情況），不影響左右延伸，只切掉下緣。 */
      ctx.save();
      ctx.beginPath();
      var clipMarginBelow = 5;
      var clipSpanX = ctx.canvas.width * 3;
      ctx.rect(shadowCx - clipSpanX, shadowGroundY - clipSpanX, clipSpanX * 2, clipSpanX + clipMarginBelow);
      ctx.clip();
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(tmp, shadowCx - anchorX, shadowGroundY - anchorY);
      ctx.restore();
    }

    if (!skipPhoto && p.img.complete && p.img.naturalWidth) {
      withRotation(ctx, pivotX, pivotY, rot, function () {
        ctx.drawImage(p.img, cx - pw / 2, py - ph, pw, ph);
      });
    }
  }

  // ---- 代言人：光暈陰影（不倒地、後方縮小+微變形+模糊，可超出畫布下緣；跟隨主光源方向；碰到商品變透明） ----
  function drawPersonGlow(ctx, id, state, occluderMask, skipPhoto) {
    var p = products[id];
    if (!p || !p.silhouette) return;

    var pw = state.w, ph = state.h;
    var cx = state.x;
    var trimBottomPad = p.trim ? p.trim.bottom * ph : 0;
    var py = state.y + trimBottomPad;

    var pivotX = cx, pivotY = state.y - ph / 2;
    var rot = state.rot || 0;

    withRotation(ctx, pivotX, pivotY, rot, function () {
      var angle = opts.angle * Math.PI / 180;
      var shear = Math.tan(angle * 0.55);

      var glowScale = 0.93;
      var offsetX = -shear * ph * 0.08;  // 離人物更近一點
      var offsetY = ph * 0.018 + Math.abs(shear) * ph * 0.008;
      var deformX = 0.97, deformY = 1.03;
      var blurPx = Math.max(6, Math.round(pw * 0.035)); // 更模糊
      var alpha = 0.24; // 更淡

      var gw = pw * glowScale * deformX;
      var gh = ph * glowScale * deformY;
      var gx = cx + offsetX;
      var gy = py + offsetY;

      var tmp = document.createElement('canvas');
      tmp.width = ctx.canvas.width; tmp.height = ctx.canvas.height;
      var tctx = tmp.getContext('2d');
      tctx.filter = 'blur(' + blurPx + 'px)';
      tctx.globalAlpha = alpha;
      tctx.drawImage(p.silhouette, gx - gw / 2, gy - gh, gw, gh);
      tctx.filter = 'none';

      if (occluderMask) {
        tctx.globalAlpha = 1;
        tctx.globalCompositeOperation = 'destination-out';
        tctx.drawImage(occluderMask, 0, 0);
        tctx.globalCompositeOperation = 'source-over';
      }

      ctx.drawImage(tmp, 0, 0);

      if (!skipPhoto && p.img.complete && p.img.naturalWidth) {
        ctx.drawImage(p.img, cx - pw / 2, py - ph, pw, ph);
      }
    });
  }

  function drawItem(ctx, id, state, occluderMask, skipPhoto) {
    var type = getType(id);
    if (type === 'person') drawPersonGlow(ctx, id, state, occluderMask, skipPhoto);
    else drawGroundShadow(ctx, id, state, occluderMask, skipPhoto);
  }


  function renderScene(ctx, items, skipPhoto) {
    // 給「代言人光暈」用的完整遮罩：所有商品 + 所有代言人本身的輪廓都算進去，
    // 這樣不管是碰到商品、還是兩個代言人互相重疊，重疊處的光暈都會消失
    // （旋轉過的 item 也要把輪廓畫在正確的旋轉後位置，遮罩才會準）
    var personGlowMask = document.createElement('canvas');
    personGlowMask.width = ctx.canvas.width;
    personGlowMask.height = ctx.canvas.height;
    var pgctx = personGlowMask.getContext('2d');
    items.forEach(function (state) {
      var p = products[state.id];
      if (p && p.silhouette) {
        var pad = p.trim ? p.trim.bottom * state.h : 0;
        var py = state.y + pad;
        var pivotY = state.y - state.h / 2;
        withRotation(pgctx, state.x, pivotY, state.rot || 0, function () {
          pgctx.drawImage(p.silhouette, state.x - state.w / 2, py - state.h, state.w, state.h);
        });
      }
    });

    // 給「商品貼地陰影」用的遮罩：沿用原本邏輯，只有已經畫過的商品才會擋住後面商品的陰影
    var runningMask = document.createElement('canvas');
    runningMask.width = ctx.canvas.width;
    runningMask.height = ctx.canvas.height;
    var rmctx = runningMask.getContext('2d');

    // 疊放順序：直接尊重呼叫端給的陣列順序（陣列前面＝後方，後面＝前方），
    // 方便外部提供「手動拖曳排序的圖層清單」；不再自動依 Y 座標排序，
    // 避免身形較高/較長的人物因為錨點 Y 值大就一律被排到最前面。
    var order = items;
    order.forEach(function (state) {
      var p = products[state.id];
      var isPerson = p && p.type === 'person';
      drawItem(ctx, state.id, state, isPerson ? personGlowMask : runningMask, skipPhoto);
      if (p && p.silhouette && !isPerson) {
        var pad = p.trim ? p.trim.bottom * state.h : 0;
        var py = state.y + pad;
        var pivotY = state.y - state.h / 2;
        withRotation(rmctx, state.x, pivotY, state.rot || 0, function () {
          rmctx.drawImage(p.silhouette, state.x - state.w / 2, py - state.h, state.w, state.h);
        });
      }
    });
  }

  // 只畫商品/主持人照片本體，完全不含陰影效果（給匯出時分層合成用，
  // 避免用「去背景色算透明度」的方式處理陰影時，連帶把照片裡的淺色/白色內容也誤判成透明）
  function renderPhotosOnly(ctx, items) {
    items.forEach(function (state) {
      var p = products[state.id];
      if (!p || !p.img || !p.img.complete || !p.img.naturalWidth) return;
      var pw = state.w, ph = state.h;
      var cx = state.x;
      var trimBottomPad = p.trim ? p.trim.bottom * ph : 0;
      var py = state.y + trimBottomPad;
      var pivotY = state.y - ph / 2;
      withRotation(ctx, cx, pivotY, state.rot || 0, function () {
        ctx.drawImage(p.img, cx - pw / 2, py - ph, pw, ph);
      });
    });
  }

  return {
    ANGLE_PRESETS: ANGLE_PRESETS,
    setAngle: setAngle,
    configureZone: configureZone,
    setBackground: setBackground,
    getRawBackgroundRGB: getRawBackgroundRGB,
    setShadowColorRGB: setShadowColorRGB,
    getShadowColorRGB: getShadowColorRGB,
    unlockShadowColor: unlockShadowColor,
    registerProduct: registerProduct,
    removeProduct: removeProduct,
    getType: getType,
    renderScene: renderScene,
    renderPhotosOnly: renderPhotosOnly,
    _products: products
  };
})();


/* SOURCE: src/ground-shadow.js */
/* ============================================================
 * BN Shadow Plugin — 商品貼地陰影（引擎：js/shadow-plugin.js，來自 shadow-module）
 * ------------------------------------------------------------
 * 做法：陰影不是在版位 iframe 裡即時畫，而是「烘進商品圖」——
 *   p.baseSrc = 去背/裁切後的商品原圖（沒有陰影）
 *   p.src     = 原圖 + 陰影 合成後的 PNG（版位、下載、存檔全部直接用這張）
 *   p.meta.groundShadow = {enabled, angle, offsetX, offsetY, scaleX, scaleY, color}
 *   p.meta.rotate       = 旋轉角度（度，-180～180）；管線固定是 baseSrc → 旋轉 → 影子 → p.src
 * 這樣 layout-runtime / 下載 / 狀態存檔完全不用改，陰影自然跟著商品走。
 *
 * 對外：
 *   internal.groundShadow.DEFAULT                 預設參數
 *   internal.groundShadow.compose(baseSrc, cfg)   → Promise<{src, ratio, w, h}>
 *   internal.groundShadow.applyToProduct(p, cfg)  → Promise（更新 p.src/p.ratio/p.meta）
 *   internal.groundShadow.openEditor(p, onApplied) 開啟「編輯影子」視窗
 * ============================================================ */
(function(){
  'use strict';
  var internal = window.__BN_IMAGE_KIT_INTERNALS__ = window.__BN_IMAGE_KIT_INTERNALS__ || {};
  if(internal.groundShadow) return;

  var DEFAULT = { enabled:true, angle:'left', offsetX:0, offsetY:0, scaleX:1, scaleY:1, color:'#5a5a5a' };
  var ANGLES = [{v:'left',label:'左'},{v:'top',label:'中'},{v:'right',label:'右'}];

  var css = [
    '#bnik-shadow-modal{display:none;position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:100060;align-items:center;justify-content:center;backdrop-filter:blur(4px)}',
    '#bnik-shadow-modal.show{display:flex}',
    '.bnik-shadow-box{background:#13161f;border:1px solid #252b3d;border-radius:14px;width:min(860px,94vw);max-height:92vh;display:flex;flex-direction:column;box-shadow:0 24px 70px rgba(0,0,0,.6);overflow:hidden;color:#e6e8ef;font-size:12px}',
    '.bnik-shadow-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #252b3d}',
    '.bnik-shadow-head h3{margin:0;font-size:14px;font-weight:700}',
    '.bnik-shadow-close{background:transparent;border:0;color:#8b949e;font-size:20px;cursor:pointer;line-height:1}',
    '.bnik-shadow-body{display:flex;gap:16px;padding:14px 16px;overflow:auto;min-height:0}',
    '.bnik-shadow-preview{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;border-radius:10px;border:1px solid #252b3d;background:#e8e4df;background-image:linear-gradient(45deg,rgba(0,0,0,.04) 25%,transparent 25%,transparent 75%,rgba(0,0,0,.04) 75%),linear-gradient(45deg,rgba(0,0,0,.04) 25%,transparent 25%,transparent 75%,rgba(0,0,0,.04) 75%);background-size:20px 20px;background-position:0 0,10px 10px;min-height:320px;position:relative}',
    '.bnik-shadow-preview canvas{max-width:100%;max-height:60vh;display:block}',
    '.bnik-shadow-preview .bnik-shadow-busy{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.25);color:#fff;font-size:12px}',
    '.bnik-shadow-preview.busy .bnik-shadow-busy{display:flex}',
    '.bnik-shadow-ctrl{width:250px;flex-shrink:0;display:flex;flex-direction:column;gap:10px}',
    '.bnik-shadow-ctrl label{display:flex;justify-content:space-between;align-items:center;color:#8b949e;font-size:11px;margin-bottom:3px}',
    '.bnik-shadow-ctrl label b{color:#e6e8ef;font-weight:600}',
    '.bnik-shadow-ctrl input[type=range]{width:100%}',
    '.bnik-shadow-seg{display:flex;gap:4px}',
    '.bnik-shadow-seg button{flex:1;padding:6px 0;background:#1c2333;border:1px solid #30363d;border-radius:6px;color:#8b949e;cursor:pointer;font-size:12px}',
    '.bnik-shadow-seg button.active{background:#1f6feb;border-color:#1f6feb;color:#fff}',
    '.bnik-shadow-toggle{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:#e6e8ef;cursor:pointer}',
    '.bnik-shadow-row{display:flex;align-items:center;gap:8px}',
    '.bnik-shadow-row input[type=color]{width:36px;height:26px;padding:0;border:1px solid #30363d;border-radius:5px;background:transparent;cursor:pointer}',
    '.bnik-shadow-hint{font-size:10px;color:#6e7681;line-height:1.5}',
    '.bnik-shadow-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 16px;border-top:1px solid #252b3d}',
    '.bnik-shadow-foot .r{display:flex;gap:8px}',
    '.bnik-shadow-btn{padding:7px 14px;border-radius:7px;border:1px solid #30363d;background:#1c2333;color:#e6e8ef;cursor:pointer;font-size:12px}',
    '.bnik-shadow-btn.primary{background:#1f6feb;border-color:#1f6feb;color:#fff;font-weight:600}',
    '.bnik-shadow-btn.ghost{background:transparent;color:#8b949e}',
    '.bnik-shadow-btn:disabled{opacity:.5;cursor:default}'
  ].join('\n');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  /* ── 引擎載入 ── */
  function ensureEngine(){
    return internal.shadowEngine ? Promise.resolve() : Promise.reject(new Error('請先載入 shadow-engine.js，或使用 dist/bn-image-kit.js。'));
  }

  function loadImg(src){
    return new Promise(function(res, rej){
      var i = new Image();
      i.onload = function(){ res(i); };
      i.onerror = function(){ rej(new Error('image load failed')); };
      if(/^https?:/i.test(src)) i.crossOrigin = 'anonymous';
      i.src = src;
    });
  }
  function hexToRgbStr(hex){
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex||'').trim());
    if(!m) return '90,90,90';
    var n = parseInt(m[1], 16);
    return ((n>>16)&255) + ',' + ((n>>8)&255) + ',' + (n&255);
  }
  function normCfg(cfg){
    var c = {};
    Object.keys(DEFAULT).forEach(function(k){ c[k] = (cfg && cfg[k] !== undefined && cfg[k] !== null) ? cfg[k] : DEFAULT[k]; });
    c.enabled = !!c.enabled;
    if(['left','top','right'].indexOf(c.angle) === -1) c.angle = DEFAULT.angle;
    c.offsetX = clamp(Number(c.offsetX)||0, -0.5, 0.5);
    c.offsetY = clamp(Number(c.offsetY)||0, -0.5, 0.5);
    c.scaleX = clamp(Number(c.scaleX)||1, 0.3, 2.5);
    c.scaleY = clamp(Number(c.scaleY)||1, 0.3, 2.5);
    return c;
  }
  function clamp(v, a, b){ return Math.max(a, Math.min(b, v)); }

  /* 把合成後透明邊裁掉（alpha>2 才算有內容），回傳裁切後 canvas */
  function trimCanvas(c, keepRect){
    var w = c.width, h = c.height;
    var d;
    try{ d = c.getContext('2d').getImageData(0,0,w,h).data; }catch(_){ return c; }
    var x0 = w, y0 = h, x1 = -1, y1 = -1;
    for(var y=0;y<h;y++){
      for(var x=0;x<w;x++){
        if(d[(y*w+x)*4+3] > 2){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
      }
    }
    if(x1 < 0) return c;
    if(keepRect){
      x0 = Math.min(x0, keepRect.x); y0 = Math.min(y0, keepRect.y);
      x1 = Math.max(x1, keepRect.x + keepRect.w - 1); y1 = Math.max(y1, keepRect.y + keepRect.h - 1);
    }
    var tw = x1-x0+1, th = y1-y0+1;
    var o = document.createElement('canvas'); o.width = tw; o.height = th;
    o.getContext('2d').drawImage(c, x0, y0, tw, th, 0, 0, tw, th);
    o._offX = x0; o._offY = y0;
    return o;
  }

  var _seq = 0;
  /* 合成：商品原圖 + 貼地陰影 → canvas（enabled=false 時直接回原圖） */
  var renderQueue = Promise.resolve();
  function composeCanvas(img, cfg){
    var job = renderQueue.catch(function(){}).then(function(){ return composeCanvasNow(img,cfg); });
    renderQueue = job; return job;
  }
  function composeCanvasNow(img, cfg){
    cfg = normCfg(cfg);
    var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    var out = document.createElement('canvas');
    if(!cfg.enabled || !W || !H){
      out.width = W; out.height = H;
      out.getContext('2d').drawImage(img, 0, 0);
      out._productRect = {x:0,y:0,w:W,h:H};
      return Promise.resolve(out);
    }
    return ensureEngine().then(function(){
      var SP = internal.shadowEngine;
      var id = 'bnshadow_' + (++_seq);
      return SP.registerProduct(id, img, 'product').then(function(p){
        if(!p) throw new Error('無法建立商品陰影輪廓');
        try {
        var trim = (p && p.trim) || {top:0,bottom:0,left:0,right:0};
        var angleDeg = SP.ANGLE_PRESETS[cfg.angle] || 0;
        var shear = Math.abs(Math.tan(angleDeg*Math.PI/180*0.55));
        var padX = Math.ceil(shear*H*cfg.scaleY + W*Math.max(0,cfg.scaleX-1)/2 + 0.08*H + Math.abs(cfg.offsetX)*W + 40);
        var padTop = Math.ceil(0.5*H*cfg.scaleY + Math.abs(cfg.offsetY)*H + 20);
        var padBottom = Math.ceil(0.08*H + Math.abs(cfg.offsetY)*H + 24);
        out.width = W + padX*2; out.height = padTop + H + padBottom;
        var ctx = out.getContext('2d');

        var groundX = padX + W/2;
        var groundY = padTop + H - trim.bottom*H; /* 去背內容真正碰地的那條線 */
        SP.setShadowColorRGB(hexToRgbStr(cfg.color));
        SP.setAngle(cfg.angle);
        SP.renderScene(ctx, [{
          id:id,
          x: groundX + cfg.offsetX*W,
          y: groundY + cfg.offsetY*H,
          w: W, h: H,
          groundAnchorX: groundX, groundAnchorY: groundY,
          shadowScaleX: cfg.scaleX, shadowScaleY: cfg.scaleY
        }], true);
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(img, padX, padTop, W, H);


        var trimmed = trimCanvas(out, {x:padX, y:padTop, w:W, h:H});
        trimmed._productRect = {x: padX - (trimmed._offX||0), y: padTop - (trimmed._offY||0), w:W, h:H};
        return trimmed;
        } finally { SP.removeProduct(id); }
      });
    });
  }

  /* 先裁掉商品原圖的透明邊，讓商品範圍（productRect）在任何角度都貼住商品本身 */
  function trimDataUrl(src){
    return loadImg(src).then(function(img){
      var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
      if(!W || !H) return src;
      var c = document.createElement('canvas'); c.width = W; c.height = H;
      c.getContext('2d').drawImage(img, 0, 0);
      return trimCanvas(c).toDataURL('image/png');
    });
  }

  function compose(baseSrc, cfg){
    return trimDataUrl(baseSrc).then(loadImg).then(function(img){
      return composeCanvas(img, cfg).then(function(c){
        return { src: c.toDataURL('image/png'), ratio: c.width/Math.max(1,c.height), w:c.width, h:c.height, productRect:c._productRect };
      });
    });
  }

  /* 旋轉：把「沒有影子的原圖」轉成指定角度，輸出外接矩形大小的透明 PNG。
     角度永遠從 baseSrc 重算（不是在已經轉過的圖上再轉），所以反覆調整不會累積模糊。
     影子一定要在旋轉之後才合成，貼地陰影才會貼在旋轉後的新底邊，空間感才正確。 */
  function normRotate(deg){
    deg = Number(deg) || 0;
    if(!isFinite(deg)) return 0;
    deg = ((deg % 360) + 360) % 360;
    if(deg > 180) deg -= 360;
    return Math.round(deg * 10) / 10;
  }
  function rotateImage(src, deg){
    deg = normRotate(deg);
    if(!deg) return Promise.resolve(src);
    return loadImg(src).then(function(img){
      var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
      if(!W || !H) return src;
      var rad = deg * Math.PI / 180;
      var cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
      var bw = Math.max(1, Math.ceil(W * cos + H * sin));
      var bh = Math.max(1, Math.ceil(W * sin + H * cos));
      var c = document.createElement('canvas');
      c.width = bw; c.height = bh;
      var ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(bw / 2, bh / 2);
      ctx.rotate(rad);
      ctx.drawImage(img, -W / 2, -H / 2, W, H);
      /* 外接矩形四角是透明的，裁到實際商品內容，商品範圍（productRect）才會貼住商品本身 */
      var tc = trimCanvas(c);
      return tc.toDataURL('image/png');
    });
  }

  /* 套到 _bnProducts 的一筆商品：以 p.baseSrc（沒有陰影的原圖）為基底，
     先依 p.meta.rotate 旋轉，再重新合成影子。 */
  function applyToProduct(p, cfg){
    if(!p) return Promise.resolve(p);
    cfg = normCfg(cfg);
    var base = p.baseSrc || (p.meta && p.meta.baseSrc) || p.src;
    var rot = normRotate(p.meta && p.meta.rotate);
    return rotateImage(base, rot).then(function(rotated){
      return compose(rotated, cfg);
    }).then(function(r){
      p.baseSrc = base;
      p.meta = p.meta || {};
      p.meta.baseSrc = base;
      p.meta.groundShadow = cfg;
      p.meta.rotate = rot;
      p.meta.productRect = r.productRect; /* 商品本身的範圍（不含影子）*/
      p.src = r.src;
      p.ratio = r.ratio; /* 包含影子的比例 */
      return p;
    });
  }

  /* ── 編輯視窗 ── */
  var modal = null, ui = {};
  function buildModal(){
    if(modal) return modal;
    modal = document.createElement('div');
    modal.id = 'bnik-shadow-modal';
    modal.innerHTML = [
      '<div class="bnik-shadow-box">',
      '  <div class="bnik-shadow-head"><h3>編輯影子</h3><button class="bnik-shadow-close" data-act="cancel" title="取消">×</button></div>',
      '  <div class="bnik-shadow-body">',
      '    <div class="bnik-shadow-preview" data-role="preview"><canvas data-role="canvas"></canvas><div class="bnik-shadow-busy">計算陰影中…</div></div>',
      '    <div class="bnik-shadow-ctrl">',
      '      <label class="bnik-shadow-toggle"><input type="checkbox" data-role="enabled"> 開啟商品影子</label>',
      '      <div><label>光源角度</label><div class="bnik-shadow-seg" data-role="angle"></div></div>',
      '      <div><label>陰影左右位移 <b data-role="offsetXVal"></b></label><input type="range" data-role="offsetX" min="-30" max="30" step="1"></div>',
      '      <div><label>陰影上下位移 <b data-role="offsetYVal"></b></label><input type="range" data-role="offsetY" min="-30" max="30" step="1"></div>',
      '      <div><label>陰影寬度 <b data-role="scaleXVal"></b></label><input type="range" data-role="scaleX" min="50" max="200" step="5"></div>',
      '      <div><label>陰影長度 <b data-role="scaleYVal"></b></label><input type="range" data-role="scaleY" min="50" max="200" step="5"></div>',
      '      <div><label>陰影顏色</label><div class="bnik-shadow-row"><input type="color" data-role="color"><span data-role="colorVal"></span></div></div>',
      '      <div><label>預覽背景色（僅預覽用）</label><div class="bnik-shadow-row"><input type="color" data-role="bg" value="#e8e4df"></div></div>',
      '      <div class="bnik-shadow-hint">「中」角度沿用原工具的接地陰影設定，部分位移與長度參數不生效。陰影會合成進商品圖，版位上與下載結果一致。</div>',
      '    </div>',
      '  </div>',
      '  <div class="bnik-shadow-foot">',
      '    <button class="bnik-shadow-btn ghost" data-act="reset">重設為預設</button>',
      '    <div class="r"><button class="bnik-shadow-btn" data-act="cancel">取消</button><button class="bnik-shadow-btn primary" data-act="apply">套用</button></div>',
      '  </div>',
      '</div>'
    ].join('');
    document.body.appendChild(modal);
    ['preview','canvas','enabled','angle','offsetX','offsetY','scaleX','scaleY','color','bg','offsetXVal','offsetYVal','scaleXVal','scaleYVal','colorVal'].forEach(function(k){
      ui[k] = modal.querySelector('[data-role="'+k+'"]');
    });
    ANGLES.forEach(function(a){
      var b = document.createElement('button'); b.type = 'button'; b.textContent = a.label; b.dataset.angle = a.v;
      b.addEventListener('click', function(){ state.cfg.angle = a.v; syncUI(); schedulePreview(); });
      ui.angle.appendChild(b);
    });
    ui.enabled.addEventListener('change', function(){ state.cfg.enabled = ui.enabled.checked; syncUI(); schedulePreview(); });
    ['offsetX','offsetY'].forEach(function(k){ ui[k].addEventListener('input', function(){ state.cfg[k] = Number(ui[k].value)/100; syncUI(); schedulePreview(); }); });
    ['scaleX','scaleY'].forEach(function(k){ ui[k].addEventListener('input', function(){ state.cfg[k] = Number(ui[k].value)/100; syncUI(); schedulePreview(); }); });
    ui.color.addEventListener('input', function(){ state.cfg.color = ui.color.value; syncUI(); schedulePreview(); });
    ui.bg.addEventListener('input', function(){ ui.preview.style.backgroundColor = ui.bg.value; });
    modal.addEventListener('click', function(e){
      var act = e.target && e.target.getAttribute && e.target.getAttribute('data-act');
      if(e.target === modal){ close(); return; }
      if(act === 'cancel') close();
      else if(act === 'reset'){ state.cfg = normCfg(DEFAULT); syncUI(); schedulePreview(); }
      else if(act === 'apply') apply();
    });
    document.addEventListener('keydown', function(e){ if(e.key === 'Escape' && modal.classList.contains('show')) close(); });
    return modal;
  }

  var state = { cfg: normCfg(DEFAULT), img:null, product:null, onApplied:null, previewTimer:null, previewSeq:0 };

  function syncUI(){
    var c = state.cfg;
    ui.enabled.checked = c.enabled;
    Array.prototype.forEach.call(ui.angle.children, function(b){ b.classList.toggle('active', b.dataset.angle === c.angle); });
    ui.offsetX.value = Math.round(c.offsetX*100); ui.offsetXVal.textContent = Math.round(c.offsetX*100) + '%';
    ui.offsetY.value = Math.round(c.offsetY*100); ui.offsetYVal.textContent = Math.round(c.offsetY*100) + '%';
    ui.scaleX.value = Math.round(c.scaleX*100); ui.scaleXVal.textContent = Math.round(c.scaleX*100) + '%';
    ui.scaleY.value = Math.round(c.scaleY*100); ui.scaleYVal.textContent = Math.round(c.scaleY*100) + '%';
    ui.color.value = c.color; ui.colorVal.textContent = c.color;
    var dis = !c.enabled;
    [ui.offsetX, ui.offsetY, ui.scaleX, ui.scaleY, ui.color].forEach(function(el){ el.disabled = dis; });
    Array.prototype.forEach.call(ui.angle.children, function(b){ b.disabled = dis; });
  }

  function schedulePreview(){
    clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(renderPreview, 60);
  }
  function renderPreview(){
    if(!state.img) return;
    var seq = ++state.previewSeq;
    ui.preview.classList.add('busy');
    /* 預覽用縮小版（最長邊 520px）算，拖滑桿才不會卡；套用時才用原尺寸合成 */
    var img = state.previewImg || state.img;
    composeCanvas(img, state.cfg).then(function(c){
      if(seq !== state.previewSeq || !state.product) return;
      ui.canvas.width = c.width; ui.canvas.height = c.height;
      var cx = ui.canvas.getContext('2d');
      cx.clearRect(0,0,c.width,c.height);
      cx.drawImage(c, 0, 0);
      ui.preview.classList.remove('busy');
    }).catch(function(err){
      ui.preview.classList.remove('busy');
      console.warn('[bnik-shadow] preview failed', err);
    });
  }
  function makePreviewImg(img){
    var max = 520, W = img.naturalWidth, H = img.naturalHeight;
    var s = Math.min(1, max/Math.max(W,H));
    if(s >= 1) return Promise.resolve(img);
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W*s)); c.height = Math.max(1, Math.round(H*s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return loadImg(c.toDataURL('image/png'));
  }

  function openEditor(p, onApplied, onClosed){
    if(state.product) close();
    if(!p) return;
    buildModal();
    state.product = p;
    state.onApplied = onApplied || null;
    state.onClosed = onClosed || null;
    state.session = (state.session || 0) + 1;
    var session = state.session;
    var applyBtn = modal.querySelector('[data-act="apply"]');
    applyBtn.disabled = false; applyBtn.textContent = '套用';
    state.cfg = normCfg((p.meta && p.meta.groundShadow) || {});
    state.img = null; state.previewImg = null;
    ui.preview.style.backgroundColor = ui.bg.value;
    ui.canvas.width = 1; ui.canvas.height = 1;
    syncUI();
    modal.classList.add('show');
    var base = p.baseSrc || (p.meta && p.meta.baseSrc) || p.src;
    ensureEngine().then(function(){ return rotateImage(base, p.meta && p.meta.rotate); }).then(loadImg).then(function(img){
      if(state.product !== p || state.session !== session) return;
      state.img = img;
      return makePreviewImg(img).then(function(pi){ if(state.product !== p || state.session !== session) return; state.previewImg = pi; renderPreview(); });
    }).catch(function(err){
      console.warn('[bnik-shadow] open failed', err);
      alert('影子編輯器載入失敗：' + (err && err.message || err));
      close();
    });
  }
  function close(accepted){
    if(!modal) return;
    var onClosed = state.onClosed; state.onClosed = null;
    state.session = (state.session || 0) + 1;
    state.previewSeq++;
    modal.classList.remove('show');
    state.product = null; state.img = null; state.previewImg = null; state.onApplied = null;
    clearTimeout(state.previewTimer);
    if(typeof onClosed === 'function') onClosed(!!accepted);
  }
  function apply(){
    var p = state.product, cb = state.onApplied, cfg = normCfg(state.cfg), session = state.session;
    if(!p) { close(); return; }
    var btn = modal.querySelector('[data-act="apply"]');
    btn.disabled = true; btn.textContent = '合成中…';
    applyToProduct(p, cfg).then(function(){
      if(state.session !== session) return;
      btn.disabled = false; btn.textContent = '套用';
      close(true);
      if(typeof cb === 'function') cb(p);
    }).catch(function(err){
      btn.disabled = false; btn.textContent = '套用';
      console.warn('[bnik-shadow] apply failed', err);
      alert('影子套用失敗：' + (err && err.message || err));
    });
  }

  internal.groundShadow = {
    DEFAULT: DEFAULT,
    normalize: normCfg,
    ensureEngine: ensureEngine,
    compose: compose,
    rotateImage: rotateImage,
    normalizeRotate: normRotate,
    applyToProduct: applyToProduct,
    openEditor: openEditor,
    close: close
  };
})();

/* Standalone layout and focus safeguards. */
(function(){var s=document.createElement("style");s.textContent="@media(max-width:650px){.bnik-shadow-body{flex-direction:column}.bnik-shadow-ctrl{width:auto}.bnik-shadow-preview{min-height:180px}} #bnik-shadow-modal button,#bnik-shadow-modal input{font:inherit}";document.head.appendChild(s);})();


/* SOURCE: src/pixel-editor.js */

/*!
 * HBN Product Editor Plugin
 * External plugin replacement for HBN product image editor.
 * Standalone adaptation: pixel tools retained; ground shadows use ground-shadow.js.
 */
(function(){
  const internal = window.__BN_IMAGE_KIT_INTERNALS__ = window.__BN_IMAGE_KIT_INTERNALS__ || {};
  if (internal.pixelEditor) return;

  const css = `
  .bnik-pixel-modal{position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:100050;display:none;align-items:center;justify-content:center;font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}
  .bnik-pixel-modal.open{display:flex;}
  .bnik-pixel-panel{width:min(96vw,1120px);height:min(94vh,860px);background:#111827;color:#e5e7eb;border-radius:18px;box-shadow:0 24px 70px rgba(0,0,0,.45);display:grid;grid-template-rows:auto 1fr auto;overflow:hidden;border:1px solid rgba(255,255,255,.12);}
  .bnik-pixel-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px;border-bottom:1px solid rgba(255,255,255,.12);background:#0f172a;}
  .bnik-pixel-toolbar button{appearance:none;border:1px solid rgba(255,255,255,.16);background:#1f2937;color:#e5e7eb;padding:8px 11px;border-radius:10px;font-weight:700;font-size:13px;cursor:pointer;}
  .bnik-pixel-toolbar button.active{border-color:#38bdf8;background:rgba(56,189,248,.18);}
  .bnik-pixel-toolbar button.danger{border-color:rgba(251,113,133,.6);color:#fecdd3;}
  .bnik-pixel-toolbar label{display:inline-flex;align-items:center;gap:6px;color:#94a3b8;font-size:13px;}
  .bnik-pixel-toolbar input[type=range]{width:110px;}
  .bnik-pixel-control-group{display:inline-flex;align-items:center;gap:8px;flex:0 0 auto;}
  .bnik-pixel-tool-separator{width:1px;height:28px;background:rgba(255,255,255,.16);margin:0 2px;}
  .bnik-pixel-history{margin-left:auto;display:inline-flex;align-items:center;gap:6px;padding-left:12px;border-left:1px solid rgba(255,255,255,.18);}
  .bnik-pixel-history button{background:#fff !important;color:#111827 !important;border-color:#fff !important;box-shadow:0 1px 4px rgba(0,0,0,.18);}
  .bnik-pixel-history button.active{background:#fff !important;color:#111827 !important;border-color:#fff !important;}
  .bnik-pixel-history button:disabled{background:#fff !important;color:#fff !important;border-color:rgba(255,255,255,.5) !important;opacity:.35;}
  .bnik-pixel-chip{width:18px;height:18px;border-radius:99px;border:1px solid rgba(255,255,255,.2);background:transparent;}
  .bnik-pixel-workspace{position:relative;min-height:0;margin:12px;border-radius:16px;border:1px solid #d1d5db;overflow:hidden;display:flex;align-items:center;justify-content:center;background-color:#fff;background-image:linear-gradient(45deg,#e5e7eb 25%,transparent 25%),linear-gradient(-45deg,#e5e7eb 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e5e7eb 75%),linear-gradient(-45deg,transparent 75%,#e5e7eb 75%);background-size:20px 20px;background-position:0 0,0 10px,10px -10px,-10px 0;}
  .bnik-pixel-workspace canvas{position:relative;z-index:2;display:block;max-width:100%;max-height:100%;width:auto;height:auto;touch-action:none;border-radius:10px;}
  .bnik-pixel-status{display:flex;justify-content:space-between;gap:10px;padding:10px 14px;border-top:1px solid rgba(255,255,255,.12);color:#94a3b8;font-size:13px;}
  .bnik-pixel-crop{position:absolute;border:2px solid #2563eb;background:rgba(37,99,235,.08);display:none;z-index:6;}
  .bnik-pixel-edge{position:absolute;background:rgba(37,99,235,.95);pointer-events:auto;}
  .bnik-pixel-edge.top,.bnik-pixel-edge.bottom{left:-8px;right:-8px;height:12px;cursor:ns-resize;}
  .bnik-pixel-edge.left,.bnik-pixel-edge.right{top:-8px;bottom:-8px;width:12px;cursor:ew-resize;}
  .bnik-pixel-edge.top{top:-7px}.bnik-pixel-edge.bottom{bottom:-7px}.bnik-pixel-edge.left{left:-7px}.bnik-pixel-edge.right{right:-7px}
  .bnik-pixel-edge:after{content:"";position:absolute;background:#fff;border-radius:99px;box-shadow:0 1px 4px rgba(0,0,0,.25);}
  .bnik-pixel-edge.top:after,.bnik-pixel-edge.bottom:after{width:42px;height:4px;left:50%;top:50%;transform:translate(-50%,-50%);}
  .bnik-pixel-edge.left:after,.bnik-pixel-edge.right:after{width:4px;height:42px;left:50%;top:50%;transform:translate(-50%,-50%);}
  .bnik-pixel-brush{position:absolute;border:2px solid rgba(255,255,255,.95);border-radius:99px;pointer-events:none;display:none;transform:translate(-50%,-50%);box-shadow:0 0 0 1px rgba(15,23,42,.8),0 0 14px rgba(56,189,248,.45);background:rgba(56,189,248,.08);z-index:8;}
  .bnik-pixel-shadow{position:absolute;display:none;pointer-events:none;z-index:1;touch-action:none;}
  .bnik-pixel-shadow.active{display:block;pointer-events:auto;outline:2px solid rgba(37,99,235,.95);outline-offset:2px;z-index:9;}
  .bnik-pixel-shadow img{width:100%;height:100%;display:block;user-select:none;pointer-events:none;}
  .bnik-pixel-handle{position:absolute;width:14px;height:14px;border:2px solid #2563eb;background:#fff;border-radius:99px;box-shadow:0 1px 4px rgba(0,0,0,.28);display:none;pointer-events:auto;z-index:10;}
  .bnik-pixel-shadow.active .bnik-pixel-handle{display:block;}
  .bnik-pixel-handle.nw{left:-9px;top:-9px;cursor:nwse-resize}.bnik-pixel-handle.ne{right:-9px;top:-9px;cursor:nesw-resize}.bnik-pixel-handle.sw{left:-9px;bottom:-9px;cursor:nesw-resize}.bnik-pixel-handle.se{right:-9px;bottom:-9px;cursor:nwse-resize}.bnik-pixel-handle.n{left:50%;top:-9px;transform:translateX(-50%);cursor:ns-resize}.bnik-pixel-handle.s{left:50%;bottom:-9px;transform:translateX(-50%);cursor:ns-resize}.bnik-pixel-handle.w{left:-9px;top:50%;transform:translateY(-50%);cursor:ew-resize}.bnik-pixel-handle.e{right:-9px;top:50%;transform:translateY(-50%);cursor:ew-resize}
  .bnik-pixel-shadow.active:after{content:"拖曳移動，拉控制點縮放/變形";position:absolute;left:50%;top:calc(100% + 10px);transform:translateX(-50%);white-space:nowrap;color:#111827;background:rgba(255,255,255,.94);border:1px solid #d1d5db;border-radius:999px;padding:4px 10px;font-size:12px;box-shadow:0 4px 12px rgba(0,0,0,.12);}
  .bnik-pixel-modal.shadow-editing canvas{pointer-events:none;}
  .bnik-pixel-toolbar button:disabled,.bnik-pixel-status button:disabled,.bnik-pixel-toolbar input:disabled{opacity:.38;cursor:not-allowed;filter:grayscale(.8);transform:none !important;}
  .bnik-pixel-toolbar label.is-disabled{opacity:.38;cursor:not-allowed;}
  .bnik-pixel-modal.crop-locked .bnik-pixel-panel{box-shadow:0 0 0 3px rgba(249,115,22,.35),0 24px 70px rgba(0,0,0,.45);}
  .bnik-pixel-modal.crop-locked [data-act="applyCrop"]{border-color:#fb923c !important;background:rgba(249,115,22,.18) !important;color:#fed7aa !important;box-shadow:0 0 0 2px rgba(249,115,22,.45),0 0 18px rgba(249,115,22,.35);}
  .bnik-pixel-crop-help{display:none;margin-left:4px;color:#fed7aa;background:rgba(249,115,22,.14);border:1px solid rgba(249,115,22,.45);border-radius:999px;padding:5px 9px;font-size:12px;font-weight:700;}
  .bnik-pixel-modal.crop-locked .bnik-pixel-crop-help{display:inline-flex;}
  .bnik-pixel-link-btn{border:0;background:#fff;color:#111827;padding:6px 10px;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer;margin-right:auto;}
  .bnik-pixel-nudge{position:fixed;inset:0;display:none;align-items:center;justify-content:center;z-index:100080;background:rgba(0,0,0,.55);}
  .bnik-pixel-nudge.show{display:flex;}
  .bnik-pixel-nudge-box{position:relative;width:300px;height:200px;background:#0000;border-radius:10px;overflow:hidden;box-shadow:none;}
  .bnik-pixel-nudge-box img{width:100%;height:100%;object-fit:cover;cursor:pointer;display:block;}
  .bnik-pixel-nudge-close{position:absolute;right:6px;top:6px;width:28px;height:28px;border-radius:999px;background:#111;color:#fff;border:0;cursor:pointer;font-size:16px;line-height:28px;text-align:center;}
  `;

  const html = `
    <div class="bnik-pixel-panel">
      <div class="bnik-pixel-toolbar">
        <span class="bnik-pixel-control-group bnik-pixel-eraser-group">
          <button data-act="eraser">橡皮擦</button>
          <label>橡皮擦 <strong data-role="brushVal">32px</strong><input data-role="brush" type="range" min="5" max="90" value="32"></label>
        </span>
        <button data-act="crop">裁切模式</button>
        <button data-act="applyCrop">套用裁切</button>
        <span class="bnik-pixel-crop-help">請按「套用裁切」完成裁切後，其他工具才會恢復</span>
        <span class="bnik-pixel-tool-separator"></span>
        <button data-act="autoBg">自動去背</button>
        <span class="bnik-pixel-control-group bnik-pixel-pickbg-group">
          <button data-act="pickBg">點選顏色去背</button>
          <label>選取色 <span data-role="chip" class="bnik-pixel-chip"></span></label>
          <label>去背容差 <input data-role="tol" type="range" min="10" max="120" value="48"></label>
        </span>
        <button data-act="shadow">加 / 編輯影子</button>
        <button data-act="reset" class="danger">重作</button>
        <span class="bnik-pixel-history">
          <button data-act="undo">回上一步</button>
          <button data-act="redo">下一步</button>
        </span>
      </div>
      <div class="bnik-pixel-workspace" data-role="wrap">
        <div class="bnik-pixel-shadow" data-role="shadowLayer">
          <img data-role="shadowImg" alt="shadow">
          <span class="bnik-pixel-handle nw" data-handle="nw"></span>
          <span class="bnik-pixel-handle n" data-handle="n"></span>
          <span class="bnik-pixel-handle ne" data-handle="ne"></span>
          <span class="bnik-pixel-handle e" data-handle="e"></span>
          <span class="bnik-pixel-handle se" data-handle="se"></span>
          <span class="bnik-pixel-handle s" data-handle="s"></span>
          <span class="bnik-pixel-handle sw" data-handle="sw"></span>
          <span class="bnik-pixel-handle w" data-handle="w"></span>
        </div>
        <canvas data-role="canvas"></canvas>
        <div class="bnik-pixel-crop" data-role="cropBox">
          <div class="bnik-pixel-edge top" data-edge="top"></div>
          <div class="bnik-pixel-edge right" data-edge="right"></div>
          <div class="bnik-pixel-edge bottom" data-edge="bottom"></div>
          <div class="bnik-pixel-edge left" data-edge="left"></div>
        </div>
        <div class="bnik-pixel-brush" data-role="brushPreview"></div>
      </div>
      <div class="bnik-pixel-status">
        <span style="margin-right:auto">圖片處理在此瀏覽器內完成</span>
        <span data-role="status">Ready</span>
        <span>
          <button data-act="cancel" class="danger">取消</button>
          <button data-act="apply">完成套用</button>
        </span>
      </div>
    </div>
`;

  function ensureModal(){
    let modal = document.getElementById('bnikPixelEditor');
    if(modal) return modal;
    const style = document.createElement('style');
    style.id = 'bnik-pixel-style';
    style.textContent = css;
    document.head.appendChild(style);
    modal = document.createElement('div');
    modal.id = 'bnikPixelEditor';
    modal.className = 'bnik-pixel-modal';
    modal.innerHTML = html;
    document.body.appendChild(modal);
    return modal;
  }

  function makeEditor(){
    const modal = ensureModal();
    const $ = (sel) => modal.querySelector(sel);
    const canvas = $('[data-role="canvas"]');
    const ctx = canvas.getContext('2d', {willReadFrequently:true});
    const wrap = $('[data-role="wrap"]');
    const cropBox = $('[data-role="cropBox"]');
    const brushPreview = $('[data-role="brushPreview"]');
    const shadowLayer = $('[data-role="shadowLayer"]');
    const shadowImg = $('[data-role="shadowImg"]');
    const brush = $('[data-role="brush"]');
    const brushVal = $('[data-role="brushVal"]');
    const tol = $('[data-role="tol"]');
    const chip = $('[data-role="chip"]');
    const status = $('[data-role="status"]');

    let targetImg = null, targetBox = null, originalSrc = '';
    let callbacks = null, session = 0, ready = false;
    let mode = 'none', isDrawing=false, cropStart=null, cropEnd=null, activeCropEdge=null;
    let lastPointerPoint=null, pickedBgColor=null;
    let undoStack=[], redoStack=[];
    let shadowState=null, shadowLoaded=false, activeShadowHandle=null, isDraggingShadow=false, shadowPointerStart=null, shadowStartState=null;
    const minCropSize = 20;

    function setStatus(t){ status.textContent = t; }
    function hasImage(){ return ready && canvas.width > 0 && canvas.height > 0; }
    function setActive(){
      modal.querySelectorAll('[data-act]').forEach(b=>b.classList.remove('active'));
      const map = {eraser:'eraser', crop:'crop', removeBgPick:'pickBg', shadowEdit:'shadow'};
      const act = map[mode];
      if(act) modal.querySelector(`[data-act="${act}"]`)?.classList.add('active');
      shadowLayer.classList.toggle('active', mode === 'shadowEdit' && !!shadowState);
      modal.classList.toggle('shadow-editing', mode === 'shadowEdit' && !!shadowState);
      updateCropFocusState();
    }

    function updateCropFocusState(){
      const locked = mode === 'crop';
      modal.classList.toggle('crop-locked', locked);
      modal.querySelectorAll('button[data-act]').forEach(btn => {
        const act = btn.dataset.act;
        if(locked){
          // 裁切模式：只允許「套用裁切」，避免使用者在未套用前誤按其他工具。
          btn.disabled = act !== 'applyCrop';
        }else{
          // 非裁切模式：「套用裁切」沒有意義，平常維持反灰不可按。
          btn.disabled = act === 'applyCrop';
        }
      });
      modal.querySelectorAll('.bnik-pixel-toolbar input').forEach(input => {
        input.disabled = locked;
        const label = input.closest('label');
        if(label) label.classList.toggle('is-disabled', locked);
      });
    }

    function setMode(next){
      mode = mode === next ? 'none' : next;
      if(mode === 'crop' && hasImage()){
        if(!cropStart || !cropEnd) resetCropToImageBounds();
        updateCropBox();
      }else{
        cropBox.style.display = 'none';
        activeCropEdge = null;
      }
      setActive();
      updateBrushPreview(lastPointerPoint);
      if(mode === 'eraser') setStatus('橡皮擦模式：拖曳圖片即可擦除，白色圓圈為目前橡皮擦範圍');
      else if(mode === 'crop') setStatus('裁切模式：其他工具已暫停。調整範圍後，請按橘框「套用裁切」才會完成裁切。');
      else if(mode === 'removeBgPick') setStatus('點選顏色去背：請在圖片上點選想去除的背景顏色');
      else if(mode === 'shadowEdit') setStatus('影子模式：bg.png 寬度等於商品寬度，商品底部吸附點與 bg.png 高度中心點相接');
      else setStatus('Ready');
    }

    function updateCanvasCssSize(){
      if(!hasImage()) return;
      const pad = 28;
      const maxW = Math.max(100, wrap.clientWidth - pad);
      const maxH = Math.max(100, wrap.clientHeight - pad);
      const scale = Math.min(maxW / canvas.width, maxH / canvas.height, 1);
      canvas.style.width = Math.round(canvas.width * scale) + 'px';
      canvas.style.height = Math.round(canvas.height * scale) + 'px';
      updateCropBox();
      updateBrushPreview(lastPointerPoint);
      updateShadowLayer();
    }

    new ResizeObserver(updateCanvasCssSize).observe(wrap);

    function pushHistory(){
      if(!hasImage()) return;
      undoStack.push(canvas.toDataURL('image/png'));
      if(undoStack.length > 30) undoStack.shift();
      redoStack.length = 0;
    }

    function restoreFrom(url){
      const img = new Image();
      img.onload = ()=>{
        canvas.width = img.width; canvas.height = img.height;
        ctx.clearRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0);
        autoAttachShadowAfterImageChange();
        updateCanvasCssSize();
      };
      img.src = url;
    }

    function getCanvasPoint(evt){
      const rect = canvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(canvas.width, (evt.clientX - rect.left) * canvas.width / rect.width)),
        y: Math.max(0, Math.min(canvas.height, (evt.clientY - rect.top) * canvas.height / rect.height))
      };
    }

    function updateBrushPreview(p){
      if(!hasImage() || mode !== 'eraser' || !p){ brushPreview.style.display='none'; return; }
      const rect = canvas.getBoundingClientRect();
      const wrect = wrap.getBoundingClientRect();
      const scaleX = rect.width / canvas.width;
      const scaleY = rect.height / canvas.height;
      const size = Number(brush.value);
      const d = Math.max(2, size * ((scaleX + scaleY) / 2));
      brushPreview.style.width = d + 'px';
      brushPreview.style.height = d + 'px';
      brushPreview.style.left = (rect.left - wrect.left + p.x * scaleX) + 'px';
      brushPreview.style.top = (rect.top - wrect.top + p.y * scaleY) + 'px';
      brushPreview.style.display = 'block';
    }

    brush.addEventListener('input', ()=>{ brushVal.textContent = brush.value + 'px'; updateBrushPreview(lastPointerPoint); });

    function eraseAt(p){
      const size = Number(brush.value);
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(p.x, p.y, size/2, 0, Math.PI*2);
      ctx.fill();
      ctx.restore();
    }

    function resetCropToImageBounds(){
      cropStart = {x:0,y:0};
      cropEnd = {x:canvas.width,y:canvas.height};
    }

    function updateCropBox(){
      if(!cropStart || !cropEnd || mode !== 'crop') return;
      const rect = canvas.getBoundingClientRect();
      const wrect = wrap.getBoundingClientRect();
      const x1 = Math.min(cropStart.x,cropEnd.x), y1 = Math.min(cropStart.y,cropEnd.y);
      const x2 = Math.max(cropStart.x,cropEnd.x), y2 = Math.max(cropStart.y,cropEnd.y);
      const sx = rect.width / canvas.width, sy = rect.height / canvas.height;
      cropBox.style.left = (rect.left - wrect.left + x1 * sx) + 'px';
      cropBox.style.top = (rect.top - wrect.top + y1 * sy) + 'px';
      cropBox.style.width = Math.max(2, (x2 - x1) * sx) + 'px';
      cropBox.style.height = Math.max(2, (y2 - y1) * sy) + 'px';
      cropBox.style.display = 'block';
    }

    function resizeCropByEdge(edge, p){
      const left = Math.min(cropStart.x,cropEnd.x), right = Math.max(cropStart.x,cropEnd.x);
      const top = Math.min(cropStart.y,cropEnd.y), bottom = Math.max(cropStart.y,cropEnd.y);
      let l=left,r=right,t=top,b=bottom;
      if(edge === 'left') l = Math.min(Math.max(0,p.x), right-minCropSize);
      if(edge === 'right') r = Math.max(Math.min(canvas.width,p.x), left+minCropSize);
      if(edge === 'top') t = Math.min(Math.max(0,p.y), bottom-minCropSize);
      if(edge === 'bottom') b = Math.max(Math.min(canvas.height,p.y), top+minCropSize);
      cropStart = {x:l,y:t}; cropEnd = {x:r,y:b};
    }

    function colorDistance(a,b){ return Math.sqrt((a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2); }
    function setPickedColor(c){
      pickedBgColor = [c[0],c[1],c[2]];
      chip.style.background = `rgb(${pickedBgColor[0]},${pickedBgColor[1]},${pickedBgColor[2]})`;
    }

    function removeBgByColor(bg){
      if(!hasImage()) return;
      pushHistory();
      const tolerance = Number(tol.value);
      const imageData = ctx.getImageData(0,0,canvas.width,canvas.height);
      const d = imageData.data;
      for(let i=0;i<d.length;i+=4){
        const dist = colorDistance([d[i],d[i+1],d[i+2]], bg);
        if(dist < tolerance) d[i+3] = 0;
        else if(dist < tolerance + 22) d[i+3] = Math.max(0, d[i+3] * ((dist - tolerance) / 22));
      }
      ctx.putImageData(imageData,0,0);
      autoAttachShadowAfterImageChange();
    }

    function getVisibleImageBounds(){
      const imageData = ctx.getImageData(0,0,canvas.width,canvas.height);
      const d = imageData.data;
      let minX=canvas.width,minY=canvas.height,maxX=-1,maxY=-1;
      for(let y=0;y<canvas.height;y++){
        for(let x=0;x<canvas.width;x++){
          const a = d[(y*canvas.width+x)*4+3];
          if(a > 8){
            if(x<minX) minX=x; if(y<minY) minY=y; if(x>maxX) maxX=x; if(y>maxY) maxY=y;
          }
        }
      }
      if(maxX<0 || maxY<0) return {x:0,y:0,w:canvas.width,h:canvas.height,bottom:canvas.height};
      return {x:minX,y:minY,w:maxX-minX+1,h:maxY-minY+1,bottom:maxY+1};
    }

    function makeDefaultShadow(){
      const b = getVisibleImageBounds();
      const w = b.w;
      const h = Math.max(14, b.h * 0.10);
      return {x:b.x, y:b.bottom - h/2, w, h};
    }

    function attachShadowBelowProduct(){
      if(!shadowState) return;
      const b = getVisibleImageBounds();
      shadowState.w = b.w;
      shadowState.x = b.x;
      shadowState.y = b.bottom - shadowState.h / 2;
      shadowState = clampShadowState(shadowState);
      updateShadowLayer();
    }
    function autoAttachShadowAfterImageChange(){ if(shadowState) attachShadowBelowProduct(); }

    function getCanvasRectMetrics(){
      const rect = canvas.getBoundingClientRect();
      const wrect = wrap.getBoundingClientRect();
      return {left:rect.left-wrect.left, top:rect.top-wrect.top, scaleX:rect.width/canvas.width, scaleY:rect.height/canvas.height};
    }
    function updateShadowLayer(){
      if(!hasImage() || !shadowState){ shadowLayer.style.display='none'; shadowLayer.classList.remove('active'); return; }
      const m = getCanvasRectMetrics();
      shadowLayer.style.left = (m.left + shadowState.x*m.scaleX)+'px';
      shadowLayer.style.top = (m.top + shadowState.y*m.scaleY)+'px';
      shadowLayer.style.width = Math.max(2, shadowState.w*m.scaleX)+'px';
      shadowLayer.style.height = Math.max(2, shadowState.h*m.scaleY)+'px';
      shadowLayer.style.display = 'block';
      shadowLayer.classList.toggle('active', mode === 'shadowEdit');
    }
    function clampShadowState(s){
      s.w = Math.max(20, s.w);
      s.h = Math.max(8, s.h);
      s.x = Math.min(canvas.width-20, Math.max(-canvas.width, s.x));
      s.y = Math.min(canvas.height, Math.max(-canvas.height, s.y));
      return s;
    }
    function getVisibleBoundsFromCanvas(srcCanvas, alphaThreshold){
      const w = srcCanvas.width || 0, h = srcCanvas.height || 0;
      if(!w || !h) return {x:0,y:0,w:0,h:0,right:0,bottom:0,empty:true};
      const c = srcCanvas.getContext('2d', {willReadFrequently:true});
      const d = c.getImageData(0,0,w,h).data;
      const threshold = alphaThreshold == null ? 8 : alphaThreshold;
      let minX=w, minY=h, maxX=-1, maxY=-1;
      for(let y=0;y<h;y++){
        for(let x=0;x<w;x++){
          const a = d[(y*w+x)*4+3];
          if(a > threshold){
            if(x<minX) minX=x; if(y<minY) minY=y;
            if(x>maxX) maxX=x; if(y>maxY) maxY=y;
          }
        }
      }
      if(maxX < 0 || maxY < 0) return {x:0,y:0,w:w,h:h,right:w,bottom:h,empty:true};
      return {x:minX,y:minY,w:maxX-minX+1,h:maxY-minY+1,right:maxX+1,bottom:maxY+1,empty:false};
    }

    function trimCanvasToVisibleBounds(srcCanvas, pad){
      const b = getVisibleBoundsFromCanvas(srcCanvas, 8);
      if(b.empty) return srcCanvas;
      const p = Math.max(0, pad == null ? 0 : pad);
      const x = Math.max(0, b.x - p);
      const y = Math.max(0, b.y - p);
      const right = Math.min(srcCanvas.width, b.right + p);
      const bottom = Math.min(srcCanvas.height, b.bottom + p);
      const out = document.createElement('canvas');
      out.width = Math.max(1, right - x);
      out.height = Math.max(1, bottom - y);
      out.getContext('2d').drawImage(srcCanvas, x, y, out.width, out.height, 0, 0, out.width, out.height);
      out._trimX = x;
      out._trimY = y;
      out._visibleBounds = {x:x,y:y,w:out.width,h:out.height};
      return out;
    }

    function renderProductOnlyCanvas(){
      const out = document.createElement('canvas');
      out.width = canvas.width; out.height = canvas.height;
      out.getContext('2d').drawImage(canvas,0,0);
      const trimmed = trimCanvasToVisibleBounds(out, 0);
      trimmed._productOffsetX = 0;
      trimmed._productOffsetY = 0;
      trimmed._productW = trimmed.width;
      trimmed._productH = trimmed.height;
      trimmed._outputRatio = trimmed.width / Math.max(1, trimmed.height);
      return trimmed;
    }

    function renderWithShadowCanvas(){
      const productBounds = getVisibleImageBounds();
      const hasShadow = !!(shadowState && shadowLoaded);
      const minX = hasShadow ? Math.min(productBounds.x, shadowState.x) : productBounds.x;
      const minY = hasShadow ? Math.min(productBounds.y, shadowState.y) : productBounds.y;
      const maxX = hasShadow ? Math.max(productBounds.x + productBounds.w, shadowState.x + shadowState.w) : (productBounds.x + productBounds.w);
      const maxY = hasShadow ? Math.max(productBounds.y + productBounds.h, shadowState.y + shadowState.h) : (productBounds.y + productBounds.h);

      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.ceil(maxX - minX));
      out.height = Math.max(1, Math.ceil(maxY - minY));
      const o = out.getContext('2d');

      if(hasShadow){
        o.drawImage(shadowImg, shadowState.x - minX, shadowState.y - minY, shadowState.w, shadowState.h);
      }
      o.drawImage(canvas, -minX, -minY);

      const trimmed = trimCanvasToVisibleBounds(out, 0);
      const trimX = trimmed._trimX || 0;
      const trimY = trimmed._trimY || 0;
      /* Metadata for applyToTarget(): visible product remains at this offset inside the expanded shadow result. */
      trimmed._productOffsetX = (productBounds.x - minX) - trimX;
      trimmed._productOffsetY = (productBounds.y - minY) - trimY;
      trimmed._productW = productBounds.w;
      trimmed._productH = productBounds.h;
      trimmed._outputRatio = trimmed.width / Math.max(1, trimmed.height);
      return trimmed;
    }

    function applyCrop(){
      if(!hasImage() || !cropStart || !cropEnd) return;
      const x = Math.round(Math.min(cropStart.x,cropEnd.x));
      const y = Math.round(Math.min(cropStart.y,cropEnd.y));
      const w = Math.round(Math.abs(cropEnd.x-cropStart.x));
      const h = Math.round(Math.abs(cropEnd.y-cropStart.y));
      if(w<5 || h<5) return setStatus('裁切範圍太小');
      pushHistory();
      const imageData = ctx.getImageData(x,y,w,h);
      canvas.width=w; canvas.height=h;
      ctx.putImageData(imageData,0,0);
      cropStart=cropEnd=null; cropBox.style.display='none';
      autoAttachShadowAfterImageChange();
      setMode('none');
      updateCanvasCssSize();
      setStatus('裁切完成，影子已依商品重新吸附');
    }

    function resetToOriginal(){
      if(!originalSrc) return;
      const img = new Image();
      img.onload = ()=>{
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        ctx.clearRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0);
        undoStack = []; redoStack = [];
        pushHistory();
        shadowState = null;
        cropStart = cropEnd = null;
        chip.style.background = 'transparent';
        updateCanvasCssSize();
        setMode('none');
      };
      img.src = originalSrc;
    }

    function applyToTarget(requestShadow){
      if(!hasImage()) return;
      const out = renderProductOnlyCanvas();
      const result = {src:out.toDataURL('image/png'),width:out.width,height:out.height,requestShadow:!!requestShadow};
      const cb = callbacks;
      close(true);
      if(cb && cb.onApply) cb.onApply(result);
    }
    function close(accepted){
      session++; ready = false;
      const cb = callbacks; callbacks = null;
      modal.classList.remove('open');
      mode = 'none'; isDrawing = false; activeCropEdge = null;
      cropBox.style.display = 'none'; brushPreview.style.display = 'none';
      targetImg = null; targetBox = null; originalSrc = '';
      if(!accepted && cb && cb.onCancel) cb.onCancel();
    }
    document.addEventListener('keydown', e=>{
      if(e.key === 'Escape' && modal.classList.contains('open')) close(false);
    });

    canvas.addEventListener('pointerdown', e=>{
      if(!hasImage()) return;
      const p = getCanvasPoint(e);
      lastPointerPoint = p;
      if(mode === 'eraser'){
        pushHistory(); isDrawing = true; eraseAt(p);
      }else if(mode === 'crop'){
        if(!cropStart || !cropEnd) resetCropToImageBounds();
        updateCropBox();
      }else if(mode === 'removeBgPick'){
        const px = ctx.getImageData(Math.min(canvas.width-1,Math.floor(p.x)), Math.min(canvas.height-1,Math.floor(p.y)), 1, 1).data;
        setPickedColor(px); removeBgByColor(pickedBgColor); setStatus('點選顏色去背完成，影子已重新吸附');
      }
    });
    canvas.addEventListener('pointermove', e=>{
      if(!hasImage()) return;
      const p = getCanvasPoint(e);
      lastPointerPoint = p;
      updateBrushPreview(p);
      if(mode === 'eraser' && isDrawing) eraseAt(p);
    });
    window.addEventListener('pointerup', ()=>{
      if(isDrawing){ isDrawing=false; autoAttachShadowAfterImageChange(); setStatus('已擦除，影子已自動重新吸附'); }
      activeCropEdge = null;
    });
    canvas.addEventListener('pointerleave', ()=>{ lastPointerPoint=null; brushPreview.style.display='none'; });

    cropBox.addEventListener('pointerdown', e=>{
      const edge = e.target.dataset.edge;
      if(!edge || mode !== 'crop' || !hasImage()) return;
      e.preventDefault(); e.stopPropagation();
      activeCropEdge = edge;
      cropBox.setPointerCapture(e.pointerId);
    });
    cropBox.addEventListener('pointermove', e=>{
      if(!activeCropEdge || mode !== 'crop' || !hasImage()) return;
      e.preventDefault();
      const p = getCanvasPoint(e);
      resizeCropByEdge(activeCropEdge, p);
      updateCropBox();
    });
    cropBox.addEventListener('pointerup', e=>{
      activeCropEdge = null;
      try{ cropBox.releasePointerCapture(e.pointerId); }catch(_){}
    });

    function getWrapPoint(e){
      const r = wrap.getBoundingClientRect();
      return {x:e.clientX-r.left, y:e.clientY-r.top};
    }
    function resizeShadow(handle, dx, dy){
      const s = {...shadowStartState};
      if(handle.includes('e')) s.w = shadowStartState.w + dx;
      if(handle.includes('s')) s.h = shadowStartState.h + dy;
      if(handle.includes('w')){ s.x = shadowStartState.x + dx; s.w = shadowStartState.w - dx; }
      if(handle.includes('n')){ s.y = shadowStartState.y + dy; s.h = shadowStartState.h - dy; }
      shadowState = clampShadowState(s);
      updateShadowLayer();
    }
    shadowLayer.addEventListener('pointerdown', e=>{
      if(mode !== 'shadowEdit' || !shadowState) return;
      e.preventDefault(); e.stopPropagation();
      activeShadowHandle = e.target.dataset.handle || null;
      isDraggingShadow = !activeShadowHandle;
      const p = getWrapPoint(e), m = getCanvasRectMetrics();
      shadowPointerStart = {x:(p.x-m.left)/m.scaleX, y:(p.y-m.top)/m.scaleY};
      shadowStartState = {...shadowState};
      shadowLayer.setPointerCapture(e.pointerId);
    });
    shadowLayer.addEventListener('pointermove', e=>{
      if(mode !== 'shadowEdit' || !shadowState || !shadowPointerStart) return;
      e.preventDefault();
      const p = getWrapPoint(e), m = getCanvasRectMetrics();
      const cur = {x:(p.x-m.left)/m.scaleX, y:(p.y-m.top)/m.scaleY};
      const dx = cur.x - shadowPointerStart.x, dy = cur.y - shadowPointerStart.y;
      if(isDraggingShadow){
        shadowState = clampShadowState({...shadowStartState, x:shadowStartState.x+dx, y:shadowStartState.y+dy});
        updateShadowLayer();
      }else if(activeShadowHandle) resizeShadow(activeShadowHandle, dx, dy);
    });
    shadowLayer.addEventListener('pointerup', e=>{
      activeShadowHandle=null; isDraggingShadow=false; shadowPointerStart=null; shadowStartState=null;
      try{ shadowLayer.releasePointerCapture(e.pointerId); }catch(_){}
    });

    modal.addEventListener('click', e=>{
      const act = e.target.dataset.act;
      if(!act) return;
      if(act === 'eraser') setMode('eraser');
      if(act === 'crop') setMode('crop');
      if(act === 'applyCrop') applyCrop();
      if(act === 'autoBg'){
        if(!hasImage()) return;
        const imageData = ctx.getImageData(0,0,canvas.width,canvas.height);
        const d = imageData.data;
        const pts = [0,(canvas.width-1)*4,((canvas.height-1)*canvas.width)*4,((canvas.height*canvas.width)-1)*4];
        const bg = [0,0,0];
        pts.forEach(i=>{bg[0]+=d[i];bg[1]+=d[i+1];bg[2]+=d[i+2];});
        bg[0]=Math.round(bg[0]/4); bg[1]=Math.round(bg[1]/4); bg[2]=Math.round(bg[2]/4);
        setPickedColor(bg); removeBgByColor(bg); setStatus('自動去背完成，影子已重新吸附');
      }
      if(act === 'pickBg') setMode('removeBgPick');
      if(act === 'shadow') applyToTarget(true);
      if(act === 'undo'){
        if(undoStack.length <= 1) return setStatus('沒有可回復的步驟');
        redoStack.push(canvas.toDataURL('image/png')); restoreFrom(undoStack.pop()); setStatus('已回上一步');
      }
      if(act === 'redo'){
        if(!redoStack.length) return setStatus('沒有下一步');
        const next = redoStack.pop(); undoStack.push(canvas.toDataURL('image/png')); restoreFrom(next); setStatus('已到下一步');
      }
      if(act === 'reset') resetToOriginal();
      if(act === 'cancel') close(false);
      if(act === 'apply') applyToTarget(false);
    });

    function open(src, options){
      if(callbacks) close(false);
      callbacks = options || {}; originalSrc = src; ready = false;
      const token = ++session;
      canvas.width = canvas.height = 1;
      modal.classList.add('open');
      modal.querySelectorAll('button,input').forEach(b=>b.disabled=true);
      modal.querySelector('[data-act="cancel"]').disabled=false;
      setStatus('載入圖片中…');
      const img = new Image();
      img.onload = ()=>{
        if(token !== session || !callbacks) return;
        canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
        ctx.drawImage(img,0,0); ready = true;
        undoStack=[]; redoStack=[]; pushHistory();
        mode='none'; cropStart=cropEnd=null; shadowState=null;
        pickedBgColor=null; chip.style.background='transparent';
        modal.querySelectorAll('button,input').forEach(b=>b.disabled=false);
        setActive(); updateCanvasCssSize(); setStatus('裁切、擦除或去背後，按「完成套用」。');
      };
      img.onerror = ()=>{ if(token !== session) return; const cb=callbacks; close(true); if(cb && cb.onError)cb.onError(new Error('圖片載入失敗')); };
      if(/^https?:/i.test(src)) img.crossOrigin='anonymous';
      img.src=src;
    }
    return {open,close};
  }
  let instance = null;
  internal.pixelEditor = {
    open(src, options){ if(!instance) instance=makeEditor(); instance.open(src,options); },
    close(){ if(instance) instance.close(false); }
  };
})();

(function(){var s=document.createElement("style");s.textContent=".bnik-pixel-modal button{font-family:inherit}.bnik-pixel-status button{padding:8px 12px;border:1px solid #475569;border-radius:7px;background:#1e293b;color:#fff;cursor:pointer}.bnik-pixel-status button[data-act=apply]{background:#2563eb;border-color:#2563eb}@media(max-width:650px){.bnik-pixel-panel{height:96vh}.bnik-pixel-toolbar{gap:5px;padding:8px}.bnik-pixel-toolbar button{font-size:11px;padding:6px}.bnik-pixel-history{margin-left:0;padding-left:5px}.bnik-pixel-toolbar input[type=range]{width:74px}}";document.head.appendChild(s);})();


/* SOURCE: src/image-kit.js */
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

})();
