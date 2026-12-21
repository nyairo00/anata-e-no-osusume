// 「スマホを伏せた」の判定。deviceorientation の beta/gamma（度）を使う。純粋。

/** 画面が下を向いているか（裏返し）。実機で調整する値。 */
export function isFaceDown(beta, gamma) {
  return Math.abs(beta) > 150 && Math.abs(gamma) < 30;
}

/**
 * 伏せている時間を見張る。
 *  up      : 伏せていない
 *  holding : 伏せたばかり（holdMs に届くまで）
 *  down    : 伏せた（選んだ）
 *  lifted  : 伏せたあと、liftMs を超えて持ち上げた（1回だけ返す。以後は up）
 * downMs は、伏せ始めてからの時間（lifted では、持ち上げ始めるまでの時間）。
 */
export class FaceDownDetector {
  constructor({ holdMs = 2000, liftMs = 300 } = {}) {
    this.holdMs = holdMs; this.liftMs = liftMs;
    this.state = 'up'; this.holdStart = 0; this.liftStart = null;
  }

  update(beta, gamma, nowMs) {
    const fd = isFaceDown(beta, gamma);
    switch (this.state) {
      case 'up':
        if (fd) { this.state = 'holding'; this.holdStart = nowMs; }
        break;
      case 'holding':
        if (!fd) this.state = 'up';
        else if (nowMs - this.holdStart >= this.holdMs) this.state = 'down';
        break;
      case 'down':
        if (fd) { this.liftStart = null; break; }
        this.liftStart ??= nowMs;
        if (nowMs - this.liftStart > this.liftMs) {
          const downMs = this.liftStart - this.holdStart;
          this.state = 'up'; this.liftStart = null;
          return { state: 'lifted', downMs };
        }
        break;
    }
    const downMs = this.state === 'down' ? (this.liftStart ?? nowMs) - this.holdStart : 0;
    return { state: this.state, downMs };
  }
}
