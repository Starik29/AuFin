-- AuFin: аккаунты, 5 пробных переводов и учёт использования.
-- Запускать один раз в Supabase: SQL Editor -> New query -> вставить -> Run.

-- 1. Профиль пользователя: остатки и права.
create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  created_at       timestamptz not null default now(),
  is_admin         boolean     not null default false,                -- без лимитов
  trial_remaining  integer     not null default 5   check (trial_remaining >= 0),
  pack_balance     integer     not null default 0   check (pack_balance >= 0),
  pass_until       timestamptz,                                       -- пропуск действует до
  pass_daily_cap   integer     not null default 100 check (pass_daily_cap > 0)
);

-- 2. Журнал использования: только факт перевода, без текста и аудио.
create table public.usage_events (
  id             bigint generated always as identity primary key,
  user_id        uuid        not null references public.profiles (id) on delete cascade,
  created_at     timestamptz not null default now(),
  source         text        not null check (source in ('admin', 'trial', 'pass', 'pack')),
  audio_seconds  integer
);
create index usage_events_user_time on public.usage_events (user_id, created_at desc);

-- 3. Защита: пользователь может только читать свои строки. Менять остатки
--    напрямую нельзя никому из браузера, только через функции ниже.
alter table public.profiles     enable row level security;
alter table public.usage_events enable row level security;

revoke all on public.profiles, public.usage_events from anon, authenticated;
grant select on public.profiles, public.usage_events to authenticated;

create policy "Read own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy "Read own usage" on public.usage_events
  for select to authenticated using ((select auth.uid()) = user_id);

-- 4. Профиль создаётся автоматически при регистрации.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 5. Статус: можно ли переводить и сколько осталось.
create function public.translation_status()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p        public.profiles;
  used_24h integer;
  pass_ok  boolean;
  allowed  boolean;
begin
  select * into p from public.profiles where id = auth.uid();
  if not found then
    return json_build_object('allowed', false, 'reason', 'no_profile');
  end if;

  select count(*) into used_24h from public.usage_events
   where user_id = p.id and source = 'pass' and created_at > now() - interval '24 hours';

  pass_ok := coalesce(p.pass_until > now(), false) and used_24h < p.pass_daily_cap;
  allowed := p.is_admin or p.trial_remaining > 0 or pass_ok or p.pack_balance > 0;

  return json_build_object(
    'allowed',         allowed,
    'reason',          case
                         when allowed then null
                         when coalesce(p.pass_until > now(), false) then 'pass_daily_cap'
                         else 'no_credits'
                       end,
    'is_admin',        p.is_admin,
    'trial_remaining', p.trial_remaining,
    'pack_balance',    p.pack_balance,
    'pass_until',      p.pass_until,
    'pass_used_24h',   used_24h,
    'pass_daily_cap',  p.pass_daily_cap
  );
end;
$$;

-- 6. Списание одного перевода (вызывается сервером после успешного перевода).
--    Порядок: администратор -> пробные -> пропуск -> пакет.
create function public.consume_translation(p_audio_seconds integer default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  p        public.profiles;
  used_24h integer;
  src      text;
begin
  select * into p from public.profiles where id = auth.uid() for update;
  if not found then
    return json_build_object('ok', false, 'reason', 'no_profile');
  end if;

  select count(*) into used_24h from public.usage_events
   where user_id = p.id and source = 'pass' and created_at > now() - interval '24 hours';

  if p.is_admin then
    src := 'admin';
  elsif p.trial_remaining > 0 then
    src := 'trial';
    update public.profiles set trial_remaining = trial_remaining - 1 where id = p.id;
  elsif coalesce(p.pass_until > now(), false) and used_24h < p.pass_daily_cap then
    src := 'pass';
  elsif p.pack_balance > 0 then
    src := 'pack';
    update public.profiles set pack_balance = pack_balance - 1 where id = p.id;
  else
    return json_build_object('ok', false, 'reason', 'no_credits');
  end if;

  insert into public.usage_events (user_id, source, audio_seconds)
  values (p.id, src, p_audio_seconds);

  return json_build_object('ok', true, 'source', src);
end;
$$;

-- 7. Кто может вызывать функции: только вошедшие пользователи.
revoke execute on function public.handle_new_user()                 from public, anon, authenticated;
revoke execute on function public.translation_status()              from public, anon;
revoke execute on function public.consume_translation(integer)      from public, anon;
grant  execute on function public.translation_status()              to authenticated;
grant  execute on function public.consume_translation(integer)      to authenticated;
