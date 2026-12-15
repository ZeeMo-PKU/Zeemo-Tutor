create table public.tutor_submission_mail (
  submission_id uuid primary key references public.tutor_submissions(id) on delete cascade,
  teacher_id varchar(64) not null,
  queued_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  lease_id uuid,
  attempts integer not null default 0,
  sent_at timestamptz
);
create index tutor_submission_mail_due on public.tutor_submission_mail(teacher_id, next_attempt_at)
  where sent_at is null and attempts < 3;
alter table public.tutor_submission_mail enable row level security;
revoke all on public.tutor_submission_mail from public, anon, authenticated;

create function public.tutor_enqueue_submission_mail() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.tutor_submission_mail(submission_id, teacher_id)
  select new.id, student.teacher_id
  from public.tutor_profiles student
  where student.uid = new.student_id and student.role = 'student' and student.teacher_id is not null;
  return new;
end;
$$;
revoke all on function public.tutor_enqueue_submission_mail() from public;
create trigger tutor_enqueue_submission_mail
after insert on public.tutor_submissions
for each row execute function public.tutor_enqueue_submission_mail();

create function public.tutor_claim_submission_mail(target_teacher varchar, enabled_since timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare job public.tutor_submission_mail%rowtype;
begin
  select q.* into job from public.tutor_submission_mail q
  join public.tutor_profiles teacher on teacher.uid = q.teacher_id
  where q.teacher_id = target_teacher and teacher.role = 'teacher' and teacher.active
    and q.queued_at >= greatest(enabled_since, now() - interval '24 hours')
    and q.sent_at is null and q.attempts < 3 and q.next_attempt_at <= now()
  order by q.next_attempt_at, q.submission_id
  limit 1 for update of q skip locked;
  if not found then return null; end if;
  update public.tutor_submission_mail
  set attempts = attempts + 1, lease_id = gen_random_uuid(), next_attempt_at = now() + interval '3 minutes'
  where submission_id = job.submission_id returning * into job;
  return jsonb_build_object('submission_id', job.submission_id, 'lease_id', job.lease_id);
end;
$$;

create function public.tutor_finish_submission_mail(target uuid, lease uuid, delivered boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.tutor_submission_mail
  set lease_id = null,
      sent_at = case when delivered then now() else null end,
      next_attempt_at = now() + (attempts * interval '2 minutes')
  where submission_id = target and lease_id = lease and sent_at is null;
  return found;
end;
$$;

revoke all on function public.tutor_claim_submission_mail(varchar,timestamptz),
  public.tutor_finish_submission_mail(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.tutor_claim_submission_mail(varchar,timestamptz),
  public.tutor_finish_submission_mail(uuid,uuid,boolean) to service_role;
