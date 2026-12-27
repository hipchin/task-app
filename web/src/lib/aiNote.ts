import type { AiNoteRecord, Task } from './types.ts'

type AiNoteFields = Pick<Task, 'ai_note' | 'ai_note_done_at' | 'ai_note_history'>

/** 「AIへのメモ」欄に出す文。対応済みのものは片付いたとみなして出さない */
export function activeAiNote(task: AiNoteFields): string {
  return task.ai_note_done_at ? '' : task.ai_note
}

/** 対応済みのメモを新しい順に返す（最新のものは、次の依頼を書くまで ai_note に入っている） */
export function doneAiNotes(task: AiNoteFields): AiNoteRecord[] {
  // 更新前に端末へ保存されたキャッシュには ai_note_history がない
  const past = [...(task.ai_note_history ?? [])].reverse()
  return task.ai_note && task.ai_note_done_at ? [{ note: task.ai_note, done_at: task.ai_note_done_at }, ...past] : past
}

/** 編集を始めた後に AI がメモへ追記していたら、編集した文の末尾に残す */
export function keepAppendedMemo(base: string, edited: string, latest: string): string {
  if (latest === base || !latest.startsWith(base)) return edited
  const added = latest.slice(base.length).trimStart()
  return edited ? `${edited}\n\n${added}` : added
}
