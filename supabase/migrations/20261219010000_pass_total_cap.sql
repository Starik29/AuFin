-- AuFin: потолок пропуска на весь срок действия, а не в сутки.
-- Пропуск = pass_until (до какого момента действует) + pass_remaining (сколько
-- переводов осталось за весь срок). Запускать после 20261219000000_accounts.sql.

alter table public.profiles drop column pass_daily_cap;
alter table public.profiles
  add column pass_remaining integer not null default 0 check (pass_remaining >= 0);

create or replace function public.translation_status()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p           public.profiles;
  pass_active boolean;
  allowed     boolean;
begin
  select * into p from public.profiles where id = auth.uid();
  if not found then
    return json_build_object('allowed', false, 'reason', 'no_profile');
  end if;

  pass_active := coalesce(p.pass_until > now(), false);
  allowed := p.is_admin or p.trial_remaining > 0
             or (pass_active and p.pass_remaining > 0) or p.pack_balance > 0;

  return json_build_object(
    'allowed',         allowed,
    -- trial_used_up: закончились бесплатные и ничего не куплено;
    -- pass_limit:    пропуск действует, но его потолок исчерпан;
    -- paid_used_up:  закончились купленные переводы.
    'reason',          case
                         when allowed then null
                         when pass_active then 'pass_limit'
                         when p.pass_until is null and not exists (
                           select 1 from public.usage_events
                            where user_id = p.id and source in ('pass', 'pack')
                         ) then 'trial_used_up'
                         else 'paid_used_up'
                       end,
    'is_admin',        p.is_admin,
    'trial_remaining', p.trial_remaining,
    'pack_balance',    p.pack_balance,
    'pass_until',      p.pass_until,
    'pass_remaining',  p.pass_remaining
  );
end;
$$;

-- Порядок списания: администратор -> пробные -> пропуск -> пакет.
create or replace function public.consume_translation(p_audio_seconds integer default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  p   public.profiles;
  src text;
begin
  select * into p from public.profiles where id = auth.uid() for update;
  if not found then
    return json_build_object('ok', false, 'reason', 'no_profile');
  end if;

  if p.is_admin then
    src := 'admin';
  elsif p.trial_remaining > 0 then
    src := 'trial';
    update public.profiles set trial_remaining = trial_remaining - 1 where id = p.id;
  elsif coalesce(p.pass_until > now(), false) and p.pass_remaining > 0 then
    src := 'pass';
    update public.profiles set pass_remaining = pass_remaining - 1 where id = p.id;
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

revoke execute on function public.translation_status()         from public, anon;
revoke execute on function public.consume_translation(integer) from public, anon;
grant  execute on function public.translation_status()         to authenticated;
grant  execute on function public.consume_translation(integer) to authenticated;
