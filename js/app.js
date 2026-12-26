/**
 * 花束共创 Demo —— 交互、智能扇形排版、重叠穿透点选、匿名留言、多步撤回、单枝删除与本地存档恢复
 */
(function () {
  'use strict';

  const CFG = window.BOUQUET_CONFIG;
  const U = window.ImageUtils;
  const { createStorage, BouquetBackupStore, normalizeNote, flowersSignature } = window.BouquetStorage;
  const $ = (sel) => document.querySelector(sel);

  const params = new URLSearchParams(location.search);
  const roomId = ((params.get('room') || CFG.room.defaultId || 'default').trim()) || 'default';
  const storage = createStorage(CFG.storage.mode, {
    remoteBase: CFG.storage.remoteBase,
    queryMode: params.get('storage'),
  });
  const SETTINGS_KEY = 'bouquet:settings:v2';

  const CATEGORY_RANK = { 叶材: 0, 配花: 1, 主花: 2 };
  const MAX_UNDO = 30;
  const ZOOM_SCALE = 1.65;
  const ZOOM_DEFAULT_TX = -(ZOOM_SCALE - 1) / 2;
  const ZOOM_DEFAULT_TY = -0.04;
  let pendingWrites = 0;

  const state = {
    ready: false,
    viewMode: params.get('view') === '1', // 收花展示模式（无编辑栏，点花看匿名留言）
    flowers: [],          // 永久提交的花（数组顺序 = 图层顺序，后面在上）
    draft: null,          // 草稿：{ type, x, y, angle, flipX, note, index, userMoved, entering }
    selectedId: null,     // 当前选中的已提交花 id
    activeCategory: '全部',
    overlapIds: [],       // 最近一次点击处重叠的已提交花 id 列表（从上到下）
    lastTap: null,        // { x, y, time } 用于判断同位置轻点循环穿透
    drag: null,           // 当前拖拽会话（仅允许单指）
    undoStack: [],        // 操作撤销栈：[ { label, flowers } ]
    lastRemoteUpdatedAt: 0,
    settings: {
      coverOffset: CFG.wrapper.coverOffset || 0,
      sceneMode: 'auto',  // 'auto' | 'day' | 'night'
    },
    activeScene: 'day',   // 当前实际呈现的场景：'day' | 'night'
    zoom: { active: false, tx: 0, ty: 0 }, // 花口放大特写镜头状态
    images: new Map(),    // type -> { cfg, img, src, aspect, mask }
    sceneImages: { day: null, night: null },
    wrapperImg: null,
  };

  const stage = $('#stage');
  const stageCamera = $('#stageCamera');
  const flowersCanvas = $('#flowersCanvas');
  const flowersLayer = $('#flowers');
  const wrapperBack = $('#wrapperBack');
  const wrapperFront = $('#wrapperFront');

  // 实时光影合成画布尺寸（与导出画布 1:1 同精度，配合超采样消除细枝叶锯齿）
  const STAGE_SHADE_W = 1080;
  const STAGE_SHADE_H = 1350;
  const stageShadeScratch = {};
  const stageShadeCaches = {
    wrapperMask: null,
    pocketMask: null,
    pocketDepthByScene: {},
  };
  let lastLightingState = {
    scene: 'day',
    occlusions: [],
    drawCount: 0,
    canvasWidth: STAGE_SHADE_W,
    canvasHeight: STAGE_SHADE_H,
  };
  const noteBubble = $('#noteBubble');
  const emptyState = $('#emptyState');
  const btnQuickRestore = $('#btnQuickRestore');
  const btnUndo = $('#btnUndo');
  const btnZoomToggle = $('#btnZoomToggle');
  const btnAudioToggle = $('#btnAudioToggle');
  const btnSceneToggle = $('#btnSceneToggle');
  const dock = $('#dock');
  const giftFooter = $('#giftFooter');
  const toastEl = $('#toast');
  const toastText = $('#toastText');
  const toastAction = $('#toastAction');

  // ---------------------------------------------------------------- helpers
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function cloneFlowers(list) {
    return (list || []).map((f) => ({ ...f }));
  }

  function genId() {
    return 'f_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function stamp(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  function formatTimeShort(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function formatOffset(offset) {
    const pct = Math.round(offset * 1000) / 10;
    if (Math.abs(pct) < 0.05) return '默认';
    return (pct > 0 ? '+' : '') + pct.toFixed(1) + '%';
  }

  function detectMobileSaveMode() {
    const ua = navigator.userAgent || '';
    const isWeChat = /MicroMessenger/i.test(ua);
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));
    return { isWeChat, isIOS, preferPreview: isWeChat || isIOS };
  }

  function buildFlowerInnerTransform(item) {
    const deg = item.angle || 0;
    return item.flipX
      ? `rotate(${deg}deg) scaleX(-1)`
      : `rotate(${deg}deg)`;
  }

  function computeDepthBrightness(layerIdx, totalCount) {
    const ds = CFG.depthShadow;
    if (!ds || !ds.enabled || totalCount <= 1) return 1;
    const lo = ds.minBrightness == null ? 0.94 : ds.minBrightness;
    const hi = ds.maxBrightness == null ? 1.02 : ds.maxBrightness;
    const t = clamp(layerIdx / Math.max(1, totalCount - 1), 0, 1);
    return lo + (hi - lo) * t;
  }

  let toastTimer = null;
  let toastActionHandler = null;
  function toast(msg, opts) {
    const o = opts || {};
    toastText.textContent = msg;
    if (o.actionLabel && typeof o.onAction === 'function') {
      toastAction.textContent = o.actionLabel;
      toastAction.hidden = false;
      toastActionHandler = o.onAction;
    } else {
      toastAction.hidden = true;
      toastActionHandler = null;
    }
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    const duration = o.duration || (toastActionHandler ? 5200 : 2200);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastActionHandler = null;
    }, duration);
  }

  // ------------------------------------------------ undo & local archive safety
  function pushUndo(label) {
    state.undoStack.push({
      label: label || '上一步',
      flowers: cloneFlowers(state.flowers),
    });
    if (state.undoStack.length > MAX_UNDO) {
      state.undoStack.shift();
    }
    updateUndoButton();
  }

  function updateUndoButton() {
    btnUndo.hidden = state.viewMode || state.undoStack.length === 0;
  }

  function autoBackup(reason, opts) {
    if (!state.flowers.length) return null;
    return BouquetBackupStore.create(roomId, state.flowers, reason, opts);
  }

  function syncServerWatermark(ts) {
    const serverTs = Number(ts) || Number(storage.lastServerUpdatedAt) || 0;
    if (serverTs > 0) {
      state.lastRemoteUpdatedAt = Math.max(state.lastRemoteUpdatedAt, serverTs);
    }
  }

  async function undoLastAction() {
    if (!state.undoStack.length) return;
    if (window.BouquetAudio) window.BouquetAudio.playSoftClick();
    const prev = state.undoStack.pop();
    const targetFlowers = cloneFlowers(prev.flowers);
    pendingWrites++;
    try {
      const saved = await storage.save(roomId, targetFlowers);
      syncServerWatermark(saved && saved.updatedAt);
      state.flowers = Array.isArray(saved && saved.flowers) ? saved.flowers : targetFlowers;
      state.draft = null;
      if (state.selectedId && !state.flowers.some((f) => f.id === state.selectedId)) {
        state.selectedId = null;
      }
      state.overlapIds = [];
      render();
      toast(`已撤回（${prev.label}）`);
    } catch (err) {
      console.error('[undo] 撤回失败', err);
      state.undoStack.push(prev);
      updateUndoButton();
      toast('撤回失败，请重试');
    } finally {
      pendingWrites--;
    }
  }

  async function restoreBackupById(backupId) {
    const snap = BouquetBackupStore.get(roomId, backupId);
    if (!snap) {
      toast('该存档不存在');
      return;
    }
    // 恢复前先把当前非空画布也存入撤回栈和本地存档，永不丢数据
    if (state.flowers.length) {
      pushUndo('恢复存档');
      autoBackup('恢复前自动备份');
    } else {
      pushUndo('恢复存档');
    }

    const restored = cloneFlowers(snap.flowers).filter((f) => state.images.has(f.type));
    pendingWrites++;
    try {
      const saved = await storage.save(roomId, restored);
      syncServerWatermark(saved && saved.updatedAt);
      state.flowers = Array.isArray(saved && saved.flowers) ? saved.flowers : restored;
      state.draft = null;
      state.selectedId = null;
      state.overlapIds = [];
      render();
      toast(`已恢复存档（${state.flowers.length} 枝）`, {
        actionLabel: '撤回',
        onAction: undoLastAction,
      });
    } catch (err) {
      console.error('[backup] 恢复失败', err);
      toast('恢复存档失败，请重试');
    } finally {
      pendingWrites--;
    }
  }

  // --------------------------------------------------------------- settings & scene
  function resolveSceneFromClock() {
    const sc = CFG.scene || { dayStartHour: 6, nightStartHour: 18 };
    const h = new Date().getHours();
    return (h >= sc.dayStartHour && h < sc.nightStartHour) ? 'day' : 'night';
  }

  function applyScene(scene) {
    const resolved = scene === 'night' ? 'night' : 'day';
    state.activeScene = resolved;
    const isNight = resolved === 'night';
    document.body.classList.toggle('theme-night', isNight);
    if (btnSceneToggle) {
      const iconEl = $('#sceneIcon');
      const labelEl = $('#sceneLabel');
      if (iconEl) iconEl.src = isNight ? 'assets/ui/icon_moon.png' : 'assets/ui/icon_sun.png';
      if (labelEl) labelEl.textContent = isNight ? '夜晚' : '白昼';
      else btnSceneToggle.textContent = isNight ? '☾ 夜晚' : '☀ 白昼';
      btnSceneToggle.setAttribute('aria-pressed', isNight ? 'true' : 'false');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isNight ? '#2b1b13' : '#f2ebdd');
    if (window.BouquetAmbiance) window.BouquetAmbiance.setScene(resolved);
    if (window.BouquetAudio) window.BouquetAudio.setScene(resolved);
    if (state.ready && state.wrapperImg) renderShadedStage();
  }

  function syncAudioButton(muted) {
    if (!btnAudioToggle) return;
    const isMuted = typeof muted === 'boolean'
      ? muted
      : (window.BouquetAudio ? window.BouquetAudio.isMuted() : false);
    const iconEl = $('#audioIcon');
    if (iconEl) iconEl.src = isMuted ? 'assets/ui/icon_music_off.png' : 'assets/ui/icon_music_on.png';
    btnAudioToggle.classList.toggle('is-muted', isMuted);
    btnAudioToggle.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
    btnAudioToggle.title = isMuted ? '轻柔背景音乐：已静音（点击开启）' : '轻柔背景音乐：开启（点击静音）';
  }

  function toggleAudioMode() {
    if (!window.BouquetAudio) return;
    const muted = window.BouquetAudio.toggleMute();
    syncAudioButton(muted);
    toast(muted ? '已静音背景音乐与音效' : '♪ 轻柔背景音乐已开启');
  }

  function applyCameraTransform(isPanning) {
    if (!stageCamera) return;
    const active = Boolean(state.zoom.active);
    if (active) {
      const s = ZOOM_SCALE;
      state.zoom.tx = clamp(state.zoom.tx, 1 - s, 0);
      state.zoom.ty = clamp(state.zoom.ty, 1 - s, 0);
      stageCamera.style.transform = `translate(${(state.zoom.tx * 100).toFixed(3)}%, ${(state.zoom.ty * 100).toFixed(3)}%) scale(${s})`;
    } else {
      state.zoom.tx = 0;
      state.zoom.ty = 0;
      stageCamera.style.transform = 'translate(0%, 0%) scale(1)';
    }
    stage.classList.toggle('is-zoomed', active);
    stage.classList.toggle('is-panning', Boolean(isPanning));
    stageCamera.classList.toggle('is-panning', Boolean(isPanning));
  }

  function setZoomMode(active, opts) {
    const next = Boolean(active);
    const silent = Boolean(opts && opts.silent);
    state.zoom.active = next;
    state.zoom.tx = next ? ZOOM_DEFAULT_TX : 0;
    state.zoom.ty = next ? ZOOM_DEFAULT_TY : 0;
    if (btnZoomToggle) {
      btnZoomToggle.classList.toggle('is-active', next);
      btnZoomToggle.setAttribute('aria-pressed', next ? 'true' : 'false');
      const iconEl = $('#zoomIcon');
      const labelEl = $('#zoomLabel');
      if (iconEl) iconEl.src = next ? 'assets/ui/icon_zoom_out.png' : 'assets/ui/icon_zoom_in.png';
      if (labelEl) labelEl.textContent = next ? '全景' : '特写';
      btnZoomToggle.title = next ? '切回花束全景' : '花口放大特写（精细调花）';
    }
    applyCameraTransform(false);
    if (!silent) {
      if (window.BouquetAudio) window.BouquetAudio.playSoftClick();
      toast(next ? '已放大至花口特写 · 拖空白处可微移视角' : '已切回花束全景');
    }
  }

  function toggleSceneMode() {
    const next = state.activeScene === 'night' ? 'day' : 'night';
    state.settings.sceneMode = next;
    applyScene(next);
    saveSettings();
    if (window.BouquetAudio) window.BouquetAudio.playToggleScene(next);
    toast(next === 'night' ? '☾ 小酒吧亮起了暖橙灯光' : '☀ 推开窗，外面是白昼松林');
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && Number.isFinite(Number(saved.coverOffset))) {
          state.settings.coverOffset = clamp(Number(saved.coverOffset), CFG.admin.offsetMin, CFG.admin.offsetMax);
        }
        if (saved && (saved.sceneMode === 'day' || saved.sceneMode === 'night' || saved.sceneMode === 'auto')) {
          state.settings.sceneMode = saved.sceneMode;
        }
      }
    } catch (err) { /* ignore */ }

    const sceneParam = params.get('scene');
    if (sceneParam === 'day' || sceneParam === 'night') {
      applyScene(sceneParam);
    } else if (state.settings.sceneMode === 'day' || state.settings.sceneMode === 'night') {
      applyScene(state.settings.sceneMode);
    } else {
      applyScene(resolveSceneFromClock());
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        version: 2,
        coverOffset: state.settings.coverOffset,
        sceneMode: state.settings.sceneMode,
      }));
    } catch (err) { /* ignore */ }
  }

  // ------------------------------------------------------------- static init
  function applyStaticConfig() {
    const root = document.documentElement;
    root.style.setProperty('--wrapper-width', String(CFG.wrapper.width));
    root.style.setProperty('--wrapper-center-y', String(CFG.wrapper.centerY));
    root.style.setProperty('--rot-origin-x', (CFG.layout.rotation.originX * 100) + '%');
    root.style.setProperty('--rot-origin-y', (CFG.layout.rotation.originY * 100) + '%');

    const angle = $('#angleSlider');
    angle.min = CFG.layout.rotation.min;
    angle.max = CFG.layout.rotation.max;
    angle.step = CFG.layout.rotation.step;

    const arc = $('#arcSlider');
    arc.min = CFG.admin.offsetMin;
    arc.max = CFG.admin.offsetMax;
    arc.step = 0.002;

    $('#adminRoom').textContent = roomId;
    const modeEl = $('#adminStorageMode');
    if (modeEl) modeEl.textContent = storage.mode === 'remote' ? '云端同步' : '本地单机';
  }

  // ------------------------------------------------------------ asset loading
  async function loadAssets() {
    const progress = $('#loadingProgress');
    const total = CFG.flowers.length + 1;
    let done = 0;
    const tick = () => { done++; progress.textContent = `${done} / ${total}`; };

    const wrapperJob = U.loadAndCleanImage('assets/' + CFG.wrapper.file)
      .then((img) => { tick(); return img; });

    // 并行预加载白昼/夜晚实木小酒吧场景图（供氛围纪念图导出使用）
    const scCfg = CFG.scene || {};
    const daySceneJob = scCfg.dayFile
      ? U.loadImage('assets/' + scCfg.dayFile).catch(() => null)
      : Promise.resolve(null);
    const nightSceneJob = scCfg.nightFile
      ? U.loadImage('assets/' + scCfg.nightFile).catch(() => null)
      : Promise.resolve(null);

    const flowerJobs = CFG.flowers.map((cfg) =>
      U.loadAndCleanImage('assets/' + cfg.file)
        .then((img) => { tick(); return { cfg, img }; })
        .catch((err) => { console.warn('[asset] 加载失败', cfg.file, err); tick(); return { cfg, img: null }; })
    );

    const [wrapperImg, daySceneImg, nightSceneImg, results] = await Promise.all([
      wrapperJob,
      daySceneJob,
      nightSceneJob,
      Promise.all(flowerJobs),
    ]);
    state.wrapperImg = wrapperImg;
    state.sceneImages.day = daySceneImg;
    state.sceneImages.night = nightSceneImg;
    state.images.clear();
    for (const { cfg, img } of results) {
      if (!img) continue;
      state.images.set(cfg.id, {
        cfg,
        img,
        src: img.src,
        aspect: img.naturalHeight / img.naturalWidth,
        mask: U.createAlphaMask(img),
      });
    }
  }

  // ---------------------------------------------------------- wrapper layers
  function buildFrontWrapperOptions() {
    const wCfg = CFG.wrapper;
    return {
      lipContour: wCfg.lipContour,
      coverOffset: state.settings.coverOffset,
      lipSnapGrid: wCfg.lipSnapGrid,
      lipEdgeWidth: wCfg.lipEdgeWidth,
      lipShadowHeight: wCfg.lipShadowHeight,
      lipShadowAlpha: wCfg.lipShadowAlpha,
    };
  }

  function getWrapperRect(W, H, centerYOverride) {
    const wCfg = CFG.wrapper;
    const ww = wCfg.width * W;
    const wh = ww * (state.wrapperImg.naturalHeight / state.wrapperImg.naturalWidth);
    const cy = centerYOverride == null ? wCfg.centerY : centerYOverride;
    return {
      x: 0.5 * W - ww / 2,
      y: cy * H - wh / 2,
      width: ww,
      height: wh,
    };
  }

  function rebuildWrapperFront() {
    if (!state.wrapperImg) return;
    const opts = buildFrontWrapperOptions();
    const c = U.buildWrapperFrontCanvas(state.wrapperImg, opts);
    wrapperFront.width = c.width;
    wrapperFront.height = c.height;
    const ctx = wrapperFront.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(c, 0, 0);

    const mw = 270;
    const mh = Math.round(mw * (CFG.canvas.height / CFG.canvas.width));
    const maskCanvas = U.buildStagePocketMaskCanvas(
      state.wrapperImg,
      mw,
      mh,
      getWrapperRect(mw, mh),
      opts
    );
    const maskUrl = `url("${maskCanvas.toDataURL('image/png')}")`;
    flowersLayer.style.maskImage = maskUrl;
    flowersLayer.style.webkitMaskImage = maskUrl;
    flowersLayer.style.maskSize = '100% 100%';
    flowersLayer.style.webkitMaskSize = '100% 100%';
    flowersLayer.style.maskRepeat = 'no-repeat';
    flowersLayer.style.webkitMaskRepeat = 'no-repeat';

    // 重建实时光影画布遮罩与入袋纵深缓存（仅素材加载与前唇偏移微调时触发）
    const swRect = getWrapperRect(STAGE_SHADE_W, STAGE_SHADE_H);
    stageShadeCaches.wrapperMask = U.buildWrapperAlphaMaskCanvas(state.wrapperImg, STAGE_SHADE_W, STAGE_SHADE_H, swRect);
    stageShadeCaches.pocketMask = U.buildStagePocketMaskCanvas(state.wrapperImg, STAGE_SHADE_W, STAGE_SHADE_H, swRect, opts);
    stageShadeCaches.pocketDepthByScene = {};
    if (state.ready) renderShadedStage();
  }

  function getPocketDepthCache(caches, scene, W, H, wRect, frontOpts) {
    if (!caches.pocketDepthByScene) caches.pocketDepthByScene = {};
    if (caches.pocketDepthByScene[scene]) return caches.pocketDepthByScene[scene];
    const ds = CFG.depthShadow || {};
    const presets = ds.presets || {};
    const preset = presets[scene] || presets.neutral || {};
    const pf = preset.pocketFade || { height: 112, color: '#4e2a16', alpha: 0.42 };
    const scale = W / 1080;
    const c = U.buildPocketDepthCanvas(W, H, wRect, frontOpts, pf.color, pf.alpha, Math.round(pf.height * scale));
    caches.pocketDepthByScene[scene] = c;
    return c;
  }

  function buildOrderedRenderItems(includeSelection) {
    const items = [];
    const draftIdx = (!state.viewMode && state.draft)
      ? clamp(state.draft.index, 0, state.flowers.length)
      : -1;
    const hasDraft = !state.viewMode && Boolean(state.draft);

    const pushItem = (item, isDraft, selected) => {
      const entry = state.images.get(item.type);
      if (!entry) return;
      const isDragging = Boolean(state.drag && state.drag.moved && (
        (isDraft && state.drag.kind === 'draft') ||
        (!isDraft && state.drag.kind === 'flower' && state.drag.id === item.id)
      ));
      items.push({
        item,
        cfg: entry.cfg,
        aspect: entry.aspect,
        img: entry.img,
        selected: Boolean(includeSelection && selected),
        dragging: Boolean(includeSelection && isDragging),
      });
    };

    for (let i = 0; i <= state.flowers.length; i++) {
      if (hasDraft && i === draftIdx) {
        pushItem(state.draft, true, true);
      }
      if (i < state.flowers.length) {
        const f = state.flowers[i];
        pushItem(f, false, !state.draft && f.id === state.selectedId);
      }
    }
    return items;
  }

  function renderShadedStage() {
    if (!flowersCanvas || !state.wrapperImg) return;
    if (flowersCanvas.width !== STAGE_SHADE_W || flowersCanvas.height !== STAGE_SHADE_H) {
      flowersCanvas.width = STAGE_SHADE_W;
      flowersCanvas.height = STAGE_SHADE_H;
    }
    const ctx = flowersCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, STAGE_SHADE_W, STAGE_SHADE_H);

    const items = buildOrderedRenderItems(true);
    const scene = state.activeScene === 'night' ? 'night' : 'day';
    if (!items.length) {
      lastLightingState = {
        scene,
        occlusions: [],
        drawCount: 0,
        canvasWidth: STAGE_SHADE_W,
        canvasHeight: STAGE_SHADE_H,
      };
      return;
    }

    const wRect = getWrapperRect(STAGE_SHADE_W, STAGE_SHADE_H);
    const frontOpts = buildFrontWrapperOptions();
    if (!stageShadeCaches.wrapperMask) {
      stageShadeCaches.wrapperMask = U.buildWrapperAlphaMaskCanvas(state.wrapperImg, STAGE_SHADE_W, STAGE_SHADE_H, wRect);
    }
    if (!stageShadeCaches.pocketMask) {
      stageShadeCaches.pocketMask = U.buildStagePocketMaskCanvas(state.wrapperImg, STAGE_SHADE_W, STAGE_SHADE_H, wRect, frontOpts);
    }
    const pocketDepth = getPocketDepthCache(stageShadeCaches, scene, STAGE_SHADE_W, STAGE_SHADE_H, wRect, frontOpts);

    const res = U.renderShadedFlowers(ctx, {
      W: STAGE_SHADE_W,
      H: STAGE_SHADE_H,
      items,
      rotation: CFG.layout.rotation,
      wrapperRect: wRect,
      frontOpts,
      lightingCfg: CFG.depthShadow,
      scene,
      showSelection: true,
      scratch: stageShadeScratch,
      caches: {
        wrapperMask: stageShadeCaches.wrapperMask,
        pocketMask: stageShadeCaches.pocketMask,
        pocketDepth,
      },
    });
    lastLightingState = {
      scene: res.scene,
      occlusions: res.occlusions.map((v) => Number(v.toFixed(3))),
      drawCount: items.length,
      canvasWidth: STAGE_SHADE_W,
      canvasHeight: STAGE_SHADE_H,
    };
  }

  let arcRaf = 0;
  function scheduleWrapperRebuild() {
    if (arcRaf) return;
    arcRaf = requestAnimationFrame(() => {
      arcRaf = 0;
      rebuildWrapperFront();
    });
  }

  // ------------------------------------------------ smart bouquet placement
  function getFlowerHead(item) {
    const entry = state.images.get(item.type);
    if (!entry) return { hx: item.x, hy: item.y, category: '主花' };
    const head = U.flowerCenterToHead(item, entry.cfg, entry.aspect, CFG.canvas, CFG.layout.rotation);
    return { hx: head.hx, hy: head.hy, category: entry.cfg.category || '主花' };
  }

  /**
   * 45° 俯视自动 Y 排序：越靠下（hy 越大）离镜头越近，图层越靠前
   */
  function computeYSortIndex(headY, excludeId) {
    let idx = 0;
    for (let i = 0; i < state.flowers.length; i++) {
      const f = state.flowers[i];
      if (excludeId && f.id === excludeId) continue;
      const fh = getFlowerHead(f);
      if (fh.hy <= headY) {
        idx++;
      }
    }
    return idx;
  }

  function computeDefaultInsertIndex(type, headY) {
    return clamp(computeYSortIndex(headY, null), 0, state.flowers.length);
  }

  function refreshLayerInfoBadge() {
    const cur = getCurrentEdit();
    if (!cur) return;
    const totalLayers = state.flowers.length + (cur.isDraft ? 1 : 0);
    const layerIdx = cur.isDraft
      ? clamp(cur.item.index, 0, state.flowers.length)
      : state.flowers.findIndex((f) => f.id === cur.item.id);
    const el = $('#editorLayerInfo');
    if (el) el.textContent = totalLayers > 1 ? `第 ${layerIdx + 1}/${totalLayers} 层` : '';
    const showLayerBtns = totalLayers > 1;
    $('#btnBackLayer').hidden = !showLayerBtns;
    $('#btnFrontLayer').hidden = !showLayerBtns;
    if (showLayerBtns) {
      $('#btnBackLayer').disabled = layerIdx <= 0;
      $('#btnFrontLayer').disabled = layerIdx < 0 || layerIdx >= totalLayers - 1;
    }
  }

  /**
   * 拖拽或方向键上下移动时，若未手动锁层，则按 45° 俯视位置实时自动更新图层顺序
   */
  function syncAutoYSort(item, isDraft) {
    if (!item || item.manualLayer) return false;
    const hy = getFlowerHead(item).hy;
    if (isDraft) {
      const nextIdx = clamp(computeYSortIndex(hy, null), 0, state.flowers.length);
      if (nextIdx !== item.index) {
        item.index = nextIdx;
        refreshLayerInfoBadge();
        return true;
      }
      return false;
    }
    const curIdx = state.flowers.findIndex((f) => f.id === item.id);
    if (curIdx < 0) return false;
    const nextIdx = clamp(computeYSortIndex(hy, item.id), 0, state.flowers.length - 1);
    if (nextIdx !== curIdx) {
      const nextList = state.flowers.slice();
      const [moved] = nextList.splice(curIdx, 1);
      nextList.splice(nextIdx, 0, moved);
      state.flowers = nextList;
      refreshLayerInfoBadge();
      return true;
    }
    return false;
  }

  function computeAutoFlip(cfg, hx) {
    const lean = cfg && cfg.naturalLean ? cfg.naturalLean : 0;
    if (lean > 0 && hx < 0.47) return true;
    if (lean < 0 && hx > 0.53) return true;
    return false;
  }

  function computeSmartDraftPlacement(type) {
    const entry = state.images.get(type);
    const cat = (entry && entry.cfg.category) || '主花';
    const slotsByCat = CFG.layout.slots || {};
    const primarySlots = slotsByCat[cat] || slotsByCat['主花'] || [{ hx: 0.5, hy: 0.36, angle: 0 }];

    const existing = state.flowers.map((f) => getFlowerHead(f));

    const candidates = primarySlots.map((s, idx) => ({
      hx: s.hx,
      hy: s.hy,
      angle: s.angle,
      isHeart: Boolean(s.isHeart),
      orderPenalty: idx * 0.006,
    }));

    if (existing.length >= primarySlots.length) {
      const yRange = cat === '叶材' ? [0.16, 0.36] : (cat === '配花' ? [0.20, 0.38] : [0.22, 0.44]);
      const xRange = cat === '叶材' ? [0.18, 0.82] : [0.24, 0.76];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 5; c++) {
          const hx = xRange[0] + (xRange[1] - xRange[0]) * (c / 4);
          const hy = yRange[0] + (yRange[1] - yRange[0]) * (r / 2);
          const dx = hx - CFG.wrapper.pocket.waistX;
          const dy = Math.max(0.18, CFG.wrapper.pocket.waistY - hy);
          const naturalAngle = clamp(Math.round(Math.atan2(dx, dy) * 180 / Math.PI * 0.78), -44, 44);
          candidates.push({ hx, hy, angle: naturalAngle, isHeart: false, orderPenalty: 0.06 });
        }
      }
    }

    let best = candidates[0];
    let bestScore = -Infinity;
    for (const cand of candidates) {
      let score;
      if (existing.length === 0) {
        score = -cand.orderPenalty;
      } else {
        let minAll = Infinity;
        let minSame = Infinity;
        for (const ex of existing) {
          const d = Math.hypot(cand.hx - ex.hx, (cand.hy - ex.hy) * 1.15);
          if (d < minAll) minAll = d;
          if (ex.category === cat && d < minSame) minSame = d;
        }
        if (!Number.isFinite(minSame)) minSame = 0.35;
        const avgX = existing.reduce((acc, e) => acc + e.hx, 0) / existing.length;
        const balanceBonus = ((avgX - 0.5) * (0.5 - cand.hx)) > 0 ? 0.015 : 0;
        const heartBonus = (cand.isHeart && minSame > 0.12) ? 0.055 : 0;
        score = minSame * 0.72 + minAll * 0.28 + balanceBonus + heartBonus - cand.orderPenalty;
      }
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    const jx = CFG.layout.jitterX || 0;
    const jy = CFG.layout.jitterY || 0;
    const hx = best.hx + (Math.random() * 2 - 1) * jx;
    const hy = best.hy + (Math.random() * 2 - 1) * jy;
    // 默认初始角度统一为 0°，需要斜插时由用户手动旋转
    const angle = 0;
    const flipX = computeAutoFlip(entry && entry.cfg, hx);

    const center = U.headToFlowerCenter(hx, hy, angle, entry.cfg, entry.aspect, CFG.canvas, CFG.layout.rotation);
    const index = computeDefaultInsertIndex(type, hy);
    return {
      x: clamp(center.x, CFG.layout.clampX[0], CFG.layout.clampX[1]),
      y: clamp(center.y, CFG.layout.clampY[0], CFG.layout.clampY[1]),
      angle,
      flipX,
      index,
    };
  }

  // ---------------------------------------------------------------- rendering
  function createFlowerEl(item, isDraft, selected, layerIdx, totalCount) {
    const entry = state.images.get(item.type);
    if (!entry) return null;
    const el = document.createElement('div');
    const isDragging = Boolean(state.drag && state.drag.moved && (
      (isDraft && state.drag.kind === 'draft') ||
      (!isDraft && state.drag.kind === 'flower' && state.drag.id === item.id)
    ));
    el.className = 'flower' +
      (isDraft ? ' draft' : '') +
      (selected ? ' selected' : '') +
      (isDragging ? ' dragging' : '') +
      (isDraft && item.entering ? ' entering' : '');
    el.dataset.key = isDraft ? '__draft__' : item.id;
    el.style.left = (item.x * 100) + '%';
    el.style.top = (item.y * 100) + '%';
    el.style.width = (entry.cfg.baseWidth * 100) + '%';
    el.style.setProperty('--depth-lit', computeDepthBrightness(layerIdx, totalCount).toFixed(3));

    const img = document.createElement('img');
    img.src = entry.src;
    img.alt = entry.cfg.name;
    img.draggable = false;
    img.style.transform = buildFlowerInnerTransform(item);
    el.appendChild(img);
    return el;
  }

  function updateNoteBubble() {
    const isDraggingNow = Boolean(state.drag && state.drag.moved);
    if (isDraggingNow || state.draft) {
      noteBubble.hidden = true;
      return;
    }
    const sel = state.selectedId ? state.flowers.find((f) => f.id === state.selectedId) : null;
    const note = sel && sel.note ? sel.note.trim() : '';
    if (!sel || !note) {
      noteBubble.hidden = true;
      return;
    }
    const entry = state.images.get(sel.type);
    const name = entry ? entry.cfg.name : '花朵';
    $('#noteBubbleText').textContent = `“${note}”`;
    $('#noteBubbleMeta').textContent = `✿ 匿名留言 · ${name}`;
    noteBubble.hidden = false;
  }

  function updateEmptyState() {
    const isEmpty = state.ready && state.flowers.length === 0 && !state.draft && !state.viewMode;
    emptyState.hidden = !isEmpty;
    if (!isEmpty) return;

    const backups = BouquetBackupStore.list(roomId);
    if (backups.length > 0) {
      const latest = backups[0];
      btnQuickRestore.hidden = false;
      btnQuickRestore.dataset.backupId = latest.id;
      btnQuickRestore.textContent = `误清了？恢复最近存档（${latest.count} 枝）`;
    } else {
      btnQuickRestore.hidden = true;
      btnQuickRestore.dataset.backupId = '';
    }
  }

  function updateGiftViewUI() {
    dock.hidden = state.viewMode;
    giftFooter.hidden = !state.viewMode;
    if (!state.viewMode) return;

    const noted = state.flowers.filter((f) => f.note && f.note.trim());
    const sub = $('#giftSubtitle');
    const nextBtn = $('#btnNextNote');
    if (noted.length > 0) {
      sub.textContent = `共 ${state.flowers.length} 枝花 · 藏着 ${noted.length} 条匿名留言，轻点花朵查看`;
      nextBtn.hidden = false;
      const curIdx = noted.findIndex((f) => f.id === state.selectedId);
      nextBtn.textContent = curIdx >= 0 ? `下一条留言 (${curIdx + 1}/${noted.length})` : `查看匿名留言 (${noted.length})`;
    } else {
      sub.textContent = state.flowers.length
        ? `共 ${state.flowers.length} 枝花 · 每一枝都带着朋友的心意`
        : '花束还在准备中';
      nextBtn.hidden = true;
    }
  }

  function updateDockHeightVar() {
    const activeBottom = state.viewMode ? giftFooter : dock;
    if (!activeBottom || activeBottom.hidden) return;
    const h = activeBottom.getBoundingClientRect().height;
    if (h > 0) document.documentElement.style.setProperty('--dock-h', Math.round(h) + 'px');
  }

  function render() {
    const frag = document.createDocumentFragment();
    const draftIdx = (!state.viewMode && state.draft)
      ? clamp(state.draft.index, 0, state.flowers.length)
      : -1;

    const hasDraft = !state.viewMode && Boolean(state.draft);
    const totalCount = state.flowers.length + (hasDraft ? 1 : 0);
    let layerCursor = 0;

    for (let i = 0; i <= state.flowers.length; i++) {
      if (hasDraft && i === draftIdx) {
        const draftEl = createFlowerEl(state.draft, true, true, layerCursor++, totalCount);
        if (draftEl) frag.appendChild(draftEl);
      }
      if (i < state.flowers.length) {
        const f = state.flowers[i];
        const el = createFlowerEl(f, false, !state.draft && f.id === state.selectedId, layerCursor++, totalCount);
        if (el) frag.appendChild(el);
      }
    }

    if (state.draft && state.draft.entering) {
      state.draft.entering = false;
    }

    flowersLayer.replaceChildren(frag);
    renderShadedStage();
    updateEmptyState();
    updateNoteBubble();
    updateGiftViewUI();
    updateUndoButton();
    if (!state.viewMode) {
      updateEditor();
      updateTrayBadgesAndActive();
    }
    updateAdminMeta();
    requestAnimationFrame(updateDockHeightVar);
  }

  function findFlowerEl(key) {
    for (const child of flowersLayer.children) {
      if (child.dataset.key === key) return child;
    }
    return null;
  }

  function applyItemTransform(item, isDraft, isDragging) {
    syncAutoYSort(item, isDraft);
    const key = isDraft ? '__draft__' : item.id;
    const el = findFlowerEl(key);
    if (el) {
      el.style.left = (item.x * 100) + '%';
      el.style.top = (item.y * 100) + '%';
      const img = el.firstElementChild;
      if (img) img.style.transform = buildFlowerInnerTransform(item);
      if (typeof isDragging === 'boolean') {
        el.classList.toggle('dragging', isDragging);
      }
    }
    renderShadedStage();
  }

  // ------------------------------------------------------------- editor / tray
  function getCurrentEdit() {
    if (state.viewMode) return null;
    if (state.draft) return { item: state.draft, isDraft: true };
    if (state.selectedId) {
      const f = state.flowers.find((x) => x.id === state.selectedId);
      if (f) return { item: f, isDraft: false };
    }
    return null;
  }

  function updateAngleDisplay(deg) {
    const rounded = Math.round(deg || 0);
    $('#angleSlider').value = String(rounded);
    const valBtn = $('#angleValue');
    valBtn.textContent = rounded + '°';
    valBtn.classList.toggle('nonzero', rounded !== 0);
  }

  function updateEditor() {
    const cur = getCurrentEdit();
    const bar = $('#editorBar');
    const trayWrap = $('#trayWrap');
    const hint = $('#trayHint');

    if (!cur) {
      bar.hidden = true;
      trayWrap.hidden = false;
      hint.textContent = state.flowers.length ? `已插 ${state.flowers.length} 枝 · 点花继续插` : '点花放入花束';
      return;
    }

    bar.hidden = false;
    if (cur.isDraft) {
      trayWrap.hidden = false;
      hint.textContent = '点别的花可替换 · 拖拽调位置';
    } else {
      trayWrap.hidden = true;
    }

    const entry = state.images.get(cur.item.type);
    const totalLayers = state.flowers.length + (cur.isDraft ? 1 : 0);
    const layerIdx = cur.isDraft
      ? clamp(cur.item.index, 0, state.flowers.length)
      : state.flowers.findIndex((f) => f.id === cur.item.id);

    $('#editorName').textContent = (entry ? entry.cfg.name : '') + (cur.isDraft ? '（待插）' : '');
    $('#editorLayerInfo').textContent = totalLayers > 1 ? `第 ${layerIdx + 1}/${totalLayers} 层` : '';

    const cycleBtn = $('#btnCycleOverlap');
    const validOverlaps = !cur.isDraft
      ? state.overlapIds.filter((id) => state.flowers.some((f) => f.id === id))
      : [];
    if (validOverlaps.length > 1) {
      const pos = validOverlaps.indexOf(cur.item.id);
      cycleBtn.hidden = false;
      cycleBtn.textContent = `重叠 ${pos >= 0 ? pos + 1 : 1}/${validOverlaps.length} · 换一枝`;
    } else {
      cycleBtn.hidden = true;
    }

    const noteEl = $('#noteInput');
    if (document.activeElement !== noteEl) {
      noteEl.value = cur.item.note || '';
    }
    noteEl.placeholder = cur.isDraft ? '留一句匿名留言（可选）' : '匿名留言（可选，修改自动保存）';

    updateAngleDisplay(cur.item.angle);

    const flipBtn = $('#btnFlip');
    flipBtn.classList.toggle('active-toggle', Boolean(cur.item.flipX));
    flipBtn.setAttribute('aria-pressed', cur.item.flipX ? 'true' : 'false');

    $('#btnDelete').hidden = cur.isDraft;
    $('#btnCancel').hidden = !cur.isDraft;
    $('#btnDone').textContent = cur.isDraft ? '插好了' : '完成';

    const showLayerBtns = totalLayers > 1;
    $('#btnBackLayer').hidden = !showLayerBtns;
    $('#btnFrontLayer').hidden = !showLayerBtns;
    if (showLayerBtns) {
      $('#btnBackLayer').disabled = layerIdx <= 0;
      $('#btnFrontLayer').disabled = layerIdx < 0 || layerIdx >= totalLayers - 1;
    }
  }

  function getFlowerCounts() {
    const counts = new Map();
    for (const f of state.flowers) {
      counts.set(f.type, (counts.get(f.type) || 0) + 1);
    }
    return counts;
  }

  function updateTrayBadgesAndActive() {
    const activeType = state.draft ? state.draft.type : null;
    const counts = getFlowerCounts();

    for (const btn of document.querySelectorAll('.tray-item')) {
      const t = btn.dataset.type;
      btn.classList.toggle('active', t === activeType);
      const n = counts.get(t) || 0;
      let badge = btn.querySelector('.tray-badge');
      if (n > 0) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'tray-badge';
          btn.appendChild(badge);
        }
        badge.textContent = String(n);
      } else if (badge) {
        badge.remove();
      }
    }

    for (const tab of document.querySelectorAll('.cat-tab')) {
      const isAct = tab.dataset.cat === state.activeCategory;
      tab.classList.toggle('active', isAct);
      tab.setAttribute('aria-selected', isAct ? 'true' : 'false');
    }
  }

  function renderBackupList() {
    const listEl = $('#backupList');
    if (!listEl) return;
    const backups = BouquetBackupStore.list(roomId);
    listEl.replaceChildren();
    if (!backups.length) {
      const empty = document.createElement('div');
      empty.className = 'backup-empty';
      empty.textContent = '暂无存档（删除、清空或每插 3 枝都会自动存档）';
      listEl.appendChild(empty);
      return;
    }

    for (const bk of backups) {
      const row = document.createElement('div');
      row.className = 'backup-row';
      const info = document.createElement('div');
      info.className = 'backup-info';
      const noteCnt = bk.flowers.filter((f) => f.note && f.note.trim()).length;
      const title = document.createElement('div');
      title.className = 'backup-title';
      title.textContent = `${formatTimeShort(bk.createdAt)} · ${bk.count} 枝` + (noteCnt ? ` · ${noteCnt} 留言` : '');
      const reason = document.createElement('div');
      reason.className = 'backup-reason';
      reason.textContent = bk.reason;
      info.append(title, reason);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-soft btn-small';
      btn.dataset.restoreId = bk.id;
      btn.textContent = '恢复';
      btn.addEventListener('click', async () => {
        await restoreBackupById(bk.id);
        renderBackupList();
      });

      row.append(info, btn);
      listEl.appendChild(row);
    }
  }

  function updateAdminMeta() {
    const cnt = $('#adminCount');
    if (cnt) cnt.textContent = String(state.flowers.length);
    const noteCnt = $('#adminNoteCount');
    if (noteCnt) {
      noteCnt.textContent = String(state.flowers.filter((f) => f.note && f.note.trim()).length);
    }
    const summaryEl = $('#adminSummary');
    if (summaryEl) {
      const counts = getFlowerCounts();
      summaryEl.replaceChildren();
      let hasItems = false;
      for (const cfg of CFG.flowers) {
        const n = counts.get(cfg.id);
        if (!n) continue;
        hasItems = true;
        const pill = document.createElement('span');
        pill.className = 'admin-pill';
        pill.textContent = `${cfg.name} ×${n}`;
        summaryEl.appendChild(pill);
      }
      summaryEl.hidden = !hasItems;
    }
    if (!$('#adminPanel').hidden) {
      renderBackupList();
    }
  }

  function buildCategoryTabs() {
    const tabsEl = $('#categoryTabs');
    tabsEl.replaceChildren();
    const cats = CFG.categories || ['全部', '主花', '配花', '叶材'];
    for (const cat of cats) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-tab' + (cat === state.activeCategory ? ' active' : '');
      btn.dataset.cat = cat;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', cat === state.activeCategory ? 'true' : 'false');
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        if (state.activeCategory === cat) return;
        state.activeCategory = cat;
        buildTray();
        updateTrayBadgesAndActive();
        $('#tray').scrollLeft = 0;
      });
      tabsEl.appendChild(btn);
    }
  }

  function buildTray() {
    const tray = $('#tray');
    tray.replaceChildren();
    for (const cfg of CFG.flowers) {
      if (state.activeCategory !== '全部' && cfg.category !== state.activeCategory) continue;
      const entry = state.images.get(cfg.id);
      if (!entry) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tray-item';
      btn.dataset.type = cfg.id;
      btn.setAttribute('role', 'listitem');

      const img = document.createElement('img');
      img.className = 'tray-thumb';
      img.src = entry.src;
      img.alt = cfg.name;
      img.draggable = false;

      const name = document.createElement('span');
      name.className = 'tray-name';
      name.textContent = cfg.name;

      btn.append(img, name);
      btn.addEventListener('click', () => {
        onTrayPick(cfg.id);
        try { btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (err) { /* ignore */ }
      });
      tray.appendChild(btn);
    }
  }

  function onTrayPick(type) {
    if (!state.ready || state.viewMode) return;
    const entry = state.images.get(type);
    if (!entry) return;
    if (window.BouquetAudio) window.BouquetAudio.playPick();

    if (state.draft) {
      if (state.draft.type === type) return;
      const prevEntry = state.images.get(state.draft.type);
      const prevCat = prevEntry ? prevEntry.cfg.category : null;
      const nextCat = entry.cfg.category;
      state.draft.type = type;
      state.draft.entering = true;
      if (!state.draft.userMoved && prevCat !== nextCat) {
        const smart = computeSmartDraftPlacement(type);
        state.draft.x = smart.x;
        state.draft.y = smart.y;
        state.draft.angle = smart.angle;
        state.draft.flipX = smart.flipX;
        state.draft.index = smart.index;
      } else if (!state.draft.userMoved) {
        state.draft.flipX = computeAutoFlip(entry.cfg, state.draft.x);
      }
      render();
      return;
    }

    state.selectedId = null;
    state.overlapIds = [];
    const smart = computeSmartDraftPlacement(type);
    state.draft = {
      type,
      x: smart.x,
      y: smart.y,
      angle: smart.angle,
      flipX: smart.flipX,
      note: '',
      index: smart.index,
      userMoved: false,
      entering: true,
    };
    render();
  }

  // ---------------------------------------------------------------- hit test
  function hitTestItem(item, p) {
    const entry = state.images.get(item.type);
    if (!entry) return { hit: false, direct: false, distToHead: Infinity };

    const rot = CFG.layout.rotation;
    const w = entry.cfg.baseWidth * p.width;
    const h = w * entry.aspect;
    const cx = item.x * p.width;
    const cy = item.y * p.height;
    const pivotX = cx + (rot.originX - 0.5) * w;
    const pivotY = cy + (rot.originY - 0.5) * h;

    const ang = (item.angle || 0) * Math.PI / 180;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const dx = p.x - pivotX;
    const dy = p.y - pivotY;
    let lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    if (item.flipX) lx = -lx;

    const ix = lx + rot.originX * w;
    const iy = ly + rot.originY * h;
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) {
      return { hit: false, direct: false, distToHead: Infinity };
    }

    const mask = entry.mask;
    const mx = Math.min(mask.width - 1, Math.max(0, Math.floor((ix / w) * mask.width)));
    const my = Math.min(mask.height - 1, Math.max(0, Math.floor((iy / h) * mask.height)));
    const headY = entry.cfg.headY == null ? 0.25 : entry.cfg.headY;
    const distToHead = Math.hypot((ix / w) - 0.5, (iy / h) - headY);

    if (mask.alpha[my * mask.width + mx] > 28) {
      return { hit: true, direct: true, distToHead };
    }

    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const nx = mx + ox;
        const ny = my + oy;
        if (nx < 0 || ny < 0 || nx >= mask.width || ny >= mask.height) continue;
        if (mask.alpha[ny * mask.width + nx] > 90) {
          return { hit: true, direct: false, distToHead };
        }
      }
    }
    return { hit: false, direct: false, distToHead: Infinity };
  }

  function collectHits(p) {
    const directHits = [];
    const fuzzyHits = [];
    for (let i = state.flowers.length - 1; i >= 0; i--) {
      const f = state.flowers[i];
      const res = hitTestItem(f, p);
      if (!res.hit) continue;
      if (res.direct) directHits.push(f);
      else fuzzyHits.push(f);
    }
    return directHits.concat(fuzzyHits);
  }

  function stagePoint(e) {
    const r = (stageCamera || stage).getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      width: r.width,
      height: r.height,
    };
  }

  function startPan(e, onTapEmpty) {
    const sr = stage.getBoundingClientRect();
    state.drag = {
      pointerId: e.pointerId,
      kind: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      originTx: state.zoom.tx,
      originTy: state.zoom.ty,
      stageW: sr.width || 1,
      stageH: sr.height || 1,
      moved: false,
      onTapEmpty: onTapEmpty || null,
    };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }

  // -------------------------------------------------------------- dragging & tap cycling
  let dragRaf = 0;

  function onPointerDown(e) {
    if (!state.ready) return;
    if (e.target && e.target.closest && e.target.closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (state.drag) return;
    e.preventDefault();

    // 若输入框正在聚焦，点画布先失焦收起键盘
    if (document.activeElement === $('#noteInput')) {
      $('#noteInput').blur();
    }

    const p = stagePoint(e);

    // 收花展示模式：仅点花查看匿名留言，不可拖拽（特写态可拖空白平移）
    if (state.viewMode) {
      const hits = collectHits(p);
      if (!hits.length) {
        if (state.zoom.active) {
          startPan(e, () => {
            if (state.selectedId) {
              state.selectedId = null;
              render();
            }
          });
        } else if (state.selectedId) {
          state.selectedId = null;
          render();
        }
        return;
      }
      // 优先展示有留言的花；若重复点同一位置则循环切换
      const notedHits = hits.filter((f) => f.note && f.note.trim());
      const pool = notedHits.length ? notedHits : hits;
      const curIdx = pool.findIndex((f) => f.id === state.selectedId);
      const next = pool[(curIdx + 1) % pool.length];
      state.selectedId = next.id;
      render();
      if (next.note && next.note.trim()) {
        if (window.BouquetAudio) window.BouquetAudio.playNote();
        if (window.BouquetAmbiance) {
          const head = getFlowerHead(next);
          window.BouquetAmbiance.celebrateNote(head.hx, head.hy);
        }
      } else {
        const entry = state.images.get(next.type);
        toast(`${entry ? entry.cfg.name : '这枝花'}（未写留言）`);
      }
      return;
    }

    if (state.draft) {
      if (hitTestItem(state.draft, p).hit) {
        startDrag(e, p, 'draft', null, [], false);
      } else if (state.zoom.active) {
        startPan(e, null);
      }
      return;
    }

    const hits = collectHits(p);
    if (!hits.length) {
      if (state.zoom.active) {
        startPan(e, () => {
          if (state.selectedId) {
            state.selectedId = null;
            state.overlapIds = [];
            render();
          }
        });
      } else if (state.selectedId) {
        state.selectedId = null;
        state.overlapIds = [];
        render();
      }
      return;
    }

    const hitIds = hits.map((f) => f.id);
    const alreadySelectedInHits = state.selectedId && hitIds.includes(state.selectedId);
    const dragTargetId = alreadySelectedInHits ? state.selectedId : hits[0].id;
    state.overlapIds = hitIds;

    if (!alreadySelectedInHits) {
      state.selectedId = dragTargetId;
      render();
    } else {
      updateEditor();
    }

    startDrag(e, p, 'flower', dragTargetId, hitIds, alreadySelectedInHits);
  }

  function startDrag(e, p, kind, id, hitIds, wasAlreadySelected) {
    const item = kind === 'draft' ? state.draft : state.flowers.find((f) => f.id === id);
    if (!item) return;
    state.drag = {
      pointerId: e.pointerId,
      kind,
      id,
      originX: item.x,
      originY: item.y,
      beforeFlowers: kind === 'flower' ? cloneFlowers(state.flowers) : null,
      startClientX: e.clientX,
      startClientY: e.clientY,
      stageX: p.x,
      stageY: p.y,
      rectWidth: p.width,
      rectHeight: p.height,
      hitIds: hitIds || [],
      wasAlreadySelected: Boolean(wasAlreadySelected),
      moved: false,
    };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }

  function onPointerMove(e) {
    const d = state.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    e.preventDefault();

    const dxPx = e.clientX - d.startClientX;
    const dyPx = e.clientY - d.startClientY;
    const slop = (CFG.layout.hitTest && CFG.layout.hitTest.tapSlopPx) || 6;
    if (!d.moved && Math.hypot(dxPx, dyPx) < slop) return;
    if (!d.moved) {
      d.moved = true;
      noteBubble.hidden = true;
    }

    if (d.kind === 'pan') {
      state.zoom.tx = clamp(d.originTx + dxPx / d.stageW, 1 - ZOOM_SCALE, 0);
      state.zoom.ty = clamp(d.originTy + dyPx / d.stageH, 1 - ZOOM_SCALE, 0);
      applyCameraTransform(true);
      return;
    }

    const item = d.kind === 'draft' ? state.draft : state.flowers.find((f) => f.id === d.id);
    if (!item) return;
    if (d.kind === 'draft') item.userMoved = true;

    item.x = clamp(d.originX + dxPx / d.rectWidth, CFG.layout.clampX[0], CFG.layout.clampX[1]);
    item.y = clamp(d.originY + dyPx / d.rectHeight, CFG.layout.clampY[0], CFG.layout.clampY[1]);

    if (!dragRaf) {
      dragRaf = requestAnimationFrame(() => {
        dragRaf = 0;
        if (!state.drag) return;
        const active = state.drag.kind === 'draft'
          ? state.draft
          : state.flowers.find((f) => f.id === state.drag.id);
        if (active) applyItemTransform(active, state.drag.kind === 'draft', true);
      });
    }
  }

  function cycleOverlapSelection(hitIds) {
    const valid = (hitIds || state.overlapIds).filter((id) => state.flowers.some((f) => f.id === id));
    if (valid.length <= 1) return false;
    const curIdx = valid.indexOf(state.selectedId);
    const nextIdx = (curIdx + 1) % valid.length;
    const nextId = valid[nextIdx];
    state.selectedId = nextId;
    state.overlapIds = valid;
    render();
    const target = state.flowers.find((f) => f.id === nextId);
    const entry = target && state.images.get(target.type);
    const name = entry ? entry.cfg.name : '花朵';
    toast(`已切换：${name}（${nextIdx + 1}/${valid.length}）`);
    return true;
  }

  async function onPointerUp(e) {
    const d = state.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    state.drag = null;
    if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; }
    try { stage.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }

    if (d.kind === 'pan') {
      applyCameraTransform(false);
      if (!d.moved && d.onTapEmpty) {
        d.onTapEmpty();
      }
      return;
    }

    if (d.moved) {
      state.lastTap = null;
      const item = d.kind === 'draft' ? state.draft : state.flowers.find((f) => f.id === d.id);
      if (item) applyItemTransform(item, d.kind === 'draft', false);
      if (d.kind === 'flower' && item) {
        if (d.beforeFlowers) {
          state.undoStack.push({ label: '移动花朵', flowers: d.beforeFlowers });
          if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
          updateUndoButton();
        }
        state.overlapIds = [];
        const beforeOrder = d.beforeFlowers ? d.beforeFlowers.map((f) => f.id).join(',') : '';
        const afterOrder = state.flowers.map((f) => f.id).join(',');
        if (beforeOrder && beforeOrder !== afterOrder) {
          const newIdx = state.flowers.findIndex((f) => f.id === item.id);
          render();
          await persistPatch(d.id, { x: item.x, y: item.y }, newIdx >= 0 ? newIdx : undefined);
        } else {
          updateEditor();
          updateNoteBubble();
          await persistPatch(d.id, { x: item.x, y: item.y });
        }
      }
      return;
    }

    if (d.kind === 'flower' && d.hitIds.length > 1) {
      const cycleR = (CFG.layout.hitTest && CFG.layout.hitTest.cycleRadiusPx) || 20;
      const nearLastTap = state.lastTap &&
        Math.hypot(d.stageX - state.lastTap.x, d.stageY - state.lastTap.y) <= cycleR &&
        (Date.now() - state.lastTap.time) < 4000;

      if (d.wasAlreadySelected || nearLastTap) {
        cycleOverlapSelection(d.hitIds);
      } else {
        const top = state.flowers.find((f) => f.id === state.selectedId);
        const entry = top && state.images.get(top.type);
        toast(`已选：${entry ? entry.cfg.name : '花朵'}（再点此处可切换下层）`);
      }
      state.lastTap = { x: d.stageX, y: d.stageY, time: Date.now() };
    } else {
      state.lastTap = { x: d.stageX, y: d.stageY, time: Date.now() };
    }
  }

  async function persistPatch(id, patch, targetIndex) {
    pendingWrites++;
    try {
      const res = await storage.updateFlower(roomId, id, patch, targetIndex);
      syncServerWatermark();
      if (Array.isArray(res)) {
        state.flowers = res;
        if (state.selectedId && !state.flowers.some((f) => f.id === state.selectedId)) {
          state.selectedId = null;
        }
        render();
      }
    } catch (err) {
      console.error('[save] 保存失败', err);
      toast('保存失败，请重试');
    } finally {
      pendingWrites--;
    }
  }

  // --------------------------------------------------- note, angle, flip, layer & delete
  function onNoteInput(e) {
    const cur = getCurrentEdit();
    if (!cur) return;
    cur.item.note = e.target.value;
    if (!cur.isDraft) updateNoteBubble();
  }

  async function onNoteCommit() {
    const cur = getCurrentEdit();
    if (!cur) return;
    const cleaned = normalizeNote($('#noteInput').value);
    cur.item.note = cleaned;
    $('#noteInput').value = cleaned;
    if (!cur.isDraft) {
      await persistPatch(cur.item.id, { note: cleaned });
    }
  }

  let angleBeforeSlide = null;
  function onAnglePointerDown() {
    const cur = getCurrentEdit();
    if (cur && !cur.isDraft) {
      angleBeforeSlide = cloneFlowers(state.flowers);
    }
  }

  function onAngleInput(e) {
    const cur = getCurrentEdit();
    if (!cur) return;
    const val = clamp(Number(e.target.value) || 0, CFG.layout.rotation.min, CFG.layout.rotation.max);
    cur.item.angle = val;
    if (cur.isDraft) cur.item.userMoved = true;
    updateAngleDisplay(val);
    applyItemTransform(cur.item, cur.isDraft, false);
  }

  function onAngleChange() {
    const cur = getCurrentEdit();
    if (!cur || cur.isDraft) return;
    if (angleBeforeSlide) {
      state.undoStack.push({ label: '调整角度', flowers: angleBeforeSlide });
      if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
      angleBeforeSlide = null;
      updateUndoButton();
    }
    persistPatch(cur.item.id, { angle: cur.item.angle });
  }

  async function onAngleResetClick() {
    const cur = getCurrentEdit();
    if (!cur || !cur.item.angle) return;
    if (!cur.isDraft) pushUndo('角度归零');
    cur.item.angle = 0;
    if (cur.isDraft) cur.item.userMoved = true;
    updateAngleDisplay(0);
    applyItemTransform(cur.item, cur.isDraft, false);
    if (!cur.isDraft) {
      await persistPatch(cur.item.id, { angle: 0 });
    }
  }

  async function onFlipClick() {
    const cur = getCurrentEdit();
    if (!cur) return;
    if (window.BouquetAudio) window.BouquetAudio.playSoftClick();
    if (!cur.isDraft) pushUndo('翻转花朵');
    cur.item.flipX = !cur.item.flipX;
    if (cur.isDraft) cur.item.userMoved = true;
    applyItemTransform(cur.item, cur.isDraft, false);
    updateEditor();
    if (!cur.isDraft) {
      await persistPatch(cur.item.id, { flipX: cur.item.flipX });
    }
  }

  async function moveSelected(dir) {
    const cur = getCurrentEdit();
    if (!cur) return;
    if (window.BouquetAudio) window.BouquetAudio.playSoftClick();

    if (cur.isDraft) {
      const next = clamp(state.draft.index + dir, 0, state.flowers.length);
      if (next === state.draft.index) return;
      state.draft.index = next;
      state.draft.manualLayer = true;
      render();
      return;
    }

    const id = cur.item.id;
    const idx = state.flowers.findIndex((f) => f.id === id);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= state.flowers.length) return;

    pushUndo(dir > 0 ? '前移图层' : '后移图层');

    const swapped = state.flowers.slice();
    const movedItem = { ...swapped[idx], manualLayer: true };
    swapped[idx] = swapped[j];
    swapped[j] = movedItem;
    state.flowers = swapped;
    state.selectedId = id;
    render();

    pendingWrites++;
    try {
      const res = await storage.moveFlower(roomId, id, dir, { manualLayer: true });
      syncServerWatermark();
      if (Array.isArray(res)) {
        state.flowers = res;
        state.selectedId = id;
        render();
      }
    } catch (err) {
      console.error('[move] 保存失败', err);
      toast('保存失败，请重试');
      const back = state.flowers.slice();
      const t = back[idx];
      back[idx] = back[j];
      back[j] = t;
      state.flowers = back;
      render();
    } finally {
      pendingWrites--;
    }
  }

  async function onDeleteSelectedClick() {
    const cur = getCurrentEdit();
    if (!cur || cur.isDraft) return;
    const target = cur.item;
    const entry = state.images.get(target.type);
    const name = entry ? entry.cfg.name : '花朵';

    // 删除前同时写入内存撤回栈 + 持久化本地存档，绝不怕手滑丢花！
    pushUndo(`删除${name}`);
    autoBackup(`删除「${name}」前自动备份`);

    pendingWrites++;
    try {
      const res = await storage.removeFlower(roomId, target.id);
      syncServerWatermark();
      state.flowers = Array.isArray(res) ? res : state.flowers.filter((f) => f.id !== target.id);
      state.selectedId = null;
      state.overlapIds = [];
      render();
      toast(`已删除 ${name}`, {
        actionLabel: '撤回',
        onAction: undoLastAction,
      });
    } catch (err) {
      console.error('[delete] 删除失败', err);
      toast('删除失败，请重试');
    } finally {
      pendingWrites--;
    }
  }

  // ------------------------------------------------------- draft commit / etc
  let submitting = false;

  async function onDoneClick() {
    const cur = getCurrentEdit();
    if (!cur) return;

    if (!cur.isDraft) {
      await onNoteCommit();
      state.selectedId = null;
      state.overlapIds = [];
      render();
      return;
    }
    if (submitting) return;

    submitting = true;
    const btn = $('#btnDone');
    btn.disabled = true;

    const d = state.draft;
    const insertIndex = clamp(d.index, 0, state.flowers.length);
    const cleanedNote = normalizeNote($('#noteInput').value || d.note || '');
    const flower = {
      id: genId(),
      type: d.type,
      x: d.x,
      y: d.y,
      angle: d.angle,
      flipX: Boolean(d.flipX),
      manualLayer: Boolean(d.manualLayer),
      note: cleanedNote,
      createdAt: Date.now(),
    };

    pushUndo('插花');
    pendingWrites++;

    try {
      const res = await storage.addFlower(roomId, flower, insertIndex);
      syncServerWatermark();
      if (Array.isArray(res)) {
        state.flowers = res;
      } else {
        const next = state.flowers.slice();
        next.splice(insertIndex, 0, flower);
        state.flowers = next;
      }
      state.draft = null;
      state.selectedId = null;
      state.overlapIds = [];

      // 每满 3 枝自动存一份本地快照，防止极端情况下丢图
      if (state.flowers.length % 3 === 0) {
        autoBackup(`共 ${state.flowers.length} 枝自动存档`);
      }

      render();
      // 触发昼夜小生灵欢呼雀跃 + 彩带花瓣庆祝 + 轻柔星露谷风和弦音效！
      if (window.BouquetAudio) {
        window.BouquetAudio.playCommit(state.activeScene);
      }
      if (window.BouquetAmbiance) {
        const head = getFlowerHead(flower);
        window.BouquetAmbiance.celebrateCommit(head.hx, head.hy);
      }
      const noteHint = cleanedNote ? '（含匿名留言）' : '';
      toast(`已插好 · 共 ${state.flowers.length} 枝${noteHint}`, {
        actionLabel: '撤回',
        onAction: undoLastAction,
      });
    } catch (err) {
      console.error('[commit] 提交失败', err);
      state.undoStack.pop();
      updateUndoButton();
      toast('提交失败，请稍后重试');
    } finally {
      pendingWrites--;
      submitting = false;
      btn.disabled = false;
    }
  }

  function onCancelClick() {
    if (!state.draft) return;
    state.draft = null;
    render();
  }

  // ------------------------------------------------------------- gift view mode
  function setViewMode(enabled) {
    state.viewMode = Boolean(enabled);
    state.draft = null;
    state.overlapIds = [];
    if (state.viewMode) {
      // 进入收花展示模式时，若存在匿名留言，默认先不遮挡花束，由用户点花或点“查看匿名留言”逐条看
      state.selectedId = null;
      closeAdmin();
    } else {
      state.selectedId = null;
    }
    render();
  }

  function cycleNextNoteInView() {
    const noted = state.flowers.filter((f) => f.note && f.note.trim());
    if (!noted.length) return;
    const idx = noted.findIndex((f) => f.id === state.selectedId);
    const next = noted[(idx + 1) % noted.length];
    state.selectedId = next.id;
    render();
    if (window.BouquetAudio) {
      window.BouquetAudio.playNote();
    }
    if (window.BouquetAmbiance) {
      const head = getFlowerHead(next);
      window.BouquetAmbiance.celebrateNote(head.hx, head.hy);
    }
  }

  // ------------------------------------------------------------- admin panel
  function openAdmin() {
    const arc = $('#arcSlider');
    arc.value = String(state.settings.coverOffset);
    $('#arcValue').textContent = formatOffset(state.settings.coverOffset);
    $('#adminPanel').hidden = false;
    updateAdminMeta();
    renderBackupList();
  }

  function closeAdmin() {
    $('#adminPanel').hidden = true;
  }

  function onArcInput(e) {
    const v = clamp(Number(e.target.value) || 0, CFG.admin.offsetMin, CFG.admin.offsetMax);
    state.settings.coverOffset = v;
    $('#arcValue').textContent = formatOffset(v);
    scheduleWrapperRebuild();
    saveSettings();
  }

  function onArcReset() {
    state.settings.coverOffset = CFG.wrapper.coverOffset || 0;
    $('#arcSlider').value = String(state.settings.coverOffset);
    $('#arcValue').textContent = formatOffset(state.settings.coverOffset);
    rebuildWrapperFront();
    saveSettings();
  }

  function onManualBackupClick() {
    if (!state.flowers.length) {
      toast('当前画布为空，无需存档');
      return;
    }
    autoBackup('手动存档', { force: true });
    renderBackupList();
    toast(`已存本地档（${state.flowers.length} 枝）`);
  }

  async function onClearClick() {
    const ok = await confirmDialog('确定清空本地画布？（清空前会自动为你保存一份本地存档，随时可恢复）');
    if (!ok) return;

    const hadFlowers = state.flowers.length > 0;
    if (hadFlowers) {
      pushUndo('清空画布');
      autoBackup('清空前自动备份', { force: true });
    }

    pendingWrites++;
    try {
      await storage.clear(roomId);
      syncServerWatermark();
    } catch (err) {
      console.warn('[clear] 清空存储失败', err);
    } finally {
      pendingWrites--;
    }
    state.flowers = [];
    state.draft = null;
    state.selectedId = null;
    state.overlapIds = [];
    render();
    if (hadFlowers) {
      toast('已清空画布（已自动存档）', {
        actionLabel: '撤回',
        onAction: undoLastAction,
      });
    } else {
      toast('画布已清空');
    }
  }

  // ------------------------------------------------------------------ export
  function buildExportCanvas(options) {
    const opts = options || {};
    // 兼容旧参数 withBackdrop，支持三种模式：'transparent' | 'card' | 'scene'
    const mode = opts.mode || (opts.withBackdrop ? 'card' : 'transparent');
    const isCard = mode === 'card';
    const isScene = mode === 'scene';
    const isNight = (opts.scene || state.activeScene) === 'night';

    const W = CFG.canvas.width;
    const H = CFG.canvas.height;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);

    // 分享图/纪念图整体轻微缩放并上移，给底部落款木牌与桌面留出呼吸空间
    const frameScale = isScene ? 0.90 : (isCard ? 0.93 : 1);
    const frameShiftY = isScene ? -0.028 * H : (isCard ? -0.022 * H : 0);

    // 先在独立透明花束画布上按原始 1:1 比例合成三层夹心（与 DOM 完全一致）
    const bouquetCanvas = document.createElement('canvas');
    bouquetCanvas.width = W;
    bouquetCanvas.height = H;
    const bctx = bouquetCanvas.getContext('2d');
    bctx.imageSmoothingEnabled = false;

    const wRect = getWrapperRect(W, H);
    const { x: wx, y: wy, width: ww, height: wh } = wRect;
    const frontOpts = buildFrontWrapperOptions();
    const shadingScene = isScene ? (isNight ? 'night' : 'day') : 'neutral';
    const paperFilter = isScene && 'filter' in bctx
      ? (isNight
        ? 'brightness(0.79) contrast(1.09) saturate(1.18) sepia(0.14)'
        : 'contrast(1.06) saturate(1.12) brightness(0.97)')
      : '';

    bctx.save();
    if (paperFilter) bctx.filter = paperFilter;
    bctx.drawImage(state.wrapperImg, wx, wy, ww, wh);
    bctx.restore();

    const exportItems = [];
    for (let i = 0; i < state.flowers.length; i++) {
      const f = state.flowers[i];
      const entry = state.images.get(f.type);
      if (!entry) continue;
      exportItems.push({
        item: f,
        cfg: entry.cfg,
        aspect: entry.aspect,
        img: entry.img,
        selected: false,
        dragging: false,
      });
    }
    if (exportItems.length) {
      const ds = CFG.depthShadow || {};
      const presets = ds.presets || {};
      const preset = presets[shadingScene] || presets.neutral || {};
      const pf = preset.pocketFade || { height: 112, color: '#4e2a16', alpha: 0.42 };
      const expCaches = {
        wrapperMask: U.buildWrapperAlphaMaskCanvas(state.wrapperImg, W, H, wRect),
        pocketMask: U.buildStagePocketMaskCanvas(state.wrapperImg, W, H, wRect, frontOpts),
        pocketDepth: U.buildPocketDepthCanvas(W, H, wRect, frontOpts, pf.color, pf.alpha, Math.round(pf.height)),
      };
      U.renderShadedFlowers(bctx, {
        W,
        H,
        items: exportItems,
        rotation: CFG.layout.rotation,
        wrapperRect: wRect,
        frontOpts,
        lightingCfg: ds,
        scene: shadingScene,
        showSelection: false,
        scratch: {},
        caches: expCaches,
      });
    }

    const front = U.buildWrapperFrontCanvas(state.wrapperImg, frontOpts);
    bctx.save();
    if (paperFilter) bctx.filter = paperFilter;
    bctx.drawImage(front, wx, wy, ww, wh);
    bctx.restore();

    if (isScene || isCard) {
      const caption = state.flowers.length
        ? (isScene ? `✿ 一起插的一捧花 · 共 ${state.flowers.length} 枝` : `一起插的一捧花 · 共 ${state.flowers.length} 枝`)
        : '一起插一捧花';
      const scaledBottom = H * 0.5 + ((wy + wh - 10) - H * 0.5) * frameScale + frameShiftY;
      if (isScene) {
        const bgImg = isNight ? state.sceneImages.night : state.sceneImages.day;
        U.drawSceneCardBackdrop(ctx, bgImg, W, H, { isNight, bottomY: scaledBottom, caption });
      } else {
        U.drawCreamCardBackdrop(ctx, W, H, { bottomY: scaledBottom, caption });
      }
      ctx.save();
      ctx.translate(W * 0.5, H * 0.5 + frameShiftY);
      ctx.scale(frameScale, frameScale);
      ctx.drawImage(bouquetCanvas, -W * 0.5, -H * 0.5);
      ctx.restore();
    } else {
      ctx.drawImage(bouquetCanvas, 0, 0);
    }

    return canvas;
  }

  function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function exportPng(exportMode) {
    if (!state.ready) return;
    const mode = exportMode === true ? 'card' : (exportMode || 'transparent');
    const canvas = buildExportCanvas({ mode });
    const suffix = mode === 'scene'
      ? `tavern-${state.activeScene}`
      : (mode === 'card' ? 'card' : 'transparent');
    const filename = `bouquet-${roomId}-${suffix}-${stamp(new Date())}.png`;
    const env = detectMobileSaveMode();

    if (env.preferPreview) {
      const dataUrl = canvas.toDataURL('image/png');
      const note = mode === 'scene'
        ? `长按下方图片 → 保存到相册（1080×1350 小酒吧${state.activeScene === 'night' ? '夜晚' : '白昼'}纪念图）`
        : (mode === 'card'
          ? '长按下方图片 → 保存到相册（1080×1350 奶油底分享图）'
          : '长按下方图片 → 保存到相册（1080×1350 透明底高清 PNG）');
      previewModal(dataUrl, note, filename, mode !== 'transparent');
      return;
    }

    const okMsg = mode === 'scene'
      ? `已导出小酒吧${state.activeScene === 'night' ? '夜晚' : '白昼'}纪念图`
      : (mode === 'card' ? '已导出奶油底分享图' : '已导出透明底高清 PNG');
    if (canvas.toBlob) {
      canvas.toBlob((blob) => {
        if (!blob) {
          triggerDownload(canvas.toDataURL('image/png'), filename);
        } else {
          const url = URL.createObjectURL(blob);
          triggerDownload(url, filename);
          setTimeout(() => URL.revokeObjectURL(url), 6000);
        }
        toast(okMsg);
      }, 'image/png');
    } else {
      triggerDownload(canvas.toDataURL('image/png'), filename);
      toast(okMsg);
    }
  }

  // ------------------------------------------------------------- flower list
  function buildFlowerListText() {
    const counts = getFlowerCounts();
    const lines = [`花材清单（共 ${state.flowers.length} 枝）`];
    for (const cfg of CFG.flowers) {
      const n = counts.get(cfg.id);
      if (n) lines.push(`${cfg.name} ×${n}`);
    }
    const noted = state.flowers.filter((f) => f.note && f.note.trim());
    if (noted.length) {
      lines.push('');
      lines.push(`匿名留言（共 ${noted.length} 条）`);
      for (const f of noted) {
        const entry = state.images.get(f.type);
        lines.push(`- ${entry ? entry.cfg.name : '花朵'}：${f.note}`);
      }
    }
    return lines.join('\n');
  }

  function buildShareUrl(isView) {
    const base = `${location.origin}${location.pathname}`;
    const q = new URLSearchParams();
    if (roomId && roomId !== (CFG.room.defaultId || 'default')) {
      q.set('room', roomId);
    }
    if (isView) {
      q.set('view', '1');
    }
    const qs = q.toString();
    return qs ? `${base}?${qs}` : base;
  }

  async function copyTextWithFallback(text, okMsg) {
    let copied = false;

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (err) { copied = false; }

    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.top = '0';
        ta.style.left = '0';
        ta.style.width = '1px';
        ta.style.height = '1px';
        ta.style.opacity = '0';
        ta.style.fontSize = '16px';
        document.body.appendChild(ta);
        ta.focus({ preventScroll: true });
        ta.select();
        ta.setSelectionRange(0, ta.value.length);
        copied = document.execCommand('copy');
        ta.remove();
      } catch (err) { copied = false; }
    }

    if (copied) toast(okMsg || '已复制');
    else openTextModal(text);
  }

  async function copyFlowerList() {
    await copyTextWithFallback(buildFlowerListText(), '花材清单已复制');
  }

  // ------------------------------------------------------------ modal helpers
  function openModal(buildBody, actions) {
    const modal = $('#modal');
    const body = $('#modalBody');
    const actionsEl = $('#modalActions');
    body.replaceChildren();
    actionsEl.replaceChildren();
    buildBody(body);
    for (const act of actions || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn' + (act.primary ? ' btn-primary' : '');
      b.textContent = act.label;
      b.addEventListener('click', () => { if (act.onClick) act.onClick(); });
      actionsEl.appendChild(b);
    }
    modal.hidden = false;
  }

  function closeModal() {
    $('#modal').hidden = true;
  }

  function previewModal(url, note, filename, isSolid) {
    openModal((body) => {
      const p = document.createElement('p');
      p.textContent = note;
      p.style.marginBottom = '8px';
      const frame = document.createElement('div');
      frame.className = 'modal-image-frame' + (isSolid ? ' solid-frame' : '');
      const img = document.createElement('img');
      img.className = 'modal-image';
      img.src = url;
      img.alt = '导出高清花束图';
      frame.appendChild(img);
      body.append(p, frame);
    }, [
      {
        label: '尝试直接下载',
        onClick: () => {
          triggerDownload(url, filename || 'bouquet.png');
          toast('已发起下载（微信/iOS 建议长按上方图片保存）');
        },
      },
      { label: '关闭', primary: true, onClick: closeModal },
    ]);
  }

  function openTextModal(text) {
    let taRef = null;
    openModal((body) => {
      const p = document.createElement('p');
      p.textContent = '当前环境不支持自动复制，请点「全选」或长按文本框复制：';
      const ta = document.createElement('textarea');
      ta.className = 'modal-textarea';
      ta.value = text;
      ta.readOnly = true;
      taRef = ta;
      body.append(p, ta);
      setTimeout(() => {
        try { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); } catch (err) { /* ignore */ }
      }, 60);
    }, [
      {
        label: '全选',
        onClick: () => {
          if (!taRef) return;
          try { taRef.focus(); taRef.select(); taRef.setSelectionRange(0, taRef.value.length); } catch (err) { /* ignore */ }
        },
      },
      { label: '关闭', primary: true, onClick: closeModal },
    ]);
  }

  function confirmDialog(message) {
    return new Promise((resolve) => {
      openModal((body) => {
        const p = document.createElement('p');
        p.textContent = message;
        body.appendChild(p);
      }, [
        { label: '取消', onClick: () => { closeModal(); resolve(false); } },
        { label: '确定清空', primary: true, onClick: () => { closeModal(); resolve(true); } },
      ]);
    });
  }

  // --------------------------------------------------- long press admin entry
  let lpTimer = null;
  let lpRingTimer = null;
  let lpStart = null;

  function cancelLongPress() {
    if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
    if (lpRingTimer) { clearTimeout(lpRingTimer); lpRingTimer = null; }
    lpStart = null;
    const hotspot = $('#adminHotspot');
    if (hotspot) hotspot.classList.remove('holding');
  }

  function bindLongPress() {
    const hotspot = $('#adminHotspot');
    hotspot.addEventListener('pointerdown', (e) => {
      if (!state.ready) return;
      e.preventDefault();
      e.stopPropagation();
      cancelLongPress();
      lpStart = { x: e.clientX, y: e.clientY };
      lpRingTimer = setTimeout(() => {
        hotspot.classList.add('holding');
      }, 380);
      lpTimer = setTimeout(() => {
        cancelLongPress();
        openAdmin();
      }, 2000);
      try { hotspot.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    hotspot.addEventListener('pointermove', (e) => {
      if (!lpStart || !lpTimer) return;
      if (Math.hypot(e.clientX - lpStart.x, e.clientY - lpStart.y) > 10) cancelLongPress();
    });
    ['pointerup', 'pointercancel'].forEach((ev) => {
      hotspot.addEventListener(ev, cancelLongPress);
    });
  }

  // ------------------------------------------------------ desktop keyboard UX
  let keyPersistTimer = null;
  function scheduleKeyPersist(id, patch, targetIndex) {
    clearTimeout(keyPersistTimer);
    keyPersistTimer = setTimeout(() => {
      persistPatch(id, patch, targetIndex);
    }, 220);
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      if (!$('#modal').hidden) { closeModal(); return; }
      if (!$('#adminPanel').hidden) { closeAdmin(); return; }
      if (state.draft) { onCancelClick(); return; }
      if (state.selectedId) {
        state.selectedId = null;
        state.overlapIds = [];
        render();
      }
      return;
    }

    if (!$('#modal').hidden || !$('#adminPanel').hidden) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (e.key === 'Enter' && document.activeElement === $('#noteInput')) {
        e.preventDefault();
        $('#noteInput').blur();
      }
      return;
    }

    // Ctrl+Z / Cmd+Z 撤回
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
      if (!state.viewMode && state.undoStack.length) {
        e.preventDefault();
        undoLastAction();
      }
      return;
    }

    const cur = getCurrentEdit();
    if (!cur) return;

    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (!cur.isDraft) {
        e.preventDefault();
        onDeleteSelectedClick();
      }
      return;
    }

    const step = e.shiftKey ? 0.02 : 0.005;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (e.key === 'ArrowLeft') cur.item.x = clamp(cur.item.x - step, CFG.layout.clampX[0], CFG.layout.clampX[1]);
      if (e.key === 'ArrowRight') cur.item.x = clamp(cur.item.x + step, CFG.layout.clampX[0], CFG.layout.clampX[1]);
      if (e.key === 'ArrowUp') cur.item.y = clamp(cur.item.y - step, CFG.layout.clampY[0], CFG.layout.clampY[1]);
      if (e.key === 'ArrowDown') cur.item.y = clamp(cur.item.y + step, CFG.layout.clampY[0], CFG.layout.clampY[1]);
      if (cur.isDraft) cur.item.userMoved = true;
      const beforeOrder = !cur.isDraft ? state.flowers.map((f) => f.id).join(',') : '';
      applyItemTransform(cur.item, cur.isDraft, false);
      const orderChanged = !cur.isDraft && beforeOrder !== state.flowers.map((f) => f.id).join(',');
      if (!cur.isDraft) {
        const newIdx = orderChanged ? state.flowers.findIndex((f) => f.id === cur.item.id) : -1;
        scheduleKeyPersist(cur.item.id, { x: cur.item.x, y: cur.item.y }, newIdx >= 0 ? newIdx : undefined);
      }
      return;
    }

    if (e.key === '[' || e.key === ']') {
      e.preventDefault();
      const delta = e.key === '[' ? -2 : 2;
      cur.item.angle = clamp((cur.item.angle || 0) + delta, CFG.layout.rotation.min, CFG.layout.rotation.max);
      if (cur.isDraft) cur.item.userMoved = true;
      updateAngleDisplay(cur.item.angle);
      applyItemTransform(cur.item, cur.isDraft, false);
      if (!cur.isDraft) scheduleKeyPersist(cur.item.id, { angle: cur.item.angle });
      return;
    }

    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      onFlipClick();
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      onDoneClick();
    }
  }

  // ---------------------------------------------------------------- bindings
  function bindEvents() {
    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove);
    stage.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointercancel', onPointerUp);
    stage.addEventListener('contextmenu', (e) => e.preventDefault());
    ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => {
      stage.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    });

    btnUndo.addEventListener('click', (e) => {
      e.stopPropagation();
      undoLastAction();
    });
    if (btnZoomToggle) {
      btnZoomToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        setZoomMode(!state.zoom.active);
      });
    }
    if (btnAudioToggle) {
      btnAudioToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleAudioMode();
      });
    }
    if (btnSceneToggle) {
      btnSceneToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleSceneMode();
      });
    }
    btnQuickRestore.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btnQuickRestore.dataset.backupId;
      if (id) restoreBackupById(id);
    });
    toastAction.addEventListener('click', () => {
      const fn = toastActionHandler;
      toastEl.hidden = true;
      toastActionHandler = null;
      if (fn) fn();
    });

    $('#noteInput').addEventListener('input', onNoteInput);
    $('#noteInput').addEventListener('change', onNoteCommit);
    $('#noteInput').addEventListener('blur', onNoteCommit);
    $('#angleSlider').addEventListener('pointerdown', onAnglePointerDown);
    $('#angleSlider').addEventListener('input', onAngleInput);
    $('#angleSlider').addEventListener('change', onAngleChange);
    $('#angleValue').addEventListener('click', onAngleResetClick);
    $('#btnFrontLayer').addEventListener('click', () => moveSelected(1));
    $('#btnBackLayer').addEventListener('click', () => moveSelected(-1));
    $('#btnFlip').addEventListener('click', onFlipClick);
    $('#btnDelete').addEventListener('click', onDeleteSelectedClick);
    $('#btnCycleOverlap').addEventListener('click', () => cycleOverlapSelection());
    $('#btnDone').addEventListener('click', onDoneClick);
    $('#btnCancel').addEventListener('click', onCancelClick);

    $('#btnNextNote').addEventListener('click', cycleNextNoteInView);
    $('#btnGiftSave').addEventListener('click', () => exportPng('scene'));
    $('#btnExitView').addEventListener('click', () => setViewMode(false));

    $('#adminClose').addEventListener('click', closeAdmin);
    $('#adminPanel').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeAdmin(); });
    $('#btnExport').addEventListener('click', () => exportPng('transparent'));
    $('#btnExportScene').addEventListener('click', () => exportPng('scene'));
    $('#btnExportCard').addEventListener('click', () => exportPng('card'));
    $('#btnCopyList').addEventListener('click', copyFlowerList);
    $('#btnEnterView').addEventListener('click', () => setViewMode(true));
    if ($('#btnCopyCoopLink')) {
      $('#btnCopyCoopLink').addEventListener('click', () => {
        copyTextWithFallback(buildShareUrl(false), '共创链接已复制，发给朋友一起插花吧');
      });
    }
    if ($('#btnCopyGiftLink')) {
      $('#btnCopyGiftLink').addEventListener('click', () => {
        copyTextWithFallback(buildShareUrl(true), '收花展示链接已复制，发给收花人看留言吧');
      });
    }
    $('#btnSaveBackup').addEventListener('click', onManualBackupClick);
    $('#btnClear').addEventListener('click', onClearClick);
    $('#arcSlider').addEventListener('input', onArcInput);
    $('#btnArcReset').addEventListener('click', onArcReset);

    $('#modal').addEventListener('click', (e) => {
      if (e.target === e.currentTarget && $('#modalActions').children.length <= 2) {
        const hasConfirm = Array.from($('#modalActions').children).some((b) => b.textContent === '确定清空');
        if (!hasConfirm) closeModal();
      }
    });

    document.addEventListener('keydown', onKeyDown);

    const trayEl = $('#tray');
    if (trayEl) {
      trayEl.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && trayEl.scrollWidth > trayEl.clientWidth) {
          e.preventDefault();
          trayEl.scrollLeft += e.deltaY;
        }
      }, { passive: false });
    }

    bindLongPress();

    if (window.ResizeObserver) {
      const ro = new ResizeObserver(updateDockHeightVar);
      ro.observe(dock);
      ro.observe(giftFooter);
    }
  }

  // ------------------------------------------------------- remote coop sync
  let syncInFlight = false;
  async function syncFromRemote(opts) {
    if (storage.mode !== 'remote' || !state.ready) return false;
    if (syncInFlight || pendingWrites > 0 || submitting || state.drag) return false;
    if (document.hidden || document.activeElement === $('#noteInput')) return false;

    const silent = Boolean(opts && opts.silent);
    syncInFlight = true;
    try {
      const data = await storage.load(roomId);
      if (pendingWrites > 0 || submitting || state.drag) return false;
      const remoteUpdatedAt = Number(data && data.updatedAt) || 0;
      if (remoteUpdatedAt > 0 && state.lastRemoteUpdatedAt > 0 && remoteUpdatedAt < state.lastRemoteUpdatedAt) {
        // 忽略命中边缘旧缓存的过期快照，防止回滚刚提交的花
        return false;
      }
      if (remoteUpdatedAt > 0) {
        state.lastRemoteUpdatedAt = Math.max(state.lastRemoteUpdatedAt, remoteUpdatedAt);
      }

      const nextFlowers = (Array.isArray(data && data.flowers) ? data.flowers : [])
        .filter((f) => state.images.has(f.type));
      if (flowersSignature(nextFlowers) === flowersSignature(state.flowers)) {
        return false;
      }

      const prevCount = state.flowers.length;
      state.flowers = nextFlowers;
      if (state.draft) {
        state.draft.index = clamp(state.draft.index, 0, nextFlowers.length);
      }
      if (state.selectedId && !nextFlowers.some((f) => f.id === state.selectedId)) {
        state.selectedId = null;
        state.overlapIds = [];
      }
      render();
      if (!silent && nextFlowers.length > prevCount) {
        toast(`有朋友新插了 ${nextFlowers.length - prevCount} 枝花`);
      }
      return true;
    } catch (err) {
      console.warn('[sync] 同步云端花束失败', err);
      return false;
    } finally {
      syncInFlight = false;
    }
  }

  // 只读调试/回归测试钩子（不改变正常交互）
  window.__BOUQUET_DEBUG__ = {
    getState: () => ({
      ready: state.ready,
      viewMode: state.viewMode,
      roomId,
      storageMode: storage.mode,
      flowers: state.flowers.map((f) => ({ ...f })),
      draft: state.draft ? { ...state.draft } : null,
      selectedId: state.selectedId,
      overlapIds: state.overlapIds.slice(),
      undoDepth: state.undoStack.length,
      backups: BouquetBackupStore.list(roomId).map((b) => ({
        id: b.id,
        count: b.count,
        reason: b.reason,
        createdAt: b.createdAt,
      })),
      activeCategory: state.activeCategory,
      activeScene: state.activeScene,
      zoom: {
        active: state.zoom.active,
        scale: state.zoom.active ? ZOOM_SCALE : 1,
        tx: Number(state.zoom.tx.toFixed(4)),
        ty: Number(state.zoom.ty.toFixed(4)),
      },
      sceneLoaded: { day: Boolean(state.sceneImages.day), night: Boolean(state.sceneImages.night) },
      coverOffset: state.settings.coverOffset,
      loadedAssets: state.images.size,
    }),
    syncNow: () => syncFromRemote({ silent: true }),
    buildShareUrl,
    getFlowerHead,
    getLightingState: () => ({ ...lastLightingState, occlusions: lastLightingState.occlusions.slice() }),
    buildFlowerListText,
    buildExportCanvas,
  };

  // -------------------------------------------------------------------- init
  async function init() {
    applyStaticConfig();
    loadSettings();
    bindEvents();

    try {
      await Promise.all([
        loadAssets(),
        (async () => {
          try {
            const data = await storage.load(roomId);
            state.flowers = Array.isArray(data.flowers) ? data.flowers : [];
            state.lastRemoteUpdatedAt = Number(data && data.updatedAt) || 0;
          } catch (err) {
            console.warn('[storage] 读取花束失败', err);
            state.flowers = [];
            if (storage.mode === 'remote' && err && err.message) {
              setTimeout(() => toast(err.message), 300);
            }
          }
        })(),
      ]);

      if (!state.wrapperImg) throw new Error('包装纸加载失败');

      state.flowers = state.flowers.filter((f) => state.images.has(f.type));

      wrapperBack.src = state.wrapperImg.src;
      rebuildWrapperFront();
      buildCategoryTabs();
      buildTray();

      state.ready = true;
      $('#loading').hidden = true;
      render();
      if (window.BouquetAmbiance) {
        window.BouquetAmbiance.init(state.activeScene);
      }
      if (window.BouquetAudio) {
        window.BouquetAudio.init(state.activeScene, syncAudioButton);
      }

      if (storage.mode === 'remote') {
        const intervalMs = (CFG.storage && CFG.storage.syncIntervalMs) || 6000;
        setInterval(() => syncFromRemote({ silent: false }), intervalMs);
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) syncFromRemote({ silent: false });
        });
        window.addEventListener('focus', () => {
          syncFromRemote({ silent: false });
        });
      }

      if (params.get('admin') === '1') openAdmin();
    } catch (err) {
      console.error(err);
      const loading = $('#loading');
      loading.innerHTML = '<div class="loading-inner"><div class="loading-text">加载失败，请刷新重试</div></div>';
    }
  }

  init();
})();
