-- AuFin: длинные записи (до 30 минут), нарезанные на части.
-- 1 перевод = каждые начатые 2 минуты одной записи.
-- Запускать после 20261219020000_pass_daily_cap.sql.

-- 1. Записи: сколько секунд уже обработано и сколько переводов списано.
create table public.recordings (
  id              uuid        primary key,
  user_id         uuid        not null references public.profiles (id) on delete cascade,
  created_at      timestamptz not null default now(),
  seconds         numeric     not null default 0 check (seconds >= 0),
  units_charged   integer     not null default 0 check (units_charged >= 0)
);
create index recordings_user on public.recordings (user_id, created_at desc);

alter table public.recordings enable row level security;
revoke all on public.recordings from anon, authenticated;
grant select on public.recordings to authenticated;
create policy "Read own recordings" on public.recordings
  for select to authenticated using ((select auth.uid()) = user_id);

-- 2. Внутренняя функция: списать N переводов. Порядок: администратор ->
--    пробные -> пропуск (до дневного лимита) -> пакет. Вызывать только из
--    других функций, профиль уже заблокирован (for update).
create function public._spend_units(p_user uuid, p_units integer, p_seconds integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  p          public.profiles;
  used_today integer;
  spent      integer := 0;
  src        text;
begin
  while spent < p_units loop
    select * into p from public.profiles where id = p_user;
    select count(*) into used_today from public.usage_events
     where user_id = p_user and source = 'pass' and created_at >= public.helsinki_day_start();

    if p.is_admin then
      src := 'admin';
    elsif p.trial_remaining > 0 then
      src := 'trial';
      update public.profiles set trial_remaining = trial_remaining - 1 where id = p_user;
    elsif coalesce(p.pass_until > now(), false) and used_today < p.pass_daily_cap then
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

-- 3. Проверка перед обработкой части: хватит ли переводов и не превышены ли 30 минут.
create function public.recording_precheck(p_recording_id uuid, p_seconds numeric)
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

  needed := greatest(ceil(total / 120.0)::integer, 1) - coalesce(r.units_charged, 0);
  if needed <= 0 then
    return json_build_object('allowed', true, 'reason', null);
  end if;

  st := public.translation_status();
  return json_build_object('allowed', (st->>'allowed')::boolean, 'reason', st->>'reason');
end;
$$;

-- 4. Учесть обработанную часть: добавить секунды и списать недостающие переводы.
create function public.consume_recording_chunk(p_recording_id uuid, p_seconds numeric)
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
  needed := greatest(ceil(total / 120.0)::integer, 1) - r.units_charged;
  spent  := 0;
  if needed > 0 then
    spent := public._spend_units(uid, needed, round(p_seconds)::integer);
  end if;

  update public.recordings
     set seconds = total, units_charged = units_charged + spent
   where id = p_recording_id;

  return json_build_object(
    'ok',            spent >= greatest(needed, 0),
    'charged',       spent,
    'total_seconds', total,
    'units_charged', r.units_charged + spent
  );
end;
$$;

revoke execute on function public._spend_units(uuid, integer, integer)        from public, anon, authenticated;
revoke execute on function public.recording_precheck(uuid, numeric)            from public, anon;
revoke execute on function public.consume_recording_chunk(uuid, numeric)       from public, anon;
grant  execute on function public.recording_precheck(uuid, numeric)            to authenticated;
grant  execute on function public.consume_recording_chunk(uuid, numeric)       to authenticated;
