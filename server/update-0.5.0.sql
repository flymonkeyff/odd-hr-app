-- ============================================================================
-- ODD HR 0.5.0 서버 업데이트: 프로젝트 삭제
-- Supabase → SQL Editor 에 이 부분만 붙여 넣고 Run. (setup.sql 맨 아래에도 들어 있다. 여러 번 실행해도 안전하다.)
--
--   delete_project(프로젝트, 이름)  PM만, 프로젝트 이름을 똑같이 넣어야 지운다.
--   팀원·입장 코드·모든 기록(docs)이 함께 지워진다 (되돌릴 수 없음).
--   드라이브 파일(저장소)은 앱이 이 함수를 부르기 전에 먼저 지운다.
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
