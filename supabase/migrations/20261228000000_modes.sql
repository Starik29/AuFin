-- AuFin: режимы работы (Субтитры, По фразам, По предложениям, Конспект).
-- Запускать после 20261225030000_minute_billing.sql.
--
-- 1. В режиме «Субтитры» запись режется на куски по 3–8 секунд, поэтому
--    ограничение частоты поднято с 12 до 30 частей в минуту. Один запрос за раз
--    на пользователя остаётся.
-- 2. «Конспект»: во время записи только распознаётся оригинал (минуты списываются
--    как обычно), а переводится он после остановки. Перевод после остановки не
--    списывает минуты повторно, но его объём ограничен длиной уже оплаченной
--    записи: не больше 30 символов на секунду записи плюс 500 (обычная речь —
--    около 15 символов в секунду). Так перевести бесплатно лишний текст нельзя.

-- 1. Частота: 30 частей в минуту.
create or replace function public.begin_translation()
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  p           public.profiles;
  last_minute integer;
  oldest      timestamptz;
  token       uuid := gen_random_uuid();
  busy        timestamptz;
begin
  select * into p from public.profiles where id = auth.uid() for update;
  if not found then
    return json_build_object('allowed', false, 'reason', 'no_profile');
  end if;
  if p.is_admin then
    return json_build_object('allowed', true);
  end if;

  select s.busy_until into busy from public.translation_slots s where s.user_id = p.id;
  if busy > now() then
    return json_build_object('allowed', false, 'reason', 'busy',
      'retry_after', ceil(extract(epoch from busy - now()))::int);
  end if;

  delete from public.translation_attempts
   where user_id = p.id and created_at < now() - interval '1 day';

  select count(*), min(created_at) into last_minute, oldest from public.translation_attempts
   where user_id = p.id and created_at > now() - interval '1 minute';
  if last_minute >= 30 then
    return json_build_object('allowed', false, 'reason', 'rate_limited',
      'retry_after', greatest(1, ceil(extract(epoch from oldest + interval '1 minute' - now()))::int));
  end if;

  insert into public.translation_attempts (user_id) values (p.id);
  insert into public.translation_slots (user_id, token, busy_until)
  values (p.id, token, now() + interval '90 seconds')
  on conflict (user_id) do update set token = excluded.token, busy_until = excluded.busy_until;
  return json_build_object('allowed', true, 'token', token);
end;
$$;

-- 2. Учёт перевода конспекта.
alter table public.recordings add column if not exists summary_chars integer not null default 0;

create or replace function public.claim_summary(p_recording_id uuid, p_chars integer)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.recordings;
  allowed_chars integer;
begin
  if p_chars is null or p_chars <= 0 then
    return json_build_object('allowed', false, 'reason', 'bad_request');
  end if;
  select * into r from public.recordings
   where id = p_recording_id and user_id = auth.uid()
   for update;
  if not found then
    return json_build_object('allowed', false, 'reason', 'not_found');
  end if;
  -- Конспект переводится сразу после записи, а не через сутки.
  if r.created_at < now() - interval '3 hours' then
    return json_build_object('allowed', false, 'reason', 'expired');
  end if;
  allowed_chars := ceil(r.seconds)::integer * 30 + 500;
  if r.summary_chars + p_chars > allowed_chars then
    return json_build_object('allowed', false, 'reason', 'too_long');
  end if;
  update public.recordings set summary_chars = summary_chars + p_chars where id = r.id;
  return json_build_object('allowed', true);
end;
$$;

revoke execute on function public.claim_summary(uuid, integer) from public, anon;
grant  execute on function public.claim_summary(uuid, integer) to authenticated;
