/**
 * 异步存储抽象层 + 本地快照存档管理
 * - Phase 1：LocalBouquetStorage（localStorage，本地 Demo）
 * - Phase 2：RemoteBouquetStorage（腾讯云 EdgeOne Pages + KV，mode='auto' 时线上域名自动启用）
 * - BouquetBackupStore：按房间保存在本机的自动/手动快照存档，防止误删或误清空花束
 *
 * 数据形状：
 *   { roomId: string, flowers: [ { id, type, x, y, angle, flipX, manualLayer, note, createdAt } ], updatedAt: number }
 * flowers 数组顺序即图层顺序（后面的在上面）。
 *
 * Phase 2 约定的 EdgeOne API（remoteBase，默认 /api/bouquet）：
 *   GET    /api/bouquet?room=xxx                -> { flowers, updatedAt }
 *   PUT    /api/bouquet  { room, flowers }      -> { flowers, updatedAt }   （整份覆盖/撤回/恢复存档）
 *   POST   /api/bouquet  { room, flower, index } -> { flowers, updatedAt }  （插入；index 可空=最上层）
 *   PATCH  /api/bouquet  { room, id, patch, targetIndex } -> { flowers, updatedAt } （微调属性/自动排序）
 *   PATCH  /api/bouquet  { room, id, move, patch } -> { flowers, updatedAt } （move: 1 前移 / -1 后移）
 *   DELETE /api/bouquet?room=xxx&id=yyy         -> { flowers, updatedAt }   （删除单枝；无 id 时清空房间）
 */
(function () {
  'use strict';

  const KEY_PREFIX = 'bouquet:v1:';
  const BACKUP_PREFIX = 'bouquet:backups:v1:';
  const MAX_NOTE_LEN = 60;
  const MAX_BACKUPS = 15;

  function clamp(v, lo, hi) {
    v = Number(v);
    if (!Number.isFinite(v)) return lo;
    return Math.min(hi, Math.max(lo, v));
  }

  function normalizeNote(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/\r?\n/g, ' ').trim().slice(0, MAX_NOTE_LEN);
  }

  function normalizeFlower(f) {
    if (!f || !f.id || !f.type) return null;
    return {
      id: String(f.id),
      type: String(f.type),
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
    }
    return out;
  }

  function flowersSignature(flowers) {
    return JSON.stringify(
      (flowers || []).map((f) => [
        f.id,
        f.type,
        Math.round(f.x * 10000),
        Math.round(f.y * 10000),
        Math.round(f.angle || 0),
        f.flipX ? 1 : 0,
        f.manualLayer ? 1 : 0,
        f.note || '',
      ])
    );
  }

  class LocalBouquetStorage {
    constructor() {
      this.mode = 'local';
    }

    _key(roomId) {
      return KEY_PREFIX + encodeURIComponent(roomId || 'default');
    }

    _read(roomId) {
      try {
        const raw = localStorage.getItem(this._key(roomId));
        if (!raw) return { roomId, flowers: [], updatedAt: 0 };
        const parsed = JSON.parse(raw);
        return {
          roomId,
          flowers: normalizeFlowers(parsed && parsed.flowers),
          updatedAt: (parsed && parsed.updatedAt) || 0,
        };
      } catch (err) {
        console.warn('[storage] 读取失败，按空房间处理', err);
        return { roomId, flowers: [], updatedAt: 0 };
      }
    }

    _write(roomId, flowers) {
      const data = { roomId, flowers: normalizeFlowers(flowers), updatedAt: Date.now() };
      localStorage.setItem(this._key(roomId), JSON.stringify(data));
      return data;
    }

    async load(roomId) {
      return this._read(roomId);
    }

    async save(roomId, flowers) {
      return this._write(roomId, flowers);
    }

    async addFlower(roomId, flower, index) {
      const { flowers } = this._read(roomId);
      const f = normalizeFlower(flower);
      if (!f) throw new Error('无效的花材数据');
      if (Number.isInteger(index) && index >= 0 && index <= flowers.length) {
        flowers.splice(index, 0, f);
      } else {
        flowers.push(f);
      }
      return this._write(roomId, flowers).flowers;
    }

    async updateFlower(roomId, id, patch, targetIndex) {
      const { flowers } = this._read(roomId);
      const idx = flowers.findIndex((f) => f.id === id);
      if (idx < 0) return this._write(roomId, flowers).flowers;
      const target = flowers[idx];
      if (patch && Number.isFinite(Number(patch.x))) target.x = clamp(patch.x, 0, 1);
      if (patch && Number.isFinite(Number(patch.y))) target.y = clamp(patch.y, 0, 1);
      if (patch && Number.isFinite(Number(patch.angle))) target.angle = clamp(patch.angle, -60, 60);
      if (patch && typeof patch.flipX === 'boolean') target.flipX = patch.flipX;
      if (patch && typeof patch.manualLayer === 'boolean') target.manualLayer = patch.manualLayer;
      if (patch && typeof patch.note === 'string') target.note = normalizeNote(patch.note);
      if (Number.isInteger(targetIndex)) {
        const dest = clamp(targetIndex, 0, flowers.length - 1);
        if (dest !== idx) {
          const [moved] = flowers.splice(idx, 1);
          flowers.splice(dest, 0, moved);
        }
      }
      return this._write(roomId, flowers).flowers;
    }

    async removeFlower(roomId, id) {
      const { flowers } = this._read(roomId);
      const next = flowers.filter((f) => f.id !== id);
      return this._write(roomId, next).flowers;
    }

    async moveFlower(roomId, id, dir, patch) {
      const { flowers } = this._read(roomId);
      const i = flowers.findIndex((f) => f.id === id);
      if (i < 0) return this._write(roomId, flowers).flowers;
      if (patch && typeof patch.manualLayer === 'boolean') {
        flowers[i].manualLayer = patch.manualLayer;
      }
      const j = i + (dir >= 0 ? 1 : -1);
      if (j < 0 || j >= flowers.length) return this._write(roomId, flowers).flowers;
      const tmp = flowers[i];
      flowers[i] = flowers[j];
      flowers[j] = tmp;
      return this._write(roomId, flowers).flowers;
    }

    async clear(roomId) {
      try {
        localStorage.removeItem(this._key(roomId));
      } catch (err) {
        console.warn('[storage] 清空失败', err);
      }
      return [];
    }
  }

  class RemoteBouquetStorage {
    constructor(baseUrl) {
      this.mode = 'remote';
      this.baseUrl = baseUrl || '/api/bouquet';
      this.lastServerUpdatedAt = 0;
    }

    async _request(url, options) {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        ...options,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (data && typeof data.error === 'string' && data.error)
          ? data.error
          : ('存储服务错误: HTTP ' + res.status);
        throw new Error(msg);
      }
      return data;
    }

    _toResult(roomId, data, fallbackFlowers) {
      const serverTs = Number(data && data.updatedAt) || 0;
      if (serverTs > 0) {
        this.lastServerUpdatedAt = Math.max(this.lastServerUpdatedAt, serverTs);
      }
      return {
        roomId,
        flowers: normalizeFlowers(data && data.flowers ? data.flowers : fallbackFlowers),
        updatedAt: serverTs,
      };
    }

    async load(roomId) {
      const data = await this._request(`${this.baseUrl}?room=${encodeURIComponent(roomId)}&_t=${Date.now()}`);
      const serverTs = Number(data && data.updatedAt) || 0;
      if (serverTs > 0) {
        this.lastServerUpdatedAt = Math.max(this.lastServerUpdatedAt, serverTs);
      }
      return {
        roomId,
        flowers: normalizeFlowers(data && data.flowers ? data.flowers : []),
        updatedAt: serverTs,
      };
    }

    async save(roomId, flowers) {
      const clean = normalizeFlowers(flowers);
      const data = await this._request(this.baseUrl, {
        method: 'PUT',
        body: JSON.stringify({ room: roomId, flowers: clean }),
      });
      return this._toResult(roomId, data, clean);
    }

    async addFlower(roomId, flower, index) {
      const f = normalizeFlower(flower);
      if (!f) throw new Error('无效的花材数据');
      const data = await this._request(this.baseUrl, {
        method: 'POST',
        body: JSON.stringify({ room: roomId, flower: f, index: Number.isInteger(index) ? index : null }),
      });
      return this._toResult(roomId, data, []).flowers;
    }

    async updateFlower(roomId, id, patch, targetIndex) {
      const payload = { room: roomId, id, patch };
      if (Number.isInteger(targetIndex)) payload.targetIndex = targetIndex;
      const data = await this._request(this.baseUrl, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      return this._toResult(roomId, data, []).flowers;
    }

    async removeFlower(roomId, id) {
      const data = await this._request(
        `${this.baseUrl}?room=${encodeURIComponent(roomId)}&id=${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      return this._toResult(roomId, data, []).flowers;
    }

    async moveFlower(roomId, id, dir, patch) {
      const payload = { room: roomId, id, move: dir >= 0 ? 1 : -1 };
      if (patch && typeof patch === 'object') payload.patch = patch;
      const data = await this._request(this.baseUrl, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      return this._toResult(roomId, data, []).flowers;
    }

    async clear(roomId) {
      const data = await this._request(`${this.baseUrl}?room=${encodeURIComponent(roomId)}`, { method: 'DELETE' });
      const serverTs = Number(data && data.updatedAt) || 0;
      if (serverTs > 0) {
        this.lastServerUpdatedAt = Math.max(this.lastServerUpdatedAt, serverTs);
      }
      return [];
    }
  }

  /**
   * 本地自动/手动存档管理器（独立于当前画布，清空画布不会清掉存档！）
   */
  const BouquetBackupStore = {
    _key(roomId) {
      return BACKUP_PREFIX + encodeURIComponent(roomId || 'default');
    },

    list(roomId) {
      try {
        const raw = localStorage.getItem(this._key(roomId));
        if (!raw) return [];
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) return [];
        return arr
          .filter((b) => b && b.id && Array.isArray(b.flowers))
          .map((b) => ({
            id: String(b.id),
            createdAt: Number(b.createdAt) || Date.now(),
            reason: String(b.reason || '自动存档'),
            count: b.flowers.length,
            flowers: normalizeFlowers(b.flowers),
          }));
      } catch (err) {
        console.warn('[backup] 读取本地存档失败', err);
        return [];
      }
    },

    _persist(roomId, list) {
      let trimmed = list.slice(0, MAX_BACKUPS);
      while (trimmed.length > 0) {
        try {
          localStorage.setItem(this._key(roomId), JSON.stringify(trimmed));
          return trimmed;
        } catch (err) {
          // 空间不足时自动丢弃最早的一条存档再重试
          trimmed = trimmed.slice(0, trimmed.length - 1);
        }
      }
      return [];
    },

    create(roomId, flowers, reason, opts) {
      const clean = normalizeFlowers(flowers);
      if (!clean.length) return null; // 不存空画布快照
      const force = Boolean(opts && opts.force);
      const list = this.list(roomId);
      const sig = flowersSignature(clean);

      // 若与最新一条存档内容完全一致且非手动强制存档，更新原因/时间即可不重复占坑
      if (!force && list.length > 0 && flowersSignature(list[0].flowers) === sig) {
        list[0].createdAt = Date.now();
        if (reason) list[0].reason = reason;
        this._persist(roomId, list);
        return list[0];
      }

      const snap = {
        id: 'bk_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        createdAt: Date.now(),
        reason: reason || '自动存档',
        count: clean.length,
        flowers: clean,
      };
      list.unshift(snap);
      this._persist(roomId, list);
      return snap;
    },

    get(roomId, backupId) {
      return this.list(roomId).find((b) => b.id === backupId) || null;
    },

    remove(roomId, backupId) {
      const next = this.list(roomId).filter((b) => b.id !== backupId);
      return this._persist(roomId, next);
    },
  };

  function isLocalHostEnv() {
    if (typeof location === 'undefined') return true;
    if (location.protocol === 'file:') return true;
    const h = (location.hostname || '').toLowerCase();
    return h === '' || h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  }

  function createStorage(mode, options) {
    const opts = options || {};
    const q = opts.queryMode;
    let resolved = mode;
    if (q === 'local' || q === 'remote') {
      resolved = q;
    } else if (mode === 'auto') {
      resolved = isLocalHostEnv() ? 'local' : 'remote';
    }
    if (resolved === 'remote') return new RemoteBouquetStorage(opts.remoteBase);
    return new LocalBouquetStorage();
  }

  window.BouquetStorage = {
    LocalBouquetStorage,
    RemoteBouquetStorage,
    BouquetBackupStore,
    createStorage,
    normalizeFlowers,
    normalizeNote,
    flowersSignature,
    MAX_NOTE_LEN,
  };
})();
