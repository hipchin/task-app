-- AIへのメモの履歴（2026-12-27、docs/plans/ai-note-history.md）
-- 対応済みのメモが新しい依頼に置き換わるとき、元のメモを履歴に残す。
-- 最新の対応済みメモは、次の依頼が書かれるまで ai_note に置いたままにする（MCP の応答と既存データを変えない）。
-- 形：古い順の [{"note": 文, "done_at": 対応した時刻}]
alter table public.tasks add column ai_note_history jsonb not null default '[]'::jsonb
  check (jsonb_typeof(ai_note_history) = 'array');

-- 履歴を書くのはこのトリガーだけ（本人・AI が送ってきた値は使わない）
create or replace function public.tasks_ai_note_reset() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if public.is_oauth_client() then
      new.ai_note_history := '[]'::jsonb;
    end if;
    return new;
  end if;
  new.ai_note_history := old.ai_note_history;
  -- 本人が指示を書き換えたら未対応に戻す
  if new.ai_note is distinct from old.ai_note then
    new.ai_note_done_at := null;
  end if;
  -- 対応済みだったメモは、書き換えでも同じ文での再依頼でも履歴に残す
  if old.ai_note_done_at is not null and new.ai_note_done_at is null then
    new.ai_note_history := old.ai_note_history
      || jsonb_build_object('note', old.ai_note, 'done_at', old.ai_note_done_at);
  end if;
  return new;
end;
$$;
revoke all on function public.tasks_ai_note_reset() from public, anon, authenticated;

drop trigger tasks_ai_note_reset on public.tasks;
create trigger tasks_ai_note_reset before insert or update on public.tasks
  for each row execute function public.tasks_ai_note_reset();
