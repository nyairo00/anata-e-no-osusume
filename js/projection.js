// 視線の向き → 画面の座標。角度はすべてラジアン。
// 方向は {yaw: 右が正, pitch: 上が正}。単純な透視投影で、球面上の方向を画面に写す。

/**
 * @param {{yaw:number,pitch:number}} dir  UIの置かれた方向
 * @param {{yaw:number,pitch:number}} view いま見ている方向
 * @param {{w:number,h:number,fovY:number}} vp 画面の大きさと、縦の画角
 * @returns {{x:number,y:number,scale:number,visible:boolean}}
 *   scale は視線との近さ（中央で1、離れるほど小さい）。背後は visible:false。
 */
export function dirToScreen(dir, view, vp) {
  const cp = Math.cos(dir.pitch);
  const dx = cp * Math.sin(dir.yaw), dy = Math.sin(dir.pitch), dz = cp * Math.cos(dir.yaw);
  // 視線の左右の向きを打ち消す
  const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
  const x1 = dx * cy - dz * sy;
  const z1 = dx * sy + dz * cy;
  // 視線の上下の向きを打ち消す
  const cpv = Math.cos(view.pitch), spv = Math.sin(view.pitch);
  const y2 = dy * cpv - z1 * spv;
  const z2 = dy * spv + z1 * cpv;
  const f = (vp.h / 2) / Math.tan(vp.fovY / 2);
  if (z2 <= 0.12) return { x: -1e4, y: -1e4, scale: 0, visible: false };
  const x = vp.w / 2 + f * x1 / z2;
  const y = vp.h / 2 - f * y2 / z2;
  const visible = x > -vp.w * 0.6 && x < vp.w * 1.6 && y > -vp.h * 0.6 && y < vp.h * 1.6;
  return { x, y, scale: z2, visible };
}

/** 横の画角の半分（ラジアン） */
export function halfFovX(vp) { return Math.atan(Math.tan(vp.fovY / 2) * vp.w / vp.h); }
