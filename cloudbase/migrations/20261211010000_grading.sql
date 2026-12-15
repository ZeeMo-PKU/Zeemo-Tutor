-- Incremental migration: existing users/submissions/reviews remain intact.
alter table public.tutor_submissions add column ai_consent boolean not null default false;
grant insert(ai_consent) on public.tutor_submissions to authenticated;
-- Students can grant permission for their existing homework, but cannot modify other fields.
grant update(ai_consent) on public.tutor_submissions to authenticated;
create policy tutor_consent_update on public.tutor_submissions for update to authenticated using(public.tutor_is_student(student_id)) with check(public.tutor_is_student(student_id));
create table public.tutor_answer_keys (
 submission_id uuid primary key references public.tutor_submissions(id),
 answer_text text not null default '' check(length(answer_text)<=12000),
 image_paths text[] not null default '{}' check(cardinality(image_paths)<=3)
);
create table public.tutor_ai_reviews (
 submission_id uuid primary key references public.tutor_submissions(id),
 status text not null check(status in ('running','done','failed')),
 result jsonb, attempts integer not null default 1 check(attempts between 1 and 2),
 updated_at timestamptz not null default now(), error text, run_id uuid not null default gen_random_uuid()
);
create table public.tutor_ai_usage (
 id uuid primary key default gen_random_uuid(), submission_id uuid not null references public.tutor_submissions(id),
 student_id varchar(64) not null references public.tutor_profiles(uid), created_at timestamptz not null default now()
);
create index tutor_ai_usage_time on public.tutor_ai_usage(created_at);
create table public.tutor_annotations (
 submission_id uuid primary key references public.tutor_submissions(id),
 strokes jsonb not null default '{}' check(jsonb_typeof(strokes)='object' and octet_length(strokes::text)<=500000)
);
create table public.tutor_question_reviews (
 submission_id uuid primary key references public.tutor_submissions(id),
 questions jsonb not null default '[]' check(jsonb_typeof(questions)='array' and jsonb_array_length(questions)<=100 and octet_length(questions::text)<=400000)
);
-- Explicit teacher-only answer access; all other artifacts visible to assigned student + teacher.
alter table public.tutor_answer_keys enable row level security;
alter table public.tutor_ai_reviews enable row level security;
alter table public.tutor_ai_usage enable row level security;
alter table public.tutor_annotations enable row level security;
alter table public.tutor_question_reviews enable row level security;
revoke all on public.tutor_answer_keys,public.tutor_ai_reviews,public.tutor_ai_usage,public.tutor_annotations,public.tutor_question_reviews from public,anon,authenticated;
grant select,insert,update on public.tutor_answer_keys,public.tutor_annotations,public.tutor_question_reviews to authenticated;
grant select on public.tutor_ai_reviews to authenticated;
grant select,insert,update on public.tutor_ai_reviews to service_role;
grant select,insert on public.tutor_ai_usage to service_role;
grant select on public.tutor_answer_keys,public.tutor_submissions,public.tutor_profiles to service_role;
create policy tutor_ai_read on public.tutor_ai_reviews for select to authenticated using(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_can_read(s.student_id)));
create policy tutor_answers_teacher on public.tutor_answer_keys for all to authenticated using(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id))) with check(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id)) and not exists(select 1 from unnest(image_paths) p where p is null or split_part(p,'/',1)<>(current_setting('request.jwt.claims',true)::json->>'sub') or not exists(select 1 from storage.objects o where o.bucket_id='tutor-answers' and o.name=p)));
create policy tutor_annotations_read on public.tutor_annotations for select to authenticated using(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_can_read(s.student_id)));
create policy tutor_annotations_write on public.tutor_annotations for all to authenticated using(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id))) with check(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id)));
create policy tutor_q_read on public.tutor_question_reviews for select to authenticated using(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_can_read(s.student_id)));
create policy tutor_q_write on public.tutor_question_reviews for all to authenticated using(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id))) with check(exists(select 1 from public.tutor_submissions s where s.id=submission_id and public.tutor_teaches(s.student_id)));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('tutor-answers','tutor-answers',false,5*1024*1024,array['image/jpeg']);
create function public.tutor_answer_owner(path text) returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((current_setting('request.jwt.claims',true)::json->>'role')='authenticated',false) and exists(select 1 from public.tutor_profiles p where p.uid=(current_setting('request.jwt.claims',true)::json->>'sub') and p.role='teacher' and p.active and p.uid=split_part(path,'/',1));
$$;
revoke all on function public.tutor_answer_owner(text) from public;
grant execute on function public.tutor_answer_owner(text) to authenticated;
create policy tutor_answer_read on storage.objects for select to authenticated using(bucket_id='tutor-answers' and public.tutor_answer_owner(name));
create policy tutor_answer_upload on storage.objects for insert to authenticated with check(bucket_id='tutor-answers' and public.tutor_answer_owner(name));
create policy tutor_answer_anon_guard on storage.objects as restrictive for all to anon using(bucket_id<>'tutor-answers') with check(bucket_id<>'tutor-answers');
create policy tutor_answer_read_guard on storage.objects as restrictive for select to authenticated using(bucket_id<>'tutor-answers' or public.tutor_answer_owner(name));
create policy tutor_answer_upload_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'tutor-answers' or public.tutor_answer_owner(name));
create policy tutor_answer_update_guard on storage.objects as restrictive for update to authenticated using(bucket_id<>'tutor-answers') with check(bucket_id<>'tutor-answers');
create policy tutor_answer_delete_guard on storage.objects as restrictive for delete to authenticated using(bucket_id<>'tutor-answers');
-- Claim atomically, count attempted requests before contacting paid API. Service-role-only.
create function public.tutor_claim_ai(target uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.tutor_submissions%rowtype; oldrow public.tutor_ai_reviews%rowtype; rid uuid;
begin
 if coalesce(current_setting('request.jwt.claims',true)::json->>'role','') <> 'service_role' then raise exception 'forbidden'; end if;
 perform pg_advisory_xact_lock(318192);
 select * into s from public.tutor_submissions where id=target;
 if not found or not s.ai_consent or not exists(select 1 from public.tutor_profiles p where p.uid=s.student_id and p.active) then raise exception 'consent required or inactive'; end if;
 select * into oldrow from public.tutor_ai_reviews where submission_id=target;
 if found then
  if oldrow.status='done' or (oldrow.status='running' and oldrow.updated_at>now()-interval '5 minutes') or oldrow.attempts>=2 then return jsonb_build_object('claimed',false); end if;
 end if;
 if (select count(*) from public.tutor_ai_usage where created_at>=date_trunc('month',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')>=100 then raise exception 'monthly request limit reached'; end if;
 if (select count(*) from public.tutor_ai_usage where student_id=s.student_id and created_at>=date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')>=5 then raise exception 'daily student request limit reached'; end if;
 rid=gen_random_uuid();
 insert into public.tutor_ai_reviews(submission_id,status,attempts,run_id) values(target,'running',1,rid) on conflict(submission_id) do update set status='running',attempts=tutor_ai_reviews.attempts+1,run_id=rid,updated_at=now(),error=null;
 insert into public.tutor_ai_usage(submission_id,student_id) values(target,s.student_id);
 return jsonb_build_object('claimed',true,'run_id',rid);
end; $$;
revoke all on function public.tutor_claim_ai(uuid) from public,anon,authenticated;
grant execute on function public.tutor_claim_ai(uuid) to service_role;
