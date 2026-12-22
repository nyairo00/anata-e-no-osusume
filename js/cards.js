// 情報UIカード: 出現・選ぶ・払う・自動で選ばれる。
// カードは「方向」{yaw,pitch} に置かれ、毎フレーム、視線から画面座標へ写す。
// root が null のときは、画面を持たない（テスト用）。
import { dirToScreen, halfFovX } from './projection.js';

const BADGES = ['速報', '衝撃', 'NEW', '知らないと損!', '急上昇', 'あなた限定', 'おすすめ'];
const FLICK_PX = 26;     // これより大きく指を動かしたら「払う」
const PICK_LINGER = 0.45; // 選んだカードが残る秒数
const OUT_SECONDS = 0.35;
const AIM_PX = 110;       // 照準からこの距離以内のカードを狙える

// 360度の壁（第3章）: 全方向を、ほぼ正方形のマスに分け、1マスに1枚ずつ置く
const CELL = 0.22;        // マスの大きさ（ラジアン）
const WALL_MARGIN = 1.16; // マスより大きくして重ねる（傾き・ずれの分も含めて、隙間を作らない）
const WALL_ASPECT = 1.5;  // 細長すぎる画像は、となりを隠しすぎるので壁には使わない

let seq = 0;

export class CardField {
  /**
   * @param {HTMLElement|null} root
   * @param {{images:{src:string,w:number,h:number}[], cap?:number, vp:()=>{w:number,h:number,fovY:number},
   *          onPick?:(kind:'chosen'|'auto', x:number, y:number)=>void, onDismiss?:()=>void,
   *          onTapEmpty?:(x:number,y:number)=>void, rand?:()=>number}} opts
   */
  constructor(root, opts) {
    this.root = root;
    this.images = opts.images;
    this.cap = opts.cap ?? 64;
    this.vp = opts.vp;
    this.onPick = opts.onPick ?? (() => {});
    this.onDismiss = opts.onDismiss ?? (() => {});
    this.onTapEmpty = opts.onTapEmpty ?? (() => {});
    this.rand = opts.rand ?? Math.random;
    this.cards = new Map();
    this.view = { yaw: 0, pitch: 0 };
    this.t = 0;
    this.bag = [];
    this.wallBag = [];
    this.slots = [];  // 壁の、まだ埋まっていないマス
    // 章ごとに main.js が変える設定
    this.cfg = { ttl: 5.2, badgeRate: 0, size: 1, keepPicked: false, interrupt: false, wide: 0.35 };
    this.drag = null;
    if (root) this.#listen();
  }

  set(cfg) { Object.assign(this.cfg, cfg); }

  count() { let n = 0; for (const c of this.cards.values()) if (!c.out) n++; return n; }

  #rnd(a, b) { return a + (b - a) * this.rand(); }

  #shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  #pickImage(wall = false) {
    const key = wall ? 'wallBag' : 'bag';
    if (!this[key].length) {
      const ok = ({ w, h }) => !wall || (w / h <= WALL_ASPECT && h / w <= WALL_ASPECT);
      const all = this.images.filter(ok);
      this[key] = this.#shuffle([...(all.length ? all : this.images)]);
    }
    return this[key].pop();
  }

  /** すでに出ているカードも、時間で消えないようにする */
  keepAll() { for (const c of this.cards.values()) if (!c.out) c.ttl = Infinity; }

  /** 壁のマスを用意する。真上・真下も含めた全方向。マスの数を返す。 */
  buildWall() {
    this.slots = [];
    const rows = Math.ceil(Math.PI / CELL), dp = Math.PI / rows;
    for (let r = 0; r < rows; r++) {
      const pitch = -Math.PI / 2 + (r + 0.5) * dp;
      // その段でいちばん太いところ（水平に近い側の端）で数える
      const wide = Math.cos(Math.max(0, Math.abs(pitch) - dp / 2));
      const n = Math.max(3, Math.ceil(2 * Math.PI * wide / CELL));
      const off = this.rand();
      for (let i = 0; i < n; i++) this.slots.push({ yaw: (i + off) / n * 2 * Math.PI - Math.PI, pitch });
    }
    this.#shuffle(this.slots);
    return this.slots.length;
  }

  /**
   * 壁の空いているマスに1枚置く。もう空きがなければ null。
   * near を渡すと、その方向の画面の中に空きがあるとき、そこを優先する。
   */
  addToWall(near = null) {
    if (!this.slots.length) return null;
    const vp = this.vp();
    let i = -1;
    if (near) i = this.slots.findIndex((s) => { const p = dirToScreen(s, near, vp); return p.visible && p.x > 0 && p.x < vp.w && p.y > 0 && p.y < vp.h; });
    if (i < 0) i = this.slots.length - 1;
    const [slot] = this.slots.splice(i, 1);
    return this.#add({ ...slot }, vp, { wall: true });
  }

  /** 視線の近く（dirNear が null なら、いまの視線のまわり）にカードを出す。 */
  spawn(dirNear) {
    const vp = this.vp();
    let dir;
    if (dirNear) {
      dir = { yaw: dirNear.yaw + this.#rnd(-0.05, 0.05), pitch: dirNear.pitch + this.#rnd(-0.05, 0.05) };
    } else {
      const hx = halfFovX(vp), hy = vp.fovY / 2;
      const wide = this.rand() < this.cfg.wide; // ときどき視界の外にも置き、見回すと見つかる
      dir = {
        yaw: this.view.yaw + this.#rnd(-1, 1) * hx * (wide ? 2.4 : 0.8),
        pitch: Math.max(-0.55, Math.min(0.65, this.view.pitch + this.#rnd(-1, 1) * hy * (wide ? 0.9 : 0.6))),
      };
    }
    return this.#add(dir, vp);
  }

  /**
   * 視線の少し先にカードを出す（第2章「先回り」）。
   * 払っても、すぐ別のカードが割り込む（cfg.interrupt）。
   */
  spawnAhead(dir) {
    return this.#add({ yaw: dir.yaw + this.#rnd(-0.03, 0.03), pitch: dir.pitch + this.#rnd(-0.03, 0.03) }, this.vp(), { ahead: true });
  }

  #add(dir, vp, extra = {}) {
    // 上限を超えたら、古いものから消す
    const live = [...this.cards.values()].filter((c) => !c.out);
    // （すぐ消さずに、ふっと消す。たくさんのカードが一度に消えて、ちらつかないように）
    for (let i = 0; i <= live.length - this.cap; i++) this.#out(live[i]);

    const img = this.#pickImage(extra.wall);
    let w;
    if (extra.wall) {
      const px = CELL * (vp.h / 2) / Math.tan(vp.fovY / 2) * WALL_MARGIN; // 短いほうの辺が、マスを覆う長さ
      w = Math.max(px, px * img.w / img.h);
    } else {
      w = vp.w * this.#rnd(0.34, 0.5) * this.cfg.size;
      const h = w * img.h / img.w;
      if (h > vp.h * 0.32) w *= vp.h * 0.32 / h;
      w = Math.max(w, 104);
    }
    const rot = extra.wall ? this.#rnd(-3, 3) : this.#rnd(-6, 6);
    const id = 'c' + (++seq);
    const card = {
      id, dir, born: this.t, w, h: w * img.h / img.w, rot, ttl: this.cfg.ttl, life: this.cfg.ttl === Infinity ? 6 : this.cfg.ttl, picked: false, pickedAt: 0, out: false, outAt: 0,
      fx: 0, fy: 0, vx: 0, vy: 0, sx: -1e4, sy: -1e4, vis: false, el: null, ...extra,
    };
    if (this.root) {
      const doc = this.root.ownerDocument;
      const el = doc.createElement('div');
      el.className = extra.wall ? 'card wall' : 'card';
      el.dataset.id = id;
      el.style.width = w + 'px';
      el.style.visibility = 'hidden';
      el.style.setProperty('--r', rot.toFixed(1) + 'deg');
      if (this.rand() < this.cfg.badgeRate) el.dataset.b = BADGES[Math.floor(this.rand() * BADGES.length)];
      const inn = doc.createElement('div');
      inn.className = 'in';
      const im = doc.createElement('img');
      im.src = img.src; im.alt = ''; im.draggable = false; im.decoding = 'async';
      inn.appendChild(im); el.appendChild(inn);
      this.root.appendChild(el);
      card.el = el;
    }
    this.cards.set(id, card);
    return id;
  }

  /** 選ぶ。kind: chosen=自分で、auto=指が勝手に */
  select(id, kind) {
    const c = this.cards.get(id);
    if (!c || c.picked || c.out) return false;
    c.picked = true; c.pickedAt = this.t;
    c.el?.classList.add('picked');
    this.#float(c.sx, c.sy, '+10');
    if (kind === 'auto') this.#ripple(c.sx, c.sy);
    this.onPick(kind, c.sx, c.sy);
    return true;
  }

  /** 払う。dx,dy は指の動き（飛んでいく向き） */
  dismiss(id, dx = 0, dy = 0) {
    const c = this.cards.get(id);
    if (!c || c.picked || c.out) return false;
    this.#out(c);
    const n = Math.hypot(dx, dy) || 1;
    c.vx = dx / n * 1400; c.vy = dy / n * 1400;
    this.onDismiss();
    if (this.cfg.interrupt) {
      // 払っても、すぐ別のカードが割り込む
      const dir = c.dir;
      setTimeout(() => {
        if (!this.cfg.interrupt) return;
        if (c.wall) this.#add(dir, this.vp(), { wall: true }); // 壁は、同じ場所をすぐ埋め直す
        else this.spawnAhead({ yaw: dir.yaw + this.#rnd(-0.08, 0.08), pitch: dir.pitch + this.#rnd(-0.06, 0.06) });
      }, 120);
    }
    return true;
  }

  /** 照準（第1章は画面中央、第2章からは視線の円）にいちばん近いカード */
  aimed() {
    const vp = this.vp();
    const ax = this.aim?.x ?? vp.w / 2, ay = this.aim?.y ?? vp.h / 2;
    let best = null, bd = AIM_PX;
    for (const c of this.cards.values()) {
      if (c.out || c.picked || !c.vis) continue;
      const d = Math.hypot(c.sx - ax, c.sy - ay);
      if (d < bd) { bd = d; best = c.id; }
    }
    return best;
  }

  /** 勝手に1枚選ぶ。near があれば、その方向に近いものを優先。 */
  autoPick(near = null) {
    const cand = [...this.cards.values()].filter((c) => !c.out && !c.picked && c.vis && c.sx > 0 && c.sy > 0);
    if (!cand.length) return null;
    let c = cand[Math.floor(this.rand() * cand.length)];
    if (near) {
      const dy = (k) => { const x = k.dir.yaw - near.yaw; return Math.atan2(Math.sin(x), Math.cos(x)); };
      const d = (k) => Math.hypot(dy(k), k.dir.pitch - near.pitch);
      c = cand.reduce((a, b) => (d(a) <= d(b) ? a : b));
    }
    this.select(c.id, 'auto');
    return c.id;
  }

  /** 〈▶次〉の矢印。タップすると「選んだ」扱い。 */
  nextArrow(x, y) {
    if (!this.root) return;
    const doc = this.root.ownerDocument;
    const a = doc.createElement('button');
    a.type = 'button'; a.className = 'nxt'; a.textContent = '▶ 次';
    a.style.transform = `translate(${x - 40}px,${y - 22}px)`;
    a.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.#float(x, y, '+10');
      this.onPick('chosen', x, y);
      a.remove();
    });
    this.root.appendChild(a);
    setTimeout(() => a.remove(), 3200);
  }

  /** 毎フレーム。dtSec: 経過秒、view: 視線、t: 体験の時刻、aim: 照準の画面座標（省略で中央） */
  update(dtSec, view, t, aim = null) {
    this.t = t; this.view = view; this.aim = aim;
    const vp = this.vp();
    for (const c of [...this.cards.values()]) {
      const age = t - c.born;
      if (!c.out && !c.picked && c.ttl !== Infinity && age > c.ttl) this.#out(c);
      if (c.picked && !c.out && !this.cfg.keepPicked && t - c.pickedAt > PICK_LINGER) this.#out(c);
      if (c.out) {
        c.fx += c.vx * dtSec; c.fy += c.vy * dtSec;
        if (t - c.outAt > OUT_SECONDS || dtSec > OUT_SECONDS) { this.#remove(c); continue; }
      }
      const p = dirToScreen(c.dir, view, vp);
      // 近づいてくる: 時間とともに少しずつ大きく
      const grow = Math.min(1, age / c.life);
      // 壁: 画面の端では間隔が広がって写るので、その分だけ大きくする
      const s = c.wall ? (1 + 0.12 * grow) * Math.min(3, 1 / (p.scale * p.scale || 1)) : 0.85 + 0.45 * grow;
      // 画面にかからないカードは描かない（何百枚あっても重くならないように）
      const reach = Math.hypot(c.w, c.h) * s / 2 + 40;
      const vis = p.visible && p.x > -reach && p.x < vp.w + reach && p.y > -reach && p.y < vp.h + reach;
      c.sx = p.x; c.sy = p.y; c.s = s;
      if (c.el) {
        if (vis !== c.vis) {
          c.el.style.visibility = vis ? 'visible' : 'hidden';
          if (!vis) c.el.style.transform = 'none';
        }
        if (vis) c.el.style.transform = `translate3d(${p.x + c.fx}px,${p.y + c.fy}px,0) translate(-50%,-50%) scale(${s.toFixed(3)})`;
      }
      c.vis = vis;
    }
    if (this.root) {
      const aim = this.aimed();
      for (const c of this.cards.values()) c.el?.classList.toggle('aim', c.id === aim);
    }
  }

  clear() { for (const c of [...this.cards.values()]) this.#remove(c); this.slots = []; this.drag = null; }

  #out(c) {
    c.out = true; c.outAt = this.t;
    c.el?.classList.add('out');
  }

  #remove(c) {
    this.cards.delete(c.id);
    c.el?.remove();
  }

  #float(x, y, txt) {
    if (!this.root || !(x > 0)) return;
    const f = this.root.ownerDocument.createElement('div');
    f.className = 'fl'; f.textContent = txt;
    f.style.transform = `translate(${x - 24}px,${y - 20}px)`;
    this.root.appendChild(f);
    setTimeout(() => f.remove(), 850);
  }

  #ripple(x, y) {
    if (!this.root || !(x > 0)) return;
    const r = this.root.ownerDocument.createElement('div');
    r.className = 'rip';
    r.style.transform = `translate(${x}px,${y}px)`;
    this.root.appendChild(r);
    setTimeout(() => r.remove(), 550);
  }

  #listen() {
    const target = this.root.parentElement || this.root;
    target.addEventListener('pointerdown', (e) => {
      if (e.target.closest?.('button')) return;
      const el = e.target.closest?.('.card');
      this.drag = { id: el?.dataset.id ?? null, x: e.clientX, y: e.clientY, done: false, pid: e.pointerId };
    });
    target.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || d.done || d.pid !== e.pointerId) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (Math.hypot(dx, dy) > FLICK_PX) {
        d.done = true;
        if (d.id) this.dismiss(d.id, dx, dy);
      }
    });
    target.addEventListener('pointerup', (e) => {
      const d = this.drag;
      this.drag = null;
      if (!d || d.done || d.pid !== e.pointerId) return;
      if (d.id && this.select(d.id, 'chosen')) return;
      // 何もないところをタップ → 照準の中のカードを選ぶ
      const aim = this.aimed();
      if (aim) this.select(aim, 'chosen');
      else this.onTapEmpty(e.clientX, e.clientY);
    });
    target.addEventListener('pointercancel', () => { this.drag = null; });
  }
}
