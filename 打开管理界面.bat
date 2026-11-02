@echo off
chcp 65001 >nul
rem 打开管理界面.bat — 双击即可：确保网关已启动，并在浏览器打开网页管理台。
rem Windows 版，与 打开管理界面.command 对应：launchd 部署仅 macOS，Windows 从本目录
rem 直接跑 node（providers.json / 日志等运行时文件都在 server.mjs 同目录，无需安装步骤）。
cd /d "%~dp0"
rem 端口优先级与 .command 一致：环境变量（PGW_ 新前缀，CANNBOT_ 旧前缀兜底）> 默认 8484。
rem （port 文件是 macOS launchd 安装形态的产物，Windows 直跑目录里没有，不做文件兜底）
set "PORT="
if defined PGW_PROXY_PORT set "PORT=%PGW_PROXY_PORT%"
if not defined PORT if defined CANNBOT_PROXY_PORT set "PORT=%CANNBOT_PROXY_PORT%"
if not defined PORT set "PORT=8484"

rem 探活用 node fetch：node 是本脚本的硬依赖而 curl 不是（Win10 1803 之前没有内置 curl，
rem 缺了会把「可能已启动成功」误报成启动失败）
echo 正在检查个人网关…
node -e "fetch('http://127.0.0.1:'+process.argv[1]+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" %PORT% >nul 2>&1
if %errorlevel% equ 0 (
  echo 网关已在运行。
) else (
  echo 网关未启动，正在最小化窗口启动（关窗即停；常驻可用任务计划程序开机自启）…
  if not defined PGW_PROXY_PORT set "PGW_PROXY_PORT=%PORT%"
  start "个人网关" /min cmd /k "node server.mjs"
  rem 给服务一点启动时间再探活，起不来就别打开一个死地址
  timeout /t 2 /nobreak >nul
  node -e "fetch('http://127.0.0.1:'+process.argv[1]+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" %PORT% >nul 2>&1
  if errorlevel 1 (
    echo 网关启动失败，请查看弹出的「个人网关」窗口里的报错（常见：端口被占用、node 不在 PATH）。
    pause
    exit /b 1
  )
)

echo 打开个人网关管理台：http://127.0.0.1:%PORT%/
start "" "http://127.0.0.1:%PORT%/"
