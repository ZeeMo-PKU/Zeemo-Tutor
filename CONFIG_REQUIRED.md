# 需要配置的环境变量与服务

> 本文件只记录「需要配置什么」，绝不记录实际密钥值。

## 自部署配置

四个云函数和运维脚本均需设置 `TUTOR_ENV_ID`，值为自己的 CloudBase 环境 ID。邮件通知与站点检查还需要 `TUTOR_SITE_URL`，例如 `https://homework.example.org`。邮件只使用站点根地址。

## 云函数环境变量（在 CloudBase 控制台配置，勿写入代码/前端/Git）

- `tutor-grade`
  - `DEEPSEEK_API_KEY`：DeepSeek 服务端密钥
  - `CLOUDBASE_API_KEY`：同一云环境的 service_role API Key（非 Publishable Key、非主账号 SecretKey）
- `tutor-learn`（V0.3 新增，与 tutor-grade 使用相同两个变量）
  - `DEEPSEEK_API_KEY`
  - `CLOUDBASE_API_KEY`
- `tutor-admin`（V0.5 新增，学生管理）
  - `CLOUDBASE_API_KEY`：service_role API Key（维护 tutor_profiles 数据层）
  - `CLOUDBASE_SECRET_ID` / `CLOUDBASE_SECRET_KEY`（可选）：腾讯云 API 密钥，用于 manager-node 调用「用户管理」API。若云函数角色已具备权限可自动凭证则无需配置；若创建/重置密码报权限错误，需配置这两个变量（在腾讯云「访问管理」创建子账号密钥）。
- `tutor-worker`（V1.0，持久化判卷）
  - `CLOUDBASE_API_KEY`：同一环境的 service_role API Key，用于执行队列 RPC 及读取本次判卷所需的私有图片。
  - `DEEPSEEK_API_KEY`：DeepSeek 服务端密钥。

在云函数控制台配置密钥，不要将凭据或 envVariables 写入版本库。

## 定时触发与用量估算

- `tutor-worker` 只挂一个定时触发器 `zeemoAiTaskTick`。Cron 为 `0 */1 * * * * *`（秒、分、时、日、月、周、年），北京时间每分钟执行。仓库中函数超时配置为 120 秒。

- 判卷使用 `deepseek-flash`，支持图片输入。系统按高峰时段缓存未命中的输入价 ¥2/百万 token 和输出价 ¥8/百万 token 估算，实际扣费以 DeepSeek 控制台为准。 [图像理解](https://api-docs.deepseek.com/zh-cn/guides/vision/) · [模型与价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)

## 作业提交邮件通知

在 QQ 邮箱开启 SMTP，然后在 CloudBase 控制台的 `tutor-worker` 环境变量中添加以下各项。保留现有的 DeepSeek 和 CloudBase 密钥。

| 变量 | 内容 |
| --- | --- |
| `TUTOR_MAIL_FROM` | 发信的完整 QQ 邮箱地址 |
| `TUTOR_MAIL_PASSWORD` | QQ 邮箱生成的 SMTP 授权码 |
| `TUTOR_MAIL_TO` | 教师的收件邮箱 |
| `TUTOR_MAIL_TEACHER_UID` | 网站教师账号的 CloudBase UID |
| `TUTOR_MAIL_START_AT` | 启用起点，使用含时区的 ISO 时间（如 `2026-12-14T20:00:00+08:00`） |

邮件从启用起点后的提交中发送，复用现有每分钟触发器。单封邮件正文只有提交提示和登录链接。邮件队列保留最近 24 小时内的发送资格。

## 前端本地环境变量

- `frontend/.env.local`（已 gitignore，勿提交、勿公开分享）
  - `VITE_CLOUDBASE_ENV`：环境 ID
  - `VITE_CLOUDBASE_PUBLISHABLE_KEY`：仅 Publishable Key

## 其他


- 账号绑定：控制台创建账号后，用 `database/bind_accounts.sql`（替换 UID）绑定角色。
