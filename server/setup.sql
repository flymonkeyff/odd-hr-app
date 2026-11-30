-- ============================================================================
-- ODD HR 팀 서버 설정 (Supabase)
-- Supabase 대시보드 → SQL Editor → New query 에 이 파일 전체를 붙여 넣고 Run.
-- 여러 번 실행해도 안전하다 (있는 것은 건너뛰거나 다시 만든다).
--
-- 만드는 것
--   projects       프로젝트 (이름, 마감)
--   members        프로젝트 멤버 (이름, 역할, PM 여부, 지금 단계)
--   project_codes  프로젝트 입장 코드 (PM이 발급)
--   docs           업무 데이터 (작업, 목표, 미팅, PM 확인 필요, 개인 메모, 메시지, 드라이브 목록, 주간 업데이트)
--
-- 권한은 서버가 강제한다
--   - 멤버만 그 프로젝트를 본다. 코드로만 들어온다.
--   - 할 일 완료 처리와 되돌리기, 삭제, 미팅 정보 수정, 코드 발급, 역할 변경은 PM만.
--   - "PM 확인 필요"는 PM만 읽는다. 개인 메모(quick)는 본인만 읽는다.
-- ============================================================================

-- ---------------------------------------------------------------- 테이블
create table if not exists public.projects (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(name) between 1 and 80),
  deadline      date,
  deadline_label text check (deadline_label is null or char_length(deadline_label) <= 40),
  created_by    uuid not null default auth.uid(),
  created_at    timestamptz not null default now(),
  archived      boolean not null default false
);

create table if not exists public.members (
  project_id        uuid not null references public.projects(id) on delete cascade,
  user_id           uuid not null,
  name              text not null check (char_length(name) between 1 and 40),
  role              text not null check (role in ('PM','기획','디자인','촬영','편집')),
  is_pm             boolean not null default false,
  stage             text check (stage is null or char_length(stage) <= 40),
  stage_note        text check (stage_note is null or char_length(stage_note) <= 200),
  stage_updated_at  timestamptz,
  stage_checked_at  timestamptz,
  stage_checked_by  uuid,
  joined_at         timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists public.project_codes (
  code        text primary key,
  project_id  uuid not null references public.projects(id) on delete cascade,
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  revoked     boolean not null default false,
  uses        integer not null default 0
);

create table if not exists public.docs (
  id          text primary key check (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  project_id  uuid not null references public.projects(id) on delete cascade,
  collection  text not null check (collection in ('tasks','goals','meetings','flags','quick')),
  data        jsonb not null default '{}'::jsonb check (pg_column_size(data) < 65536),
  owner       uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists docs_project_idx on public.docs (project_id, collection);
create index if not exists members_user_idx on public.members (user_id);

-- ---------------------------------------------------------------- 권한 도우미
create or replace function public.is_member(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where project_id = p and user_id = auth.uid());
$$;

create or replace function public.is_pm(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where project_id = p and user_id = auth.uid() and is_pm);
$$;

create or replace function public.is_anon() returns boolean
language sql stable as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
$$;

create or replace function public.new_code_text() returns text
language plpgsql volatile as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- 헷갈리는 0 O 1 I 제외
  b bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');  -- 무작위 바이트 (확장 없이)
  s text := '';
begin
  for i in 0..7 loop
    s := s || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return 'ODD-' || substr(s, 1, 4) || '-' || substr(s, 5, 4);
end $$;

-- ---------------------------------------------------------------- 행 단위 권한
alter table public.projects      enable row level security;
alter table public.members       enable row level security;
alter table public.project_codes enable row level security;
alter table public.docs          enable row level security;

drop policy if exists projects_read on public.projects;
create policy projects_read on public.projects for select using (public.is_member(id));
drop policy if exists projects_pm_update on public.projects;
create policy projects_pm_update on public.projects for update using (public.is_pm(id)) with check (public.is_pm(id));

drop policy if exists members_read on public.members;
create policy members_read on public.members for select using (public.is_member(project_id));
drop policy if exists members_update on public.members;
create policy members_update on public.members for update
  using (user_id = auth.uid() or public.is_pm(project_id))
  with check (user_id = auth.uid() or public.is_pm(project_id));

drop policy if exists codes_pm_read on public.project_codes;
create policy codes_pm_read on public.project_codes for select using (public.is_pm(project_id));

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select using (
  public.is_member(project_id)
  and (collection <> 'flags' or public.is_pm(project_id))
  and (collection <> 'quick' or owner = auth.uid())
);
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert with check (
  public.is_member(project_id)
  and owner = auth.uid()
  and (collection <> 'flags' or public.is_pm(project_id))
);
drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update
  using (public.is_member(project_id) and (collection <> 'flags' or public.is_pm(project_id)) and (collection <> 'quick' or owner = auth.uid()))
  with check (public.is_member(project_id) and (collection <> 'flags' or public.is_pm(project_id)) and (collection <> 'quick' or owner = auth.uid()));
drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete using (
  public.is_pm(project_id) or (collection = 'quick' and owner = auth.uid())
);

-- ---------------------------------------------------------------- 규칙 트리거
-- 할 일 완료·되돌리기는 PM만, 미팅 정보는 PM만, 프로젝트 옮기기는 양쪽 PM만, 컬렉션·주인은 못 바꿈
create or replace function public.docs_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  pm boolean := public.is_pm(new.project_id);
  k text;
begin
  if tg_op = 'INSERT' then
    if new.collection = 'tasks' and new.data ->> '상태' = '완료' and not pm then
      raise exception 'PM만 완료 처리할 수 있습니다' using errcode = '42501';
    end if;
    new.created_at := now(); new.updated_at := now();
    return new;
  end if;
  -- UPDATE
  if new.collection <> old.collection or new.id <> old.id then
    raise exception '문서의 종류는 바꿀 수 없습니다' using errcode = '42501';
  end if;
  if new.owner <> old.owner and not pm then
    raise exception '문서 주인은 PM만 바꿀 수 있습니다' using errcode = '42501';
  end if;
  if new.project_id <> old.project_id and not (public.is_pm(old.project_id) and pm) then
    raise exception '다른 프로젝트로 옮기는 것은 두 프로젝트의 PM만 할 수 있습니다' using errcode = '42501';
  end if;
  if new.collection = 'tasks' and not pm
     and (coalesce(new.data ->> '상태', '') = '완료') <> (coalesce(old.data ->> '상태', '') = '완료') then
    raise exception 'PM만 완료 처리하거나 되돌릴 수 있습니다' using errcode = '42501';
  end if;
  if new.collection = 'meetings' and not pm then
    foreach k in array array['제목','종류','프로젝트','일시','참석자','아젠다'] loop
      if (new.data -> k) is distinct from (old.data -> k) then
        raise exception 'PM만 미팅 정보를 고칠 수 있습니다' using errcode = '42501';
      end if;
    end loop;
  end if;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists docs_guard on public.docs;
create trigger docs_guard before insert or update on public.docs for each row execute function public.docs_guard();

-- 멤버: 본인은 이름과 단계만, 역할·PM·단계 확인은 PM만
create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.project_id <> old.project_id or new.user_id <> old.user_id then
    raise exception '프로젝트나 사람은 바꿀 수 없습니다' using errcode = '42501';
  end if;
  if not public.is_pm(old.project_id) then
    if new.role <> old.role or new.is_pm <> old.is_pm
       or new.stage_checked_at is distinct from old.stage_checked_at
       or new.stage_checked_by is distinct from old.stage_checked_by then
      raise exception '역할과 확인 표시는 PM만 바꿀 수 있습니다' using errcode = '42501';
    end if;
  end if;
  if old.is_pm and not new.is_pm
     and not exists (select 1 from members where project_id = old.project_id and is_pm and user_id <> old.user_id) then
    raise exception '마지막 PM은 PM 권한을 내려놓을 수 없습니다' using errcode = '42501';
  end if;
  if new.stage is distinct from old.stage or new.stage_note is distinct from old.stage_note then
    new.stage_updated_at := now();
    if not public.is_pm(old.project_id) then
      new.stage_checked_at := null; new.stage_checked_by := null;  -- 단계를 바꾸면 PM 확인을 다시 받는다
    end if;
  end if;
  return new;
end $$;
drop trigger if exists members_guard on public.members;
create trigger members_guard before update on public.members for each row execute function public.members_guard();

-- ---------------------------------------------------------------- 기능 (RPC)
-- PM이 프로젝트를 만든다. 이메일 계정만 (코드로 들어온 익명 계정은 못 만듦)
create or replace function public.create_project(p_name text, p_my_name text, p_deadline date default null, p_label text default null)
returns json language plpgsql security definer set search_path = public as $$
declare pid uuid; c text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다' using errcode = '42501'; end if;
  if public.is_anon() then raise exception '프로젝트는 PM 계정(이메일)으로만 만들 수 있습니다' using errcode = '42501'; end if;
  insert into projects (name, deadline, deadline_label, created_by) values (trim(p_name), p_deadline, nullif(trim(coalesce(p_label, '')), ''), auth.uid()) returning id into pid;
  insert into members (project_id, user_id, name, role, is_pm) values (pid, auth.uid(), trim(p_my_name), 'PM', true);
  loop
    c := public.new_code_text();
    exit when not exists (select 1 from project_codes where code = c);
  end loop;
  insert into project_codes (code, project_id, created_by) values (c, pid, auth.uid());
  return json_build_object('project_id', pid, 'code', c);
end $$;

-- 코드로 들어온다. 같은 사람이 다시 넣으면 이름과 역할만 고친다 (PM이 정한 역할은 유지)
create or replace function public.join_project(p_code text, p_name text, p_role text)
returns json language plpgsql security definer set search_path = public as $$
declare pid uuid; pname text; norm text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다' using errcode = '42501'; end if;
  if p_role not in ('기획','디자인','촬영','편집','PM') then raise exception '역할이 올바르지 않습니다' using errcode = '22023'; end if;
  norm := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if norm like 'ODD%' then norm := substr(norm, 4); end if;
  if char_length(norm) <> 8 then raise exception '코드를 찾지 못했습니다' using errcode = 'P0002'; end if;
  select pc.project_id, p.name into pid, pname
    from project_codes pc join projects p on p.id = pc.project_id
   where pc.code = 'ODD-' || substr(norm, 1, 4) || '-' || substr(norm, 5, 4) and not pc.revoked and not p.archived;
  if pid is null then raise exception '코드를 찾지 못했습니다' using errcode = 'P0002'; end if;
  insert into members (project_id, user_id, name, role, is_pm)
       values (pid, auth.uid(), trim(p_name), p_role, false)
  on conflict (project_id, user_id) do update set name = excluded.name;
  update project_codes set uses = uses + 1 where code = 'ODD-' || substr(norm, 1, 4) || '-' || substr(norm, 5, 4);
  return json_build_object('project_id', pid, 'name', pname);
end $$;

-- PM이 코드를 새로 발급한다 (이전 코드는 막는다. 이미 들어온 멤버는 그대로)
create or replace function public.new_project_code(p_project uuid)
returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not public.is_pm(p_project) then raise exception 'PM만 코드를 발급할 수 있습니다' using errcode = '42501'; end if;
  update project_codes set revoked = true where project_id = p_project and not revoked;
  loop
    c := public.new_code_text();
    exit when not exists (select 1 from project_codes where code = c);
  end loop;
  insert into project_codes (code, project_id, created_by) values (c, p_project, auth.uid());
  return c;
end $$;

create or replace function public.close_project_code(p_project uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pm(p_project) then raise exception 'PM만 코드를 막을 수 있습니다' using errcode = '42501'; end if;
  update project_codes set revoked = true where project_id = p_project and not revoked;
end $$;

-- PM이 멤버를 내보내거나, 본인이 나간다. 마지막 PM은 못 나감
create or replace function public.remove_member(p_project uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_pm(p_project) or p_user = auth.uid()) then raise exception 'PM만 멤버를 내보낼 수 있습니다' using errcode = '42501'; end if;
  if exists (select 1 from members where project_id = p_project and user_id = p_user and is_pm)
     and not exists (select 1 from members where project_id = p_project and is_pm and user_id <> p_user) then
    raise exception '마지막 PM은 나갈 수 없습니다' using errcode = '42501';
  end if;
  delete from members where project_id = p_project and user_id = p_user;
end $$;

-- 앱을 다시 깔아 새 계정이 된 팀원에게 이전 기록(내가 만든 문서와 단계)을 옮긴다
create or replace function public.transfer_member(p_project uuid, p_from uuid, p_to uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r members%rowtype;
begin
  if not public.is_pm(p_project) then raise exception 'PM만 옮길 수 있습니다' using errcode = '42501'; end if;
  select * into r from members where project_id = p_project and user_id = p_from;
  if r.user_id is null or not exists (select 1 from members where project_id = p_project and user_id = p_to) then
    raise exception '두 사람 모두 이 프로젝트 멤버여야 합니다' using errcode = '22023';
  end if;
  update docs set owner = p_to where project_id = p_project and owner = p_from and collection <> 'quick';
  update members set role = r.role, stage = r.stage, stage_note = r.stage_note where project_id = p_project and user_id = p_to;
  delete from members where project_id = p_project and user_id = p_from;
end $$;

-- 문서 일부만 고친다 (여러 사람이 동시에 고쳐도 서로 덮어쓰지 않게). 권한과 규칙은 그대로 적용된다
create or replace function public.patch_doc(p_id text, p_patch jsonb, p_project uuid default null)
returns void language plpgsql security invoker set search_path = public as $$
begin
  update docs set data = data || coalesce(p_patch, '{}'::jsonb), project_id = coalesce(p_project, project_id) where id = p_id;
  if not found then raise exception '문서를 찾지 못했거나 고칠 권한이 없습니다' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- 공개 범위
revoke all on function public.create_project(text, text, date, text) from public;
revoke all on function public.join_project(text, text, text) from public;
revoke all on function public.new_project_code(uuid) from public;
revoke all on function public.close_project_code(uuid) from public;
revoke all on function public.remove_member(uuid, uuid) from public;
revoke all on function public.transfer_member(uuid, uuid, uuid) from public;
grant execute on function public.create_project(text, text, date, text) to authenticated;
grant execute on function public.join_project(text, text, text) to authenticated;
grant execute on function public.new_project_code(uuid) to authenticated;
grant execute on function public.close_project_code(uuid) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.transfer_member(uuid, uuid, uuid) to authenticated;
revoke all on function public.patch_doc(text, jsonb, uuid) from public;
grant execute on function public.patch_doc(text, jsonb, uuid) to authenticated;

grant select, update on public.projects to authenticated;
grant select, update on public.members to authenticated;
grant select on public.project_codes to authenticated;
grant select, insert, update, delete on public.docs to authenticated;
revoke all on public.projects, public.members, public.project_codes, public.docs from anon;

-- ---------------------------------------------------------------- 실시간 반영
alter table public.docs replica identity full;
alter table public.members replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.docs; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.members; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.projects; exception when duplicate_object then null; end;
  end if;
end $$;

-- >>> 0.2.0
-- ============================================================================
-- ODD HR 0.2.0 서버 업데이트: 메시지, 드라이브, 주간 업데이트, 양식
-- 0.1.0 서버를 쓰던 팀은 Supabase → SQL Editor 에 이 부분만 붙여 넣고 Run.
-- (setup.sql 맨 아래에도 같은 내용이 들어 있다. 여러 번 실행해도 안전하다.)
--
--   messages  프로젝트 대화방 글과 1:1 메시지 (받는 사람이 있으면 두 사람만 읽는다)
--   files     드라이브 목록 (파일은 저장소 oddhr 버킷, 큰 영상은 링크로 등록)
--   weekly    주간 업데이트 (본인이 제출, PM은 확인 표시만)
--   forms     양식: 계약서 초안, 프로젝트 브리프 (만든 사람과 PM이 고침)
-- ============================================================================
alter table public.docs drop constraint if exists docs_collection_check;
alter table public.docs add constraint docs_collection_check
  check (collection in ('tasks','goals','meetings','flags','quick','messages','files','weekly','forms'));

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select using (
  public.is_member(project_id)
  and (collection <> 'flags' or public.is_pm(project_id))
  and (collection <> 'quick' or owner = auth.uid())
  and (collection <> 'messages' or not (data ? 'to') or owner = auth.uid() or data ->> 'to' = auth.uid()::text)
);
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert with check (
  public.is_member(project_id)
  and owner = auth.uid()
  and (collection <> 'flags' or public.is_pm(project_id))
  and (collection <> 'messages' or not (data ? 'to')
       or exists (select 1 from public.members m where m.project_id = docs.project_id and m.user_id::text = docs.data ->> 'to'))
);
drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update
  using (public.is_member(project_id)
     and (collection <> 'flags' or public.is_pm(project_id))
     and (collection <> 'quick' or owner = auth.uid())
     and (collection <> 'messages' or owner = auth.uid())
     and (collection not in ('weekly','files','forms') or owner = auth.uid() or public.is_pm(project_id)))
  with check (public.is_member(project_id)
     and (collection <> 'flags' or public.is_pm(project_id))
     and (collection <> 'quick' or owner = auth.uid())
     and (collection <> 'messages' or owner = auth.uid())
     and (collection not in ('weekly','files','forms') or owner = auth.uid() or public.is_pm(project_id)));
drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete using (
  public.is_pm(project_id) or (collection in ('quick','messages','files','weekly','forms') and owner = auth.uid())
);

create or replace function public.docs_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  pm boolean := public.is_pm(new.project_id);
  k text;
  keep text[] := array['PM 확인','PM 확인 시각','PM 코멘트'];
begin
  if tg_op = 'INSERT' then
    if new.collection = 'tasks' and new.data ->> '상태' = '완료' and not pm then
      raise exception 'PM만 완료 처리할 수 있습니다' using errcode = '42501';
    end if;
    if new.collection = 'messages' and char_length(trim(coalesce(new.data ->> 'text', ''))) not between 1 and 4000 then
      raise exception '메시지는 1자 이상 4000자 이하여야 합니다' using errcode = '22023';
    end if;
    if new.collection in ('messages','files','weekly','forms') then
      new.data := new.data || jsonb_build_object('from', new.owner::text);   -- 보낸 사람은 서버가 적는다 (남의 이름으로 못 씀)
    end if;
    new.created_at := now(); new.updated_at := now();
    return new;
  end if;
  -- UPDATE
  if coalesce(current_setting('oddhr.transfer', true), '') = '1' and new.collection = old.collection and new.id = old.id then
    new.created_at := old.created_at; new.updated_at := now();
    return new;                       -- transfer_member가 기록을 옮기는 중
  end if;
  if new.collection <> old.collection or new.id <> old.id then
    raise exception '문서의 종류는 바꿀 수 없습니다' using errcode = '42501';
  end if;
  if new.owner <> old.owner and not pm then
    raise exception '문서 주인은 PM만 바꿀 수 있습니다' using errcode = '42501';
  end if;
  if new.project_id <> old.project_id and not (public.is_pm(old.project_id) and pm) then
    raise exception '다른 프로젝트로 옮기는 것은 두 프로젝트의 PM만 할 수 있습니다' using errcode = '42501';
  end if;
  if new.collection = 'tasks' and not pm
     and (coalesce(new.data ->> '상태', '') = '완료') <> (coalesce(old.data ->> '상태', '') = '완료') then
    raise exception 'PM만 완료 처리하거나 되돌릴 수 있습니다' using errcode = '42501';
  end if;
  if new.collection = 'meetings' and not pm then
    foreach k in array array['제목','종류','프로젝트','일시','참석자','아젠다'] loop
      if (new.data -> k) is distinct from (old.data -> k) then
        raise exception 'PM만 미팅 정보를 고칠 수 있습니다' using errcode = '42501';
      end if;
    end loop;
  end if;
  if new.collection in ('messages','files','weekly','forms') then
    if (new.data -> 'from') is distinct from (old.data -> 'from') or (new.data -> 'to') is distinct from (old.data -> 'to') then
      raise exception '보낸 사람과 받는 사람은 바꿀 수 없습니다' using errcode = '42501';
    end if;
  end if;
  if new.collection = 'weekly' and old.owner <> auth.uid() and (new.data - keep) is distinct from (old.data - keep) then
    raise exception '주간 업데이트 내용은 본인만 고칠 수 있습니다 (PM은 확인 표시만)' using errcode = '42501';
  end if;
  if new.collection = 'weekly' and old.owner = auth.uid() and not pm
     and (select jsonb_object_agg(x, new.data -> x) from unnest(keep) x) is distinct from (select jsonb_object_agg(x, old.data -> x) from unnest(keep) x) then
    raise exception 'PM 확인 표시는 PM만 남길 수 있습니다' using errcode = '42501';
  end if;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;

-- 앱을 다시 깐 팀원의 기록 옮기기: 메시지의 보낸 사람·받는 사람도 함께 옮긴다
create or replace function public.transfer_member(p_project uuid, p_from uuid, p_to uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r members%rowtype;
begin
  if not public.is_pm(p_project) then raise exception 'PM만 옮길 수 있습니다' using errcode = '42501'; end if;
  select * into r from members where project_id = p_project and user_id = p_from;
  if r.user_id is null or not exists (select 1 from members where project_id = p_project and user_id = p_to) then
    raise exception '두 사람 모두 이 프로젝트 멤버여야 합니다' using errcode = '22023';
  end if;
  perform set_config('oddhr.transfer', '1', true);   -- 이 거래 안에서만 규칙 트리거가 보낸 사람 변경을 허용
  update docs set owner = p_to, data = case when data ? 'from' then data || jsonb_build_object('from', p_to::text) else data end
   where project_id = p_project and owner = p_from and collection <> 'quick';
  update docs set data = data || jsonb_build_object('to', p_to::text)
   where project_id = p_project and collection = 'messages' and data ->> 'to' = p_from::text;
  perform set_config('oddhr.transfer', '', true);
  update members set role = r.role, stage = r.stage, stage_note = r.stage_note where project_id = p_project and user_id = p_to;
  delete from members where project_id = p_project and user_id = p_from;
end $$;

-- 드라이브 파일 저장소 (비공개 버킷, 파일 하나 50MB까지). 경로: <프로젝트 id>/<문서 id>.<확장자>
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit) values ('oddhr', 'oddhr', false, 52428800)
      on conflict (id) do update set public = false, file_size_limit = 52428800;
    execute 'drop policy if exists oddhr_read on storage.objects';
    execute 'drop policy if exists oddhr_write on storage.objects';
    execute 'drop policy if exists oddhr_delete on storage.objects';
    execute $p$create policy oddhr_read on storage.objects for select to authenticated
      using (bucket_id = 'oddhr' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy oddhr_write on storage.objects for insert to authenticated
      with check (bucket_id = 'oddhr' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy oddhr_delete on storage.objects for delete to authenticated
      using (bucket_id = 'oddhr' and (
        public.is_pm(((storage.foldername(name))[1])::uuid)
        or exists (select 1 from public.docs d where d.id = split_part(storage.filename(name), '.', 1) and d.owner = auth.uid())))$p$;
  end if;
end $$;

-- ============================================================================
-- ODD HR 0.6.0 서버 업데이트: 프로젝트 삭제, 팀별 대화방, 메시지 읽음 표시
-- Supabase → SQL Editor 에 이 부분만 붙여 넣고 Run. (setup.sql 맨 아래에도 들어 있다. 여러 번 실행해도 안전하다.)
-- 0.5.0 업데이트(update-0.5.0.sql)를 안 했어도 이것 하나면 된다.
--
--   delete_project(프로젝트, 이름)  PM만, 이름을 똑같이 넣어야 지운다 (팀원·코드·기록 함께, 되돌릴 수 없음)
--   messages.team   팀별 대화방 글. 그 역할의 팀원과 PM만 읽고 쓴다
--   reads           읽음 표시. 사람마다 프로젝트에 하나 (본인만 고치고, 같은 프로젝트 멤버는 읽는다)
-- ============================================================================
create or replace function public.delete_project(p_project uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare n text;
begin
  if not public.is_pm(p_project) then
    raise exception 'PM만 프로젝트를 삭제할 수 있습니다' using errcode = '42501';
  end if;
  select name into n from projects where id = p_project;
  if n is null then
    raise exception '프로젝트를 찾지 못했습니다' using errcode = '22023';
  end if;
  if trim(coalesce(p_name, '')) <> trim(n) then
    raise exception '프로젝트 이름이 맞지 않습니다' using errcode = '22023';
  end if;
  delete from projects where id = p_project;   -- members, project_codes, docs 는 on delete cascade
end $$;
revoke all on function public.delete_project(uuid, text) from public;
revoke all on function public.delete_project(uuid, text) from anon;
grant execute on function public.delete_project(uuid, text) to authenticated;

-- 이 프로젝트에서 내 역할 (팀별 대화방에 쓰인다)
create or replace function public.my_role(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from public.members where project_id = p and user_id = auth.uid()
$$;

alter table public.docs drop constraint if exists docs_collection_check;
alter table public.docs add constraint docs_collection_check
  check (collection in ('tasks','goals','meetings','flags','quick','messages','files','weekly','forms','reads'));

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select using (
  public.is_member(project_id)
  and (collection <> 'flags' or public.is_pm(project_id))
  and (collection <> 'quick' or owner = auth.uid())
  and (collection <> 'messages' or not (data ? 'to') or owner = auth.uid() or data ->> 'to' = auth.uid()::text)
  and (collection <> 'messages' or not (data ? 'team') or public.is_pm(project_id) or data ->> 'team' = public.my_role(project_id))
);
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert with check (
  public.is_member(project_id)
  and owner = auth.uid()
  and (collection <> 'flags' or public.is_pm(project_id))
  and (collection <> 'messages' or not (data ? 'to')
       or exists (select 1 from public.members m where m.project_id = docs.project_id and m.user_id::text = docs.data ->> 'to'))
  and (collection <> 'messages' or not (data ? 'team')
       or (not (data ? 'to') and (public.is_pm(project_id) or data ->> 'team' = public.my_role(project_id))))
  and (collection <> 'reads' or id = 'rd_' || replace(project_id::text, '-', '') || '_' || replace(auth.uid()::text, '-', ''))
);
drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update
  using (public.is_member(project_id)
     and (collection <> 'flags' or public.is_pm(project_id))
     and (collection not in ('quick','reads','messages') or owner = auth.uid())
     and (collection not in ('weekly','files','forms') or owner = auth.uid() or public.is_pm(project_id)))
  with check (public.is_member(project_id)
     and (collection <> 'flags' or public.is_pm(project_id))
     and (collection not in ('quick','reads','messages') or owner = auth.uid())
     and (collection not in ('weekly','files','forms') or owner = auth.uid() or public.is_pm(project_id)));
drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete using (
  public.is_pm(project_id) or (collection in ('quick','messages','files','weekly','forms','reads') and owner = auth.uid())
);

-- 팀별 대화방 글은 다른 팀으로 옮길 수 없다
create or replace function public.messages_team_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.collection = 'messages' and (new.data -> 'team') is distinct from (old.data -> 'team') then
    raise exception '대화방은 바꿀 수 없습니다' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists messages_team_guard on public.docs;
create trigger messages_team_guard before update on public.docs for each row execute function public.messages_team_guard();

-- >>> 0.7.0
-- ============================================================================
-- ODD HR 0.7.0 서버 업데이트: AX 협업 (팀 도구 선택, 인계 기준, ODD AI, 확인 후 실행, 반복 규칙)
-- Supabase → SQL Editor 에 이 부분만 붙여 넣고 Run. (setup.sql 맨 아래에도 들어 있다. 여러 번 실행해도 안전하다.)
-- 0.6.0 업데이트를 한 서버에서 실행한다.
--
--   projects.ax        팀이 고른 AX 도구(modules), 검토자, 인계 기준, 시간대, 실행 켜기(enabled)
--   assistant_turns    ODD AI에게 한 말 (본인만 읽음, 같은 메시지 번호는 한 번만 저장)
--   action_proposals   확인 카드 (서버가 수신자를 정하고 내용 해시를 고정, 고치면 새 버전)
--   executions         실제 실행 기록 (고유 실행 키 하나에 결과 하나, 메시지 id만 남기고 본문은 복제하지 않음)
--   rules              반복 규칙 (직접 위임한 말에서만 초안, 화면 버튼으로만 켬, 개정 번호)
--   rule_occurrences   규칙 회차 (규칙·개정·업무·기준 일정이 같으면 한 번만)
--
-- 되돌리기: 이 파일 맨 아래 '되돌리기' 주석의 문장을 실행하면 0.7.0에서 더한 것만 지운다 (기존 업무·메시지는 그대로).
-- ============================================================================

-- ---------------------------------------------------------------- 팀 설정
alter table public.projects add column if not exists ax jsonb not null default '{}'::jsonb;
alter table public.projects drop constraint if exists projects_ax_size;
alter table public.projects add constraint projects_ax_size check (pg_column_size(ax) < 32768);

-- 시험에서 시각을 고정할 수 있게 (운영에서는 늘 now())
create or replace function public.ax_now() returns timestamptz
language sql stable as $$
  select coalesce(nullif(current_setting('oddhr.now', true), '')::timestamptz, now())
$$;

create or replace function public.ax_cfg(p uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select ax from projects where id = p), '{}'::jsonb)
$$;
create or replace function public.ax_has(p uuid, m text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.ax_cfg(p) -> 'modules' ? m, false)
$$;
create or replace function public.ax_enabled(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((public.ax_cfg(p) ->> 'enabled')::boolean, false)
$$;
-- 반복 규칙을 켤 수 있는 사람: PM 또는 팀이 정한 검토자
create or replace function public.ax_can_approve(p uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where project_id = p and user_id = u
                  and (is_pm or coalesce(public.ax_cfg(p) -> 'reviewers' ? u::text, false)))
$$;

create or replace function public.ax_modules() returns text[]
language sql immutable as $$
  select array['intake','stages','handoff','schedule','messenger','review','meeting','issues','briefing','automation','delivery','insight','knowledge']
$$;

-- PM이 팀 도구와 인계 기준을 적용한다. 담는 것만으로 메시지나 반복 규칙이 생기지 않는다.
-- 메신저·자동화 도구를 빼면 그 프로젝트의 활성 규칙은 바로 멈춘다.
create or replace function public.ax_apply(p_project uuid, p_ax jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  mods jsonb := coalesce(p_ax -> 'modules', '[]'::jsonb);
  hs jsonb := coalesce(p_ax -> 'handoffs', '[]'::jsonb);
  rv jsonb := coalesce(p_ax -> 'reviewers', '[]'::jsonb);
  h jsonb; m text; out jsonb; paused int := 0;
begin
  if not public.is_pm(p_project) then raise exception 'PM만 팀 도구를 바꿀 수 있습니다' using errcode = '42501'; end if;
  if jsonb_typeof(mods) <> 'array' or jsonb_typeof(hs) <> 'array' or jsonb_typeof(rv) <> 'array' then
    raise exception '설정 형식이 올바르지 않습니다' using errcode = '22023';
  end if;
  for m in select jsonb_array_elements_text(mods) loop
    if not m = any(public.ax_modules()) then raise exception '모르는 도구입니다: %', m using errcode = '22023'; end if;
  end loop;
  for h in select jsonb_array_elements(hs) loop
    if char_length(coalesce(h ->> 'stage', '')) not between 1 and 40
       or coalesce(h ->> 'to_role', '') not in ('PM','기획','디자인','촬영','편집')
       or coalesce(h ->> 'from_role', '') not in ('PM','기획','디자인','촬영','편집')
       or jsonb_typeof(h -> 'required_items') <> 'array' or jsonb_array_length(h -> 'required_items') not between 1 and 20 then
      raise exception '인계 기준은 단계 이름, 넘기는 역할, 받는 역할, 필수 자료(1~20개)가 있어야 합니다' using errcode = '22023';
    end if;
  end loop;
  if exists (select 1 from jsonb_array_elements_text(rv) x where not exists (select 1 from members where project_id = p_project and user_id::text = x)) then
    raise exception '검토자는 이 프로젝트 멤버여야 합니다' using errcode = '22023';
  end if;
  out := jsonb_build_object(
    'modules', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(mods) x),
    'handoffs', hs, 'reviewers', rv,
    'tz', coalesce(nullif(p_ax ->> 'tz', ''), 'Asia/Seoul'),
    'enabled', coalesce((p_ax ->> 'enabled')::boolean, true),
    'updated_at', public.ax_now(), 'updated_by', auth.uid());
  update projects set ax = out where id = p_project;
  if not (out -> 'modules' ? 'automation') or not (out -> 'modules' ? 'messenger') or not (out ->> 'enabled')::boolean then
    with x as (update rules set status = 'paused', paused_at = public.ax_now(), pause_reason = '팀 도구 해제'
                where project_id = p_project and status = 'active' returning id)
    select count(*) into paused from x;
    update rule_occurrences o set status = 'cancelled', reason = '팀 도구 해제', updated_at = public.ax_now()
      from rules r where r.id = o.rule_id and r.project_id = p_project and o.status = 'scheduled';
  end if;
  return out || jsonb_build_object('paused_rules', paused);
end $$;

-- ---------------------------------------------------------------- 대화 기록
create table if not exists public.assistant_turns (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid(),
  project_id        uuid references public.projects(id) on delete cascade,
  conversation_id   text not null check (char_length(conversation_id) between 1 and 80),
  client_message_id text not null check (char_length(client_message_id) between 1 and 80),
  text              text not null check (char_length(text) between 1 and 2000),
  screen            text check (screen is null or char_length(screen) <= 40),
  refs              jsonb not null default '[]'::jsonb check (pg_column_size(refs) < 4096),
  intent            text not null,
  result            jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  unique (user_id, client_message_id)
);

-- 말의 의도 (규칙 기반). 인용부호 안의 말과 '>'로 시작하는 인용 줄은 현재 사용자의 요청으로 보지 않는다.
create or replace function public.assistant_intent(p text) returns text
language plpgsql immutable as $$
declare t text; s text;
begin
  t := lower(coalesce(p, ''));
  t := regexp_replace(t, '"[^"]*"|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』', ' ', 'g');
  t := regexp_replace(t, '''[^'']*''', ' ', 'g');
  t := regexp_replace(t, '(^|\n)[ \t]*>[^\n]*', '\1', 'g');
  s := regexp_replace(t, '\s+', '', 'g');
  if s = '' then return 'free'; end if;
  if s ~ '(다음부터|앞으로|이제부터|이제)(는|은)?.*(보내지마|보내지말|하지마|하지말|챙기지마|알리지마|알려주지마|그만)'
     or s ~ '자동(화|발송|알림)?(을|를|은|는)?(꺼|끄|중지|멈춰|멈추|정지)' then return 'stop_rule'; end if;
  if s ~ '(앞으로|다음부터|항상|이제부터)' and s ~ '(답|대답|말투|문장|설명)(을|를|은|는)?.*(짧게|길게|자세히|간단히|간단하게|존댓말|반말)' then return 'style_pref'; end if;
  if s ~ '(다음부터|앞으로|이제부터|매번|매일|계속)' and s ~ '(안물어봐도|묻지않아도|안물어도|안시켜도|알아서|챙겨|자동으로)' then return 'delegate_rule'; end if;
  if s ~ '다음(에|번에)도(이렇게|이대로|똑같이|같이)' then return 'clarify_repeat'; end if;
  if s ~ '(면|거든)알려(줘|주세요|줄래)' then return 'conditional_once'; end if;
  if s ~ '(더|좀)(짧게|길게|정중하게|부드럽게|공손하게|간단하게|자세히)' or s ~ '(문안|문구|초안|메시지)(을|를)?(고쳐|바꿔|수정)' then return 'edit_draft'; end if;
  if s ~ '(보내지마|보내지말|안보내|보내지않|보내면안)' then return 'cancel_send'; end if;
  if s ~ '(보내|요청해|요청하|전달해|부탁해)' or s ~ '(에게|한테|께).*(알려|물어봐|물어)' then return 'send_request'; end if;
  if s ~ '(미뤄|미루|연기해|늦춰|당겨)' then return 'postpone'; end if;
  if s ~ '(빠졌|빠진|누락|안왔|안들어|미제출|뭐가없|없는거|안올라|안냈)' then return 'read_missing'; end if;
  if s ~ '(누가|누구|담당자)' then return 'read_owner'; end if;
  if s ~ '(내업무|할일|오늘뭐|뭐해야|마감|해야할|내일정)' then return 'read_tasks'; end if;
  if s ~ '^(네|넵|응|예|좋아|그래|ㅇㅇ|오케이|ok|okay|맞아)[.!~]*$' then return 'confirm_yes'; end if;
  return 'free';
end $$;

-- ODD AI에게 한 말을 저장하고 의도를 돌려준다. 같은 client_message_id는 처음 결과를 그대로 돌려준다.
-- '다음부터는 보내지 마'는 이 프로젝트에서 내가 만든 활성 규칙을 바로 멈춘다 (멈추기는 확인 없이 해도 안전하다).
create or replace function public.assistant_turn(p_project uuid, p_conversation text, p_client_id text, p_text text, p_screen text default null, p_refs jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old assistant_turns%rowtype; it text; tid uuid; res jsonb := '{}'::jsonb; ids jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다' using errcode = '42501'; end if;
  if p_project is null or not public.is_member(p_project) then raise exception '이 프로젝트 멤버가 아닙니다' using errcode = '42501'; end if;
  select * into old from assistant_turns where user_id = auth.uid() and client_message_id = p_client_id;
  if found then return old.result || jsonb_build_object('turn_id', old.id, 'intent', old.intent, 'duplicate', true); end if;
  it := public.assistant_intent(p_text);
  if it = 'stop_rule' then
    with x as (update rules set status = 'paused', paused_at = public.ax_now(), pause_reason = '사용자가 대화에서 중지'
                where project_id = p_project and owner = auth.uid() and status in ('active','draft') returning id)
    select coalesce(jsonb_agg(id), '[]'::jsonb) into ids from x;
    update rule_occurrences o set status = 'cancelled', reason = '규칙 중지', updated_at = public.ax_now()
      from rules r where r.id = o.rule_id and r.project_id = p_project and r.owner = auth.uid() and o.status = 'scheduled';
    res := jsonb_build_object('paused', ids);
  end if;
  insert into assistant_turns (user_id, project_id, conversation_id, client_message_id, text, screen, refs, intent, result)
       values (auth.uid(), p_project, p_conversation, p_client_id, p_text, p_screen, coalesce(p_refs, '[]'::jsonb), it, res)
  returning id into tid;
  return res || jsonb_build_object('turn_id', tid, 'intent', it, 'duplicate', false);
end $$;

-- ---------------------------------------------------------------- 실행 카드와 실행 기록
create table if not exists public.action_proposals (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references public.projects(id) on delete cascade,
  user_id        uuid not null default auth.uid(),
  turn_id        uuid references public.assistant_turns(id) on delete set null,
  kind           text not null default 'channel_request' check (kind in ('channel_request')),
  task_id        text,
  task_version   timestamptz,
  recipient_role text not null,
  recipients     uuid[] not null,
  channel        text not null default 'all',
  body           text not null check (char_length(body) between 1 and 2000),
  due            date,
  payload        jsonb not null,
  hash           text not null,
  version        integer not null default 1,
  prev_id        uuid,
  status         text not null default 'proposed' check (status in ('proposed','executing','succeeded','failed','cancelled','expired','superseded','stale')),
  expires_at     timestamptz not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.rules (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null references public.projects(id) on delete cascade,
  owner              uuid not null default auth.uid(),
  source_turn        uuid not null references public.assistant_turns(id) on delete cascade,
  status             text not null default 'draft' check (status in ('draft','active','paused','stopped')),
  revision           integer not null default 1,
  activated_revision integer,
  spec               jsonb not null,
  tz                 text not null default 'Asia/Seoul',
  pause_reason       text,
  created_at         timestamptz not null default now(),
  activated_at       timestamptz,
  paused_at          timestamptz,
  updated_at         timestamptz not null default now()
);

create table if not exists public.executions (
  id             uuid primary key default gen_random_uuid(),
  key            text not null unique,
  project_id     uuid not null references public.projects(id) on delete cascade,
  user_id        uuid not null,
  proposal_id    uuid references public.action_proposals(id) on delete set null,
  rule_id        uuid references public.rules(id) on delete set null,
  rule_revision  integer,
  occurrence_id  uuid,
  task_id        text,
  status         text not null check (status in ('executing','succeeded','failed','checking')),
  message_id     text,
  error_kind     text,
  attempts       integer not null default 1,
  created_at     timestamptz not null default now(),
  executed_at    timestamptz,
  confirmed_at   timestamptz
);

create table if not exists public.rule_occurrences (
  id              uuid primary key default gen_random_uuid(),
  rule_id         uuid not null references public.rules(id) on delete cascade,
  revision        integer not null,
  task_id         text not null,
  occurrence_key  text not null,
  scheduled_at    timestamptz not null,
  status          text not null default 'scheduled' check (status in ('scheduled','claimed','sent','skipped','cancelled','failed')),
  reason          text,
  execution_id    uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (rule_id, revision, task_id, occurrence_key)
);
create index if not exists proposals_user_idx on public.action_proposals (user_id, created_at desc);
create index if not exists rules_project_idx on public.rules (project_id, status);
create index if not exists occ_due_idx on public.rule_occurrences (status, scheduled_at);

alter table public.assistant_turns  enable row level security;
alter table public.action_proposals enable row level security;
alter table public.executions       enable row level security;
alter table public.rules            enable row level security;
alter table public.rule_occurrences enable row level security;

drop policy if exists turns_own on public.assistant_turns;
create policy turns_own on public.assistant_turns for select using (user_id = auth.uid());
drop policy if exists proposals_own on public.action_proposals;
create policy proposals_own on public.action_proposals for select using (user_id = auth.uid());
drop policy if exists executions_read on public.executions;
create policy executions_read on public.executions for select using (user_id = auth.uid() or public.is_pm(project_id));
drop policy if exists rules_read on public.rules;
create policy rules_read on public.rules for select using (public.is_member(project_id) and (owner = auth.uid() or public.is_pm(project_id)));
drop policy if exists occ_read on public.rule_occurrences;
create policy occ_read on public.rule_occurrences for select using (
  exists (select 1 from public.rules r where r.id = rule_id and public.is_member(r.project_id) and (r.owner = auth.uid() or public.is_pm(r.project_id))));

-- 인계 기준에서 받는 역할에게 요청할 필수 자료가 빠졌는지 (읽기 도구. 부르는 사람의 권한으로 읽는다)
create or replace function public.ax_handoff_status(p_project uuid, p_date date default null, p_to_role text default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare cfg jsonb; out jsonb;
begin
  if not public.is_member(p_project) then raise exception '이 프로젝트 멤버가 아닙니다' using errcode = '42501'; end if;
  select ax into cfg from projects where id = p_project;
  if cfg is null or not coalesce(cfg -> 'modules' ? 'handoff', false) then
    return jsonb_build_object('configured', false, 'reason', 'module', 'message', '이 팀은 자료·업무 인계 도구를 고르지 않았습니다', 'as_of', public.ax_now());
  end if;
  if jsonb_array_length(coalesce(cfg -> 'handoffs', '[]'::jsonb)) = 0 then
    return jsonb_build_object('configured', false, 'reason', 'criteria', 'message', '필수 자료 기준 미설정', 'as_of', public.ax_now());
  end if;
  select coalesce(jsonb_agg(x order by x ->> 'due', x ->> 'title'), '[]'::jsonb) into out from (
    select jsonb_build_object(
      'id', d.id, 'title', d.data ->> '할 일', 'due', left(d.data ->> '마감', 10), 'state', d.data ->> '상태',
      'stage', h ->> 'stage', 'from_role', h ->> 'from_role', 'to_role', h ->> 'to_role', 'version', d.updated_at,
      'items', (select jsonb_agg(jsonb_build_object('name', it, 'file_id', f.id, 'received', f.id is not null) order by n)
                  from jsonb_array_elements_text(h -> 'required_items') with ordinality as r(it, n)
                  left join lateral (select f.id from docs f where f.project_id = p_project and f.collection = 'files'
                                       and f.data ->> '업무' = d.id and f.data ->> '인계 항목' = it order by f.created_at desc limit 1) f on true),
      'requests', public.ax_request_info(p_project, d.id),
      'accepted', d.data -> '인수') x
      from docs d
      join lateral jsonb_array_elements(cfg -> 'handoffs') h on h ->> 'stage' = d.data ->> '인계 단계'
     where d.project_id = p_project and d.collection = 'tasks'
       and coalesce(d.data ->> '상태', '') not in ('완료','취소')
       and (p_date is null or left(d.data ->> '마감', 10) = p_date::text)
       and (p_to_role is null or h ->> 'to_role' = p_to_role)
  ) s;
  return jsonb_build_object('configured', true, 'as_of', public.ax_now(), 'date', p_date, 'project_id', p_project, 'tasks', out);
end $$;

-- 보완 요청이 몇 번 갔는지만 알려 준다 (실행 기록 자체는 요청한 사람과 PM만 본다)
create or replace function public.ax_request_info(p_project uuid, p_task text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_member(p_project) then
    (select jsonb_build_object('count', count(*), 'last_at', max(executed_at)) from executions
      where project_id = p_project and task_id = p_task and status = 'succeeded')
  else '{}'::jsonb end
$$;

create or replace function public.ax_member_json(p uuid, uids uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', user_id, 'name', name, 'role', role) order by joined_at), '[]'::jsonb)
    from members where project_id = p and user_id = any(uids)
$$;

-- 보완 요청 카드를 만든다. 수신자는 서버가 역할에서 찾고, 실행 내용은 해시로 고정한다.
-- 메신저 도구를 고르지 않았거나 실행이 꺼져 있으면 복사용 문안만 돌려준다 (카드·발송 0건).
create or replace function public.assistant_propose(p_project uuid, p_turn uuid, p_task text, p_role text, p_text text, p_due date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tv timestamptz; ttitle text; recips uuid[]; payload jsonb; hh text; pid uuid; body text := trim(coalesce(p_text, ''));
begin
  if auth.uid() is null or not public.is_member(p_project) then raise exception '이 프로젝트 멤버가 아닙니다' using errcode = '42501'; end if;
  if p_role not in ('PM','기획','디자인','촬영','편집') then raise exception '받는 역할이 올바르지 않습니다' using errcode = '22023'; end if;
  if char_length(body) not between 1 and 2000 then raise exception '요청 문안은 1자 이상 2000자 이하여야 합니다' using errcode = '22023'; end if;
  if p_turn is not null and not exists (select 1 from assistant_turns where id = p_turn and user_id = auth.uid() and project_id = p_project) then
    raise exception '대화 기록을 찾지 못했습니다' using errcode = '42501';
  end if;
  if p_task is not null then
    select updated_at, data ->> '할 일' into tv, ttitle from docs where id = p_task and project_id = p_project and collection = 'tasks';
    if tv is null then raise exception '업무를 찾지 못했습니다' using errcode = '22023'; end if;
  end if;
  select coalesce(array_agg(user_id order by joined_at), '{}') into recips from members where project_id = p_project and role = p_role and user_id <> auth.uid();
  if not public.ax_has(p_project, 'messenger') or not public.ax_enabled(p_project) then
    return jsonb_build_object('mode', 'copy', 'text', body, 'recipients', public.ax_member_json(p_project, recips),
      'reason', case when not public.ax_enabled(p_project) then '이 팀은 ODD AI 실행이 꺼져 있습니다' else '이 팀은 프로젝트 메신저 도구를 고르지 않았습니다' end,
      'task', case when p_task is null then null else jsonb_build_object('id', p_task, 'title', ttitle) end);
  end if;
  if cardinality(recips) = 0 then raise exception '이 프로젝트에 % 담당 팀원이 없습니다', p_role using errcode = '22023'; end if;
  payload := jsonb_build_object('kind', 'channel_request', 'project', p_project, 'task', p_task, 'task_version', tv,
                                'recipients', to_jsonb(recips), 'channel', 'all', 'text', body, 'due', p_due);
  hh := encode(sha256(convert_to(payload::text, 'UTF8')), 'hex');
  insert into action_proposals (project_id, user_id, turn_id, task_id, task_version, recipient_role, recipients, body, due, payload, hash, expires_at)
       values (p_project, auth.uid(), p_turn, p_task, tv, p_role, recips, body, p_due, payload, hh, public.ax_now() + interval '30 minutes')
  returning id into pid;
  return jsonb_build_object('mode', 'send', 'id', pid, 'version', 1, 'hash', hh, 'recipients', public.ax_member_json(p_project, recips),
    'channel', '프로젝트 전체 대화방', 'text', body, 'due', p_due, 'expires_at', public.ax_now() + interval '30 minutes',
    'task', case when p_task is null then null else jsonb_build_object('id', p_task, 'title', ttitle, 'version', tv) end);
end $$;

-- 카드의 문안이나 기한을 고친다: 새 버전을 만들고 옛 카드는 승인할 수 없게 된다
create or replace function public.assistant_revise(p_proposal uuid, p_text text, p_due date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o action_proposals%rowtype; r jsonb;
begin
  select * into o from action_proposals where id = p_proposal for update;
  if not found or o.user_id <> auth.uid() then raise exception '카드를 찾지 못했습니다' using errcode = '42501'; end if;
  if o.status <> 'proposed' then raise exception '이미 처리된 카드는 고칠 수 없습니다' using errcode = '22023'; end if;
  update action_proposals set status = 'superseded', updated_at = public.ax_now() where id = o.id;
  r := public.assistant_propose(o.project_id, o.turn_id, o.task_id, o.recipient_role, p_text, coalesce(p_due, o.due));
  if r ->> 'mode' = 'send' then
    update action_proposals set version = o.version + 1, prev_id = o.id where id = (r ->> 'id')::uuid;
    r := r || jsonb_build_object('version', o.version + 1, 'prev_id', o.id);
  end if;
  return r;
end $$;

create or replace function public.ax_exec_json(e executions) returns jsonb
language sql stable as $$
  select jsonb_build_object('execution_id', e.id, 'status', e.status, 'message_id', e.message_id, 'error_kind', e.error_kind,
    'executed_at', e.executed_at, 'task_id', e.task_id, 'link', case when e.message_id is null then null else '#messages?m=' || e.message_id end)
$$;

-- 카드를 확인한다. 서버에 저장된 내용만 실행하고, 메시지 작성과 실행 기록을 한 거래로 커밋한다.
-- 두 번 눌러도(응답을 못 받아 다시 눌러도) 같은 실행 키 하나와 메시지 하나.
create or replace function public.assistant_confirm(p_proposal uuid, p_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pr action_proposals%rowtype; e executions%rowtype; err text; reason text; tv timestamptz; mid text; k text; now_ timestamptz := public.ax_now();
begin
  select * into pr from action_proposals where id = p_proposal for update;
  if not found or pr.user_id <> auth.uid() then raise exception '카드를 찾지 못했습니다' using errcode = '42501'; end if;
  k := 'p:' || pr.id::text;
  if pr.status = 'succeeded' then
    select * into e from executions where key = k;
    return public.ax_exec_json(e) || jsonb_build_object('again', true);
  end if;
  if pr.status = 'superseded' then return jsonb_build_object('status', 'rejected', 'reason', '고친 새 카드가 있습니다. 새 카드에서 확인하세요.'); end if;
  if pr.status in ('cancelled','expired','stale') then return jsonb_build_object('status', 'rejected', 'reason', '이 카드는 더 쓸 수 없습니다. 다시 요청하세요.'); end if;
  if pr.hash is distinct from p_hash then return jsonb_build_object('status', 'rejected', 'reason', '카드 내용이 서버와 다릅니다. 다시 요청하세요.'); end if;
  if now_ > pr.expires_at then
    update action_proposals set status = 'expired', updated_at = now_ where id = pr.id;
    return jsonb_build_object('status', 'rejected', 'reason', '카드가 만료됐습니다 (30분). 다시 요청하세요.');
  end if;
  -- 실행 직전 다시 확인: 멤버십, 팀 도구, 실행 켜기, 대상 업무 버전, 수신자
  if not public.is_member(pr.project_id) then err := 'permission'; reason := '이 프로젝트 권한이 없습니다';
  elsif not public.ax_enabled(pr.project_id) or not public.ax_has(pr.project_id, 'messenger') then err := 'module'; reason := '팀 메신저 도구나 ODD AI 실행이 꺼졌습니다';
  elsif exists (select 1 from unnest(pr.recipients) u where not exists (select 1 from members m where m.project_id = pr.project_id and m.user_id = u and m.role = pr.recipient_role)) then
    err := 'recipient'; reason := '받는 사람이 바뀌었습니다. 다시 요청하세요';
  elsif pr.task_id is not null then
    select updated_at into tv from docs where id = pr.task_id and project_id = pr.project_id;
    if tv is null then err := 'target'; reason := '업무가 지워졌습니다';
    elsif tv <> pr.task_version then err := 'stale'; reason := '카드를 만든 뒤 업무가 바뀌었습니다. 바뀐 내용을 보고 다시 요청하세요';
    end if;
  end if;
  if err is not null then
    insert into executions (key, project_id, user_id, proposal_id, task_id, status, error_kind, executed_at)
         values (k, pr.project_id, pr.user_id, pr.id, pr.task_id, 'failed', err, now_)
    on conflict (key) do update set status = 'failed', error_kind = err, attempts = executions.attempts + 1, executed_at = now_
    returning * into e;
    update action_proposals set status = case when err in ('stale','recipient','target') then 'stale' else 'failed' end, updated_at = now_ where id = pr.id;
    return public.ax_exec_json(e) || jsonb_build_object('reason', reason);
  end if;
  mid := 'ax' || replace(pr.id::text, '-', '');
  insert into docs (id, project_id, collection, owner, data)
       values (mid, pr.project_id, 'messages', pr.user_id, jsonb_build_object('text', pr.body, 'at', now_, 'task', pr.task_id,
               'mention', to_jsonb(pr.recipients), '기한', pr.due, 'ax', jsonb_build_object('kind', '보완 요청', 'proposal', pr.id)))
  on conflict (id) do nothing;
  insert into executions (key, project_id, user_id, proposal_id, task_id, status, message_id, executed_at, confirmed_at)
       values (k, pr.project_id, pr.user_id, pr.id, pr.task_id, 'succeeded', mid, now_, now_)
  on conflict (key) do update set status = 'succeeded', message_id = mid, error_kind = null, attempts = executions.attempts + 1, executed_at = now_, confirmed_at = now_
  returning * into e;
  update action_proposals set status = 'succeeded', updated_at = now_ where id = pr.id;
  return public.ax_exec_json(e);
end $$;

create or replace function public.assistant_cancel(p_proposal uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update action_proposals set status = 'cancelled', updated_at = public.ax_now() where id = p_proposal and user_id = auth.uid() and status = 'proposed';
end $$;

create or replace function public.assistant_execution(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e executions%rowtype;
begin
  select * into e from executions where id = p_id;
  if not found or not (e.user_id = auth.uid() or public.is_pm(e.project_id)) or not public.is_member(e.project_id) then
    raise exception '실행 기록을 찾지 못했습니다' using errcode = '42501';
  end if;
  return public.ax_exec_json(e);
end $$;

-- ---------------------------------------------------------------- 반복 규칙
-- 허용된 조건 템플릿: handoff_missing (인계 기준의 필수 자료가 기준 시각에 아직 없으면 받는 쪽이 아닌 넘기는 역할에게 보완 요청)
create or replace function public.ax_rule_spec(p_project uuid, p_spec jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h jsonb; db int; ct text;
begin
  if coalesce(p_spec ->> 'trigger', '') <> 'handoff_missing' then raise exception '지원하는 조건은 인계 자료 누락뿐입니다' using errcode = '22023'; end if;
  select x into h from jsonb_array_elements(public.ax_cfg(p_project) -> 'handoffs') x where x ->> 'stage' = p_spec ->> 'stage' limit 1;
  if h is null then raise exception '인계 기준에 없는 단계입니다' using errcode = '22023'; end if;
  ct := coalesce(p_spec ->> 'check_time', '09:00');
  if ct !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception '점검 시각은 00:00~23:59 형식입니다' using errcode = '22023'; end if;
  db := coalesce((p_spec ->> 'days_before')::int, 1);
  if db not between 0 and 7 then raise exception '며칠 전 점검은 0~7일입니다' using errcode = '22023'; end if;
  if coalesce((p_spec ->> 'remind')::boolean, false) then raise exception '재알림은 아직 지원하지 않습니다' using errcode = '22023'; end if;
  return jsonb_build_object('trigger', 'handoff_missing', 'stage', h ->> 'stage', 'items', h -> 'required_items',
    'recipient_role', coalesce(p_spec ->> 'recipient_role', h ->> 'from_role'), 'to_role', h ->> 'to_role',
    'check_time', ct, 'days_before', db, 'remind', false, 'end', 'project_deadline');
end $$;

-- 규칙 초안. 직접 위임한 내 말(서버가 다시 판정)에서만, 한 말에 하나만. 초안은 예약 대상이 아니다.
create or replace function public.rule_draft(p_project uuid, p_turn uuid, p_spec jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t assistant_turns%rowtype; r rules%rowtype; sp jsonb;
begin
  if not public.is_member(p_project) then raise exception '이 프로젝트 멤버가 아닙니다' using errcode = '42501'; end if;
  select * into t from assistant_turns where id = p_turn and user_id = auth.uid() and project_id = p_project;
  if not found or public.assistant_intent(t.text) <> 'delegate_rule' then
    raise exception '반복 규칙은 내가 직접 맡긴 말("다음부터는 내가 안 물어봐도 챙겨줘")에서만 만들 수 있습니다' using errcode = '42501';
  end if;
  select * into r from rules where source_turn = p_turn;
  if found then return to_jsonb(r); end if;
  sp := public.ax_rule_spec(p_project, p_spec);
  if not exists (select 1 from members where project_id = p_project and role = sp ->> 'recipient_role') then
    raise exception '% 담당 팀원이 없습니다', sp ->> 'recipient_role' using errcode = '22023';
  end if;
  insert into rules (project_id, owner, source_turn, spec, tz) values (p_project, auth.uid(), p_turn, sp, coalesce(public.ax_cfg(p_project) ->> 'tz', 'Asia/Seoul'))
  returning * into r;
  return to_jsonb(r);
end $$;

-- 화면의 '이 조건으로 자동화 켜기' 버튼 전용. ODD AI(대화)는 이 함수를 부르는 도구가 없다.
create or replace function public.rule_activate(p_rule uuid, p_revision int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r rules%rowtype;
begin
  select * into r from rules where id = p_rule for update;
  if not found or r.owner <> auth.uid() then raise exception '규칙을 찾지 못했습니다' using errcode = '42501'; end if;
  if r.revision <> p_revision then raise exception '규칙이 바뀌었습니다. 바뀐 조건을 보고 다시 켜세요' using errcode = '22023'; end if;
  if r.status not in ('draft','paused') then raise exception '이미 켜져 있거나 끝난 규칙입니다' using errcode = '22023'; end if;
  if not public.ax_can_approve(r.project_id, auth.uid()) then raise exception '반복 규칙은 PM이나 검토자만 켤 수 있습니다' using errcode = '42501'; end if;
  if not public.ax_enabled(r.project_id) or not public.ax_has(r.project_id, 'automation') or not public.ax_has(r.project_id, 'messenger') then
    raise exception '팀 도구에 반복 업무 자동화와 프로젝트 메신저가 있어야 켤 수 있습니다' using errcode = '42501';
  end if;
  perform public.ax_rule_spec(r.project_id, r.spec);   -- 인계 기준이 바뀌어 단계가 없어졌으면 거절
  update rules set status = 'active', activated_at = public.ax_now(), activated_revision = revision, pause_reason = null, updated_at = public.ax_now()
   where id = r.id returning * into r;
  return to_jsonb(r);
end $$;

-- 조건·수신자를 고치면 새 개정이 되고, 다시 켤 때까지 보내지 않는다
create or replace function public.rule_revise(p_rule uuid, p_spec jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r rules%rowtype; sp jsonb;
begin
  select * into r from rules where id = p_rule for update;
  if not found or r.owner <> auth.uid() then raise exception '규칙을 찾지 못했습니다' using errcode = '42501'; end if;
  sp := public.ax_rule_spec(r.project_id, p_spec);
  update rule_occurrences set status = 'cancelled', reason = '규칙 개정', updated_at = public.ax_now() where rule_id = r.id and status = 'scheduled';
  update rules set spec = sp, revision = revision + 1, status = case when status = 'stopped' then 'stopped' else 'draft' end, updated_at = public.ax_now()
   where id = r.id returning * into r;
  return to_jsonb(r);
end $$;

-- 바로 멈춘다. 새 예약을 멈추고 보내기 전 대기 건을 취소한다. 이미 보낸 기록은 남긴다. (앱을 다시 켜도 서버에 멈춤으로 남는다)
create or replace function public.rule_pause(p_rule uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r rules%rowtype; c int; s int;
begin
  select * into r from rules where id = p_rule for update;
  if not found or not (r.owner = auth.uid() or public.is_pm(r.project_id)) then raise exception '규칙을 찾지 못했습니다' using errcode = '42501'; end if;
  update rules set status = 'paused', paused_at = public.ax_now(), pause_reason = '사용자가 멈춤', updated_at = public.ax_now() where id = r.id and status in ('active','draft');
  with x as (update rule_occurrences set status = 'cancelled', reason = '규칙 중지', updated_at = public.ax_now() where rule_id = r.id and status = 'scheduled' returning 1)
  select count(*) into c from x;
  select count(*) into s from rule_occurrences where rule_id = r.id and status in ('claimed','sent');
  return jsonb_build_object('id', r.id, 'status', 'paused', 'cancelled', c, 'already_sent', s);
end $$;

-- 작업 실행기: 열린 앱이 1분마다 부른다 (누가 불러도 규칙을 켠 사람의 권한으로 다시 확인한다).
-- 회차는 (규칙, 개정, 업무, 마감일)로 한 번만 만들고, 기준 시각이 지난 회차만 점유해서 보낸다.
create or replace function public.run_due_rules(p_project uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r rules%rowtype; o rule_occurrences%rowtype; t record; e executions%rowtype;
  now_ timestamptz := public.ax_now(); n_sched int := 0; n_sent int := 0; n_skip int := 0; n_cancel int := 0; n_paused int := 0;
  k text; mid text; recips uuid[]; missing text[]; ok boolean; dl date; x int;
begin
  if not public.is_member(p_project) then raise exception '이 프로젝트 멤버가 아닙니다' using errcode = '42501'; end if;
  for r in select * from rules where project_id = p_project and status = 'active' for update skip locked loop
    -- 규칙이 아직 유효한가: 켠 사람의 권한, 팀 도구, 실행 켜기, 인계 기준
    ok := public.ax_can_approve(r.project_id, r.owner) and public.ax_enabled(r.project_id)
          and public.ax_has(r.project_id, 'automation') and public.ax_has(r.project_id, 'messenger')
          and exists (select 1 from jsonb_array_elements(public.ax_cfg(r.project_id) -> 'handoffs') h where h ->> 'stage' = r.spec ->> 'stage');
    if not ok then
      update rules set status = 'paused', paused_at = now_, pause_reason = '권한·팀 도구·인계 기준이 바뀌어 멈춤', updated_at = now_ where id = r.id;
      update rule_occurrences set status = 'cancelled', reason = '규칙 자동 멈춤', updated_at = now_ where rule_id = r.id and status = 'scheduled';
      n_paused := n_paused + 1; continue;
    end if;
    if r.activated_revision is distinct from r.revision then continue; end if;
    select deadline into dl from projects where id = r.project_id;
    if dl is not null and (now_ at time zone r.tz)::date > dl then
      update rules set status = 'stopped', pause_reason = '프로젝트 마감이 지나 끝남', updated_at = now_ where id = r.id;
      update rule_occurrences set status = 'cancelled', reason = '규칙 끝남', updated_at = now_ where rule_id = r.id and status = 'scheduled';
      continue;
    end if;
    -- 회차 만들기 (같은 업무·같은 마감은 다시 만들지 않음)
    for t in select d.id, left(d.data ->> '마감', 10) as due from docs d
              where d.project_id = r.project_id and d.collection = 'tasks' and d.data ->> '인계 단계' = r.spec ->> 'stage'
                and coalesce(d.data ->> '상태', '') not in ('완료','취소') and left(d.data ->> '마감', 10) ~ '^\d{4}-\d{2}-\d{2}$' loop
      insert into rule_occurrences (rule_id, revision, task_id, occurrence_key, scheduled_at)
           values (r.id, r.revision, t.id, t.due,
                   ((t.due::date - (r.spec ->> 'days_before')::int)::timestamp + (r.spec ->> 'check_time')::time) at time zone r.tz)
      on conflict do nothing;
      get diagnostics x = row_count; n_sched := n_sched + x;
    end loop;
    -- 마감이 바뀌었거나 업무가 끝났거나 지워진 회차는 취소
    with c as (update rule_occurrences oo set status = 'cancelled', reason = '일정 변경·취소', updated_at = now_
                where oo.rule_id = r.id and oo.status = 'scheduled'
                  and not exists (select 1 from docs d where d.id = oo.task_id and d.project_id = r.project_id
                                   and d.data ->> '인계 단계' = r.spec ->> 'stage' and coalesce(d.data ->> '상태', '') not in ('완료','취소')
                                   and left(d.data ->> '마감', 10) = oo.occurrence_key)
               returning 1)
    select count(*) into x from c; n_cancel := n_cancel + x;
    -- 기준 시각이 지난 회차를 점유해서 처리
    for o in select * from rule_occurrences where rule_id = r.id and revision = r.revision and status = 'scheduled' and scheduled_at <= now_
              order by scheduled_at for update skip locked loop
      select array_agg(it) into missing from jsonb_array_elements_text(r.spec -> 'items') it
       where not exists (select 1 from docs f where f.project_id = r.project_id and f.collection = 'files' and f.data ->> '업무' = o.task_id and f.data ->> '인계 항목' = it);
      if missing is null then
        update rule_occurrences set status = 'skipped', reason = '자료가 모두 도착함', updated_at = now_ where id = o.id; n_skip := n_skip + 1; continue;
      end if;
      select coalesce(array_agg(user_id order by joined_at), '{}') into recips from members where project_id = r.project_id and role = r.spec ->> 'recipient_role' and user_id <> r.owner;
      if cardinality(recips) = 0 then
        update rule_occurrences set status = 'failed', reason = '받을 팀원이 없음', updated_at = now_ where id = o.id; n_skip := n_skip + 1; continue;
      end if;
      update rule_occurrences set status = 'claimed', updated_at = now_ where id = o.id;
      k := 'o:' || o.id::text; mid := 'ar' || replace(o.id::text, '-', '');
      insert into docs (id, project_id, collection, owner, data)
           values (mid, r.project_id, 'messages', r.owner, jsonb_build_object(
             'text', format('[자동 점검] %s 마감 %s 업무에 필요한 %s이(가) 아직 없습니다. 올려 주세요.',
                            (select data ->> '할 일' from docs where id = o.task_id), to_char(o.occurrence_key::date, 'MM/DD'), array_to_string(missing, ', ')),
             'at', now_, 'task', o.task_id, 'mention', to_jsonb(recips),
             'ax', jsonb_build_object('kind', '자동 보완 요청', 'rule', r.id, 'revision', r.revision, 'occurrence', o.id)))
      on conflict (id) do nothing;
      insert into executions (key, project_id, user_id, rule_id, rule_revision, occurrence_id, task_id, status, message_id, executed_at, confirmed_at)
           values (k, r.project_id, r.owner, r.id, r.revision, o.id, o.task_id, 'succeeded', mid, now_, now_)
      on conflict (key) do nothing returning * into e;
      update rule_occurrences set status = 'sent', execution_id = (select id from executions where key = k), updated_at = now_ where id = o.id;
      n_sent := n_sent + 1;
    end loop;
  end loop;
  return jsonb_build_object('scheduled', n_sched, 'sent', n_sent, 'skipped', n_skip, 'cancelled', n_cancel, 'paused', n_paused, 'at', now_);
end $$;

-- ---------------------------------------------------------------- 공개 범위
do $$
declare f text;
begin
  foreach f in array array[
    'public.ax_apply(uuid, jsonb)', 'public.assistant_turn(uuid, text, text, text, text, jsonb)',
    'public.ax_handoff_status(uuid, date, text)', 'public.assistant_propose(uuid, uuid, text, text, text, date)',
    'public.assistant_revise(uuid, text, date)', 'public.assistant_confirm(uuid, text)', 'public.assistant_cancel(uuid)',
    'public.assistant_execution(uuid)', 'public.rule_draft(uuid, uuid, jsonb)', 'public.rule_activate(uuid, integer)',
    'public.rule_revise(uuid, jsonb)', 'public.rule_pause(uuid)', 'public.run_due_rules(uuid)'] loop
    execute 'revoke all on function ' || f || ' from public';
    execute 'revoke all on function ' || f || ' from anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
  foreach f in array array['public.ax_cfg(uuid)', 'public.ax_has(uuid, text)', 'public.ax_enabled(uuid)', 'public.ax_can_approve(uuid, uuid)',
    'public.ax_request_info(uuid, text)', 'public.ax_member_json(uuid, uuid[])', 'public.ax_rule_spec(uuid, jsonb)'] loop
    -- 안에서만 쓰는 도우미 (Supabase는 새 함수에 authenticated 실행 권한을 기본으로 주므로 그것까지 거둔다)
    execute 'revoke all on function ' || f || ' from public';
    execute 'revoke all on function ' || f || ' from anon';
    execute 'revoke all on function ' || f || ' from authenticated';
  end loop;
end $$;
grant execute on function public.ax_request_info(uuid, text) to authenticated;   -- ax_handoff_status(권한: 부른 사람)가 쓴다
grant select on public.assistant_turns, public.action_proposals, public.executions, public.rules, public.rule_occurrences to authenticated;
revoke insert, update, delete on public.assistant_turns, public.action_proposals, public.executions, public.rules, public.rule_occurrences from authenticated;
revoke all on public.assistant_turns, public.action_proposals, public.executions, public.rules, public.rule_occurrences from anon;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.rules; exception when duplicate_object then null; end;
  end if;
end $$;

-- 되돌리기 (0.7.0에서 더한 것만 지운다. 필요할 때만 주석을 풀어 실행):
-- drop function if exists public.run_due_rules(uuid), public.rule_pause(uuid), public.rule_revise(uuid, jsonb), public.rule_activate(uuid, integer),
--   public.rule_draft(uuid, uuid, jsonb), public.ax_rule_spec(uuid, jsonb), public.assistant_execution(uuid), public.assistant_cancel(uuid),
--   public.assistant_confirm(uuid, text), public.ax_exec_json(public.executions), public.assistant_revise(uuid, text, date),
--   public.assistant_propose(uuid, uuid, text, text, text, date), public.ax_member_json(uuid, uuid[]), public.ax_request_info(uuid, text),
--   public.ax_handoff_status(uuid, date, text), public.assistant_turn(uuid, text, text, text, text, jsonb), public.assistant_intent(text),
--   public.ax_apply(uuid, jsonb), public.ax_modules(), public.ax_can_approve(uuid, uuid), public.ax_enabled(uuid), public.ax_has(uuid, text),
--   public.ax_cfg(uuid), public.ax_now();
-- drop table if exists public.rule_occurrences, public.executions, public.rules, public.action_proposals, public.assistant_turns;
-- alter table public.projects drop constraint if exists projects_ax_size;
-- alter table public.projects drop column if exists ax;
