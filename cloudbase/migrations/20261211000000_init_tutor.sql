-- Private, teacher-scoped tutor data. No public grants.
create table public.tutor_profiles (
 uid varchar(64) primary key,
 display_name text not null check (char_length(display_name) between 1 and 80),
 role text not null check (role in ('teacher','student')),
 teacher_id varchar(64) references public.tutor_profiles(uid),
 active boolean not null default true,
 check ((role='teacher' and teacher_id is null) or (role='student' and teacher_id is not null and teacher_id<>uid))
);
alter table public.tutor_profiles enable row level security;
revoke all on public.tutor_profiles from public, anon, authenticated;
grant select on public.tutor_profiles to authenticated;
-- SECURITY DEFINER helpers avoid recursive profile RLS; fixed search path.
create function public.tutor_can_read(target varchar) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.tutor_profiles p where p.uid=(current_setting('request.jwt.claims',true)::json->>'sub') and p.active and (p.uid=target or (p.role='teacher' and exists(select 1 from public.tutor_profiles s where s.uid=target and s.teacher_id=p.uid and s.role='student'))));
$$;
create function public.tutor_is_student(target varchar) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.tutor_profiles p where p.uid=(current_setting('request.jwt.claims',true)::json->>'sub') and p.uid=target and p.active and p.role='student');
$$;
create function public.tutor_teaches(target varchar) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.tutor_profiles p join public.tutor_profiles s on s.teacher_id=p.uid where p.uid=(current_setting('request.jwt.claims',true)::json->>'sub') and p.active and p.role='teacher' and s.uid=target and s.role='student');
$$;
revoke all on function public.tutor_can_read(varchar), public.tutor_is_student(varchar), public.tutor_teaches(varchar) from public;
grant execute on function public.tutor_can_read(varchar), public.tutor_is_student(varchar), public.tutor_teaches(varchar) to authenticated;
create policy tutor_profiles_read on public.tutor_profiles for select to authenticated using (public.tutor_can_read(uid));
create table public.tutor_submissions (
 id uuid primary key default gen_random_uuid(),
 student_id varchar(64) not null references public.tutor_profiles(uid),
 title text not null check(char_length(title) between 1 and 100),
 subject text not null check(subject in ('数学','物理','化学','英语','语文','其他')),
 note text not null default '' check(char_length(note)<=1000),
 image_paths text[] not null check(cardinality(image_paths) between 1 and 10),
 created_at timestamptz not null default now()
);
create index tutor_submissions_owner_time on public.tutor_submissions(student_id,created_at desc);
alter table public.tutor_submissions enable row level security;
revoke all on public.tutor_submissions from public, anon, authenticated;
grant select on public.tutor_submissions to authenticated;
grant insert(student_id,title,subject,note,image_paths) on public.tutor_submissions to authenticated;
create policy tutor_submissions_read on public.tutor_submissions for select to authenticated using(public.tutor_can_read(student_id));
-- Validate every attachment points at an uploaded object owned by the student.
create function public.tutor_valid_images(paths text[], target varchar) returns boolean
language sql stable security definer set search_path = '' as $$
 select cardinality(paths) between 1 and 10 and not exists (
  select 1 from unnest(paths) p(path) where p.path is null or split_part(p.path,'/',1)<>target or not exists(select 1 from storage.objects o where o.bucket_id='tutor-homework' and o.name=p.path and o.owner_id::text=target::text)
 );
$$;
revoke all on function public.tutor_valid_images(text[],varchar) from public;
grant execute on function public.tutor_valid_images(text[],varchar) to authenticated;
create policy tutor_submissions_insert on public.tutor_submissions for insert to authenticated with check(public.tutor_is_student(student_id) and public.tutor_valid_images(image_paths,student_id));
create table public.tutor_reviews (
 submission_id uuid primary key references public.tutor_submissions(id),
 comment text not null default '' check(char_length(comment)<=6000),
 score numeric check(score>=0),
 max_score numeric check(max_score>0),
 updated_at timestamptz not null default now(),
 check((score is null and max_score is null) or (score is not null and max_score is not null and score<=max_score))
);
alter table public.tutor_reviews enable row level security;
revoke all on public.tutor_reviews from public, anon, authenticated;
grant select,insert on public.tutor_reviews to authenticated;
grant update(comment,score,max_score,updated_at) on public.tutor_reviews to authenticated;
create policy tutor_reviews_read on public.tutor_reviews for select to authenticated using(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_can_read(s.student_id)));
create policy tutor_reviews_insert on public.tutor_reviews for insert to authenticated with check(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id)));
create policy tutor_reviews_update on public.tutor_reviews for update to authenticated using(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id))) with check(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id)));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('tutor-homework','tutor-homework',false,5*1024*1024,array['image/jpeg']);
create policy tutor_homework_read on storage.objects for select to authenticated using(bucket_id='tutor-homework' and public.tutor_can_read(split_part(name,'/',1)::varchar));
create policy tutor_homework_upload on storage.objects for insert to authenticated with check(bucket_id='tutor-homework' and public.tutor_is_student(split_part(name,'/',1)::varchar));
-- Restrictive guard protects this bucket from unrelated permissive storage policies.
create policy tutor_guard_anon on storage.objects as restrictive for all to anon
using(bucket_id <> 'tutor-homework') with check(bucket_id <> 'tutor-homework');
create policy tutor_guard_read on storage.objects as restrictive for select to authenticated
using(bucket_id <> 'tutor-homework' or public.tutor_can_read(split_part(name,'/',1)::varchar));
create policy tutor_guard_insert on storage.objects as restrictive for insert to authenticated
with check(bucket_id <> 'tutor-homework' or public.tutor_is_student(split_part(name,'/',1)::varchar));
create policy tutor_guard_update on storage.objects as restrictive for update to authenticated
using(bucket_id <> 'tutor-homework') with check(bucket_id <> 'tutor-homework');
create policy tutor_guard_delete on storage.objects as restrictive for delete to authenticated
using(bucket_id <> 'tutor-homework');
