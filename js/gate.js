// 入口: PC判定と、カメラ・傾きの許可の取得。

/** PCかどうか。iPadOS（Mac風UA + タッチ）はスマホ扱い。 */
export function isDesktop(ua, maxTouchPoints) {
  if (/iPhone|iPad|iPod|Android|Mobile/i.test(ua)) return false;
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return false;
  return true;
}

/**
 * 許可を求める。必ずボタン操作の中から呼ぶ（iOS必須）。
 * 拒否・例外は値で返し、投げない。
 */
export async function requestPermissions() {
  let motion = 'unsupported';
  const DO = globalThis.DeviceOrientationEvent;
  if (DO) {
    if (typeof DO.requestPermission === 'function') {
      try { motion = (await DO.requestPermission()) === 'granted' ? 'granted' : 'denied'; }
      catch { motion = 'denied'; }
    } else {
      motion = 'granted';
    }
  }
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } }, audio: false,
    });
  } catch { stream = null; }
  return { camera: !!stream, motion, stream };
}
