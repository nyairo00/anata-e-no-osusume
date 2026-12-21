// 数の集計と、結果の文言。純粋。

export class Stats {
  constructor() { this.chosen = 0; this.dismissed = 0; this.auto = 0; }
  add(kind) {
    if (kind === 'chosen') this.chosen++;
    else if (kind === 'dismissed') this.dismissed++;
    else if (kind === 'auto') this.auto++;
  }
  /** 「あなたの意思」の点数。選ばれるたびに +10pt（指が勝手に選んでも）。 */
  points() { return (this.chosen + this.auto) * 10; }
  /** 結果の数字。waitMs: 伏せるまで（または通知を見るまで）、downMs: 伏せていた時間 */
  toResult(outcome, waitMs, downMs) {
    const sec = (ms) => Math.round(ms / 100) / 10;
    return { chosen: this.chosen, dismissed: this.dismissed, auto: this.auto, outcome, waitSec: sec(waitMs), downSec: sec(downMs) };
  }
}

/** 結果の文言。判定や点数はつけない。どちらにも、作品の問いを添える。 */
export function resultCopy(outcome) {
  return outcome === 'down'
    ? { headline: 'あなたは、次の一歩を選びました。', question: '探している間に、目の前にあるものを見逃してはいませんか。' }
    : { headline: 'おすすめが、先に届きました。', question: '探している間に、目の前にあるものを見逃してはいませんか。' };
}
