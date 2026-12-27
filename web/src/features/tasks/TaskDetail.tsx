import { useId, useState } from 'react'
import { useDeleteTask, useTask, useUpdateTask, type TaskPatch } from './api'
import { AttachmentsSection } from '../attachments/AttachmentsSection'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ScreenHeader } from '../../components/ScreenHeader'
import { isDateStr, isoToJstLocal, jstLocalToIso } from '../../lib/date'
import { errorMessage } from '../../lib/errors'
import { useOnline } from '../../lib/online'
import { goBack } from '../../lib/router'
import { activeAiNote, doneAiNotes, keepAppendedMemo } from '../../lib/aiNote'
import type { AiNoteRecord, Task } from '../../lib/types'
import { AutoTextarea } from '../../components/AutoTextarea'

const doneAtFmt = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

export function TaskDetail({ id }: { id: string }) {
  const q = useTask(id)
  if (q.isPending) {
    return (
      <div className="screen">
        <ScreenHeader title="詳細" />
        <p className="loading-text">読み込み中…</p>
      </div>
    )
  }
  if (q.isError || !q.data) {
    return (
      <div className="screen">
        <ScreenHeader title="詳細" />
        <div className="inline-error" role="alert">
          <p>{q.isError ? errorMessage(q.error, 'タスクを読み込み') : 'このタスクは見つかりません。削除された可能性があります。'}</p>
        </div>
      </div>
    )
  }
  return <TaskForm key={q.data.id} task={q.data} />
}

function TaskForm({ task }: { task: Task }) {
  const online = useOnline()
  const update = useUpdateTask()
  const del = useDeleteTask()
  const [title, setTitle] = useState(task.title)
  const [date, setDate] = useState(task.date)
  const [due, setDue] = useState(task.due_date ?? '')
  // メモと AIへのメモは、開いている間に AI が変えることがある。触るまでは null にして、常に最新を表示する
  const [memoEdit, setMemoEdit] = useState<{ base: string; text: string } | null>(null)
  const memo = memoEdit?.text ?? task.memo
  const [aiNoteEdit, setAiNoteEdit] = useState<string | null>(null)
  const aiNote = aiNoteEdit ?? activeAiNote(task)
  const [done, setDone] = useState(task.done)
  const [remind, setRemind] = useState(task.remind_at ? isoToJstLocal(task.remind_at) : '')
  const [errors, setErrors] = useState<{ title?: string; date?: string; due?: string; form?: string }>({})
  const [confirmDelete, setConfirmDelete] = useState(false)
  const ids = { title: useId(), date: useId(), due: useId(), memo: useId(), aiNote: useId(), remind: useId(), done: useId() }

  const save = () => {
    const next: typeof errors = {}
    if (!title.trim()) next.title = 'タイトルを入力してください。'
    if (!isDateStr(date)) next.date = '日付を正しく入力してください。'
    if (due && !isDateStr(due)) next.due = '締め切りを正しく入力してください。'
    else if (due && isDateStr(date) && due < date) next.due = '締め切りは日付と同じ日か、それより後にしてください。'
    setErrors(next)
    if (next.title || next.date || next.due) return
    const remindIso = remind ? jstLocalToIso(remind) : null
    const remindChanged = (task.remind_at ? isoToJstLocal(task.remind_at) : '') !== remind
    // 変えた項目だけ送る（画面を開いている間に AI などが変えた別の項目を、古い値で上書きしない）
    const patch: TaskPatch = {}
    if (title.trim() !== task.title) patch.title = title.trim()
    if (date !== task.date) patch.date = date
    if ((due || null) !== task.due_date) patch.due_date = due || null
    if (memoEdit && memoEdit.text !== memoEdit.base) patch.memo = keepAppendedMemo(memoEdit.base, memoEdit.text, task.memo)
    if (aiNote !== activeAiNote(task)) {
      patch.ai_note = aiNote
      // 前と同じ文でもう一度依頼したときも、未対応に戻す（前のメモは DB が履歴に残す）
      patch.ai_note_done_at = null
    }
    if (done !== task.done) {
      patch.done = done
      patch.done_at = done ? new Date().toISOString() : null
    }
    if (remindChanged) {
      patch.remind_at = remindIso
      // リマインダーを変えたら、もう一度通知されるようにする
      patch.notified_at = null
    }
    if (Object.keys(patch).length === 0) {
      goBack()
      return
    }
    update.mutate(
      { id: task.id, patch },
      {
        onSuccess: () => goBack(),
        onError: (e) => setErrors({ form: errorMessage(e, '保存') }),
      },
    )
  }

  return (
    <div className="screen">
      <ScreenHeader title="詳細" />
      {!online ? <p className="field-hint form-pad">オフラインのため編集できません。</p> : null}
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <fieldset disabled={!online} className="form-fields">
          <div className="field">
            <label className="field-label" htmlFor={ids.title}>
              タイトル
            </label>
            <input
              id={ids.title}
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={500}
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={errors.title ? `${ids.title}-err` : undefined}
            />
            {errors.title ? (
              <p id={`${ids.title}-err`} className="field-error">
                {errors.title}
              </p>
            ) : null}
          </div>

          <div className="field field-inline">
            <input id={ids.done} type="checkbox" className="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
            <label htmlFor={ids.done}>完了</label>
          </div>

          <div className="field">
            <label className="field-label" htmlFor={ids.date}>
              日付
            </label>
            <input
              id={ids.date}
              type="date"
              className="input"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
              aria-invalid={errors.date ? true : undefined}
            />
            {errors.date ? <p className="field-error">{errors.date}</p> : null}
          </div>

          <div className="field">
            <label className="field-label" htmlFor={ids.due}>
              締め切り（任意）
            </label>
            <div className="input-row">
              <input
                id={ids.due}
                type="date"
                className="input"
                value={due}
                min={isDateStr(date) ? date : undefined}
                onChange={(e) => setDue(e.target.value)}
                aria-invalid={errors.due ? true : undefined}
                aria-describedby={`${ids.due}-hint`}
              />
              {due ? (
                <button type="button" className="btn btn-secondary" onClick={() => setDue('')}>
                  解除
                </button>
              ) : null}
            </div>
            {errors.due ? <p className="field-error">{errors.due}</p> : null}
            <p id={`${ids.due}-hint`} className="field-hint">
              日付を過ぎても終わっていないタスクは、一覧の上の「対応中」に完了するまで表示されます。
            </p>
          </div>

          <div className="field">
            <label className="field-label" htmlFor={ids.memo}>
              メモ
            </label>
            <AutoTextarea
              id={ids.memo}
              value={memo}
              onChange={(text) => setMemoEdit((e) => ({ base: e?.base ?? task.memo, text }))}
              maxLength={20000}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor={ids.aiNote}>
              AIへのメモ（任意）
            </label>
            <AutoTextarea
              id={ids.aiNote}
              value={aiNote}
              onChange={setAiNoteEdit}
              maxLength={2000}
              aria-describedby={`${ids.aiNote}-hint`}
            />
            <p id={`${ids.aiNote}-hint`} className="field-hint">
              連携中のAI（ChatGPT など）への指示です。AIはこの欄を読むだけで、書き換えられません。AIが対応すると、この欄は空になり「対応済みの履歴」に移ります。
            </p>
            {aiNote && aiNoteEdit === null ? <p className="field-hint">AIはまだ対応していません。</p> : null}
            <AiNoteHistory
              records={doneAiNotes(task)}
              // 書きかけの依頼を消さないよう、欄が空のときだけ出す
              onReuse={
                online && !aiNote
                  ? (note) => {
                      setAiNoteEdit(note)
                      document.getElementById(ids.aiNote)?.focus()
                    }
                  : undefined
              }
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor={ids.remind}>
              リマインダー
            </label>
            <div className="input-row">
              <input
                id={ids.remind}
                type="datetime-local"
                className="input"
                value={remind}
                onChange={(e) => setRemind(e.target.value)}
              />
              {remind ? (
                <button type="button" className="btn btn-secondary" onClick={() => setRemind('')}>
                  解除
                </button>
              ) : null}
            </div>
            <p className="field-hint">日本時間。通知は今後のアップデートで届くようになります。</p>
          </div>
        </fieldset>

        <AttachmentsSection owner={{ kind: 'task', id: task.id }} disabled={!online} />

        {errors.form ? (
          <p className="field-error" role="alert">
            {errors.form}
          </p>
        ) : null}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={!online || update.isPending} aria-busy={update.isPending}>
            保存
          </button>
          <button type="button" className="btn btn-danger-text" onClick={() => setConfirmDelete(true)} disabled={!online}>
            削除
          </button>
        </div>
      </form>
      <ConfirmDialog
        open={confirmDelete}
        title="タスクを削除しますか？"
        message={`「${task.title}」と添付画像を削除します。元に戻せません。`}
        confirmLabel="削除"
        danger
        busy={del.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() =>
          del.mutate(task.id, {
            onSuccess: () => goBack(),
            onError: (e) => {
              setConfirmDelete(false)
              setErrors({ form: errorMessage(e, '削除') })
            },
          })
        }
      />
    </div>
  )
}

/** 対応済みの AIへのメモ。片付いたものなので初期値は閉じる */
function AiNoteHistory({ records, onReuse }: { records: AiNoteRecord[]; onReuse?: (note: string) => void }) {
  if (records.length === 0) return null
  return (
    <details className="ai-note-history">
      <summary>対応済みの履歴（{records.length}件）</summary>
      <ol className="plain-list">
        {records.map((r) => (
          <li key={r.done_at}>
            <p className="field-ok">✓ AIが対応済み（{doneAtFmt.format(new Date(r.done_at))}）</p>
            <p className="ai-note-history-text">{r.note}</p>
            {onReuse ? (
              <button type="button" className="btn btn-secondary" onClick={() => onReuse(r.note)}>
                もう一度依頼する
              </button>
            ) : null}
          </li>
        ))}
      </ol>
    </details>
  )
}
