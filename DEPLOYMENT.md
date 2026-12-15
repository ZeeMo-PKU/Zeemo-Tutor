# 自部署指南

## 运行方式

- 只想体验判卷时可打开 docs/index.html。示例数据和判题逻辑都在浏览器中。
- 运行完整系统需要自己的 CloudBase 环境、身份认证、PostgreSQL、私有存储、云函数和静态托管。自动判卷依赖 DeepSeek。使用云服务和模型可能产生费用。
- 下面以 Node.js 24、npm、CloudBase CLI 和 PowerShell 为例，命令从仓库根目录执行。前端默认区域为 ap-shanghai，部署到其他地域时同步调整 frontend/src/App.vue。

## 1. 本地验证

~~~powershell
npm ci --prefix frontend
npm ci --prefix functions/tutor-admin
npm ci --prefix functions/tutor-worker
$tests = (Get-ChildItem tests/*.test.cjs).FullName
node --test $tests
npm run build --prefix frontend
~~~

单元测试使用模拟接口，不需要真实账号。没有配置云环境时，前端只展示预览入口。

## 2. 初始化数据库

登录 CloudBase CLI，选择自己管理的独立环境，启用用户名密码登录。项目依赖 CloudBase 的 storage 模式、认证角色和请求声明。普通空 PostgreSQL 实例缺少这些对象。

复制配置并替换副本中的 REPLACE_WITH_YOUR_ENV_ID。不要添加密钥。以下命令假定已将环境 ID 设置到当前终端的 TUTOR_ENV_ID。

~~~powershell
Copy-Item cloudbaserc.json cloudbaserc.local.json
# 在副本中填写实际环境 ID，再执行后续命令
tcb db pg migration up -e $env:TUTOR_ENV_ID --config-file cloudbaserc.local.json --dry-run
tcb db pg migration up -e $env:TUTOR_ENV_ID --config-file cloudbaserc.local.json
~~~

先检查迁移计划。已有实例请先备份，只应用待执行的迁移。历史迁移保留原始校验内容，初始化时写入的套餐到期日期仅为样例。请在自己的 SQL 控制台更新 tutor_ai_budget 中 id 为 1 的 plan_expires_at，并根据实际情况设置预算。

在认证控制台创建首位教师，用 [绑定模板](database/bind_accounts.sql) 的教师语句绑定真实 UID。模板中的两个学生仅供测试，按需替换或省略。可在教师端创建后续学生和家长。不要将填入 UID 的文件提交到 Git。

## 3. 云函数和站点

按 [配置清单](CONFIG_REQUIRED.md) 将密钥和 TUTOR_ENV_ID 设置在各云函数的环境变量中。首次创建时如需先部署函数，完成配置后再开放用户访问。tutor-worker 和 tutor-admin 需要安装各自 package.json 中的依赖。检查每次更新后仍保留环境变量，worker 只有一个每分钟触发器。

~~~powershell
foreach ($name in 'tutor-admin','tutor-grade','tutor-learn','tutor-worker') {
  tcb fn deploy $name -e $env:TUTOR_ENV_ID --config-file cloudbaserc.local.json
  if ($LASTEXITCODE -ne 0) { throw "部署失败 $name" }
}
Copy-Item frontend/.env.example frontend/.env.local
~~~

填写 frontend/.env.local 中的环境 ID 和前端可公开密钥。将站点域名加入自己的 CloudBase 安全域名配置。前端包中的 VITE_ 变量可被访客读取。

~~~powershell
npm run dev --prefix frontend
# 完成本地验证后停止开发服务器，再构建和上传
npm run build --prefix frontend
tcb hosting deploy ./frontend/dist -e $env:TUTOR_ENV_ID --config-file cloudbaserc.local.json
~~~

GitHub Pages 仅发布 docs 目录。不要把项目根目录、后端配置或备份上传到静态托管。

## 4. 验收

用虚构资料创建两个学生，分别检查任务窗口、提交、教师批改、错题本和家长可见范围。确认另一名学生无法读取前者的资料，确认附件及未发布答案保持私有。启用真实判卷前检查模型配置、预算和上传授权。邮件可选。

配置 TUTOR_ENV_ID 和 TUTOR_SITE_URL 后运行 node scripts/security-check.cjs。只对自己管理的环境运行。该脚本不需要服务端密钥。

## 数据备份与恢复

使用 TUTOR_ENV_ID 和服务端 CLOUDBASE_API_KEY 运行 node scripts/backup.cjs。检查 backups 下的 manifest.json 是否存在错误。另行归档私有桶内文件以及身份账号映射，JSON 清单不含二进制文件。备份应加密保存并限制访问。

恢复时先在独立环境初始化表结构，核对认证 UID、文件路径与所有者，按外键依赖恢复业务数据。恢复前停用邮件发送和定时处理，检查触发器产生的队列记录以避免重复通知或计费。确认行数、抽样文件和跨账号隔离后再恢复服务。
