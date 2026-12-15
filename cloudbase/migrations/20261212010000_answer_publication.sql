-- Existing and new reference answers start private. Only the assigned teacher can write.
alter table public.tutor_answer_keys
  add column published_to_student boolean not null default false,
  add constraint tutor_published_answer_has_content check (
    not published_to_student or answer_text ~ '[^[:space:]]' or cardinality(image_paths) > 0
  );

create function public.tutor_clear_answer_publication() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.published_to_student := false;
  elsif new.answer_text is distinct from old.answer_text
      or new.image_paths is distinct from old.image_paths then
    new.published_to_student := false;
  end if;
  return new;
end;
$$;
revoke all on function public.tutor_clear_answer_publication() from public;
create trigger tutor_answer_revision_private
  before insert or update of answer_text, image_paths on public.tutor_answer_keys
  for each row execute function public.tutor_clear_answer_publication();

create policy tutor_answers_published_student on public.tutor_answer_keys
  for select to authenticated
  using (
    published_to_student and exists (
      select 1 from public.tutor_submissions s
      where s.id = submission_id and public.tutor_is_student(s.student_id)
    )
  );
