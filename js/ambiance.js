/**
 * 昼夜同平面氛围装饰、星露谷像素小鸟/鹦鹉与插花欢呼引擎
 * - 顶部：手作重磅麻绳布艺彩旗（夜晚点亮暖金串灯）+ 3 只停在麻绳上的低像素彩色鹦鹉
 * - 白天：两只正统星露谷风窗台小鸟（小蓝鸟 + 暖知更鸟）眨眼/蹦跳/哼歌 + 微风小花瓣
 * - 夜晚：10 只自然游弋的柔光萤火虫（插花完成时柔和提亮并加快呼吸闪烁频率，不生硬绕圈）
 * - 欢呼雀跃：点击「插好了」触发小鸟与彩带鹦鹉共同欢跳、冒出爱心/音符 + 复古织物风彩带花瓣
 * - 匿名留言呼应：收花模式点开留言时轻柔冒出像素爱心与星光，小鸟/鹦鹉与萤火虫温柔回应
 */
(function () {
  'use strict';

  // 与星露谷手作棉麻彩旗及花束协调的柔和复古色板
  const CONFETTI_COLORS = [
    '#d97b7a', // 复古陶红
    '#e7b963', // 蜂蜜赭黄
    '#8dad73', // 鼠尾草绿
    '#7a9ec2', // 雾霭蓝
    '#f6e4c2', // 亚麻奶油
    '#e899a4', // 樱花粉
  ];

  const state = {
    started: false,
    scene: 'day', // 'day' | 'night'
    rafId: 0,
    lastTs: 0,
    cheerUntil: 0,
    fireflyCheerUntil: 0,
    notePulseUntil: 0,
    celebrationCount: 0,
    noteReactionCount: 0,

    // Canvas & particles
    canvas: null,
    ctx: null,
    vw: 0,
    vh: 0,
    fireflies: [],
    breezePetals: [],
    burstParticles: [],

    // DOM sprites
    birdLeftEl: null,
    birdRightEl: null,
    parrotEls: [],

    // Windowsill birds AI
    birds: [
      { key: 'blue', prefix: 'bird_blue', nextBlink: 2200, blinkUntil: 0, nextHop: 4800, hopUntil: 0, cheerPhase: 0 },
      { key: 'robin', prefix: 'bird_robin', nextBlink: 3600, blinkUntil: 0, nextHop: 7400, hopUntil: 0, cheerPhase: 1.4 },
    ],

    // Bunting parrots AI (perched on the hemp rope day & night!)
    parrots: [
      { id: 'parrotSun', prefix: 'parrot_sun', dir: 1, nextBlink: 2600, blinkUntil: 0, nextHop: 6200, hopUntil: 0, cheerPhase: 0.4 },
      { id: 'parrotEmerald', prefix: 'parrot_emerald', dir: 1, nextBlink: 4100, blinkUntil: 0, nextHop: 8400, hopUntil: 0, cheerPhase: 1.9 },
      { id: 'parrotScarlet', prefix: 'parrot_scarlet', dir: -1, nextBlink: 3100, blinkUntil: 0, nextHop: 7100, hopUntil: 0, cheerPhase: 3.1 },
    ],

    // Preloaded FX images
    fxImages: { heart: null, note: null, sparkle: null },
  };

  function preloadFx() {
    const map = {
      heart: 'assets/decor/fx_heart.png',
      note: 'assets/decor/fx_note.png',
      sparkle: 'assets/decor/fx_sparkle.png',
    };
    for (const [k, url] of Object.entries(map)) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => { state.fxImages[k] = img; };
      img.src = url;
    }
    // 预加载小鸟与鹦鹉动画帧，防止切帧闪烁
    ['bird_blue', 'bird_robin', 'parrot_sun', 'parrot_emerald', 'parrot_scarlet'].forEach((prefix) => {
      ['idle', 'blink', 'hop', 'flap'].forEach((f) => {
        const im = new Image();
        im.src = `assets/decor/${prefix}_${f}.png`;
      });
    });
  }

  function resizeCanvas() {
    if (!state.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.vw = window.innerWidth;
    state.vh = window.innerHeight;
    state.canvas.width = Math.max(1, Math.round(state.vw * dpr));
    state.canvas.height = Math.max(1, Math.round(state.vh * dpr));
    state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    state.ctx.imageSmoothingEnabled = false;
  }

  function initFireflies() {
    state.fireflies = [];
    // 10 只自然散落在木窗与花束周围的萤火虫，保持舒缓游弋轨迹
    const anchors = [
      [0.14, 0.28], [0.22, 0.56], [0.31, 0.23], [0.16, 0.70], [0.36, 0.65],
      [0.86, 0.30], [0.78, 0.54], [0.69, 0.22], [0.84, 0.68], [0.64, 0.63],
    ];
    for (let i = 0; i < anchors.length; i++) {
      const [ax, ay] = anchors[i];
      state.fireflies.push({
        ax,
        ay,
        x: ax * (state.vw || 430),
        y: ay * (state.vh || 800),
        phase: Math.random() * Math.PI * 2,
        speed: 0.48 + Math.random() * 0.42,
        rx: 18 + Math.random() * 24,
        ry: 12 + Math.random() * 18,
        blinkPhase: Math.random() * Math.PI * 2,
        blinkSpeed: 1.35 + Math.random() * 0.95,
        warm: i % 3 !== 0, // 暖金为主，点缀柔和浅青黄
      });
    }
  }

  function initBreezePetals() {
    state.breezePetals = [];
    for (let i = 0; i < 6; i++) {
      state.breezePetals.push({
        x: Math.random() * (state.vw || 430),
        y: Math.random() * (state.vh || 800) * 0.78,
        vx: 10 + Math.random() * 12,
        vy: 8 + Math.random() * 10,
        phase: Math.random() * Math.PI * 2,
        color: CONFETTI_COLORS[i % 4],
        size: i % 2 === 0 ? 4 : 3,
      });
    }
  }

  function getStageRect() {
    const stage = document.getElementById('stage');
    if (stage) return stage.getBoundingClientRect();
    return { left: 0, top: 0, width: state.vw, height: state.vh };
  }

  function spawnParticle(p) {
    if (state.burstParticles.length > 96) {
      state.burstParticles.shift();
    }
    state.burstParticles.push(p);
  }

  function spawnSpriteBurst(kind, x, y, vx, vy, lifeMs, scale) {
    spawnParticle({
      kind, // 'heart' | 'note' | 'sparkle'
      x,
      y,
      vx,
      vy,
      gravity: -8,
      age: 0,
      life: lifeMs || 1500,
      scale: scale || 1,
      wobblePhase: Math.random() * Math.PI * 2,
    });
  }

  function spawnConfettiBurst(cx, cy, count) {
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * 0.92 + Math.random() * Math.PI * 0.84;
      const spd = 70 + Math.random() * 122;
      spawnParticle({
        kind: 'confetti',
        x: cx + (Math.random() - 0.5) * 34,
        y: cy + (Math.random() - 0.5) * 20,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 32,
        gravity: 155,
        age: 0,
        life: 1650 + Math.random() * 850,
        w: Math.random() < 0.55 ? 6 : 4,
        h: Math.random() < 0.55 ? 4 : 6,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 6.5,
      });
    }
  }

  /**
   * 点击「插好了」：全场景欢呼庆祝！
   * - 彩带鹦鹉（昼夜皆在室内麻绳上）：开心蹦跳并冒出爱心与音符
   * - 白天窗台小鸟：欢跳扑翅、冒出爱心与音符
   * - 夜晚萤火虫：保持自然漂浮轨迹，柔和提亮光晕并加快呼吸闪烁频率来欢呼！
   */
  function celebrateCommit(normX, normY) {
    const now = performance.now();
    state.celebrationCount++;
    state.cheerUntil = now + 2400;
    state.fireflyCheerUntil = now + 3000;

    const r = getStageRect();
    const ox = r.left + (Number.isFinite(normX) ? normX : 0.5) * r.width;
    const oy = r.top + (Number.isFinite(normY) ? normY : 0.36) * r.height;

    spawnConfettiBurst(ox, oy, 22);

    // 花头爱心与星光
    for (let i = 0; i < 4; i++) {
      spawnSpriteBurst(
        i % 2 === 0 ? 'heart' : 'sparkle',
        ox + (Math.random() - 0.5) * 70,
        oy - 10 + (Math.random() - 0.5) * 30,
        (Math.random() - 0.5) * 28,
        -40 - Math.random() * 32,
        1450 + Math.random() * 480,
        1
      );
    }

    // 彩带上的 3 只彩色鹦鹉同步欢呼冒音符/爱心！
    state.parrots.forEach((p, idx) => {
      const el = state.parrotEls[idx];
      if (!el) return;
      const pr = el.getBoundingClientRect();
      if (!pr.width) return;
      const px = pr.left + pr.width * 0.5;
      const py = pr.top + 4;
      spawnSpriteBurst(idx === 1 ? 'heart' : 'note', px, py, p.dir * 14, -34, 1500, 0.9);
    });

    if (state.scene === 'day') {
      [state.birdLeftEl, state.birdRightEl].forEach((el, idx) => {
        if (!el) return;
        const br = el.getBoundingClientRect();
        if (!br.width) return;
        const bx = br.left + br.width * 0.5;
        const by = br.top;
        spawnSpriteBurst('heart', bx, by - 4, (idx === 0 ? 12 : -12), -42, 1550, 1);
        spawnSpriteBurst('note', bx + (idx === 0 ? 10 : -10), by - 10, (idx === 0 ? 20 : -20), -52, 1700, 0.92);
      });
    } else {
      // 夜晚：花头轻盈迸发一簇温暖星光
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        spawnSpriteBurst(
          'sparkle',
          ox + Math.cos(ang) * 24,
          oy + Math.sin(ang) * 16,
          Math.cos(ang) * 38,
          Math.sin(ang) * 30 - 20,
          1400 + Math.random() * 450,
          0.9
        );
      }
    }
  }

  /**
   * 收花模式点开匿名留言时的温柔呼应
   */
  function celebrateNote(normX, normY) {
    const now = performance.now();
    state.noteReactionCount++;
    state.notePulseUntil = now + 1800;

    const r = getStageRect();
    const ox = r.left + (Number.isFinite(normX) ? normX : 0.5) * r.width;
    const oy = r.top + (Number.isFinite(normY) ? normY : 0.36) * r.height;

    spawnSpriteBurst('heart', ox, oy - 16, (Math.random() - 0.5) * 14, -34, 1450, 1);

    // 彩带上中间的绿鹦鹉轻轻跳一下回应
    state.parrots[1].hopUntil = now + 420;
    const emEl = state.parrotEls[1];
    if (emEl) {
      const pr = emEl.getBoundingClientRect();
      if (pr.width) spawnSpriteBurst('note', pr.left + pr.width * 0.5, pr.top + 2, 10, -28, 1300, 0.85);
    }

    if (state.scene === 'day') {
      spawnConfettiBurst(ox, oy, 6);
      state.birds[0].hopUntil = now + 420;
      if (state.birdLeftEl) {
        const br = state.birdLeftEl.getBoundingClientRect();
        if (br.width) spawnSpriteBurst('note', br.left + br.width * 0.5, br.top - 4, 10, -38, 1300, 0.88);
      }
    } else {
      for (let i = 0; i < 5; i++) {
        spawnSpriteBurst(
          'sparkle',
          ox + (Math.random() - 0.5) * 52,
          oy + (Math.random() - 0.5) * 32,
          (Math.random() - 0.5) * 20,
          -26 - Math.random() * 20,
          1350 + Math.random() * 380,
          0.88
        );
      }
    }
  }

  function setSpriteFrame(el, prefix, frame, offsetY, tiltDeg) {
    if (!el) return;
    const want = `assets/decor/${prefix}_${frame}.png`;
    if (el.dataset.frame !== frame) {
      el.dataset.frame = frame;
      el.src = want;
    }
    if (offsetY || tiltDeg) {
      const ty = offsetY ? `translateY(${Math.round(offsetY)}px)` : '';
      const rot = tiltDeg ? ` rotate(${tiltDeg.toFixed(1)}deg)` : '';
      el.style.transform = (ty + rot).trim();
    } else {
      el.style.transform = '';
    }
  }

  function updateBirdsAndParrots(now) {
    const isCheering = now < state.cheerUntil;

    // 1. 白天窗台两只星露谷风小鸟
    if (state.scene === 'day') {
      const els = [state.birdLeftEl, state.birdRightEl];
      for (let i = 0; i < 2; i++) {
        const b = state.birds[i];
        const el = els[i];
        if (!el) continue;

        if (isCheering) {
          const t = (state.cheerUntil - now) / 1000;
          const bounce = Math.abs(Math.sin(t * 9.0 + b.cheerPhase));
          const tilt = Math.sin(t * 12 + b.cheerPhase) * 6;
          const frame = Math.floor(now / 130 + i) % 2 === 0 ? 'flap' : 'hop';
          setSpriteFrame(el, b.prefix, frame, -bounce * 12, tilt);
        } else {
          if (now >= b.nextBlink) {
            b.blinkUntil = now + 180;
            b.nextBlink = now + 2800 + Math.random() * 3200;
          }
          if (now >= b.nextHop) {
            b.hopUntil = now + 360;
            b.nextHop = now + 5200 + Math.random() * 4800;
            if (Math.random() < 0.42) {
              const br = el.getBoundingClientRect();
              if (br.width) {
                spawnSpriteBurst('note', br.left + br.width * 0.5, br.top - 2, i === 0 ? 10 : -10, -30, 1300, 0.82);
              }
            }
          }
          if (now < b.hopUntil) {
            const p = 1 - (b.hopUntil - now) / 360;
            setSpriteFrame(el, b.prefix, 'hop', -Math.sin(p * Math.PI) * 6, 0);
          } else if (now < b.blinkUntil) {
            setSpriteFrame(el, b.prefix, 'blink', 0, 0);
          } else {
            setSpriteFrame(el, b.prefix, 'idle', 0, 0);
          }
        }
      }
    }

    // 2. 顶部麻绳彩带上的 3 只彩色鹦鹉（昼夜皆活跃，插花时一起轻快摇摆欢跳）
    for (let i = 0; i < state.parrots.length; i++) {
      const p = state.parrots[i];
      const el = state.parrotEls[i];
      if (!el) continue;

      if (isCheering) {
        const t = (state.cheerUntil - now) / 1000;
        const bounce = Math.abs(Math.sin(t * 8.2 + p.cheerPhase));
        const tilt = Math.sin(t * 10.5 + p.cheerPhase) * 5.5;
        const frame = Math.floor(now / 150 + i) % 2 === 0 ? 'flap' : 'hop';
        setSpriteFrame(el, p.prefix, frame, -bounce * 6, tilt);
      } else {
        if (now >= p.nextBlink) {
          p.blinkUntil = now + 190;
          p.nextBlink = now + 3000 + Math.random() * 3800;
        }
        if (now >= p.nextHop) {
          p.hopUntil = now + 380;
          p.nextHop = now + 6800 + Math.random() * 5800;
          if (Math.random() < 0.35) {
            const pr = el.getBoundingClientRect();
            if (pr.width) {
              spawnSpriteBurst('note', pr.left + pr.width * 0.5, pr.top + 2, p.dir * 9, -26, 1250, 0.8);
            }
          }
        }
        if (now < p.hopUntil) {
          const prog = 1 - (p.hopUntil - now) / 380;
          setSpriteFrame(el, p.prefix, 'hop', -Math.sin(prog * Math.PI) * 4, p.dir * 3 * Math.sin(prog * Math.PI));
        } else if (now < p.blinkUntil) {
          setSpriteFrame(el, p.prefix, 'blink', 0, 0);
        } else {
          setSpriteFrame(el, p.prefix, 'idle', 0, 0);
        }
      }
    }
  }

  function updateAndDrawCanvas(now, dt) {
    const ctx = state.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, state.vw, state.vh);

    // 萤火虫庆祝强度平滑包络（0..1）：插花后柔和抬高亮度并加快温柔闪烁频率，再自然回落
    const fireflyCheerRem = Math.max(0, state.fireflyCheerUntil - now);
    const cheerStrength = fireflyCheerRem > 0 ? Math.min(1, fireflyCheerRem / 1200) : 0;
    const noteRem = Math.max(0, state.notePulseUntil - now);
    const noteStrength = noteRem > 0 ? Math.min(1, noteRem / 900) * 0.55 : 0;
    const glowBoost = Math.max(cheerStrength, noteStrength);

    // 1. 白天：微风斜飘的稀疏小花瓣
    if (state.scene === 'day') {
      for (const p of state.breezePetals) {
        p.phase += dt * 1.8;
        p.x += (p.vx + Math.sin(p.phase) * 6) * dt;
        p.y += p.vy * dt;
        if (p.x > state.vw + 10 || p.y > state.vh * 0.84) {
          p.x = Math.random() * state.vw * 0.85;
          p.y = -8;
        }
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = p.color;
        const px = Math.round(p.x / 2) * 2;
        const py = Math.round(p.y / 2) * 2;
        ctx.fillRect(px, py, p.size, p.size - 1);
        ctx.restore();
      }
    }

    // 2. 夜晚：自然悠闲游弋的柔光萤火虫（庆祝时柔和提亮 + 加快闪烁频率，绝不生硬绕圈）
    if (state.scene === 'night') {
      for (const f of state.fireflies) {
        f.phase += dt * f.speed;
        // 庆祝时闪烁频率自然提升约 2.8 倍（随包络平滑过渡）
        const freqMult = 1 + glowBoost * 2.1;
        f.blinkPhase += dt * f.blinkSpeed * freqMult;

        // 始终保持自然轻盈的“8”字微飘轨迹，不强行聚拢或转圈
        const targetX = f.ax * state.vw + Math.cos(f.phase) * f.rx;
        const targetY = f.ay * state.vh + Math.sin(f.phase * 1.35) * f.ry;
        const ease = Math.min(1, dt * 1.8);
        f.x += (targetX - f.x) * ease;
        f.y += (targetY - f.y) * ease;

        // 柔和呼吸波形（庆祝时整体基础亮度柔和抬升、光晕舒展）
        const wave = 0.5 + 0.5 * Math.sin(f.blinkPhase);
        const baseGlow = 0.30 + 0.52 * wave;
        const glow = Math.min(1, baseGlow + glowBoost * (0.28 + 0.16 * wave));

        // 柔和外光晕（庆祝时半径从 13px 温柔舒展到 ~21px）
        const haloR = 13 + glowBoost * 8 + wave * 2.5;
        const grad = ctx.createRadialGradient(f.x, f.y, 1, f.x, f.y, haloR);
        if (f.warm) {
          grad.addColorStop(0, `rgba(255, 228, 134, ${glow * (0.58 + glowBoost * 0.22)})`);
          grad.addColorStop(0.5, `rgba(255, 180, 74, ${glow * (0.20 + glowBoost * 0.14)})`);
          grad.addColorStop(1, 'rgba(255, 162, 54, 0)');
        } else {
          grad.addColorStop(0, `rgba(236, 255, 174, ${glow * (0.54 + glowBoost * 0.22)})`);
          grad.addColorStop(0.5, `rgba(186, 238, 120, ${glow * (0.18 + glowBoost * 0.14)})`);
          grad.addColorStop(1, 'rgba(164, 224, 104, 0)');
        }
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(f.x, f.y, haloR, 0, Math.PI * 2);
        ctx.fill();

        // 锐利 4×4 像素萤火虫核心
        ctx.fillStyle = f.warm
          ? `rgba(255, 250, 212, ${Math.min(1, glow + 0.18)})`
          : `rgba(246, 255, 222, ${Math.min(1, glow + 0.18)})`;
        ctx.fillRect(Math.round((f.x - 2) / 2) * 2, Math.round((f.y - 2) / 2) * 2, 4, 4);
      }
    }

    // 3. 庆祝纸屑、像素爱心、音符与星光粒子
    for (let i = state.burstParticles.length - 1; i >= 0; i--) {
      const p = state.burstParticles[i];
      p.age += dt * 1000;
      if (p.age >= p.life) {
        state.burstParticles.splice(i, 1);
        continue;
      }
      const progress = p.age / p.life;
      const alpha = progress < 0.72 ? 1 : (1 - (progress - 0.72) / 0.28);

      p.vy += p.gravity * dt;
      if (p.kind === 'confetti') {
        p.vx *= 0.985;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(Math.round(p.x), Math.round(p.y));
        ctx.rotate(p.rot);
        ctx.fillStyle = '#4e2a16';
        ctx.fillRect(-p.w / 2 - 1, -p.h / 2 - 1, p.w + 2, p.h + 2);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      } else {
        p.x += (p.vx + Math.sin(p.age * 0.006 + p.wobblePhase) * 14) * dt;
        p.y += p.vy * dt;
        const img = state.fxImages[p.kind];
        if (img) {
          const w = Math.round(img.width * p.scale);
          const h = Math.round(img.height * p.scale);
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, Math.round(p.x - w / 2), Math.round(p.y - h / 2), w, h);
          ctx.restore();
        }
      }
    }
  }

  function loop(ts) {
    state.rafId = 0;
    if (document.hidden) return;
    if (!state.lastTs) state.lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - state.lastTs) / 1000));
    state.lastTs = ts;

    updateBirdsAndParrots(ts);
    updateAndDrawCanvas(ts, dt);

    state.rafId = requestAnimationFrame(loop);
  }

  function startLoop() {
    if (state.rafId || document.hidden) return;
    state.lastTs = 0;
    state.rafId = requestAnimationFrame(loop);
  }

  function setScene(scene) {
    state.scene = scene === 'night' ? 'night' : 'day';
  }

  function init(initialScene) {
    if (state.started) return;
    state.started = true;
    state.scene = initialScene === 'night' ? 'night' : 'day';

    state.canvas = document.getElementById('ambianceCanvas');
    state.ctx = state.canvas ? state.canvas.getContext('2d') : null;
    state.birdLeftEl = document.getElementById('birdLeft');
    state.birdRightEl = document.getElementById('birdRight');
    state.parrotEls = state.parrots.map((p) => document.getElementById(p.id));

    preloadFx();
    resizeCanvas();
    initFireflies();
    initBreezePetals();

    window.addEventListener('resize', resizeCanvas);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) startLoop();
    });

    startLoop();
  }

  window.BouquetAmbiance = {
    init,
    setScene,
    celebrateCommit,
    celebrateNote,
    getDebugState: () => ({
      started: state.started,
      scene: state.scene,
      fireflyCount: state.fireflies.length,
      parrotCount: state.parrotEls.filter(Boolean).length,
      activeBurstParticles: state.burstParticles.length,
      celebrationCount: state.celebrationCount,
      noteReactionCount: state.noteReactionCount,
      isCheering: performance.now() < state.cheerUntil,
      isFireflyBoosting: performance.now() < state.fireflyCheerUntil,
    }),
  };
})();
