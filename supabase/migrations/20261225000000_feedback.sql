-- AuFin: отзывы пользователей.
-- Запускать после 20261223000000_manager.sql: SQL Editor -> New query -> вставить -> Run.
-- Пользователь отправляет отзыв из приложения, читает отзывы только управляющий.

-- 1. Таблица. Прямого доступа из браузера нет, только через функции ниже.
create table if not exists public.feedback (
  id          bigint generated always as identity primary key,
  user_id     uuid        not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  message     text        not null check (char_length(message) between 1 and 2000),
  is_read     boolean     not null default false
);
create index if not exists feedback_user_time on public.feedback (user_id, created_at desc);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;

-- 2. Отправить отзыв: до 2000 символов, не больше 10 за 24 часа с одного аккаунта.
--    Заблокированные аккаунты тоже могут писать.
create or replace function public.submit_feedback(p_message text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_text text := btrim(coalesce(p_message, ''), E' \t\r\n');
begin
  -- Блокировка строки профиля: параллельные запросы не обойдут лимит.
  perform 1 from public.profiles where id = v_user for update;
  if not found then
    raise exception 'no_profile';
  end if;
  if v_text = '' then
    raise exception 'feedback_empty';
  end if;
  if char_length(v_text) > 2000 then
    raise exception 'feedback_too_long';
  end if;
  if (select count(*) from public.feedback
       where user_id = v_user and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'feedback_limit';
  end if;
  insert into public.feedback (user_id, message) values (v_user, v_text);
  return json_build_object('ok', true);
end;
$$;

-- 3. Для управляющего: последние 200 отзывов (сначала непрочитанные) и число непрочитанных.
create or replace function public.admin_feedback()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result json;
begin
  perform public._require_manager();
  select json_build_object(
    'unread', (select count(*) from public.feedback where not is_read),
    'items',  (select coalesce(json_agg(row_to_json(t) order by t.is_read, t.created_at desc), '[]'::json)
                 from (select f.id, f.created_at, f.message, f.is_read, u.email
                         from public.feedback f
                         join auth.users u on u.id = f.user_id
                        order by f.is_read, f.created_at desc
                        limit 200) t)
  ) into result;
  return result;
end;
$$;

-- 4. Для управляющего: отметить отзыв прочитанным или снова непрочитанным.
create or replace function public.admin_feedback_set_read(p_id bigint, p_read boolean)
returns json
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_manager();
  update public.feedback set is_read = coalesce(p_read, true) where id = p_id;
  if not found then
    raise exception 'feedback_not_found';
  end if;
  return json_build_object('ok', true);
end;
$$;

revoke execute on function public.submit_feedback(text)                    from public, anon;
revoke execute on function public.admin_feedback()                         from public, anon;
revoke execute on function public.admin_feedback_set_read(bigint, boolean) from public, anon;
grant  execute on function public.submit_feedback(text)                    to authenticated;
grant  execute on function public.admin_feedback()                         to authenticated;
grant  execute on function public.admin_feedback_set_read(bigint, boolean) to authenticated;
