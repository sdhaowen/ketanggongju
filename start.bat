@echo off
setlocal
cd /d "%~dp0"

if "%PORT%"=="" set PORT=8080

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] 未检测到 Node.js，请先安装 Node.js 后再重试。
  echo 下载地址：https://nodejs.org/
  pause
  exit /b 1
)

if not exist server.js (
  echo [ERROR] 当前目录缺少 server.js，请确认在项目根目录运行。
  pause
  exit /b 1
)

echo 正在启动局域网课堂工具，端口：%PORT%
echo 学生端：http://127.0.0.1:%PORT%/student
echo 教师端：http://127.0.0.1:%PORT%/teacher
echo.

node server.js
set EXIT_CODE=%ERRORLEVEL%

if not "%EXIT_CODE%"=="0" (
  echo.
  echo 程序异常退出，错误码：%EXIT_CODE%
  pause
)

endlocal
