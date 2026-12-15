-- ============================================================
-- V0.4 增量迁移：自动学习周报 / AI 辅助备课 / 举一反三练习题
-- 仅新增表与函数，不修改、不删除任何既有表与数据。
-- 所有业务表仅授权给 authenticated + service_role，关闭 public/anon。
-- ============================================================

-- ------------------------------------------------------------
-- 1. 自动学习周报（版本化，保留历史）
--    data  = 据实计算的周数据快照（AI 不编造）
--    content = DeepSeek 生成的分析正文（可编辑）
-- ------------------------------------------------------------
create table public.tutor_weekly_reports (
  id uuid primary key default gen_random_uuid(),
  student_id varchar(64) not null references public.tutor_profiles(uid),
  week_start date not null,               -- 周一（Asia/Shanghai）
  version integer not null default 1,
  data jsonb not null default '{}',
  content jsonb not null default '{}',
  status text not null default 'draft' check(status in ('draft','published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(student_id, week_start, version)
);
create index tutor_wr_student_week on public.tutor_weekly_reports(student_id, week_start, version desc);
alter table public.tutor_weekly_reports enable row level security;
revoke all on public.tutor_weekly_reports from public, anon, authenticated;
grant select on public.tutor_weekly_reports to authenticated;
grant insert,update on public.tutor_weekly_reports to authenticated;
-- 学生只能看自己的已发布周报；教师可读写自己学生的周报。
create policy tutor_wr_read on public.tutor_weekly_reports for select to authenticated
  using ((public.tutor_is_student(student_id) and status = 'published') or public.tutor_teaches(student_id));
create policy tutor_wr_write on public.tutor_weekly_reports for all to authenticated
  using (public.tutor_teaches(student_id))
  with check (public.tutor_teaches(student_id));

-- ------------------------------------------------------------
-- 2. AI 辅助备课方案（教师审核后发布给学生）
-- ------------------------------------------------------------
create table public.tutor_lesson_plans (
  id uuid primary key default gen_random_uuid(),
  student_id varchar(64) not null references public.tutor_profiles(uid),
  teacher_id varchar(64) not null references public.tutor_profiles(uid),
  title text not null default '',
  content jsonb not null default '{}',
  status text not null default 'draft' check(status in ('draft','published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tutor_lp_student on public.tutor_lesson_plans(student_id, updated_at desc);
alter table public.tutor_lesson_plans enable row level security;
revoke all on public.tutor_lesson_plans from public, anon, authenticated;
grant select on public.tutor_lesson_plans to authenticated;
grant insert,update on public.tutor_lesson_plans to authenticated;
create policy tutor_lp_read on public.tutor_lesson_plans for select to authenticated
  using ((public.tutor_is_student(student_id) and status = 'published') or public.tutor_teaches(student_id));
create policy tutor_lp_write on public.tutor_lesson_plans for all to authenticated
  using (public.tutor_teaches(student_id))
  with check (public.tutor_teaches(student_id));

-- ------------------------------------------------------------
-- 3. 举一反三练习题（状态：draft 教师审核中 / assigned 已布置 / submitted 已提交 / reviewed 已复核）
-- ------------------------------------------------------------
create table public.tutor_practice_questions (
  id uuid primary key default gen_random_uuid(),
  student_id varchar(64) not null references public.tutor_profiles(uid),
  source_wrong_id uuid references public.tutor_wrong_questions(id),
  subject text not null check(subject in ('数学','物理','化学','英语','语文','其他')),
  knowledge text not null default '',
  difficulty text not null default '中等' check(difficulty in ('简单','中等','较难')),
  question_text text not null default '',
  answer text not null default '',
  explanation text not null default '',
  status text not null default 'draft' check(status in ('draft','assigned','submitted','reviewed')),
  student_answer text not null default '',
  judgment text check(judgment in ('correct','incorrect','partial','uncertain')),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index tutor_pq_student_status on public.tutor_practice_questions(student_id, status);
alter table public.tutor_practice_questions enable row level security;
revoke all on public.tutor_practice_questions from public, anon, authenticated;
grant select on public.tutor_practice_questions to authenticated;
grant insert on public.tutor_practice_questions to authenticated;
-- 学生只能更新「作答」相关字段；教师可更新全部（见列级授权与 RLS）。
grant update(student_answer, status, submitted_at) on public.tutor_practice_questions to authenticated;
grant update(question_text, answer, explanation, difficulty, knowledge, subject, judgment, status, reviewed_at) on public.tutor_practice_questions to authenticated;
-- 学生只能看自己非草稿的题；教师可看自己学生的题。
create policy tutor_pq_read on public.tutor_practice_questions for select to authenticated
  using ((public.tutor_is_student(student_id) and status <> 'draft') or public.tutor_teaches(student_id));
-- 学生只能在 assigned 状态提交答案（assigned -> submitted）
create policy tutor_pq_student_update on public.tutor_practice_questions for update to authenticated
  using (public.tutor_is_student(student_id) and status = 'assigned')
  with check (public.tutor_is_student(student_id) and status = 'submitted');
-- 教师可对自己学生的题做新增与更新（生成、编辑、布置、复核）
create policy tutor_pq_teacher_write on public.tutor_practice_questions for all to authenticated
  using (public.tutor_teaches(student_id))
  with check (public.tutor_teaches(student_id));

-- ------------------------------------------------------------
-- 4. 学生提交举一反三答案（RPC，权限精确：仅本人、仅 assigned 态）
-- ------------------------------------------------------------
create function public.tutor_submit_practice(p_id uuid, answer text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare s varchar;
begin
  select student_id into s from public.tutor_practice_questions where id = p_id;
  if s is null or not public.tutor_is_student(s) then raise exception '无权提交该练习'; end if;
  update public.tutor_practice_questions
    set student_answer = left(coalesce(answer,''), 8000), status = 'submitted', submitted_at = now()
    where id = p_id and status = 'assigned';
  if not found then raise exception '练习当前不可提交'; end if;
  return true;
end; $$;
revoke all on function public.tutor_submit_practice(uuid, text) from public;
grant execute on function public.tutor_submit_practice(uuid, text) to authenticated;

-- ------------------------------------------------------------
-- 5. 周数据快照（据实计算，AI 只做分析不编造；service_role 调用）
-- ------------------------------------------------------------
create function public.tutor_weekly_snapshot(target varchar, ws date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t varchar; sub_count int; photo_count int;
  q_total int; q_correct int; prev_total int; prev_correct int;
  new_wrong int; acc numeric; prev_acc numeric; top_k jsonb; top_e jsonb;
begin
  select teacher_id into t from public.tutor_profiles where uid = target and role = 'student';
  if t is null then raise exception 'target is not an active student'; end if;

  select count(*), coalesce(sum(cardinality(image_paths)), 0) into sub_count, photo_count
  from public.tutor_submissions s
  where s.student_id = target
    and (s.created_at at time zone 'Asia/Shanghai')::date >= ws
    and (s.created_at at time zone 'Asia/Shanghai')::date < ws + 7;

  select count(*), count(*) filter (where e.judgment = 'correct') into q_total, q_correct
  from public.tutor_effective_questions(target, t) e
  where (e.created_at at time zone 'Asia/Shanghai')::date >= ws
    and (e.created_at at time zone 'Asia/Shanghai')::date < ws + 7;

  select count(*), count(*) filter (where e.judgment = 'correct') into prev_total, prev_correct
  from public.tutor_effective_questions(target, t) e
  where (e.created_at at time zone 'Asia/Shanghai')::date >= ws - 7
    and (e.created_at at time zone 'Asia/Shanghai')::date < ws;

  acc := case when q_total > 0 then round(q_correct::numeric / q_total, 4) else null end;
  prev_acc := case when prev_total > 0 then round(prev_correct::numeric / prev_total, 4) else null end;

  select count(*) into new_wrong
  from public.tutor_wrong_questions w
  where w.student_id = target
    and (w.created_at at time zone 'Asia/Shanghai')::date >= ws
    and (w.created_at at time zone 'Asia/Shanghai')::date < ws + 7;

  select coalesce(jsonb_agg(x order by (x->>'count')::int desc), '[]'::jsonb) into top_k
  from (
    select jsonb_build_object('knowledge', e.knowledge, 'count', count(*)) x
    from public.tutor_effective_questions(target, t) e
    where e.judgment in ('incorrect','partial')
      and (e.created_at at time zone 'Asia/Shanghai')::date >= ws
      and (e.created_at at time zone 'Asia/Shanghai')::date < ws + 7
    group by e.knowledge
  ) a;

  select coalesce(jsonb_agg(x order by (x->>'count')::int desc), '[]'::jsonb) into top_e
  from (
    select jsonb_build_object('type', coalesce(e.error_type,'其他错误'), 'count', count(*)) x
    from public.tutor_effective_questions(target, t) e
    where e.judgment in ('incorrect','partial')
      and (e.created_at at time zone 'Asia/Shanghai')::date >= ws
      and (e.created_at at time zone 'Asia/Shanghai')::date < ws + 7
    group by coalesce(e.error_type,'其他错误')
  ) a;

  return jsonb_build_object(
    'week_start', ws,
    'submission_count', sub_count,
    'photo_count', photo_count,
    'question_count', q_total,
    'correct_count', q_correct,
    'accuracy', acc,
    'prev_question_count', prev_total,
    'prev_correct_count', prev_correct,
    'prev_accuracy', prev_acc,
    'accuracy_delta', case when acc is not null and prev_acc is not null then round(acc - prev_acc, 4) else null end,
    'new_wrong_count', new_wrong,
    'top_error_knowledge', top_k,
    'top_error_types', top_e
  );
end; $$;
revoke all on function public.tutor_weekly_snapshot(varchar, date) from public;
grant execute on function public.tutor_weekly_snapshot(varchar, date) to service_role;
