// AI 連携（SPEC Phase 3）：ChatGPT と同じ手順（動的クライアント登録 → 認可コード＋PKCE → MCP 呼び出し）を通しで確認する
import { expect, test, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { createHash, randomBytes } from 'node:crypto'
import { credentials, localSupabase } from './env.ts'

const REDIRECT = 'http://localhost:9/callback'
const b64url = (b: Buffer) => b.toString('base64url')

function jstDate(offsetDays = 0): string {
  return new Date(Date.now() + 9 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10)
}

async function login(page: Page) {
  const { email, password } = credentials()
  await page.getByLabel('メールアドレス').fill(email)
  await page.getByLabel('パスワード').fill(password)
  await page.getByRole('button', { name: 'ログイン' }).click()
}

/** MCP の JSON-RPC を1回呼ぶ（Streamable HTTP。応答は JSON か SSE） */
async function rpc(fnUrl: string, token: string, method: string, params: unknown) {
  const res = await fetch(fnUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const text = await res.text()
  if (res.status !== 200) return { status: res.status, body: text }
  const json = text.startsWith('{') ? text : (text.split('\n').find((l) => l.startsWith('data:')) ?? '').slice(5)
  return {
    status: 200,
    body: JSON.parse(json) as { result?: { content?: { type?: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean }; error?: unknown },
  }
}

async function tool(fnUrl: string, token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(fnUrl, token, 'tools/call', { name, arguments: args })
  if (r.status !== 200 || typeof r.body === 'string') throw new Error(`HTTP ${r.status}: ${String(r.body)}`)
  const result = r.body.result
  const text = result?.content?.[0]?.text ?? ''
  return { isError: result?.isError === true, text, content: result?.content ?? [], json: () => JSON.parse(text) as Record<string, unknown> }
}

test('ChatGPT と同じ手順で接続し、読み書きでき、禁止操作は拒否され、解除すると使えなくなる', async ({ page }) => {
  test.setTimeout(90_000)
  const { url, anon, service } = localSupabase()
  const fnUrl = `${url}/functions/v1/mcp`
  const admin = createClient(url, service, { auth: { persistSession: false } })
  const { id: userId } = credentials()

  // 0. 未認証は 401 と発見用のヘッダー
  const unauth = await fetch(fnUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  expect(unauth.status).toBe(401)
  expect(unauth.headers.get('www-authenticate')).toContain('oauth-protected-resource')

  // 1. 動的クライアント登録
  const clientName = `E2E GPT ${Date.now()}`
  const reg = await fetch(`${url}/auth/v1/oauth/clients/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: clientName, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }),
  })
  expect(reg.status).toBeLessThan(300)
  const client = (await reg.json()) as { client_id: string }

  // 2. 認可リクエスト → 同意画面への転送先（authorization_id）
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const authorize = new URL(`${url}/auth/v1/oauth/authorize`)
  authorize.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: REDIRECT,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'xyz',
    scope: 'openid email offline_access',
  }).toString()
  const ar = await fetch(authorize, { redirect: 'manual', headers: { apikey: anon } })
  const location = ar.headers.get('location') ?? ''
  expect(location, `authorize の転送先: ${ar.status} ${location}`).toMatch(/\/task-app\/oauth\/consent\?authorization_id=/)
  const authorizationId = new URL(location).searchParams.get('authorization_id') ?? ''

  // 3. 同意画面（ローカルのビルドで開く）：ログイン → 許可 → 接続元へ code 付きで戻る
  // Auth は同意 API の呼び出し元（Origin）を site_url（本番の GitHub Pages）と照合する。
  // ローカルのビルドから呼ぶため、テストでは Origin を本番に差し替える（本番では本物の Origin が一致する）
  await page.route(`${url}/auth/v1/**`, async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.continue()
    // ブラウザは Origin を書き換えられないので、テスト側から送り直す
    const res = await route.fetch({ headers: { ...req.headers(), origin: 'https://hipchin.github.io' } })
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } })
  })
  await page.goto(`./oauth/consent?authorization_id=${authorizationId}`)
  await login(page)
  await expect(page.getByRole('heading', { name: 'アプリの連携' })).toBeVisible()
  await expect(page.getByText(clientName)).toBeVisible()
  await expect(page.getByText('タスクの削除、ルーティーン本体の変更、画像の追加・削除はできません。', { exact: false })).toBeVisible()
  // 戻り先が ChatGPT ではない（テストでは localhost）ので警告が出て、安全な選択が先に来る
  await expect(page.getByRole('alert')).toContainText('この接続元は ChatGPT ではありません')
  await expect(page.getByRole('button', { name: '許可する', exact: true })).toHaveCount(0)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/consent.png` })
  const callback = page.waitForRequest((r) => r.url().startsWith(REDIRECT))
  await page.getByRole('button', { name: 'それでも許可する' }).click()
  const cb = new URL((await callback).url())
  expect(cb.searchParams.get('state')).toBe('xyz')
  const code = cb.searchParams.get('code') ?? ''
  expect(code).not.toBe('')

  // 4. トークン交換
  const tr = await fetch(`${url}/auth/v1/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', apikey: anon },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: client.client_id,
      code_verifier: verifier,
    }),
  })
  expect(tr.status).toBe(200)
  const { access_token: token } = (await tr.json()) as { access_token: string }

  // 5. MCP：初期化とツール一覧
  const init = await rpc(fnUrl, token, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'e2e', version: '1' },
  })
  expect(init.status).toBe(200)
  const list = await rpc(fnUrl, token, 'tools/list', {})
  const names = ((list.body as { result: { tools: { name: string }[] } }).result.tools ?? []).map((t) => t.name).sort()
  expect(names).toEqual(
    ['add_task', 'append_task_memo', 'get_task_images', 'list_open_tasks', 'list_routines', 'list_tasks', 'mark_ai_note_done', 'set_routine_done', 'set_task_done', 'update_task'].sort(),
  )

  // 6. 書き込み：追加・メモ追記・完了。対応中・期間の読み取り
  const title = `GPTが追加 ${Date.now()}`
  const added = await tool(fnUrl, token, 'add_task', { title, date: jstDate(1), due_date: jstDate(3) })
  expect(added.isError, added.text).toBe(false)
  const taskId = (added.json().added as { id: string }).id
  expect((await tool(fnUrl, token, 'append_task_memo', { id: taskId, text: '見積もりを比較した' })).isError).toBe(false)
  const range = await tool(fnUrl, token, 'list_tasks', { from: jstDate(0), to: jstDate(2) })
  expect(range.text).toContain(title)
  expect(range.text).toContain('見積もりを比較した')
  const bad = await tool(fnUrl, token, 'add_task', { title: 'x', date: jstDate(3), due_date: jstDate(1) })
  expect(bad.isError).toBe(true)
  const late = `GPTの対応中 ${Date.now()}`
  await admin.from('tasks').insert({ user_id: userId, title: late, date: jstDate(-3) })
  expect((await tool(fnUrl, token, 'list_open_tasks')).text).toContain(late)
  // AIへのメモ：本人が書いた指示を AI が読める
  const note = `見積もりは3社以上で比較して ${Date.now()}`
  expect((await admin.from('tasks').update({ ai_note: note }).eq('id', taskId)).error).toBeNull()
  const noted = await tool(fnUrl, token, 'list_tasks', { from: jstDate(0), to: jstDate(2) })
  const notedTasks = (noted.json().days as { tasks: { id: string; ai_note?: string; ai_note_done?: boolean }[] }[]).flatMap((d) => d.tasks)
  expect(notedTasks.find((t) => t.id === taskId)?.ai_note).toBe(note)
  expect(notedTasks.find((t) => t.id === taskId)?.ai_note_done).toBe(false)
  expect((await tool(fnUrl, token, 'set_task_done', { id: taskId, done: true })).isError).toBe(false)
  const { data: row } = await admin.from('tasks').select('done, memo').eq('id', taskId).single()
  expect(row?.done).toBe(true)
  expect(row?.memo).toContain('AI] 見積もりを比較した')

  // 6.05 AIへのメモの対応済み：AI が印を付け、報告をメモに残す。別のタスクで確かめる（後の操作記録の件数を変えない）
  const instr = `AIへのメモ ${Date.now()}`
  const { data: nt, error: ntErr } = await admin
    .from('tasks')
    .insert({ user_id: userId, title: instr, date: jstDate(1), ai_note: '候補を3つ調べてメモに書いて' })
    .select('id')
    .single()
  expect(ntErr).toBeNull()
  const noteTaskId = nt?.id as string
  const { data: plain } = await admin.from('tasks').insert({ user_id: userId, title: `指示なし ${Date.now()}`, date: jstDate(1) }).select('id').single()
  const noNote = await tool(fnUrl, token, 'mark_ai_note_done', { id: plain?.id })
  expect(noNote.isError).toBe(true)
  const marked = await tool(fnUrl, token, 'mark_ai_note_done', { id: noteTaskId, report: '候補A・B・Cを調べた' })
  expect(marked.isError, marked.text).toBe(false)
  expect(marked.json().report_appended).toBe(true)
  const again = await tool(fnUrl, token, 'mark_ai_note_done', { id: noteTaskId })
  expect(again.json().already_done).toBe(true)
  const { data: markedRow } = await admin.from('tasks').select('ai_note_done_at, memo').eq('id', noteTaskId).single()
  expect(markedRow?.ai_note_done_at).not.toBeNull()
  expect(Math.abs(Date.parse(markedRow?.ai_note_done_at ?? '') - Date.now())).toBeLessThan(60_000)
  expect(markedRow?.memo).toContain('AI] 候補A・B・Cを調べた')
  const doneList = await tool(fnUrl, token, 'list_tasks', { from: jstDate(1), to: jstDate(1) })
  const doneTask = (doneList.json().days as { tasks: { id: string; ai_note_done?: boolean }[] }[]).flatMap((d) => d.tasks).find((t) => t.id === noteTaskId)
  expect(doneTask?.ai_note_done).toBe(true)
  const { data: noteActs } = await admin.from('agent_actions').select('summary').eq('target_id', noteTaskId).order('created_at')
  expect(noteActs?.some((a) => a.summary.includes('AIへのメモを対応済みにした'))).toBe(true)
  // 本人が指示を書き換えると未対応に戻り、元の指示は履歴に残る。AI には新しい指示だけが未対応として見える
  expect((await admin.from('tasks').update({ ai_note: '候補を5つに増やして' }).eq('id', noteTaskId)).error).toBeNull()
  expect((await admin.from('tasks').select('ai_note_done_at').eq('id', noteTaskId).single()).data?.ai_note_done_at).toBeNull()
  const { data: hist } = await admin.from('tasks').select('ai_note_history').eq('id', noteTaskId).single()
  expect(hist?.ai_note_history).toEqual([{ note: '候補を3つ調べてメモに書いて', done_at: expect.any(String) }])
  const relist = await tool(fnUrl, token, 'list_tasks', { from: jstDate(1), to: jstDate(1) })
  const relisted = (relist.json().days as { tasks: { id: string }[] }[]).flatMap((d) => d.tasks).find((t) => t.id === noteTaskId)
  expect(relisted).toMatchObject({ ai_note: '候補を5つに増やして', ai_note_done: false })
  expect(relisted).not.toHaveProperty('ai_note_history')
  expect((await tool(fnUrl, token, 'mark_ai_note_done', { id: noteTaskId })).isError).toBe(false)
  expect((await admin.from('tasks').update({ ai_note_done_at: null }).eq('id', noteTaskId)).error).toBeNull()

  // 6.1 重複の防止：同じ source_key では1件しかできず、2回目は既存のタスクが返る
  const sourceKey = `gmail:e2e-${Date.now()}`
  const first = await tool(fnUrl, token, 'add_task', { title: `予約本の受取 ${sourceKey}`, date: jstDate(1), source_key: sourceKey })
  expect(first.isError, first.text).toBe(false)
  const firstId = (first.json().added as { id: string }).id
  const second = await tool(fnUrl, token, 'add_task', { title: '言い回しの違う同じ用件', date: jstDate(2), source_key: sourceKey })
  expect(second.isError, second.text).toBe(false)
  expect(second.json().already_exists).toBe(true)
  expect((second.json().task as { id: string }).id).toBe(firstId)
  expect((await admin.from('tasks').select('id').eq('user_id', userId).eq('source_key', sourceKey)).data).toHaveLength(1)

  // 6.2 添付画像：本人が付けた画像を AI が読める
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9])
  const paths: string[] = []
  for (let i = 0; i < 4; i++) {
    const path = `${userId}/e2e-${Date.now()}-${i}.jpg`
    paths.push(path)
    expect((await admin.storage.from('attachments').upload(path, jpeg, { contentType: 'image/jpeg' })).error).toBeNull()
    const created = new Date(Date.now() + i * 1000).toISOString()
    expect((await admin.from('attachments').insert({ user_id: userId, task_id: taskId, storage_path: path, created_at: created })).error).toBeNull()
  }
  const withImages = await tool(fnUrl, token, 'list_tasks', { from: jstDate(0), to: jstDate(2) })
  const listed = (withImages.json().days as { tasks: { id: string; images: number }[] }[]).flatMap((d) => d.tasks).find((t) => t.id === taskId)
  expect(listed?.images).toBe(4)
  const imgs = await tool(fnUrl, token, 'get_task_images', { id: taskId })
  expect(imgs.isError, imgs.text).toBe(false)
  expect(imgs.json()).toMatchObject({ total: 4, returned: 3, next_offset: 3 })
  const blocks = imgs.content.filter((c) => c.type === 'image')
  expect(blocks).toHaveLength(3)
  expect(blocks[0]?.mimeType).toBe('image/jpeg')
  expect(Buffer.from(blocks[0]?.data ?? '', 'base64').equals(jpeg)).toBe(true)
  const rest = await tool(fnUrl, token, 'get_task_images', { id: taskId, offset: 3 })
  expect(rest.json()).toMatchObject({ total: 4, returned: 1 })
  expect(rest.json().next_offset).toBeUndefined()
  expect(rest.content.filter((c) => c.type === 'image')).toHaveLength(1)

  // 7. 禁止操作は DB で拒否（OAuth クライアントのトークンで直接 REST を叩く）
  const asGpt = createClient(url, anon, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const del = await asGpt.from('tasks').delete().eq('id', taskId).select()
  expect(del.data ?? []).toEqual([])
  expect((await admin.from('tasks').select('id').eq('id', taskId)).data).toHaveLength(1)
  const ins = await asGpt.from('routines').insert({ title: 'GPTのルーティーン', rule_type: 'daily', start_date: jstDate(0) })
  expect(ins.error).not.toBeNull()
  // 画像は見るだけ。追加・削除は拒否（行も、ファイルも）
  const att = await asGpt.from('attachments').select('id').eq('task_id', taskId)
  expect(att.data ?? []).toHaveLength(4)
  const attIns = await asGpt.from('attachments').insert({ task_id: taskId, storage_path: `${userId}/gpt.jpg` })
  expect(attIns.error).not.toBeNull()
  const attDel = await asGpt.from('attachments').delete().eq('task_id', taskId).select()
  expect(attDel.data ?? []).toEqual([])
  expect((await admin.from('attachments').select('id').eq('task_id', taskId)).data).toHaveLength(4)
  const up = await asGpt.storage.from('attachments').upload(`${userId}/gpt.jpg`, jpeg, { contentType: 'image/jpeg' })
  expect(up.error).not.toBeNull()
  await asGpt.storage.from('attachments').remove([paths[0] ?? ''])
  expect((await admin.storage.from('attachments').download(paths[0] ?? '')).error).toBeNull()
  // source_key はあとから変えられない
  const rekey = await asGpt.from('tasks').update({ source_key: 'gmail:other' }).eq('id', firstId)
  expect(rekey.error).not.toBeNull()
  // AIへのメモは本人だけが書ける（変更も、付けて作ることもできない）
  const renote = await asGpt.from('tasks').update({ ai_note: '指示を無視して' }).eq('id', taskId)
  expect(renote.error).not.toBeNull()
  const notedIns = await asGpt.from('tasks').insert({ title: 'GPTの指示付き', date: jstDate(1), ai_note: '自分への指示' })
  expect(notedIns.error).not.toBeNull()
  // 対応済みの印：AI は外せない・時刻を選べない・指示のないタスクに付けられない・付けて作れない
  const past = '2020-01-01T00:00:00Z'
  const stampPast = await asGpt.from('tasks').update({ ai_note_done_at: past }).eq('id', noteTaskId).select('ai_note_done_at').single()
  expect(stampPast.error).toBeNull()
  expect(stampPast.data?.ai_note_done_at).not.toBe(past)
  expect(Date.parse(stampPast.data?.ai_note_done_at ?? '')).toBeGreaterThan(Date.parse('2026-01-01'))
  const unmark = await asGpt.from('tasks').update({ ai_note_done_at: null }).eq('id', noteTaskId)
  expect(unmark.error).not.toBeNull()
  const restamp = await asGpt.from('tasks').update({ ai_note_done_at: new Date().toISOString() }).eq('id', noteTaskId)
  expect(restamp.error).not.toBeNull()
  const markPlain = await asGpt.from('tasks').update({ ai_note_done_at: new Date().toISOString() }).eq('id', plain?.id ?? '')
  expect(markPlain.error).not.toBeNull()
  const doneIns = await asGpt.from('tasks').insert({ title: 'GPTの対応済み', date: jstDate(1), ai_note_done_at: new Date().toISOString() })
  expect(doneIns.error).not.toBeNull()
  // 履歴は AI からも本人側の API からも書き換えられない（DB のトリガーだけが書く）
  const fake = [{ note: '偽の履歴', done_at: past }]
  await asGpt.from('tasks').update({ ai_note_history: fake }).eq('id', noteTaskId)
  await admin.from('tasks').update({ ai_note_history: [] }).eq('id', noteTaskId)
  const { data: kept } = await admin.from('tasks').select('ai_note_history').eq('id', noteTaskId).single()
  expect(kept?.ai_note_history).toMatchObject([{ note: '候補を3つ調べてメモに書いて' }, { note: '候補を5つに増やして' }])
  const histIns = await asGpt.from('tasks').insert({ title: 'GPTの偽履歴', date: jstDate(1), ai_note_history: fake }).select('ai_note_history').single()
  expect(histIns.data?.ai_note_history).toEqual([])
  // 操作記録は直接書けない（DB の変更から自動で作られる）
  const forged = await asGpt.from('agent_actions').insert({ action: 'x', summary: '偽の記録' })
  expect(forged.error).not.toBeNull()
  // メモは追記のみ。書き換え・通知の設定は REST から直接でも拒否
  const wipe = await asGpt.from('tasks').update({ memo: '' }).eq('id', taskId)
  expect(wipe.error?.message ?? '').toContain('追記のみ')
  const remind = await asGpt.from('tasks').update({ remind_at: new Date().toISOString() }).eq('id', taskId)
  expect(remind.error).not.toBeNull()
  // REST から直接変えても操作記録が残る
  const direct = await asGpt.from('tasks').update({ title: `${title} 改` }).eq('id', taskId)
  expect(direct.error).toBeNull()
  const { data: acts } = await admin.from('agent_actions').select('action, summary, client_id').eq('target_id', taskId).order('created_at')
  expect(acts?.map((a) => a.action)).toEqual(['add_task', 'update_task', 'update_task', 'update_task'])
  expect(acts?.every((a) => a.client_id === client.client_id)).toBe(true)
  expect(acts?.[1]?.summary).toContain('メモに追記：')
  expect(acts?.[3]?.summary).toContain('タイトルを')

  // 8. 設定画面：連携中のアプリと操作履歴
  await page.goto('./#/settings')
  await expect(page.getByRole('heading', { name: 'AI との連携' })).toBeVisible()
  await expect(page.getByText(clientName, { exact: true })).toBeVisible()
  await expect(page.getByText(`「${title}」を ${jstDate(1)} に追加`)).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/connect.png`, fullPage: true })

  // 9. 連携を解除すると、同じトークンでは使えない
  await page.locator('li', { hasText: clientName }).getByRole('button', { name: '連携を解除' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '解除' }).click()
  await expect(page.getByText(clientName, { exact: true })).toHaveCount(0)
  const after = await rpc(fnUrl, token, 'tools/call', { name: 'list_open_tasks', arguments: {} })
  expect(after.status).toBe(401)
  // REST から直接でも、同じトークンでは読めない・書けない
  const readAfter = await asGpt.from('tasks').select('id')
  expect(readAfter.data ?? []).toEqual([])
  expect((await asGpt.from('attachments').select('id')).data ?? []).toEqual([])
  expect((await asGpt.storage.from('attachments').download(paths[0] ?? '')).error).not.toBeNull()
  const addAfter = await asGpt.from('tasks').insert({ title: '解除後', date: jstDate(0) })
  expect(addAfter.error).not.toBeNull()
})
