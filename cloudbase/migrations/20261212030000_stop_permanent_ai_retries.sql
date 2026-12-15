create function public.tutor_stop_permanent_ai_retry() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.status := 'dead';
  new.finished_at := now();
  return new;
end;
$$;

revoke all on function public.tutor_stop_permanent_ai_retry() from public;

create trigger tutor_stop_permanent_ai_retry
before update of status on public.tutor_ai_tasks
for each row
when (new.status = 'failed' and starts_with(new.last_error, '[永久失败] '))
execute function public.tutor_stop_permanent_ai_retry();
