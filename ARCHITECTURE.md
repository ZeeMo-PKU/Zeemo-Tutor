# 系统架构

## 总体

Zeemo 私人家教系统，单教师 + 多学生。前端为单文件 Vue 3 + Vite 应用，后端为腾讯云 CloudBase（PostgreSQL + 云函数 + 云存储 + 身份认证 v3 + 静态托管），AI 使用 DeepSeek API。

```
浏览器 (Vue3 + Vite + ECharts)
  │  CloudBase JS SDK (Publishable Key，公开)
  ▼
CloudBase
  ├─ 身份认证 v3 (用户名密码，角色存于 tutor_profiles)
  ├─ PostgreSQL (RLS 行级安全 + 增量迁移)
  ├─ 云存储 (私有桶 tutor-homework / tutor-answers)
  ├─ 云函数 tutor-grade (DeepSeek 判卷，服务端密钥)
  ├─ 云函数 tutor-learn (学情画像 + 周报/备课/举一反三)
  ├─ 云函数 tutor-admin (学生管理：创建/重置密码/停用，manager-node)
  ├─ 云函数 tutor-worker (持久化 AI 判卷、定时执行与教师运维)
  └─ 静态托管 (dist/)
```

## 数据表

| 表 | 用途 | 关键字段 |
| --- | --- | --- |
| tutor_profiles | 师生档案 | uid(主键)、role、teacher_id |
| tutor_submissions | 作业 | student_id、subject、image_paths[]、ai_consent |
| tutor_reviews | 人工总评 | comment、score、max_score |
| tutor_answer_keys | 参考答案 | answer_text、image_paths[] |
| tutor_ai_reviews | AI 批改 | status、result(jsonb)、run_id |
| tutor_ai_usage | AI 用量 | submission_id、student_id、task_id、kind、model、prompt_tokens、completion_tokens、cost_cny、created_at |
| tutor_ai_tasks | 持久化 AI 判卷队列（V1.0） | submission_id（唯一）、student_id、status、attempts、max_attempts、recoveries、locked_until、last_error |
| tutor_ai_budget | 单行 AI 预算配置（V1.0） | monthly_budget_cny、monthly_call_cap、daily_student_cap、auto_paused、单价、套餐到期日 |
| tutor_annotations | 红笔标注 | strokes(jsonb) |
| tutor_question_reviews | 逐题复核(教师) | questions(jsonb) |
| tutor_knowledge_points | 知识点体系 | name、parent_id、aliases[] (V0.3) |
| tutor_wrong_questions | 错题本 | question_key、status、review_count (V0.3) |
| tutor_knowledge_stats | 知识点统计 | source(ai/teacher)、各计数 (V0.3) |
| tutor_error_stats | 错误类型统计 | error_type、count (V0.3) |
| tutor_weekly_stats | 每周正确率 | week_start、各计数 (V0.3) |
| tutor_learning_profiles | AI 学习画像 | version、content(jsonb)、basis (V0.3) |
| tutor_weekly_reports | 学习周报 | week_start、version、data、content、status (V0.4) |
| tutor_lesson_plans | AI 备课方案 | student_id、content(jsonb)、status (V0.4) |
| tutor_practice_questions | 举一反三练习题 | knowledge、difficulty、status、judgment (V0.4) |

## 权限模型

- 所有业务表启用 RLS，关闭 public/anon，仅授权 authenticated + service_role。
- `tutor_can_read / tutor_is_student / tutor_teaches` 为 security definer 辅助函数，规避递归 RLS。
- 学生只能读自己的数据与自己所属教师的知识点；教师可读名下学生数据。
- 越权写操作（学生改教师评语、读他人作业等）被 RLS 拒绝。
- 前端从不信任传入的学生/教师 ID；云函数对每次调用做身份与归属校验。

## 统计与错题本（V0.3 数据流）

```
逐题复核发布 / AI 结果完成
  → 触发器 tutor_qr_recompute / tutor_ai_recompute
  → tutor_recompute_student(student)   (security definer, 幂等全量重算)
       ├─ tutor_knowledge_stats (teacher / ai 双来源)
       ├─ tutor_error_stats
       ├─ tutor_weekly_stats
       └─ tutor_wrong_questions (upsert + 撤销，保留复习状态与历史)
```

- 有效题目 = 教师复核优先，未复核回退 AI 初判。
- 知识点通过 `tutor_resolve_knowledge` 归一化（匹配名称或同义词）。
- 学习画像由 `tutor-learn` 云函数基于统计 + 上次摘要生成，版本化保存，不重发历史照片。

## 云函数

- `tutor-grade`：同步图片判卷入口。用用户令牌走 RLS 校验，调用 `tutor_ops_status` 预检暂停、月预算及月次数，再使用 `tutor_claim_ai` 原子认领。预算状态查询失败时仍由原有次数限制兜底。
- `tutor-learn`：`backfill`（回填）/ `profile`（画像）/ `weekly_report`（周报）/ `lesson_plan`（备课）/ `generate_practice`（举一反三）。均先校验教师身份与归属；周数据快照由 `tutor_weekly_snapshot` RPC 据实计算，AI 只做分析不编造。
- `tutor-admin`（V0.5）：`create_student` / `reset_password` / `set_student_active`。基于 @cloudbase/manager-node 调用 Auth 用户管理 + service_role 维护 tutor_profiles 数据层；身份校验仅教师，操作对象须为其名下学生。
- `tutor-worker`（V1.0）：`tick` 推进队列；`enqueue` 用调用者令牌校验作业归属；`status` / `set_budget` / `retry` 供教师查看用量、修改预算和重试任务。

## 持久化任务数据流（V1.0）

```
提交作业或补充 AI 授权
  → tutor_submission_enqueue 调用 tutor_enqueue_ai，按 submission_id 唯一入队
  → tutor-worker tick（前端尝试加速，zeemoAiTaskTick 每分钟兜底）
  → tutor_claim_task 原子认领，检查配额、预算及并发预扣
  → DeepSeek 判卷 → tutor_ai_reviews → tutor_ai_recompute 同步错题本与统计
  → tutor_finish_task 更新队列状态和用量记录（Token、估算费用）
```

- 作业授权后，入队在数据库内完成。关闭网页后，定时触发器仍可推进队列。
- `tutor_claim_task` 和同步入口的 `tutor_claim_ai` 共用 `pg_advisory_xact_lock(318192)`。队列认领锁有效期为 5 分钟，超时后按恢复次数上限处理。每个任务默认最多尝试 2 次，失败原因写入 `last_error`。
- 队列默认限制 ¥20/月、100 次/月、5 次/生/日。预算达到上限时暂停队列 AI 调用，作业上传和人工批改照常。
- 判卷仅读取本次作业及关联参考答案。图片路径首段为纯数字 UID。提示词将图片和参考答案中的指令视为不可信数据。

## 作业删除（V0.5 误上传处理）

```
学生删除作业
  → 前端 storage.delete(图片)            (storage 删除策略：仅本人名下)
  → RPC tutor_delete_submission(target)  (security definer，仅作业 owner)
       ├─ 解除 practice_questions.source_wrong_id 引用
       ├─ 删除 wrong_questions / question_reviews / ai_reviews / ai_usage / annotations / answer_keys / reviews
       ├─ 删除 submissions
       └─ tutor_recompute_student(student) 重算统计与错题本
```

## 环境变量

见 `CONFIG_REQUIRED.md`（不记录实际密钥）。

## 任务、试卷与通知

教师通过 tutor_assignments 指定学生、开放时间和截止时间。tutor_paper_keys 关联私有 PDF 与教师答案图。学生提交时，数据库在同一事务中将答案关联到 tutor_answer_keys，默认不向学生发布。tutor_answer_files 追踪清理账号时可能需要删除的文件。

tutor_submission_mail 独立记录待发通知。tutor-worker 按教师身份和启用时间领取邮件任务，邮件发送与自动判卷分别处理。没有配置邮箱时可单独使用判卷功能。
