// 通知ダイアログ（物語の入口）。純粋な状態機械と、DOMへの取り付け。

/**
 * 「閉じる」は1回目だけ通知を隠し、reshowMs 後に同じ通知を出し直す。
 * 2回目以降の「閉じる」は何も変えない（おすすめは何度でも来る）。
 * 「チェックする」だけが先へ進める。
 */
export function createNotifyController({ reshowMs = 3000, onShow = () => {} } = {}) {
  let st = 'shown';
  let closes = 0;
  let reshowAt = Infinity;
  return {
    state: () => st,
    pressClose(now) {
      if (st !== 'shown') return;
      closes++;
      if (closes > 1) return;
      st = 'hidden-waiting';
      reshowAt = now + reshowMs;
    },
    pressCheck() { st = 'accepted'; reshowAt = Infinity; },
    tick(now) {
      if (st === 'hidden-waiting' && now >= reshowAt) { st = 'shown'; reshowAt = Infinity; onShow(); }
    },
  };
}

/**
 * DOM側。背面カメラの映像を強くぼかした上に、ダイアログを出す。
 * 戻り値の cancel() で、タイマーを止める（やめる用）。
 */
export function mountNotify({ root, dialog, closeBtn, checkBtn, onShow, onAccepted, reshowMs = 3000 }) {
  let timer = 0;
  const c = createNotifyController({ reshowMs, onShow: () => { render(); onShow(); } });
  function render() {
    const s = c.state();
    root.hidden = s === 'accepted';
    dialog.hidden = s !== 'shown';
    if (s === 'shown') {
      // 表示し直すたびに、出てくる動きをやり直す
      dialog.style.animation = 'none'; void dialog.offsetWidth; dialog.style.animation = '';
    }
  }
  const onClose = () => {
    c.pressClose(performance.now());
    render();
    if (c.state() === 'hidden-waiting' && !timer) {
      timer = setTimeout(() => { timer = 0; c.tick(performance.now() + 1); }, reshowMs);
    }
  };
  const onCheck = () => {
    if (c.state() !== 'shown') return;
    c.pressCheck(); clearTimeout(timer); timer = 0; render(); onAccepted();
  };
  closeBtn.addEventListener('click', onClose);
  checkBtn.addEventListener('click', onCheck);
  render();
  onShow();
  return {
    cancel() {
      clearTimeout(timer); timer = 0;
      closeBtn.removeEventListener('click', onClose);
      checkBtn.removeEventListener('click', onCheck);
      root.hidden = true;
    },
  };
}
