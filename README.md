# 局域网课堂提交展示工具

一个可在教室局域网内使用的网页工具：

- 教师端先发布当前题目
- 学生端仅能提交当前题目
- 教师端打开网页实时查看提交结果
- 服务端仅依赖 **Node.js（无任何第三方 npm 包）**

## 1. 功能说明

- 学生端页面：`/student`
  - 自动显示当前进行中的题目
  - 填写姓名、班级/小组、提交内容
  - 仅允许提交当前题目
- 教师端页面：`/teacher`
  - 发布题目、结束当前题目
  - 每 2 秒自动刷新查看最新提交
  - 支持“立即刷新”“导出 CSV”“清空数据”
- 数据持久化
  - 自动保存到 `data/submissions.json`
  - 服务重启后仍可保留已提交数据

## 2. 环境要求

仅需安装 Node.js，不需要安装其它依赖。

- 推荐：Node.js 12.x（对 Win7 更友好）
- 更高版本 Node.js 在较新系统上也可运行

> 提示：Win7 本身已停止系统维护，建议尽量使用受支持浏览器（Chrome、Edge、360 极速模式等）访问页面。

## 3. 启动方式

在项目目录执行：

```bash
node server.js
```

或使用 npm 脚本：

```bash
npm start
```

Windows 可双击 `start.bat` 直接启动。

默认端口为 `8080`，可通过环境变量修改：

```bash
PORT=9000 node server.js
```

## 4. 局域网内使用步骤

1. 教师机启动服务（如 `node server.js`）
2. 在教师机上打开教师端并发布题目：
   - 教师端：`http://教师机IP:8080/teacher`
3. 在学生机上打开：
   - 学生端：`http://教师机IP:8080/student`
4. 学生提交后，教师端实时查看结果

示例：教师机 IP 为 `192.168.1.10`，学生端访问地址为：

`http://192.168.1.10:8080/student`

## 5. 可选安全设置（教师口令）

若希望“清空数据”操作需要口令，可在启动时设置 `TEACHER_KEY`：

```bash
TEACHER_KEY=123456 node server.js
```

教师端点击“清空数据”时输入该口令才可执行。

## 6. API 简要

- `GET /api/question/current` 获取当前题目
- `POST /api/question/publish` 教师发布题目
- `POST /api/question/close` 教师结束当前题目
- `POST /api/submissions` 学生提交（必须携带当前题号）
- `GET /api/submissions` 教师查询
- `POST /api/reset` 清空（可配合 `TEACHER_KEY`）
- `GET /health` 健康检查
