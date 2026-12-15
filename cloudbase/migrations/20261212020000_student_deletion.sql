alter table public.tutor_profiles add column deleting boolean not null default false;

-- Keep the provider's billing totals when a student's identifying data is erased.
alter table public.tutor_ai_usage
  alter column submission_id drop not null,
  alter column student_id drop not null,
  drop constraint tutor_ai_usage_submission_id_fkey,
  drop constraint tutor_ai_usage_student_id_fkey,
  add foreign key (submission_id) references public.tutor_submissions(id) on delete set null,
  add foreign key (student_id) references public.tutor_profiles(uid) on delete set null;

-- Remember replaced answer photos so they can be removed with the student later.
create table public.tutor_answer_files (
  student_id varchar(64) not null references public.tutor_profiles(uid) on delete cascade,
  path text not null,
  primary key (student_id, path)
);
create index tutor_answer_files_path on public.tutor_answer_files(path);
alter table public.tutor_answer_files enable row level security;
revoke all on public.tutor_answer_files from public, anon, authenticated;

insert into public.tutor_answer_files(student_id, path)
select distinct s.student_id, p.path
from public.tutor_answer_keys a
join public.tutor_submissions s on s.id = a.submission_id
cross join lateral unnest(a.image_paths) p(path)
where p.path is not null;

create function public.tutor_track_answer_files() returns trigger
language plpgsql security definer set search_path = '' as $$
declare student public.tutor_profiles%rowtype;
begin
  select p.* into student from public.tutor_submissions s
  join public.tutor_profiles p on p.uid = s.student_id
  where s.id = new.submission_id for share of p;
  if student.deleting then raise exception '该学生正在删除'; end if;
  if exists (
    select 1 from public.tutor_answer_files f join public.tutor_profiles p on p.uid = f.student_id
    where p.deleting and f.path = any(new.image_paths)
  ) then raise exception '参考答案图片正在清理，请重新上传'; end if;
  insert into public.tutor_answer_files(student_id, path)
  select student.uid, path from unnest(new.image_paths) path
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.tutor_track_answer_files() from public;
create trigger tutor_track_answer_files before insert or update on public.tutor_answer_keys
for each row execute function public.tutor_track_answer_files();

create function public.tutor_guard_deleting_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.deleting and (new.active or not new.deleting) then
    raise exception '该学生正在删除';
  end if;
  if new.role = 'parent' and (tg_op = 'INSERT' or new.active) then
    perform 1 from public.tutor_profiles
    where uid = new.parent_student_id and not deleting for share;
    if not found then raise exception '该学生正在删除'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.tutor_guard_deleting_profile() from public;
create trigger tutor_guard_deleting_profile before insert or update on public.tutor_profiles
for each row execute function public.tutor_guard_deleting_profile();

-- Serialize authenticated homework uploads with the student being frozen.
create function public.tutor_can_upload_homework(target varchar) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.tutor_profiles
  where uid = target and uid = (current_setting('request.jwt.claims',true)::json->>'sub')
    and role = 'student' and active for share;
  return found;
end;
$$;
revoke all on function public.tutor_can_upload_homework(varchar) from public;
grant execute on function public.tutor_can_upload_homework(varchar) to authenticated;
alter policy tutor_guard_insert on storage.objects
  with check (bucket_id <> 'tutor-homework' or public.tutor_can_upload_homework(split_part(name,'/',1)::varchar));

create function public.tutor_delete_student(target varchar, teacher varchar, finalize boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  parent_uid varchar;
  homework text[];
  answers text[];
begin
  -- Share the grading claim lock so no new AI call can start after the freeze.
  perform pg_advisory_xact_lock(318192);
  perform 1 from public.tutor_profiles
  where uid = target and teacher_id = teacher and role = 'student'
    and exists (select 1 from public.tutor_profiles t where t.uid = teacher and t.role = 'teacher' and t.active)
  for update;
  if not found then return jsonb_build_object('state', 'unavailable'); end if;

  update public.tutor_profiles set active = false, deleting = true where uid = target;
  select uid into parent_uid from public.tutor_profiles where parent_student_id = target and role = 'parent';
  update public.tutor_profiles set active = false where uid = parent_uid;
  if exists (
    select 1 from public.tutor_ai_reviews r join public.tutor_submissions s on s.id = r.submission_id
    where s.student_id = target and r.status = 'running' and r.updated_at > now() - interval '5 minutes'
  ) then return jsonb_build_object('state', 'grading'); end if;

  homework := array(
    select name from storage.objects where bucket_id = 'tutor-homework' and starts_with(name, target || '/')
    order by name limit 100
  );
  answers := array(
    select o.name from public.tutor_answer_files f join storage.objects o on o.name = f.path
    where f.student_id = target and o.bucket_id = 'tutor-answers'
      and not exists (select 1 from public.tutor_answer_files other where other.path = f.path and other.student_id <> target)
    order by o.name limit 100
  );
  if not finalize or cardinality(homework) + cardinality(answers) > 0 then
    return jsonb_build_object('state', 'cleaning', 'homework', homework, 'answers', answers, 'parent_uid', parent_uid);
  end if;

  delete from public.tutor_practice_questions where student_id = target;
  update public.tutor_practice_questions set source_wrong_id = null where source_wrong_id in (
    select id from public.tutor_wrong_questions where student_id = target
  );
  delete from public.tutor_wrong_questions where student_id = target;
  delete from public.tutor_knowledge_stats where student_id = target;
  delete from public.tutor_error_stats where student_id = target;
  delete from public.tutor_weekly_stats where student_id = target;
  delete from public.tutor_learning_profiles where student_id = target;
  delete from public.tutor_weekly_reports where student_id = target;
  delete from public.tutor_lesson_plans where student_id = target;
  delete from public.tutor_question_reviews where submission_id in (select id from public.tutor_submissions where student_id = target);
  delete from public.tutor_ai_reviews where submission_id in (select id from public.tutor_submissions where student_id = target);
  delete from public.tutor_annotations where submission_id in (select id from public.tutor_submissions where student_id = target);
  delete from public.tutor_answer_keys where submission_id in (select id from public.tutor_submissions where student_id = target);
  delete from public.tutor_reviews where submission_id in (select id from public.tutor_submissions where student_id = target);
  update public.tutor_ai_usage set task_id = null where student_id = target;
  delete from public.tutor_submissions where student_id = target;
  delete from public.tutor_profiles where uid = parent_uid;
  delete from public.tutor_profiles where uid = target;
  return jsonb_build_object('state', 'deleted');
end;
$$;
revoke all on function public.tutor_delete_student(varchar, varchar, boolean) from public, anon, authenticated;
grant execute on function public.tutor_delete_student(varchar, varchar, boolean) to service_role;
