-- AIへのメモの「対応済み」（2026-12-21、docs/plans/ai-note-done.md）
-- AI が ai_note の指示を実行したら印を付け、本人がアプリで見分けられるようにする。
-- AI ができるのは「未対応 → 対応済み」だけ。時刻は DB が決め、外すことはできない（DB で強制する）。
-- 本人が ai_note を書き換えたら、新しい指示として未対応に戻す。
alter table public.tasks add column ai_note_done_at timestamptz;

-- 本人が指示を書き換えたら未対応に戻す（AI は ai_note を変えられないので、本人の変更だけが対象になる）
create or replace function public.tasks_ai_note_reset() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.ai_note is distinct from old.ai_note then
    new.ai_note_done_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.tasks_ai_note_reset() from public, anon, authenticated;

create trigger tasks_ai_note_reset before update on public.tasks
  for each row execute function public.tasks_ai_note_reset();

create or replace function public.tasks_oauth_guard() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if not public.is_oauth_client() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.remind_at is not null or new.notified_at is not null or new.done then
      raise exception 'AI からは通知の設定や完了済みのタスクを作れません' using errcode = '42501';
    end if;
    if new.ai_note <> '' or new.ai_note_done_at is not null then
      raise exception 'AI へのメモは本人だけが書けます' using errcode = '42501';
    end if;
    return new;
  end if;
  -- UPDATE：タイトル・日付・締め切り・完了・メモの追記・AIへのメモの対応済みだけ
  if new.remind_at is distinct from old.remind_at
     or new.notified_at is distinct from old.notified_at
     or new.sort_order is distinct from old.sort_order
     or new.created_at is distinct from old.created_at
     or new.source_key is distinct from old.source_key
     or new.ai_note is distinct from old.ai_note then
    raise exception 'AI からは変更できない項目です' using errcode = '42501';
  end if;
  if new.memo is distinct from old.memo
     and left(new.memo, char_length(old.memo)) is distinct from old.memo then
    raise exception 'AI からはメモを書き換えられません（追記のみ）' using errcode = '42501';
  end if;
  if new.ai_note_done_at is distinct from old.ai_note_done_at then
    if old.ai_note_done_at is not null or new.ai_note_done_at is null then
      raise exception 'AI からは対応済みの印を外したり付け直したりできません' using errcode = '42501';
    end if;
    if old.ai_note = '' then
      raise exception 'AI へのメモがないタスクには対応済みの印を付けられません' using errcode = '42501';
    end if;
    -- 時刻は AI の指定ではなく DB の今の時刻にする
    new.ai_note_done_at := now();
  end if;
  return new;
end;
$$;

-- 操作記録に「AIへのメモを対応済みにした」を加える（ほかは 20261111020000_mcp_hardening.sql と同じ）
create or replace function public.tasks_audit() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  parts text[] := '{}';
begin
  if not public.is_oauth_client() then
    return null;
  end if;
  if tg_op = 'INSERT' then
    perform public.record_agent_action('add_task', new.id, format('「%s」を %s に追加', new.title, new.date));
    return null;
  end if;
  if new.done is distinct from old.done then
    parts := parts || (case when new.done then '完了にした' else '未完了に戻した' end);
  end if;
  if new.title is distinct from old.title then
    parts := parts || format('タイトルを「%s」に変更', new.title);
  end if;
  if new.date is distinct from old.date then
    parts := parts || format('日付を %s に変更', new.date);
  end if;
  if new.due_date is distinct from old.due_date then
    parts := parts || format('締め切りを %s に変更', coalesce(new.due_date::text, 'なし'));
  end if;
  if new.memo is distinct from old.memo then
    parts := parts || format('メモに追記：%s', btrim(substr(new.memo, char_length(old.memo) + 1)));
  end if;
  if new.ai_note_done_at is distinct from old.ai_note_done_at then
    parts := parts || 'AIへのメモを対応済みにした'::text;
  end if;
  if array_length(parts, 1) is not null then
    perform public.record_agent_action('update_task', new.id, format('「%s」の%s', old.title, array_to_string(parts, '、')));
  end if;
  return null;
end;
$$;
revoke all on function public.tasks_audit() from public, anon, authenticated;
