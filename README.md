# 职业健康数据质检中心

面向职业健康体检数据核查的 Windows 桌面客户端。主工程位于 `mygo`，使用 MyGo（纯 Go + Windows WebView2）、React 19、TypeScript 和 Vite 构建，并集成 MyGo 官方签名更新检测与自动更新能力。

旧的 .NET 与 Tauri 客户端已移除。

## 运行

首次运行需要 Node.js、Go 1.27.3+ 以及 Windows WebView2 运行时。

在 `mygo` 目录执行：

```powershell
cd mygo
npm install
npm run mygo:dev
```

只调试前端界面时可直接运行：

```powershell
cd mygo
npm run dev:web
```

## 构建与更新发布

在 `mygo` 目录执行完整构建：

```powershell
cd mygo
npm run mygo:build
```

构建完成后：

- 完整 MyGo 发布产物（独立 EXE、安装包、压缩包、签名更新清单 `update-windows-amd64.json`、`install.ps1`、`SHA256SUMS`）位于 `mygo/build/`。
- 如需直接上传到 GitHub Releases（`milesmou/ZHKY`）供客户端检测更新，可在配置好 `MYGO_UPDATER_PRIVATE_KEY` 与 `gh` 登录状态后执行 `go tool mygo build -upload`。

## 功能

- 人员档案质检：日期范围、问诊状态、开始、暂停、继续、停止、异常搜索、签名补传及结果导出。
- 职业危害核对：Excel 导入、在线核对、结果搜索及导出。
- 流转卡数据导入：文件选择、上传进度、取消和导入记录。
- 本地与云端对比：逐项差异定位、签字核验及健康档案跳转。
- 历史任务、系统通知和本地故障日志。
- 设置保存、Windows DPAPI 密码存储、自动登录和医生信息同步。
- 软件更新：基于 MyGo 官方 `updater` 插件，支持启动后后台自动检查、系统设置页手动检查、签名校验、增量更新与重启安装。

## 本地数据

MyGo 版与历史版本共用以下目录，升级或切换版本时不会丢失已有设置：

```text
%LOCALAPPDATA%\ZHKY\
├─ settings.json
├─ history.json
├─ credentials.dat
├─ log.txt
└─ LocalCache\
```

`credentials.dat` 使用当前 Windows 用户的 DPAPI 加密，熵字符串为 `ZHKY.LoginPassword.v1`。不要将本地设置、日志、缓存、凭据或更新私钥（`mygo-update.key`）提交到仓库。

## 工程结构

```text
mygo/
├─ main.go               MyGo 启动入口、官方 updater 插件、单实例与窗口配置
├─ services.go           绑定到前端的 Go 服务与事件
├─ titlebar_windows.go   Windows DWM 浅色标题栏主题
├─ mygo.config.ts        MyGo 应用配置与更新发布源配置
├─ CHANGELOG.md          版本更新说明（供更新清单读取）
├─ internal/
│  ├─ models/            前后端共享数据结构
│  ├─ storage/           本地配置、历史、日志、缓存与 Windows DPAPI
│  └─ api/               登录、鉴权、HTTP 请求、流转卡上传与签名补传
├─ resources/            应用图标资源
└─ src/                  React 页面、组件、质检规则、对比逻辑与生成的 mygo.ts
```

编码约定、验证要求和发布流程见 [Agent 开发规范](AGENTS.md)。
