-- AuFin: списание по 1 минуте (раньше — шагами по 2 минуты).
-- Запускать после 20261225020000_slot_token.sql: SQL Editor -> New query -> вставить всё -> Run.
--
-- * Остатки и лимиты в базе теперь хранятся в минутах. Старые значения умножаются
--   на 2, поэтому у всех остаётся столько же минут, сколько было.
-- * Одна запись стоит 1 минуту за каждую начатую минуту.
-- * Всё выполняется целиком или не выполняется совсем. Повторный запуск безопасен:
--   остатки второй раз не удваиваются.
-- * Прежняя версия сайта продолжает работать: для неё функции отдают и старые поля
--   (в шагах по 2 минуты), см. пометки «старый сайт».

begin;

-- 1. Перевод остатков, лимитов и журнала в минуты (только при первом запуске).
do $$
begin
  if to_regclass('public.translation_slots') is null or to_regclass('public.trial_claims') is null then
    raise exception 'Сначала выполните 20261225010000_abuse_limits.sql и 20261225020000_slot_token.sql.';
  end if;

  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'profiles' and column_name = 'trial_remaining') then
    raise notice 'Остатки уже в минутах, пересчёт пропущен.';
    return;
  end if;

  alter table public.profiles rename column trial_remaining  to trial_minutes;
  alter table public.profiles rename column pack_balance     to pack_minutes;
  alter table public.profiles rename column pass_daily_cap   to pass_daily_minutes;
  alter table public.profiles rename column daily_free_units to daily_free_minutes;
  update public.profiles
     set trial_minutes      = trial_minutes * 2,
         pack_minutes       = pack_minutes * 2,
         pass_daily_minutes = pass_daily_minutes * 2,
         daily_free_minutes = daily_free_minutes * 2;
  alter table public.profiles alter column trial_minutes      set default 0;
  alter table public.profiles alter column pass_daily_minutes set default 200;

  alter table public.app_settings drop constraint if exists app_settings_trial_units_new_check;
  alter table public.app_settings drop constraint if exists app_settings_pass_daily_cap_check;
  alter table public.app_settings rename column trial_units_new to trial_minutes_new;
  alter table public.app_settings rename column pass_daily_cap  to pass_daily_minutes;
  update public.app_settings
     set trial_minutes_new  = trial_minutes_new * 2,
         pass_daily_minutes = pass_daily_minutes * 2;
  alter table public.app_settings alter column trial_minutes_new  set default 10;
  alter table public.app_settings alter column pass_daily_minutes set default 200;
  alter table public.app_settings
    add constraint app_settings_trial_minutes_new_check  check (trial_minutes_new between 0 and 20000),
    add constraint app_settings_pass_daily_minutes_check check (pass_daily_minutes between 1 and 20000);

  -- Журнал: каждая прежняя строка — это 2 списанные минуты.
  alter table public.usage_events add column minutes integer not null default 2 check (minutes > 0);
  alter table public.usage_events alter column minutes drop default;

  alter table public.recordings rename column units_charged to minutes_charged;
  update public.recordings set minutes_charged = minutes_charged * 2;
end;
$$;

-- 2. Списать p_minutes минут. Порядок прежний: администратор -> суточные ->
--    разовые бесплатные -> пропуск -> пакет. Возвращает, сколько удалось списать.
--    Вызывать только из других функций, профиль уже заблокирован (for update).
drop function if exists public._spend_units(uuid, integer, integer);
create or replace function public._spend_minutes(p_user uuid, p_minutes integer, p_seconds integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  p          public.profiles;
  pass_today integer;
  free_today integer;
  spent      integer := 0;
  part       integer;
  src        text;
begin
  select * into p from public.profiles where id = p_user;
  if not found or p.is_blocked then
    return 0;
  end if;
  select coalesce(sum(minutes) filter (where source = 'pass'), 0),
         coalesce(sum(minutes) filter (where source = 'daily'), 0)
    into pass_today, free_today
    from public.usage_events
   where user_id = p_user and created_at >= public.helsinki_day_start();

  foreach src in array array['admin', 'daily', 'trial', 'pass', 'pack'] loop
    part := least(p_minutes - spent, case src
      when 'admin' then case when p.is_admin then p_minutes else 0 end
      when 'daily' then p.daily_free_minutes - free_today
      when 'trial' then p.trial_minutes
      when 'pass'  then case when coalesce(p.pass_until > now(), false) then p.pass_daily_minutes - pass_today else 0 end
      when 'pack'  then p.pack_minutes
    end);
    if part > 0 then
      if src = 'trial' then
        update public.profiles set trial_minutes = trial_minutes - part where id = p_user;
      elsif src = 'pack' then
        update public.profiles set pack_minutes = pack_minutes - part where id = p_user;
      end if;
      insert into public.usage_events (user_id, source, audio_seconds, minutes) values (p_user, src, p_seconds, part);
      spent := spent + part;
    end if;
  end loop;
  return spent;
end;
$$;

-- 3. Проверка перед обработкой части: осталась ли хоть одна минута и не превышены ли 30 минут.
--    Если осталась 1 минута, а часть длиннее, её всё равно обрабатываем: записанное не теряется.
create or replace function public.recording_precheck(p_recording_id uuid, p_seconds numeric)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r       public.recordings;
  total   numeric;
  needed  integer;
  st      json;
begin
  select * into r from public.recordings where id = p_recording_id;
  if found and r.user_id <> auth.uid() then
    return json_build_object('allowed', false, 'reason', 'not_owner');
  end if;

  total := coalesce(r.seconds, 0) + greatest(p_seconds, 0);
  if total > 1800 + 60 then
    return json_build_object('allowed', false, 'reason', 'too_long');
  end if;

  needed := greatest(ceil(total / 60.0)::integer, 1) - coalesce(r.minutes_charged, 0);
  if needed <= 0 then
    return json_build_object('allowed', true, 'reason', null);
  end if;

  st := public.translation_status();
  return json_build_object('allowed', (st->>'allowed')::boolean, 'reason', st->>'reason');
end;
$$;

-- 4. Учесть обработанную часть: добавить секунды и списать недостающие минуты.
create or replace function public.consume_recording_chunk(p_recording_id uuid, p_seconds numeric)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid     uuid := auth.uid();
  r       public.recordings;
  total   numeric;
  needed  integer;
  spent   integer;
begin
  if uid is null then
    return json_build_object('ok', false, 'reason', 'no_user');
  end if;
  perform 1 from public.profiles where id = uid for update;
  if not found then
    return json_build_object('ok', false, 'reason', 'no_profile');
  end if;

  insert into public.recordings (id, user_id) values (p_recording_id, uid)
  on conflict (id) do nothing;
  select * into r from public.recordings where id = p_recording_id for update;
  if r.user_id <> uid then
    return json_build_object('ok', false, 'reason', 'not_owner');
  end if;

  total  := r.seconds + greatest(p_seconds, 0);
  needed := greatest(ceil(total / 60.0)::integer, 1) - r.minutes_charged;
  spent  := 0;
  if needed > 0 then
    spent := public._spend_minutes(uid, needed, round(p_seconds)::integer);
  end if;

  update public.recordings
     set seconds = total, minutes_charged = minutes_charged + spent
   where id = p_recording_id;

  return json_build_object(
    'ok',              spent >= greatest(needed, 0),
    'charged',         spent,
    'total_seconds',   total,
    'minutes_charged', r.minutes_charged + spent
  );
end;
$$;

-- Самая первая функция списания, сайт её давно не вызывает.
drop function if exists public.consume_translation(integer);

-- 5. Состояние для сайта: всё в минутах, плюс сколько уже потрачено (для «из скольки»).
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
  pass_today     integer;
  free_today     integer;
  trial_used     integer;
  pack_used      integer;
  allowed        boolean;
begin
  select * into p from public.profiles where id = auth.uid();
  if not found then
    return json_build_object('allowed', false, 'reason', 'no_profile');
  end if;

  pass_active := coalesce(p.pass_until > now(), false);
  select coalesce(sum(minutes) filter (where source = 'pass'  and created_at >= day_start), 0),
         coalesce(sum(minutes) filter (where source = 'daily' and created_at >= day_start), 0),
         coalesce(sum(minutes) filter (where source = 'trial'), 0),
         coalesce(sum(minutes) filter (where source = 'pack'), 0)
    into pass_today, free_today, trial_used, pack_used
    from public.usage_events
   where user_id = p.id;

  allowed := not p.is_blocked and (
               p.is_admin or free_today < p.daily_free_minutes or p.trial_minutes > 0
               or (pass_active and pass_today < p.pass_daily_minutes) or p.pack_minutes > 0);

  return json_build_object(
    'allowed',          allowed,
    'reason',           case
                          when allowed then null
                          when p.is_blocked then 'blocked'
                          when pass_active then 'pass_daily_limit'
                          when p.daily_free_minutes > 0 then 'daily_free_limit'
                          when p.pass_until is null and not exists (
                            select 1 from public.usage_events
                             where user_id = p.id and source in ('pass', 'pack')
                          ) then 'trial_used_up'
                          else 'paid_used_up'
                        end,
    'is_admin',           p.is_admin,
    'is_manager',         p.is_manager,
    'trial_minutes',      p.trial_minutes,
    'trial_used_minutes', trial_used,
    'pack_minutes',       p.pack_minutes,
    'pack_used_minutes',  pack_used,
    'pass_until',         p.pass_until,
    'pass_used_minutes',  pass_today,
    'pass_daily_minutes', p.pass_daily_minutes,
    'daily_free_minutes', p.daily_free_minutes,
    'daily_used_minutes', free_today,
    'next_reset',         day_start + interval '1 day',
    -- старый сайт: шаги по 2 минуты
    'trial_remaining',    p.trial_minutes / 2,
    'pack_balance',       p.pack_minutes / 2,
    'pass_used_today',    pass_today / 2,
    'pass_daily_cap',     p.pass_daily_minutes / 2,
    'daily_free_units',   p.daily_free_minutes / 2,
    'daily_used_today',   free_today / 2
  );
end;
$$;

-- 6. Новые аккаунты и пробные минуты.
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
  insert into public.profiles (id, trial_minutes, pass_daily_minutes)
  values (new.id, 0, coalesce(s.pass_daily_minutes, 200));
  if new.email_confirmed_at is not null then
    perform public.grant_trial(new.id, new.email);
  end if;
  return new;
end;
$$;

create or replace function public.grant_trial(p_user_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed integer;
begin
  if p_email is null or public.is_blocked_email_domain(p_email) then
    return;
  end if;
  insert into public.trial_claims (email_hash)
  values (encode(sha256(convert_to(public.normalize_email(p_email), 'UTF8')), 'hex'))
  on conflict do nothing;
  get diagnostics claimed = row_count;
  if claimed = 1 then
    update public.profiles
       set trial_minutes = greatest(trial_minutes,
             coalesce((select trial_minutes_new from public.app_settings), 10))
     where id = p_user_id;
  end if;
end;
$$;

-- 7. Выдача минут владельцем в SQL Editor (вызов прежний, минуты теперь точные).
create or replace function public.grant_free_minutes(
  p_email   text,
  p_minutes integer default 200,
  p_note    text    default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid;
  m   integer := greatest(p_minutes, 0);
begin
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    raise exception 'Аккаунт % не найден. Сначала создайте его (Authentication -> Users -> Add user).', p_email;
  end if;
  update public.profiles
     set trial_minutes = m,
         promo         = true,
         promo_note    = coalesce(p_note, promo_note)
   where id = uid;
  return format('%s: %s мин', p_email, m);
end;
$$;

create or replace function public.grant_daily_minutes(
  p_email   text,
  p_minutes integer default 200,
  p_note    text    default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid;
  m   integer := greatest(p_minutes, 0);
begin
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    raise exception 'Аккаунт % не найден. Сначала создайте его (Authentication -> Users -> Add user).', p_email;
  end if;
  update public.profiles
     set daily_free_minutes = m,
         promo              = promo or m > 0,
         promo_note         = coalesce(p_note, promo_note)
   where id = uid;
  return format('%s: %s мин в сутки', p_email, m);
end;
$$;

drop view if exists public.promo_accounts;
create view public.promo_accounts
with (security_invoker = true) as
select u.email,
       p.promo_note         as note,
       p.daily_free_minutes as daily_minutes,
       (select coalesce(sum(e.minutes), 0) from public.usage_events e
         where e.user_id = p.id and e.source = 'daily'
           and e.created_at >= public.helsinki_day_start()) as daily_used_today,
       p.trial_minutes      as minutes_left,
       (select coalesce(sum(e.minutes), 0) from public.usage_events e
         where e.user_id = p.id and e.source in ('trial', 'daily')) as minutes_used_total,
       u.last_sign_in_at
  from public.profiles p
  join auth.users u on u.id = p.id
 where p.promo
 order by u.email;
revoke all on public.promo_accounts from public, anon, authenticated;

-- 8. «Управление»: статистика.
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
  m_today   integer;
  m_7d      integer;
  m_total   integer;
  result    json;
begin
  perform public._require_manager();
  select * into s from public.app_settings;
  select coalesce(sum(minutes) filter (where created_at >= day_start), 0),
         coalesce(sum(minutes) filter (where created_at >= day_start - interval '6 days'), 0),
         coalesce(sum(minutes), 0)
    into m_today, m_7d, m_total
    from public.usage_events;

  select json_build_object(
    'users_total',     (select count(*) from public.profiles),
    'users_today',     (select count(*) from public.profiles where created_at >= day_start),
    'users_7d',        (select count(*) from public.profiles where created_at >= day_start - interval '6 days'),
    'active_today',    (select count(distinct user_id) from public.usage_events where created_at >= day_start),
    'active_7d',       (select count(distinct user_id) from public.usage_events where created_at >= day_start - interval '6 days'),
    'minutes_today',   m_today,
    'minutes_7d',      m_7d,
    'minutes_total',   m_total,
    'audio_minutes_today', (select coalesce(round(sum(seconds) / 60.0), 0) from public.recordings where created_at >= day_start),
    'audio_minutes_total', (select coalesce(round(sum(seconds) / 60.0), 0) from public.recordings),
    'minutes_by_source_today', (select coalesce(json_object_agg(source, n), '{}'::json) from (
                          select source, sum(minutes) n from public.usage_events
                           where created_at >= day_start group by source) t),
    'minutes_by_source_total', (select coalesce(json_object_agg(source, n), '{}'::json) from (
                          select source, sum(minutes) n from public.usage_events group by source) t),
    'days', (select json_agg(json_build_object(
                       'day',     to_char(d at time zone 'Europe/Helsinki', 'DD.MM'),
                       'users',   (select count(*) from public.profiles
                                    where created_at >= d and created_at < d + interval '1 day'),
                       'minutes', m,
                       'units',   m / 2)  -- старый сайт
                     order by d desc)
               from generate_series(day_start - interval '13 days', day_start, interval '1 day') d
               cross join lateral (select coalesce(sum(minutes), 0)::integer as m from public.usage_events
                                    where created_at >= d and created_at < d + interval '1 day') u),
    'settings', json_build_object(
                  'trial_minutes_new',  s.trial_minutes_new,
                  'pass_daily_minutes', s.pass_daily_minutes,
                  'daily_reset_hour',   s.daily_reset_hour,
                  -- старый сайт
                  'trial_units_new',    s.trial_minutes_new / 2,
                  'pass_daily_cap',     s.pass_daily_minutes / 2),
    'day_start',  day_start,
    'next_reset', day_start + interval '1 day',
    -- старый сайт: шаги по 2 минуты
    'units_today', m_today / 2,
    'units_7d',    m_7d / 2,
    'units_total', m_total / 2,
    'by_source_today', (select coalesce(json_object_agg(source, n), '{}'::json) from (
                          select source, sum(minutes) / 2 n from public.usage_events
                           where created_at >= day_start group by source) t),
    'by_source_total', (select coalesce(json_object_agg(source, n), '{}'::json) from (
                          select source, sum(minutes) / 2 n from public.usage_events group by source) t)
  ) into result;
  return result;
end;
$$;

-- 9. «Управление»: список аккаунтов.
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
           p.trial_minutes, p.pack_minutes, p.pass_until, p.pass_daily_minutes,
           p.daily_free_minutes, p.promo_note as note,
           e.minutes_today, e.daily_used_minutes, e.minutes_total,
           -- старый сайт: шаги по 2 минуты
           p.trial_minutes / 2      as trial_remaining,
           p.pack_minutes / 2       as pack_balance,
           p.pass_daily_minutes / 2 as pass_daily_cap,
           p.daily_free_minutes / 2 as daily_free_units,
           e.minutes_today / 2      as units_today,
           e.daily_used_minutes / 2 as daily_used_today,
           e.minutes_total / 2      as units_total
      from public.profiles p
      join auth.users u on u.id = p.id
      cross join lateral (
        select coalesce(sum(minutes) filter (where created_at >= day_start), 0)::integer as minutes_today,
               coalesce(sum(minutes) filter (where created_at >= day_start and source = 'daily'), 0)::integer as daily_used_minutes,
               coalesce(sum(minutes), 0)::integer as minutes_total
          from public.usage_events
         where user_id = p.id
      ) e
     where coalesce(p_search, '') = '' or u.email ilike '%' || p_search || '%'
     order by p.created_at desc
     limit 200
  ) t;
  return result;
end;
$$;

-- 10. «Управление»: изменить аккаунт. Передаются только меняемые поля:
--     daily_minutes, trial_minutes, pack_minutes, pass_days (продлить от сейчас, 0 = снять),
--     is_admin (без лимита), is_blocked, note. pack_units — старый сайт (шаги по 2 минуты).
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
    daily_free_minutes = case when c ? 'daily_minutes'
                           then greatest((c->>'daily_minutes')::integer, 0)
                           else daily_free_minutes end,
    trial_minutes      = case when c ? 'trial_minutes'
                           then greatest((c->>'trial_minutes')::integer, 0)
                           else trial_minutes end,
    pack_minutes       = case when c ? 'pack_minutes' then greatest((c->>'pack_minutes')::integer, 0)
                              when c ? 'pack_units'   then greatest((c->>'pack_units')::integer, 0) * 2
                              else pack_minutes end,
    pass_until         = case when c ? 'pass_days' then
                             case when (c->>'pass_days')::numeric > 0
                                  then now() + make_interval(days => (c->>'pass_days')::integer)
                                  else null end
                           else pass_until end,
    is_admin           = case when c ? 'is_admin'   then (c->>'is_admin')::boolean   else is_admin end,
    is_blocked         = case when c ? 'is_blocked' then (c->>'is_blocked')::boolean else is_blocked end,
    promo_note         = case when c ? 'note' then nullif(trim(c->>'note'), '') else promo_note end,
    promo              = promo or (c ? 'daily_minutes' and (c->>'daily_minutes')::numeric > 0)
                               or (c ? 'trial_minutes' and (c->>'trial_minutes')::numeric > 0)
   where id = p_user;

  return json_build_object('ok', true);
end;
$$;

-- 11. «Управление»: общие настройки. pass_daily_cap — старый сайт (шаги по 2 минуты).
create or replace function public.admin_update_settings(p_changes jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  c   jsonb := coalesce(p_changes, '{}'::jsonb);
  cap integer := coalesce((c->>'pass_daily_minutes')::integer, (c->>'pass_daily_cap')::integer * 2);
begin
  perform public._require_manager();
  update public.app_settings set
    trial_minutes_new  = case when c ? 'trial_minutes_new'
                           then greatest((c->>'trial_minutes_new')::integer, 0)
                           else trial_minutes_new end,
    pass_daily_minutes = coalesce(cap, pass_daily_minutes),
    daily_reset_hour   = case when c ? 'daily_reset_hour'
                           then (c->>'daily_reset_hour')::integer else daily_reset_hour end,
    updated_at         = now()
   where id;  -- Supabase запрещает update без where
  -- Лимит пропуска действует для всех аккаунтов сразу.
  if cap is not null then
    update public.profiles set pass_daily_minutes = cap where pass_daily_minutes <> cap;
  end if;
  return json_build_object('ok', true);
end;
$$;

-- 12. Права (у остальных функций они сохраняются при create or replace).
revoke execute on function public._spend_minutes(uuid, integer, integer) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
