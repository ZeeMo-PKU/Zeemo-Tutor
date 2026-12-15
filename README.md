# Zeemo 作业批改与学情分析

[MIT 许可证](LICENSE) · [自部署指南](DEPLOYMENT.md) · [技术架构](ARCHITECTURE.md) · [环境配置](CONFIG_REQUIRED.md)

本仓库提供 Vue 前端、四个 Node.js 云函数、PostgreSQL 迁移、运维脚本和测试。完整系统运行在部署者自己的 CloudBase 环境中。GitHub Pages 提供独立的离线示例。

[单题挑战](https://zeemo-pku.github.io/zeemo-homestudy-ui/challenge.html?v=choice1) · [四周学情报告](https://zeemo-pku.github.io/zeemo-homestudy-ui/report.html) · [学生端截图](docs/preview.png) · [家长端手机截图](docs/mobile.png)

这个项目面向课后辅导。学生可以查看截止时间、提交作业和复习错题，教师可以逐题批改、标注和跟踪知识点，家长可以查看孩子的作业反馈和周报。

公开演示提供两个无需登录的场景。先挑战一道动态电路单选题，再打开四周学情报告，看看教师如何据此选择下一次练习。

[![学生端物理作业示例](docs/preview.png)](https://zeemo-pku.github.io/zeemo-homestudy-ui/challenge.html?v=choice1)

## 试用演示

1. 从四个选项中选出最大输出功率，提交后查看针对所选答案的反馈。
2. 切换到教师端，写下评语并保存。
3. 切换到家长端查看反馈。拖动滑片验证哪些位置可以连续到达，点击「重新作答」清空本次记录。

演示使用虚构数据和本地判题规则，无需账号。输入只保留在当前页面内存中，刷新后清空。可直接打开 [docs/index.html](docs/index.html) 离线体验。

## 从周报决定下一步练什么

[切换四周数据](https://zeemo-pku.github.io/zeemo-homestudy-ui/report.html) · 每周 20 题，每个知识点 5 题。

示例中，小雨第 4 周答对 17 题，比第 3 周多答对 2 题。电功率从 2/5 提高到 4/5，实验探究却从 4/5 降到 3/5。打开实验错题可以看到，小雨把需要测量的电流当成了控制变量。下一次练习可以让她先画电路图，再设计记录表，标出每次应保持相同的电压。

[![学情周报及错题讲解](docs/report.png)](https://zeemo-pku.github.io/zeemo-homestudy-ui/report.html)

周报使用独立的虚构样例，单题挑战不会改变周报。示例中的变化不能用于评估真实教学效果。

## 网站源码

目录 | 内容
--- | ---
[frontend/src/App.vue](frontend/src/App.vue) | 登录、工作台、作业提交和导航
[frontend/src/Assignments.vue](frontend/src/Assignments.vue) | 任务发布、截止时间和试卷入口
[frontend/src/Grading.vue](frontend/src/Grading.vue) | 逐题批改与教师评注
[frontend/src/Analytics.vue](frontend/src/Analytics.vue) | 每周正确率、知识点和错误类型分布
[frontend/src/WeeklyReport.vue](frontend/src/WeeklyReport.vue) | 学习周报与报告展示
[frontend/src/WrongBook.vue](frontend/src/WrongBook.vue) | 错题回顾
[frontend/src/ParentDashboard.vue](frontend/src/ParentDashboard.vue) | 家长视角
[frontend/src/style.css](frontend/src/style.css) | 色彩、字号、布局和移动端适配
[functions/](functions/) | 账号管理、判卷、异步任务、学习报告与邮件通知
[cloudbase/migrations/](cloudbase/migrations/) | 数据表、行级权限、私有存储、作业与邮件队列
[database/](database/) | 初始教师和学生账号绑定模板
[scripts/](scripts/) | 数据导出和访问权限检查
[tests/](tests/) | 使用模拟服务的 Node.js 测试
[docs/](docs/) | GitHub Pages 独立演示，简化了正式网站的流程

## 本地运行 Vue 前端

使用 Node.js 24 和 npm，在仓库根目录执行以下命令。

~~~sh
cd frontend
npm ci
npm run dev
~~~

运行 npm run build 可生成生产构建。默认显示未连接云端的预览入口。接入自己的服务时，将 .env.example 复制为 .env.local，填写自己的 CloudBase 环境 ID 和前端可公开密钥。完整登录、存储、任务管理和 AI 判卷还需要配套数据库、访问策略与云函数，相关源码及初始化步骤见[自部署指南](DEPLOYMENT.md)。请勿把服务端密钥写入 VITE_ 变量。

图标改编自 [Lucide Book Open Check](https://lucide.dev/icons/book-open-check)，许可声明见 [favicon.svg](frontend/public/favicon.svg)。


项目自有代码按 [MIT](LICENSE) 授权。第三方依赖和图标保留各自许可。仓库不含生产密钥、用户数据或教学材料。
