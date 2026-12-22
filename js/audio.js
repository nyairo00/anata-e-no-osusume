// 音: 通知音・選んだときの短い音・だんだん大きくなる低い音・最後の環境音。
// 音源ファイル（assets/sounds/chime.mp3, ambient.mp3）があれば、それを使う。
// 無ければ、Web Audio で合成した音で代用する。
// iPhoneの消音スイッチが入っていても鳴るように、audioSession を「再生」にし、
// 対応していない古いiOSでは、無音の <audio> をループ再生しておく。

import { WHITE_START, WHITE_SECONDS } from './timeline.js';

/** 全体の音量（0〜1）。白くなり始めで最大、白くなる4秒で0、以後は無音。 */
export function masterAt(t) {
  if (t <= WHITE_START) return 0.3 + 0.7 * Math.max(0, t) / WHITE_START;
  if (t >= WHITE_START + WHITE_SECONDS) return 0;
  return 1 - (t - WHITE_START) / WHITE_SECONDS;
}

const SOUND_FILES = { chime: 'assets/sounds/chime.mp3', ambient: 'assets/sounds/ambient.mp3' };

/** 0.5秒の無音のWAV（消音スイッチ対策用） */
function silentWavUrl() {
  const rate = 8000, n = rate / 2, buf = new ArrayBuffer(44 + n), d = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); d.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate, true); d.setUint16(32, 1, true); d.setUint16(34, 8, true);
  w(36, 'data'); d.setUint32(40, n, true);
  for (let i = 0; i < n; i++) d.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

export function createAudio() {
  let ac = null, master = null, fx = null, amb = null;
  let drone = null, ambNodes = null, crowTimer = 0, silentEl = null, lastBlip = 0;
  const buffers = {};

  async function loadFile(name) {
    try {
      const r = await fetch(SOUND_FILES[name]);
      if (!r.ok) return;
      buffers[name] = await ac.decodeAudioData(await r.arrayBuffer());
    } catch { /* 無ければ合成音 */ }
  }

  function playBuffer(buf, dest, { loop = false } = {}) {
    const s = ac.createBufferSource();
    s.buffer = buf; s.loop = loop; s.connect(dest); s.start();
    return s;
  }

  function tone(freq, start, dur, { type = 'sine', gain = 0.3, dest = master, glide = 1 } = {}) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    if (glide !== 1) o.frequency.exponentialRampToValueAtTime(freq * glide, start + dur * 0.6);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g); g.connect(dest);
    o.start(start); o.stop(start + dur + 0.05);
  }

  function noiseBuffer(seconds) {
    const len = Math.floor(ac.sampleRate * seconds), b = ac.createBuffer(1, len, ac.sampleRate), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; } // ブラウンノイズ
    return b;
  }

  function crow() {
    if (!ac || !ambNodes) return;
    const n = 2 + Math.floor(Math.random() * 2);
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 2.5;
    const pan = ac.createStereoPanner?.() ?? ac.createGain();
    if (pan.pan) pan.pan.value = Math.random() * 1.4 - 0.7;
    bp.connect(pan); pan.connect(amb);
    for (let i = 0; i < n; i++) tone(620 + Math.random() * 60, ac.currentTime + i * 0.42, 0.32, { type: 'sawtooth', gain: 0.05, dest: bp, glide: 0.78 });
    crowTimer = setTimeout(crow, 5000 + Math.random() * 6000);
  }

  return {
    /** 必ず、ボタン操作の中で呼ぶ。 */
    unlock() {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
      if (!ac) {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AC) return Promise.resolve();
        ac = new AC();
        master = ac.createGain(); master.gain.value = 0.3; master.connect(ac.destination);
        fx = ac.createGain(); fx.gain.value = 0.8; fx.connect(ac.destination);       // 通知音（全体の音量に左右されない）
        amb = ac.createGain(); amb.gain.value = 0; amb.connect(ac.destination);      // 環境音
      }
      ac.resume?.().catch(() => {});
      if (!navigator.audioSession && !silentEl) {
        silentEl = new Audio(silentWavUrl());
        silentEl.loop = true; silentEl.setAttribute('playsinline', '');
        silentEl.play().catch(() => {});
      }
      return Promise.all([loadFile('chime'), loadFile('ambient')]).then(() => {});
    },

    /** 通知音を1回 */
    chime() {
      if (!ac) return;
      if (buffers.chime) { playBuffer(buffers.chime, fx); return; }
      const t = ac.currentTime + 0.02;
      tone(1318.5, t, 0.5, { gain: 0.32, dest: fx });
      tone(1760, t + 0.16, 0.7, { gain: 0.28, dest: fx });
    },

    /** 選んだ・払ったときの短い音 */
    blip(pitch = 880) {
      if (!ac) return;
      const now = performance.now();
      if (now - lastBlip < 45) return;
      lastBlip = now;
      tone(pitch, ac.currentTime, 0.17, { type: pitch > 1000 ? 'sine' : 'triangle', gain: 0.25, glide: 1.5 });
    },

    /** 情報が増えるにつれて大きくなる、低い持続音 */
    drone(on) {
      if (!ac) return;
      if (on && !drone) {
        const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
        const g = ac.createGain(); g.gain.value = 0.0001; g.gain.exponentialRampToValueAtTime(0.12, ac.currentTime + 3);
        const os = [110, 110.7, 164.8].map((f) => { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(); return o; });
        lp.connect(g); g.connect(master);
        drone = { os, g, lp };
      } else if (!on && drone) {
        const d = drone; drone = null;
        d.g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.2);
        setTimeout(() => d.os.forEach((o) => o.stop()), 1200);
      }
    },

    /** 最後の環境音（夕方の風とカラス）。静かに流す。 */
    ambient(on) {
      if (!ac) return;
      if (on && !ambNodes) {
        ambNodes = [];
        if (buffers.ambient) {
          ambNodes.push(playBuffer(buffers.ambient, amb, { loop: true }));
        } else {
          const src = ac.createBufferSource(); src.buffer = noiseBuffer(4); src.loop = true;
          const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
          const wob = ac.createGain(); wob.gain.value = 0.6;
          const lfo = ac.createOscillator(); lfo.frequency.value = 0.13;
          const depth = ac.createGain(); depth.gain.value = 0.35;
          lfo.connect(depth); depth.connect(wob.gain);
          src.connect(lp); lp.connect(wob); wob.connect(amb);
          src.start(); lfo.start();
          ambNodes.push(src, lfo);
          crowTimer = setTimeout(crow, 2500);
        }
        amb.gain.cancelScheduledValues(ac.currentTime);
        amb.gain.setValueAtTime(amb.gain.value, ac.currentTime);
        amb.gain.linearRampToValueAtTime(0.5, ac.currentTime + 3);
      } else if (!on && ambNodes) {
        const nodes = ambNodes; ambNodes = null;
        clearTimeout(crowTimer);
        amb.gain.setTargetAtTime(0, ac.currentTime, 0.3);
        setTimeout(() => nodes.forEach((n) => { try { n.stop(); } catch {} }), 1500);
      }
    },

    /** 全体の音量（通知音と環境音は別） */
    setMaster(v) {
      if (!ac) return;
      master.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), ac.currentTime, 0.08);
    },

    /** タブが隠れたときなどに止める・戻す */
    mute(on) {
      if (!ac) return;
      if (on) ac.suspend?.().catch(() => {}); else ac.resume?.().catch(() => {});
    },

    /** やめる: すべての音を止める */
    stopAll() {
      this.drone(false); this.ambient(false);
      if (ac) master.gain.setTargetAtTime(0, ac.currentTime, 0.05);
    },
  };
}
