-- AuFin: слот перевода освобождает только тот запрос, который его занял.
-- Запускать после 20261225010000_abuse_limits.sql.
--
-- Раньше end_translation() мог вызвать сам пользователь напрямую (через API
-- Supabase) и снять занятость, пока сервер ещё обрабатывает его запрос, — и
-- снова отправлять запросы параллельно. Теперь begin_translation() выдаёт
-- секретный токен слота; его знает только сервер, и end_translation(token)
-- освобождает слот только с этим токеном.
--
-- Слот хранится в отдельной таблице без доступа из браузера: столбцы profiles
-- пользователь может читать, и токен оттуда можно было бы прочитать.

create table if not exists public.translation_slots (
  user_id    uuid        primary key references public.profiles (id) on delete cascade,
  token      uuid        not null,
  busy_until timestamptz not null
);
alter table public.translation_slots enable row level security;
revoke all on public.translation_slots from anon, authenticated;

-- profiles.busy_until из прошлой миграции больше не нужен.
alter table public.profiles drop column if exists busy_until;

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
  if last_minute >= 12 then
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

-- Старую версию без токена убираем совсем.
drop function if exists public.end_translation();

create function public.end_translation(p_token uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.translation_slots
   where user_id = auth.uid() and token = p_token;
$$;

revoke execute on function public.begin_translation()   from public, anon;
revoke execute on function public.end_translation(uuid) from public, anon;
grant  execute on function public.begin_translation()   to authenticated;
grant  execute on function public.end_translation(uuid) to authenticated;
