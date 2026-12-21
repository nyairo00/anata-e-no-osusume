// 章の境界と、UIの出る間隔（秒）。純粋な関数だけ。

export const CHAPTERS = [
  { id: 'c1', start: 0, end: 40 },   // 選ぶ（背面カメラ）
  { id: 'c2', start: 40, end: 85 },  // 先回り（背面カメラのまま、周りにも増える）
  { id: 'c3', start: 85, end: 105 }, // 飽和（どこを向いてもUIに囲まれる）
];
export const WHITE_START = 105;  // ここから約4秒で白くなる
export const WHITE_SECONDS = 4;

export function chapterAt(t) {
  for (const c of CHAPTERS) if (t < c.end) return c.id;
  return 'white';
}

const lerp = (a, b, k) => a + (b - a) * Math.max(0, Math.min(1, k));

/**
 * 次のUIが出るまでの秒数。だんだん速くなる。
 * 第3章でも1秒に4枚まで（大きなカードが速く出入りすると、点滅に近づくため）。
 */
export function spawnInterval(t) {
  if (t < 40) return lerp(1.15, 0.6, t / 40);
  if (t < 85) return lerp(0.6, 0.25, (t - 40) / 45);
  return 0.25;
}

/** 指が勝手に選ぶ間隔（秒）。第2章の途中から始まる。Infinity は「選ばない」。 */
export function autoInterval(t) {
  if (t < 50) return Infinity;
  if (t < 85) return lerp(3.2, 1.2, (t - 50) / 35);
  return 0.3;
}
