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
 * 第3章は wallFraction に沿って壁を埋め、埋まったあとは、この間隔で上に積もり続ける。
 */
export function spawnInterval(t) {
  if (t < 40) return lerp(1.15, 0.6, t / 40);
  if (t < 85) return lerp(0.6, 0.18, (t - 40) / 45);
  return 0.08;
}

/** 視線の先に出す割合。終盤ほど下がり、周りのどこにでも出るようになる。 */
export function leadChance(t) { return lerp(0.7, 0.1, (t - 40) / 45); }

/** 第2章のUIが残る秒数。だんだん長く残り、積もっていく。 */
export function cardLife(t) { return lerp(4.2, 14, (t - 45) / 40); }

export const WALL_FULL = 101; // この時刻に、360度が隙間なく埋まる
/** 第3章: 360度の壁のうち、埋まっているはずの割合（0〜1）。後になるほど速く増える。 */
export function wallFraction(t) {
  const k = Math.max(0, Math.min(1, (t - 85) / (WALL_FULL - 85)));
  return 0.35 * k + 0.65 * k * k;
}

/** 指が勝手に選ぶ間隔（秒）。第2章の途中から始まる。Infinity は「選ばない」。 */
export function autoInterval(t) {
  if (t < 50) return Infinity;
  if (t < 85) return lerp(3.2, 1.2, (t - 50) / 35);
  return 0.3;
}
