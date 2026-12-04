-- GameWithWords: таблицы для синхронизации между устройствами.
-- Выполнить один раз: Supabase → SQL Editor → New query → вставить весь файл → Run.
-- Каждый пользователь видит и меняет только свои строки (Row Level Security).

-- Словари: свои и изменённые стартовые курсы (главы, станции, слова целиком, как в приложении)
create table if not exists public.dictionaries (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  dict_key   text        not null,              -- ключ словаря в приложении, например "u-mx2f..." или "tpl-ru-en"
  data       jsonb       not null,              -- сам словарь
  deleted    boolean     not null default false, -- удалён на одном устройстве — удалится и на других
  updated_at timestamptz not null default now(),
  primary key (user_id, dict_key)
);

-- Прогресс по словарю: пройденные станции и экзамены
create table if not exists public.progress (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  dict_key   text        not null,
  data       jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, dict_key)
);

-- Статистика каждого слова: ошибки, опечатки, серия, «отмыто»
create table if not exists public.word_stats (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  dict_key   text        not null,
  word       text        not null,
  data       jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, dict_key, word)
);

-- Настройки пользователя (режим, пороги, японская запись и т. п.; без ключей и голосов устройства)
create table if not exists public.settings (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade primary key,
  data       jsonb       not null,
  updated_at timestamptz not null default now()
);

-- Быстрая выборка «что изменилось с прошлого раза»
create index if not exists dictionaries_updated on public.dictionaries (user_id, updated_at);
create index if not exists progress_updated     on public.progress     (user_id, updated_at);
create index if not exists word_stats_updated   on public.word_stats   (user_id, updated_at);

-- Права доступа: только свои строки
alter table public.dictionaries enable row level security;
alter table public.progress     enable row level security;
alter table public.word_stats   enable row level security;
alter table public.settings     enable row level security;

drop policy if exists "own rows" on public.dictionaries;
drop policy if exists "own rows" on public.progress;
drop policy if exists "own rows" on public.word_stats;
drop policy if exists "own rows" on public.settings;

create policy "own rows" on public.dictionaries for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own rows" on public.progress     for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own rows" on public.word_stats   for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own rows" on public.settings     for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Привилегии: кому разрешены озвучка через сервер и AI через сервер.
-- Строка создаётся сама при регистрации (галочки выключены). Включает их только владелец приложения:
-- Supabase → Table Editor → permissions → поставить true в can_tts / can_ai нужному человеку.
create table if not exists public.permissions (
  user_id    uuid        not null references auth.users (id) on delete cascade primary key,
  email      text,
  can_tts    boolean     not null default false,
  can_ai     boolean     not null default false,
  updated_at timestamptz not null default now()
);
alter table public.permissions enable row level security;
-- пользователь может только ПРОЧИТАТЬ свою строку; менять права через приложение нельзя
drop policy if exists "read own permissions" on public.permissions;
create policy "read own permissions" on public.permissions for select to authenticated using (user_id = auth.uid());

-- при регистрации нового пользователя — строка прав с выключенными галочками
create or replace function public.create_permissions_row() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.permissions (user_id, email) values (new.id, new.email) on conflict (user_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created_permissions on auth.users;
create trigger on_auth_user_created_permissions after insert on auth.users
  for each row execute function public.create_permissions_row();

-- для уже зарегистрированных пользователей (если SQL выполняется повторно)
insert into public.permissions (user_id, email) select id, email from auth.users on conflict (user_id) do nothing;
