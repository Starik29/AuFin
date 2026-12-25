-- AuFin: бесплатный лимит, который возобновляется каждые сутки (по времени Хельсинки).
-- Запускать после 20261222000000_promo_accounts.sql.
-- 1 перевод = 2 минуты записи, 200 минут в сутки = 100 переводов в сутки.

-- 1. Сколько бесплатных переводов в сутки у аккаунта (0 = нет суточного лимита).
alter table public.profiles
  add column if not exists daily_free_units integer not null default 0 check (daily_free_units >= 0);

-- 2. Новый источник списания в журнале: 'daily'.
alter table public.usage_events drop constraint if exists usage_events_source_check;
alter table public.usage_events
  add constraint usage_events_source_check check (source in ('admin', 'daily', 'trial', 'pass', 'pack'));
create index if not exists usage_events_user_source_time on public.usage_events (user_id, source, created_at);

-- 3. Списание. Порядок: администратор -> суточные бесплатные -> пробные -> пропуск -> пакет.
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

    if p.is_admin then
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

-- 4. Состояние для сайта: можно ли переводить и сколько осталось.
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

  allowed := p.is_admin or free_today < p.daily_free_units or p.trial_remaining > 0
             or (pass_active and used_today < p.pass_daily_cap) or p.pack_balance > 0;

  return json_build_object(
    'allowed',          allowed,
    -- daily_free_limit:  суточный бесплатный лимит исчерпан, новые минуты завтра;
    -- trial_used_up:     закончились бесплатные и ничего не куплено;
    -- pass_daily_limit:  пропуск действует, но дневной лимит исчерпан;
    -- paid_used_up:      закончились купленные переводы.
    'reason',           case
                          when allowed then null
                          when pass_active then 'pass_daily_limit'
                          when p.daily_free_units > 0 then 'daily_free_limit'
                          when p.pass_until is null and not exists (
                            select 1 from public.usage_events
                             where user_id = p.id and source in ('pass', 'pack')
                          ) then 'trial_used_up'
                          else 'paid_used_up'
                        end,
    'is_admin',          p.is_admin,
    'trial_remaining',   p.trial_remaining,
    'pack_balance',      p.pack_balance,
    'pass_until',        p.pass_until,
    'pass_used_today',   used_today,
    'pass_daily_cap',    p.pass_daily_cap,
    'daily_free_units',  p.daily_free_units,
    'daily_used_today',  free_today
  );
end;
$$;
revoke execute on function public.translation_status() from public, anon;
grant  execute on function public.translation_status() to authenticated;

-- 5. Выдать аккаунту суточный бесплатный лимит (только владелец, в SQL Editor).
--    0 минут = отключить суточный лимит.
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
  uid   uuid;
  units integer := ceil(greatest(p_minutes, 0) / 2.0)::integer;
begin
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    raise exception 'Аккаунт % не найден. Сначала создайте его (Authentication -> Users -> Add user).', p_email;
  end if;

  update public.profiles
     set daily_free_units = units,
         promo            = promo or units > 0,
         promo_note       = coalesce(p_note, promo_note)
   where id = uid;

  return format('%s: %s мин в сутки (%s переводов в сутки)', p_email, units * 2, units);
end;
$$;
revoke execute on function public.grant_daily_minutes(text, integer, text) from public, anon, authenticated;

-- 6. Список бесплатных аккаунтов, теперь с суточным лимитом.
drop view if exists public.promo_accounts;
create view public.promo_accounts
with (security_invoker = true) as
select u.email,
       p.promo_note                                  as note,
       p.daily_free_units * 2                        as daily_minutes,
       (select count(*) from public.usage_events e
         where e.user_id = p.id and e.source = 'daily'
           and e.created_at >= public.helsinki_day_start()) * 2 as daily_used_today,
       p.trial_remaining * 2                         as minutes_left,
       (select count(*) from public.usage_events e
         where e.user_id = p.id and e.source in ('trial', 'daily')) * 2 as minutes_used_total,
       u.last_sign_in_at
  from public.profiles p
  join auth.users u on u.id = p.id
 where p.promo
 order by u.email;
revoke all on public.promo_accounts from public, anon, authenticated;
