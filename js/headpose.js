// 顔の向き（前面カメラ + MediaPipe Face Landmarker）。
// 映像と解析は、この端末の中だけで行う。外へは何も送らない。
// （ライブラリ本体とモデルのファイルを、CDNから読み込むだけ）

// 2026-12 時点の最新版。jsDelivr と Google のモデル置き場で、存在を確認済み。
const MP_VERSION = '1.5.0';
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MP_BUNDLE = `${MP_BASE}/vision_bundle.mjs`;
const MP_WASM = `${MP_BASE}/wasm`;
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const LOST_MS = 2000;     // 顔が見えなくなってから、これを超えたら null
const DETECT_EVERY_MS = 50; // 解析は 1秒に約20回まで
const HEAVY_MS = 90;      // 1回の解析がこれより遅い端末では、解析をやめる（傾きだけに切り替え）

/**
 * 顔の変換行列（4x4）から、顔の左右・上下の向きを求める。
 * 並びは列優先を想定するが、平行移動の位置から行優先も見分ける。
 * yaw: Y軸まわり（正 = 行列の右回り）、pitch: X軸まわり。ラジアン。
 */
export function matrixToYawPitch(m) {
  const colMajor = Math.abs(m[12]) + Math.abs(m[13]) + Math.abs(m[14]) >= Math.abs(m[3]) + Math.abs(m[7]) + Math.abs(m[11]);
  const at = (r, c) => (colMajor ? m[c * 4 + r] : m[r * 4 + c]);
  // 3列目（顔の正面の向き）を正規化して使う（拡大縮小が入っていても同じ角度に）
  let x = at(0, 2), y = at(1, 2), z = at(2, 2);
  const n = Math.hypot(x, y, z) || 1;
  x /= n; y /= n; z /= n;
  return { yaw: Math.atan2(x, z), pitch: Math.asin(Math.max(-1, Math.min(1, -y))) };
}

/** 小さな首振りを大きくする。±max で止める。 */
export function amplify(a, gain, max) {
  const c = (v) => Math.max(-max, Math.min(max, v));
  return { yaw: c(a.yaw * gain.yaw), pitch: c(a.pitch * gain.pitch) };
}

let landmarkerPromise = null;

/** モデルを先読みする（第1章の間に呼ぶ）。失敗しても null を返すだけ。 */
export function preloadFaceModel() {
  landmarkerPromise ??= (async () => {
    const vision = await import(/* @vite-ignore */ MP_BUNDLE);
    const files = await vision.FilesetResolver.forVisionTasks(MP_WASM);
    const make = (delegate) => vision.FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: FACE_MODEL, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFacialTransformationMatrixes: true,
    });
    try { return await make('GPU'); } catch { return await make('CPU'); }
  })().catch((e) => { console.warn('face model unavailable', e); return null; });
  return landmarkerPromise;
}

/**
 * 前面カメラを開き、顔の向きを読み続ける。
 * read(): 最初の約0.6秒の向きを正面として、そこからのずれ。顔が2秒見えないと null。
 * 失敗・拒否・重い端末でも例外は出さず、read() が null を返し続ける。
 * @param {{video: HTMLVideoElement}} opts 映像を流す要素（画面にも映す）
 */
export async function createHeadTracker({ video }) {
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
  } catch { stream = null; }

  let stopped = false, lastSeen = -Infinity, cur = null, base = null, calib = [], heavy = false;
  let lastTs = 0, slow = 0, frames = 0, handle = 0;

  async function run() {
    const lm = await preloadFaceModel();
    if (!lm || stopped || !stream) return;
    const step = () => {
      if (stopped || heavy) return;
      const now = performance.now();
      if (video.readyState >= 2 && now - lastTs >= DETECT_EVERY_MS) {
        lastTs = now;
        try {
          const t0 = performance.now();
          const res = lm.detectForVideo(video, now);
          const cost = performance.now() - t0;
          frames++;
          if (cost > HEAVY_MS) slow++;
          if (frames >= 20 && slow / frames > 0.5) heavy = true;
          const mat = res?.facialTransformationMatrixes?.[0]?.data;
          if (mat && mat.length >= 16) {
            const a = matrixToYawPitch(mat);
            if (!base) {
              calib.push(a);
              if (calib.length >= 12) base = { yaw: calib.reduce((s, v) => s + v.yaw, 0) / calib.length, pitch: calib.reduce((s, v) => s + v.pitch, 0) / calib.length };
            }
            if (base) {
              const want = { yaw: a.yaw - base.yaw, pitch: a.pitch - base.pitch };
              cur = cur ? { yaw: cur.yaw + (want.yaw - cur.yaw) * 0.5, pitch: cur.pitch + (want.pitch - cur.pitch) * 0.5 } : want;
              lastSeen = now;
            }
          }
        } catch { heavy = true; }
      }
      handle = requestAnimationFrame(step);
    };
    handle = requestAnimationFrame(step);
  }
  run();

  return {
    stream,
    read() {
      if (!cur || heavy || performance.now() - lastSeen > LOST_MS) return null;
      return cur;
    },
    /** 顔の解析が使えるか（読み込み済みで、重すぎない） */
    status() { return !stream ? 'no-camera' : heavy ? 'heavy' : cur ? 'tracking' : 'searching'; },
    stop() {
      stopped = true;
      cancelAnimationFrame(handle);
      stream?.getTracks().forEach((t) => t.stop());
    },
  };
}
