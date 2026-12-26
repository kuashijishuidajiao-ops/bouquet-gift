/**
 * 一起插一捧花 —— 持久化端到端回归测试套件（零外部依赖，直接驱动本机 Chrome / Edge）
 *
 * 运行方式：
 *   node tests/regression.mjs
 *
 * 验证覆盖：
 *   A. 静态几何与配置校准断言（25 张素材全部加载、高度比例一致、波浪前唇单调有效、空态轻提示）
 *   B. 智能扇形排布验证（10 枝花不堆中心、同类别有合理间距、叶材自然衬底、左右自动对称翻转）
 *   C. 分类筛选 + 草稿态调角度/归零/翻转/调前后层 + 键盘微调 + 持久化刷新恢复
 *   D. 重叠穿透点选（同点连点切换下层）+ 直接拖出被遮挡的下层花 + 多指屏蔽
 *   E. 桌面端双模式真实下载落盘验证（透明底 PNG + 奶油底分享卡，1080×1350、透明/暖底与前层遮挡校验）
 *   F. 微信 / iOS UA 长按保存预览弹窗 + 管理面板实时清单摘要 + 剪贴板复制回退弹窗
 *   G. 多机型视口检查（iPhone SE 375×667 草稿态防挤占）+ 12 枝叶材压力与全花材品种视觉快照
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { onRequest as bouquetApiHandler } from '../edge-functions/api/bouquet.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(__dirname, 'output');

fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function createMemoryKV() {
  const map = new Map();
  return {
    async get(key) { return map.has(key) ? map.get(key) : null; },
    async put(key, val) { map.set(key, String(val)); },
    async delete(key) { map.delete(key); },
    _dump() { return Object.fromEntries(map.entries()); },
  };
}

function createMemoryBlobStore() {
  const map = new Map();
  const getCalls = [];
  const setCalls = [];
  return {
    async get(key, opts) {
      getCalls.push({ key, opts: opts || {} });
      return map.has(key) ? map.get(key) : null;
    },
    async set(key, val, opts) {
      setCalls.push({ key, opts: opts || {} });
      map.set(key, String(val));
    },
    getCalls,
    setCalls,
  };
}

function readNodeRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function startStaticServer(apiController = { enabled: false, kv: null, blob: null }) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const rawUrl = req.url || '/';
      const urlPath = rawUrl.split('?')[0];

      if (apiController.enabled && urlPath === '/api/bouquet') {
        try {
          const method = (req.method || 'GET').toUpperCase();
          const addr = server.address();
          const fullUrl = `http://127.0.0.1:${addr.port}${rawUrl}`;
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(', '));
          }
          const init = { method, headers };
          if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
            const bodyBuf = await readNodeRequestBody(req);
            if (bodyBuf.length) init.body = bodyBuf;
          }
          const webReq = new Request(fullUrl, init);
          const env = {};
          if (apiController.kv) env.BOUQUET_KV = apiController.kv;
          if (apiController.blob) env.__BLOB_STORE__ = apiController.blob;
          const webRes = await bouquetApiHandler({ request: webReq, params: {}, env });
          const outHeaders = {};
          webRes.headers.forEach((v, k) => { outHeaders[k] = v; });
          const outBuf = Buffer.from(await webRes.arrayBuffer());
          res.writeHead(webRes.status, outHeaders);
          res.end(outBuf);
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: err.message }));
        }
        return;
      }

      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.resolve(ROOT, rel);
      if (!full.startsWith(ROOT)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(full, (err, buf) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(full).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(buf);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('未找到本机 Chrome / Edge 浏览器，可通过环境变量 CHROME_PATH 指定路径');
}

function launchBrowser(browserPath, userDataDir) {
  return new Promise((resolve, reject) => {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--window-size=430,900',
      'about:blank',
    ];
    const proc = spawn(browserPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('启动无头浏览器超时:\n' + stderr));
    }, 15000);

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ proc, browserWsUrl: m[1] });
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`浏览器异常退出 (${code}):\n${stderr}`));
    });
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) for (const fn of list) fn(msg.params, msg.sessionId);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, timeoutMs = 10000, intervalMs = 80, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  throw new Error(`等待超时: ${label}`);
}

function parsePngHeader(buf) {
  const sig = buf.subarray(0, 8);
  const expected = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(sig.equals(expected), '导出文件必须是合法 PNG');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  return { width, height, bitDepth, colorType };
}

async function runTests() {
  const apiController = { enabled: false, kv: null, blob: null };
  const { server, baseUrl } = await startStaticServer(apiController);
  const browserPath = findBrowser();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bouquet-test-'));
  const userDataDir = path.join(tmpRoot, 'profile');
  const downloadDir = path.join(tmpRoot, 'downloads');
  fs.mkdirSync(downloadDir, { recursive: true });

  console.log(`Server:  ${baseUrl}`);
  console.log(`Browser: ${browserPath}`);

  let proc;
  let cdp;
  const errors = [];

  try {
    const launched = await launchBrowser(browserPath, userDataDir);
    proc = launched.proc;
    cdp = new CDPClient(launched.browserWsUrl);
    await cdp.connect();

    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
      eventsEnabled: true,
    });

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params = {}) => cdp.send(method, params, sessionId);

    await send('Page.enable');
    await send('Runtime.enable');

    const setViewport = async (width, height, scale = 2) => {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: scale,
        mobile: false,
      });
      await sleep(80);
    };
    await setViewport(430, 880);

    cdp.on('Runtime.exceptionThrown', (p) => {
      errors.push('Uncaught exception: ' + (p.exceptionDetails?.text || JSON.stringify(p)));
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        errors.push('Console error: ' + (p.args || []).map((a) => a.value || a.description).join(' '));
      }
    });

    const evalJS = async (expression) => {
      const res = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error('JS eval failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
      }
      return res.result?.value;
    };

    const openRoom = async (room, query = '') => {
      const url = `${baseUrl}/?room=${encodeURIComponent(room)}${query}`;
      await send('Page.navigate', { url });
      await waitFor(
        () => evalJS('Boolean(window.__BOUQUET_DEBUG__ && window.__BOUQUET_DEBUG__.getState().ready)'),
        12000,
        100,
        `room ${room} ready`
      );
      await sleep(120);
    };

    const screenshot = async (filename) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(OUT_DIR, filename);
      fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
      return outPath;
    };

    const clickEl = async (selector) => {
      const ok = await evalJS(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || el.hidden) return false;
        el.click();
        return true;
      })()`);
      assert.ok(ok, `点击元素失败: ${selector}`);
      await sleep(50);
    };

    const pickAndCommit = async (flowerId) => {
      await evalJS(`(() => {
        const tabAll = document.querySelector('.cat-tab[data-cat="全部"]');
        if (tabAll && !tabAll.classList.contains('active')) tabAll.click();
      })()`);
      await clickEl(`.tray-item[data-type="${flowerId}"]`);
      await clickEl('#btnDone');
      await sleep(45);
    };

    // =========================================================================
    // Suite A: 静态配置、几何校准与空态轻提示
    // =========================================================================
    console.log('\n[Suite A] 静态配置、素材校准与空态引导...');
    await openRoom('suite_a');
    const calibReport = await evalJS(`(() => {
      const cfg = window.BOUQUET_CONFIG;
      const st = window.__BOUQUET_DEBUG__.getState();
      const contour = cfg.wrapper.lipContour;
      let monotonic = true;
      for (let i = 1; i < contour.length; i++) {
        if (contour[i][0] < contour[i - 1][0]) monotonic = false;
      }
      const heights = [];
      for (const f of cfg.flowers) {
        const img = document.querySelector('.tray-item[data-type="' + f.id + '"] img');
        const hNorm = f.baseWidth * (img.naturalHeight / img.naturalWidth) * (cfg.canvas.width / cfg.canvas.height);
        heights.push({ id: f.id, bw: f.baseWidth, hNorm: Number(hNorm.toFixed(3)) });
      }
      const emptyHintVisible = !document.querySelector('#emptyState').hidden;
      return {
        totalConfig: cfg.flowers.length,
        loadedAssets: st.loadedAssets,
        monotonic,
        contourStart: contour[0][0],
        contourEnd: contour[contour.length - 1][0],
        emptyHintVisible,
        heights,
      };
    })()`);

    assert.equal(calibReport.loadedAssets, calibReport.totalConfig, `全部 ${calibReport.totalConfig} 张花材必须成功加载`);
    assert.ok(calibReport.monotonic && calibReport.contourStart === 0 && calibReport.contourEnd === 1, '前唇轮廓必须覆盖 [0, 1] 且单调');
    assert.ok(calibReport.emptyHintVisible, '空花捧时应展示温柔空态引导提示');
    for (const item of calibReport.heights) {
      assert.ok(item.bw >= 0.075 && item.bw <= 0.20, `${item.id} baseWidth=${item.bw} 应在校准区间 [0.075, 0.20]`);
      assert.ok(item.hNorm >= 0.135 && item.hNorm <= 0.245, `${item.id} 视觉高度 hNorm=${item.hNorm} 应在协调区间 [0.135, 0.245]`);
    }
    await screenshot('00_empty_wrapper.png');
    console.log(`  PASS: ${calibReport.loadedAssets}/${calibReport.totalConfig} 素材校准通过，空态引导正常`);

    // =========================================================================
    // Suite B: 智能扇形排布 + 自动镜像对称验证（10 枝花）
    // =========================================================================
    console.log('\n[Suite B] 智能扇形排布与左右自动对称（10 枝花束）...');
    await openRoom('suite_b');
    const stems10 = [
      'ming_fern_01', 'eucalyptus_green_01', 'pennycress_green_02',
      'babys_breath_white', 'bunny_tail_cream',
      'lily_white', 'rose_pink', 'rose_cream', 'tulip_peach', 'daisy_white',
    ];
    for (const id of stems10) {
      await pickAndCommit(id);
    }
    await sleep(160);

    const layoutMetrics = await evalJS(`(() => {
      const dbg = window.__BOUQUET_DEBUG__;
      const st = dbg.getState();
      const heads = st.flowers.map((f, idx) => {
        const h = dbg.getFlowerHead(f);
        return { id: f.id, type: f.type, idx, hx: h.hx, hy: h.hy, cat: h.category, angle: f.angle, flipX: f.flipX };
      });
      const meanX = heads.reduce((s, a) => s + a.hx, 0) / heads.length;
      const stdX = Math.sqrt(heads.reduce((s, a) => s + (a.hx - meanX) ** 2, 0) / heads.length);
      const spanX = Math.max(...heads.map((a) => a.hx)) - Math.min(...heads.map((a) => a.hx));
      let minSameCatDist = Infinity;
      for (let i = 0; i < heads.length; i++) {
        for (let j = i + 1; j < heads.length; j++) {
          if (heads[i].cat === heads[j].cat) {
            const d = Math.hypot(heads[i].hx - heads[j].hx, heads[i].hy - heads[j].hy);
            if (d < minSameCatDist) minSameCatDist = d;
          }
        }
      }
      const leafAvgIdx = heads.filter((h) => h.cat === '叶材').reduce((s, a) => s + a.idx, 0) / 3;
      const mainAvgIdx = heads.filter((h) => h.cat === '主花').reduce((s, a) => s + a.idx, 0) / 5;
      const angledCount = heads.filter((h) => Math.abs(h.angle) >= 6).length;
      const flippedCount = heads.filter((h) => h.flipX).length;
      const emptyHidden = document.querySelector('#emptyState').hidden;
      const roseBadge = document.querySelector('.tray-item[data-type="rose_pink"] .tray-badge')?.textContent || '';
      return { count: heads.length, stdX, spanX, minSameCatDist, leafAvgIdx, mainAvgIdx, angledCount, flippedCount, emptyHidden, roseBadge };
    })()`);

    assert.equal(layoutMetrics.count, 10, '应成功提交 10 枝花');
    assert.ok(layoutMetrics.stdX >= 0.11, `横向标准差过小 (${layoutMetrics.stdX.toFixed(3)})`);
    assert.ok(layoutMetrics.spanX >= 0.35, `横向跨度过小 (${layoutMetrics.spanX.toFixed(3)})`);
    assert.ok(layoutMetrics.minSameCatDist >= 0.08, `同类花头最小间距过近 (${layoutMetrics.minSameCatDist.toFixed(3)})`);
    assert.ok(layoutMetrics.leafAvgIdx < layoutMetrics.mainAvgIdx, '45° 俯视自动排序下位于上方的叶材默认应排在下方主花之后');
    assert.equal(layoutMetrics.angledCount, 0, '新放入花材默认初始角度应统一为 0°');
    assert.ok(layoutMetrics.flippedCount >= 2, '位于左侧的向右偏斜花材应自动水平镜像对称');
    assert.ok(layoutMetrics.emptyHidden, '插花后空态提示应自动隐藏');
    assert.equal(layoutMetrics.roseBadge, '1', '选花栏角标应准确显示已插数量');
    const shot10 = await screenshot('01_bouquet_10_stems.png');
    console.log(`  PASS: spanX=${layoutMetrics.spanX.toFixed(2)}, stdX=${layoutMetrics.stdX.toFixed(3)}, autoFlip=${layoutMetrics.flippedCount}, leafIdx=${layoutMetrics.leafAvgIdx.toFixed(1)} < mainIdx=${layoutMetrics.mainAvgIdx.toFixed(1)}`);
    console.log(`  Screenshot -> ${shot10}`);

    // =========================================================================
    // Suite C: 分类筛选 + 草稿调角度/归零/翻转/调图层 + 键盘微调 + 持久化
    // =========================================================================
    console.log('\n[Suite C] 分类筛选 + 翻转/角度归零/图层/键盘微调 + 持久化...');
    await openRoom('suite_c');
    await pickAndCommit('rose_pink');
    await clickEl('.cat-tab[data-cat="叶材"]');
    const leafTabCount = await evalJS('document.querySelectorAll(".tray-item").length');
    const expectedLeafCount = await evalJS('window.BOUQUET_CONFIG.flowers.filter(f => f.category === "叶材").length');
    assert.equal(leafTabCount, expectedLeafCount, `叶材分类下应展示 ${expectedLeafCount} 款叶材`);
    await clickEl('.tray-item[data-type="eucalyptus_green_01"]');

    // 点击角度数值按钮测试一键归零，再通过键盘 [ / ] 与 F 翻转、前移一层
    const initialFlip = await evalJS('window.__BOUQUET_DEBUG__.getState().draft.flipX');
    await clickEl('#angleValue');
    const afterReset = await evalJS('window.__BOUQUET_DEBUG__.getState().draft.angle');
    assert.equal(afterReset, 0, '点击角度读数应一键归零');

    await evalJS(`(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    })()`);
    await clickEl('#btnFrontLayer');
    const draftAfter = await evalJS('window.__BOUQUET_DEBUG__.getState().draft');
    assert.equal(draftAfter.angle, -4, '两次 [ 快捷键应将角度微调至 -4°');
    assert.equal(draftAfter.flipX, !initialFlip, 'F 快捷键应切换水平翻转状态');
    assert.equal(draftAfter.index, 1, '前移后草稿应位于第 1 层');
    await clickEl('#btnDone');

    // 刷新页面验证 flipX、angle、图层顺序全部持久化
    await openRoom('suite_c');
    const persisted = await evalJS('window.__BOUQUET_DEBUG__.getState().flowers');
    assert.equal(persisted.length, 2, '刷新后应恢复 2 枝花');
    assert.equal(persisted[1].type, 'eucalyptus_green_01', '前移后的尤加利应保持在顶层');
    assert.equal(persisted[1].angle, -4, '角度 -4° 应持久化');
    assert.equal(persisted[1].flipX, !initialFlip, 'flipX 状态应持久化');

    // 验证 45° 俯视自动 Y 排序（越靠下越靠前）与手动前移覆盖权
    await openRoom('suite_ysort');
    await evalJS(`(() => {
      const payload = {
        roomId: 'suite_ysort',
        flowers: [
          { id: 'upper_flower', type: 'rose_pink', x: 0.48, y: 0.30, angle: 0, flipX: false, manualLayer: false, createdAt: 1000 },
          { id: 'lower_flower', type: 'rose_caramel', x: 0.52, y: 0.48, angle: 0, flipX: false, manualLayer: false, createdAt: 2000 },
        ],
        updatedAt: Date.now(),
      };
      localStorage.setItem('bouquet:v1:suite_ysort', JSON.stringify(payload));
    })()`);
    await openRoom('suite_ysort');

    // 选中下方焦糖玫瑰并向上拖过上方粉玫瑰 -> 应自动退居后层（index 0）
    const dragPts = await evalJS(`(() => {
      const r = document.querySelector('#stage').getBoundingClientRect();
      return {
        sx: r.left + r.width * 0.52,
        sy: r.top + r.height * 0.42,
        ex: r.left + r.width * 0.52,
        ey: r.top + r.height * 0.16,
      };
    })()`);
    await evalJS(`(() => {
      const stage = document.querySelector('#stage');
      stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: ${dragPts.sx}, clientY: ${dragPts.sy}, pointerId: 1, button: 0 }));
      stage.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: ${dragPts.ex}, clientY: ${dragPts.ey}, pointerId: 1, button: 0 }));
      stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: ${dragPts.ex}, clientY: ${dragPts.ey}, pointerId: 1, button: 0 }));
    })()`);
    await sleep(140);
    const afterDragUp = await evalJS('window.__BOUQUET_DEBUG__.getState().flowers');
    assert.equal(afterDragUp[0].id, 'lower_flower', '拖到上方后应自动退到后层 (index 0)');

    // 刷新页面确认自动 Y 排序结果持久化，再点「前移」手动覆盖并锁层
    await openRoom('suite_ysort');
    const afterReloadY = await evalJS('window.__BOUQUET_DEBUG__.getState().flowers');
    assert.equal(afterReloadY[0].id, 'lower_flower', '刷新后 45° 自动 Y 排序顺序应保持');
    await evalJS(`(() => {
      const stage = document.querySelector('#stage');
      const r = stage.getBoundingClientRect();
      const el = document.querySelector('.flower[data-key="lower_flower"]');
      const er = el.getBoundingClientRect();
      const cx = er.left + er.width * 0.5, cy = er.top + er.height * 0.25;
      stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 1, button: 0 }));
      stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 1, button: 0 }));
    })()`);
    await sleep(60);
    await clickEl('#btnFrontLayer');
    await sleep(120);
    const afterManual = await evalJS('window.__BOUQUET_DEBUG__.getState().flowers');
    assert.equal(afterManual[1].id, 'lower_flower', '手动前移应将其覆盖提到前层');
    assert.equal(afterManual[1].manualLayer, true, '手动前移后应标记 manualLayer=true');
    console.log('  PASS: 分类筛选、角度归零、翻转、键盘微调、45° 自动 Y 排序与手动覆盖通过');

    // =========================================================================
    // Suite D: 重叠穿透点选（Cycle-Pick）+ 拖出下层花（含翻转命中）+ 多指屏蔽
    // =========================================================================
    console.log('\n[Suite D] 重叠穿透点选与拖拽下层花（含翻转与多指屏蔽）...');
    await openRoom('suite_d');
    await evalJS(`(() => {
      const payload = {
        roomId: 'suite_d',
        flowers: [
          { id: 'bottom_rose', type: 'rose_pink', x: 0.50, y: 0.42, angle: 0, flipX: true, createdAt: 1000 },
          { id: 'top_sun', type: 'sunflower_yellow', x: 0.50, y: 0.42, angle: 0, flipX: false, createdAt: 2000 },
        ],
        updatedAt: Date.now(),
      };
      localStorage.setItem('bouquet:v1:suite_d', JSON.stringify(payload));
    })()`);
    await openRoom('suite_d');

    const tapTarget = await evalJS(`(() => {
      const r = document.querySelector('#stage').getBoundingClientRect();
      return { x: r.left + r.width * 0.50, y: r.top + r.height * 0.36 };
    })()`);

    const dispatchPointer = async (type, x, y, pointerId = 1, pointerType = 'touch') => {
      await evalJS(`(() => {
        const stage = document.querySelector('#stage');
        const ev = new PointerEvent(${JSON.stringify(type)}, {
          bubbles: true, cancelable: true,
          clientX: ${x}, clientY: ${y},
          pointerId: ${pointerId}, pointerType: ${JSON.stringify(pointerType)}, button: 0, isPrimary: ${pointerId === 1},
        });
        stage.dispatchEvent(ev);
      })()`);
    };

    await dispatchPointer('pointerdown', tapTarget.x, tapTarget.y);
    await dispatchPointer('pointerup', tapTarget.x, tapTarget.y);
    await sleep(50);
    const afterTap1 = await evalJS('window.__BOUQUET_DEBUG__.getState()');
    assert.equal(afterTap1.selectedId, 'top_sun', '首次点击重叠区域应选中顶层花');
    assert.equal(afterTap1.overlapIds.length, 2, '应检测到 2 朵重叠花（含翻转态粉玫瑰）');

    await dispatchPointer('pointerdown', tapTarget.x, tapTarget.y);
    await dispatchPointer('pointerup', tapTarget.x, tapTarget.y);
    await sleep(50);
    const afterTap2 = await evalJS('window.__BOUQUET_DEBUG__.getState()');
    assert.equal(afterTap2.selectedId, 'bottom_rose', '同点再次轻点应穿透切换到下层粉玫瑰');

    await dispatchPointer('pointerdown', tapTarget.x, tapTarget.y, 1, 'touch');
    await dispatchPointer('pointerdown', tapTarget.x + 20, tapTarget.y + 20, 2, 'touch');
    await dispatchPointer('pointermove', tapTarget.x - 50, tapTarget.y - 20, 1, 'touch');
    await dispatchPointer('pointermove', tapTarget.x + 80, tapTarget.y + 80, 2, 'touch');
    await dispatchPointer('pointerup', tapTarget.x - 50, tapTarget.y - 20, 1, 'touch');
    await dispatchPointer('pointerup', tapTarget.x + 80, tapTarget.y + 80, 2, 'touch');
    await sleep(120);

    const afterDrag = await evalJS('window.__BOUQUET_DEBUG__.getState().flowers');
    const roseAfter = afterDrag.find((f) => f.id === 'bottom_rose');
    const sunAfter = afterDrag.find((f) => f.id === 'top_sun');
    assert.ok(roseAfter.x < 0.44, `下层粉玫瑰应被向左拖出 (x=${roseAfter.x.toFixed(3)})`);
    assert.ok(Math.abs(sunAfter.x - 0.50) < 0.001, '顶层向日葵不应被误拖动');
    console.log(`  PASS: 重叠穿透切换成功，翻转态下层玫瑰拖出至 x=${roseAfter.x.toFixed(3)}，多指干扰已屏蔽`);

    // =========================================================================
    // Suite E: 桌面双模式真实下载落盘验证（透明底 PNG + 奶油底分享图）
    // =========================================================================
    console.log('\n[Suite E] 桌面真实下载落盘（透明底 PNG & 奶油底分享图）...');
    await openRoom('suite_b', '&admin=1');

    // 检查管理面板实时花材统计胶囊并截取管理面板视觉快照
    const summaryCount = await evalJS('document.querySelectorAll("#adminSummary .admin-pill").length');
    assert.equal(summaryCount, 10, '管理面板应实时展示 10 种花材统计胶囊');
    await screenshot('09_admin_panel.png');

    const waitDownloadedMatch = async (pattern, label) => waitFor(() => {
      const files = fs.readdirSync(downloadDir).filter((f) => pattern.test(f) && !f.endsWith('.crdownload'));
      if (!files.length) return null;
      const full = path.join(downloadDir, files[0]);
      const stat = fs.statSync(full);
      return stat.size > 20000 ? full : null;
    }, 10000, 120, label);

    // 1. 透明底 PNG 落盘
    await clickEl('#btnExport');
    const transparentFile = await waitDownloadedMatch(/transparent.*\.png$/, '透明底 PNG 下载落盘');
    const transBuf = fs.readFileSync(transparentFile);
    const transInfo = parsePngHeader(transBuf);
    assert.equal(transInfo.width, 1080);
    assert.equal(transInfo.height, 1350);
    assert.equal(transInfo.colorType, 6);
    fs.copyFileSync(transparentFile, path.join(OUT_DIR, '02_exported_1080x1350.png'));

    // 2. 奶油底分享图落盘
    await clickEl('#btnExportCard');
    const cardFile = await waitDownloadedMatch(/card.*\.png$/, '奶油底分享图下载落盘');
    const cardBuf = fs.readFileSync(cardFile);
    const cardInfo = parsePngHeader(cardBuf);
    assert.equal(cardInfo.width, 1080);
    assert.equal(cardInfo.height, 1350);
    fs.copyFileSync(cardFile, path.join(OUT_DIR, '04_exported_card_1080x1350.png'));

    // 3. 小酒吧氛围纪念图落盘（切换到夜晚暖灯后导出）
    await openRoom('suite_b', '&admin=1&scene=night');
    const sceneLoaded = await evalJS('window.__BOUQUET_DEBUG__.getState().sceneLoaded');
    assert.ok(sceneLoaded.day && sceneLoaded.night, '昼夜双景小酒吧背景图必须全部预加载成功');
    await clickEl('#btnExportScene');
    const sceneFile = await waitDownloadedMatch(/tavern-night.*\.png$/, '小酒吧夜晚纪念图下载落盘');
    const sceneBuf = fs.readFileSync(sceneFile);
    const sceneInfo = parsePngHeader(sceneBuf);
    assert.equal(sceneInfo.width, 1080);
    assert.equal(sceneInfo.height, 1350);
    fs.copyFileSync(sceneFile, path.join(OUT_DIR, '12_exported_tavern_night.png'));

    // 验证透明底四角透明、奶油底四角为暖米不透明、且前层包装纸真实压住花茎
    const pixelCheck = await evalJS(`(() => {
      const c1 = window.__BOUQUET_DEBUG__.buildExportCanvas({ withBackdrop: false });
      const ctx1 = c1.getContext('2d');
      const tl1 = Array.from(ctx1.getImageData(2, 2, 1, 1).data);
      const frontFold = Array.from(ctx1.getImageData(540, 770, 1, 1).data);
      const c2 = window.__BOUQUET_DEBUG__.buildExportCanvas({ withBackdrop: true });
      const ctx2 = c2.getContext('2d');
      const tl2 = Array.from(ctx2.getImageData(2, 2, 1, 1).data);
      return { tl1, frontFold, tl2 };
    })()`);

    assert.equal(pixelCheck.tl1[3], 0, '透明底 PNG 四角必须透明');
    assert.ok(pixelCheck.tl2[3] === 255 && pixelCheck.tl2[0] > 215 && pixelCheck.tl2[1] > 205, '奶油底分享图四角应为不透明暖米色');
    assert.ok(
      pixelCheck.frontFold[3] > 240 && pixelCheck.frontFold[0] > 200 && pixelCheck.frontFold[0] > pixelCheck.frontFold[1],
      `前层包装纸应正确压住花茎 (rgba=${pixelCheck.frontFold.join(',')})`
    );
    console.log(`  PASS: 透明底 (${(transBuf.length / 1024).toFixed(1)} KB) 与奶油底分享卡 (${(cardBuf.length / 1024).toFixed(1)} KB) 均成功落盘并校验像素`);

    // =========================================================================
    // Suite F: 微信 / iOS UA 长按保存预览 + 剪贴板回退弹窗
    // =========================================================================
    console.log('\n[Suite F] 微信/iOS 长按保存预览 & 剪贴板回退弹窗...');
    await send('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47',
    });
    await clickEl('#btnExportCard');
    await sleep(120);
    const mobilePreview = await evalJS(`(() => {
      const modal = document.querySelector('#modal');
      const img = document.querySelector('.modal-image');
      const text = document.querySelector('#modalBody')?.textContent || '';
      return { open: !modal.hidden, isDataPng: Boolean(img && img.src.startsWith('data:image/png;base64,')), text };
    })()`);
    assert.ok(mobilePreview.open && mobilePreview.isDataPng, '微信/iOS 下应弹出 base64 PNG 长按预览窗');
    assert.ok(mobilePreview.text.includes('长按'), '弹窗应包含长按保存指引');
    await clickEl('#modalActions .btn-primary');

    await evalJS(`(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true });
      document.execCommand = () => false;
    })()`);
    await clickEl('#btnCopyList');
    await sleep(120);
    const fallbackModal = await evalJS(`(() => {
      const ta = document.querySelector('.modal-textarea');
      const btns = Array.from(document.querySelectorAll('#modalActions button')).map((b) => b.textContent);
      return { open: !document.querySelector('#modal').hidden, value: ta ? ta.value : '', btns };
    })()`);
    assert.ok(fallbackModal.open && fallbackModal.value.includes('花材清单（共 10 枝）') && fallbackModal.btns.includes('全选'));
    console.log('  PASS: 微信/iOS 预览窗与剪贴板回退窗均正常');

    // =========================================================================
    // Suite G: 多机型小屏（iPhone SE 375×667）草稿态适配 + 全花材 & 叶材压力快照
    // =========================================================================
    console.log('\n[Suite G] 小屏草稿态布局检查 & 压力/全品种视觉快照...');
    await send('Emulation.setUserAgentOverride', { userAgent: '' });

    // 1. iPhone SE (375×667) 草稿态布局检查
    await setViewport(375, 667);
    await openRoom('suite_b');
    await clickEl('.tray-item[data-type="rose_apricot"]');
    await sleep(160);
    const seMetrics = await evalJS(`(() => {
      const s = document.querySelector('#stage').getBoundingClientRect();
      const d = document.querySelector('#dock').getBoundingClientRect();
      return { stageW: Math.round(s.width), stageH: Math.round(s.height), stageBottom: Math.round(s.bottom), dockTop: Math.round(d.top), dockH: Math.round(d.height) };
    })()`);
    assert.ok(seMetrics.stageH >= 360, `iPhone SE 草稿态画布高度应 >= 360px (实测 ${seMetrics.stageH}px)`);
    assert.ok(seMetrics.stageBottom <= seMetrics.dockTop + 2, 'iPhone SE 下画布与底部 Dock 不应重叠');
    await screenshot('05_iphone_se_draft.png');
    console.log(`  PASS: iPhone SE (375×667) 草稿态 stage=${seMetrics.stageW}×${seMetrics.stageH}, dockH=${seMetrics.dockH}`);

    // 2. 切回标准手机视口渲染 12 枝叶材压力束 + 12 枝莫兰迪多品种花束（覆盖剩余全部素材）
    await setViewport(430, 880);
    await openRoom('suite_g');
    const stems12 = [
      'eucalyptus_green_01', 'eucalyptus_green_02', 'eucalyptus_green_03',
      'ming_fern_01', 'ming_fern_02',
      'pennycress_green_01', 'pennycress_green_02',
      'babys_breath_white',
      'sunflower_yellow', 'rose_pink', 'rose_peach', 'carnation_pink',
    ];
    for (const id of stems12) await pickAndCommit(id);
    await sleep(160);
    await screenshot('03_foliage_stress_12.png');

    await openRoom('suite_pastel');
    const stemsPastel = [
      'ming_fern_03', 'pennycress_green_03', 'dusty_miller_silver', 'eucalyptus_green_03',
      'babys_breath_white', 'bellflower_blue', 'lisianthus_lavender', 'daisy_pink',
      'rose_apricot', 'rose_deep_pink', 'rose_cream', 'lily_white',
    ];
    for (const id of stemsPastel) await pickAndCommit(id);
    await sleep(160);
    await screenshot('06_pastel_variety_12.png');

    // 验证下锥体防穿帮遮罩 + 包装纸外缘 0 阴影泄漏（transparent 导出纯净校验）
    const pokeCheck = await evalJS(`(() => {
      const c = window.__BOUQUET_DEBUG__.buildExportCanvas({ withBackdrop: false });
      const ctx = c.getContext('2d');
      // 抽查下锥体左外侧 (x=140, y=800..1200) 与右外侧 (x=940, y=800..1200)
      let leaked = 0;
      for (let y = 800; y <= 1200; y += 8) {
        if (ctx.getImageData(140, y, 1, 1).data[3] > 0) leaked++;
        if (ctx.getImageData(940, y, 1, 1).data[3] > 0) leaked++;
      }
      // 抽查左斜翼正下方三角空白区 (x=210, y=790..950) 与右斜翼正下方 (x=870)
      for (let y = 790; y <= 950; y += 8) {
        if (ctx.getImageData(210, y, 1, 1).data[3] > 0) leaked++;
        if (ctx.getImageData(870, y, 1, 1).data[3] > 0) leaked++;
      }
      // 抽查包装纸左右上外缘空白区（绝无阴影泄漏到透明空气；x=18/1062 在 y=420/440 会压到 0.97 宽包装纸本身褶边）
      let shadowLeaked = 0;
      for (let y = 120; y <= 500; y += 20) {
        if (ctx.getImageData(6, y, 1, 1).data[3] > 0) shadowLeaked++;
        if (ctx.getImageData(1074, y, 1, 1).data[3] > 0) shadowLeaked++;
      }
      for (let y = 120; y <= 260; y += 20) {
        if (ctx.getImageData(60, y, 1, 1).data[3] > 0) shadowLeaked++;
        if (ctx.getImageData(1020, y, 1, 1).data[3] > 0) shadowLeaked++;
      }
      return { leaked, shadowLeaked };
    })()`);
    assert.equal(pokeCheck.leaked, 0, `下锥体两侧空白处不应有任何花茎穿帮像素 (leaked=${pokeCheck.leaked})`);
    assert.equal(pokeCheck.shadowLeaked, 0, `包装纸上外缘空白处不应有任何阴影泄漏像素 (shadowLeaked=${pokeCheck.shadowLeaked})`);
    // 3. 20 枝大花捧大容量验收束（测试多枝不拥挤 + 覆盖全部 8 款新花材）
    await openRoom('suite_new20');
    const stemsNew20 = [
      'eucalyptus_green_01', 'ming_fern_01', 'pennycress_green_02', 'dusty_miller_silver', 'eucalyptus_green_02',
      'lavender_purple', 'chamomile_white', 'hypericum_berry_pink', 'forget_me_not_blue', 'babys_breath_white', 'bunny_tail_cream',
      'hydrangea_blue', 'peony_blush', 'ranunculus_butter', 'rose_red', 'rose_cream', 'rose_pink', 'tulip_peach', 'lily_white', 'lisianthus_lavender',
    ];
    for (const id of stemsNew20) await pickAndCommit(id);
    await sleep(160);
    await screenshot('07_new_flowers_20_stems.png');

    // 4. 41 款新花材图鉴验收束（15 枝，覆盖全部新品含金合欢绒球搭配现有叶材）
    await openRoom('suite_new40', '&scene=day');
    const stemsNew40 = [
      'eucalyptus_green_01', 'ming_fern_01', 'dusty_miller_silver', 'pennycress_green_02',
      'mimosa_yellow', 'babys_breath_pink', 'forget_me_not_blue', 'bunny_tail_cream',
      'rose_ice_blue', 'rose_caramel', 'hydrangea_lilac', 'calla_lily_white', 'poppy_coral', 'freesia_yellow', 'peony_blush',
    ];
    for (const id of stemsNew40) await pickAndCommit(id);
    await sleep(180);
    await screenshot('14_new_40_catalog_showcase.png');
    // 5. 50 款完整图鉴新品验收束（14 枝，覆盖全部 10 款 Batch 3 新增花材与叶材）
    await openRoom('suite_new50', '&scene=day');
    const stemsNew50 = [
      'dusty_miller_02', 'dusty_miller_03', 'eucalyptus_green_04', 'ming_fern_04', 'pennycress_green_04',
      'mimosa_yellow', 'billy_ball_yellow', 'sea_holly_blue', 'cotton_white',
      'orchid_blush', 'rose_ice_blue', 'rose_caramel', 'hydrangea_lilac', 'poppy_coral',
    ];
    for (const id of stemsNew50) await pickAndCommit(id);
    await sleep(180);
    await screenshot('15_new_50_catalog_showcase.png');
    console.log('  PASS: 已生成 03/06/07 与 14/15_new_50_catalog_showcase.png，下锥体 0 像素穿帮');

    // =========================================================================
    // Suite H: 匿名留言 + 收花展示模式 + 单枝删除 + 撤回 + 清图自动存档与刷新恢复
    // =========================================================================
    console.log('\n[Suite H] 匿名留言、收花模式、单枝删除、撤回与清图存档恢复...');
    await openRoom('suite_notes');

    // 插 3 枝花，其中 2 枝附带匿名留言
    await clickEl('.tray-item[data-type="hydrangea_blue"]');
    await evalJS(`(() => {
      const inp = document.querySelector('#noteInput');
      inp.value = '祝你天天开心，万事胜意！';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await clickEl('#btnDone');

    await clickEl('.tray-item[data-type="rose_red"]');
    await evalJS(`(() => {
      const inp = document.querySelector('#noteInput');
      inp.value = '永远做快乐的小太阳';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await clickEl('#btnDone');

    await pickAndCommit('lavender_purple');

    // 刷新并进入收花展示模式 (?view=1) 验证匿名留言持久化与气泡展示 + 同平面温柔联动
    await openRoom('suite_notes', '&view=1');
    await clickEl('#btnNextNote');
    await sleep(120);
    const giftState = await evalJS(`(() => {
      const st = window.__BOUQUET_DEBUG__.getState();
      const amb = window.BouquetAmbiance ? window.BouquetAmbiance.getDebugState() : null;
      const bubble = document.querySelector('#noteBubble');
      const text = document.querySelector('#noteBubbleText')?.textContent || '';
      const dockHidden = document.querySelector('#dock').hidden;
      const footerVisible = !document.querySelector('#giftFooter').hidden;
      return {
        viewMode: st.viewMode,
        count: st.flowers.length,
        bubbleVisible: !bubble.hidden,
        bubbleText: text,
        dockHidden,
        footerVisible,
        ambStarted: amb ? amb.started : false,
        noteReactionCount: amb ? amb.noteReactionCount : 0,
      };
    })()`);
    assert.ok(giftState.viewMode && giftState.dockHidden && giftState.footerVisible, '收花模式应隐藏编辑栏并展示收花底栏');
    assert.ok(giftState.bubbleVisible && giftState.bubbleText.includes('祝你天天开心'), '点击翻看留言应浮现匿名留言气泡');
    assert.ok(giftState.ambStarted && giftState.noteReactionCount >= 1, '翻看匿名留言应触发同平面温柔互动反应');
    await screenshot('08_gift_view_note_bubble.png');

    // 退出收花模式，测试单枝删除 + 一键撤回
    await clickEl('#btnExitView');
    await evalJS(`(() => {
      // 选中第一朵带留言的绣球并点删除
      const st = window.__BOUQUET_DEBUG__.getState();
      const target = st.flowers.find((f) => f.type === 'hydrangea_blue');
      const el = document.querySelector('.flower[data-key="' + target.id + '"]');
      const r = el.getBoundingClientRect();
      const stage = document.querySelector('#stage');
      const cx = r.left + r.width * 0.5, cy = r.top + r.height * 0.28;
      stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 1, button: 0 }));
      stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 1, button: 0 }));
    })()`);
    await sleep(60);
    await clickEl('#btnDelete');
    await sleep(80);
    const afterDelete = await evalJS(`(() => {
      const st = window.__BOUQUET_DEBUG__.getState();
      return {
        count: st.flowers.length,
        toastActionVisible: !document.querySelector('#toastAction').hidden,
        backupCount: st.backups.length,
      };
    })()`);
    assert.equal(afterDelete.count, 2, '单枝删除后应剩 2 枝花');
    assert.ok(afterDelete.toastActionVisible, '删除后 Toast 应显示可点击撤回按钮');
    assert.ok(afterDelete.backupCount >= 1, '删除前应自动写入本地存档');

    // 点击 Toast 撤回按钮 -> 恢复被删的绣球及匿名留言
    await clickEl('#toastAction');
    await sleep(80);
    const afterUndoDelete = await evalJS('window.__BOUQUET_DEBUG__.getState().flowers');
    assert.equal(afterUndoDelete.length, 3, '撤回后应恢复至 3 枝花');
    assert.ok(afterUndoDelete.some((f) => f.note === '祝你天天开心，万事胜意！'), '撤回后匿名留言必须完整保留');

    // 测试不小心清空画布 + 刷新页面（内存撤回栈丢失）后，依然可从本地存档一键救回！
    await openRoom('suite_notes', '&admin=1');
    await clickEl('#btnClear');
    await sleep(60);
    await clickEl('#modalActions .btn-primary'); // 确定清空
    await sleep(100);
    assert.equal(await evalJS('window.__BOUQUET_DEBUG__.getState().flowers.length'), 0, '清空后画布应为 0 枝');

    // 刷新页面模拟关掉重开
    await openRoom('suite_notes');
    const quickRestoreBtnText = await evalJS(`(() => {
      const btn = document.querySelector('#btnQuickRestore');
      return btn && !btn.hidden ? btn.textContent : '';
    })()`);
    assert.ok(quickRestoreBtnText.includes('3 枝'), `空画布应自动提示恢复最近存档 (got: "${quickRestoreBtnText}")`);

    await clickEl('#btnQuickRestore');
    await sleep(100);
    const afterRestore = await evalJS('window.__BOUQUET_DEBUG__.getState().flowers');
    assert.equal(afterRestore.length, 3, '从本地存档恢复后应完整找回 3 枝花');
    assert.ok(
      afterRestore.some((f) => f.note === '祝你天天开心，万事胜意！') &&
      afterRestore.some((f) => f.note === '永远做快乐的小太阳'),
      '从本地存档恢复后全部匿名留言必须完整保留'
    );
    console.log('  PASS: 匿名留言、收花气泡、单枝删除/撤回、清图后跨刷新本地存档一键恢复全部通过');

    // =========================================================================
    // Suite I: 实木小酒吧全屏昼夜切换 + 同平面彩旗/小鸟/萤火虫/蜡烛与插花欢呼验收
    // =========================================================================
    console.log('\n[Suite I] 实木小酒吧昼夜切换、同平面动态装饰与插花欢呼快照...');
    await setViewport(1280, 820, 1);
    await openRoom('suite_new20', '&scene=day');
    const dayInit = await evalJS(`(() => {
      const st = window.__BOUQUET_DEBUG__.getState();
      const amb = window.BouquetAmbiance ? window.BouquetAmbiance.getDebugState() : null;
      const aud = window.BouquetAudio ? window.BouquetAudio.getDebugState() : null;
      const audioIcon = document.querySelector('#audioIcon');
      return {
        activeScene: st.activeScene,
        started: amb ? amb.started : false,
        fireflyCount: amb ? amb.fireflyCount : 0,
        parrotCount: amb ? amb.parrotCount : 0,
        candleCount: document.querySelectorAll('.stage-candle').length,
        audioInit: aud ? aud.initialized : false,
        audioScene: aud ? aud.scene : '',
        audioIconOk: Boolean(audioIcon && audioIcon.complete && audioIcon.naturalWidth > 0 && audioIcon.getAttribute('src').includes('icon_music_on.png')),
        decorLoaded: Array.from(document.querySelectorAll('.bunting-img, .bunting-parrot, .stage-bird, .bar-petals'))
          .every((img) => img.complete && img.naturalWidth > 0),
      };
    })()`);
    assert.equal(dayInit.activeScene, 'day', 'scene=day 时应处于白昼松林场景');
    assert.ok(dayInit.started && dayInit.fireflyCount === 10 && dayInit.parrotCount === 3, 'BouquetAmbiance 应已启动并加载 10 只萤火虫与 3 只彩带鹦鹉');
    assert.equal(dayInit.candleCount, 0, '夜晚蜡烛应已彻底移除');
    assert.ok(dayInit.audioInit && dayInit.audioScene === 'day' && dayInit.audioIconOk, 'BouquetAudio 应已初始化且音乐开启图标加载无损');
    assert.ok(dayInit.decorLoaded, '全部手作布艺彩旗、3 只彩带鹦鹉、2 只窗台小鸟与花瓣像素精灵应加载无损');

    // 测试右上角星露谷音乐开关按钮静音/开启切换
    await clickEl('#btnAudioToggle');
    const audioMuted = await evalJS(`({
      muted: window.BouquetAudio.getDebugState().muted,
      src: document.querySelector('#audioIcon').getAttribute('src') || '',
    })`);
    assert.ok(audioMuted.muted && audioMuted.src.includes('icon_music_off.png'), '点击音乐按钮应静音并切为静音图标');
    await clickEl('#btnAudioToggle');
    const audioUnmuted = await evalJS(`({
      muted: window.BouquetAudio.getDebugState().muted,
      src: document.querySelector('#audioIcon').getAttribute('src') || '',
    })`);
    assert.ok(!audioUnmuted.muted && audioUnmuted.src.includes('icon_music_on.png'), '再次点击音乐按钮应恢复开启图标');

    // 白天补插一枝花并点击「插好了」，抓拍彩带飞舞 + 小鸟扑翅欢呼瞬间
    const sfxBefore = await evalJS('window.BouquetAudio.getDebugState().sfxCount');
    await clickEl('.tray-item[data-type="peony_blush"]');
    await sleep(60);
    await clickEl('#btnDone');
    await sleep(180);
    const dayCheer = await evalJS('window.BouquetAmbiance.getDebugState()');
    const sfxAfter = await evalJS('window.BouquetAudio.getDebugState().sfxCount');
    assert.ok(sfxAfter >= sfxBefore + 2, '选花与插好花束应触发轻柔交互音效计数递增');
    assert.ok(dayCheer.celebrationCount >= 1 && dayCheer.isCheering && dayCheer.activeBurstParticles > 0, '白天插花完成应触发欢呼彩带与小鸟扑翅');
    await screenshot('10_desktop_day_tavern.png');

    // 特写放大模式验收（1.65× 花口特写 + 空白平移 + 缩放态精准拖花 + 切回全景复位）
    const zoomIconOk = await evalJS(`(() => {
      const img = document.querySelector('#zoomIcon');
      return Boolean(img && img.complete && img.naturalWidth > 0 && img.getAttribute('src').includes('icon_zoom_in.png'));
    })()`);
    assert.ok(zoomIconOk, '放大镜特写图标应加载无损');

    await clickEl('#btnZoomToggle');
    await sleep(360); // 等待 280ms 推镜过渡完成
    const zoomOn = await evalJS(`(() => {
      const st = window.__BOUQUET_DEBUG__.getState();
      const stageR = document.querySelector('#stage').getBoundingClientRect();
      const camR = document.querySelector('#stageCamera').getBoundingClientRect();
      return {
        zoom: st.zoom,
        label: document.querySelector('#zoomLabel')?.textContent || '',
        ratio: Number((camR.width / stageR.width).toFixed(2)),
        iconSrc: document.querySelector('#zoomIcon')?.getAttribute('src') || '',
      };
    })()`);
    assert.ok(zoomOn.zoom.active && zoomOn.zoom.scale === 1.65, '点击特写按钮应进入 1.65× 特写态');
    assert.ok(zoomOn.label === '全景' && zoomOn.iconSrc.includes('icon_zoom_out.png'), '特写态下按钮应切为全景与缩小图标');
    assert.ok(Math.abs(zoomOn.ratio - 1.65) < 0.08, `特写态镜头实际缩放比应约为 1.65 (实测 ${zoomOn.ratio})`);
    await screenshot('16_desktop_day_zoom_focus.png');

    // 拖拽画布空白区域平移视角（下方包装纸无花区）
    const txBeforePan = zoomOn.zoom.tx;
    await evalJS(`(() => {
      const stage = document.querySelector('#stage');
      const r = stage.getBoundingClientRect();
      const sx = r.left + r.width * 0.15;
      const sy = r.top + r.height * 0.88;
      stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: sx, clientY: sy, pointerId: 31, button: 0 }));
      stage.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: sx + 90, clientY: sy + 40, pointerId: 31 }));
      stage.dispatchEvent(new PointerEvent('pointerup',   { bubbles: true, cancelable: true, clientX: sx + 90, clientY: sy + 40, pointerId: 31 }));
    })()`);
    await sleep(60);
    const afterPan = await evalJS('window.__BOUQUET_DEBUG__.getState().zoom');
    assert.ok(afterPan.tx > txBeforePan && afterPan.tx <= 0 && afterPan.tx >= -0.6501, `特写态拖空白处应平滑平移且不越界 (before=${txBeforePan}, after=${afterPan.tx})`);

    // 特写态点选并精准拖拽一枝花（验证基于 stageCamera 1:1 映射不乱跳）
    const zoomDragResult = await evalJS(`(async () => {
      const beforeList = window.__BOUQUET_DEBUG__.getState().flowers;
      const target = beforeList[beforeList.length - 1];
      const beforeX = target.x;
      const camR = document.querySelector('#stageCamera').getBoundingClientRect();
      const el = document.querySelector('.flower[data-key="' + target.id + '"] img');
      const er = el.getBoundingClientRect();
      const cx = er.left + er.width * 0.5;
      const cy = er.top + er.height * 0.28;
      const stage = document.querySelector('#stage');
      stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 32, button: 0 }));
      stage.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: cx + 40, clientY: cy, pointerId: 32 }));
      stage.dispatchEvent(new PointerEvent('pointerup',   { bubbles: true, cancelable: true, clientX: cx + 40, clientY: cy, pointerId: 32 }));
      await new Promise((r) => setTimeout(r, 80));
      const after = window.__BOUQUET_DEBUG__.getState().flowers.find((f) => f.id === target.id);
      const expectedDx = 40 / camR.width;
      return {
        beforeX,
        afterX: after.x,
        actualDx: after.x - beforeX,
        expectedDx,
        selectedId: window.__BOUQUET_DEBUG__.getState().selectedId,
      };
    })()`);
    assert.ok(
      Math.abs(zoomDragResult.actualDx - zoomDragResult.expectedDx) < 0.015,
      `特写态拖花位移应 1:1 精准对应镜头 (actualDx=${zoomDragResult.actualDx.toFixed(4)}, expected=${zoomDragResult.expectedDx.toFixed(4)})`
    );

    // 切回全景并确认复位
    await clickEl('#btnZoomToggle');
    await sleep(340);
    const zoomOff = await evalJS('window.__BOUQUET_DEBUG__.getState().zoom');
    assert.ok(!zoomOff.active && zoomOff.scale === 1 && zoomOff.tx === 0 && zoomOff.ty === 0, '切回全景后镜头应彻底复位');

    // 点击右上角昼夜切换按钮切到夜晚暖橙灯光，再插一枝抓拍萤火虫欢舞 + 暖金彩带
    await clickEl('#btnSceneToggle');
    await sleep(750); // 等待 650ms 昼夜淡入淡出完成
    const nightState = await evalJS(`(() => ({
      activeScene: window.__BOUQUET_DEBUG__.getState().activeScene,
      hasNightClass: document.body.classList.contains('theme-night'),
      btnText: document.querySelector('#btnSceneToggle')?.textContent || '',
      ambScene: window.BouquetAmbiance.getDebugState().scene,
      audScene: window.BouquetAudio.getDebugState().scene,
    }))()`);
    assert.equal(nightState.activeScene, 'night', '点击切换按钮应进入夜晚暖灯场景');
    assert.ok(nightState.hasNightClass && nightState.btnText.includes('夜晚') && nightState.ambScene === 'night' && nightState.audScene === 'night', 'body、动态引擎与音频引擎应同步切为夜晚态');

    await clickEl('.tray-item[data-type="hydrangea_blue"]');
    await sleep(60);
    await clickEl('#btnDone');
    await sleep(180);
    const nightCheer = await evalJS('window.BouquetAmbiance.getDebugState()');
    assert.ok(nightCheer.celebrationCount >= 2 && nightCheer.isCheering && nightCheer.activeBurstParticles > 0, '夜晚插花完成应触发萤火虫欢舞与暖金彩带');
    await screenshot('11_desktop_night_tavern.png');

    // 额外在手机竖屏 430×880 抓取夜晚欢呼态，验证小屏顶部彩旗、小蜡烛与右上角按钮的排布
    await setViewport(430, 880, 2);
    await openRoom('suite_new20', '&scene=night');
    await clickEl('.tray-item[data-type="rose_pink"]');
    await sleep(60);
    await clickEl('#btnDone');
    await sleep(180);
    await screenshot('12_mobile_night_celebration.png');

    await clickEl('#btnZoomToggle');
    await sleep(340);
    await screenshot('17_mobile_zoom_focus.png');
    await clickEl('#btnZoomToggle');
    await sleep(300);

    // 复刻夜晚 4 枝花花间掩映场景（尤加利压在玫瑰后方 vs 外侧未遮挡叶材）验证物理遮挡度与接触投影
    await setViewport(430, 880, 2);
    await openRoom('suite_light_overlap', '&scene=night');
    await pickAndCommit('eucalyptus_green_03'); // index 0 (左后)
    await pickAndCommit('eucalyptus_green_01'); // index 1 (右后，外侧未遮挡对照)
    await pickAndCommit('rose_peach');          // index 2
    await pickAndCommit('rose_pink');           // index 3
    // 把左边尤加利叶拖放到蜜桃粉玫瑰左后方制造真实紧贴重叠，右侧尤加利留在远外侧
    await evalJS(`(() => {
      const st = window.__BOUQUET_DEBUG__.getState();
      const leftLeaf = st.flowers[0];
      const rightLeaf = st.flowers[1];
      const peach = st.flowers[2];
      const pink = st.flowers[3];
      // 直接写入 localStorage 以精确复现 4 枝花紧贴掩映构图并刷新触发真实光影计算
      const payload = {
        version: 1,
        updatedAt: Date.now(),
        flowers: [
          { ...leftLeaf,  x: 0.41, y: 0.34, angle: -34, flipX: true },  // 紧贴在蜜桃粉玫瑰左后方
          { ...rightLeaf, x: 0.78, y: 0.30, angle:  32, flipX: false }, // 远在外侧，几乎不被遮挡
          { ...peach,     x: 0.45, y: 0.36, angle: -12, flipX: true },  // 正压住左尤加利叶
          { ...pink,      x: 0.56, y: 0.38, angle:   4, flipX: false }, // 并列靠右压住蜜桃粉玫瑰右缘
        ],
      };
      localStorage.setItem('bouquet:v1:suite_light_overlap', JSON.stringify(payload));
    })()`);
    await openRoom('suite_light_overlap', '&scene=night');
    const lightCheck = await evalJS('window.__BOUQUET_DEBUG__.getLightingState()');
    assert.equal(lightCheck.scene, 'night', '光影引擎应同步识别夜晚模式');
    assert.equal(lightCheck.drawCount, 4, '光影画布应完整绘制 4 枝花');
    assert.ok(
      lightCheck.occlusions[0] > 0.20,
      `被前排玫瑰紧压的尤加利叶遮挡系数应 > 0.20 (实测 ${lightCheck.occlusions[0]})`
    );
    assert.ok(
      lightCheck.occlusions[0] > lightCheck.occlusions[1] + 0.12,
      `被遮挡叶材 (${lightCheck.occlusions[0]}) 遮挡度应显著高于外侧叶材 (${lightCheck.occlusions[1]})`
    );
    await sleep(160);
    await screenshot('13_lighting_overlap_night.png');
    console.log(`  PASS: 昼夜切换、全套像素装饰、物理遮挡度(${lightCheck.occlusions.join(', ')}) 与 4 张实景快照验证通过`);

    // --------------------------------------------------------- Suite J: EdgeOne KV / Blob 双后端 + 双人实时共创同步
    console.log('\n[Suite J] EdgeOne Pages KV / Blob 双后端与双人实时共创同步...');
    apiController.enabled = true;
    apiController.kv = null;
    apiController.blob = null;

    // 1) 无 KV 且无 Blob 运行时应返回 503 并提示 BOUQUET_KV
    const pingUnbound = await fetch(`${baseUrl}/api/bouquet?ping=1`);
    const pingUnboundBody = await pingUnbound.json();
    assert.equal(pingUnbound.status, 503, '无存储后端时应返回 503');
    assert.ok(String(pingUnboundBody.error || '').includes('BOUQUET_KV'), '503 提示应包含 BOUQUET_KV');

    // 1.5) 模拟 EdgeOne Blob 强一致读写后端
    const memBlob = createMemoryBlobStore();
    apiController.blob = memBlob;
    const pingBlob = await fetch(`${baseUrl}/api/bouquet?ping=1`);
    const pingBlobBody = await pingBlob.json();
    assert.equal(pingBlob.status, 200, 'Blob 后端 ping 应返回 200');
    assert.equal(pingBlobBody.ok, true, 'Blob ping 应返回 ok: true');
    assert.equal(pingBlobBody.storage, 'edgeone-blob', 'Blob ping 应标识 edgeone-blob');
    assert.equal(pingBlobBody.blobReady, true, 'Blob ping 应返回 blobReady: true');
    assert.equal(memBlob.getCalls[0]?.opts?.consistency, 'strong', 'Blob 读取必须使用 strong 强一致模式');

    const blobPostRes = await fetch(`${baseUrl}/api/bouquet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room: 'suite_blob_check',
        flower: { id: 'b_1', type: 'rose_pink', x: 0.5, y: 0.36, angle: 0, flipX: false, note: 'blob ok' },
      }),
    });
    const blobPostBody = await blobPostRes.json();
    assert.equal(blobPostRes.status, 200);
    assert.equal(blobPostBody.storage, 'edgeone-blob');
    assert.equal(blobPostBody.flowers.length, 1);
    assert.equal(memBlob.setCalls[0]?.key, 'rooms/suite_blob_check.json', 'Blob key 应使用 rooms/<room>.json');
    assert.equal(memBlob.setCalls[0]?.opts?.cacheControl, 'no-store', 'Blob 写入应设置 no-store');

    const blobGetRes = await fetch(`${baseUrl}/api/bouquet?room=suite_blob_check`);
    const blobGetBody = await blobGetRes.json();
    assert.equal(blobGetRes.status, 200);
    assert.equal(blobGetBody.storage, 'edgeone-blob');
    assert.equal(blobGetBody.flowers[0].note, 'blob ok');
    apiController.blob = null;

    // 2) 绑定模拟 KV 后 ping 应返回 200 且含 no-store（优先于 Blob）
    const memKv = createMemoryKV();
    apiController.kv = memKv;
    const pingOk = await fetch(`${baseUrl}/api/bouquet?ping=1`);
    const pingOkBody = await pingOk.json();
    assert.equal(pingOk.status, 200, '绑定 KV 后 ping 应返回 200');
    assert.equal(pingOkBody.ok, true, 'ping 应返回 ok: true');
    assert.equal(pingOkBody.kvBound, true, 'ping 应返回 kvBound: true');
    assert.ok((pingOk.headers.get('cache-control') || '').includes('no-store'), 'API 响应应禁止缓存');

    // 3) 启动朋友 B 独立标签页
    const { targetId: targetIdB } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: sessionIdB } = await cdp.send('Target.attachToTarget', { targetId: targetIdB, flatten: true });
    const sendB = (method, params = {}) => cdp.send(method, params, sessionIdB);
    await sendB('Page.enable');
    await sendB('Runtime.enable');
    await sendB('Emulation.setDeviceMetricsOverride', { width: 430, height: 880, deviceScaleFactor: 1, mobile: false });

    const evalIn = async (sendFn, expr) => {
      const r = await sendFn('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        throw new Error('evalIn error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      }
      return r.result?.value;
    };
    const clickIn = async (sendFn, sel) => {
      const ok = await evalIn(sendFn, `(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return false;
        el.scrollIntoView({ inline: 'center', block: 'nearest' });
        el.click();
        return true;
      })()`);
      assert.ok(ok, `未找到可点击元素: ${sel}`);
      await sleep(90);
    };
    const waitReadyIn = async (sendFn, label) => {
      await waitFor(async () => {
        try {
          return await evalIn(sendFn, 'Boolean(window.__BOUQUET_DEBUG__ && window.__BOUQUET_DEBUG__.getState().ready)');
        } catch {
          return false;
        }
      }, 15000, 120, label);
    };

    try {
      const coopUrl = `${baseUrl}/?room=suite_coop_kv&storage=remote`;
      await send('Page.navigate', { url: `${coopUrl}&admin=1` });
      await sendB('Page.navigate', { url: coopUrl });
      await waitReadyIn(send, '朋友 A 就绪');
      await waitReadyIn(sendB, '朋友 B 就绪');

      const stateA0 = await evalIn(send, `({
        st: window.__BOUQUET_DEBUG__.getState(),
        modeLabel: document.querySelector('#adminStorageMode')?.textContent || '',
        coopLink: window.__BOUQUET_DEBUG__.buildShareUrl(false),
        giftLink: window.__BOUQUET_DEBUG__.buildShareUrl(true),
      })`);
      const stateB0 = await evalIn(sendB, 'window.__BOUQUET_DEBUG__.getState()');
      assert.equal(stateA0.st.storageMode, 'remote', '朋友 A 应处于云端 remote 模式');
      assert.equal(stateB0.storageMode, 'remote', '朋友 B 应处于云端 remote 模式');
      assert.equal(stateA0.modeLabel, '云端同步', '管理面板应显示云端同步');
      assert.ok(stateA0.coopLink.includes('room=suite_coop_kv') && !stateA0.coopLink.includes('admin=') && !stateA0.coopLink.includes('storage='), '共创链接应保留 room 且清理调试参数');
      assert.ok(stateA0.giftLink.includes('room=suite_coop_kv') && stateA0.giftLink.includes('view=1') && !stateA0.giftLink.includes('admin='), '收花链接应带 view=1 且清理调试参数');
      await clickIn(send, '#adminClose');

      // 4) 朋友 A 插粉玫瑰 + 留言 -> 朋友 B 同步看到
      await clickIn(send, '.tray-item[data-type="rose_pink"]');
      await evalIn(send, `(() => {
        const inp = document.querySelector('#noteInput');
        inp.value = '愿你天天开心';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await clickIn(send, '#btnDone');
      await waitFor(async () => (await evalIn(send, 'window.__BOUQUET_DEBUG__.getState().flowers.length')) === 1, 5000, 80, 'A 提交粉玫瑰');

      await sendB('Page.bringToFront');
      await evalIn(sendB, 'window.__BOUQUET_DEBUG__.syncNow()');
      const stateB1 = await evalIn(sendB, 'window.__BOUQUET_DEBUG__.getState()');
      assert.equal(stateB1.flowers.length, 1, '朋友 B 应同步看到 1 枝花');
      assert.equal(stateB1.flowers[0].type, 'rose_pink', '朋友 B 同步的花应是粉玫瑰');
      assert.equal(stateB1.flowers[0].note, '愿你天天开心', '朋友 B 同步的匿名留言应一致');

      // 5) 并发保护：A 选 poppy_coral 停在草稿态，B 插入 rose_ice_blue 并提交 -> A 同步不冲掉草稿，提交后共 3 枝
      await send('Page.bringToFront');
      await clickIn(send, '.tray-item[data-type="poppy_coral"]');
      await sendB('Page.bringToFront');
      await clickIn(sendB, '.tray-item[data-type="rose_ice_blue"]');
      await clickIn(sendB, '#btnDone');
      await waitFor(async () => (await evalIn(sendB, 'window.__BOUQUET_DEBUG__.getState().flowers.length')) === 2, 5000, 80, 'B 提交碎冰蓝玫瑰');

      await send('Page.bringToFront');
      await sleep(80);
      await evalIn(send, 'window.__BOUQUET_DEBUG__.syncNow()');
      const stateA1 = await evalIn(send, 'window.__BOUQUET_DEBUG__.getState()');
      assert.ok(stateA1.draft && stateA1.draft.type === 'poppy_coral', '同步不应清空朋友 A 正在摆放的草稿');
      assert.equal(stateA1.flowers.length, 2, '朋友 A 应同步出现朋友 B 新插的碎冰蓝玫瑰');

      await clickIn(send, '#btnDone');
      await waitFor(async () => (await evalIn(send, 'window.__BOUQUET_DEBUG__.getState().flowers.length')) === 3, 5000, 80, 'A 提交虞美人');
      await sendB('Page.bringToFront');
      await sleep(80);
      await evalIn(sendB, 'window.__BOUQUET_DEBUG__.syncNow()');
      const stateB2 = await evalIn(sendB, 'window.__BOUQUET_DEBUG__.getState()');
      assert.equal(stateB2.flowers.length, 3, '两端并发提交后均应保留全部 3 枝花');

      // 6) 图层手动后移：A 通过点击最上层花朵选中并点「后移」，验证 manualLayer=true 落盘 KV 且同步给 B
      await send('Page.bringToFront');
      const topIdBefore = await evalIn(send, 'window.__BOUQUET_DEBUG__.getState().flowers[2].id');
      await evalIn(send, `(() => {
        const el = document.querySelector('.flower[data-key="' + ${JSON.stringify(topIdBefore)} + '"] img');
        const r = el.getBoundingClientRect();
        const st = document.querySelector('#stage');
        st.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.25, pointerId: 91, button: 0, bubbles: true, cancelable: true }));
        st.dispatchEvent(new PointerEvent('pointerup',   { clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.25, pointerId: 91, button: 0, bubbles: true, cancelable: true }));
      })()`);
      await waitFor(async () => Boolean(await evalIn(send, 'window.__BOUQUET_DEBUG__.getState().selectedId')), 3000, 60, 'A 选中最上层花');
      const selectedIdA = await evalIn(send, 'window.__BOUQUET_DEBUG__.getState().selectedId');
      await clickIn(send, '#btnBackLayer');
      await sleep(160);
      await sendB('Page.bringToFront');
      await sleep(80);
      await evalIn(sendB, 'window.__BOUQUET_DEBUG__.syncNow()');
      const movedStateA = await evalIn(send, 'window.__BOUQUET_DEBUG__.getState()');
      const movedStateB = await evalIn(sendB, 'window.__BOUQUET_DEBUG__.getState()');
      assert.deepEqual(
        movedStateA.flowers.map((f) => f.id),
        movedStateB.flowers.map((f) => f.id),
        'A 手动调层后 B 同步的顺序应完全一致'
      );
      const movedItemB = movedStateB.flowers.find((f) => f.id === selectedIdA);
      assert.ok(movedItemB && movedItemB.manualLayer === true, 'manualLayer=true 应通过 KV 同步给 B');

      // 7) 删除同步：B 选中并删除一枝花 -> A 同步后两边都是 2 枝
      const delTargetId = movedStateB.flowers[0].id;
      await evalIn(sendB, `(() => {
        const el = document.querySelector('.flower[data-key="' + ${JSON.stringify(delTargetId)} + '"] img');
        const r = el.getBoundingClientRect();
        const st = document.querySelector('#stage');
        st.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.25, pointerId: 92, button: 0, bubbles: true, cancelable: true }));
        st.dispatchEvent(new PointerEvent('pointerup',   { clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.25, pointerId: 92, button: 0, bubbles: true, cancelable: true }));
      })()`);
      await waitFor(async () => Boolean(await evalIn(sendB, 'window.__BOUQUET_DEBUG__.getState().selectedId')), 3000, 60, 'B 选中待删花朵');
      await clickIn(sendB, '#btnDelete');
      await waitFor(async () => (await evalIn(sendB, 'window.__BOUQUET_DEBUG__.getState().flowers.length')) === 2, 5000, 80, 'B 删除花朵');
      await send('Page.bringToFront');
      await sleep(80);
      await evalIn(send, 'window.__BOUQUET_DEBUG__.syncNow()');
      const afterDelA = await evalIn(send, 'window.__BOUQUET_DEBUG__.getState()');
      const afterDelB = await evalIn(sendB, 'window.__BOUQUET_DEBUG__.getState()');
      assert.equal(afterDelA.flowers.length, 2, 'A 同步后应剩余 2 枝花');
      assert.deepEqual(
        afterDelA.flowers.map((f) => f.id),
        afterDelB.flowers.map((f) => f.id),
        '删除后两端与 KV 状态应完全一致'
      );

      // 8) 清空接口应写入单调递增 updatedAt 的空数组而非 delete，保证另一端能同步清空
      const clearRes = await fetch(`${baseUrl}/api/bouquet?room=suite_coop_kv`, { method: 'DELETE' });
      const clearBody = await clearRes.json();
      assert.equal(clearRes.status, 200);
      assert.equal(clearBody.flowers.length, 0);
      assert.ok(clearBody.updatedAt > 0, '清空应保留单调递增的 updatedAt');
      await send('Page.bringToFront');
      await sleep(80);
      await evalIn(send, 'window.__BOUQUET_DEBUG__.syncNow()');
      const afterClearA = await evalIn(send, 'window.__BOUQUET_DEBUG__.getState()');
      assert.equal(afterClearA.flowers.length, 0, '另一端同步后应正确清空画布');

      console.log('  PASS: EdgeOne Blob 强一致与 KV 双后端、双人实时共创同步、草稿防覆盖、manualLayer/删除/清空同步全部通过');
    } finally {
      apiController.enabled = false;
      apiController.kv = null;
      apiController.blob = null;
      await cdp.send('Target.closeTarget', { targetId: targetIdB }).catch(() => {});
    }

    assert.equal(errors.length, 0, '全程不应有任何控制台或未捕获异常:\n' + errors.join('\n'));
    console.log('\nALL REGRESSION SUITES PASSED (0 console/page errors)!');
  } finally {
    if (cdp) cdp.close();
    if (proc) {
      try { proc.kill(); } catch { /* ignore */ }
    }
    server.close();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

runTests().catch((err) => {
  console.error('\nREGRESSION TEST FAILED:\n', err);
  process.exit(1);
});
