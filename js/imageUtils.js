/**
 * 图像与几何工具
 * 1) 边缘泛洪去白底（BFS Flood Fill）：只从图片四边向内清除连通的白色背景，
 *    绝不做全局阈值，避免抠穿白玫瑰/白百合/满天星/兔尾草内部的高光区域。
 * 2) 包装纸前层精准波浪裁切：沿实测 lipContour 像素对齐裁出前层翻折纸面，
 *    并在折边顶缘绘制像素风暖棕折线 + 袋口内壁柔和接触影，让花茎自然从纸袋内长出。
 * 3) 花头坐标换算与导出绘制辅助：确保 DOM 预览与 1080×1350 高清导出 100% 像素一致。
 */
(function () {
  'use strict';

  const WHITE_THRESHOLD = 238; // 三通道都 >= 238 视为近白
  const WHITE_TOLERANCE = 20;  // 且最大最小通道差 <= 20（排除浅彩色）

  function isNearWhite(data, i, threshold) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx >= threshold && (mx - mn) <= WHITE_TOLERANCE;
  }

  /**
   * 仅从四条边泛洪，清除与边界连通的近白像素。
   * 若四角本来就是透明的（素材已抠好），直接跳过，不做任何处理。
   */
  function removeWhiteBackgroundFromEdges(canvas, opts) {
    const threshold = (opts && opts.threshold) || WHITE_THRESHOLD;
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || !w || !h) return { removed: 0, skipped: true };

    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    // 四角均透明 => 已经是透明底素材，无需去白底
    const corners = [0, (w - 1) * 4, ((h - 1) * w) * 4, ((h - 1) * w + (w - 1)) * 4];
    let opaqueCorner = false;
    for (const c of corners) {
      if (data[c + 3] > 16) { opaqueCorner = true; break; }
    }
    if (!opaqueCorner) return { removed: 0, skipped: true };

    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0, tail = 0;
    let removed = 0;

    const trySeed = (x, y) => {
      const idx = y * w + x;
      if (visited[idx]) return;
      visited[idx] = 1;
      const i = idx * 4;
      if (isNearWhite(data, i, threshold)) {
        data[i + 3] = 0;
        removed++;
        queue[tail++] = idx;
      }
    };

    for (let x = 0; x < w; x++) { trySeed(x, 0); trySeed(x, h - 1); }
    for (let y = 1; y < h - 1; y++) { trySeed(0, y); trySeed(w - 1, y); }

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w, y = (idx - x) / w;

      if (x > 0) {
        const n = idx - 1;
        if (!visited[n]) {
          visited[n] = 1;
          const i = n * 4;
          if (isNearWhite(data, i, threshold)) { data[i + 3] = 0; removed++; queue[tail++] = n; }
        }
      }
      if (x < w - 1) {
        const n = idx + 1;
        if (!visited[n]) {
          visited[n] = 1;
          const i = n * 4;
          if (isNearWhite(data, i, threshold)) { data[i + 3] = 0; removed++; queue[tail++] = n; }
        }
      }
      if (y > 0) {
        const n = idx - w;
        if (!visited[n]) {
          visited[n] = 1;
          const i = n * 4;
          if (isNearWhite(data, i, threshold)) { data[i + 3] = 0; removed++; queue[tail++] = n; }
        }
      }
      if (y < h - 1) {
        const n = idx + w;
        if (!visited[n]) {
          visited[n] = 1;
          const i = n * 4;
          if (isNearWhite(data, i, threshold)) { data[i + 3] = 0; removed++; queue[tail++] = n; }
        }
      }
    }

    if (removed > 0) ctx.putImageData(imageData, 0, 0);
    return { removed, skipped: false };
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片加载失败: ' + url));
      img.src = url;
    });
  }

  /** 抽查四角像素，判断是否可能有白底需要处理 */
  function borderNeedsCleaning(img) {
    try {
      const c = document.createElement('canvas');
      c.width = 2; c.height = 2;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const w = img.naturalWidth, h = img.naturalHeight;
      ctx.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1);
      ctx.drawImage(img, w - 1, 0, 1, 1, 1, 0, 1, 1);
      ctx.drawImage(img, 0, h - 1, 1, 1, 0, 1, 1, 1);
      ctx.drawImage(img, w - 1, h - 1, 1, 1, 1, 1, 1, 1);
      const d = ctx.getImageData(0, 0, 2, 2).data;
      for (let i = 0; i < 4; i++) {
        if (d[i * 4 + 3] > 16) return true;
      }
      return false;
    } catch (err) {
      return false;
    }
  }

  async function loadAndCleanImage(url) {
    const img = await loadImage(url);
    if (!borderNeedsCleaning(img)) return img;
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const result = removeWhiteBackgroundFromEdges(c);
    if (!result.removed) return img;
    return loadImage(c.toDataURL('image/png'));
  }

  /**
   * 生成低分辨率 alpha 蒙版，用于精确点击命中检测（透明像素不响应）
   */
  function createAlphaMask(img, maxDim) {
    const MAX = maxDim || 128;
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    const scale = Math.min(1, MAX / Math.max(nw, nh));
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const alpha = new Uint8Array(w * h);
    for (let i = 0, n = w * h; i < n; i++) alpha[i] = d[i * 4 + 3];
    return { width: w, height: h, alpha };
  }

  /**
   * 线性插值采样前层轮廓线 y(t)
   */
  function sampleContourY(t, contour) {
    if (!contour || !contour.length) return 0.46;
    if (t <= contour[0][0]) return contour[0][1];
    const last = contour[contour.length - 1];
    if (t >= last[0]) return last[1];
    for (let i = 0; i < contour.length - 1; i++) {
      const a = contour[i];
      const b = contour[i + 1];
      if (t >= a[0] && t <= b[0]) {
        const span = b[0] - a[0];
        const u = span > 0 ? (t - a[0]) / span : 0;
        return a[1] + (b[1] - a[1]) * u;
      }
    }
    return last[1];
  }

  /**
   * 沿实测波浪前唇轮廓（或降级弧线）裁出包装纸前层，
   * 并自动附加像素风折边暖棕细线与袋口内壁接触影（AO Glaze）。
   *
   * @param {HTMLImageElement} img wrapper 图片
   * @param {{
   *   lipContour?: Array<[number, number]>,
   *   coverOffset?: number,
   *   lipSnapGrid?: number,
   *   lipEdgeWidth?: number,
   *   lipShadowHeight?: number,
   *   lipShadowAlpha?: number,
   *   coverArc?: number,
   *   curveDepth?: number,
   *   width?: number,
   *   height?: number
   * }} opts
   * @returns {HTMLCanvasElement}
   */
  function buildWrapperFrontCanvas(img, opts) {
    const o = opts || {};
    const w = o.width || img.naturalWidth || img.width;
    const h = o.height || img.naturalHeight || img.height;
    const contour = Array.isArray(o.lipContour) && o.lipContour.length >= 2 ? o.lipContour : null;
    const offset = Number.isFinite(o.coverOffset) ? o.coverOffset : 0;
    const grid = Math.max(1, Math.round(o.lipSnapGrid || 7));
    const edgeW = o.lipEdgeWidth == null ? 3 : o.lipEdgeWidth;
    const shadowH = o.lipShadowHeight == null ? 22 : o.lipShadowHeight;
    const shadowAlpha = o.lipShadowAlpha == null ? 56 : o.lipShadowAlpha;

    // 读取原图像素
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = w;
    srcCanvas.height = h;
    const sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    sctx.imageSmoothingEnabled = false;
    sctx.drawImage(img, 0, 0, w, h);
    const srcData = sctx.getImageData(0, 0, w, h).data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const octx = outCanvas.getContext('2d', { willReadFrequently: true });
    const outImg = octx.createImageData(w, h);
    const outData = outImg.data;

    // 1. 计算每一列的像素对齐前唇 Y 坐标
    const lipYs = new Int32Array(w);
    const fallbackArc = o.coverArc == null ? 0.47 : o.coverArc;
    const fallbackCurve = o.curveDepth == null ? 0.03 : o.curveDepth;

    for (let x = 0; x < w; x++) {
      let yNorm;
      if (contour) {
        const gx = Math.floor(x / grid) * grid + Math.floor(grid / 2);
        const t = Math.min(1, Math.max(0, gx / w));
        yNorm = sampleContourY(t, contour) + offset;
      } else {
        const t = x / Math.max(1, w - 1);
        const u = 2 * t - 1;
        yNorm = fallbackArc - fallbackCurve * u * u + offset;
      }
      const gy = contour ? Math.round((yNorm * h) / grid) * grid : Math.round(yNorm * h);
      lipYs[x] = Math.max(0, Math.min(h - 1, gy));
    }

    // 2. 袋口内壁柔和接触影（位于前唇上方 shadowH 像素内，仅作用于袋口区域 x ∈ [0.20, 0.80]）
    if (shadowH > 0 && shadowAlpha > 0) {
      const xStart = Math.floor(w * 0.20);
      const xEnd = Math.ceil(w * 0.80);
      for (let x = xStart; x <= xEnd && x < w; x++) {
        const t = x / w;
        const edgeFade = Math.max(0, Math.min(1, (t - 0.20) / 0.08, (0.80 - t) / 0.08));
        if (edgeFade <= 0) continue;
        const ly = lipYs[x];
        for (let dy = 1; dy <= shadowH; dy++) {
          const yy = ly - dy;
          if (yy < 0) break;
          const idx = (yy * w + x) * 4;
          if (srcData[idx + 3] < 200) continue;
          const falloff = Math.pow(1 - dy / shadowH, 1.6);
          const a = Math.round(shadowAlpha * falloff * edgeFade);
          if (a <= 0) continue;
          outData[idx] = 128;
          outData[idx + 1] = 88;
          outData[idx + 2] = 62;
          outData[idx + 3] = a;
        }
      }
    }

    // 3. 复制前唇以下全部包装纸像素，并在开口前缘绘制细腻暖棕折边线
    const rimLeft = w * 0.18;
    const rimRight = w * 0.82;
    for (let x = 0; x < w; x++) {
      const ly = lipYs[x];
      for (let y = ly; y < h; y++) {
        const idx = (y * w + x) * 4;
        const sa = srcData[idx + 3];
        if (sa === 0) continue;
        outData[idx] = srcData[idx];
        outData[idx + 1] = srcData[idx + 1];
        outData[idx + 2] = srcData[idx + 2];
        outData[idx + 3] = sa;
      }

      if (edgeW > 0 && x >= rimLeft && x <= rimRight) {
        const topIdx = (ly * w + x) * 4;
        if (srcData[topIdx + 3] > 200) {
          for (let dy = 0; dy < edgeW; dy++) {
            const yy = ly + dy;
            if (yy >= h) break;
            const idx = (yy * w + x) * 4;
            if (srcData[idx + 3] <= 200) continue;
            const blend = dy < Math.max(1, edgeW - 1) ? 0.42 : 0.18;
            outData[idx] = Math.round(outData[idx] * (1 - blend) + 186 * blend);
            outData[idx + 1] = Math.round(outData[idx + 1] * (1 - blend) + 148 * blend);
            outData[idx + 2] = Math.round(outData[idx + 2] * (1 - blend) + 122 * blend);
          }
        }
      }
    }

    octx.putImageData(outImg, 0, 0);
    return outCanvas;
  }

  /**
   * 已知期望的花头中心位置 (hx, hy) 与旋转角 angle，反算元素中心坐标 (x, y)
   */
  function headToFlowerCenter(hx, hy, angle, flowerCfg, aspect, canvasSize, rotation) {
    const rot = rotation || { originX: 0.5, originY: 0.65 };
    const W = canvasSize.width;
    const H = canvasSize.height;
    const wPx = flowerCfg.baseWidth * W;
    const hPx = wPx * aspect;
    const headY = flowerCfg.headY == null ? 0.25 : flowerCfg.headY;

    const dyLocal = (headY - rot.originY) * hPx;
    const rad = (angle || 0) * Math.PI / 180;
    const offX = -dyLocal * Math.sin(rad);
    const offY = dyLocal * Math.cos(rad);

    const pivotX = hx * W - offX;
    const pivotY = hy * H - offY;
    const cx = (pivotX - (rot.originX - 0.5) * wPx) / W;
    const cy = (pivotY - (rot.originY - 0.5) * hPx) / H;
    return { x: cx, y: cy };
  }

  /**
   * 已知元素中心 (x, y) 与旋转角 angle，正算视觉花头中心位置 (hx, hy)
   */
  function flowerCenterToHead(item, flowerCfg, aspect, canvasSize, rotation) {
    const rot = rotation || { originX: 0.5, originY: 0.65 };
    const W = canvasSize.width;
    const H = canvasSize.height;
    const wPx = flowerCfg.baseWidth * W;
    const hPx = wPx * aspect;
    const headY = flowerCfg.headY == null ? 0.25 : flowerCfg.headY;

    const pivotX = item.x * W + (rot.originX - 0.5) * wPx;
    const pivotY = item.y * H + (rot.originY - 0.5) * hPx;
    const dyLocal = (headY - rot.originY) * hPx;
    const rad = (item.angle || 0) * Math.PI / 180;
    return {
      hx: (pivotX - dyLocal * Math.sin(rad)) / W,
      hy: (pivotY + dyLocal * Math.cos(rad)) / H,
    };
  }

  /**
   * 把一朵花画到导出 Canvas 上（与 DOM 层 transform 规则严格一致，
   * 支持水平翻转 flipX、统一世界坐标方向的双层柔和光影以及前后景深明暗）
   */
  function drawFlower(ctx, img, flower, flowerCfg, W, H, rotation, opts) {
    const rot = rotation || { originX: 0.5, originY: 0.65 };
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const w = flowerCfg.baseWidth * W;
    const h = w * (ih / iw);
    const cx = flower.x * W;
    const cy = flower.y * H;
    const pivotX = cx + (rot.originX - 0.5) * w;
    const pivotY = cy + (rot.originY - 0.5) * h;
    const shadow = opts && opts.shadow;
    const brightness = opts && Number.isFinite(opts.brightness) ? opts.brightness : 1;
    const angleRad = (flower.angle || 0) * Math.PI / 180;

    const drawPass = (shCfg, applyFilter) => {
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(pivotX, pivotY);
      ctx.rotate(angleRad);
      if (flower.flipX) ctx.scale(-1, 1);

      if (shCfg) {
        ctx.shadowColor = shCfg.color || 'rgba(88, 56, 36, 0.22)';
        ctx.shadowBlur = shCfg.blur == null ? 4 : shCfg.blur;
        ctx.shadowOffsetX = shCfg.offsetX || 0;
        ctx.shadowOffsetY = shCfg.offsetY == null ? 4 : shCfg.offsetY;
      }
      if (applyFilter && Math.abs(brightness - 1) > 0.005 && 'filter' in ctx) {
        ctx.filter = `brightness(${brightness.toFixed(3)})`;
      }
      ctx.drawImage(img, -rot.originX * w, -rot.originY * h, w, h);
      ctx.restore();
    };

    if (shadow && shadow.enabled) {
      if (shadow.ambient) drawPass(shadow.ambient, false);
      if (shadow.contact) drawPass(shadow.contact, true);
      else drawPass(shadow, true);
    } else {
      drawPass(null, true);
    }
  }

  /**
   * 绘制奶油信纸分享卡背景（柔和径向暖光 + 丝带底部柔影 + 细字落款）
   */
  function drawCreamCardBackdrop(ctx, W, H, opts) {
    const o = opts || {};
    ctx.save();
    const grad = ctx.createRadialGradient(W * 0.5, H * 0.44, W * 0.08, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    grad.addColorStop(0, '#f4f0e8');
    grad.addColorStop(0.65, '#ece6dc');
    grad.addColorStop(1, '#e4ddd0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // 丝带下方柔和落地影
    const shadowY = o.bottomY != null ? o.bottomY : H * 0.945;
    const sGrad = ctx.createRadialGradient(W * 0.5, shadowY, 10, W * 0.5, shadowY, W * 0.22);
    sGrad.addColorStop(0, 'rgba(120, 96, 76, 0.16)');
    sGrad.addColorStop(0.55, 'rgba(120, 96, 76, 0.07)');
    sGrad.addColorStop(1, 'rgba(120, 96, 76, 0)');
    ctx.save();
    ctx.translate(W * 0.5, shadowY);
    ctx.scale(1.0, 0.22);
    ctx.beginPath();
    ctx.arc(0, 0, W * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = sGrad;
    ctx.fill();
    ctx.restore();

    if (o.caption) {
      ctx.fillStyle = 'rgba(139, 125, 112, 0.85)';
      ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(o.caption, W * 0.5, H - 30);
    }
    ctx.restore();
  }

  /**
   * 绘制实木小酒吧氛围纪念图背景（16:9 像素画居中裁切适配 4:5 海报 + 昼夜微光 + 星露谷像素木牌落款）
   */
  function drawSceneCardBackdrop(ctx, bgImg, W, H, opts) {
    const o = opts || {};
    const isNight = Boolean(o.isNight);
    ctx.save();

    if (bgImg) {
      const iw = bgImg.naturalWidth || bgImg.width;
      const ih = bgImg.naturalHeight || bgImg.height;
      const scale = Math.max(W / iw, H / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = (W - dw) * 0.5;
      const dy = (H - dh) * 0.72;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bgImg, dx, dy, dw, dh);
    } else {
      ctx.fillStyle = isNight ? '#34241b' : '#f1e9da';
      ctx.fillRect(0, 0, W, H);
    }

    if (isNight) {
      const vig = ctx.createRadialGradient(W * 0.5, H * 0.48, W * 0.16, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      vig.addColorStop(0, 'rgba(255, 178, 92, 0.12)');
      vig.addColorStop(0.55, 'rgba(42, 24, 14, 0.14)');
      vig.addColorStop(1, 'rgba(22, 12, 8, 0.42)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);
    } else {
      const veil = ctx.createRadialGradient(W * 0.5, H * 0.42, W * 0.1, W * 0.5, H * 0.48, Math.max(W, H) * 0.68);
      veil.addColorStop(0, 'rgba(255, 250, 238, 0.18)');
      veil.addColorStop(0.65, 'rgba(246, 236, 218, 0.08)');
      veil.addColorStop(1, 'rgba(116, 84, 54, 0.14)');
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, W, H);
    }

    const shadowY = o.bottomY != null ? o.bottomY : H * 0.905;
    const sGrad = ctx.createRadialGradient(W * 0.5, shadowY, 12, W * 0.5, shadowY, W * 0.25);
    sGrad.addColorStop(0, isNight ? 'rgba(28, 14, 8, 0.44)' : 'rgba(92, 62, 38, 0.28)');
    sGrad.addColorStop(0.55, isNight ? 'rgba(28, 14, 8, 0.18)' : 'rgba(92, 62, 38, 0.10)');
    sGrad.addColorStop(1, 'rgba(28, 14, 8, 0)');
    ctx.save();
    ctx.translate(W * 0.5, shadowY);
    ctx.scale(1.0, 0.24);
    ctx.beginPath();
    ctx.arc(0, 0, W * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = sGrad;
    ctx.fill();
    ctx.restore();

    if (o.caption) {
      ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(o.caption).width;
      const pw = Math.round(tw + 52);
      const ph = 46;
      const px = Math.round((W - pw) * 0.5);
      const py = H - ph - 26;

      ctx.fillStyle = 'rgba(42, 24, 14, 0.42)';
      ctx.fillRect(px, py + 6, pw, ph);
      ctx.fillStyle = '#5f3f29';
      ctx.fillRect(px - 3, py, pw + 6, ph);
      ctx.fillRect(px, py - 3, pw, ph + 6);
      ctx.fillStyle = isNight ? '#f6e7cc' : '#faf2e1';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#fff9ec';
      ctx.fillRect(px, py, pw, 3);
      ctx.fillStyle = '#dcc299';
      ctx.fillRect(px, py + ph - 3, pw, 3);

      ctx.fillStyle = '#4a3121';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(o.caption, W * 0.5, py + ph * 0.5 + 1);
    }

    ctx.restore();
  }

  /**
   * 生成花朵层的下锥体防穿帮遮罩（与画布同比例）：
   * - 前唇翻折线以上：全白（花头、枝叶可自由伸展至花捧外缘）
   * - 前唇翻折线以下：仅包装纸不透明轮廓内保留可见，彻底防止花茎/底叶从下锥体侧边穿出到透明背景
   */
  function buildStagePocketMaskCanvas(wrapperImg, canvasW, canvasH, wrapperRect, frontOpts) {
    const o = frontOpts || {};
    const contour = Array.isArray(o.lipContour) && o.lipContour.length >= 2 ? o.lipContour : null;
    const offset = Number.isFinite(o.coverOffset) ? o.coverOffset : 0;

    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = canvasW;
    maskCanvas.height = canvasH;
    const ctx = maskCanvas.getContext('2d');
    ctx.clearRect(0, 0, canvasW, canvasH);

    const { x: wx, y: wy, width: ww, height: wh } = wrapperRect;

    // 1. 下半区域先绘制包装纸轮廓（不透明区允许容纳花茎）
    ctx.drawImage(wrapperImg, wx, wy, ww, wh);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // 2. 前唇翻折线以上全部填充为不透明白色（花冠与叶梢完全不裁剪）
    ctx.globalCompositeOperation = 'source-over';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(canvasW, 0);

    const rightLipY = wy + ((contour ? sampleContourY(1, contour) : 0.45) + offset) * wh;
    ctx.lineTo(canvasW, rightLipY);

    const steps = 100;
    for (let i = steps; i >= 0; i--) {
      const t = i / steps;
      const yNorm = (contour ? sampleContourY(t, contour) : 0.47) + offset;
      ctx.lineTo(wx + t * ww, wy + yNorm * wh);
    }

    const leftLipY = wy + ((contour ? sampleContourY(0, contour) : 0.45) + offset) * wh;
    ctx.lineTo(0, leftLipY);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    return maskCanvas;
  }

  function hexToRgb(hex) {
    const clean = String(hex || '#4c2614').replace('#', '');
    const full = clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean;
    const n = parseInt(full, 16);
    if (!Number.isFinite(n)) return [76, 38, 20];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function ensureCanvas(canvas, w, h) {
    const c = canvas || document.createElement('canvas');
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return c;
  }

  /**
   * 按物理空间近邻重叠度计算每枝花被前方花头/花体遮挡的系数 [0, 1]
   * items: 按由后到前排列的 [{ item, cfg, aspect }]
   */
  function computeFlowerOcclusions(items, rotation, canvasSize) {
    const list = items || [];
    const n = list.length;
    if (!n) return [];
    const rot = rotation || { originX: 0.5, originY: 0.65 };
    const size = canvasSize || { width: 1080, height: 1350 };
    const aspectRatioY = size.height / size.width; // 1.25

    const nodes = list.map((it) => {
      const head = flowerCenterToHead(it.item, it.cfg, it.aspect, size, rot);
      const cat = it.cfg.category || '主花';
      const weight = cat === '主花' ? 1.0 : (cat === '配花' ? 0.68 : 0.60);
      return {
        hx: head.hx,
        hy: head.hy,
        mx: 0.5 * (head.hx + it.item.x),
        my: 0.5 * (head.hy + it.item.y),
        rad: (it.cfg.baseWidth || 0.14) * 0.56,
        weight,
      };
    });

    const out = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      let occRaw = 0;
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        const reach = (a.rad + b.rad) * 1.18;
        if (reach <= 0) continue;

        // 1) 前花花头压盖后花花头
        const dHead = Math.hypot(b.hx - a.hx, (b.hy - a.hy) * aspectRatioY);
        if (dHead < reach) {
          const ov = 1 - dHead / reach;
          occRaw += Math.pow(ov, 1.35) * b.weight * 1.05;
        }
        // 2) 前花花头压盖后花茎叶中段（如玫瑰压住尤加利叶腰部）
        const dMid = Math.hypot(b.hx - a.mx, (b.hy - a.my) * aspectRatioY);
        const reachMid = reach * 0.96;
        if (dMid < reachMid) {
          const ovM = 1 - dMid / reachMid;
          occRaw += Math.pow(ovM, 1.45) * b.weight * 0.85;
        }
      }
      out[i] = Math.max(0, Math.min(1, 1 - Math.exp(-occRaw * 1.15)));
    }
    return out;
  }

  /**
   * 生成包装纸轮廓纯白 Alpha 遮罩（用于将花束投射到后层纸面的柔影严格裁切在包装纸内）
   */
  function buildWrapperAlphaMaskCanvas(wrapperImg, W, H, wrapperRect) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (!wrapperImg || !wrapperRect) return c;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(wrapperImg, wrapperRect.x, wrapperRect.y, wrapperRect.width, wrapperRect.height);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    return c;
  }

  /**
   * 沿真实前唇波浪轮廓生成花茎“入袋纵深渐暗”渐变层（配合 source-atop 只暗化花材）
   */
  function buildPocketDepthCanvas(W, H, wrapperRect, frontOpts, color, maxAlpha, heightPx) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (!wrapperRect || maxAlpha <= 0 || heightPx <= 0) return c;

    const o = frontOpts || {};
    const contour = Array.isArray(o.lipContour) && o.lipContour.length >= 2 ? o.lipContour : null;
    const offset = Number.isFinite(o.coverOffset) ? o.coverOffset : 0;
    const { x: wx, y: wy, width: ww, height: wh } = wrapperRect;
    const [r, g, b] = hexToRgb(color || '#4e2a16');
    const padBelow = Math.round(14 * (W / 1080));

    const x0 = Math.max(0, Math.floor(wx + ww * 0.16));
    const x1 = Math.min(W - 1, Math.ceil(wx + ww * 0.84));
    for (let x = x0; x <= x1; x++) {
      const t = (x - wx) / Math.max(1, ww);
      const edgeFade = Math.max(0, Math.min(1, (t - 0.16) / 0.08, (0.84 - t) / 0.08));
      if (edgeFade <= 0) continue;
      const ly = wy + ((contour ? sampleContourY(t, contour) : 0.47) + offset) * wh;
      const topY = Math.max(0, ly - heightPx);
      const botY = Math.min(H, ly + padBelow);
      if (botY <= topY) continue;
      const grad = ctx.createLinearGradient(0, topY, 0, botY);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
      grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${(maxAlpha * edgeFade * 0.36).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${(maxAlpha * edgeFade).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(x, topY, 1, botY - topY);
    }
    return c;
  }

  /**
   * 统一逐层真实掩映光影合成引擎（实时画布与 1080×1350 导出 100% 同源）
   */
  function renderShadedFlowers(targetCtx, params) {
    const p = params || {};
    const W = p.W || 1080;
    const H = p.H || 1350;
    const items = p.items || [];
    const rot = p.rotation || { originX: 0.5, originY: 0.65 };
    const scene = p.scene === 'night' || p.scene === 'day' ? p.scene : 'neutral';
    const lightingCfg = p.lightingCfg || {};
    const shadingOn = lightingCfg.enabled !== false;
    const presets = lightingCfg.presets || {};
    const preset = presets[scene] || presets.neutral || {
      contact: { offsetX: 3.5, offsetY: 5.5, blur: 5, color: '#4c2614', alpha: 0.38 },
      cast: { offsetX: 8.5, offsetY: 14, blur: 14, color: '#58301b', alpha: 0.22 },
      wrapperCast: { offsetX: 9, offsetY: 16, blur: 18, color: '#5a3620', alpha: 0.21 },
      pocketFade: { height: 112, color: '#4e2a16', alpha: 0.42 },
      occBrightnessDrop: 0.17,
      layerBrightnessDrop: 0.04,
      baseBrightness: 1.02,
      occSatDrop: 0.08,
      sepiaBase: 0,
      sepiaOcc: 0.03,
    };

    const scale = W / 1080;
    const scratch = p.scratch || {};
    scratch.flowers = ensureCanvas(scratch.flowers, W, H);
    scratch.shadow = ensureCanvas(scratch.shadow, W, H);
    scratch.wrapperShadow = ensureCanvas(scratch.wrapperShadow, W, H);

    const fctx = scratch.flowers.getContext('2d');
    const sctx = scratch.shadow.getContext('2d');
    const wctx = scratch.wrapperShadow.getContext('2d');
    fctx.clearRect(0, 0, W, H);
    sctx.clearRect(0, 0, W, H);
    wctx.clearRect(0, 0, W, H);
    fctx.imageSmoothingEnabled = true;
    fctx.imageSmoothingQuality = 'high';
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    wctx.imageSmoothingEnabled = true;
    wctx.imageSmoothingQuality = 'high';

    const hasFilter = 'filter' in fctx;
    const occlusions = computeFlowerOcclusions(items, rot, { width: W, height: H });
    const n = items.length;
    const showSel = Boolean(p.showSelection);

    for (let i = 0; i < n; i++) {
      const it = items[i];
      const img = it.img;
      if (!img) continue;
      const flower = it.item;
      const cfg = it.cfg;
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const w = cfg.baseWidth * W;
      const h = w * (ih / iw);
      const cx = flower.x * W;
      const cy = flower.y * H;
      const pivotX = cx + (rot.originX - 0.5) * w;
      const pivotY = cy + (rot.originY - 0.5) * h;
      const angleRad = (flower.angle || 0) * Math.PI / 180;

      const drawLocal = (ctx) => {
        ctx.translate(pivotX, pivotY);
        ctx.rotate(angleRad);
        if (flower.flipX) ctx.scale(-1, 1);
        ctx.drawImage(img, -rot.originX * w, -rot.originY * h, w, h);
      };

      // 1) 构建当前花的纯色轮廓遮罩，投射到下层花叶（source-atop）与后层包装纸
      if (shadingOn) {
        sctx.save();
        sctx.globalCompositeOperation = 'source-over';
        sctx.filter = 'none';
        sctx.clearRect(0, 0, W, H);
        sctx.imageSmoothingEnabled = true;
        sctx.imageSmoothingQuality = 'high';
        drawLocal(sctx);
        sctx.globalCompositeOperation = 'source-in';
        sctx.fillStyle = preset.contact.color;
        sctx.fillRect(0, 0, W, H);
        sctx.restore();

        // 仅在已有下层花叶时投影到花间（绝不漏到窗外空气！）
        if (i > 0) {
          // 贴近花瓣交叠处的接触暗影（Contact AO）
          fctx.save();
          fctx.globalCompositeOperation = 'source-atop';
          fctx.globalAlpha = preset.contact.alpha;
          if (hasFilter && preset.contact.blur > 0) {
            fctx.filter = `blur(${(preset.contact.blur * scale).toFixed(2)}px)`;
          }
          fctx.drawImage(scratch.shadow, preset.contact.offsetX * scale, preset.contact.offsetY * scale);
          fctx.restore();

          // 柔和扩散的方向投射影（Soft Cast Shadow）
          fctx.save();
          fctx.globalCompositeOperation = 'source-atop';
          fctx.globalAlpha = preset.cast.alpha;
          if (hasFilter && preset.cast.blur > 0) {
            fctx.filter = `blur(${(preset.cast.blur * scale).toFixed(2)}px)`;
          }
          fctx.drawImage(scratch.shadow, preset.cast.offsetX * scale, preset.cast.offsetY * scale);
          fctx.restore();
        }

        // 投射到后层包装纸的柔影（最终会用 wrapperMask 严密裁切在纸内）
        if (preset.wrapperCast && preset.wrapperCast.alpha > 0) {
          wctx.save();
          wctx.globalAlpha = preset.wrapperCast.alpha;
          if (hasFilter && preset.wrapperCast.blur > 0) {
            wctx.filter = `blur(${(preset.wrapperCast.blur * scale).toFixed(2)}px)`;
          }
          wctx.drawImage(scratch.shadow, preset.wrapperCast.offsetX * scale, preset.wrapperCast.offsetY * scale);
          wctx.restore();
        }
      }

      // 2) 若处于选中/拖拽态，先在其背后画奶油白 + 砖红双层像素描边光晕
      if (showSel && it.selected) {
        const drawHalo = (hexColor, blurPx, alphaVal, spreadPx) => {
          sctx.save();
          sctx.globalCompositeOperation = 'source-over';
          sctx.clearRect(0, 0, W, H);
          sctx.imageSmoothingEnabled = true;
          sctx.imageSmoothingQuality = 'high';
          drawLocal(sctx);
          sctx.globalCompositeOperation = 'source-in';
          sctx.fillStyle = hexColor;
          sctx.fillRect(0, 0, W, H);
          sctx.restore();

          fctx.save();
          fctx.globalCompositeOperation = 'source-over';
          fctx.globalAlpha = alphaVal;
          if (hasFilter && blurPx > 0) {
            fctx.filter = `blur(${(blurPx * scale).toFixed(2)}px)`;
          }
          const offsets = spreadPx > 0
            ? [[-spreadPx, 0], [spreadPx, 0], [0, -spreadPx], [0, spreadPx]]
            : [[0, 0]];
          for (const [ox, oy] of offsets) {
            fctx.drawImage(scratch.shadow, ox * scale, oy * scale);
          }
          fctx.restore();
        };
        drawHalo(it.dragging ? '#d65c48' : '#d65c48', it.dragging ? 7 : 5, 0.92, it.dragging ? 3 : 2);
        drawHalo('#fffcf0', 2.2, 0.96, 1.5);
      }

      // 3) 按真实被遮挡度 + 图层深度 + 方向 A 星露谷暖彩鲜活调色绘制清晰花体（关闭光照时保留 100% 原色亮度）
      fctx.save();
      fctx.globalCompositeOperation = 'source-over';
      fctx.imageSmoothingEnabled = true;
      fctx.imageSmoothingQuality = 'high';
      if (hasFilter) {
        if (shadingOn) {
          const occ = occlusions[i];
          const layerFrac = n > 1 ? 1 - i / (n - 1) : 0; // 0=最前排, 1=最底层
          const lit = Math.max(
            0.72,
            (preset.baseBrightness || 1)
              - occ * (preset.occBrightnessDrop || 0.16)
              - layerFrac * (preset.layerBrightnessDrop || 0.04)
          );
          const con = preset.baseContrast == null ? 1 : preset.baseContrast;
          const sat = Math.max(0.75, (preset.baseSaturation == null ? 1 : preset.baseSaturation) - occ * (preset.occSatDrop || 0.06));
          const sep = Math.min(0.28, (preset.sepiaBase || 0) + occ * (preset.sepiaOcc || 0));

          const parts = [`brightness(${lit.toFixed(3)})`];
          if (Math.abs(con - 1) > 0.005) parts.push(`contrast(${con.toFixed(3)})`);
          if (Math.abs(sat - 1) > 0.005) parts.push(`saturate(${sat.toFixed(3)})`);
          if (sep > 0.004) parts.push(`sepia(${sep.toFixed(3)})`);
          fctx.filter = parts.join(' ');
        } else {
          fctx.filter = 'none';
        }
      }
      drawLocal(fctx);
      fctx.restore();
    }

    const caches = p.caches || {};

    if (shadingOn) {
      // 4) 花茎“入袋纵深渐暗”（仅作用于花材不透明像素）
      if (caches.pocketDepth && preset.pocketFade && preset.pocketFade.alpha > 0) {
        fctx.save();
        fctx.globalCompositeOperation = 'source-atop';
        fctx.filter = 'none';
        fctx.drawImage(caches.pocketDepth, 0, 0, W, H);
        fctx.restore();
      }

      // 4.5) 方向 A：轻柔暖蜂蜜色融景润色（严格 source-atop，绝不污染透明背景，也不发灰）
      if (scene !== 'neutral' && preset.warmTintColor) {
        fctx.save();
        fctx.globalCompositeOperation = 'source-atop';
        fctx.filter = 'none';
        fctx.fillStyle = preset.warmTintColor;
        fctx.fillRect(0, 0, W, H);
        fctx.restore();
      }

      // 5) 昼夜场景氛围光影融合（仅作用于花材）
      if (scene === 'day' && preset.sunGlazeAlpha > 0) {
        fctx.save();
        fctx.globalCompositeOperation = 'source-atop';
        fctx.filter = 'none';
        const sg = fctx.createRadialGradient(W * 0.50, H * 0.32, W * 0.05, W * 0.50, H * 0.34, W * 0.52);
        sg.addColorStop(0, `rgba(255, 252, 238, ${preset.sunGlazeAlpha.toFixed(3)})`);
        sg.addColorStop(1, 'rgba(255, 252, 238, 0)');
        fctx.fillStyle = sg;
        fctx.fillRect(0, 0, W, H);
        fctx.restore();
      } else if (scene === 'night') {
        fctx.save();
        fctx.globalCompositeOperation = 'source-atop';
        fctx.filter = 'none';
        const rimA = preset.lanternRimAlpha || 0.16;
        // 左上 & 右上两盏酒馆壁灯投向花束外缘的暖橙灯晕
        const lgL = fctx.createRadialGradient(W * 0.14, H * 0.24, W * 0.02, W * 0.18, H * 0.28, W * 0.38);
        lgL.addColorStop(0, `rgba(255, 178, 86, ${rimA.toFixed(3)})`);
        lgL.addColorStop(1, 'rgba(255, 160, 62, 0)');
        fctx.fillStyle = lgL;
        fctx.fillRect(0, 0, W, H);

        const lgR = fctx.createRadialGradient(W * 0.86, H * 0.24, W * 0.02, W * 0.82, H * 0.28, W * 0.38);
        lgR.addColorStop(0, `rgba(255, 178, 86, ${rimA.toFixed(3)})`);
        lgR.addColorStop(1, 'rgba(255, 160, 62, 0)');
        fctx.fillStyle = lgR;
        fctx.fillRect(0, 0, W, H);

        // 袋口深处暖暗压角，增强花束与夜景的融合立体感
        const vigA = preset.nightVignetteAlpha || 0.16;
        const nv = fctx.createLinearGradient(0, H * 0.18, 0, H * 0.56);
        nv.addColorStop(0, 'rgba(38, 16, 6, 0)');
        nv.addColorStop(1, `rgba(38, 16, 6, ${vigA.toFixed(3)})`);
        fctx.fillStyle = nv;
        fctx.fillRect(0, 0, W, H);
        fctx.restore();
      }
    }

    // 6) 下锥体防穿帮遮罩（始终启用，裁掉任何越界到透明背景的下垂花茎）
    if (caches.pocketMask) {
      fctx.save();
      fctx.globalCompositeOperation = 'destination-in';
      fctx.filter = 'none';
      fctx.drawImage(caches.pocketMask, 0, 0, W, H);
      fctx.restore();
    }

    // 7) 包装纸面投射影严格裁切在包装纸轮廓内（0 阴影漏到透明空气/窗外！）
    if (shadingOn && caches.wrapperMask) {
      wctx.save();
      wctx.globalCompositeOperation = 'destination-in';
      wctx.filter = 'none';
      wctx.drawImage(caches.wrapperMask, 0, 0, W, H);
      wctx.restore();
    }

    targetCtx.save();
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    if (shadingOn) {
      targetCtx.drawImage(scratch.wrapperShadow, 0, 0, W, H);
    }
    targetCtx.drawImage(scratch.flowers, 0, 0, W, H);
    targetCtx.restore();

    return { occlusions, scene };
  }

  window.ImageUtils = {
    WHITE_THRESHOLD,
    WHITE_TOLERANCE,
    removeWhiteBackgroundFromEdges,
    loadImage,
    loadAndCleanImage,
    createAlphaMask,
    sampleContourY,
    buildWrapperFrontCanvas,
    buildStagePocketMaskCanvas,
    buildWrapperAlphaMaskCanvas,
    buildPocketDepthCanvas,
    computeFlowerOcclusions,
    renderShadedFlowers,
    headToFlowerCenter,
    flowerCenterToHead,
    drawFlower,
    drawCreamCardBackdrop,
    drawSceneCardBackdrop,
  };
})();
