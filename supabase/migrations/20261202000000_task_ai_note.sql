-- AIへのメモ（SPEC Phase 3、2026-12-02）
-- 本人が書く、連携先の AI への指示。AI は読むだけで、作成・変更はできない（DB で強制する）。
-- AI が追記するメモ（memo）と分けることで、指示が埋もれず、AI に書き換えられることもない。
alter table public.tasks add column ai_note text not null default ''
  check (char_length(ai_note) <= 2000);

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
    if new.ai_note <> '' then
      raise exception 'AI へのメモは本人だけが書けます' using errcode = '42501';
    end if;
    return new;
  end if;
  -- UPDATE：タイトル・日付・締め切り・完了・メモの追記だけ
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
  return new;
end;
$$;
