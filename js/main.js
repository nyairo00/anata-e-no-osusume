// 画面遷移と時間の進行。他のモジュールをつなぐだけ。
import { isDesktop, requestPermissions } from './gate.js';
import { onQuit, quit, createClock, keepAwake } from './lifecycle.js';
import { FaceDownDetector } from './facedown.js';
import { mountNotify } from './notify.js';
import { createView, wrapAngle } from './view.js';
import { dirToScreen, halfFovX } from './projection.js';
import { createHeadTracker, preloadFaceModel, amplify } from './headpose.js';
import { CardField } from './cards.js';
import { Stats, resultCopy } from './stats.js';
import { chapterAt, spawnInterval, autoInterval, WHITE_START, WHITE_SECONDS } from './timeline.js';
import { createAudio, masterAt } from './audio.js';
import { IMAGES } from './images.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['gate', 'notify', 'stage', 'white', 'ending', 'result', 'desktop'];
const WITH_QUIT = new Set(['notify', 'stage', 'white', 'ending']);

/** 画面を切り替える。stage は notify・white・ending の下にも残す。 */
export function show(screen) {
  const keepStage = screen === 'notify' || screen === 'white';
  for (const s of SCREENS) {
    const el = $(s);
    if (!el) continue;
    el.hidden = !(s === screen || (s === 'stage' && keepStage) || (s === 'white' && screen === 'ending'));
  }
  $('quit').hidden = !WITH_QUIT.has(screen);
  document.body.dataset.screen = screen;
}

function hideToast() { clearTimeout(toast._t); $('toast').hidden = true; }

function toast(msg, ms = 4000) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

function initDesktop() {
  $('qr-url').textContent = location.href.split('#')[0];
  const img = $('qr-img');
  img.addEventListener('load', () => { img.hidden = false; $('qr-url').hidden = true; });
  img.addEventListener('error', () => img.remove());
  if (img.complete && img.naturalWidth) img.dispatchEvent(new Event('load'));
  show('desktop');
}

function initGate() {
  const agree = $('agree'), start = $('start');
  agree.addEventListener('change', () => { start.disabled = !agree.checked; });
  start.addEventListener('click', async () => {
    start.disabled = true;
    sfx.unlock(); // 音はボタン操作の中で準備する（iPhone必須）
    $('gate-msg').textContent = '許可を確認しています…';
    const perm = await requestPermissions();
    $('gate-msg').textContent = '';
    start.disabled = !agree.checked;
    if (!perm.camera) {
      // カメラなし → 2D版へ。その旨は2D版の側でも表示する。
      $('gate-msg').textContent = 'カメラが使えないため、カメラなしの「2D版」に切り替えます。';
      setTimeout(() => location.assign('2d/?nocam=1'), 1600);
      return;
    }
    onPermitted(perm);
  });
  show('gate');
}

// ── 体験の進行 ──
const clock = createClock();
clock.pause();                 // 通知をタップするまで、時間を数えない
let session = null;            // { perm, stream, notify }

// カメラを開く処理の「持ち主」。開いている途中で、やめる・やり直し・別の開き直しが起きたら、
// 古い処理の結果は使わずに、すぐ止める（カメラが点いたまま残らないように）。
let camGen = 0;
const claimCamera = () => ++camGen;
const stillMine = (gen) => gen === camGen && !!session;

function attachStream(stream, { mirror = false } = {}) {
  const v = $('cam');
  v.srcObject = stream;
  v.classList.toggle('mirror', mirror);
  v.play?.().catch(() => {});
}

function stopStream(stream) { stream?.getTracks().forEach((t) => t.stop()); }

function onPermitted(perm) {
  session = { perm, stream: perm.stream };
  beginNotify();
}

/** 通知ダイアログ。ぼかした景色の上に出し、「チェックする」で第1章へ。 */
function beginNotify() {
  clock.pause(); clock.jump(0);
  attachStream(session.stream);
  $('stage').classList.add('blur');
  session.notify?.cancel(); // 前回のダイアログのボタン処理を外す
  show('notify');
  session.notify = mountNotify({
    root: $('notify'), dialog: $('notify').querySelector('.dialog'),
    closeBtn: $('n-close'), checkBtn: $('n-check'),
    onShow: () => sfx.chime(),
    onAccepted: startStory,
  });
}

// 背面カメラの縦の画角（ラジアン）。実機で、景色とUIの動きが合うように調整する。
const FOV_Y = 1.05;
const vp = () => ({ w: innerWidth, h: innerHeight, fovY: FOV_Y });

let run = null; // 体験1回分の状態

function hint(text, ms = 0) {
  const h = $('hint');
  h.textContent = text;
  h.classList.toggle('on', !!text);
  clearTimeout(hint._t);
  if (text && ms) hint._t = setTimeout(() => h.classList.remove('on'), ms);
}

function startStory() {
  $('stage').classList.remove('blur');
  show('stage');
  const stats = new Stats();
  const view = createView({ fovY: FOV_Y });
  const field = new CardField($('field'), {
    images: IMAGES, cap: 64, vp,
    onPick: (kind) => { stats.add(kind); $('pt').textContent = `+${stats.points()} pt`; sfx.blip(kind === 'auto' ? 660 : 1175); vibrate(kind === 'auto' ? 18 : 10); },
    onDismiss: () => { stats.add('dismissed'); sfx.blip(520); },
  });
  run = { stats, view, field, raf: 0, last: 0, nextSpawn: 0.4, chapter: null, timers: [] };
  $('pt').textContent = '+0 pt';
  startLooking();
  clock.jump(0); clock.resume();
  run.raf = requestAnimationFrame(loop);
  sfx.setMaster(masterAt(0));
  sfx.drone(true);
  preloadFaceModel(); // 第2章の顔の解析を、第1章の間に読み込んでおく
}

/** 傾きセンサーで見回す。届かなければ、なぞって見回す。 */
function startLooking() {
  const { view } = run;
  if (session.perm.motion === 'granted') {
    view.start('sensor');
    run.timers.push(setTimeout(() => {
      if (run && !run.view.alive()) useDrag();
    }, 1500));
  } else {
    useDrag();
  }
}
function useDrag() {
  run.view.start('drag');
  run.dragMode = true;
  toast('画面をなぞって、周りを見回せます', 5000);
}

function enterChapter(ch) {
  run.chapter = ch;
  const { field } = run;
  if (ch === 'c1') {
    field.set({ ttl: 5.2, badgeRate: 0, size: 1 });
    hint('浮かんだUIを、中央の円に入れてタップで「選ぶ」。指ではじくと「払う」。', 9000);
  } else if (ch === 'c2') {
    setupFront();
  } else if (ch === 'c3') {
    if (!run.c2base) setupFront();
    field.set({ ttl: Infinity, keepPicked: true, badgeRate: 0.5, size: 1.1, interrupt: true, wide: 0 });
    run.nextAuto = Math.min(run.nextAuto, 86);
    hint('');
    $('choice').classList.add('on');
  } else if (ch === 'white') {
    if (!run.c2base) setupFront();
    hint('');
    $('reticle').classList.add('off');
    const w = $('white');
    w.style.opacity = '0';
    show('white');
  }
}

/** 第2章のはじめ: カードを入れ替え、前面カメラへ */
function setupFront() {
  const { field } = run;
  hideToast();
  field.clear();
  field.set({ ttl: 4.2, badgeRate: 0.45, size: 1, interrupt: true, wide: 0 });
  run.c2base = { ...run.view.get() };
  run.prevGaze = { yaw: 0, pitch: 0 };
  run.nextAuto = 50; run.nextArrow = 46;
  switchToFront();
}

// 顔の向きの符号。前面カメラは左右反転して映すので、体験者が右を向く → 画面の右。
// 実機で逆に感じたら、ここの符号を入れ替える（docs/device-checklist.md）。
const HEAD_YAW_SIGN = -1, HEAD_PITCH_SIGN = -1;
const HEAD_GAIN = { yaw: 5, pitch: 5 };  // 小さな首振りを大きく
const TILT_GAIN = { yaw: 2.5, pitch: 2.5 };

/** 第1章 → 第2章: 背面カメラを止めてから、前面カメラを開く。切り替えの間は、直前の景色をぼかして残す。 */
async function switchToFront() {
  const v = $('cam'), cv = $('freeze');
  try {
    cv.width = v.videoWidth || 360; cv.height = v.videoHeight || 640;
    cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
  } catch { /* 映像がまだ無いときは、背景画像のまま */ }
  cv.classList.add('on');
  run.timers.push(setTimeout(() => cv.classList.remove('on'), 4000)); // 開くのが遅くても、ぼかしは残さない
  stopStream(session.stream); session.stream = null;
  const gen = claimCamera(), myRun = run;
  const tr = await createHeadTracker({ video: v });
  if (!stillMine(gen) || run !== myRun) { tr.stop(); return; }
  run.head = tr;
  if (tr.stream) {
    run.hadFront = true;
    session.stream = tr.stream;
    attachStream(tr.stream, { mirror: true });
    v.addEventListener('playing', () => cv.classList.remove('on'), { once: true });
    hint('顔を、ゆっくり左右に向けてみてください。', 7000);
  } else {
    v.srcObject = null;
    cv.classList.remove('on');
    tiltHint();
  }
}

/** 顔ではなく傾きで動いていることを伝える（1回だけ） */
function tiltHint() {
  if (run.saidTilt) return;
  run.saidTilt = true;
  hint('スマホを、ゆっくり左右に傾けてみてください。', 7000);
}

/** 第2章以降の「視線」。顔の向き → だめなら傾き。画面上の方向として返す（view は常に正面）。 */
function gazeDir() {
  const v = vp();
  const hx = halfFovX(v) * 0.85, hy = v.fovY / 2 * 0.85;
  const h = run.head?.read() ?? null;
  let g;
  if (h) {
    g = amplify({ yaw: HEAD_YAW_SIGN * h.yaw, pitch: HEAD_PITCH_SIGN * h.pitch }, HEAD_GAIN, 1);
    run.mode = 'face';
    run.tiltSince = null;
  } else {
    const look = run.view.get();
    g = amplify({ yaw: wrapAngle(look.yaw - run.c2base.yaw), pitch: look.pitch - run.c2base.pitch }, TILT_GAIN, 1);
    run.mode = 'tilt';
    // 顔が取れない状態が続いたら（モデルが読めない・重い・顔が映らない）、傾けるよう案内する
    run.tiltSince ??= clock.now();
    if (clock.now() - run.tiltSince > 2.5) tiltHint();
  }
  return { yaw: g.yaw * hx, pitch: g.pitch * hy };
}

const FRONT = { yaw: 0, pitch: 0 };

function loop(now) {
  if (!run) return;
  run.raf = requestAnimationFrame(loop);
  const t = clock.now();
  const dt = run.last ? Math.min(0.1, (now - run.last) / 1000) : 0;
  run.last = now;
  const ch = chapterAt(t);
  if (ch !== run.chapter) enterChapter(ch);
  const look = run.view.get();
  if (ch === 'c1') {
    if (t >= run.nextSpawn) {
      // 最初の1枚は照準のすぐそばに出して、何をすればいいか分かるようにする
      run.field.spawn(run.field.count() === 0 && t < 8 ? { yaw: look.yaw + 0.05, pitch: look.pitch - 0.03 } : null);
      run.nextSpawn = t + spawnInterval(t);
    }
    if (t > 15) run.field.set({ badgeRate: 0.25 });
    if (t > 26 && !run.saidMore) { run.saidMore = true; hint('もっと、新しいものは？', 4000); }
  }
  sfx.setMaster(masterAt(t));
  if (ch === 'white') {
    // ゆっくり白くなる（約4秒、点滅しない）。時計で動かすので、一時停止にも従う。
    $('white').style.opacity = String(Math.min(1, (t - WHITE_START) / WHITE_SECONDS));
    if (t >= WHITE_START + WHITE_SECONDS && !run.whiteDone) { run.whiteDone = true; afterWhite(); }
    if (run.ending) endingTick(t);
    return;
  }
  if (ch === 'c2' || ch === 'c3') {
    const gaze = gazeDir();
    // 視線の動きの少し先に、先回りして出す
    const lead = { yaw: gaze.yaw + (gaze.yaw - run.prevGaze.yaw) * 8, pitch: gaze.pitch + (gaze.pitch - run.prevGaze.pitch) * 8 };
    run.prevGaze = gaze;
    const v = vp();
    const gp = dirToScreen(gaze, FRONT, v);
    $('reticle').style.transform = `translate(${gp.x - v.w / 2}px,${gp.y - v.h / 2}px)`;
    if (t >= run.nextSpawn) {
      if (ch === 'c3' && Math.random() < 0.55) {
        // 画面のあちこちを埋めていく
        const hx = halfFovX(v), hy = v.fovY / 2;
        run.field.spawnAhead({ yaw: (Math.random() * 2 - 1) * hx, pitch: (Math.random() * 2 - 1) * hy });
      } else if (Math.random() < 0.7) run.field.spawnAhead(lead);
      else run.field.spawn(null);
      sfx.blip(ch === 'c3' ? 494 : 880);
      run.nextSpawn = t + spawnInterval(t);
    }
    if (t >= run.nextArrow) {
      const lp = dirToScreen(lead, FRONT, v);
      run.field.nextArrow(Math.max(60, Math.min(v.w - 60, lp.x + 30)), Math.max(120, Math.min(v.h - 120, lp.y + 90)));
      run.nextArrow = t + 4.5;
    }
    if (t >= run.nextAuto) { run.field.autoPick(gaze); run.nextAuto = t + autoInterval(t); }
    run.field.update(dt, FRONT, t, gp);
    return;
  }
  run.field.update(dt, look, t);
}

/** 白くなりきった: カメラを止める（最後の選択は Task 7） */
function afterWhite() {
  run.head?.stop(); run.head = null;
  stopStream(session?.stream); if (session) session.stream = null;
  $('cam').srcObject = null;
  run.field.clear();
  $('choice').classList.remove('on');
  sfx.drone(false);
  beginEnding();
}

// ── 最後の選択 ──
const BANNER_AFTER = 25; // 伏せないまま、この秒数がたつと通知が届く
const DIM_SECONDS = 20;  // 白い画面が、この秒数をかけて暗くなる

function beginEnding() {
  const e = {
    start: clock.now(), det: new FaceDownDetector(), downAt: null, bannerShown: false, gotSensor: false, manual: false,
    wake: null, onOrient: null, done: false,
  };
  run.ending = e;
  hideToast();
  $('ask').textContent = 'スマホを伏せてください';
  $('ask-sub').textContent = '';
  $('dim').style.opacity = '0';
  $('ending').classList.remove('dark');
  $('banner').hidden = true;
  $('down-manual').hidden = true;
  show('ending');
  keepAwake().then((w) => { if (run?.ending === e) e.wake = w; else w.release(); });
  e.onOrient = (ev) => {
    if (ev.beta == null) return;
    e.gotSensor = true;
    $('down-manual').hidden = true;
    onFaceState(e.det.update(ev.beta, ev.gamma ?? 0, performance.now()));
  };
  window.addEventListener('deviceorientation', e.onOrient);
  // 傾きが届かない端末: ボタンで「伏せた」を伝えてもらう
  run.timers.push(setTimeout(() => {
    if (run?.ending === e && !e.gotSensor) {
      $('ask-sub').textContent = '傾きセンサーが使えないため、伏せたら下のボタンを押してください。';
      $('down-manual').hidden = false;
    }
  }, 1500));
}

function onFaceState(r) {
  const e = run?.ending;
  if (!e || e.done) return;
  if (r.state === 'down' && e.downAt === null) {
    e.downAt = clock.now();
    $('banner').hidden = true;
    sfx.ambient(true);
    $('ask-sub').textContent = '♪ 夕方の風の音が流れています。好きなだけ、目の前を見てください。';
  } else if (r.state === 'lifted') {
    finish('down', (e.downAt - e.start) * 1000, r.downMs);
  }
}

$('down-manual').addEventListener('click', () => {
  const e = run?.ending;
  if (!e || e.manual) return;
  e.manual = true;
  e.downAt = clock.now();
  e.downReal = performance.now();
  $('down-manual').hidden = true;
  $('banner').hidden = true;
  sfx.ambient(true);
  $('ask').textContent = '';
  $('ask-sub').textContent = '♪ 夕方の風の音が流れています。戻るときは、画面をタップしてください。';
  // 次のタップで「持ち上げた」
  setTimeout(() => $('ending').addEventListener('pointerdown', () => {
    if (run?.ending === e && !e.done) finish('down', (e.downAt - e.start) * 1000, performance.now() - e.downReal);
  }, { once: true }), 300);
});

$('banner').addEventListener('click', () => {
  const e = run?.ending;
  if (!e || e.done) return;
  finish('looked', (clock.now() - e.start) * 1000, 0);
});

function endingTick(t) {
  const e = run.ending;
  const k = Math.min(1, (t - e.start) / DIM_SECONDS);
  $('dim').style.opacity = String(0.88 * k);
  $('ending').classList.toggle('dark', k > 0.5);
  const waiting = e.downAt === null && !e.manual && e.det.state !== 'holding';
  if (!e.bannerShown && waiting && t - e.start >= BANNER_AFTER) {
    e.bannerShown = true;
    $('banner').hidden = false;
    sfx.chime();
    vibrate(30);
  }
}

/** 結果を出す。判定や点数はつけない。 */
function finish(outcome, waitMs, downMs) {
  const e = run.ending;
  e.done = true;
  const r = run.stats.toResult(outcome, waitMs, downMs);
  const copy = resultCopy(outcome);
  $('r-head').textContent = copy.headline;
  $('r-q').textContent = copy.question;
  $('s-chosen').textContent = r.chosen;
  $('s-auto').textContent = r.auto;
  $('s-dismissed').textContent = r.dismissed;
  if (outcome === 'down') {
    $('s-wait').textContent = `${r.waitSec}秒`;
    $('s-wait-k').textContent = '伏せるまでの時間';
    $('s-down').textContent = `${r.downSec}秒`;
    $('s-down-box').hidden = false;
    $('s-wait').parentElement.classList.add('half');
  } else {
    $('s-wait').parentElement.classList.remove('half');
    $('s-wait').textContent = '見た';
    $('s-wait-k').textContent = `${r.waitSec}秒後に、届いたおすすめを`;
    $('s-down-box').hidden = true;
  }
  stopRun();
  if (session) { stopStream(session.stream); session.stream = null; }
  show('result');
}

function stopRun() {
  if (!run) return;
  if (run.ending) {
    window.removeEventListener('deviceorientation', run.ending.onOrient);
    run.ending.wake?.release();
    run.ending.done = true;
  }
  cancelAnimationFrame(run.raf);
  run.timers.forEach(clearTimeout);
  run.view.stop();
  run.head?.stop();
  run.field.clear();
  $('freeze').classList.remove('on');
  $('reticle').style.transform = '';
  $('reticle').classList.remove('off');
  $('choice').classList.remove('on');
  $('white').style.opacity = '0';
  sfx.stopAll();
  hint('');
  run = null;
}

function vibrate(ms) { try { navigator.vibrate?.(ms); } catch {} }

const sfx = createAudio();

// ── タブが隠れた・画面が消えた・電話が来た: 時間を止め、戻ったら続きから ──
const ended = (stream) => !stream || stream.getTracks().every((t) => t.readyState === 'ended');
const backCamera = () => navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }).catch(() => null);

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') {
    if (run) clock.pause();
    sfx.mute(true);
    return;
  }
  sfx.mute(false);
  if (run) clock.resume(); // カメラを待たずに続ける（その間は傾きで動く）
  if (!session) return;
  // iPhoneでは、隠れている間にカメラが止まることがある → 開き直す
  const ch = run?.chapter;
  const needBack = (!run && document.body.dataset.screen === 'notify') || (run && (!ch || ch === 'c1'));
  if (needBack && ended(session.stream)) {
    const gen = claimCamera();
    const s = await backCamera();
    if (!stillMine(gen)) { stopStream(s); return; }
    if (s) { session.stream = s; attachStream(s); }
  } else if ((ch === 'c2' || ch === 'c3') && run.hadFront && run.head && ended(session.stream)) {
    // 前面カメラが一度は使えていたときだけ（使えない端末で、許可を何度も聞かない）
    const gen = claimCamera(), myRun = run;
    run.head.stop(); run.head = null;
    const tr = await createHeadTracker({ video: $('cam') });
    if (!stillMine(gen) || run !== myRun) { tr.stop(); return; }
    run.head = tr;
    if (tr.stream) { session.stream = tr.stream; attachStream(tr.stream, { mirror: true }); }
  }
});

// もう一度: 入口と許可を飛ばして、通知ダイアログから
$('again').addEventListener('click', async () => {
  sfx.unlock();
  const btn = $('again');
  btn.disabled = true;
  const gen = claimCamera();
  const stream = await backCamera();
  btn.disabled = false;
  if (gen !== camGen) { stopStream(stream); return; }
  if (!stream) { show('gate'); return; }
  session = { ...(session ?? {}), perm: session?.perm ?? { motion: 'unsupported', camera: true }, stream };
  beginNotify();
});

onQuit(() => {
  claimCamera(); // 開いている途中のカメラは、届いた時点で止める
  stopRun();
  if (session) { session.notify?.cancel(); stopStream(session.stream); session = null; }
  clock.pause(); clock.jump(0);
  hideToast();
  $('stage').classList.remove('blur');
  $('cam').srcObject = null;
  show('gate');
});

// 確認用（e2eテスト・作者の確認）
window.__t = () => clock.now();
window.__jump = (s) => clock.jump(s);
window.__view = () => run?.view.get() ?? null;
window.__mode = () => run?.mode ?? null;
$('quit').addEventListener('click', () => quit());

if (isDesktop(navigator.userAgent, navigator.maxTouchPoints || 0) && !new URLSearchParams(location.search).has('phone')) {
  initDesktop();
} else {
  initGate();
}

export { toast };
