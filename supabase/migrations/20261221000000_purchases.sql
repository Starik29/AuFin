-- AuFin: покупки через Stripe Checkout и зачисление пакетов и пропусков.
-- Запускать после 20261219020000_pass_daily_cap.sql: SQL Editor -> New query -> вставить -> Run.
--
-- В результате запуска будет одна строка со столбцом fulfill_secret: это ключ,
-- которым сервер подтверждает базе оплату. Скопируйте его в Vercel в переменную
-- SUPABASE_FULFILL_SECRET (не в чат). В базе хранится только его хеш.
-- Новый ключ (если старый потерян или раскрыт): select private.reset_fulfill_secret();
-- затем обновите переменную в Vercel и сделайте redeploy.

-- 1. Журнал покупок. Одна строка на оплаченную Checkout-сессию: повторное
--    уведомление от Stripe ничего не зачислит второй раз.
create table public.purchases (
  id                 bigint generated always as identity primary key,
  user_id            uuid        not null references public.profiles (id) on delete cascade,
  created_at         timestamptz not null default now(),
  product            text        not null check (product in ('pack_20', 'pack_100', 'pass_day', 'pass_week')),
  stripe_session_id  text        not null unique,
  amount_cents       integer,
  currency           text
);
create index purchases_user_time on public.purchases (user_id, created_at desc);

alter table public.purchases enable row level security;
revoke all on public.purchases from anon, authenticated;
grant select on public.purchases to authenticated;
create policy "Read own purchases" on public.purchases
  for select to authenticated using ((select auth.uid()) = user_id);

-- 2. Секрет сервера. Схема private не видна через API Supabase.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.fulfill_secret (
  id         boolean primary key default true check (id),  -- всегда одна строка
  hash       text        not null,                           -- sha256 ключа, hex
  created_at timestamptz not null default now()
);

create function private.reset_fulfill_secret()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  secret text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  insert into private.fulfill_secret (id, hash)
  values (true, encode(sha256(convert_to(secret, 'UTF8')), 'hex'))
  on conflict (id) do update set hash = excluded.hash, created_at = now();
  return secret;
end;
$$;
revoke execute on function private.reset_fulfill_secret() from public, anon, authenticated;

-- 3. Зачисление покупки. Вызывает только webhook сервера, с ключом из шага 2.
--    Что даёт каждый товар, задано здесь, а не на сервере:
--      pack_20 / pack_100 -> +20 / +100 к pack_balance (без срока);
--      pass_day / pass_week -> пропуск на 1 / 7 дней; если пропуск уже
--      действует, срок продлевается от его конца.
create function public.fulfill_purchase(
  p_secret       text,
  p_session_id   text,
  p_user_id      uuid,
  p_product      text,
  p_amount_cents integer default null,
  p_currency     text    default null
)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  expected text;
  inserted bigint;
begin
  select hash into expected from private.fulfill_secret where id;
  if expected is null
     or p_secret is null
     or encode(sha256(convert_to(p_secret, 'UTF8')), 'hex') <> expected then
    return json_build_object('ok', false, 'reason', 'bad_secret');
  end if;

  if not exists (select 1 from public.profiles where id = p_user_id) then
    return json_build_object('ok', false, 'reason', 'no_profile');
  end if;
  if p_product not in ('pack_20', 'pack_100', 'pass_day', 'pass_week') then
    return json_build_object('ok', false, 'reason', 'bad_product');
  end if;

  insert into public.purchases (user_id, product, stripe_session_id, amount_cents, currency)
  values (p_user_id, p_product, p_session_id, p_amount_cents, p_currency)
  on conflict (stripe_session_id) do nothing
  returning id into inserted;

  if inserted is null then
    return json_build_object('ok', true, 'duplicate', true);
  end if;

  case p_product
    when 'pack_20' then
      update public.profiles set pack_balance = pack_balance + 20 where id = p_user_id;
    when 'pack_100' then
      update public.profiles set pack_balance = pack_balance + 100 where id = p_user_id;
    when 'pass_day' then
      update public.profiles
         set pass_until = greatest(coalesce(pass_until, now()), now()) + interval '1 day'
       where id = p_user_id;
    when 'pass_week' then
      update public.profiles
         set pass_until = greatest(coalesce(pass_until, now()), now()) + interval '7 days'
       where id = p_user_id;
  end case;

  return json_build_object('ok', true, 'duplicate', false);
end;
$$;

-- У webhook нет вошедшего пользователя, поэтому он работает как anon;
-- защищает функцию ключ, а не роль.
revoke execute on function public.fulfill_purchase(text, text, uuid, text, integer, text) from public, authenticated;
grant  execute on function public.fulfill_purchase(text, text, uuid, text, integer, text) to anon;

-- 4. Создать ключ и показать его один раз.
select private.reset_fulfill_secret() as fulfill_secret;
