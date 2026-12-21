// 見ている方向 {yaw, pitch}（ラジアン）を、傾きセンサーか、画面のなぞりから得る。

export function wrapAngle(a) {
  a = ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return a === -Math.PI ? Math.PI : a;
}

const D = Math.PI / 180;

/**
 * deviceorientation の alpha/beta/gamma（度）から、背面カメラの向きを求める。
 * 世界座標: x=東, y=北, z=上。背面カメラは端末の -z 方向を見る。
 * 背面カメラの向きは、画面の縦横の回転に左右されない（回転で変わるのは傾き＝ロールだけ）。
 */
export function orientationToYawPitch(alpha, beta, gamma) {
  const a = (alpha || 0) * D, b = (beta || 0) * D, g = (gamma || 0) * D;
  const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
  // 回転行列 R = Rz(alpha)·Rx(beta)·Ry(gamma) の3列目を反転したもの
  const fx = -(cA * sG + cG * sA * sB);
  const fy = -(sA * sG - cA * cG * sB);
  const fz = -(cB * cG);
  return { yaw: Math.atan2(fx, fy), pitch: Math.asin(Math.max(-1, Math.min(1, fz))) };
}

/**
 * 見回しの入力。
 *  sensor: 傾きセンサー。開始時の向きを yaw=0 とする。
 *  drag:   画面をなぞると見回せる（センサーがない・拒否されたとき）。
 */
export function createView({ target = globalThis.window, fovY = 1.0, getHeight = () => globalThis.innerHeight || 800 } = {}) {
  let mode = null;
  let raw = null;              // センサーの最新値
  let yaw0 = null;             // センサーの基準
  let cur = { yaw: 0, pitch: 0 };
  let dragYaw = 0, dragPitch = 0, last = null;
  let lastEventAt = 0;

  function onOrient(e) {
    if (e.alpha == null && e.beta == null) return;
    raw = orientationToYawPitch(e.alpha, e.beta, e.gamma);
    if (yaw0 === null) yaw0 = raw.yaw;
    lastEventAt = performance.now();
  }
  function onDown(e) { last = { x: e.clientX, y: e.clientY, id: e.pointerId }; }
  function onMove(e) {
    if (!last || e.pointerId !== last.id || e.target?.closest?.('.card,.nxt,button')) return;
    const k = fovY / getHeight();
    dragYaw = wrapAngle(dragYaw - (e.clientX - last.x) * k);
    dragPitch = Math.max(-1.2, Math.min(1.2, dragPitch + (e.clientY - last.y) * k));
    last = { x: e.clientX, y: e.clientY, id: e.pointerId };
  }
  function onUp() { last = null; }

  function unlisten() {
    target?.removeEventListener?.('deviceorientation', onOrient);
    target?.removeEventListener?.('pointerdown', onDown);
    target?.removeEventListener?.('pointermove', onMove);
    target?.removeEventListener?.('pointerup', onUp);
    target?.removeEventListener?.('pointercancel', onUp);
  }

  return {
    start(m) {
      unlisten();
      mode = m;
      if (m === 'sensor') {
        raw = null; yaw0 = null;
        target?.addEventListener?.('deviceorientation', onOrient);
      } else {
        dragYaw = cur.yaw; dragPitch = cur.pitch;
        target?.addEventListener?.('pointerdown', onDown);
        target?.addEventListener?.('pointermove', onMove);
        target?.addEventListener?.('pointerup', onUp);
        target?.addEventListener?.('pointercancel', onUp);
      }
    },
    mode: () => mode,
    /** センサーの値が届いているか（最後の値から ms 以内） */
    alive(ms = 1500) { return mode === 'sensor' && raw !== null && performance.now() - lastEventAt < ms; },
    /** いま見ている方向（少しならした値） */
    get() {
      let want;
      if (mode === 'sensor' && raw) want = { yaw: wrapAngle(raw.yaw - yaw0), pitch: raw.pitch };
      else if (mode === 'drag') want = { yaw: dragYaw, pitch: dragPitch };
      else want = cur;
      // 手ぶれを少しならす（角度の折り返しに注意）
      const k = mode === 'sensor' ? 0.35 : 1;
      cur = { yaw: wrapAngle(cur.yaw + wrapAngle(want.yaw - cur.yaw) * k), pitch: cur.pitch + (want.pitch - cur.pitch) * k };
      return cur;
    },
    recenter() { if (raw) yaw0 = raw.yaw; dragYaw = 0; dragPitch = 0; cur = { yaw: 0, pitch: 0 }; },
    stop() { unlisten(); mode = null; },
  };
}
