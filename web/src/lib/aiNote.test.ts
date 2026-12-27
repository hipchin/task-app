import { describe, expect, it } from 'vitest'
import { activeAiNote, doneAiNotes, keepAppendedMemo } from './aiNote.ts'
import type { AiNoteRecord } from './types.ts'

const old: AiNoteRecord = { note: '1回目', done_at: '2026-12-01T00:00:00Z' }
const newer: AiNoteRecord = { note: '2回目', done_at: '2026-12-02T00:00:00Z' }

describe('AIへのメモの表示', () => {
  it('未対応のメモは欄に出し、履歴には出さない', () => {
    const t = { ai_note: '調べて', ai_note_done_at: null, ai_note_history: [] }
    expect(activeAiNote(t)).toBe('調べて')
    expect(doneAiNotes(t)).toEqual([])
  })

  it('対応済みのメモは欄に出さず、履歴の先頭に出す。過去のものは新しい順', () => {
    const t = { ai_note: '3回目', ai_note_done_at: '2026-12-03T00:00:00Z', ai_note_history: [old, newer] }
    expect(activeAiNote(t)).toBe('')
    expect(doneAiNotes(t).map((n) => n.note)).toEqual(['3回目', '2回目', '1回目'])
  })

  it('新しい依頼があるときは、過去のものだけを履歴に出す', () => {
    const t = { ai_note: '新しい依頼', ai_note_done_at: null, ai_note_history: [old] }
    expect(activeAiNote(t)).toBe('新しい依頼')
    expect(doneAiNotes(t)).toEqual([old])
  })

  it('履歴の列がない古いキャッシュでも壊れない', () => {
    const t = { ai_note: '調べて', ai_note_done_at: null } as unknown as Parameters<typeof doneAiNotes>[0]
    expect(doneAiNotes(t)).toEqual([])
  })
})

describe('keepAppendedMemo', () => {
  it('追記がなければ編集した文のまま', () => {
    expect(keepAppendedMemo('元', '編集後', '元')).toBe('編集後')
  })
  it('編集中の追記を末尾に残す', () => {
    expect(keepAppendedMemo('元', '編集後', '元\n\n[AI] 結果')).toBe('編集後\n\n[AI] 結果')
    expect(keepAppendedMemo('', '編集後', '[AI] 結果')).toBe('編集後\n\n[AI] 結果')
    expect(keepAppendedMemo('元', '', '元\n\n[AI] 結果')).toBe('[AI] 結果')
  })
  it('追記ではない変更（別の端末での編集など）は、編集した文を優先する', () => {
    expect(keepAppendedMemo('元', '編集後', '別の文')).toBe('編集後')
  })
})
