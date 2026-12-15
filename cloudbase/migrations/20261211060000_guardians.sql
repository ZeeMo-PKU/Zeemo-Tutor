-- 家长只能通过独立的只读 RPC 获取绑定学生的家长视图。
alter table public.tutor_profiles
  add column parent_student_id varchar(64) unique references public.tutor_profiles(uid),
  add column parent_username varchar(64),
  drop constraint tutor_profiles_role_check,
  drop constraint tutor_profiles_check,
  add constraint tutor_profiles_role_check check (role in ('teacher', 'student', 'parent')),
  add constraint tutor_profiles_role_binding_check check (
    (role = 'teacher' and teacher_id is null and parent_student_id is null and parent_username is null)
    or (role = 'student' and teacher_id is not null and teacher_id <> uid and parent_student_id is null and parent_username is null)
    or (role = 'parent' and teacher_id is null and parent_student_id is not null and parent_student_id <> uid
        and parent_username is not null and parent_username ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$')
  );

create policy tutor_parent_profiles_teacher_read on public.tutor_profiles
  for select to authenticated using (role = 'parent' and public.tutor_teaches(parent_student_id));

create function public.tutor_parent_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  student public.tutor_profiles%rowtype;
  homework jsonb;
  reports jsonb;
  submitted bigint;
  reviewed bigint;
begin
  select s.* into student
  from public.tutor_profiles p
  join public.tutor_profiles s on s.uid = p.parent_student_id
  where p.uid = (current_setting('request.jwt.claims', true)::json ->> 'sub')
    and p.role = 'parent' and p.active and s.role = 'student' and s.active;
  if not found then
    raise exception using errcode = '42501', message = '家长账号未绑定或查看权限已暂停';
  end if;

  select count(*), count(r.submission_id) into submitted, reviewed
  from public.tutor_submissions s
  left join public.tutor_reviews r on r.submission_id = s.id
  where s.student_id = student.uid;

  select coalesce(jsonb_agg(to_jsonb(item) order by item.created_at desc, item.id desc), '[]'::jsonb)
    into homework
  from (
    select s.id, s.title, s.subject, s.created_at, r.submission_id is not null as reviewed,
           r.comment, r.score, r.max_score
    from public.tutor_submissions s
    left join public.tutor_reviews r on r.submission_id = s.id
    where s.student_id = student.uid
    order by s.created_at desc, s.id desc
    limit 20
  ) item;

  select coalesce(jsonb_agg(to_jsonb(item) order by item.week_start desc), '[]'::jsonb)
    into reports
  from (
    select distinct on (r.week_start) r.id, r.week_start, r.version,
           jsonb_build_object('summary', r.content -> 'summary',
                              'improved', r.content -> 'improved',
                              'unresolved', r.content -> 'unresolved',
                              'recommend_review', r.content -> 'recommend_review',
                              'next_focus', r.content -> 'next_focus') as content
    from public.tutor_weekly_reports r
    where r.student_id = student.uid and r.status = 'published'
    order by r.week_start desc, r.version desc
    limit 12
  ) item;

  return jsonb_build_object('student_name', student.display_name, 'submitted', submitted,
                            'reviewed', reviewed, 'homework', homework, 'reports', reports);
end;
$$;
revoke all on function public.tutor_parent_dashboard() from public, anon;
grant execute on function public.tutor_parent_dashboard() to authenticated;
