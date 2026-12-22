// 途中から、ひとりでに動きだすカーソル。画面の中のカードへすべっていき、着いたら選ぶ。
const TRAVEL = 0.65; // 1回の間隔のうち、動いている割合（残りは、選んだあとの間）
const RECENT = 14;   // 上に重なっている、新しいカードから選ぶ
const FAR = 100;     // できれば、これより離れたカードへ（動いているのが見えるように）
const EDGE_X = 40, EDGE_Y = 90;

const ease = (k) => k * k * k * (k * (6 * k - 15) + 10); // ゆっくり動きだし、ゆっくり止まる

export class AutoCursor {
  constructor({ rand = Math.random } = {}) {
    this.rand = rand;
    this.pos = null;
    this.move = null;   // { id, from, start, dur }
    this.restUntil = -Infinity;
  }

  #pick(field, vp, avoid) {
    const ok = [...field.cards.values()].filter((c) => this.#valid(c, vp, avoid)).slice(-RECENT);
    const far = ok.filter((c) => Math.hypot(c.sx - this.pos.x, c.sy - this.pos.y) > FAR);
    if (far.length) return far[Math.floor(this.rand() * far.length)];
    return ok.length ? ok[Math.floor(this.rand() * ok.length)] : null;
  }

  #valid(c, vp, avoid) {
    return !!c && !c.out && !c.picked && c.vis
      && c.sx > EDGE_X && c.sx < vp.w - EDGE_X && c.sy > EDGE_Y && c.sy < vp.h - EDGE_Y
      && !(avoid && c.sx > avoid.x0 && c.sx < avoid.x1 && c.sy > avoid.y0 && c.sy < avoid.y1);
  }

  /**
   * 毎フレーム。いまのカーソルの画面座標を返す。
   * interval: 何秒に1枚選ぶか。avoid: 狙わない範囲（画面の座標）。
   */
  update(t, field, vp, interval, avoid = null) {
    this.pos ??= { x: vp.w / 2, y: vp.h / 2 };
    if (this.move && !this.#valid(field.cards.get(this.move.id), vp, avoid)) this.move = null; // 消えた・画面から出た
    if (!this.move && t >= this.restUntil) {
      const c = this.#pick(field, vp, avoid);
      if (c) this.move = { id: c.id, from: { ...this.pos }, start: t, dur: interval * TRAVEL };
    }
    if (this.move) {
      const m = this.move, c = field.cards.get(m.id);
      const k = Math.min(1, (t - m.start) / m.dur), e = ease(k);
      this.pos = { x: m.from.x + (c.sx - m.from.x) * e, y: m.from.y + (c.sy - m.from.y) * e };
      if (k >= 1) {
        field.select(m.id, 'auto');
        this.move = null;
        this.restUntil = t + interval * (1 - TRAVEL);
      }
    }
    return this.pos;
  }
}
