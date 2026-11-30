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
