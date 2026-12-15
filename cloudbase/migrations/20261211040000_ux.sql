-- ============================================================
-- V0.5 增量迁移：体验优化
-- 1) 学生管理：service_role 维护 tutor_profiles（创建/停用学生档案）
-- 2) 作业误上传处理：学生可删除自己的作业（级联清理 + 统计重算 + 图片删除权限）
-- 仅新增/修改权限与函数，不删除任何既有表或数据。
-- ============================================================

-- ------------------------------------------------------------
-- 1. 学生管理：允许 service_role 写入 tutor_profiles（创建学生档案、停用/启用）
--    教师通过 tutor-admin 云函数间接操作，不直接授予 authenticated 写权限。
-- ------------------------------------------------------------
grant insert, update on public.tutor_profiles to service_role;

-- ------------------------------------------------------------
-- 2. 作业误上传处理：允许学生删除自己名下的作业图片（storage）
-- ------------------------------------------------------------
create policy tutor_homework_delete on storage.objects for delete to authenticated
  using (bucket_id = 'tutor-homework' and public.tutor_is_student(split_part(name,'/',1)::varchar));
-- 放开原 restrictive guard 对「学生删自己图片」的拦截
drop policy tutor_guard_delete on storage.objects;
create policy tutor_guard_delete on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'tutor-homework' or public.tutor_is_student(split_part(name,'/',1)::varchar));

-- ------------------------------------------------------------
-- 3. 删除作业（RPC，学生本人调用）：级联清理关联数据并重算统计
--    顺序：解除练习题错题引用 → 删错题 → 删逐题复核/AI批改/批注/参考答案/评语/用量 → 删作业 → 重算
-- ------------------------------------------------------------
create function public.tutor_delete_submission(target uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare s varchar;
begin
  select student_id into s from public.tutor_submissions where id = target;
  if s is null or not public.tutor_is_student(s) then raise exception '无权删除该作业'; end if;

  -- 解除举一反三练习题对错题的引用
  update public.tutor_practice_questions set source_wrong_id = null
    where source_wrong_id in (select id from public.tutor_wrong_questions where submission_id = target);

  -- 删除错题本记录
  delete from public.tutor_wrong_questions where submission_id = target;

  -- 删除批改与标注等关联数据
  delete from public.tutor_question_reviews where submission_id = target;
  delete from public.tutor_ai_reviews where submission_id = target;
  delete from public.tutor_ai_usage where submission_id = target;
  delete from public.tutor_annotations where submission_id = target;
  delete from public.tutor_answer_keys where submission_id = target;
  delete from public.tutor_reviews where submission_id = target;

  -- 删除作业本身
  delete from public.tutor_submissions where id = target;

  -- 重算该学生统计与错题本（幂等）
  perform public.tutor_recompute_student(s);

  return true;
end; $$;
revoke all on function public.tutor_delete_submission(uuid) from public;
grant execute on function public.tutor_delete_submission(uuid) to authenticated;
