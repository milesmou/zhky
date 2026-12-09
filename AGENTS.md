# ZHKY Agent 开发规范

本文档适用于“职业健康数据质检中心”仓库。旧 .NET 与 Tauri 工程已移除，`mygo` 是唯一在维护的桌面客户端工程。

## 1. 技术基线

- 操作系统：Windows。
- 桌面框架：MyGo（`github.com/egoist/mygo`），纯 Go 无 cgo，Windows 窗口使用 WebView2。
- 前端：React 19、TypeScript、Vite、`mygo-runtime`。
- 后端：Go 1.27.3+，使用标准库 `net/http` 访问远程接口。
- Excel：前端 `exceljs`。
- 本地凭据：Windows DPAPI（通过 `crypt32.dll` 调用），作用域为当前用户。
- 官方更新：集成 `github.com/egoist/mygo/plugins/updater`，基于 Ed25519 签名密钥校验，发布源为 GitHub Releases（`milesmou/ZHKY`）。
- 发布方式：`go tool mygo build` 生成独立 EXE、Windows 安装包及签名更新清单（输出至 `mygo/build/`）。

不要无故升级 MyGo、React、Vite 或 Go 依赖。升级前应确认发布说明，并完成开发运行、前端构建、Go 测试/检查和正式构建验证。

## 2. 常用命令

在 `mygo` 目录执行：

```powershell
# 安装前端依赖
npm install

# 重新生成 TypeScript 绑定 src/mygo.ts
go tool mygo generate

# 启动完整桌面应用
npm run mygo:dev

# 只启动 Vite 前端
npm run dev:web

# 前端类型检查和生产构建
npm run build:web

# Go 单元测试与静态检查
go test ./...
go vet ./...

# 生成正式构建与更新产物
npm run mygo:build
```

在仓库根目录执行：

```powershell
git diff -w --check
```

本仓库查看差异统一使用 `git diff -w`，忽略纯空白和换行差异。

## 3. 工程结构与职责

```text
mygo/
├─ main.go               MyGo 启动、updater 插件、单实例、窗口配置和事件注册
├─ services.go           绑定给前端的 Backend 服务及 FlowCardUpload / UpdaterState 事件
├─ titlebar_windows.go   Windows DWM 浅色标题栏主题设置
├─ mygo.config.ts        MyGo 应用配置、前端构建配置和官方更新源配置
├─ CHANGELOG.md          版本发布日志（更新清单自动提取对应版本章节）
├─ internal/
│  ├─ models/models.go   Go 数据模型
│  ├─ storage/           本地文件、Windows DPAPI、日志和缓存
│  └─ api/               登录、鉴权、HTTP 请求、签名补传和流转卡上传
├─ resources/            应用图标资源（icon.png / app-icon.svg）
└─ src/
   ├─ mygo.ts            由 `go tool mygo generate` 自动生成的类型安全客户端（勿手改）
   ├─ App.tsx            窗口骨架、导航、登录状态、全局弹窗和 Toast
   ├─ components.tsx     通用卡片、字段、按钮、表格等组件
   ├─ appContext.ts      页面共享上下文和类型
   ├─ api.ts             MyGo 绑定二次封装与数据映射
   ├─ quality.ts         人员档案质检规则
   ├─ comparator.ts      本地与云端数据对比规则
   ├─ excel.ts           Excel 导入导出
   ├─ types.ts           前端数据模型
   ├─ utils.ts           通用无界面工具
   ├─ pages/             六个业务页面（含系统设置页的软件更新卡片）
   └─ styles.css         主题变量、布局和组件样式
```

职责边界：

- React 页面负责展示、交互和页面状态，不直接拼接底层文件系统或 HTTP 细节。
- 可独立测试的质检、对比和格式化规则放在纯 TypeScript 模块中，不堆积到页面组件。
- Go 后端负责系统能力、网络请求、本地持久化与官方更新插件控制，不包含页面布局或界面文案状态机。
- `internal/storage` 只处理存储和原生能力，不主动弹出 UI。
- 通用组件放在 `components.tsx`，重复视觉样式放在 `styles.css` 变量或通用类中。

## 4. 编码约定

### 4.1 格式

遵循 `.editorconfig`：

- UTF-8 编码。
- CRLF 换行。
- 文件末尾保留换行。
- 删除行尾空白。
- TypeScript、TSX、JSON、CSS 使用 2 个空格缩进。
- Go 代码应通过 `gofmt` 风格检查。

提交前运行 `git diff -w --check`。

### 4.2 TypeScript / React

- 类型、组件和导出函数使用 PascalCase 或 camelCase，遵循现有文件风格。
- 优先使用明确类型，不使用 `any` 绕过类型检查。
- `src/mygo.ts` 为自动生成文件，修改 Go 导出方法或事件后应运行 `go tool mygo generate` 更新，不要手工编辑。
- 新页面必须接入 `PageId`、页面标题、副标题和导航配置，不能在多个位置散落字符串判断。
- 错误信息面向用户时使用清晰中文，详细异常通过 `api.logDetails` 写入日志。
- 不引入与当前需求无关的 UI 框架、状态库或格式化工具。

### 4.3 Go

- 遵循 Go 标准命名与错误处理习惯，禁止忽略可恢复错误或滥用 `panic`。
- 绑定服务方法返回给前端的错误字符串应能让用户理解并采取行动。
- 网络请求必须设置合理超时，并保留 HTTP 状态码和必要响应摘要。
- 不在日志、错误消息或前端状态中输出密码、令牌、完整凭据或更新私钥。
- 新增后端方法或事件后，必须运行 `go tool mygo generate` 并在 `src/api.ts` 中添加封装。

## 5. UI 规范

- 视觉主题以 `styles.css` 顶部 CSS 变量为准，不在页面中散落新的硬编码主色和边框色。
- 当前主题为深墨绿侧栏、灰绿色画布和柔和纸张色卡片；不要改回大面积纯白背景。
- 布局必须在最小窗口尺寸 `885 × 540` 下保持可用，页面底部和侧栏登录状态不得被裁切。
- `.app` 使用单行网格并保持 `overflow: hidden`；页面主体负责内部滚动，不使用整窗滚动。
- 表格区域应设置稳定的最大高度和滚动条占位，保证最后一行和底部统计可见。
- 侧栏左下角固定展示登录状态，常态显示“已登录”“未登录”“校验中”“登录失败”或“服务异常”，不要因页面切换而消失。
- 主窗口固定使用浅色标题栏；通过 `mygo.Theme.SetSource(mygo.ThemeLight)` 与 Windows DWM 调用保持一致。
- 禁用 WebView2 默认右键菜单（`Page.OnContextMenu` + 前端 `contextmenu` 拦截）。
- 短暂成功反馈使用窗口级 Toast；需要用户确认或明确处理的错误使用应用内弹窗。

## 6. 异步任务与取消

- 长时间任务必须支持取消，并在循环中检查取消状态。
- 暂停使用可等待的异步状态实现，不阻塞 UI 线程，不使用忙等待。
- 停止流程先进入“停止中”，解除暂停等待，再触发取消。
- 上传与签名补传任务的取消状态由 Go 端的 `atomic.Bool` 管理，前端不得只修改本地状态而忽略后端取消。

## 7. HTTP、认证与官方更新

- 服务地址通过 `api.configure` 配置，并校验为 HTTP/HTTPS 绝对地址。
- 公共请求头、组织 ID、时区和登录加密方式是服务端契约的一部分，修改前必须用真实接口验证。
- 令牌只保存在进程内存和本地缓存中，不提交到仓库，不写入普通错误信息。
- 官方更新由 `github.com/egoist/mygo/plugins/updater` 驱动，并通过 `updater_source.go` 注册自定义 `mygo.UpdateSource`，检查与下载依次尝试 `gh-proxy.com`、`ghproxy.net` 和 GitHub 直连（单线路响应头超时 3 秒）；公钥配置在 `mygo.config.ts` 的 `updates.publicKey`，私钥 `mygo-update.key` 仅保留在本地 `%APPDATA%\mygo\update-keys\` 或 CI Secrets 中，绝不提交到 Git。
- 每次发版需同步更新 `mygo/package.json` 版本号与 `mygo/CHANGELOG.md` 对应章节。

## 8. 本地数据与安全

应用数据位于：

```text
%LOCALAPPDATA%\ZHKY\
├─ settings.json
├─ history.json
├─ credentials.dat
├─ log.txt
└─ LocalCache\
```

- 历史任务最多保存 100 条。
- 密码必须通过 Windows DPAPI `CurrentUser` 加密，禁止改为明文 JSON。
- DPAPI 熵字符串 `ZHKY.LoginPassword.v1` 属于数据格式的一部分，修改会导致旧凭据无法解密。
- 本地配置损坏时应返回安全默认值，不能阻止应用启动。

## 9. 验证要求

每次修改至少执行：

```powershell
cd mygo
npm run build:web
go test ./...
go vet ./...
npm run mygo:build

cd ..
git diff -w --check
```

## 10. Git 与发布约定

- 提交前确认 `git status -sb` 和 `git diff -w`，不要混入无关文件。
- 不提交 `node_modules/`、`dist/`、`build/`、本地日志、凭据或更新私钥。
