// 章の境界と、UIの出る間隔（秒）。純粋な関数だけ。

// 章の始まり（秒）。体験の長さは、ここだけで変えられる。
const C2 = 28, C3 = 60;
export const WHITE_START = 76;  // ここから約4秒で白くなる
export const WHITE_SECONDS = 4;
export const AUTO_START = 40;   // カーソルが、ひとりでに動きだす
export const WALL_FULL = 73;    // 360度が隙間なく埋まる

export const CHAPTERS = [
  { id: 'c1', start: 0, end: C2 },   // 選ぶ（背面カメラ）
  { id: 'c2', start: C2, end: C3 },  // 先回り（背面カメラのまま、周りにも増える）
  { id: 'c3', start: C3, end: WHITE_START }, // 飽和（どこを向いてもUIに囲まれる）
];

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
  if (t < C2) return lerp(1, 0.45, t / C2);
  if (t < C3) return lerp(0.45, 0.14, (t - C2) / (C3 - C2));
  return 0.08;
}

/** 視線の先に出す割合。終盤ほど下がり、周りのどこにでも出るようになる。 */
export function leadChance(t) { return lerp(0.7, 0.1, (t - C2) / (AUTO_START - C2)); }

/** 第2章のUIが残る秒数。だんだん長く残り、積もっていく。 */
export function cardLife(t) { return lerp(4, 12, (t - C2 - 3) / (C3 - C2 - 3)); }

/** 第3章: 360度の壁のうち、埋まっているはずの割合（0〜1）。後になるほど速く増える。 */
export function wallFraction(t) {
  const k = Math.max(0, Math.min(1, (t - C3) / (WALL_FULL - C3)));
  return 0.35 * k + 0.65 * k * k;
}

/** カーソルが勝手に選ぶ間隔（秒）。だんだん速くなる。Infinity は「まだ動かない」。 */
export function autoInterval(t) {
  if (t < AUTO_START) return Infinity;
  if (t < C3) return lerp(2, 0.8, (t - AUTO_START) / (C3 - AUTO_START));
  return lerp(0.8, 0.28, (t - C3) / (WALL_FULL - C3));
}
