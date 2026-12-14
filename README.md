# 作业批改 · 前端设计

[单题挑战](https://zeemo-pku.github.io/zeemo-homestudy-ui/challenge.html) · [四周学情报告](https://zeemo-pku.github.io/zeemo-homestudy-ui/report.html) · [学生端截图](docs/preview.png) · [家长端手机截图](docs/mobile.png)

这个项目面向课后辅导。学生可以查看截止时间、提交作业和复习错题，教师可以逐题批改、标注和跟踪知识点，家长可以查看孩子的作业反馈和周报。

公开演示提供两个无需登录的场景。先看一份动态电路综合题的批改样卷，再打开四周学情报告，看看教师如何据此选择下一次练习。

[![学生端物理作业示例](docs/preview.png)](https://zeemo-pku.github.io/zeemo-homestudy-ui/challenge.html)

## 试用演示

1. 打开样卷，只求一个最大功率。小雨找到一个满足限制的终点，却忽略了滑片从起点移到终点的过程。
2. 切换到教师端，写下评语并保存。
3. 切换到家长端查看反馈。点击「自己做一遍」可独立作答，提交后拖动滑片验证哪些位置可以连续到达。

样卷展示预设的过程评分，自主作答仅核对最终数值。演示使用虚构数据和本地判题规则，无需账号。输入只保留在当前页面内存中，刷新后清空。可直接打开 [docs/index.html](docs/index.html) 离线体验。

## 从周报决定下一步练什么

[切换四周数据](https://zeemo-pku.github.io/zeemo-homestudy-ui/report.html) · 每周 20 题，每个知识点 5 题。

示例中，小雨第 4 周答对 17 题，比第 3 周多答对 2 题。电功率从 2/5 提高到 4/5，实验探究却从 4/5 降到 3/5。打开实验错题可以看到，小雨把需要测量的电流当成了控制变量。下一次练习可以让她先画电路图，再设计记录表，标出每次应保持相同的电压。

[![学情周报及错题讲解](docs/report.png)](https://zeemo-pku.github.io/zeemo-homestudy-ui/report.html)

周报使用独立的虚构样例，单题挑战不会改变周报。示例中的变化不能用于评估真实教学效果。

## 网站源码

目录 | 内容
--- | ---
[src/App.vue](src/App.vue) | 登录、工作台、作业提交和导航
[src/Assignments.vue](src/Assignments.vue) | 任务发布、截止时间和试卷入口
[src/Grading.vue](src/Grading.vue) | 逐题批改与教师评注
[src/Analytics.vue](src/Analytics.vue) | 每周正确率、知识点和错误类型分布
[src/WeeklyReport.vue](src/WeeklyReport.vue) | 学习周报与报告展示
[src/WrongBook.vue](src/WrongBook.vue) | 错题回顾
[src/ParentDashboard.vue](src/ParentDashboard.vue) | 家长视角
[src/style.css](src/style.css) | 色彩、字号、布局和移动端适配
[docs/](docs/) | GitHub Pages 独立演示，简化了正式网站的流程

## 本地运行 Vue 前端

使用 Node.js 24 和 npm，在仓库根目录执行以下命令。

~~~sh
npm ci
npm run dev
~~~

运行 npm run build 可生成生产构建。默认显示未连接云端的预览入口。接入自己的服务时，将 .env.example 复制为 .env.local，填写自己的 CloudBase 环境 ID 和前端可公开密钥。完整登录、存储、任务管理和 AI 判卷还需要配套数据库、访问策略与云函数，本仓库仅包含前端。请勿把服务端密钥写入 VITE_ 变量。

图标改编自 [Lucide Book Open Check](https://lucide.dev/icons/book-open-check)，许可声明见 [favicon.svg](public/favicon.svg)。
