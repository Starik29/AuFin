-- AuFin: управляющий аккаунт и страница «Управление».
-- Запускать после 20261222010000_daily_free_minutes.sql.
-- Управляющий: статистика, управление аккаунтами и лимитами, время обнуления,
-- передача полномочий. Управляющий всегда один.

-- 1. Роли и блокировка.
alter table public.profiles
  add column if not exists is_manager boolean not null default false,
  add column if not exists is_blocked boolean not null default false;
create unique index if not exists profiles_single_manager on public.profiles (is_manager) where is_manager;

-- 2. Общие настройки (одна строка).
create table if not exists public.app_settings (
  id                  boolean     primary key default true check (id),
  trial_units_new     integer     not null default 5   check (trial_units_new between 0 and 10000),
  pass_daily_cap      integer     not null default 100 check (pass_daily_cap between 1 and 10000),
  daily_reset_hour    integer     not null default 0   check (daily_reset_hour between 0 and 23),
  updated_at          timestamptz not null default now()
);
insert into public.app_settings (id) values (true) on conflict (id) do nothing;
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

-- 3. Начало текущих «суток» по Хельсинки с учётом часа обнуления.
create or replace function public.helsinki_day_start()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  with s as (select coalesce((select daily_reset_hour from public.app_settings), 0) as h)
  select (date_trunc('day', (now() at time zone 'Europe/Helsinki') - make_interval(hours => s.h))
          + make_interval(hours => s.h)) at time zone 'Europe/Helsinki'
    from s;
$$;
revoke execute on function public.helsinki_day_start() from public, anon, authenticated;

-- 4. Новые аккаунты получают пробные переводы и лимит пропуска из настроек.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.app_settings;
begin
  select * into s from public.app_settings;
  insert into public.profiles (id, trial_remaining, pass_daily_cap)
  values (new.id, coalesce(s.trial_units_new, 5), coalesce(s.pass_daily_cap, 100));
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 5. Списание: заблокированный аккаунт не может тратить переводы.
create or replace function public._spend_units(p_user uuid, p_units integer, p_seconds integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  p          public.profiles;
  day_start  timestamptz := public.helsinki_day_start();
  pass_today integer;
  free_today integer;
  spent      integer := 0;
  src        text;
begin
  while spent < p_units loop
    select * into p from public.profiles where id = p_user;
    select count(*) filter (where source = 'pass'), count(*) filter (where source = 'daily')
      into pass_today, free_today
      from public.usage_events
     where user_id = p_user and created_at >= day_start;

    if p.is_blocked then
      exit;
    elsif p.is_admin then
      src := 'admin';
    elsif free_today < p.daily_free_units then
      src := 'daily';
    elsif p.trial_remaining > 0 then
      src := 'trial';
      update public.profiles set trial_remaining = trial_remaining - 1 where id = p_user;
    elsif coalesce(p.pass_until > now(), false) and pass_today < p.pass_daily_cap then
      src := 'pass';
    elsif p.pack_balance > 0 then
      src := 'pack';
      update public.profiles set pack_balance = pack_balance - 1 where id = p_user;
    else
      exit;
    end if;

    insert into public.usage_events (user_id, source, audio_seconds) values (p_user, src, p_seconds);
    spent := spent + 1;
  end loop;
  return spent;
end;
$$;
revoke execute on function public._spend_units(uuid, integer, integer) from public, anon, authenticated;

-- 6. Состояние для сайта (+ is_manager, блокировка, время следующего обнуления).
create or replace function public.translation_status()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p              public.profiles;
  day_start      timestamptz := public.helsinki_day_start();
  pass_active    boolean;
  used_today     integer;
  free_today     integer;
  allowed        boolean;
begin
  select * into p from public.profiles where id = auth.uid();
  if not found then
    return json_build_object('allowed', false, 'reason', 'no_profile');
  end if;

  pass_active := coalesce(p.pass_until > now(), false);
  select count(*) filter (where source = 'pass'), count(*) filter (where source = 'daily')
    into used_today, free_today
    from public.usage_events
   where user_id = p.id and created_at >= day_start;

  allowed := not p.is_blocked and (
               p.is_admin or free_today < p.daily_free_units or p.trial_remaining > 0
               or (pass_active and used_today < p.pass_daily_cap) or p.pack_balance > 0);

  return json_build_object(
    'allowed',          allowed,
    'reason',           case
                          when allowed then null
                          when p.is_blocked then 'blocked'
                          when pass_active then 'pass_daily_limit'
                          when p.daily_free_units > 0 then 'daily_free_limit'
                          when p.pass_until is null and not exists (
                            select 1 from public.usage_events
                             where user_id = p.id and source in ('pass', 'pack')
                          ) then 'trial_used_up'
                          else 'paid_used_up'
                        end,
    'is_admin',          p.is_admin,
    'is_manager',        p.is_manager,
    'trial_remaining',   p.trial_remaining,
    'pack_balance',      p.pack_balance,
    'pass_until',        p.pass_until,
    'pass_used_today',   used_today,
    'pass_daily_cap',    p.pass_daily_cap,
    'daily_free_units',  p.daily_free_units,
    'daily_used_today',  free_today,
    'next_reset',        day_start + interval '1 day'
  );
end;
$$;
revoke execute on function public.translation_status() from public, anon;
grant  execute on function public.translation_status() to authenticated;

-- 7. Проверка: вызывающий — управляющий.
create or replace function public._require_manager()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce((select is_manager from public.profiles where id = auth.uid()), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function public._require_manager() from public, anon, authenticated;

-- 8. Статистика.
create or replace function public.admin_overview()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := public.helsinki_day_start();
  s         public.app_settings;
  result    json;
begin
  perform public._require_manager();
  select * into s from public.app_settings;

  select json_build_object(
    'users_total',     (select count(*) from public.profiles),
    'users_today',     (select count(*) from public.profiles where created_at >= day_start),
    'users_7d',        (select count(*) from public.profiles where created_at >= day_start - interval '6 days'),
    'active_today',    (select count(distinct user_id) from public.usage_events where created_at >= day_start),
    'active_7d',       (select count(distinct user_id) from public.usage_events where created_at >= day_start - interval '6 days'),
    'units_today',     (select count(*) from public.usage_events where created_at >= day_start),
    'units_7d',        (select count(*) from public.usage_events where created_at >= day_start - interval '6 days'),
    'units_total',     (select count(*) from public.usage_events),
    'audio_minutes_today', (select coalesce(round(sum(seconds) / 60.0), 0) from public.recordings where created_at >= day_start),
    'audio_minutes_total', (select coalesce(round(sum(seconds) / 60.0), 0) from public.recordings),
    'by_source_today', (select coalesce(json_object_agg(source, n), '{}'::json) from (
                          select source, count(*) n from public.usage_events
                           where created_at >= day_start group by source) t),
    'by_source_total', (select coalesce(json_object_agg(source, n), '{}'::json) from (
                          select source, count(*) n from public.usage_events group by source) t),
    'days', (select json_agg(json_build_object(
                       'day',   to_char(d at time zone 'Europe/Helsinki', 'DD.MM'),
                       'users', (select count(*) from public.profiles
                                  where created_at >= d and created_at < d + interval '1 day'),
                       'units', (select count(*) from public.usage_events
                                  where created_at >= d and created_at < d + interval '1 day'))
                     order by d desc)
               from generate_series(day_start - interval '13 days', day_start, interval '1 day') d),
    'settings', json_build_object(
                  'trial_units_new',  s.trial_units_new,
                  'pass_daily_cap',   s.pass_daily_cap,
                  'daily_reset_hour', s.daily_reset_hour),
    'day_start',  day_start,
    'next_reset', day_start + interval '1 day'
  ) into result;
  return result;
end;
$$;

-- 9. Список аккаунтов (поиск по почте).
create or replace function public.admin_users(p_search text default '')
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := public.helsinki_day_start();
  result    json;
begin
  perform public._require_manager();
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json) into result
  from (
    select p.id, u.email, p.created_at, u.last_sign_in_at,
           u.email_confirmed_at is not null as confirmed,
           p.is_manager, p.is_admin, p.is_blocked,
           p.trial_remaining, p.pack_balance, p.pass_until, p.pass_daily_cap,
           p.daily_free_units, p.promo_note as note,
           (select count(*) from public.usage_events e
             where e.user_id = p.id and e.created_at >= day_start) as units_today,
           (select count(*) from public.usage_events e
             where e.user_id = p.id and e.source = 'daily' and e.created_at >= day_start) as daily_used_today,
           (select count(*) from public.usage_events e where e.user_id = p.id) as units_total
      from public.profiles p
      join auth.users u on u.id = p.id
     where coalesce(p_search, '') = '' or u.email ilike '%' || p_search || '%'
     order by p.created_at desc
     limit 200
  ) t;
  return result;
end;
$$;

-- 10. Изменить аккаунт. Передаются только меняемые поля:
--     daily_minutes, trial_minutes, pack_units, pass_days (продлить от сейчас, 0 = снять),
--     is_admin (без лимита), is_blocked, note.
create or replace function public.admin_update_user(p_user uuid, p_changes jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  c jsonb := coalesce(p_changes, '{}'::jsonb);
begin
  perform public._require_manager();
  if not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'not_found';
  end if;
  if p_user = auth.uid() and coalesce((c->>'is_blocked')::boolean, false) then
    raise exception 'cannot_block_self';
  end if;

  update public.profiles set
    daily_free_units = case when c ? 'daily_minutes'
                         then ceil(greatest((c->>'daily_minutes')::numeric, 0) / 2)::integer
                         else daily_free_units end,
    trial_remaining  = case when c ? 'trial_minutes'
                         then ceil(greatest((c->>'trial_minutes')::numeric, 0) / 2)::integer
                         else trial_remaining end,
    pack_balance     = case when c ? 'pack_units'
                         then greatest((c->>'pack_units')::integer, 0)
                         else pack_balance end,
    pass_until       = case when c ? 'pass_days' then
                           case when (c->>'pass_days')::numeric > 0
                                then now() + make_interval(days => (c->>'pass_days')::integer)
                                else null end
                         else pass_until end,
    is_admin         = case when c ? 'is_admin'   then (c->>'is_admin')::boolean   else is_admin end,
    is_blocked       = case when c ? 'is_blocked' then (c->>'is_blocked')::boolean else is_blocked end,
    promo_note       = case when c ? 'note' then nullif(trim(c->>'note'), '') else promo_note end,
    promo            = promo or (c ? 'daily_minutes' and (c->>'daily_minutes')::numeric > 0)
                             or (c ? 'trial_minutes' and (c->>'trial_minutes')::numeric > 0)
   where id = p_user;

  return json_build_object('ok', true);
end;
$$;

-- 11. Общие настройки: пробные минуты новым аккаунтам, лимит пропуска, час обнуления.
create or replace function public.admin_update_settings(p_changes jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  c jsonb := coalesce(p_changes, '{}'::jsonb);
begin
  perform public._require_manager();
  update public.app_settings set
    trial_units_new  = case when c ? 'trial_minutes_new'
                         then ceil(greatest((c->>'trial_minutes_new')::numeric, 0) / 2)::integer
                         else trial_units_new end,
    pass_daily_cap   = case when c ? 'pass_daily_cap'
                         then (c->>'pass_daily_cap')::integer else pass_daily_cap end,
    daily_reset_hour = case when c ? 'daily_reset_hour'
                         then (c->>'daily_reset_hour')::integer else daily_reset_hour end,
    updated_at       = now();
  -- Лимит пропуска действует для всех аккаунтов сразу.
  if c ? 'pass_daily_cap' then
    update public.profiles set pass_daily_cap = (c->>'pass_daily_cap')::integer;
  end if;
  return json_build_object('ok', true);
end;
$$;

-- 12. Передать полномочия управляющего другому аккаунту (сам управляющий их теряет).
create or replace function public.admin_transfer_manager(p_email text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
begin
  perform public._require_manager();
  select u.id into target
    from auth.users u join public.profiles p on p.id = u.id
   where lower(u.email) = lower(trim(p_email)) and u.email_confirmed_at is not null;
  if target is null then
    raise exception 'target_not_found';
  end if;
  if target = auth.uid() then
    raise exception 'same_account';
  end if;
  update public.profiles set is_manager = false where id = auth.uid();
  update public.profiles set is_manager = true, is_blocked = false where id = target;
  return json_build_object('ok', true);
end;
$$;

revoke execute on function public.admin_overview()                        from public, anon;
revoke execute on function public.admin_users(text)                       from public, anon;
revoke execute on function public.admin_update_user(uuid, jsonb)          from public, anon;
revoke execute on function public.admin_update_settings(jsonb)            from public, anon;
revoke execute on function public.admin_transfer_manager(text)            from public, anon;
grant  execute on function public.admin_overview()                        to authenticated;
grant  execute on function public.admin_users(text)                       to authenticated;
grant  execute on function public.admin_update_user(uuid, jsonb)          to authenticated;
grant  execute on function public.admin_update_settings(jsonb)            to authenticated;
grant  execute on function public.admin_transfer_manager(text)            to authenticated;
