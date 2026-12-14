# 作业批改 · 前端设计

[打开交互演示](https://zeemo-pku.github.io/zeemo-homestudy-ui/) · [学生端截图](docs/preview.png) · [家长端手机截图](docs/mobile.png)

从一道欧姆定律选择题开始，体验学生提交作业、教师点评、家长查看反馈的完整过程。

[![学生端物理作业示例](docs/preview.png)](https://zeemo-pku.github.io/zeemo-homestudy-ui/)

## 试用演示

1. 在学生端选择答案并提交，查看分数和解析。
2. 切换到教师端，写下评语并保存。
3. 切换到家长端查看反馈。点击「重新体验」清空本次记录。

演示使用虚构数据和本地判题规则，无需账号。输入只保留在当前页面内存中，刷新后清空。可直接打开 [docs/index.html](docs/index.html) 离线体验。

## 网站源码

目录 | 内容
--- | ---
[src/App.vue](src/App.vue) | 登录、工作台、作业提交和导航
[src/Assignments.vue](src/Assignments.vue) | 任务发布、截止时间和试卷入口
[src/Grading.vue](src/Grading.vue) | 逐题批改与教师评注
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
