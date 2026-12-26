/**
 * 一起插一捧花 —— 纯 Web Audio 原创《星露谷物语》风昼夜轻柔音乐与交互音效引擎（纯净重构版）
 * - 严格音频路由：乐器 -> bgmGain/sfxGain -> masterGain -> (干声 + 立体声木屋 Convolver 混响) -> 柔化低通 -> destination
 * - 同一时刻仅调度并播放当前场景的一首曲目，彻底杜绝双曲串音与错拍延迟打架
 * - ☀ 白昼《窗畔春风》：F 大调 4/4 拍（80 BPM，16 小节 A-A'-B-A''，木吉他四分音符伴奏 + 温暖木笛抒情主旋律）
 * - ☾ 夜晚《暮木余温》：D 大调 4/4 拍（68 BPM，16 小节 A-A'-B-A''，暖木吉他 + 温柔低音大提琴 + 醇厚中音木笛）
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'bouquet:audio:v1';
  const BGM_LEVEL = 0.25;
  const SFX_LEVEL = 0.22;
  const LOOKAHEAD_MS = 120;
  const SCHEDULE_AHEAD_SEC = 0.36;

  // 音名转 Hz（支持 # / b）
  const NOTE_BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const freqCache = new Map();
  function n2f(note) {
    if (!note) return 0;
    if (freqCache.has(note)) return freqCache.get(note);
    const m = /^([A-G])([#b]?)(-?\d)$/.exec(note);
    if (!m) return 0;
    let semi = NOTE_BASE[m[1]];
    if (m[2] === '#') semi += 1;
    else if (m[2] === 'b') semi -= 1;
    const oct = parseInt(m[3], 10);
    const midi = (oct + 1) * 12 + semi;
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    freqCache.set(note, f);
    return f;
  }

  // =========================================================================
  // ☀ 白昼《窗畔春风》：F 大调 · 4/4 拍 · 80 BPM · 16 小节 (A - A' - B - A'')
  // 仅 2 个清晰声部：4 个从容的四分音符木吉他分解 + 五声化抒情木笛（句尾自然留白）
  // =========================================================================
  const DAY_BPM = 80;
  const DAY_BEAT = 60 / DAY_BPM;
  const DAY_BARS = [
    // A 段：舒展清朗的春日开篇
    // 1: F
    { arp: ['F3', 'C4', 'F4', 'A4'], mel: [[0, 'A4', 1.5, 0.82], [1.5, 'G4', 0.5, 0.62], [2, 'F4', 1.8, 0.78]] },
    // 2: C/E
    { arp: ['E3', 'C4', 'E4', 'G4'], mel: [[0, 'G4', 1.5, 0.80], [1.5, 'A4', 0.5, 0.65], [2, 'C5', 1.8, 0.84]] },
    // 3: Dm
    { arp: ['D3', 'A3', 'D4', 'F4'], mel: [[0, 'D5', 1.0, 0.85], [1, 'C5', 1.0, 0.76], [2, 'A4', 1.6, 0.74]] },
    // 4: C (句尾呼吸留白)
    { arp: ['C3', 'G3', 'C4', 'E4'], mel: [[0, 'G4', 2.6, 0.76]] },

    // A' 段：微微上扬的回应
    // 5: Bb
    { arp: ['Bb2', 'F3', 'Bb3', 'D4'], mel: [[0, 'F4', 1.0, 0.78], [1, 'G4', 1.0, 0.76], [2, 'A4', 1.8, 0.82]] },
    // 6: F/A
    { arp: ['A2', 'F3', 'C4', 'F4'], mel: [[0, 'C5', 1.5, 0.84], [1.5, 'A4', 0.5, 0.64], [2, 'F4', 1.8, 0.74]] },
    // 7: Gm
    { arp: ['G2', 'D3', 'G3', 'Bb3'], mel: [[0, 'G4', 1.0, 0.78], [1, 'A4', 1.0, 0.76], [2, 'Bb4', 1.6, 0.80]] },
    // 8: C
    { arp: ['C3', 'G3', 'C4', 'E4'], mel: [[0, 'C5', 2.8, 0.80]] },

    // B 段：像推开木窗迎进阳光
    // 9: Bb
    { arp: ['Bb2', 'F3', 'Bb3', 'D4'], mel: [[0, 'D5', 1.5, 0.86], [1.5, 'C5', 0.5, 0.66], [2, 'D5', 1.0, 0.82], [3, 'F5', 0.9, 0.88]] },
    // 10: F/A
    { arp: ['A2', 'F3', 'C4', 'F4'], mel: [[0, 'E5', 1.0, 0.84], [1, 'C5', 1.0, 0.76], [2, 'A4', 1.8, 0.74]] },
    // 11: Gm
    { arp: ['G2', 'D3', 'G3', 'Bb3'], mel: [[0, 'Bb4', 1.5, 0.82], [1.5, 'A4', 0.5, 0.62], [2, 'G4', 1.8, 0.76]] },
    // 12: Dm
    { arp: ['D3', 'A3', 'D4', 'F4'], mel: [[0, 'A4', 2.6, 0.78]] },

    // A'' 段：温柔归位收束
    // 13: Bb
    { arp: ['Bb2', 'F3', 'Bb3', 'D4'], mel: [[0, 'D5', 1.5, 0.84], [1.5, 'C5', 0.5, 0.64], [2, 'A4', 1.8, 0.78]] },
    // 14: F/A
    { arp: ['A2', 'F3', 'C4', 'F4'], mel: [[0, 'C5', 1.5, 0.82], [1.5, 'A4', 0.5, 0.62], [2, 'G4', 1.6, 0.72]] },
    // 15: Gm -> C (温和半小节过渡)
    { arp: ['G2', 'D3', 'C3', 'G3'], mel: [[0, 'G4', 1.8, 0.76], [2, 'E4', 1.6, 0.70]] },
    // 16: F (宁静落点留白)
    { arp: ['F3', 'C4', 'F4', 'A4'], mel: [[0, 'F4', 2.8, 0.80]] },
  ];

  // =========================================================================
  // ☾ 夜晚《暮木余温》：D 大调 · 4/4 拍 · 68 BPM · 16 小节 (A - A' - B - A'')
  // 温暖延续白天木屋质感：圆润深夜木吉他 + 温柔低音大提琴长音 + 醇厚中音木笛（无高音尖刺）
  // =========================================================================
  const NIGHT_BPM = 68;
  const NIGHT_BEAT = 60 / NIGHT_BPM;
  const NIGHT_BARS = [
    // A 段：打烊后暖灯初亮
    // 1: D
    { bass: [['D3', 4]], arp: ['D3', 'A3', 'D4', 'F#4'], mel: [[0, 'F#4', 1.8, 0.80], [2, 'E4', 1.0, 0.70], [3, 'D4', 0.9, 0.68]] },
    // 2: A/C#
    { bass: [['C#3', 4]], arp: ['E3', 'A3', 'C#4', 'E4'], mel: [[0, 'E4', 2.0, 0.78], [2, 'A4', 1.7, 0.82]] },
    // 3: Bm
    { bass: [['B2', 4]], arp: ['F#3', 'B3', 'D4', 'F#4'], mel: [[0, 'F#4', 1.5, 0.82], [1.5, 'E4', 0.5, 0.62], [2, 'D4', 1.8, 0.74]] },
    // 4: F#m (句尾留白呼吸)
    { bass: [['F#3', 4]], arp: ['C#3', 'F#3', 'A3', 'C#4'], mel: [[0, 'C#4', 2.8, 0.72]] },

    // A' 段：木窗外的微风与萤火
    // 5: G
    { bass: [['G3', 4]], arp: ['G3', 'B3', 'D4', 'G4'], mel: [[0, 'B4', 1.5, 0.82], [1.5, 'A4', 0.5, 0.64], [2, 'G4', 1.8, 0.76]] },
    // 6: D/F#
    { bass: [['F#3', 4]], arp: ['D3', 'A3', 'D4', 'F#4'], mel: [[0, 'A4', 2.0, 0.80], [2, 'F#4', 1.7, 0.74]] },
    // 7: Em
    { bass: [['E3', 4]], arp: ['E3', 'G3', 'B3', 'E4'], mel: [[0, 'G4', 1.0, 0.78], [1, 'F#4', 1.0, 0.74], [2, 'E4', 1.7, 0.72]] },
    // 8: A
    { bass: [['A3', 4]], arp: ['E3', 'A3', 'C#4', 'E4'], mel: [[0, 'A4', 2.6, 0.76]] },

    // B 段：轻轻哼唱的怀旧副段（温柔舒展）
    // 9: G
    { bass: [['G3', 4]], arp: ['G3', 'B3', 'D4', 'G4'], mel: [[0, 'B4', 1.5, 0.84], [1.5, 'C#5', 0.5, 0.66], [2, 'D5', 1.8, 0.86]] },
    // 10: A
    { bass: [['A3', 4]], arp: ['E3', 'A3', 'C#4', 'E4'], mel: [[0, 'C#5', 1.5, 0.82], [1.5, 'B4', 0.5, 0.64], [2, 'A4', 1.7, 0.76]] },
    // 11: Bm
    { bass: [['B2', 4]], arp: ['F#3', 'B3', 'D4', 'F#4'], mel: [[0, 'A4', 1.0, 0.78], [1, 'G4', 1.0, 0.74], [2, 'F#4', 1.8, 0.78]] },
    // 12: D/A
    { bass: [['A3', 4]], arp: ['D3', 'A3', 'D4', 'F#4'], mel: [[0, 'F#4', 2.7, 0.74]] },

    // A'' 段：余温归位
    // 13: G
    { bass: [['G3', 4]], arp: ['G3', 'B3', 'D4', 'G4'], mel: [[0, 'B4', 1.5, 0.82], [1.5, 'A4', 0.5, 0.64], [2, 'G4', 1.8, 0.76]] },
    // 14: D/F#
    { bass: [['F#3', 4]], arp: ['D3', 'A3', 'D4', 'F#4'], mel: [[0, 'A4', 1.8, 0.80], [2, 'F#4', 1.7, 0.72]] },
    // 15: Em -> A (半小节双低音温和回归)
    { bass: [['E3', 2], ['A3', 2]], arp: ['E3', 'B3', 'E3', 'C#4'], mel: [[0, 'E4', 1.8, 0.72], [2, 'C#4', 1.6, 0.68]] },
    // 16: D (安稳余韵)
    { bass: [['D3', 4]], arp: ['D3', 'A3', 'D4', 'F#4'], mel: [[0, 'D4', 3.0, 0.78]] },
  ];

  // =========================================================================
  // 引擎状态
  // =========================================================================
  const state = {
    initialized: false,
    unlocked: false,
    muted: false,
    scene: 'day',
    activeTrack: 'day', // 当前唯一在调度的乐曲
    ctx: null,
    masterGain: null,
    bgmGain: null,
    sfxGain: null,
    schedulerTimer: 0,
    fadeTimer: 0,
    nextBarTime: 0,
    barIdx: 0,
    onStateChange: null,
    sfxCount: 0,
    pickStep: 0,
  };

  function loadMutedPref() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.muted === 'boolean') return parsed.muted;
      }
    } catch (err) { /* ignore */ }
    return false;
  }

  function saveMutedPref() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, muted: state.muted }));
    } catch (err) { /* ignore */ }
  }

  /**
   * 生成温暖柔和的立体声实木房脉冲响应（1.35s 指数自然衰减，无节奏回声打架）
   */
  function createWarmRoomIR(ctx) {
    const rate = ctx.sampleRate || 44100;
    const len = Math.floor(rate * 1.35);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // 极其温柔的前置淡入 + 指数衰减，避免起音生硬
        const env = Math.min(1, i / (rate * 0.018)) * Math.pow(1 - t, 3.0);
        const white = (Math.random() * 2 - 1);
        // 一阶低通让混响尾音像温暖木屋而不是金属浴室
        last = last * 0.72 + white * 0.28;
        data[i] = last * env * 0.45;
      }
    }
    return buf;
  }

  function ensureContext() {
    if (state.ctx) return state.ctx;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();

      // 严格总线拓扑：bgmGain / sfxGain -> masterGain -> (干声 + Convolver 混响) -> 主低通 -> destination
      const masterLP = ctx.createBiquadFilter();
      masterLP.type = 'lowpass';
      masterLP.frequency.value = 3800;
      masterLP.Q.value = 0.5;
      masterLP.connect(ctx.destination);

      const masterGain = ctx.createGain();
      masterGain.gain.value = state.muted ? 0 : 1;

      const dryGain = ctx.createGain();
      dryGain.gain.value = 0.84;
      masterGain.connect(dryGain);
      dryGain.connect(masterLP);

      // 柔和木屋 Convolver 混响（异常时自动纯干声降级，不影响播放）
      try {
        if (typeof ctx.createConvolver === 'function') {
          const convolver = ctx.createConvolver();
          convolver.buffer = createWarmRoomIR(ctx);
          const wetLP = ctx.createBiquadFilter();
          wetLP.type = 'lowpass';
          wetLP.frequency.value = 2400;
          const wetGain = ctx.createGain();
          wetGain.gain.value = 0.24;

          masterGain.connect(convolver);
          convolver.connect(wetLP);
          wetLP.connect(wetGain);
          wetGain.connect(masterLP);
        }
      } catch (err) { /* fallback to dry output */ }

      const bgmGain = ctx.createGain();
      bgmGain.gain.value = 0.0001; // 首次解锁后柔和淡入
      bgmGain.connect(masterGain);

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = SFX_LEVEL;
      sfxGain.connect(masterGain);

      state.ctx = ctx;
      state.masterGain = masterGain;
      state.bgmGain = bgmGain;
      state.sfxGain = sfxGain;
      state.activeTrack = state.scene;
      state.barIdx = 0;
      state.nextBarTime = ctx.currentTime + 0.08;
      return ctx;
    } catch (err) {
      return null;
    }
  }

  // =========================================================================
  // 纯净声学合成乐器（全部严格只接入指定的 dest，绝不绕过总线！）
  // =========================================================================
  function playGuitarPluck(time, freq, dur, vel, dest) {
    if (!freq || !state.ctx || !dest) return;
    const ctx = state.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1650, time);
    lp.frequency.exponentialRampToValueAtTime(560, time + Math.max(0.18, dur));

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel, time + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur);

    osc.connect(lp);
    lp.connect(g);
    g.connect(dest);

    osc.start(time);
    osc.stop(time + dur + 0.05);
  }

  function playSoftFlute(time, freq, dur, vel, dest) {
    if (!freq || !state.ctx || !dest) return;
    const ctx = state.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);

    const warm2 = ctx.createOscillator();
    warm2.type = 'sine';
    warm2.frequency.setValueAtTime(freq * 2, time);
    const w2g = ctx.createGain();
    w2g.gain.value = 0.05;

    // 柔和延迟呼吸颤音（仅在长音中微微浮现）
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 4.6;
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0, time);
    lfoGain.gain.linearRampToValueAtTime(freq * 0.0045, time + Math.min(0.45, dur * 0.55));
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const g = ctx.createGain();
    const atk = Math.min(0.08, dur * 0.25);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel, time + atk);
    g.gain.setValueAtTime(vel * 0.85, time + Math.max(atk, dur - 0.18));
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur + 0.06);

    osc.connect(g);
    warm2.connect(w2g);
    w2g.connect(g);
    g.connect(dest);

    osc.start(time);
    warm2.start(time);
    lfo.start(time);
    const end = time + dur + 0.1;
    osc.stop(end);
    warm2.stop(end);
    lfo.stop(end);
  }

  function playWarmNightGuitar(time, freq, dur, vel, dest) {
    if (!freq || !state.ctx || !dest) return;
    const ctx = state.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1350, time);
    lp.frequency.exponentialRampToValueAtTime(440, time + Math.max(0.22, dur));

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel, time + 0.022);
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur);

    osc.connect(lp);
    lp.connect(g);
    g.connect(dest);

    osc.start(time);
    osc.stop(time + dur + 0.06);
  }

  function playWarmCello(time, freq, dur, vel, dest) {
    if (!freq || !state.ctx || !dest) return;
    const ctx = state.ctx;
    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.setValueAtTime(freq, time);

    const overtone = ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2, time);
    const otGain = ctx.createGain();
    otGain.gain.value = 0.12;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 4.4;
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0, time);
    lfoGain.gain.linearRampToValueAtTime(freq * 0.0038, time + Math.min(0.55, dur * 0.45));
    lfo.connect(lfoGain);
    lfoGain.connect(tri.frequency);
    lfoGain.connect(overtone.frequency);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 960;
    lp.Q.value = 0.6;

    const g = ctx.createGain();
    const atk = Math.min(0.26, dur * 0.28);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel, time + atk);
    g.gain.setValueAtTime(vel * 0.85, time + Math.max(atk, dur - 0.35));
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur + 0.08);

    tri.connect(lp);
    overtone.connect(otGain);
    otGain.connect(lp);
    lp.connect(g);
    g.connect(dest);

    tri.start(time);
    overtone.start(time);
    lfo.start(time);
    const end = time + dur + 0.14;
    tri.stop(end);
    overtone.stop(end);
    lfo.stop(end);
  }

  function playAltoFlute(time, freq, dur, vel, dest) {
    if (!freq || !state.ctx || !dest) return;
    const ctx = state.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);

    const warm2 = ctx.createOscillator();
    warm2.type = 'sine';
    warm2.frequency.setValueAtTime(freq * 2, time);
    const w2g = ctx.createGain();
    w2g.gain.value = 0.06;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 4.2;
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0, time);
    lfoGain.gain.linearRampToValueAtTime(freq * 0.0042, time + Math.min(0.5, dur * 0.55));
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const g = ctx.createGain();
    const atk = Math.min(0.095, dur * 0.28);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel, time + atk);
    g.gain.setValueAtTime(vel * 0.86, time + Math.max(atk, dur - 0.22));
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur + 0.08);

    osc.connect(lp);
    warm2.connect(w2g);
    w2g.connect(lp);
    lp.connect(g);
    g.connect(dest);

    osc.start(time);
    warm2.start(time);
    lfo.start(time);
    const end = time + dur + 0.12;
    osc.stop(end);
    warm2.stop(end);
    lfo.stop(end);
  }

  function playMusicBox(time, freq, dur, vel, dest) {
    if (!freq || !state.ctx || !dest) return;
    const ctx = state.ctx;
    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(freq, time);

    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freq * 2, time);
    const o2g = ctx.createGain();
    o2g.gain.setValueAtTime(0.11, time);
    o2g.gain.exponentialRampToValueAtTime(0.003, time + Math.max(0.15, dur * 0.45));

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0006, time + dur);

    o1.connect(g);
    o2.connect(o2g);
    o2g.connect(g);
    g.connect(dest);

    o1.start(time);
    o2.start(time);
    const end = time + dur + 0.05;
    o1.stop(end);
    o2.stop(end);
  }

  function playBirdChirp(time, startFreq, endFreq, vel) {
    if (!state.ctx || !state.sfxGain) return;
    const ctx = state.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.07);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0006, time + 0.09);

    osc.connect(g);
    g.connect(state.sfxGain);
    osc.start(time);
    osc.stop(time + 0.11);
  }

  // =========================================================================
  // 单曲纯净前瞻调度器（同一时刻只调度当前场景的一首曲子！）
  // =========================================================================
  function scheduleCurrentBar() {
    const dest = state.bgmGain;
    if (!dest) return;

    if (state.activeTrack === 'night') {
      const bar = NIGHT_BARS[state.barIdx % NIGHT_BARS.length];
      const beat = NIGHT_BEAT;
      let bassOff = 0;
      bar.bass.forEach(([n, beats]) => {
        playWarmCello(state.nextBarTime + bassOff * beat, n2f(n), beats * beat * 0.76, 0.095, dest);
        bassOff += beats;
      });
      bar.arp.forEach((n, idx) => {
        const vel = idx === 0 ? 0.19 : 0.125;
        playWarmNightGuitar(state.nextBarTime + idx * beat, n2f(n), beat * 1.75, vel, dest);
      });
      bar.mel.forEach(([beatOff, n, beats, vel]) => {
        playAltoFlute(state.nextBarTime + beatOff * beat, n2f(n), beats * beat * 0.95, 0.20 * vel, dest);
      });
      state.barIdx = (state.barIdx + 1) % NIGHT_BARS.length;
      state.nextBarTime += beat * 4;
    } else {
      const bar = DAY_BARS[state.barIdx % DAY_BARS.length];
      const beat = DAY_BEAT;
      bar.arp.forEach((n, idx) => {
        const vel = idx === 0 ? 0.20 : 0.13;
        playGuitarPluck(state.nextBarTime + idx * beat, n2f(n), beat * 1.5, vel, dest);
      });
      bar.mel.forEach(([beatOff, n, beats, vel]) => {
        playSoftFlute(state.nextBarTime + beatOff * beat, n2f(n), beats * beat * 0.94, 0.22 * vel, dest);
      });
      state.barIdx = (state.barIdx + 1) % DAY_BARS.length;
      state.nextBarTime += beat * 4;
    }
  }

  function tickScheduler() {
    if (!state.ctx || state.ctx.state !== 'running') return;
    const horizon = state.ctx.currentTime + SCHEDULE_AHEAD_SEC;
    while (state.nextBarTime < horizon) {
      scheduleCurrentBar();
    }
  }

  function startScheduler() {
    if (state.schedulerTimer) return;
    tickScheduler();
    state.schedulerTimer = setInterval(tickScheduler, LOOKAHEAD_MS);
  }

  function stopScheduler() {
    if (state.schedulerTimer) {
      clearInterval(state.schedulerTimer);
      state.schedulerTimer = 0;
    }
  }

  /**
   * 干净的淡出 → 切曲 → 淡入，绝不让两个调/两种拍号叠加碰撞
   */
  function switchTrackSmoothly(targetScene) {
    state.scene = targetScene;
    clearTimeout(state.fadeTimer);

    if (!state.ctx || !state.unlocked) {
      state.activeTrack = targetScene;
      state.barIdx = 0;
      return;
    }

    if (state.activeTrack === targetScene) return;

    const ctx = state.ctx;
    const now = ctx.currentTime;
    try {
      state.bgmGain.gain.cancelScheduledValues(now);
      state.bgmGain.gain.setValueAtTime(state.bgmGain.gain.value, now);
      state.bgmGain.gain.linearRampToValueAtTime(0.0001, now + 0.45);
    } catch (err) { /* ignore */ }

    // 停掉旧调度，淡出完后再切到新曲目第 0 小节并柔和淡入
    stopScheduler();
    state.fadeTimer = setTimeout(() => {
      if (!state.ctx) return;
      state.activeTrack = targetScene;
      state.barIdx = 0;
      const t = state.ctx.currentTime;
      state.nextBarTime = t + 0.08;
      try {
        state.bgmGain.gain.cancelScheduledValues(t);
        state.bgmGain.gain.setValueAtTime(0.0001, t);
        state.bgmGain.gain.linearRampToValueAtTime(BGM_LEVEL, t + 0.9);
      } catch (err) { /* ignore */ }
      if (!document.hidden && state.unlocked) startScheduler();
    }, 480);
  }

  function unlockAudio() {
    if (state.unlocked) {
      if (state.ctx && state.ctx.state === 'suspended' && !document.hidden) {
        try { state.ctx.resume().catch(() => {}); } catch (err) { /* ignore */ }
      }
      return;
    }
    const ctx = ensureContext();
    if (!ctx) return;
    state.unlocked = true;
    try {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      state.activeTrack = state.scene;
      state.barIdx = 0;
      const now = ctx.currentTime;
      state.nextBarTime = now + 0.08;
      state.bgmGain.gain.cancelScheduledValues(now);
      state.bgmGain.gain.setValueAtTime(0.0001, now);
      state.bgmGain.gain.linearRampToValueAtTime(BGM_LEVEL, now + 1.5);
      startScheduler();
    } catch (err) { /* ignore */ }
  }

  // =========================================================================
  // 轻柔交互音效（与白天 F 大调 / 夜晚 D 大调温暖木质感自然贴合）
  // =========================================================================
  function withSfx(fn) {
    state.sfxCount++;
    if (state.muted) return;
    try {
      const ctx = ensureContext();
      if (!ctx) return;
      if (!state.unlocked) unlockAudio();
      if (ctx.state !== 'running') {
        ctx.resume().catch(() => {});
      }
      fn(ctx, ctx.currentTime);
    } catch (err) { /* ignore */ }
  }

  function playPick() {
    const isNight = state.scene === 'night';
    const scale = isNight
      ? ['D4', 'E4', 'F#4', 'A4', 'B4']
      : ['F4', 'G4', 'A4', 'C5', 'D5'];
    const note = scale[state.pickStep % scale.length];
    state.pickStep++;
    withSfx((_, t) => {
      if (isNight) {
        playWarmNightGuitar(t, n2f(note), 0.42, 0.24, state.sfxGain);
      } else {
        playGuitarPluck(t, n2f(note), 0.36, 0.24, state.sfxGain);
      }
    });
  }

  function playCommit(scene) {
    const isNight = (scene || state.scene) === 'night';
    withSfx((_, t) => {
      if (isNight) {
        // 夜晚：温暖 Dmaj7 指弹木吉他上行分解 + 一声轻透的中音大提琴和鸣
        playWarmCello(t, n2f('A3'), 1.5, 0.09, state.sfxGain);
        ['D4', 'F#4', 'A4', 'C#5'].forEach((n, i) => {
          playWarmNightGuitar(t + i * 0.08, n2f(n), 0.95, 0.22 - i * 0.02, state.sfxGain);
        });
      } else {
        // 白天：清朗 Fmaj7 木吉他上行 + 两声轻柔鸟啾
        ['F4', 'A4', 'C5', 'E5'].forEach((n, i) => {
          playGuitarPluck(t + i * 0.06, n2f(n), 0.65, 0.22 - i * 0.02, state.sfxGain);
        });
        playBirdChirp(t + 0.24, 1660, 2240, 0.08);
        playBirdChirp(t + 0.36, 1820, 2460, 0.07);
      }
    });
  }

  function playNote() {
    const isNight = state.scene === 'night';
    withSfx((_, t) => {
      if (isNight) {
        playWarmNightGuitar(t, n2f('F#4'), 0.85, 0.20, state.sfxGain);
        playWarmNightGuitar(t + 0.14, n2f('D5'), 1.15, 0.18, state.sfxGain);
      } else {
        playMusicBox(t, n2f('C5'), 0.9, 0.18, state.sfxGain);
        playMusicBox(t + 0.12, n2f('F5'), 1.25, 0.16, state.sfxGain);
      }
    });
  }

  function playSoftClick() {
    const isNight = state.scene === 'night';
    withSfx((_, t) => {
      if (isNight) {
        playWarmNightGuitar(t, n2f('A4'), 0.20, 0.14, state.sfxGain);
      } else {
        playGuitarPluck(t, n2f('C5'), 0.16, 0.14, state.sfxGain);
      }
    });
  }

  function playToggleScene(nextScene) {
    withSfx((_, t) => {
      if (nextScene === 'night') {
        playWarmNightGuitar(t, n2f('A4'), 0.85, 0.19, state.sfxGain);
        playWarmNightGuitar(t + 0.15, n2f('D4'), 1.15, 0.18, state.sfxGain);
      } else {
        playGuitarPluck(t, n2f('F4'), 0.45, 0.18, state.sfxGain);
        playGuitarPluck(t + 0.10, n2f('A4'), 0.55, 0.16, state.sfxGain);
        playMusicBox(t + 0.19, n2f('C5'), 0.85, 0.13, state.sfxGain);
      }
    });
  }

  // =========================================================================
  // 对外 API
  // =========================================================================
  function setScene(scene) {
    const resolved = scene === 'night' ? 'night' : 'day';
    if (state.scene === resolved && state.activeTrack === resolved) return;
    switchTrackSmoothly(resolved);
  }

  function toggleMute() {
    state.muted = !state.muted;
    saveMutedPref();
    if (!state.muted) {
      unlockAudio();
      if (state.ctx && state.masterGain) {
        const now = state.ctx.currentTime;
        state.masterGain.gain.cancelScheduledValues(now);
        state.masterGain.gain.setValueAtTime(state.masterGain.gain.value, now);
        state.masterGain.gain.linearRampToValueAtTime(1, now + 0.4);
      }
      playSoftClick();
    } else if (state.ctx && state.masterGain) {
      const now = state.ctx.currentTime;
      state.masterGain.gain.cancelScheduledValues(now);
      state.masterGain.gain.setValueAtTime(state.masterGain.gain.value, now);
      state.masterGain.gain.linearRampToValueAtTime(0, now + 0.25);
    }
    if (typeof state.onStateChange === 'function') state.onStateChange(state.muted);
    return state.muted;
  }

  function init(initialScene, onStateChange) {
    if (state.initialized) return;
    state.initialized = true;
    state.scene = initialScene === 'night' ? 'night' : 'day';
    state.activeTrack = state.scene;
    state.muted = loadMutedPref();
    state.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;

    const onFirstGesture = () => {
      document.removeEventListener('pointerdown', onFirstGesture, true);
      document.removeEventListener('keydown', onFirstGesture, true);
      if (!state.muted) unlockAudio();
    };
    document.addEventListener('pointerdown', onFirstGesture, true);
    document.addEventListener('keydown', onFirstGesture, true);

    document.addEventListener('visibilitychange', () => {
      if (!state.ctx) return;
      try {
        if (document.hidden) {
          stopScheduler();
          state.ctx.suspend().catch(() => {});
        } else if (state.unlocked) {
          state.ctx.resume().then(() => {
            state.nextBarTime = Math.max(state.nextBarTime, state.ctx.currentTime + 0.08);
            startScheduler();
          }).catch(() => {});
        }
      } catch (err) { /* ignore */ }
    });

    if (state.onStateChange) state.onStateChange(state.muted);
  }

  window.BouquetAudio = {
    init,
    setScene,
    toggleMute,
    isMuted: () => state.muted,
    playPick,
    playCommit,
    playNote,
    playSoftClick,
    playToggleScene,
    getDebugState: () => ({
      initialized: state.initialized,
      unlocked: state.unlocked,
      muted: state.muted,
      scene: state.scene,
      activeTrack: state.activeTrack,
      sfxCount: state.sfxCount,
      ctxState: state.ctx ? state.ctx.state : 'uncreated',
    }),
  };
})();
