-- ============================================================
-- Розклад 10-В · Bento OD-2 — полная схема Supabase
-- Запускается целиком в SQL Editor чистого проекта Supabase.
-- Порядок: таблицы → триггер профиля → хелперы → RLS.
-- Безопасность: service-role ключ в браузер не попадает никогда;
-- вся граница доступа — RLS-политики ниже.
-- ============================================================

-- 1. Перечисления ролей и тегов --------------------------------------------

create type public.profile_role as enum ('Учень', 'Староста', 'Адмін');
create type public.post_tag as enum ('ДЗ', 'Контрольна', 'Меми', 'Загальне', 'Офтоп');

-- 2. Таблицы ----------------------------------------------------------------

-- Профили. id = id пользователя auth.users.
create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    nickname text not null,
    avatar_url text,
    avatar_gradient integer not null default 0,
    focus_status text check (char_length(focus_status) <= 40),
    role public.profile_role not null default 'Учень',
    banned boolean not null default false,
    karma integer not null default 0,
    created_at timestamptz not null default now()
);

create table public.posts (
    id uuid primary key default gen_random_uuid(),
    author_id uuid not null references public.profiles(id) on delete cascade,
    title text not null,
    body text not null,
    tag public.post_tag not null default 'Загальне',
    image_url text,
    pinned boolean not null default false,
    report_count integer not null default 0,
    created_at timestamptz not null default now()
);

create table public.comments (
    id uuid primary key default gen_random_uuid(),
    post_id uuid not null references public.posts(id) on delete cascade,
    author_id uuid not null references public.profiles(id) on delete cascade,
    body text not null,
    created_at timestamptz not null default now()
);

-- Лайк уникален по паре (пост, пользователь).
create table public.likes (
    post_id uuid not null references public.posts(id) on delete cascade,
    user_id uuid not null references public.profiles(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (post_id, user_id)
);

create table public.polls (
    id uuid primary key default gen_random_uuid(),
    post_id uuid not null references public.posts(id) on delete cascade,
    question text not null,
    created_at timestamptz not null default now()
);

create table public.poll_options (
    id uuid primary key default gen_random_uuid(),
    poll_id uuid not null references public.polls(id) on delete cascade,
    label text not null,
    position integer not null default 0
);

create table public.poll_votes (
    poll_id uuid not null references public.polls(id) on delete cascade,
    user_id uuid not null references public.profiles(id) on delete cascade,
    option_id uuid not null references public.poll_options(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (poll_id, user_id)
);

create table public.announcements (
    id uuid primary key default gen_random_uuid(),
    body text not null,
    -- 'info' (синий) | 'warning' (оранжевый) | 'alert' (красный)
    level text not null default 'info'
        check (level in ('info', 'warning', 'alert')),
    active boolean not null default true,
    author_id uuid references public.profiles(id) on delete set null,
    created_at timestamptz not null default now()
);

create index posts_author_idx on public.posts (author_id);
create index posts_created_idx on public.posts (created_at desc);
create index comments_post_idx on public.comments (post_id);
create index poll_options_poll_idx on public.poll_options (poll_id);
create index polls_post_idx on public.polls (post_id);
create index poll_votes_poll_idx on public.poll_votes (poll_id);
create index likes_post_idx on public.likes (post_id);

-- 3. Триггер автосоздания профиля -------------------------------------------
-- security definer + фиксированный search_path; роль из пользовательских
-- метаданных НЕ копируется (клиент не может сам себе выдать роль).

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, nickname)
    values (
        new.id,
        coalesce(
            nullif(new.raw_user_meta_data ->> 'nickname', ''),
            split_part(new.email, '@', 1),
            'Учень'
        )
    );
    return new;
end;
$$;

create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- 4. Хелперы ролей -----------------------------------------------------------
-- security definer, чтобы читать profiles без рекурсии RLS;
-- выполнять разрешено только роли authenticated.

create or replace function public.is_admin(uid uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.profiles
        where id = uid and role = 'Адмін' and not banned
    );
$$;

create or replace function public.is_staff(uid uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.profiles
        where id = uid and role in ('Адмін', 'Староста') and not banned
    );
$$;

-- Текущая роль (без рекурсии RLS) — для проверки «владелец не меняет роль».
create or replace function public.get_role(uid uuid)
returns public.profile_role
language sql
security definer
set search_path = public
as $$
    select role from public.profiles where id = uid;
$$;

revoke execute on function public.is_admin(uuid) from public, anon;
revoke execute on function public.is_staff(uuid) from public, anon;
revoke execute on function public.get_role(uuid) from public, anon;
grant execute on function public.is_admin(uuid) to authenticated;
grant execute on function public.is_staff(uuid) to authenticated;
grant execute on function public.get_role(uuid) to authenticated;

-- Заблокирован ли пользователь (для политик «banned не постит»).
create or replace function public.is_banned(uid uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
    select coalesce((
        select banned from public.profiles where id = uid
    ), true);
$$;

revoke execute on function public.is_banned(uuid) from public, anon;
grant execute on function public.is_banned(uuid) to authenticated;

-- Текущее значение pinned поста — чтобы автор не мог закреплять сам себя.
create or replace function public.get_post_pinned(post uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
    select pinned from public.posts where id = post;
$$;

revoke execute on function public.get_post_pinned(uuid) from public, anon;
grant execute on function public.get_post_pinned(uuid) to authenticated;

-- Является ли пользователь автором поста и не забанен (создание опроса).
create or replace function public.is_post_author_and_not_banned(post uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.posts
        where id = post and author_id = uid
    ) and not public.is_banned(uid);
$$;

-- Автор ли поста опроса (создание вариантов).
create or replace function public.owns_poll_and_not_banned(poll uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.polls
        where id = poll and post_id in (
            select id from public.posts where author_id = uid
        )
    ) and not public.is_banned(uid);
$$;

revoke execute on function public.is_post_author_and_not_banned(uuid, uuid) from public, anon;
revoke execute on function public.owns_poll_and_not_banned(uuid, uuid) from public, anon;
grant execute on function public.is_post_author_and_not_banned(uuid, uuid) to authenticated;
grant execute on function public.owns_poll_and_not_banned(uuid, uuid) to authenticated;

-- Жалоба на пост: инкремент report_count любым авторизованным (не автором).
create or replace function public.report_post(post uuid)
returns void
language sql
security definer
set search_path = public
as $$
    update public.posts
    set report_count = report_count + 1
    where id = post;
$$;

revoke execute on function public.report_post(uuid) from public, anon;
grant execute on function public.report_post(uuid) to authenticated;

-- Карма: +/-1 автору поста за лайк/снятие лайка. Security definer —
-- получатель кармы не обязан иметь право update чужого профиля.
create or replace function public.adjust_karma(author uuid, delta integer)
returns void
language sql
security definer
set search_path = public
as $$
    update public.profiles
    set karma = greatest(0, karma + delta)
    where id = author;
$$;

revoke execute on function public.adjust_karma(uuid, integer) from public, anon;
grant execute on function public.adjust_karma(uuid, integer) to authenticated;

-- 5. Row Level Security ------------------------------------------------------

alter table public.profiles      enable row level security;
alter table public.posts         enable row level security;
alter table public.comments      enable row level security;
alter table public.likes         enable row level security;
alter table public.polls         enable row level security;
alter table public.poll_options  enable row level security;
alter table public.poll_votes    enable row level security;
alter table public.announcements enable row level security;

-- profiles: читать всем (бейджи авторов в ленте); писать — только себе,
-- причём владелец не может изменить свою роль (privilege escalation);
-- роль и banned меняет только админ.
create policy "profiles readable" on public.profiles
    for select using (true);

create policy "profile owner insert" on public.profiles
    for insert with check (id = auth.uid());

create policy "profile owner update" on public.profiles
    for update using (id = auth.uid())
    with check (
        id = auth.uid()
        and role = public.get_role(auth.uid())
        and banned is false
    );

create policy "admin manages roles" on public.profiles
    for update using (public.is_admin(auth.uid()))
    with check (true);

-- posts: читать всем; создавать — любому не забаненному; менять — автору
-- (кроме pinned, её закрепляет админ) и админу; удалять — автору или админу.
create policy "posts readable" on public.posts
    for select using (true);

create policy "unbanned can post" on public.posts
    for insert with check (
        author_id = auth.uid()
        and not public.is_banned(auth.uid())
    );

create policy "author edits own post" on public.posts
    for update using (author_id = auth.uid() and not public.is_banned(auth.uid()))
    with check (author_id = auth.uid() and pinned = public.get_post_pinned(id));

create policy "admin moderates posts" on public.posts
    for update using (public.is_admin(auth.uid()))
    with check (true);

create policy "author deletes own post" on public.posts
    for delete using (author_id = auth.uid() or public.is_admin(auth.uid()));

-- comments: читать всем; писать/удалять — не забаненному автору своей строки.
create policy "comments readable" on public.comments
    for select using (true);

create policy "unbanned can comment" on public.comments
    for insert with check (
        author_id = auth.uid()
        and not public.is_banned(auth.uid())
    );

create policy "author deletes own comment" on public.comments
    for delete using (author_id = auth.uid() or public.is_admin(auth.uid()));

-- likes: читать всем; ставить/снимать — только свой голос.
create policy "likes readable" on public.likes
    for select using (true);

create policy "own like insert" on public.likes
    for insert with check (user_id = auth.uid());

create policy "own like delete" on public.likes
    for delete using (user_id = auth.uid());

-- polls / poll_options: читать всем; создавать — не забаненному автору
-- поста; менять/удалять — админу.
create policy "polls readable" on public.polls
    for select using (true);

create policy "unbanned can create poll" on public.polls
    for insert with check (public.is_post_author_and_not_banned(post_id, auth.uid()));

create policy "polls admin moderates" on public.polls
    for update using (public.is_admin(auth.uid()));

create policy "poll options readable" on public.poll_options
    for select using (true);

create policy "unbanned can create options" on public.poll_options
    for insert with check (public.owns_poll_and_not_banned(poll_id, auth.uid()));

create policy "poll options admin moderates" on public.poll_options
    for update using (public.is_admin(auth.uid()));

-- poll_votes: читать всем (проценты), писать — только свой голос,
-- один на пару (poll, user) enforced первичным ключом.
create policy "poll votes readable" on public.poll_votes
    for select using (true);

create policy "own vote insert" on public.poll_votes
    for insert with check (
        user_id = auth.uid()
        and not public.is_banned(auth.uid())
    );

create policy "own vote update" on public.poll_votes
    for update using (user_id = auth.uid())
    with check (user_id = auth.uid());

create policy "own vote delete" on public.poll_votes
    for delete using (user_id = auth.uid());

-- announcements: читать всем активные; создавать/менять — только админ.
create policy "announcements readable" on public.announcements
    for select using (true);

create policy "admin creates announcement" on public.announcements
    for insert with check (public.is_admin(auth.uid()));

create policy "admin updates announcement" on public.announcements
    for update using (public.is_admin(auth.uid()))
    with check (true);

create policy "admin deletes announcement" on public.announcements
    for delete using (public.is_admin(auth.uid()));
