create table public.tutor_assignments (
  id uuid primary key default gen_random_uuid(),
  student_id varchar(64) not null references public.tutor_profiles(uid) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  subject text not null check (subject in ('数学','物理','化学','英语','语文','其他')),
  instructions text not null default '' check (char_length(instructions) <= 1000),
  opens_at timestamptz not null,
  due_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (due_at > opens_at)
);
create index tutor_assignments_student_due on public.tutor_assignments(student_id, due_at);
alter table public.tutor_assignments enable row level security;
revoke all on public.tutor_assignments from public, anon, authenticated;
grant select on public.tutor_assignments to authenticated, service_role;
grant insert(student_id,title,subject,instructions,opens_at,due_at) on public.tutor_assignments to authenticated;

create policy tutor_assignments_read on public.tutor_assignments
  for select to authenticated using (public.tutor_can_read(student_id));
create policy tutor_assignments_create on public.tutor_assignments
  for insert to authenticated with check (
    public.tutor_teaches(student_id) and due_at > now()
    and exists (select 1 from public.tutor_profiles p where p.uid = student_id and p.active and not p.deleting)
  );

alter table public.tutor_submissions add column assignment_id uuid references public.tutor_assignments(id);
create unique index tutor_submissions_one_per_assignment on public.tutor_submissions(assignment_id)
  where assignment_id is not null;
grant insert(assignment_id) on public.tutor_submissions to authenticated;
create policy tutor_assignment_window on public.tutor_submissions as restrictive
  for insert to authenticated with check (
    assignment_id is null or exists (
      select 1 from public.tutor_assignments a
      where a.id = assignment_id and a.student_id = tutor_submissions.student_id
        and a.title = tutor_submissions.title and a.subject = tutor_submissions.subject
        and now() >= a.opens_at and now() < a.due_at
    )
  );
