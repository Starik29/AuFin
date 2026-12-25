-- AuFin: бесплатные аккаунты для тестирования и рекламы.
-- Запускать после 20261221000000_long_recordings.sql.
-- Минуты начисляются как бесплатные переводы: 1 перевод = 2 минуты, 200 минут = 100 переводов.

-- 1. Пометка, что аккаунт выдан бесплатно (для тестирования или рекламы).
alter table public.profiles
  add column if not exists promo      boolean not null default false,
  add column if not exists promo_note text;

-- 2. Выдать аккаунту бесплатные минуты. Запускается только владельцем в SQL Editor,
--    пользователям сайта эта функция недоступна.
--    Повторный вызов не прибавляет, а выставляет остаток заново (например, снова 200 минут).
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
  uid   uuid;
  units integer := ceil(greatest(p_minutes, 0) / 2.0)::integer;
begin
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    raise exception 'Аккаунт % не найден. Сначала создайте его (Authentication -> Users -> Add user).', p_email;
  end if;

  update public.profiles
     set trial_remaining = units,
         promo           = true,
         promo_note      = coalesce(p_note, promo_note)
   where id = uid;

  return format('%s: %s мин (%s переводов)', p_email, units * 2, units);
end;
$$;

revoke execute on function public.grant_free_minutes(text, integer, text) from public, anon, authenticated;

-- 3. Список бесплатных аккаунтов: сколько минут осталось и сколько использовано.
--    Смотреть: select * from public.promo_accounts;
create or replace view public.promo_accounts
with (security_invoker = true) as
select u.email,
       p.promo_note                         as note,
       p.trial_remaining * 2                as minutes_left,
       (select count(*) from public.usage_events e
         where e.user_id = p.id and e.source = 'trial') * 2 as minutes_used,
       u.last_sign_in_at
  from public.profiles p
  join auth.users u on u.id = p.id
 where p.promo
 order by u.email;

revoke all on public.promo_accounts from public, anon, authenticated;
