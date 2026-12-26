/**
 * 腾讯云 EdgeOne Pages Edge Function — 花束多人共创 KV 后端
 *
 * 路由映射：/api/bouquet
 * 绑定要求：在 EdgeOne Pages 控制台绑定 KV 命名空间，变量名 BOUQUET_KV
 *
 * 支持接口：
 *   OPTIONS /api/bouquet                      -> CORS 预检
 *   GET     /api/bouquet?ping=1               -> 健康检查与 KV 绑定探测
 *   GET     /api/bouquet?room=xxx             -> { room, flowers, updatedAt, storage }
 *   POST    /api/bouquet { room, flower, index } -> 插入单枝花
 *   PUT     /api/bouquet { room, flowers }       -> 整份覆盖（撤回/恢复存档）
 *   PATCH   /api/bouquet { room, id, patch, move, targetIndex } -> 更新属性或调整图层
 *   DELETE  /api/bouquet?room=xxx&id=yyy      -> 删除单枝（无 id 时写入空数组清空房间）
 */

const KEY_PREFIX = 'bouquet:room:';
const MAX_ROOM_LEN = 64;
const MAX_FLOWERS = 120;
const MAX_NOTE_LEN = 60;

const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Pragma': 'no-cache',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: BASE_HEADERS,
  });
}

function resolveKv(env) {
  const candidates = [
    env && env.BOUQUET_KV,
    typeof globalThis !== 'undefined' ? globalThis.BOUQUET_KV : null,
    env && env.bouquet_kv,
    typeof globalThis !== 'undefined' ? globalThis.bouquet_kv : null,
  ];
  for (const kv of candidates) {
    if (kv && typeof kv.get === 'function' && typeof kv.put === 'function') {
      return kv;
    }
  }
  return null;
}

function clamp(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

function sanitizeRoom(raw) {
  const s = String(raw || '')
    .trim()
    .replace(/[\s\u0000-\u001f\u007f]+/g, '_')
    .slice(0, MAX_ROOM_LEN);
  return s || 'default';
}

function normalizeNote(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r?\n/g, ' ').trim().slice(0, MAX_NOTE_LEN);
}

function normalizeFlower(f) {
  if (!f || !f.id || !f.type) return null;
  return {
    id: String(f.id).slice(0, 80),
    type: String(f.type).slice(0, 80),
    x: clamp(f.x, 0, 1),
    y: clamp(f.y, 0, 1),
    angle: clamp(f.angle || 0, -60, 60),
    flipX: Boolean(f.flipX),
    manualLayer: Boolean(f.manualLayer),
    note: normalizeNote(f.note),
    createdAt: Number(f.createdAt) || Date.now(),
  };
}

function normalizeFlowers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const f = normalizeFlower(item);
    if (!f || seen.has(f.id)) continue;
    seen.add(f.id);
    out.push(f);
    if (out.length >= MAX_FLOWERS) break;
  }
  return out;
}

function nextTimestamp(prev) {
  return Math.max(Date.now(), (Number(prev) || 0) + 1);
}

async function readRoom(kv, room) {
  const key = KEY_PREFIX + room;
  const raw = await kv.get(key);
  if (!raw) {
    return { room, flowers: [], updatedAt: 0 };
  }
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return {
      room,
      flowers: normalizeFlowers(parsed && parsed.flowers),
      updatedAt: Number(parsed && parsed.updatedAt) || 0,
    };
  } catch {
    return { room, flowers: [], updatedAt: 0 };
  }
}

async function writeRoom(kv, room, flowers, prevUpdatedAt) {
  const clean = normalizeFlowers(flowers);
  const record = {
    room,
    flowers: clean,
    updatedAt: nextTimestamp(prevUpdatedAt),
  };
  await kv.put(KEY_PREFIX + room, JSON.stringify(record));
  return record;
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function onRequest(context) {
  const request = context && context.request;
  const env = (context && context.env) || {};
  if (!request) {
    return jsonResponse({ error: '无效的请求对象' }, 400);
  }

  const method = (request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: BASE_HEADERS });
  }

  const url = new URL(request.url);
  const kv = resolveKv(env);

  if (method === 'GET' && url.searchParams.get('ping') === '1') {
    if (!kv) {
      return jsonResponse({
        ok: false,
        storage: 'edgeone-kv',
        kvBound: false,
        error: '未绑定 EdgeOne KV 命名空间，请在 EdgeOne Pages 控制台绑定变量名 BOUQUET_KV',
        code: 'KV_NOT_BOUND',
      }, 503);
    }
    return jsonResponse({ ok: true, storage: 'edgeone-kv', kvBound: true }, 200);
  }

  if (!kv) {
    return jsonResponse({
      error: '未绑定 EdgeOne KV 命名空间，请在 EdgeOne Pages 控制台绑定变量名 BOUQUET_KV',
      code: 'KV_NOT_BOUND',
    }, 503);
  }

  try {
    if (method === 'GET') {
      const room = sanitizeRoom(url.searchParams.get('room'));
      const data = await readRoom(kv, room);
      return jsonResponse({
        room: data.room,
        flowers: data.flowers,
        updatedAt: data.updatedAt,
        storage: 'edgeone-kv',
      });
    }

    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body || !body.flower) {
        return jsonResponse({ error: '缺少有效的花材数据' }, 400);
      }
      const room = sanitizeRoom(body.room);
      const flower = normalizeFlower(body.flower);
      if (!flower) {
        return jsonResponse({ error: '花材数据格式无效' }, 400);
      }

      const cur = await readRoom(kv, room);
      const flowers = cur.flowers.filter((f) => f.id !== flower.id);
      if (flowers.length >= MAX_FLOWERS) {
        return jsonResponse({ error: `单捧花最多容纳 ${MAX_FLOWERS} 枝花` }, 400);
      }

      if (Number.isInteger(body.index)) {
        const idx = clamp(body.index, 0, flowers.length);
        flowers.splice(idx, 0, flower);
      } else {
        flowers.push(flower);
      }

      const saved = await writeRoom(kv, room, flowers, cur.updatedAt);
      return jsonResponse(saved);
    }

    if (method === 'PUT') {
      const body = await readJsonBody(request);
      if (!body || !Array.isArray(body.flowers)) {
        return jsonResponse({ error: '缺少 flowers 数组' }, 400);
      }
      const room = sanitizeRoom(body.room);
      const cur = await readRoom(kv, room);
      const saved = await writeRoom(kv, room, body.flowers, cur.updatedAt);
      return jsonResponse(saved);
    }

    if (method === 'PATCH') {
      const body = await readJsonBody(request);
      if (!body || !body.id) {
        return jsonResponse({ error: '缺少目标花朵 id' }, 400);
      }
      const room = sanitizeRoom(body.room);
      const id = String(body.id);
      const cur = await readRoom(kv, room);
      const flowers = cur.flowers.slice();
      const idx = flowers.findIndex((f) => f.id === id);

      if (idx < 0) {
        return jsonResponse({
          room: cur.room,
          flowers: cur.flowers,
          updatedAt: cur.updatedAt,
        });
      }

      const target = { ...flowers[idx] };
      const patch = body.patch && typeof body.patch === 'object' ? body.patch : null;
      if (patch) {
        if (patch.x !== undefined && Number.isFinite(Number(patch.x))) target.x = clamp(patch.x, 0, 1);
        if (patch.y !== undefined && Number.isFinite(Number(patch.y))) target.y = clamp(patch.y, 0, 1);
        if (patch.angle !== undefined && Number.isFinite(Number(patch.angle))) target.angle = clamp(patch.angle, -60, 60);
        if (typeof patch.flipX === 'boolean') target.flipX = patch.flipX;
        if (typeof patch.manualLayer === 'boolean') target.manualLayer = patch.manualLayer;
        if (typeof patch.note === 'string') target.note = normalizeNote(patch.note);
      }
      flowers[idx] = target;

      if (Number.isInteger(body.targetIndex)) {
        const dest = clamp(body.targetIndex, 0, flowers.length - 1);
        if (dest !== idx) {
          const [moved] = flowers.splice(idx, 1);
          flowers.splice(dest, 0, moved);
        }
      } else if (Number.isFinite(Number(body.move)) && Number(body.move) !== 0) {
        const j = idx + (Number(body.move) > 0 ? 1 : -1);
        if (j >= 0 && j < flowers.length) {
          const tmp = flowers[idx];
          flowers[idx] = flowers[j];
          flowers[j] = tmp;
        }
      }

      const saved = await writeRoom(kv, room, flowers, cur.updatedAt);
      return jsonResponse(saved);
    }

    if (method === 'DELETE') {
      const room = sanitizeRoom(url.searchParams.get('room'));
      const id = url.searchParams.get('id');
      const cur = await readRoom(kv, room);
      const nextFlowers = id ? cur.flowers.filter((f) => f.id !== String(id)) : [];
      // 清空时写入带单调递增 updatedAt 的空数组，避免多端轮询因 updatedAt=0 忽略清空
      const saved = await writeRoom(kv, room, nextFlowers, cur.updatedAt);
      return jsonResponse(saved);
    }

    return jsonResponse({ error: `不支持的请求方法: ${method}` }, 405);
  } catch (err) {
    return jsonResponse({ error: err && err.message ? err.message : '服务器内部错误' }, 500);
  }
}

export default onRequest;
