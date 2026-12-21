-- AuFin: защита бесплатных переводов от злоупотреблений.
-- Запускать после 20261219020000_pass_daily_cap.sql: SQL Editor -> New query -> Run.
--
-- 1. 5 бесплатных переводов даются один раз на почтовый ящик, а не на аккаунт:
--    ivan+1@gmail.com, i.van@gmail.com и ivan@googlemail.com считаются одним
--    ящиком. Выдаются только после подтверждения почты. Одноразовые почтовые
--    сервисы (mailinator и т. п.) бесплатных переводов не получают.
-- 2. Один перевод за раз на пользователя: раньше можно было отправить 20
--    запросов одновременно при 1 оставшемся переводе и получить все 20.
-- 3. Лимит частоты: не больше 5 запросов в минуту; без оплаты не больше 20
--    попыток в сутки (распознавание речи стоит денег даже без перевода).

-- ---------------------------------------------------------------------------
-- 1. Пробные переводы: один раз на нормализованный адрес почты.
-- ---------------------------------------------------------------------------

-- Кому уже выдан пробный пакет. Храним только хэш адреса (SHA-256), не саму
-- почту. Строки не удаляются вместе с аккаунтом: иначе удалить аккаунт и
-- зарегистрироваться снова было бы способом получить ещё 5 переводов.
create table public.trial_claims (
  email_hash  text        primary key,
  claimed_at  timestamptz not null default now()
);

-- Одноразовые почтовые сервисы. Добавлять: insert into public.blocked_email_domains values ('example.com');
-- Поддомены тоже блокируются (x.mailinator.com).
create table public.blocked_email_domains (
  domain text primary key check (domain = lower(domain))
);

alter table public.trial_claims          enable row level security;
alter table public.blocked_email_domains enable row level security;
revoke all on public.trial_claims, public.blocked_email_domains from anon, authenticated;

insert into public.blocked_email_domains (domain) values
  ('10minutemail.com'), ('10minutemail.net'), ('20minutemail.com'), ('33mail.com'),
  ('anonaddy.me'), ('burnermail.io'), ('byom.de'), ('dispostable.com'),
  ('dropmail.me'), ('emailondeck.com'), ('fakeinbox.com'), ('fakemail.net'),
  ('getairmail.com'), ('getnada.com'), ('guerrillamail.biz'), ('guerrillamail.com'),
  ('guerrillamail.de'), ('guerrillamail.info'), ('guerrillamail.net'), ('guerrillamail.org'),
  ('guerrillamailblock.com'), ('grr.la'), ('harakirimail.com'), ('inboxkitten.com'),
  ('mail.tm'), ('mail7.io'), ('mailcatch.com'), ('maildrop.cc'),
  ('mailinator.com'), ('mailinator.net'), ('mailnesia.com'), ('mailpoof.com'),
  ('mailsac.com'), ('mintemail.com'), ('mohmal.com'), ('moakt.com'),
  ('mytemp.email'), ('nada.email'), ('sharklasers.com'), ('spam4.me'),
  ('spambox.us'), ('spamgourmet.com'), ('temp-mail.io'), ('temp-mail.org'),
  ('tempail.com'), ('tempmail.com'), ('tempmail.dev'), ('tempmail.net'),
  ('tempmailo.com'), ('tempr.email'), ('throwawaymail.com'), ('tmail.ws'),
  ('tmpmail.net'), ('tmpmail.org'), ('trashmail.com'), ('trashmail.de'),
  ('trashmail.net'), ('wegwerfmail.de'), ('yopmail.com'), ('yopmail.fr'),
  ('yopmail.net'), ('emailfake.com'), ('crazymailing.com'), ('minuteinbox.com'),
  ('luxusmail.org'), ('1secmail.com'), ('1secmail.net'), ('1secmail.org'),
  ('esiix.com'), ('xojxe.com'), ('wwjmp.com'), ('vjuum.com'), ('laafd.com'),
  ('txcct.com'), ('rteet.com'), ('dpptd.com')
on conflict do nothing;

-- Приводит адрес к виду "один ящик = одна строка":
-- регистр не важен; всё после "+" отбрасывается; у Gmail точки не важны и
-- googlemail.com = gmail.com.
create function public.normalize_email(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  e      text := lower(trim(p_email));
  local  text;
  domain text;
begin
  if e is null or position('@' in e) = 0 then
    return e;
  end if;
  local  := split_part(e, '@', 1);
  domain := substr(e, length(local) + 2);
  local  := split_part(local, '+', 1);
  if domain in ('gmail.com', 'googlemail.com') then
    local  := replace(local, '.', '');
    domain := 'gmail.com';
  end if;
  return local || '@' || domain;
end;
$$;

create function public.is_blocked_email_domain(p_email text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.blocked_email_domains b
     where lower(split_part(p_email, '@', 2)) = b.domain
        or lower(split_part(p_email, '@', 2)) like ('%.' || b.domain)
  );
$$;

-- Выдаёт 5 пробных переводов, если этот ящик их ещё не получал.
create function public.grant_trial(p_user_id uuid, p_email text)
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
    update public.profiles set trial_remaining = 5 where id = p_user_id;
  end if;
end;
$$;

-- Все, кто уже зарегистрирован, считаются получившими пробный пакет
-- (у них он уже есть), чтобы их вариации адреса не получили ещё один.
insert into public.trial_claims (email_hash)
select distinct encode(sha256(convert_to(public.normalize_email(email), 'UTF8')), 'hex')
  from auth.users
 where email is not null
on conflict do nothing;

-- Новые профили создаются без пробных переводов; они выдаются при
-- подтверждении почты.
alter table public.profiles alter column trial_remaining set default 0;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  if new.email_confirmed_at is not null then
    perform public.grant_trial(new.id, new.email);
  end if;
  return new;
end;
$$;

create function public.handle_user_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.grant_trial(new.id, new.email);
  return new;
end;
$$;

create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.handle_user_confirmed();

-- ---------------------------------------------------------------------------
-- 2-3. Один перевод за раз и лимит частоты.
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists busy_until timestamptz;

-- Журнал попыток (включая неудачные). Хранится 2 суток.
create table public.translation_attempts (
  id         bigint generated always as identity primary key,
  user_id    uuid        not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index translation_attempts_user_time on public.translation_attempts (user_id, created_at desc);
alter table public.translation_attempts enable row level security;
revoke all on public.translation_attempts from anon, authenticated;

-- Вызывается сервером перед распознаванием речи. Если можно переводить,
-- занимает "слот" пользователя (до 2 минут) и возвращает translation_status.
-- Иначе allowed = false и reason:
--   trial_used_up / paid_used_up / pass_daily_limit / no_profile — нет переводов;
--   busy         — предыдущий перевод ещё идёт;
--   rate_limited — слишком часто (retry_after — через сколько секунд можно).
create function public.begin_translation()
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  p           public.profiles;
  st          json;
  paying      boolean;
  last_minute integer;
  last_day    integer;
  oldest      timestamptz;
begin
  select * into p from public.profiles where id = auth.uid() for update;
  if not found then
    return json_build_object('allowed', false, 'reason', 'no_profile');
  end if;

  st := public.translation_status();
  if not (st->>'allowed')::boolean then
    return st;
  end if;
  if p.is_admin then
    return st;
  end if;

  if p.busy_until > now() then
    return json_build_object('allowed', false, 'reason', 'busy',
      'retry_after', ceil(extract(epoch from p.busy_until - now()))::int);
  end if;

  delete from public.translation_attempts
   where user_id = p.id and created_at < now() - interval '2 days';

  select count(*) into last_minute from public.translation_attempts
   where user_id = p.id and created_at > now() - interval '1 minute';
  if last_minute >= 5 then
    select min(created_at) into oldest from public.translation_attempts
     where user_id = p.id and created_at > now() - interval '1 minute';
    return json_build_object('allowed', false, 'reason', 'rate_limited',
      'retry_after', greatest(1, ceil(extract(epoch from oldest + interval '1 minute' - now()))::int));
  end if;

  paying := coalesce(p.pass_until > now(), false) or p.pack_balance > 0;
  if not paying then
    select count(*), min(created_at) into last_day, oldest from public.translation_attempts
     where user_id = p.id and created_at > now() - interval '24 hours';
    if last_day >= 20 then
      return json_build_object('allowed', false, 'reason', 'rate_limited',
        'retry_after', greatest(1, ceil(extract(epoch from oldest + interval '24 hours' - now()))::int));
    end if;
  end if;

  insert into public.translation_attempts (user_id) values (p.id);
  update public.profiles set busy_until = now() + interval '2 minutes' where id = p.id;
  return st;
end;
$$;

-- Освобождает слот (вызывается сервером в конце запроса, успешного или нет).
create function public.end_translation()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles set busy_until = null where id = auth.uid();
$$;

revoke execute on function public.normalize_email(text)            from public, anon, authenticated;
revoke execute on function public.is_blocked_email_domain(text)    from public, anon, authenticated;
revoke execute on function public.grant_trial(uuid, text)          from public, anon, authenticated;
revoke execute on function public.handle_new_user()                from public, anon, authenticated;
revoke execute on function public.handle_user_confirmed()          from public, anon, authenticated;
revoke execute on function public.begin_translation()              from public, anon;
revoke execute on function public.end_translation()                from public, anon;
grant  execute on function public.begin_translation()              to authenticated;
grant  execute on function public.end_translation()                to authenticated;
