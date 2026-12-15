-- ============================================================
-- V1.0 增量迁移：持久化 AI 任务队列 / 费用控制 / 运维统计
-- 仅新增表、列、函数、触发器、权限；不修改任何已执行的历史迁移文件，
-- 不删除任何既有表或数据。所有时间口径统一 Asia/Shanghai（北京时间）。
--
-- 设计要点：
--  * 学生提交作业（ai_consent=true）时由数据库触发器自动入队，
--    任务落库即持久化，关闭网页后仍可由定时驱动的云函数继续处理。
--  * 认领走 pg_advisory_xact_lock 原子锁，服务端统一做去重、次数、
--    每日/每月配额、费用预算、超时恢复与有限重试，前端不做任何信任判断。
--  * 判卷结果仍写回 V0.2 的 tutor_ai_reviews（status/result/run_id），
--    因此 V0.3 的 tutor_ai_recompute 触发器、错题本与知识点统计自动同步。
--  * 预算/配额耗尽时只暂停 AI 自动调用；作业上传、人工批改、错题复习
--    等所有非 AI 功能完全不受影响。
-- ============================================================

-- ------------------------------------------------------------
-- 1. 费用与配额配置（单行，仅 service_role 可写）
--    单价为「保守估算」：按 DeepSeek 官方 deepseek-flash 高峰时段、
--    缓存未命中价估算（2026-12 核对），一律按高峰价计，不低估。
--    这是估算值，不是账单金额；可在 tutor_set_budget 中按官方最新价调整。
-- ------------------------------------------------------------
create table public.tutor_ai_budget (
  id smallint primary key default 1 check (id = 1),
  monthly_budget_cny numeric(10,2) not null default 20 check (monthly_budget_cny > 0),
  monthly_call_cap integer not null default 100 check (monthly_call_cap > 0),
  daily_student_cap integer not null default 5 check (daily_student_cap > 0),
  per_task_max_attempts integer not null default 2 check (per_task_max_attempts between 1 and 5),
  single_call_est_cny numeric(10,4) not null default 0.5 check (single_call_est_cny > 0),
  price_input_cny_per_mtok numeric(10,4) not null default 2 check (price_input_cny_per_mtok >= 0),
  price_output_cny_per_mtok numeric(10,4) not null default 8 check (price_output_cny_per_mtok >= 0),
  auto_paused boolean not null default false,
  plan_expires_at timestamptz,
  note text not null default '单价为按官方高峰价估算的参考值，非账单金额，请以 DeepSeek 控制台账单为准',
  updated_at timestamptz not null default now()
);
insert into public.tutor_ai_budget (id, plan_expires_at) values (1, '2027-01-11 23:59:59+08');
alter table public.tutor_ai_budget enable row level security;
revoke all on public.tutor_ai_budget from public, anon, authenticated;
grant select, update on public.tutor_ai_budget to service_role;

-- ------------------------------------------------------------
-- 2. 持久化 AI 任务队列（submission_id 唯一 => 天然去重）
-- ------------------------------------------------------------
create table public.tutor_ai_tasks (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique references public.tutor_submissions(id) on delete cascade,
  student_id varchar(64) not null references public.tutor_profiles(uid),
  kind text not null default 'grade' check (kind in ('grade')),
  status text not null default 'pending' check (status in ('pending','running','done','failed','dead','paused')),
  attempts integer not null default 0,
  max_attempts integer not null default 2,
  recoveries integer not null default 0,
  locked_until timestamptz,
  next_run_at timestamptz not null default now(),
  run_id uuid,
  usage_id uuid,
  last_error text,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  cost_cny numeric(12,6) not null default 0,
  model text,
  duration_ms integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index tutor_ai_tasks_due on public.tutor_ai_tasks (status, next_run_at, created_at);
create index tutor_ai_tasks_student on public.tutor_ai_tasks (student_id, created_at desc);
alter table public.tutor_ai_tasks enable row level security;
revoke all on public.tutor_ai_tasks from public, anon, authenticated;
grant select on public.tutor_ai_tasks to authenticated;
grant select, insert, update, delete on public.tutor_ai_tasks to service_role;
create policy tutor_tasks_read on public.tutor_ai_tasks for select to authenticated
  using (public.tutor_can_read(student_id));

-- ------------------------------------------------------------
-- 3. tutor_ai_usage 增量加列：Token / 费用 / 任务关联
--    V0.2 的 tutor_claim_ai 只写 submission_id/student_id，其余走默认值，
--    因此该变更完全向后兼容，不影响已上线的同步判卷路径。
-- ------------------------------------------------------------
alter table public.tutor_ai_usage
  add column task_id uuid,
  add column kind text not null default 'grade',
  add column model text,
  add column prompt_tokens integer not null default 0,
  add column completion_tokens integer not null default 0,
  add column cost_cny numeric(12,6) not null default 0;
grant update on public.tutor_ai_usage to service_role;

-- ------------------------------------------------------------
-- 4. 自动入队触发器：提交作业 / 补授权时自动创建任务（不依赖网页）
-- ------------------------------------------------------------
create function public.tutor_enqueue_ai() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.ai_consent then
    insert into public.tutor_ai_tasks (submission_id, student_id, kind)
    values (new.id, new.student_id, 'grade')
    on conflict (submission_id) do nothing;
  end if;
  return new;
end; $$;
revoke all on function public.tutor_enqueue_ai() from public, anon, authenticated;
create trigger tutor_submission_enqueue
  after insert or update of ai_consent on public.tutor_submissions
  for each row execute function public.tutor_enqueue_ai();

-- ------------------------------------------------------------
-- 5. 认领任务（service_role 原子操作，统一做全部限制）
--    返回 jsonb：claimed=true 时含 task_id/submission_id/run_id/usage_id 等。
--    失败时返回 claimed=false + reason（paused/budget/monthly_cap/empty/...）。
-- ------------------------------------------------------------
create function public.tutor_claim_task() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  b public.tutor_ai_budget%rowtype;
  t public.tutor_ai_tasks%rowtype;
  s public.tutor_submissions%rowtype;
  ar public.tutor_ai_reviews%rowtype;
  v_calls integer; v_cost numeric; v_daily integer;
  v_running integer; rid uuid; usid uuid; v_month_start timestamptz;
begin
  if coalesce(current_setting('request.jwt.claims', true)::json->>'role', '') <> 'service_role' then
    raise exception 'forbidden';
  end if;

  -- 与 V0.2 的 tutor_claim_ai 共用同一把锁，保证两条判卷入口互斥，
  -- 并发时后到者看到 running 状态即跳过，杜绝重复调用 DeepSeek 与重复计数。
  perform pg_advisory_xact_lock(318192);

  select * into b from public.tutor_ai_budget where id = 1;
  if not found then return jsonb_build_object('claimed', false, 'reason', 'no_budget_config'); end if;
  if b.auto_paused then return jsonb_build_object('claimed', false, 'reason', 'paused'); end if;

  -- 本月（北京时间）起点
  v_month_start := date_trunc('month', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai';
  select count(*), coalesce(sum(cost_cny), 0) into v_calls, v_cost
    from public.tutor_ai_usage where created_at >= v_month_start;
  if v_calls >= b.monthly_call_cap then
    return jsonb_build_object('claimed', false, 'reason', 'monthly_cap');
  end if;
  -- 保守预扣：已计费 + 正在运行任务按单次上限估算，防止并发穿透预算
  select count(*) into v_running from public.tutor_ai_tasks where status = 'running';
  if v_cost + v_running * b.single_call_est_cny >= b.monthly_budget_cny then
    return jsonb_build_object('claimed', false, 'reason', 'budget');
  end if;

  -- 选取到期任务：pending/failed 到期，或 running 超时（超时恢复）
  select * into t from public.tutor_ai_tasks
   where ((status in ('pending','failed') and next_run_at <= now())
       or (status = 'running' and locked_until is not null and locked_until < now()))
     and attempts < max_attempts
     and recoveries < 2
   order by next_run_at asc, created_at asc
   limit 1
   for update skip locked;
  if not found then return jsonb_build_object('claimed', false, 'reason', 'empty'); end if;

  -- 校验作业仍然有效、已授权、学生未停用
  select * into s from public.tutor_submissions where id = t.submission_id;
  if not found or not s.ai_consent or not exists (
    select 1 from public.tutor_profiles p where p.uid = t.student_id and p.active
  ) then
    update public.tutor_ai_tasks set status = 'dead', last_error = '作业不存在、未授权或学生已停用',
      updated_at = now(), finished_at = now() where id = t.id;
    return jsonb_build_object('claimed', false, 'reason', 'invalid');
  end if;

  -- 与 V0.2 的 tutor_ai_reviews 协同：已完成 / 正在处理 / 次数用尽
  select * into ar from public.tutor_ai_reviews where submission_id = t.submission_id;
  if found then
    if ar.status = 'done' then
      update public.tutor_ai_tasks set status = 'done', finished_at = now(), updated_at = now() where id = t.id;
      return jsonb_build_object('claimed', false, 'reason', 'already_done');
    end if;
    if ar.status = 'running' and ar.updated_at > now() - interval '5 minutes' then
      update public.tutor_ai_tasks set next_run_at = now() + interval '90 seconds',
        last_error = '已有判卷任务正在运行，稍后重试', updated_at = now() where id = t.id;
      return jsonb_build_object('claimed', false, 'reason', 'busy');
    end if;
    -- 注意：V0.2 的 tutor_ai_reviews.attempts 有 check(1..2) 历史约束，
    -- V1.0 的重试次数完全由 tutor_ai_tasks.attempts/max_attempts 控制，
    -- 这里 Write-back 时用 least(attempts+1,2) 保证绝不越界。
  end if;

  -- 每生每日次数上限（北京时间）
  select count(*) into v_daily from public.tutor_ai_usage
   where student_id = t.student_id
     and created_at >= (date_trunc('day', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai');
  if v_daily >= b.daily_student_cap then
    update public.tutor_ai_tasks set next_run_at = now() + interval '1 hour',
      last_error = '该学生当日 AI 次数已达上限，延后处理', updated_at = now() where id = t.id;
    return jsonb_build_object('claimed', false, 'reason', 'daily_cap');
  end if;

  rid := gen_random_uuid();
  -- 写回 V0.2 的批改状态表（触发器 tutor_ai_recompute 会自动同步学情）
  insert into public.tutor_ai_reviews (submission_id, status, attempts, run_id)
  values (t.submission_id, 'running', 1, rid)
  on conflict (submission_id) do update
    set status = 'running', attempts = least(public.tutor_ai_reviews.attempts + 1, 2),
        run_id = excluded.run_id, updated_at = now(), error = null;
  -- 计数一次（token/费用在完成后按 usage_id 回填）
  insert into public.tutor_ai_usage (submission_id, student_id, task_id, kind)
  values (t.submission_id, t.student_id, t.id, 'worker')
  returning id into usid;

  update public.tutor_ai_tasks
     set status = 'running', attempts = attempts + 1,
         recoveries = recoveries + case when t.status = 'running' then 1 else 0 end,
         locked_until = now() + interval '5 minutes',
         run_id = rid, usage_id = usid, last_error = null, updated_at = now()
   where id = t.id;

  return jsonb_build_object('claimed', true, 'task_id', t.id, 'submission_id', t.submission_id,
    'student_id', t.student_id, 'run_id', rid, 'usage_id', usid, 'attempts', t.attempts + 1,
    'price_input', b.price_input_cny_per_mtok, 'price_output', b.price_output_cny_per_mtok);
end; $$;
revoke all on function public.tutor_claim_task() from public, anon, authenticated;
grant execute on function public.tutor_claim_task() to service_role;

-- ------------------------------------------------------------
-- 6. 完成任务：回填 token/费用/耗时，成功 done，失败有限重试或 dead
-- ------------------------------------------------------------
create function public.tutor_finish_task(
  p_task uuid, p_ok boolean, p_error text,
  p_prompt integer, p_completion integer, p_cost numeric,
  p_model text, p_duration integer
) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare t public.tutor_ai_tasks%rowtype; v_max integer;
begin
  if coalesce(current_setting('request.jwt.claims', true)::json->>'role', '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  select * into t from public.tutor_ai_tasks where id = p_task for update;
  if not found then return false; end if;

  -- 费用与 token 回填到本次计数行（幂等：重复调用不会新增记录）
  if t.usage_id is not null then
    update public.tutor_ai_usage
       set prompt_tokens = greatest(0, coalesce(p_prompt, 0)),
           completion_tokens = greatest(0, coalesce(p_completion, 0)),
           cost_cny = greatest(0, coalesce(p_cost, 0)),
           model = coalesce(p_model, model)
     where id = t.usage_id and (prompt_tokens = 0 or cost_cny = 0);
  end if;

  update public.tutor_ai_tasks
     set prompt_tokens = greatest(0, coalesce(p_prompt, 0)),
         completion_tokens = greatest(0, coalesce(p_completion, 0)),
         cost_cny = greatest(0, coalesce(p_cost, 0)),
         model = coalesce(p_model, model),
         duration_ms = p_duration,
         updated_at = now()
   where id = p_task;

  if coalesce(p_ok, false) then
    update public.tutor_ai_tasks set status = 'done', last_error = null,
      finished_at = now(), locked_until = null where id = p_task;
  else
    v_max := t.max_attempts;
    if t.attempts >= v_max then
      update public.tutor_ai_tasks set status = 'dead',
        last_error = left(coalesce(p_error, 'AI 判卷失败'), 400),
        finished_at = now(), locked_until = null where id = p_task;
    else
      update public.tutor_ai_tasks set status = 'failed',
        last_error = left(coalesce(p_error, 'AI 判卷失败'), 400),
        next_run_at = now() + (t.attempts * interval '2 minutes'),
        locked_until = null where id = p_task;
    end if;
  end if;
  return true;
end; $$;
revoke all on function public.tutor_finish_task(uuid, boolean, text, integer, integer, numeric, text, integer) from public, anon, authenticated;
grant execute on function public.tutor_finish_task(uuid, boolean, text, integer, integer, numeric, text, integer) to service_role;

-- ------------------------------------------------------------
-- 7. 教师手动重试失败/终止的任务（不改变原始作业数据）
-- ------------------------------------------------------------
create function public.tutor_retry_ai(target uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t public.tutor_ai_tasks%rowtype; s public.tutor_submissions%rowtype;
begin
  if coalesce(current_setting('request.jwt.claims', true)::json->>'role', '') not in ('service_role','authenticated') then
    raise exception 'forbidden';
  end if;
  select * into t from public.tutor_ai_tasks where submission_id = target;
  if not found then
    select * into s from public.tutor_submissions where id = target;
    if not found or not s.ai_consent then return false; end if;
    insert into public.tutor_ai_tasks (submission_id, student_id, kind)
    values (target, s.student_id, 'grade') on conflict (submission_id) do nothing;
    select * into t from public.tutor_ai_tasks where submission_id = target;
  end if;
  if t.status not in ('failed','dead','paused') then return false; end if;
  -- 仅本人/名下教师可重试；service_role 由云函数调用时同样放行
  if coalesce(current_setting('request.jwt.claims', true)::json->>'role', '') <> 'service_role'
     and not public.tutor_can_read(t.student_id) then return false; end if;
  -- 重置为可认领；若 V0.2 次数已耗尽，同时清掉旧的 running/failed 记录以便重试
  update public.tutor_ai_tasks set status = 'pending', attempts = 0, recoveries = 0,
    next_run_at = now(), locked_until = null, last_error = null, finished_at = null,
    run_id = null, usage_id = null, updated_at = now() where id = t.id;
  return true;
end; $$;
revoke all on function public.tutor_retry_ai(uuid) from public, anon;
grant execute on function public.tutor_retry_ai(uuid) to authenticated, service_role;

-- ------------------------------------------------------------
-- 8. 运维状态（教师端系统设置页）：预算、本月用量、任务队列、存储估算
--    存储容量按「每张压缩图 ≤5MB」给上限估算，非精确值；云函数资源
--    用量以任务累计耗时作为代理指标，真实资源用量请在腾讯云控制台查看。
-- ------------------------------------------------------------
create function public.tutor_ops_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b public.tutor_ai_budget%rowtype; v_start timestamptz;
  v_calls integer; v_cost numeric; v_in bigint; v_out bigint;
  v_tasks jsonb; v_photos bigint; v_subs bigint; v_avg numeric; v_max integer;
  v_role text; v_sub text;
begin
  v_role := coalesce(current_setting('request.jwt.claims', true)::json->>'role', '');
  v_sub := coalesce(current_setting('request.jwt.claims', true)::json->>'sub', '');
  if v_role <> 'service_role' then
    if not exists (select 1 from public.tutor_profiles p
                   where p.uid = v_sub and p.role = 'teacher' and p.active) then
      raise exception 'forbidden';
    end if;
  end if;
  select * into b from public.tutor_ai_budget where id = 1;
  v_start := date_trunc('month', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai';
  select count(*), coalesce(sum(cost_cny), 0), coalesce(sum(prompt_tokens), 0),
         coalesce(sum(completion_tokens), 0)
    into v_calls, v_cost, v_in, v_out
    from public.tutor_ai_usage where created_at >= v_start;
  select jsonb_object_agg(status, n) into v_tasks
    from (select status, count(*) n from public.tutor_ai_tasks group by status) q;
  select coalesce(sum(cardinality(image_paths)), 0), count(*)
    into v_photos, v_subs from public.tutor_submissions;
  select coalesce(avg(duration_ms), 0), coalesce(max(duration_ms), 0) into v_avg, v_max
    from public.tutor_ai_tasks where status = 'done' and finished_at > now() - interval '30 days';
  return jsonb_build_object(
    'month', to_char(now() at time zone 'Asia/Shanghai', 'YYYY-MM'),
    'budget', jsonb_build_object(
      'monthly_budget_cny', b.monthly_budget_cny, 'monthly_call_cap', b.monthly_call_cap,
      'daily_student_cap', b.daily_student_cap, 'per_task_max_attempts', b.per_task_max_attempts,
      'single_call_est_cny', b.single_call_est_cny,
      'price_input_cny_per_mtok', b.price_input_cny_per_mtok,
      'price_output_cny_per_mtok', b.price_output_cny_per_mtok,
      'auto_paused', b.auto_paused, 'plan_expires_at', b.plan_expires_at,
      'note', b.note, 'updated_at', b.updated_at),
    'usage', jsonb_build_object('calls', v_calls, 'est_cost_cny', round(v_cost, 4),
      'prompt_tokens', v_in, 'completion_tokens', v_out,
      'remaining_cny', round(greatest(0, b.monthly_budget_cny - v_cost), 4),
      'over_budget', v_cost >= b.monthly_budget_cny,
      'over_cap', v_calls >= b.monthly_call_cap, 'paused', b.auto_paused),
    'tasks', coalesce(v_tasks, '{}'::jsonb),
    'storage', jsonb_build_object('submissions', v_subs, 'photos', v_photos,
      'est_bytes_upper', v_photos * 5 * 1024 * 1024,
      'note', '按每张压缩图上限 5MB 估算，非精确容量'),
    'runtime', jsonb_build_object('avg_duration_ms', round(v_avg, 0), 'max_duration_ms', v_max,
      'note', '仅统计 AI 任务耗时，云函数真实资源用量请在腾讯云控制台查看')
  );
end; $$;
revoke all on function public.tutor_ops_status() from public, anon;
grant execute on function public.tutor_ops_status() to authenticated, service_role;

-- ------------------------------------------------------------
-- 9. 教师调整预算配置（白名单字段，服务端校验身份）
-- ------------------------------------------------------------
create function public.tutor_set_budget(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_role text; v_sub text; v_num numeric; v_int integer; v_bool boolean;
begin
  v_role := coalesce(current_setting('request.jwt.claims', true)::json->>'role', '');
  v_sub := coalesce(current_setting('request.jwt.claims', true)::json->>'sub', '');
  if v_role <> 'service_role' and not exists (
    select 1 from public.tutor_profiles p where p.uid = v_sub and p.role = 'teacher' and p.active
  ) then raise exception 'forbidden'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception '参数无效'; end if;

  if p ? 'monthly_budget_cny' then
    v_num := (p->>'monthly_budget_cny')::numeric;
    if v_num <= 0 or v_num > 10000 then raise exception '月度预算超出允许范围'; end if;
    update public.tutor_ai_budget set monthly_budget_cny = v_num, updated_at = now() where id = 1;
  end if;
  if p ? 'monthly_call_cap' then
    v_int := (p->>'monthly_call_cap')::integer;
    if v_int < 1 or v_int > 100000 then raise exception '月度次数超出允许范围'; end if;
    update public.tutor_ai_budget set monthly_call_cap = v_int, updated_at = now() where id = 1;
  end if;
  if p ? 'daily_student_cap' then
    v_int := (p->>'daily_student_cap')::integer;
    if v_int < 1 or v_int > 1000 then raise exception '每日次数超出允许范围'; end if;
    update public.tutor_ai_budget set daily_student_cap = v_int, updated_at = now() where id = 1;
  end if;
  if p ? 'auto_paused' then
    v_bool := (p->>'auto_paused')::boolean;
    update public.tutor_ai_budget set auto_paused = v_bool, updated_at = now() where id = 1;
  end if;
  return public.tutor_ops_status();
end; $$;
revoke all on function public.tutor_set_budget(jsonb) from public, anon;
grant execute on function public.tutor_set_budget(jsonb) to authenticated, service_role;
