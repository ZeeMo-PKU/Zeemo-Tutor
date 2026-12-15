-- Teacher-owned PDFs are readable only through an assigned task.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('tutor-papers','tutor-papers',false,10485760,array['application/pdf']);
create table public.tutor_paper_keys (
 paper_path text primary key check (paper_path ~ '^[0-9]+/[0-9a-f-]+[.]pdf$'),
 image_paths text[] not null check(cardinality(image_paths) between 1 and 3)
);
alter table public.tutor_paper_keys enable row level security;
revoke all on public.tutor_paper_keys from public,anon,authenticated;
grant select,insert on public.tutor_paper_keys to authenticated;
grant select on public.tutor_paper_keys to service_role;
create policy paper_owner on public.tutor_paper_keys for select to authenticated using(public.tutor_answer_owner(paper_path));
create policy paper_create on public.tutor_paper_keys for insert to authenticated with check(
 public.tutor_answer_owner(paper_path)
 and exists(select from storage.objects o where o.bucket_id='tutor-papers' and o.name=paper_path)
 and not exists(select from unnest(image_paths) p where p is null or not public.tutor_answer_owner(p)
 or not exists(select from storage.objects o where o.bucket_id='tutor-answers' and o.name=p))
);
alter table public.tutor_assignments add column paper_path text references public.tutor_paper_keys(paper_path);
grant insert(paper_path) on public.tutor_assignments to authenticated;
create policy assignment_paper_guard on public.tutor_assignments as restrictive for insert to authenticated
 with check(paper_path is null or public.tutor_answer_owner(paper_path));

create function public.tutor_paper_visible(path text) returns boolean language sql stable security definer set search_path='' as $$
 select public.tutor_answer_owner(path) or exists(
 select from public.tutor_assignments a where a.paper_path=path and a.opens_at<=now() and public.tutor_is_student(a.student_id));
$$;
revoke all on function public.tutor_paper_visible(text) from public;
grant execute on function public.tutor_paper_visible(text) to authenticated;
create policy paper_anon on storage.objects as restrictive for all to anon using(bucket_id <> 'tutor-papers') with check(bucket_id <> 'tutor-papers');
create policy paper_read on storage.objects for select to authenticated using(bucket_id='tutor-papers' and public.tutor_paper_visible(name));
create policy paper_read_guard on storage.objects as restrictive for select to authenticated using(bucket_id<>'tutor-papers' or public.tutor_paper_visible(name));
create policy paper_upload on storage.objects for insert to authenticated with check(bucket_id='tutor-papers' and public.tutor_answer_owner(name));
create policy paper_upload_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'tutor-papers' or public.tutor_answer_owner(name));
create policy paper_immutable on storage.objects as restrictive for update to authenticated using(bucket_id<>'tutor-papers') with check(bucket_id<>'tutor-papers');
create policy paper_keep on storage.objects as restrictive for delete to authenticated using(bucket_id<>'tutor-papers');

create function public.tutor_attach_paper_key() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.tutor_answer_keys(submission_id,image_paths,answer_text)
 select new.id,k.image_paths,'请按随附参考答案中的题号、各小题分值和分步给分标准批改。'
 from public.tutor_assignments a join public.tutor_paper_keys k on k.paper_path=a.paper_path
 where a.id=new.assignment_id and a.student_id=new.student_id;
 return new;
end;
$$;
revoke all on function public.tutor_attach_paper_key() from public;
create trigger attach_paper_key after insert on public.tutor_submissions
 for each row when (new.assignment_id is not null) execute function public.tutor_attach_paper_key();
