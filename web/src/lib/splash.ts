/** チェックを描き終えてから消えるまでの間（描けたことが目に入るように） */
const HOLD_MS = 80
/** 消える動きが終わらなかったときの保険 */
const FADE_MAX_MS = 400

let started = false

/**
 * 起動の演出（index.html の #splash）を消す。アプリの最初の描画が出たら呼ぶ。
 * チェックを描き終えるのを待ってから、ふわっと消して取り除く。
 */
export function hideSplash() {
  if (started) return
  started = true
  const el = document.getElementById('splash')
  if (!el) return
  // ホーム画面から開いたとき以外（表示していない）や、動きを減らす設定のときはすぐ取り除く
  if (getComputedStyle(el).display === 'none' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.remove()
    return
  }
  const drawing = el.querySelector('path')?.getAnimations?.() ?? []
  void Promise.all(drawing.map((a) => a.finished))
    .catch(() => undefined)
    .then(() => {
      setTimeout(() => {
        el.classList.add('splash-out')
        el.addEventListener('transitionend', () => el.remove(), { once: true })
        setTimeout(() => el.remove(), FADE_MAX_MS)
      }, HOLD_MS)
    })
}
