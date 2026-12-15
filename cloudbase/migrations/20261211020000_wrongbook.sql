-- ============================================================
-- V0.3 增量迁移：自动错题本 / 知识点体系 / 累计统计 / 学习画像
-- 仅新增表与函数，不修改、不删除任何既有表与数据。
-- 所有业务表仅授权给 authenticated + service_role，关闭 public/anon。
-- ============================================================

-- ------------------------------------------------------------
-- 1. 知识点体系（教师维护，含同义词别名用于归一化）
-- ------------------------------------------------------------
create table public.tutor_knowledge_points (
  id uuid primary key default gen_random_uuid(),
  teacher_id varchar(64) not null references public.tutor_profiles(uid),
  subject text not null check(subject in ('数学','物理','化学','英语','语文','其他')),
  name text not null check(char_length(name) between 1 and 60),
  parent_id uuid references public.tutor_knowledge_points(id),
  aliases text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index tutor_kp_teacher on public.tutor_knowledge_points(teacher_id, subject);
alter table public.tutor_knowledge_points enable row level security;
revoke all on public.tutor_knowledge_points from public, anon, authenticated;
grant select,insert,update,delete on public.tutor_knowledge_points to authenticated;
-- 教师只能管理自己的知识点；学生可读取其所属教师的知识点。
create policy tutor_kp_read on public.tutor_knowledge_points for select to authenticated
  using (public.tutor_can_read(teacher_id));
create policy tutor_kp_write on public.tutor_knowledge_points for all to authenticated
  using (teacher_id = (current_setting('request.jwt.claims', true)::json ->> 'sub')
         and exists(select 1 from public.tutor_profiles p where p.uid = teacher_id and p.role = 'teacher'))
  with check (teacher_id = (current_setting('request.jwt.claims', true)::json ->> 'sub'));

-- ------------------------------------------------------------
-- 2. 错题本
-- ------------------------------------------------------------
create table public.tutor_wrong_questions (
  id uuid primary key default gen_random_uuid(),
  student_id varchar(64) not null references public.tutor_profiles(uid),
  submission_id uuid not null references public.tutor_submissions(id),
  question_key text not null,               -- 去重键：submission_id + 题号/题ID
  image_index integer not null default 0,   -- 原题所在作业照片序号（从0开始）
  subject text not null,
  knowledge text not null default '待分类',
  error_type text not null default '其他错误',
  question_text text not null default '',
  student_answer text not null default '',
  correct_answer text not null default '',
  explanation text not null default '',
  ai_comment text not null default '',
  teacher_comment text not null default '',
  status text not null default 'pending'
    check(status in ('pending','unreviewed','reviewing','mastered','resolved')),
  wrong_count integer not null default 1,   -- 同类错误出现次数
  review_count integer not null default 0,  -- 复习次数（学生侧状态）
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(student_id, question_key)
);
create index tutor_wq_student on public.tutor_wrong_questions(student_id, status);
create index tutor_wq_subject_knowledge on public.tutor_wrong_questions(student_id, subject, knowledge);
alter table public.tutor_wrong_questions enable row level security;
revoke all on public.tutor_wrong_questions from public, anon, authenticated;
grant select on public.tutor_wrong_questions to authenticated;
grant update(review_count, last_reviewed_at, status) on public.tutor_wrong_questions to authenticated;
-- 学生只能看/改自己的错题（改仅限复习状态字段）；教师可看/改自己学生的错题。
create policy tutor_wq_read on public.tutor_wrong_questions for select to authenticated
  using (public.tutor_can_read(student_id));
create policy tutor_wq_student_update on public.tutor_wrong_questions for update to authenticated
  using (public.tutor_is_student(student_id))
  with check (public.tutor_is_student(student_id) and status in ('unreviewed','reviewing','mastered'));
create policy tutor_wq_teacher_update on public.tutor_wrong_questions for update to authenticated
  using (public.tutor_teaches(student_id))
  with check (public.tutor_teaches(student_id));

-- ------------------------------------------------------------
-- 3. 知识点累计统计（区分 AI 初判 / 教师确认 两个来源）
-- ------------------------------------------------------------
create table public.tutor_knowledge_stats (
  student_id varchar(64) not null references public.tutor_profiles(uid),
  subject text not null,
  knowledge text not null,
  source text not null check(source in ('ai','teacher')),
  practice_count integer not null default 0,
  correct_count integer not null default 0,
  partial_count integer not null default 0,
  incorrect_count integer not null default 0,
  uncertain_count integer not null default 0,
  recent_practice_count integer not null default 0,   -- 近30天
  recent_correct_count integer not null default 0,
  last_practiced_at timestamptz,
  primary key (student_id, subject, knowledge, source)
);
alter table public.tutor_knowledge_stats enable row level security;
revoke all on public.tutor_knowledge_stats from public, anon, authenticated;
grant select on public.tutor_knowledge_stats to authenticated;
create policy tutor_ks_read on public.tutor_knowledge_stats for select to authenticated
  using (public.tutor_can_read(student_id));

-- ------------------------------------------------------------
-- 4. 错误类型统计
-- ------------------------------------------------------------
create table public.tutor_error_stats (
  student_id varchar(64) not null references public.tutor_profiles(uid),
  error_type text not null,
  count integer not null default 0,
  last_seen_at timestamptz,
  primary key (student_id, error_type)
);
alter table public.tutor_error_stats enable row level security;
revoke all on public.tutor_error_stats from public, anon, authenticated;
grant select on public.tutor_error_stats to authenticated;
create policy tutor_es_read on public.tutor_error_stats for select to authenticated
  using (public.tutor_can_read(student_id));

-- ------------------------------------------------------------
-- 5. 每周正确率统计（学情折线图数据源）
-- ------------------------------------------------------------
create table public.tutor_weekly_stats (
  student_id varchar(64) not null references public.tutor_profiles(uid),
  week_start date not null,       -- 周一（Asia/Shanghai）
  practice_count integer not null default 0,
  correct_count integer not null default 0,
  partial_count integer not null default 0,
  incorrect_count integer not null default 0,
  primary key (student_id, week_start)
);
alter table public.tutor_weekly_stats enable row level security;
revoke all on public.tutor_weekly_stats from public, anon, authenticated;
grant select on public.tutor_weekly_stats to authenticated;
create policy tutor_ws_read on public.tutor_weekly_stats for select to authenticated
  using (public.tutor_can_read(student_id));

-- ------------------------------------------------------------
-- 6. 滚雪球式 AI 学习画像（版本管理，保留历史）
-- ------------------------------------------------------------
create table public.tutor_learning_profiles (
  id uuid primary key default gen_random_uuid(),
  student_id varchar(64) not null references public.tutor_profiles(uid),
  version integer not null default 1,
  content jsonb not null,
  basis jsonb not null default '{}',   -- 本次更新的数据依据（统计快照/新增题ID/教师评价）
  created_at timestamptz not null default now(),
  unique(student_id, version)
);
alter table public.tutor_learning_profiles enable row level security;
revoke all on public.tutor_learning_profiles from public, anon, authenticated;
grant select on public.tutor_learning_profiles to authenticated;
grant select,insert on public.tutor_learning_profiles to service_role;
create policy tutor_lp_read on public.tutor_learning_profiles for select to authenticated
  using (public.tutor_can_read(student_id));

-- ------------------------------------------------------------
-- 7. 知识点归一化：优先匹配已有知识点名称或同义词，否则保留原词
-- ------------------------------------------------------------
create function public.tutor_resolve_knowledge(teacher_id varchar, subject text, raw text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select kp.name from public.tutor_knowledge_points kp
      where kp.teacher_id = tutor_resolve_knowledge.teacher_id
        and (kp.subject = tutor_resolve_knowledge.subject or kp.subject = '其他')
        and (lower(kp.name) = lower(tutor_resolve_knowledge.raw)
             or exists(select 1 from unnest(kp.aliases) a where lower(a) = lower(tutor_resolve_knowledge.raw)))
      order by (kp.name = tutor_resolve_knowledge.raw) desc, kp.created_at asc limit 1),
    nullif(btrim(tutor_resolve_knowledge.raw), ''),
    '待分类'
  );
$$;
revoke all on function public.tutor_resolve_knowledge(varchar,text,text) from public;

-- ------------------------------------------------------------
-- 8. 逐题数据流：返回某学生所有题目的（教师/AI）双来源记录
-- ------------------------------------------------------------
create function public.tutor_question_stream(target varchar)
returns table(submission_id uuid, subject text, created_at timestamptz, src text, q jsonb)
language sql stable security definer set search_path = '' as $$
  select s.id, s.subject, s.created_at, 'teacher', j
  from public.tutor_submissions s
  join public.tutor_question_reviews qr on qr.submission_id = s.id
  cross join lateral jsonb_array_elements(qr.questions) j
  where s.student_id = target
  union all
  select s.id, s.subject, s.created_at, 'ai', j
  from public.tutor_submissions s
  join public.tutor_ai_reviews ai on ai.submission_id = s.id and ai.status = 'done'
  cross join lateral jsonb_array_elements(coalesce(ai.result -> 'questions', '[]'::jsonb)) j
  where s.student_id = target;
$$;
revoke all on function public.tutor_question_stream(varchar) from public;

-- ------------------------------------------------------------
-- 9. 有效题目：教师复核优先，未复核则回退 AI 初判（含知识点归一化）
-- ------------------------------------------------------------
create function public.tutor_effective_questions(target varchar, teacher_id varchar)
returns table(submission_id uuid, subject text, created_at timestamptz, src text,
               knowledge text, error_type text, judgment text, qid text, number text,
               image_index integer, question_text text, student_answer text, correct_answer text, explanation text)
language sql stable security definer set search_path = '' as $$
  select e.submission_id, e.subject, e.created_at, e.src,
         public.tutor_resolve_knowledge(teacher_id, e.subject, coalesce(e.q ->> 'knowledge','')),
         nullif(btrim(coalesce(e.q ->> 'error_type','')), ''),
         coalesce(e.q ->> 'judgment','uncertain'),
         e.q ->> 'id',
         coalesce(e.q ->> 'number', e.q ->> 'id'),
         coalesce((e.q ->> 'image_index')::int, 0),
         coalesce(e.q ->> 'question',''),
         coalesce(e.q ->> 'student_answer',''),
         coalesce(e.q ->> 'correct_answer',''),
         coalesce(e.q ->> 'explanation','')
  from (
    select q.* from public.tutor_question_stream(target) q
    where q.src = 'teacher'
       or q.submission_id not in (
            select s2.submission_id from public.tutor_question_stream(target) s2 where s2.src = 'teacher')
  ) e;
$$;
revoke all on function public.tutor_effective_questions(varchar,varchar) from public;

-- ------------------------------------------------------------
-- 10. 学生统计重组（幂等，全量重算，杜绝重复累计）
-- ------------------------------------------------------------
create function public.tutor_recompute_student(target varchar) returns void
language plpgsql security definer set search_path = '' as $$
declare t varchar;
begin
  select teacher_id into t from public.tutor_profiles where uid = target and role = 'student';
  if t is null then raise exception 'target is not an active student'; end if;

  -- 9.1 知识点累计统计：教师确认来源
  delete from public.tutor_knowledge_stats where student_id = target and source = 'teacher';
  insert into public.tutor_knowledge_stats
    (student_id, subject, knowledge, source, practice_count, correct_count, partial_count,
     incorrect_count, uncertain_count, recent_practice_count, recent_correct_count, last_practiced_at)
  select target, e.subject, e.knowledge, 'teacher',
         count(*),
         count(*) filter (where e.judgment = 'correct'),
         count(*) filter (where e.judgment = 'partial'),
         count(*) filter (where e.judgment = 'incorrect'),
         count(*) filter (where e.judgment = 'uncertain'),
         count(*) filter (where e.created_at >= now() - interval '30 days'),
         count(*) filter (where e.judgment = 'correct' and e.created_at >= now() - interval '30 days'),
         max(e.created_at)
  from public.tutor_effective_questions(target, t) e
  group by e.subject, e.knowledge;

  -- 9.2 知识点累计统计：AI 初判来源
  delete from public.tutor_knowledge_stats where student_id = target and source = 'ai';
  insert into public.tutor_knowledge_stats
    (student_id, subject, knowledge, source, practice_count, correct_count, partial_count,
     incorrect_count, uncertain_count, recent_practice_count, recent_correct_count, last_practiced_at)
  select target, q.subject,
         public.tutor_resolve_knowledge(t, q.subject, coalesce(q.q ->> 'knowledge','')) as knowledge,
         'ai',
         count(*),
         count(*) filter (where coalesce(q.q ->> 'judgment','uncertain') = 'correct'),
         count(*) filter (where coalesce(q.q ->> 'judgment','uncertain') = 'partial'),
         count(*) filter (where coalesce(q.q ->> 'judgment','uncertain') = 'incorrect'),
         count(*) filter (where coalesce(q.q ->> 'judgment','uncertain') = 'uncertain'),
         count(*) filter (where q.created_at >= now() - interval '30 days'),
         count(*) filter (where coalesce(q.q ->> 'judgment','uncertain') = 'correct' and q.created_at >= now() - interval '30 days'),
         max(q.created_at)
  from public.tutor_question_stream(target) q
  where q.src = 'ai'
  group by q.subject, public.tutor_resolve_knowledge(t, q.subject, coalesce(q.q ->> 'knowledge',''));

  -- 9.3 错题本：对「当前仍判错」的题目幂等 upsert（保留学生复习状态）
  insert into public.tutor_wrong_questions
    (student_id, submission_id, question_key, image_index, subject, knowledge, error_type,
     question_text, student_answer, correct_answer, explanation, ai_comment, teacher_comment,
     status, wrong_count, updated_at)
  select target, e.submission_id, e.submission_id || ':' || coalesce(e.qid, e.number),
         e.image_index, e.subject, e.knowledge,
         coalesce(e.error_type, '其他错误'),
         e.question_text, e.student_answer, e.correct_answer, e.explanation,
         case when e.src = 'ai' then e.explanation else '' end,
         case when e.src = 'teacher' then e.explanation else '' end,
         case when e.src = 'ai' then 'pending' else 'unreviewed' end,
         count(*) over (partition by e.subject, e.knowledge, coalesce(e.error_type,'其他错误')),
         now()
  from public.tutor_effective_questions(target, t) e
  where e.judgment in ('incorrect','partial')
  on conflict (student_id, question_key) do update set
    subject = excluded.subject,
    knowledge = excluded.knowledge,
    error_type = excluded.error_type,
    question_text = excluded.question_text,
    student_answer = excluded.student_answer,
    correct_answer = excluded.correct_answer,
    explanation = excluded.explanation,
    ai_comment = excluded.ai_comment,
    teacher_comment = excluded.teacher_comment,
    image_index = excluded.image_index,
    wrong_count = excluded.wrong_count,
    status = case
      when tutor_wrong_questions.status = 'resolved' then excluded.status
      when tutor_wrong_questions.status = 'pending' and excluded.status = 'unreviewed' then 'unreviewed'
      else tutor_wrong_questions.status
    end,
    updated_at = now();

  -- 9.4 错题本：教师改判为正确 / 题目被移除 → 撤销状态（保留历史）
  update public.tutor_wrong_questions w set status = 'resolved', updated_at = now()
  where w.student_id = target and w.status <> 'resolved'
    and not exists (
      select 1 from public.tutor_effective_questions(target, t) e
      where e.judgment in ('incorrect','partial')
        and w.question_key = e.submission_id || ':' || coalesce(e.qid, e.number)
    );

  -- 9.5 错误类型统计
  delete from public.tutor_error_stats where student_id = target;
  insert into public.tutor_error_stats (student_id, error_type, count, last_seen_at)
  select target, coalesce(e.error_type,'其他错误'), count(*), max(e.created_at)
  from public.tutor_effective_questions(target, t) e
  where e.judgment in ('incorrect','partial')
  group by coalesce(e.error_type,'其他错误');

  -- 9.6 每周正确率统计（周一为起点，Asia/Shanghai）
  delete from public.tutor_weekly_stats where student_id = target;
  insert into public.tutor_weekly_stats
    (student_id, week_start, practice_count, correct_count, partial_count, incorrect_count)
  select target,
         date_trunc('week', e.created_at at time zone 'Asia/Shanghai')::date,
         count(*),
         count(*) filter (where e.judgment = 'correct'),
         count(*) filter (where e.judgment = 'partial'),
         count(*) filter (where e.judgment = 'incorrect')
  from public.tutor_effective_questions(target, t) e
  group by date_trunc('week', e.created_at at time zone 'Asia/Shanghai')::date;
end; $$;
revoke all on function public.tutor_recompute_student(varchar) from public;
grant execute on function public.tutor_recompute_student(varchar) to service_role;

-- ------------------------------------------------------------
-- 11. 全量回填（service_role 调用），返回处理学生数
-- ------------------------------------------------------------
create function public.tutor_recompute_all() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  u varchar; n integer := 0;
begin
  for u in select uid from public.tutor_profiles where role = 'student' and active loop
    perform public.tutor_recompute_student(u);
    n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public.tutor_recompute_all() from public;
grant execute on function public.tutor_recompute_all() to service_role;

-- ------------------------------------------------------------
-- 12. 触发器：教师发布/修改逐题复核，或 AI 结果完成时，自动同步统计与错题本
-- ------------------------------------------------------------
create function public.tutor_after_question_review() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s varchar;
begin
  select student_id into s from public.tutor_submissions where id = NEW.submission_id;
  if s is not null then perform public.tutor_recompute_student(s); end if;
  return null;
end; $$;
create trigger tutor_qr_recompute after insert or update on public.tutor_question_reviews
  for each row execute function public.tutor_after_question_review();

create function public.tutor_after_ai_review() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s varchar;
begin
  if NEW.status = 'done' then
    select student_id into s from public.tutor_submissions where id = NEW.submission_id;
    if s is not null then perform public.tutor_recompute_student(s); end if;
  end if;
  return null;
end; $$;
create trigger tutor_ai_recompute after insert or update on public.tutor_ai_reviews
  for each row execute function public.tutor_after_ai_review();
