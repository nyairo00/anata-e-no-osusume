// 終了処理の登録と実行、体験の時計、画面の消灯防止。

const handlers = [];
export function onQuit(handler) { handlers.push(handler); }
export function quit() { for (const h of handlers.slice()) { try { h(); } catch (e) { console.error(e); } } }

/**
 * 体験の時計（秒）。pause 中は進まない。jump で好きな時刻へ（テスト・確認用）。
 * @param {() => number} src ミリ秒を返す時刻源
 */
export function createClock(src = () => performance.now()) {
  let base = src();      // 0秒に当たる時刻源の値
  let pausedAt = null;   // 止めた時点の秒
  return {
    now() { return pausedAt ?? (src() - base) / 1000; },
    pause() { if (pausedAt === null) pausedAt = (src() - base) / 1000; },
    resume() { if (pausedAt !== null) { base = src() - pausedAt * 1000; pausedAt = null; } },
    jump(to) {
      if (pausedAt !== null) pausedAt = to;
      else base = src() - to * 1000;
    },
  };
}

/** 画面が自動で消えないようにする（Wake Lock）。未対応なら何もしない。 */
export async function keepAwake() {
  let lock = null, released = false;
  const req = async () => {
    try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; }
  };
  // タブが戻ったときに取り直す（隠れると自動で外れるため）
  const onVis = () => { if (!released && document.visibilityState === 'visible') req(); };
  await req();
  globalThis.document?.addEventListener('visibilitychange', onVis);
  return {
    release() {
      released = true;
      globalThis.document?.removeEventListener('visibilitychange', onVis);
      lock?.release?.().catch(() => {});
      lock = null;
    },
  };
}
