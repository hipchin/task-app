/**
 * 起動の各段階にかかった時間を記録する（遅さの原因を実機で調べるため）。
 * 時間はすべて、ブラウザがページの読み込みを始めた時点（performance の起点）からのミリ秒。
 * iOS がアプリ（ブラウザ）自体を立ち上げる時間は起点より前なので、ここには含まれない。
 */

export type StartupStage = 'js' | 'render' | 'restored' | 'listShown' | 'listFresh'

export type StartupRecord = {
  /** 記録した日時（ISO 文字列） */
  at: string
  /** Service Worker からページが配られたか（false なら通信で取った） */
  sw: boolean
  /** HTML を受け取り終えた時点 */
  html: number | null
  stages: Partial<Record<StartupStage, number>>
}

export const STARTUP_LOG_KEY = 'task-app:startup-log'
const MAX_RECORDS = 10
/** これより長くかかったら、そこまでの分だけ記録する */
const GIVE_UP_MS = 20_000

const stages: Partial<Record<StartupStage, number>> = {}
let saved = false

/** その段階に初めて到達した時刻を記録する（2回目以降は無視） */
export function markStartup(stage: StartupStage) {
  if (saved || stages[stage] !== undefined) return
  stages[stage] = Math.round(performance.now())
  if (stage === 'listFresh') save()
}

/** 記録の開始。main.tsx の先頭で呼ぶ */
export function startStartupTiming() {
  markStartup('js')
  setTimeout(save, GIVE_UP_MS)
}

function save() {
  if (saved) return
  saved = true
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  const record: StartupRecord = {
    at: new Date().toISOString(),
    sw: navigator.serviceWorker?.controller != null,
    html: nav ? Math.round(nav.responseEnd) : null,
    stages: { ...stages },
  }
  try {
    const next = appendRecord(readStartupLog(), record)
    localStorage.setItem(STARTUP_LOG_KEY, JSON.stringify(next))
  } catch {
    // 保存できなくても動作に影響しない
  }
}

/** 新しい記録を先頭に足し、古いものを捨てる */
export function appendRecord(list: StartupRecord[], record: StartupRecord, max = MAX_RECORDS): StartupRecord[] {
  return [record, ...list].slice(0, max)
}

export function readStartupLog(): StartupRecord[] {
  try {
    const raw = localStorage.getItem(STARTUP_LOG_KEY)
    const v: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(v) ? (v as StartupRecord[]) : []
  } catch {
    return []
  }
}

export function clearStartupLog() {
  try {
    localStorage.removeItem(STARTUP_LOG_KEY)
  } catch {
    // 消せなくても動作に影響しない
  }
}
