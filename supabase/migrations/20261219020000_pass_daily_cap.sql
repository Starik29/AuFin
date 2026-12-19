-- AuFin: у пропуска на время лимит 100 переводов в день (календарный день по
-- времени Хельсинки), одинаковый для любого пропуска; общего лимита на срок нет.
-- Работает после 20261219000000_accounts.sql, выполнен ли до этого
-- 20261219010000_pass_total_cap.sql или нет.

alter table public.profiles drop column if exists pass_remaining;
alter table public.profiles
  add column if not exists pass_daily_cap integer not null default 100 check (pass_daily_cap > 0);

-- Начало текущих суток по Хельсинки.
create or replace function public.helsinki_day_start()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (date_trunc('day', now() at time zone 'Europe/Helsinki')) at time zone 'Europe/Helsinki';
$$;

create or replace function public.translation_status()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p              public.profiles;
  pass_active    boolean;
  used_today     integer;
  allowed        boolean;
begin
  select * into p from public.profiles where id = auth.uid();
  if not found then
    return json_build_object('allowed', false, 'reason', 'no_profile');
  end if;

  pass_active := coalesce(p.pass_until > now(), false);
  select count(*) into used_today from public.usage_events
   where user_id = p.id and source = 'pass' and created_at >= public.helsinki_day_start();

  allowed := p.is_admin or p.trial_remaining > 0
             or (pass_active and used_today < p.pass_daily_cap) or p.pack_balance > 0;

  return json_build_object(
    'allowed',          allowed,
    -- trial_used_up:     закончились бесплатные и ничего не куплено;
    -- pass_daily_limit:  пропуск действует, но дневной лимит исчерпан;
    -- paid_used_up:      закончились купленные переводы.
    'reason',           case
                          when allowed then null
                          when pass_active then 'pass_daily_limit'
                          when p.pass_until is null and not exists (
                            select 1 from public.usage_events
                             where user_id = p.id and source in ('pass', 'pack')
                          ) then 'trial_used_up'
                          else 'paid_used_up'
                        end,
    'is_admin',         p.is_admin,
    'trial_remaining',  p.trial_remaining,
    'pack_balance',     p.pack_balance,
    'pass_until',       p.pass_until,
    'pass_used_today',  used_today,
    'pass_daily_cap',   p.pass_daily_cap
  );
end;
$$;

-- Порядок списания: администратор -> пробные -> пропуск (до дневного лимита) -> пакет.
create or replace function public.consume_translation(p_audio_seconds integer default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  p          public.profiles;
  used_today integer;
  src        text;
begin
  select * into p from public.profiles where id = auth.uid() for update;
  if not found then
    return json_build_object('ok', false, 'reason', 'no_profile');
  end if;

  select count(*) into used_today from public.usage_events
   where user_id = p.id and source = 'pass' and created_at >= public.helsinki_day_start();

  if p.is_admin then
    src := 'admin';
  elsif p.trial_remaining > 0 then
    src := 'trial';
    update public.profiles set trial_remaining = trial_remaining - 1 where id = p.id;
  elsif coalesce(p.pass_until > now(), false) and used_today < p.pass_daily_cap then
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

revoke execute on function public.helsinki_day_start()          from public, anon, authenticated;
revoke execute on function public.translation_status()         from public, anon;
revoke execute on function public.consume_translation(integer) from public, anon;
grant  execute on function public.translation_status()         to authenticated;
grant  execute on function public.consume_translation(integer) to authenticated;
