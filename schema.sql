-- =====================================================
-- Chatly 用データベース設定（Supabase の SQL Editor に貼り付けて Run）
-- ※ 1回だけ実行してください（2回実行するとエラーになります）
-- =====================================================

-- ---------- テーブル ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  name text not null check (char_length(name) between 1 and 20),
  name_lower text not null,
  admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.friends (
  user_id uuid not null references public.profiles(id) on delete cascade,
  friend_id uuid not null references public.profiles(id) on delete cascade,
  primary key (user_id, friend_id)
);

create table public.chats (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('dm', 'group', 'room')),
  name text,
  dm_key text unique,
  created_by uuid references public.profiles(id) on delete set null,
  last_message text not null default '',
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.chat_members (
  chat_id uuid not null references public.chats(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (chat_id, user_id)
);
create index on public.chat_members (user_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_name text not null default '',
  type text not null check (type in ('text', 'image', 'audio', 'stamp')),
  body text not null default '' check (char_length(body) <= 500),
  data text not null default '',
  stamp text not null default '',
  reply_to jsonb,
  reactions jsonb not null default '{}'::jsonb,
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.messages (chat_id, created_at);

-- ---------- 補助関数 ----------
create function public.is_member(cid uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.chat_members where chat_id = cid and user_id = auth.uid());
$$;

create function public.can_access(cid uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.chats c
    where c.id = cid and (c.type = 'room' or exists (
      select 1 from public.chat_members m where m.chat_id = c.id and m.user_id = auth.uid()))
  );
$$;

create function public.is_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select admin from public.profiles where id = auth.uid()), false);
$$;

-- ---------- アクセス制限（RLS） ----------
alter table public.profiles enable row level security;
alter table public.friends enable row level security;
alter table public.chats enable row level security;
alter table public.chat_members enable row level security;
alter table public.messages enable row level security;

create policy "profiles read" on public.profiles for select to authenticated using (true);
create policy "friends read" on public.friends for select to authenticated using (user_id = auth.uid());
create policy "chats read" on public.chats for select to authenticated
  using (type = 'room' or public.is_member(id));
create policy "rooms create" on public.chats for insert to authenticated
  with check (type = 'room' and created_by = auth.uid() and char_length(name) between 1 and 20);
create policy "members read" on public.chat_members for select to authenticated
  using (public.is_member(chat_id));
create policy "messages read" on public.messages for select to authenticated
  using (public.can_access(chat_id));
create policy "messages send" on public.messages for insert to authenticated
  with check (sender_id = auth.uid() and public.can_access(chat_id) and deleted = false);

-- ---------- 新規登録時にプロフィールを自動作成 ----------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare n text := left(trim(coalesce(new.raw_user_meta_data->>'name', '')), 20);
begin
  if n = '' then raise exception 'name required'; end if;
  insert into public.profiles (id, code, name, name_lower)
  values (new.id, upper(new.raw_user_meta_data->>'code'), n, lower(n));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- メッセージ送信時の処理 ----------
create function public.before_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select name into new.sender_name from public.profiles where id = new.sender_id;
  new.reactions := '{}'::jsonb;
  return new;
end $$;

create trigger before_message_insert before insert on public.messages
  for each row execute function public.before_message();

create function public.after_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.chats set
    last_message = case new.type
      when 'image' then '📷 画像'
      when 'audio' then '🎤 音声メッセージ'
      when 'stamp' then 'スタンプ'
      else left(new.body, 40) end,
    updated_at = now()
  where id = new.chat_id;
  return new;
end $$;

create trigger after_message_insert after insert on public.messages
  for each row execute function public.after_message();

-- ---------- 操作用の関数（アプリから呼び出す） ----------
-- 友達追加（相互に登録 + 個人チャット作成）
create function public.add_friend(target uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); k text; cid uuid;
begin
  if me is null then raise exception 'not logged in'; end if;
  if target = me or not exists (select 1 from public.profiles where id = target) then
    raise exception 'invalid user';
  end if;
  insert into public.friends (user_id, friend_id) values (me, target), (target, me)
    on conflict do nothing;
  k := least(me::text, target::text) || '_' || greatest(me::text, target::text);
  select id into cid from public.chats where dm_key = k;
  if cid is null then
    insert into public.chats (type, dm_key, created_by) values ('dm', k, me) returning id into cid;
    insert into public.chat_members (chat_id, user_id) values (cid, me), (cid, target);
  end if;
  return cid;
end $$;

-- グループ作成（友達のみ追加可）
create function public.create_group(group_name text, member_ids uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid uuid;
begin
  if me is null then raise exception 'not logged in'; end if;
  if char_length(trim(group_name)) not between 1 and 30 then raise exception 'invalid name'; end if;
  if coalesce(array_length(member_ids, 1), 0) = 0 then raise exception 'no members'; end if;
  if exists (
    select 1 from unnest(member_ids) m
    where not exists (select 1 from public.friends f where f.user_id = me and f.friend_id = m)
  ) then raise exception 'friends only'; end if;
  insert into public.chats (type, name, created_by) values ('group', trim(group_name), me) returning id into cid;
  insert into public.chat_members (chat_id, user_id)
    select distinct cid, x from unnest(array_append(member_ids, me)) x;
  return cid;
end $$;

-- リアクションのオン/オフ
create function public.toggle_reaction(mid uuid, emoji text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.messages; uid uuid := auth.uid(); cur jsonb;
begin
  select * into m from public.messages where id = mid;
  if not found or not public.can_access(m.chat_id) then raise exception 'denied'; end if;
  if m.deleted or char_length(emoji) > 8 then return; end if;
  cur := coalesce(m.reactions -> emoji, '[]'::jsonb);
  if cur @> to_jsonb(uid::text) then
    cur := (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(cur) x where x <> to_jsonb(uid::text));
  else
    cur := cur || to_jsonb(uid::text);
  end if;
  update public.messages set reactions =
    case when jsonb_array_length(cur) = 0 then reactions - emoji
         else jsonb_set(reactions, array[emoji], cur, true) end
  where id = mid;
end $$;

-- メッセージ削除（本人または管理者）
create function public.delete_message(mid uuid) returns void
language sql security definer set search_path = public as $$
  update public.messages set deleted = true, body = '', data = '', stamp = ''
  where id = mid and (sender_id = auth.uid() or public.is_admin());
$$;

-- ---------- 最初から用意するルーム ----------
insert into public.chats (type, name, created_at) values
  ('room', '全体雑談', now()),
  ('room', '部活動', now() + interval '1 second'),
  ('room', 'クラス・グループ別', now() + interval '2 seconds');

-- ---------- リアルタイム更新を有効化 ----------
alter publication supabase_realtime add table public.messages, public.chats, public.chat_members, public.friends;

-- ---------- 画像・音声の保存場所 ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', true, 5242880)
on conflict (id) do nothing;

create policy "media upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
