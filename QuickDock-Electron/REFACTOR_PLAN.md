# QuickDock 重构执行手册 · Windows

## 01　执行方式

只在 QuickDock-Electron 内修改，先读 PROGRESS.md。本文保留移植要求和任务分工。执行范围包括编码、类型检查、编译和本地打包。单模型顺序 T00 → T01 → T02 到 T06 → T09 → T08 → T07 → T10 → T11。

多人协作先冻结共享类型，再分别处理配置、启动、系统交互和界面。只有集成人修改清单、锁文件、共享类型和主入口。各人交接时列出文件、接口变更、编译结果和剩余限制。不要重复初始化。
## 02　环境和边界

从仓库根目录运行。此后所有路径相对 QuickDock-Electron。

```powershell
git status --short --branch
Set-Location .\QuickDock-Electron
node -v
pnpm -v
Get-Content -Raw -Encoding utf8 package.json
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
```

- 编写时 Node 24.14、pnpm 10.33.0。已有 Electron 44.7、electron-vite 6、Vue 3.5、TS 5.9、@lucide/vue。现有 dev、typecheck、build、start；build 只编译。App.vue 按窗口角色加载视图。不要重复初始化、升级全套依赖或创建嵌套仓库。
- 只在本目录实现。初始化文件可能尚未跟踪，用 git status -uall 核对。不要清空未跟踪文件、重置工作区、改 ../QuickDock、改根 .gitignore 或 push。多工作树需要共同的本地源码快照，未具备时用同目录文件分工。禁止提交 node_modules、out、dist、配置和日志。
- 首版主屏顶部、10 个入口、四种类型、中文 UI。修复旧版已知问题。先保证 Windows 可用，预留 Mac 适配接口。真实图标、拖拽、多屏独立唤出、插件、同步、Rust、手机端不进首版。无需求不引入 Pinia、Tailwind、数据库或后台服务。


| 阅读文件（相对 ../QuickDock） | 用途 | 工单 |
|---|---|---|
| Models/AppConfig.cs、Models/DockItem.cs | 字段、标签、首字、提示 | T01 |
| Services/ConfigStore.cs | 恢复和写入 | T02 |
| Services/Launcher.cs | 校验、参数、启动 | T03 |
| Views/DockController.cs | 时间线、驻留、离开与冷却 | T04 |
| Services/NativeMethods.cs、app.manifest | 按键、通知状态、DPI | T05 |
| Views/DockWindow.xaml 和同名 .xaml.cs | 穿透、动画、定位 | T06、T08 |
| Views/EditorWindow.xaml 和同名 .xaml.cs | 草稿、选择、排序、保存 | T09 |
| App.xaml.cs、Views/ToastWindow.xaml、Views/ToastWindow.xaml.cs、Views/TrayIconFactory.cs | 生命周期、托盘、提示 | T06、T10 |

## 03　模块边界

目录以当前 src 为准。主要实现位置见 PROGRESS.md。

Vue → window.quickDock → preload → ipcMain → 服务 → 系统。shared 不导入 Vue、Electron、Node。主进程唯一持有已提交数据与窗口引用。视图只持有快照、动画和草稿。

保留单 HTML，通过 #dock、#editor、#toast 分流。开发用本地 Vite URL 加 hash，生产用本地文件 URL 加 hash。角色由主进程登记，不能信任页面自行声明的 hash。preload 保持沙箱，构建后不得 require 没打包的本地模块。

## 04　冻结共享契约

T01 按以下 TypeScript 落盘并导出。改契约由集成人同步调用端和本文。

```ts
type EntryType = 'App' | 'Folder' | 'Url' | 'Command'
type Item = {
  id: string
  type: EntryType
  name: string
  target: string
  arguments: string
  workingDirectory: string
}
type Check = { state: 'ok' | 'missing' | 'unknown'; message: string }
type Snapshot = {
  revision: number
  items: Item[]
  checks: Record<string, Check>
  warning?: string
}
type FailureCode = 'INVALID' | 'CONFLICT' | 'IO' | 'DENIED' | 'LAUNCH' | 'NOT_FOUND'
type Result<T> = { ok: true; value: T } |
  { ok: false; code: FailureCode; message: string }
type EditorMode = 'add' | 'manage'
type Picker = 'app' | 'folder' | 'workingDirectory'
type DockMotion = { visible: boolean; token: number }
type Unsubscribe = () => void

interface QuickDockAPI {
  snapshot(): Promise<Result<Snapshot>>
  save(input: { revision: number; items: Item[] }): Promise<Result<Snapshot>>
  launch(id: string): Promise<Result<null>>
  edit(mode: EditorMode): Promise<Result<null>>
  pick(kind: Picker): Promise<Result<string | null>>
  check(item: Item): Promise<Result<Check>>
  editorMode(): Promise<Result<EditorMode>>
  closeEditor(): Promise<Result<null>>
  onSnapshot(fn: (s: Snapshot) => void): Unsubscribe
  onMotion(fn: (m: DockMotion) => void): Unsubscribe
  onToast(fn: (text: string) => void): Unsubscribe
  onEditorMode(fn: (mode: EditorMode) => void): Unsubscribe
  ready(): void
}
```

请求名为 qd: 加方法名。推送事件 qd:snapshotChanged、qd:motion、qd:toast、qd:editorModeChanged，握手 qd:ready。revision 从 0 起，仅落盘成功加 1。检查状态变化不加版本。异步回包必须匹配 revision、id、目标与最新请求序号。拒绝非法调用返回结构化错误，不返回堆栈。

| 角色 | 可调用 | 可接收 |
|---|---|---|
| dock | ready、snapshot、launch、edit | snapshotChanged、motion |
| editor | ready、snapshot、editorMode、save、pick、check、closeEditor | editorModeChanged |
| toast | ready | toast |

旧文件 %APPDATA%\QuickDock\config.json 和 config.json.bak。新文件 app.getPath('userData') 下的 electron-v1/config.json。刻意多一层以免 Windows 忽略大小写覆盖原数据。沿用旧磁盘字段大小写，只在 codec 转换为小驼峰。不存 checks、revision、Initial、TipText、IsMissing。

```json
{
  "Version": 1,
  "items": [
    {
      "Id": "a100",
      "Type": "Url",
      "Name": "示例",
      "Target": "https://example.com/",
      "Arguments": "",
      "WorkingDirectory": ""
    }
  ]
}
```

新主文件和新备份都不存在时才尝试旧配置。有效空数组代表主动清空。迁移只复制，不自动执行入口。

## 05　工单 T00～T05 · 基础服务


### T00　编译基线 · 集成人 · 无依赖

保留当前工具链，在 tsconfig.renderer.json 中单独限制渲染进程类型。typecheck 覆盖主进程与页面，build 生成三个入口。

### T01　领域模型和接口 · 集成人 · 依赖 T00

**拥有** src/shared/*、src/main/platform/ports.ts、src/main/ports.ts、src/renderer/src/env.d.ts。

1. 实现 04 的类型、频道、MAX_ITEMS=10、尺寸和 140ms 动画常量。声明只读 Window.quickDock。旧 runtime 在演示页面被替换时同步删除。
2. 实现 normalizeItem、validateDraft、displayName、initial、tipText。名称、目标、工作目录去首尾空白，保留参数内部引号和空格。0～10 项，ID 唯一非空，四个文本字段必须为字符串，禁止空目标、未知枚举和 NUL。新增时 crypto.randomUUID()，编辑不改 ID。检查 ID 作为字典键的安全性。
3. 名称空时网址用 host，文件夹去尾分隔符后取目录名，程序取无最后扩展名的文件名。首字用 Intl.Segmenter 按字素切分，空值问号。提示合并名称、路径、异常原因。
4. 以实际模块导出为准。系统检测由 platform/windows.ts 封装，鼠标位置由 Electron screen 提供。


### T02　配置、迁移与恢复 · 数据 Agent · 依赖 T01

**拥有** src/main/config/*。

1. codec 提供 decode 和 encode。ConfigStore 通过构造参数接收目录与旧配置路径。current 返回快照副本，load 返回初始快照，save 返回异步 Result。
2. 接受 Version=1 和 items 数组。缺版本、未来版本、{}、null、items:null、非法 JSON、超限、重复 ID 不静默清空或截断。旧数据缺可选文本可补空串，缺 ID 可生成并提示。无法启动的旧条目保留、标错，允许修复。未来版本进入只读保护，不能用低版本备份覆盖它。
3. 读取新主→新备份→仅首次尝试旧主和旧备份→确认全不存在才返回空。区分 ENOENT 与 EACCES。主损坏但备份有效时，先留独立带时间戳损坏副本，再从备份重建主文件。不能让坏主轮换掉好备份。恢复写失败仍展示备份和警告。无有效候选则保护原文件、拒绝覆盖，仍能从托盘打开目录。
4. 保存使用串行队列。进入队列后重新比较 revision。校验→同目录独占临时文件→写完 sync、关闭→回读验证→确认旧主有效才生成备份临时文件并替换 .bak→rename 替换主文件。不能先删主文件。替换失败清理本次临时文件并返回 IO，不改内存或版本。一次失败不能卡死队列。首次落盘无旧主时跳过备份轮换。
5. 导入成功写入新目录，不修改源文件。新配置主动保存空数组后重启不能重新导入。损坏恢复、导入和普通保存共享写入原语，使用不同备份策略。


### T03　校验与启动 · 启动 Agent · 依赖 T01

**拥有** src/main/launch/*。

1. launch.ts 提供 check(item) 和 launch(item)。主进程按 ID 从已提交数据取 Item。
2. Windows 对目标与工作目录展开 %VAR%，变量名忽略大小写。未知变量明确报错。带目录的相对路径以有效工作目录为基准，无基准提示填绝对路径。纯程序名从可信系统目录与 PATH 按 PATHEXT 查找，跳过空目录，找不到标 missing。工作目录无效不静默忽略。
3. Url 仅允许可解析、host 非空的 http/https，调用 shell.openExternal。Folder 确认目录后用 shell.openPath，返回非空错误字符串也算失败。App/Command 用绝对可执行路径、参数数组、shell:false、可选 cwd，等 spawn 或 error 再回复。成功后子进程可独立运行。无额外参数的 .lnk 可交给 openPath；不支持的脚本要明确提示。
4. Windows 使用 windowsVerbatimArguments 传递原始参数，单独引用可执行路径，不按空格拆分，不自动套 shell。
5. 列表检查并发最多 3，单项约 1.5 秒后显示 unknown。超时不代表底层 I/O 已取消，要限制真实在途请求并合并重复检查。缓存键含类型、目标、工作目录，默认 30 秒。点击时重查该项，不等待全表。


### T04　鼠标状态机 · 交互 Agent · 依赖 T01

**拥有** src/main/dock/machine.ts、geometry.ts。

1. 纯函数 step(state,sample) 返回 {state,effect}，effect 为 show/hide/none。sample 包含单调毫秒时间、点位、inHotZone、inDock、leftDown、blocked、suspended。提供 forceHide。纯函数不读真实时钟或设置 timer。
2. 坐标全部用 DIP。主屏 workArea 顶部中心左右各 110、高 4，含边界。宽 min(600,可用宽)、高 80，水平居中，命中高 64，阴影不算。允许负原点；不能再乘 scaleFactor。
3. 初始未武装。首次离开热区才武装并从离开时计 400ms 冷却。冷却结束进入热区才计驻留。离开热区、左键按下、全屏、锁屏、暂停都清空驻留与采样。恢复不可沿用旧时间。
4. 驻留至少 150ms，取最近一个距当前至少 100ms 的参考点，参考点及其后样本到当前点距离平方必须都 ≤225，防来回快速移动误判。仅保留最近 600ms。相邻 tick 超过 600ms 就重置以防休眠误触。
5. 显示后连续离开实体栏 400ms 才收起，中途返回清除离开计时。收起后回未武装。编辑、锁屏、启动成功立即隐藏，失败保留栏并提示。


### T05　Windows 适配探针 · 平台 Agent · 依赖 T01

**拥有** src/main/platform/windows.ts、fallback.ts。

1. screen.getCursorScreenPoint 负责位置。禁止用页面 mousemove 代替全局按键，或用本窗口 isFullScreen 判断其他程序。
2. 对照 NativeMethods.cs，Windows 主进程读取 user32.GetAsyncKeyState(0x01) 的 0x8000 位和 shell32.SHQueryUserNotificationState 的 HRESULT 与输出枚举。先验证受控 Win32 绑定（可评估 koffi）在目标 Electron 下可加载，依赖由集成人添加到生产依赖并验证打包。禁止每 33ms 启动 PowerShell。接口只返回是否阻止唤出。
3. HRESULT 成功且状态 1～4 按原版阻止唤出。失败标 available=false。锁屏、解锁、休眠、恢复由 T10 使用 powerMonitor 重置。不可用时给一次提示，保留托盘手动管理和退出。非 Windows 不加载 Windows 模块。
4. 对照[微软通知状态枚举](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/ne-shellapi-query_user_notification_state)。状态 2 包括忙碌情形，不能保证覆盖所有无边框游戏。


## 06　工单 T06～T11 · 界面和集成

### T06　窗口和托盘 · 窗口 Agent · 依赖 T01

**拥有** src/main/windows/*、src/main/tray.ts。输出 createWindows(deps)、createTray(actions)，不改 index.ts。

1. factory 固定 contextIsolation=true、sandbox=true、nodeIntegration=false，沿用 preload 构建路径。禁止未授权跳转与弹窗，开发仅接受实际本地 Vite 源，生产加载本地 HTML。捕获加载失败并提供可见错误，不无限复建。
2. Dock 单例、无边框、透明、不可调整、跳过任务栏、不可聚焦、置顶、show:false。初始 setIgnoreMouseEvents(true)。ready 后才 showInactive，显示前取消穿透，收起动画结束后开启穿透再 hide。每次动画递增 token，旧定时器不能隐藏新窗口。不要每次创建窗口。参考 [BrowserWindow](https://www.electronjs.org/docs/latest/api/browser-window)。
3. Editor 普通可聚焦窗口，820×540，最小 720×460，居中。已有窗口则恢复聚焦，不覆盖草稿。首次打开靠 editorMode 拉取，已打开靠 onEditorMode 推送，单击不能加两条。编辑期暂停 Dock，关闭、崩溃或创建失败均恢复。
4. Toast 透明单例，穿透、不聚焦、不进任务栏。主屏顶部下移 74 DIP，长文本换行，3 秒隐藏；连续消息替换并重置计时器。关键错误不能因页面未加载而消失。
5. 托盘保持强引用，使用自制本地图标。菜单含添加入口、管理入口、打开配置目录、退出，双击进管理。托盘创建失败要留可见管理窗口和退出路径。
6. 提供 showDock、hideDock、openEditor、closeEditor、toast、dispose 和按角色查询 webContents 的方法。销毁后清引用。显示器改变重定位。开发与生产均核对图标路径。


### T07　IPC 和 preload · 通信 Agent · 依赖 T01

**拥有** src/main/ipc/*、src/preload/index.ts。与 T08 同波合并，移除演示 runtime。

1. registerIpc(deps) 返回清理函数，所有 handler 只注册一次。通过注入接收回调。清理时移除自己的 handler 和 ready 监听，不干扰其他模块。
2. 核对调用来自已登记窗口的当前 webContents、主 frame 和预期本地页面。拒绝未知窗口、子 frame、外部 URL、未授权角色。校验入参、ID、枚举、revision、条目数量与字段类型。参考 [Electron IPC 发送者验证](https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages)。
3. contextBridge 仅导出 04。禁止透传 ipcRenderer、任意频道、任意 shell、文件系统或事件对象。每个订阅返回移除对应包装监听器的函数。
4. 页面先注册监听再 ready。主进程按窗口维护 ready 状态，重载清空。未就绪仅保留最新快照、可见状态、消息，ready 后按角色补发。文件选择器只允许三种类型，取消返回成功且 value=null。


### T08　Dock 和提示条 · 视图 Agent · 依赖 T01、T09 的组件入口

**拥有** src/renderer/index.html、src/renderer/src 下 main.ts、App.vue、base.css、dock/*、toast/*。

1. 移除示例页，App.vue 按 hash 渲染三个组件，不引入路由库。未知 hash 只显示错误。生产 CSP 限于必要的本地资源，开发保留 HMR 连接。与 T07 同步删除演示 runtime。
2. html、body、#app 铺满透明且无滚动条，编辑器单独恢复背景与滚动。Dock 外层 80 DIP，实体高 64、圆角 14、背景 #FAFAFC、边框 #D8D9E0。每入口 40×40，水平间距 6，首字居中，错误红点，unknown 独立提示。右侧固定加号和管理图标，用现有 @lucide/vue。空态“点击右侧＋添加入口”。窄屏横向滚动，操作区不挤掉。
3. transform: translateY(-90px) 至 0，140ms ease-out。初始隐藏防闪。丢弃旧 token。列表用 id 作 key，内容文本绑定。每个按钮有 title、aria-label、hover 反馈。点击期间按 ID 去重，finally 解除，主进程统一提示一次失败。
4. 挂载拉取 snapshot，晚到旧结果不能覆盖更新推送。快照更新不重新播放动画。ToastView 只显示文本、不获取配置。组件销毁清订阅。


### T09　编辑器 · 编辑 Agent · 依赖 T01

**拥有** src/renderer/src/editor/*。EditorView.vue 是无必填 props 的默认导出，内部调用 window.quickDock。

1. 左栏约 268，底部新增、删除、上移、下移。右侧名称、类型、目标及浏览、参数、工作目录及浏览、校验提示。底部数量、取消、保存。无选中禁用表单，空列表可新增。中文类型为应用、文件夹、网页、命令。
2. 从 snapshot 复制普通对象草稿，记住 baseRevision。不把 Vue Proxy 传 IPC。manage 选第一项，add 追加一个“新入口”并选中名称。满 10 仅提示。排序用 ID 保留选中，删除后选原位置或最后一项。
3. 目标、类型、工作目录变化后 250ms 防抖。每次检查关联请求序号、ID 与输入，过期结果丢弃。列表红点来自草稿当前检查，不能因复制丢失。Url 禁用浏览。App/Command 选文件、Folder 选目录。取消不改字段。
4. 保存整份草稿，定位第一个错误。空目标、非法 URL 和超限禁止保存，路径暂时离线可在提示后保留。只传白名单字段。保存中防重复提交和意外关闭，成功再 closeEditor。IO 失败保留草稿允许重试；CONFLICT 显示冲突，确认后才能放弃草稿重载。
5. 取消和关闭丢弃草稿，不改主进程。已有草稿时收到 manage 只聚焦，收到 add 追加一项。首版不自动保存。


### T10　组装和竞态处理 · 集成人 · 依赖 T02～T09

**拥有** src/main/index.ts、src/main/dock/controller.ts。接口冲突先核对冻结契约。

1. app.requestSingleInstanceLock 失败直接 quit，第二实例通知首实例打开管理。whenReady 后初始化配置与平台，创建尚未加载页面的窗口管理器，注册 IPC，再加载托盘和 Dock，最后启动控制器。关键错误可见且清理资源。
2. 唯一控制器持有约 33ms 计时器，使用 performance.now。必要时才查平台状态，空闲不查磁盘、不每帧发消息。编辑期暂停，恢复清状态。显示器变化先收起再计算，订阅 powerMonitor 锁屏/睡眠相关事件。只对 effect 变化做窗口动作。
3. 启动按 ID 查最新条目→去重→重新校验→执行→成功强制隐藏；失败仅一次 Toast。先显示缓存，再异步刷新 checks。禁止动画前等待全表。
4. 保存顺序为鉴权→验证→store.save→成功广播→编辑器主动关闭。失败不广播。不让旧检查覆盖新版本。配置警告优先于首次空态提示。托盘和 Dock 复用同一 openEditor。
5. 删除模板关闭所有窗口即退出的逻辑。常驻时只有显式退出、系统结束或不可恢复启动失败才退出。退出幂等，清理计时器、screen、powerMonitor、IPC、原生资源、托盘。不无条件吞掉未处理异常。
6. 保证生产路径不依赖 cwd，未启动任何编辑器也能打开配置目录。


### T11　Windows 本地打包 · 集成人 · 依赖 T10

使用 electron-builder 打包 x64 免安装目录。生产资源只包含构建产物、必要依赖及元数据。原生模块解包，分发时保留完整目录。不签名、不上传、不自动安装。执行 pnpm pack:win，入口为 dist/win-unpacked/QuickDock.exe。

## 07　后续选项

真实图标缓存、拖拽排序、独立 macOS 适配按需另开任务。首版不引入额外框架。

