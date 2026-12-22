// 画面遷移と時間の進行。他のモジュールをつなぐだけ。
import { isDesktop, requestPermissions } from './gate.js';
import { onQuit, quit, createClock, keepAwake } from './lifecycle.js';
import { FaceDownDetector } from './facedown.js';
import { mountNotify } from './notify.js';
import { createView, wrapAngle } from './view.js';
import { dirToScreen, halfFovX } from './projection.js';
import { CardField } from './cards.js';
import { AutoCursor } from './cursor.js';
import { Stats, resultCopy } from './stats.js';
import { chapterAt, spawnInterval, autoInterval, AUTO_START, leadChance, cardLife, wallFraction, WHITE_START, WHITE_SECONDS } from './timeline.js';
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
    setupSurround();
  } else if (ch === 'c3') {
    if (!run.surround) setupSurround();
    field.set({ ttl: Infinity, keepPicked: true, badgeRate: 0.5, size: 1.1, interrupt: true, wide: 0 });
    field.cap = 700;      // もう減らさない。壁（約300枚）が埋まり、その上にも積もる
    field.keepAll();      // 第2章から残っているカードも、消えなくなる
    run.wallSize = field.buildWall();
    hint('');
    $('choice').classList.add('on');
  } else if (ch === 'white') {
    hint('');
    $('reticle').classList.add('off');
    const w = $('white');
    w.style.opacity = '0';
    show('white');
  }
}

/**
 * 第2章のはじめ: カードを入れ替える。カメラは背面のまま（一人称視点）。
 * ここからは、見ている方向の先回りと、周り（横・後ろ）にもUIが増えていき、だんだん囲まれる。
 */
function setupSurround() {
  const { field } = run;
  hideToast();
  field.clear();
  field.cap = 120;
  field.set({ ttl: 4.2, badgeRate: 0.45, size: 1, interrupt: true, wide: 0.5 });
  run.surround = true;
  run.prevLook = { ...run.view.get() };
  run.nextArrow = clock.now() + 6;
  hint('周りを、ゆっくり見回してみてください。', 7000);
}

const rnd = (a, b) => a + Math.random() * (b - a);
/** 周りのどこか（横や後ろも含む）の方向 */
const anywhere = (look) => ({ yaw: look.yaw + rnd(-Math.PI, Math.PI), pitch: rnd(-0.6, 0.7) });

/** 出現の音。速くなっても、音が重なってうるさくならないように間引く。 */
function spawnBlip(t, hz) {
  if (t < (run.nextBlip ?? 0)) return;
  run.nextBlip = t + 0.13;
  sfx.blip(hz);
}

/** カーソルがひとりでに動き、UIを選んでいく。いまの画面座標を返す（照準もここになる）。 */
function moveCursor(t, v, ch) {
  const r = $('reticle');
  if (!run.cursor) { run.cursor = new AutoCursor(); r.classList.add('auto'); }
  // 〈あなたが選びました〉の下に隠れるカードは狙わない
  const avoid = ch === 'c3' ? { x0: 0, x1: v.w, y0: v.h * 0.46 - 90, y1: v.h * 0.46 + 90 } : null;
  const p = run.cursor.update(t, run.field, v, autoInterval(t), avoid);
  r.style.transform = `translate(${p.x - v.w / 2}px,${p.y - v.h / 2}px)`;
  return p;
}

/** 第3章: 360度の壁を、だんだん速く埋めていく。埋まったあとも、上に積もり続ける。 */
function growWall(t, look) {
  const { field } = run;
  const want = Math.ceil(run.wallSize * wallFraction(t));
  // 1フレームに出す数を抑えて、カクつかないようにする
  for (let i = 0; i < 8 && field.slots.length && run.wallSize - field.slots.length < want; i++) {
    field.addToWall(Math.random() < 0.3 ? look : null); // 見ている画面も、ほどよく埋まっていくように
    spawnBlip(t, 494);
  }
  // 目の前にも出し続ける（カーソルが選ぶものが、最後まで尽きないように）
  if (t >= (run.nextFront ?? 0)) { field.spawn(null); run.nextFront = t + 0.3; }
  if (!field.slots.length && t >= run.nextSpawn) {
    field.spawnAhead(anywhere(look));
    spawnBlip(t, 494);
    run.nextSpawn = t + spawnInterval(t);
  }
}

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
    if (t > 10) run.field.set({ badgeRate: 0.25 });
    if (t > 18 && !run.saidMore) { run.saidMore = true; hint('もっと、新しいものは？', 4000); }
  }
  sfx.setMaster(masterAt(t));
  if (ch === 'white') {
    // ゆっくり白くなる（約4秒、点滅しない）。時計で動かすので、一時停止にも従う。
    $('white').style.opacity = String(Math.min(1, (t - WHITE_START) / WHITE_SECONDS));
    if (!run.whiteDone) run.field.update(dt, look, t); // 白くなる間も、見回すと周りが動く
    if (t >= WHITE_START + WHITE_SECONDS && !run.whiteDone) { run.whiteDone = true; afterWhite(); }
    if (run.ending) endingTick(t);
    return;
  }
  if (ch === 'c2' || ch === 'c3') {
    // 見回す動きの少し先に、先回りして出す
    const lead = { yaw: look.yaw + wrapAngle(look.yaw - run.prevLook.yaw) * 8, pitch: look.pitch + (look.pitch - run.prevLook.pitch) * 8 };
    run.prevLook = { ...look };
    const v = vp();
    if (ch === 'c3') growWall(t, look);
    else if (t >= run.nextSpawn) {
      // はじめは視線の先に、終盤ほど画面のあちこちや、横・後ろにも出る。だんだん長く残る
      run.field.set({ ttl: cardLife(t) });
      if (Math.random() < leadChance(t)) run.field.spawnAhead(lead);
      else if (Math.random() < 0.5) run.field.spawn(null);
      else run.field.spawnAhead(anywhere(look));
      spawnBlip(t, 880);
      run.nextSpawn = t + spawnInterval(t);
    }
    if (t >= run.nextArrow) {
      const lp = dirToScreen(lead, look, v);
      const lx = lp.visible ? lp.x : v.w / 2, ly = lp.visible ? lp.y : v.h / 2;
      run.field.nextArrow(Math.max(60, Math.min(v.w - 60, lx + 30)), Math.max(120, Math.min(v.h - 120, ly + 90)));
      run.nextArrow = t + 3.5;
    }
    if (t >= AUTO_START) {
      run.field.update(dt, look, t, moveCursor(t, v, ch));
      return;
    }
  }
  run.field.update(dt, look, t);
}

/** 白くなりきった: カメラを止める（最後の選択は Task 7） */
function afterWhite() {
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
  run.field.clear();
  $('freeze').classList.remove('on');
  $('reticle').style.transform = '';
  $('reticle').classList.remove('off', 'auto');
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
  const needBack = (!run && document.body.dataset.screen === 'notify') || (run && ch !== 'white');
  if (needBack && ended(session.stream)) {
    const gen = claimCamera();
    const s = await backCamera();
    if (!stillMine(gen)) { stopStream(s); return; }
    if (s) { session.stream = s; attachStream(s); }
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
// 壁の、まだ埋まっていないマスの数
window.__wall = () => (run?.wallSize ? run.field.slots.length : null);
// 視界の外（横・後ろ）に浮かんでいるカードの数
window.__around = () => {
  if (!run) return 0;
  const look = run.view.get(), hx = halfFovX(vp());
  return [...run.field.cards.values()].filter((c) => !c.out && Math.abs(wrapAngle(c.dir.yaw - look.yaw)) > hx).length;
};
$('quit').addEventListener('click', () => quit());

if (isDesktop(navigator.userAgent, navigator.maxTouchPoints || 0) && !new URLSearchParams(location.search).has('phone')) {
  initDesktop();
} else {
  initGate();
}

export { toast };
