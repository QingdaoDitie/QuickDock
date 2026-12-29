# tests 目录说明

对应清单 A04（窗口回归）与 A05（脚本清单）。**不要整目录批量执行**：每个脚本的前置条件和副作用不同，先看下表再运行。单元测试由 `pnpm test` 运行，窗口回归由运行器按显式清单运行，其余脚本按各自条件手动运行。

| 入口 | 命令 | 说明 |
|---|---|---|
| 单元测试 | `pnpm test` | `tests/*.test.ts`，无需构建、桌面和网络 |
| 窗口回归 | `pnpm test:window`、`pnpm test:window --only editor-close`、`pnpm test:window --list` | 运行器 `scripts/test-window.mjs`，只跑下方清单内的脚本 |
| 桌面探测 | `pnpm test:window:probe` | `tests/helpers/desktop-probe.cjs`，退出 0 有桌面，退出 3 没有 |
| 单个脚本 | `pnpm exec electron tests/<名称>.cjs` | 直接运行下表中的手动脚本 |

## 文件清单

「外部进程」不含 Electron 自身。「真实配置」指用户正在使用的配置目录、注册表和系统快捷键。清单编号为该脚本涉及的验收项，自动化只覆盖其中一部分，实机按键和系统操作仍需人工验证。

| 文件 | 用途 | 前置条件 | 外部进程 | 真实配置 / 注册表 / 快捷键 | 清理方式 | 清单编号 |
|---|---|---|---|---|---|---|
| `editor-close.cjs` | 脏草稿下的关闭与退出保护：输入框内 Esc 不关闭编辑器，无效目标只提示，标题栏关闭与 `app.quit` 各确认一次，F5、Ctrl+R、Ctrl+Shift+R 和程序 reload 不丢草稿，还原后直接关闭，选放弃才关闭 | `pnpm build`、桌面会话；不联网 | 无 | 否。三项路径指向临时目录，确认框用替身 | 不清理，临时目录 `qd-editor-*` 残留 | A04、B01/B03/B07/B10 |
| `quit-guard.cjs` | B04/C01/C03/C04/C05/C06 退出保护场景：脏标记延迟送达时关闭与退出仍确认、取消退出不残留判定、保存中退出被阻止、工具排序写入期间退出等待完成，以及安装放弃授权绑定草稿令牌（干净→脏、脏 A→脏 B 含消息延迟、核对后关闭前最后一刻改稿、重开编辑器不复用旧授权、未变化草稿一次确认走完整退出链路；更新器与 `electron-updater` 加载用替身，`quitAndInstall` 只调 `app.quit()`）。父进程为每个场景再启动一个自身子进程 | `pnpm build`、桌面会话；不联网；`write` 场景用开发环境变量 `QD_WRITE_PAUSE`；`grant` 场景临时将 `app.isPackaged` 与 `process.execPath` 指向临时目录内的假安装标记 | 无外部程序、不启动真实安装器（仅自身的 Electron 子进程与假 `quitAndInstall`） | 否。`globalShortcut` 不使用；确认框用替身；用户数据目录固定在临时目录 | 子进程退出后临时目录 `qd-test-*` 可能残留 | B04、C01、C03、C04、C05、C06 |
| `editor-save.cjs` | P01–P04、B05 编辑器保存行为：未保存标记出现/还原/失败保留，Ctrl+S 保存并继续编辑、输入法组词与保存中忽略重复 Ctrl+S、校验失败聚焦目标输入框、撤销删除与排序、保存期间继续修改不丢草稿，以及提交 A 后继续编辑 B 时搜索基线显示 A、编辑器保留未保存的 B | `pnpm build`、桌面会话；不联网 | 无 | 否。确认框与对话框替身 | 结束时主动删 `h.base` | P01–P04、B05 |
| `editor-tools.cjs` | P05/P06/P07/P12/P15/P39/P40/P41/P45/P60：导入差异预览与取消/应用、失效入口重定位、筛选范围批量工具操作与撤销、默认播放器测试、重复入口检测、路径前缀替换、扫描排除计数、跟随系统明暗、首次引导、诊断分类预览与导出 | `pnpm build`、桌面会话；不联网 | 无 | 否。对话框替身，不写真实文件（导出对话框替身指向临时目录） | `h.finish()` 尽力删除临时目录，Windows 句柄未释放时可能残留 `qd-test-*` | P05–P07、P12、P15、P39–P41、P45、P60 |
| `ipc-contract.cjs` | M02 IPC 契约：全部 `invoke` 通道接收非法类型/超长/伪造字段输入时返回结构化错误，跨窗口角色调用被拒，配置修订号与剪贴板不被污染 | `pnpm build`、桌面会话；不联网 | 无 | 否。`clipboard.writeText` 与对话框替换为替身，记录写入而不改真实剪贴板 | `h.finish()` 尽力删除临时目录 | M01、M02 |
| `search-editor.cjs` | P08/P29/P30/P34/P35 搜索及保存后基线：中文、全拼、首字母（含多音字）、别名命中，同名来源与路径尾部，标签芯片与 `#标签` 语法，复制/目录/编辑快捷操作与返回原搜索位置，独立搜索热键录制、冲突探测、保存注册与清除注销；改名/新增/标签/工具启停/删除保存后搜索刷新、结果 ID 与路径核对、`savedPrefs` 原值基线刷新、保存失败/冲突不刷新、未保存导入不改基线 | `pnpm build`、桌面会话；不联网 | 无（`shell.showItemInFolder` 与 `qd:launch`/`qd:tool` 启动 IPC 用替身，不打开资源管理器、不启动真实程序） | **是（短暂）**。真实注册 `CommandOrControl+Alt+F11` 等冷门组合键，结束时注销；剪贴板写入用替身；导入对话框指向临时 JSON | `h.finish()` 尽力删除临时目录，结束时注销快捷键 | P05、P08、P29、P30、P34、P35 |
| `dock-tiles.cjs` | P13/P25/P38/P45/P52/P53 Dock：入口右键菜单五项、锁定布局确认、组件排序与紧凑、组件独立重试、常显标签/更大点击区/明显悬停、深浅与跟随系统切换；编辑器未开与已开两种移除路径 | `pnpm build`、桌面会话；不联网 | 无（`shell.showItemInFolder` 用替身） | 会创建临时托盘图标；剪贴板写入用替身；不注册全局快捷键 | `h.finish()` 尽力删除临时目录并注销可能残留的全局快捷键 | P13、P25、P38、P45、P52、P53 |
| `toast-recycle.cjs` | F07 提示窗生命周期：3 秒隐藏、闲置回收窗口销毁、连续提示复用同一窗口且旧定时器不误关新提示、回收后再次提示可重建（用 `QD_TOAST_IDLE_MS=1500` 缩短等待） | `pnpm build`、桌面会话；不联网 | 无 | 否 | `h.finish()` 尽力删除临时目录 | F07 |
| `widgets-channel.cjs` | 首次启动插件全关、隐藏时停止推送与重试、重显补发、独立刷新。操作插件管理页验证预览、位置、GPU 开关、额度偏好、隐藏工具箱和全部关闭 | `pnpm build`、桌面会话；不联网 | 设备插件开启时主进程可能短暂启动 `out/native/DockMedia.exe`（随退出结束） | 创建临时托盘图标；不注册全局快捷键 | `h.finish()` 尽力删除临时目录 | E01、E05、E06、P13 |
| `plugin-layout.cjs` | 旧布局迁移、跨应用区移动、SQLite 持久化、保存冲突、权限、草稿保护与布局锁定 | `pnpm build`、桌面会话；不联网 | 设备插件可能启动 `DockMedia.exe` | 临时托盘图标 | `h.finish()` 尽力删除临时目录 | 插件布局 |
| `settings-layout.cjs` | 模拟额度数据验证刷新按钮间距、音乐图标、设置页插件拖放、键盘调整与保存 | `pnpm build`、桌面会话，不联网 | 无 | 临时托盘图标 | `h.finish()` 尽力删除临时目录 | 设置布局 |
| `extension-ui.cjs` | 从临时目录加载清单，使用模拟响应验证外部插件按钮、刷新、纯文本渲染、天气移除和偏好保存 | `pnpm build`、桌面会话，不联网 | 无 | 打开目录使用替身 | `h.finish()` 尽力删除临时目录 | 外部插件 |
| `packaged-plugins.cjs` | 加载打包的 ASAR，在同一临时配置中移除天气、安装并启用示例、重启、恢复天气 | 参数为打包后的 `win-unpacked` 路径，需要桌面，不联网 | 自身 Electron 子进程 | 临时托盘图标 | 尽力清理临时目录 | 成品插件 |
| `hotzone-window.cjs` | 模拟指针和前台窗口状态，检查设置窗口打开时边缘唤出、收起、全屏抑制及宽高保存 | `pnpm build`、Windows 桌面会话，不联网 | 无 | 临时托盘图标，不移动真实鼠标 | `h.finish()` 尽力删除临时目录 | 顶部热区 |
| `shortcut-conflicts.cjs` | P09/P24/P35 全局快捷键：外部占用与内部冲突即时提示、唤出键失败回退上次有效绑定；单入口热键冲突提示、删除入口或取消绑定后释放；独立搜索热键打开搜索而不唤出 Dock | `pnpm build`、桌面会话；不联网 | 无 | **是（短暂）**。包装并真实调用 `globalShortcut.register/unregister`，使用 `Ctrl+Alt+F12`、`Ctrl+Shift+F12` 等组合；退出前 `unregisterAll` | `h.finish()` 尽力删除临时目录，退出前注销本进程全部全局快捷键 | P09、P24、P35 |
| `drag.cjs` | 用调试协议模拟把一个真实 `.lnk` 拖到 Dock，断言只保存一条且目标、类型正确 | `pnpm build`、桌面会话；不联网 | 无（组件全关） | 否。`--preview` 显示 Dock 直到退出 | 不清理，`QuickDock-drop-*` 残留 | K01、K02 |
| `icon.cjs` | 三个受控快捷方式（系统图标、自带图标、失效目标）的图标尺寸与状态。设置 `QUICKDOCK_TEST_LINK` 可追加一个真实快捷方式并输出预览图 | `pnpm build`、桌面会话；不联网 | 无 | 追加的真实快捷方式只读取图标 | 不清理，`QuickDock-icon-*` 残留 | K08、K10 |
| `tool-icons.cjs` | 未启用工具也显示图标，扫描新增工具默认不勾选，图标缓存写入配置目录，改快捷方式图标后重新扫描生效且未保存 | `pnpm build`、桌面会话；不联网；`--local` 需本机旧版目录 | 无 | `--local` 只读真实 `%APPDATA%\QuickDock\electron-v1` 的工具列表，否则否 | 不清理，`QuickDock-tool-icons-*` 残留，含截图 | K07、K10 |
| `clean.cjs` | 全新安装为空配置；导入旧版的预览与样本一致，预览不改偏好、不写样本 | `pnpm build`、桌面会话；不联网；默认用合成样本，`--local` 需本机旧版目录 | 无 | `--local` 把真实旧版的 sqlite、imported-dock、icons 复制到临时目录，源目录只读；否则否 | 不清理，`qd-clean-*` 残留 | D05、A06 |
| `launch.cjs` | 工具启动：禁用项返回 NOT_FOUND，缺失项返回 LAUNCH，中文带空格路径可用，工作目录为工具所在目录 | `pnpm build`、桌面会话、.NET Framework 4 的 `csc.exe`；不联网 | `csc.exe` 编译探针；应用启动探针，它写一个文本文件后自行退出 | 否 | 不清理，`QuickDock-launch-*` 残留 | K03 |
| `smoke.cjs` | 用本机迁移样本跑完整界面：五个面板、窗口按钮、工具拖动、搜索计数、编辑器档位、图标超分、扫描与重扫、自定义图标、Dock 按钮开关。`--xiaomi` 只验证小米七天预报 | `pnpm build`、桌面会话、网络、本机样本 `%APPDATA%\QuickDock\electron-v1`（至少 2 个入口、2 个启用工具、四个组件开启） | `DockMedia.exe`（媒体与 GPU 桥）；本机装有 Codex 时启动其 app-server 读取额度 | 样本只读复制到临时目录；读取 `%LOCALAPPDATA%\QuickDock\claude-quota.json`；请求天气与城市搜索，样本开启在线歌词时请求 LRCLIB；样本设置了唤出快捷键时会真实注册；音乐面板用注入数据，不控制真实播放器 | 不清理，`QuickDock-smoke-*` 残留，含截图；65 秒看门狗退出码 2 | A04、K06–K08、L 组手动回归 |
| `release.cjs` | 从成品加载更新模块：核对 `app-update.yml` 指向 GitHub，线上 `latest.yml` 可读 | 先运行 `pnpm installer:win` 或 `pnpm pack:win`；网络；不加载主进程 | 无 | 否。userData、sessionData 指向临时目录，只读访问 GitHub，不下载 | 不清理，`qd-update-*` 残留 | N01 |
| `core.test.ts` | 配置校验、坏文件恢复、SQLite 迁移与修订号、写入中断回滚、损坏库拒绝覆盖、并发保存、工具合并、唤出状态机、额度周期、Win32 输入查询 | `pnpm test` | 无 | 否。临时目录 `qd-unit-*`，Win32 查询只读 | `finally` 中删除 | D02–D04、K07、J04、L09 |
| `store-recovery.test.ts` | 数据库 v1 升级到 v2 并保留副本；写入各阶段被强杀后重启只见完整版本；故障点给出具体阶段且不改内存与磁盘；库缺失时备份优先；并发修订号只有一次成功 | `pnpm test` | Node 子进程：`node --import tsx tests/helpers/crash-save.ts` 在提交阶段自杀 | 否。临时目录 `qd-recovery-*` | `finally` 尽力删除，Windows 句柄延迟释放时可能残留 | D01–D04 |
| `closePolicy.test.ts` | 退出判定表、放弃授权只用一次、写状态在成功和异常后都释放、快捷键结构校验与冲突、入口别名和标签清洗、新增设置的默认值、JSON 往返保留新字段 | `pnpm test` | 无 | 否 | 无需 | 退出判定表、C02、C05、P09、P30 |
| `diagnostics.test.ts` | 诊断脱敏（路径、网址、邮箱、IP）、禁用字段省略、事件名校验、环形缓冲上限、日志轮换、文件不可写时降级、导出不含敏感标记 | `pnpm test` | 无 | 否。临时目录 `qd-diag-*`，只用合成数据 | 日志文件由 `clear()` 清空，目录残留 | M03、M04、P15 |
| `draftTools.test.ts` | 草稿差异预览、批量替换路径前缀、重复入口分组、重定位入口、撤销历史、歌词偏移、扫描排除规则、暂停唤出状态、组件名称 | `pnpm test` | 无 | 否 | 无需 | P04–P06、P17、P39–P41、P57 |
| `updates.test.ts` | 安装确认只授权一次退出、重复安装请求忽略、取消/启动失败/被阻止后复位为 ready、安装后未退出时授权过期、检查与下载失败提示、免安装版只返回状态 | `pnpm test` | 无（更新器全部用替身） | 否 | 无需 | C03、C04、C07、C08 |
| `hotzone-pause.test.ts` | 临时暂停热区唤出：暂停期间生效、到期自动恢复并通知、延长暂停不被旧定时器提前结束、手动恢复幂等 | `pnpm test` | 无 | 否（仅内存定时器） | 测试结束 `dispose()` 清理定时器 | P17 |
| `search.test.ts` | 搜索匹配与排序：中文、全拼、首字母（替身拼音）、别名、标签、路径、同名来源、结果上限 | `pnpm test` | 无 | 否 | 无需 | K09、P08、P29、P30 |
| `widgets.test.ts` | 组件采样与推送：全关时不重发、数值变化才发、桥调用次数、天气重试、在线歌词默认关闭与切歌中止、播放器路径检查 | `pnpm test` | 无 | 否。桥、定时器、网络全部是替身，不访问本机 | 无需 | E05、E06、I01、L06、P12、P13 |
| `iconPixels.test.ts` | 图标超分保留透明区域、ICO 选择最大 PNG 帧、超分开关 | `pnpm test` | 无 | 否 | 无需 | K08 |
| `lyrics.test.ts` | LRC 解析、本地歌词匹配、拒绝曲名中的路径 | `pnpm test` | 无 | 否。临时目录 `QuickDock-LRC-*`，不请求在线歌词 | 不清理 | L06 |
| `notifications.test.ts` | 天气预警与降雨变化去重；拖动停留唤出 | `pnpm test` | 无 | 否 | 无需 | L04、J04 |
| `preferences.test.ts` | 偏好档位与原值、整套主题对比度、小米天气解析 | `pnpm test` | 无 | 否 | 无需 | K11、L01 |
| `refreshChecks.test.ts` | 入口检查结果合并发送，慢目标不阻塞首批，过期结果丢弃 | `pnpm test` | 无 | 否 | 无需 | E03、E04 |
| `shellIcon.test.ts` | Windows 外壳读取 notepad 图标像素，缺失文件回退 | `pnpm test`，仅 Windows | 无 | 否。只调用系统外壳接口读图标 | 无需 | K08、K10 |
| `tool-cache.test.ts` | 工具图标缓存并发合并、跨启动复用、刷新与失败重试 | `pnpm test` | 无 | 否。临时目录 `qd-cache-*` | 不清理 | K10 |
| `extension-manifest.test.ts` | 内置清单单次种子化与删除不补回、外部插件文件安装/移除、URL 与原型链安全边界、声明式请求启停与纯文本渲染 | `pnpm test` | 替身 `fetch`，不联网 | 否。临时目录 `qd-plugins-*` | `finally` 中删除 | 插件文件与声明式运行时 |
| `plugin-storage.test.ts` | 删除天气或更新外部插件清单后 SQLite 配置仍可读取与保存，清理缺席插件偏好和布局 | `pnpm test` | 无 | 否。临时目录 `qd-upgrade-*` | `finally` 中删除 | 插件配置兼容 |

辅助文件：

| 文件 | 用途 | 清理方式 | 清单编号 |
|---|---|---|---|
| `helpers/harness.cjs` | 窗口测试共用启动器，见下节 | `finish()` 尽力删除临时目录，`keep: true` 时保留并打印 | A04 |
| `helpers/desktop-probe.cjs` | 桌面探测：隐藏窗口加载 `data:` 页面，10 秒内完成退出 0，出错或超时退出 3。不加载主进程，不联网 | 运行器传入 `QUICKDOCK_PROBE_DIR` 并在退出后删除；直接运行时尽力删除，可能残留 `qd-probe-*` | A04 |
| `profile.cjs` | 只读读取配置目录：有 `quickdock.sqlite` 时读数据库，否则读 `config.json`，返回 `items` 与 `Settings` | 无需 | D05 |
| `helpers/crash-save.ts` | 故障注入子进程：加载配置后保存，在指定的提交阶段（backup、write、commit）自杀。由 `store-recovery.test.ts` 调用，不单独运行 | 调用方删除临时目录 | D01 |

## 窗口回归运行器

`scripts/test-window.mjs` 是纯 Node 脚本，按下面的显式清单顺序执行，每个脚本一个独立 Electron 进程，不扫描目录。清单缺失的文件记为「缺失」并跳过：

```
tests/editor-close.cjs      tests/quit-guard.cjs       tests/editor-save.cjs
tests/ipc-contract.cjs      tests/search-editor.cjs    tests/dock-tiles.cjs
tests/editor-tools.cjs      tests/toast-recycle.cjs    tests/widgets-channel.cjs
tests/plugin-layout.cjs     tests/shortcut-conflicts.cjs
```

```powershell
pnpm test:window                       # 全部清单，单项超时 120 秒
pnpm test:window --only editor-close   # 名称子串筛选，逗号分隔
pnpm test:window --list                # 只列出清单与文件是否存在
pnpm test:window --timeout 180000      # 单项超时毫秒数
```

流程：先要求 `out/main/index.js` 存在（否则提示「请先运行 pnpm build」，退出 1），再运行桌面探测，然后逐个运行测试。超时会用 `taskkill /T /F` 结束整棵进程树。输出中的临时目录、用户目录和仓库目录会替换为 `%TEMP%`、`%USERPROFILE%`、`<repo>`、`<app>`，失败时追加该测试输出的最后 40 行。

```
桌面探测 … 可用
运行 tests/editor-close.cjs … 通过，1761 ms
| 测试                   | 结果 | 耗时    | 首个错误行 |
|------------------------|------|---------|------------|
| tests/editor-close.cjs | 通过 | 1761 ms | —          |
通过 1 · 失败 0 · 受阻 0 · 缺失 0
```

退出码：`0` 全部通过（缺失文件忽略），`1` 有失败、参数错误或桌面探测失败，`3` 无交互桌面，此时所有窗口测试记为「受阻」并打印「受阻：无交互桌面」。`smoke.cjs` 依赖本机样本和网络，不在清单内；`launch.cjs` 需要 csc；`release.cjs` 需要打包产物。这三项按上表手动运行。

新增窗口测试时：用 `harness.cjs` 启动，在 `scripts/test-window.mjs` 顶部的 `TESTS` 登记，并在上面的清单表加一行。

## harness.cjs

在 `require('../../out/main/index.js')` 之前调用 `launch(options)`，它把 appData、userData、sessionData 指向同一临时根目录，配置位于 `<临时根>/profile`。

- `options.config`：作为 `Settings` 合并进隔离的 `config.json`，例如 `{ weather: false, tools: [] }`；入口默认为空。
- `options.dialogs`：额外的对话框替身。`showMessageBoxSync` 和 `showMessageBox` 默认替换，调用次数与内容记录在 `prompts`（`count`、`answer`、`last`），`answer` 是确认框返回的按钮序号。
- `options.delayIpc`：`{ 'qd:save': 1000 }` 形式，让指定 IPC 通道延迟，用于复现竞态。
- `options.argv`：传给主进程的参数，默认 `['--manage']`。`options.deadline`：看门狗毫秒数，默认 90000，到时打印当前窗口并以退出码 2 结束。`options.keep`：保留临时目录。
- 返回：`win(role)`、`editor()` 与 `dock()`（显式等待窗口可见且加载完成）、`js()`、`type()`、`click()`、`text()`、`key()`、`until(read, label, timeout)`、`describe()`、`readProfile()`、`deadline()`、`run(body)`、`finish(error)`。

`until()` 每 40 毫秒轮询一次，默认 8 秒。超时错误写明阶段和当前窗口角色，例如「等待超时：编辑器窗口可见且加载完成；当前窗口：dock, editor(hidden)」。`finish()` 先清理再以 0 或 1 退出，必须在 `run()` 结束时调用，否则进程不会退出。

## 所有窗口脚本的共同副作用

路径隔离不能隔离下列内容，运行前确认本机状态：

- 加载主进程的脚本都会创建真实的系统托盘图标，并申请单实例锁（按临时 userData 区分，不影响正在运行的 QuickDock）。
- 偏好里的唤出快捷键、搜索快捷键和入口自身的快捷键非空时才注册全局快捷键。默认均为空，但 `search-editor.cjs`、`shortcut-conflicts.cjs` 会在测试中真实注册冷门组合键（`Ctrl+Alt+F11/F12`、`Ctrl+Shift+F11/F12` 等）并在结束时注销。若测试中途被强杀，这些注册会随 Electron 进程退出由系统释放。
- 新窗口测试中剪贴板写入、`shell.showItemInFolder` 和文件对话框均替换为替身，不会改写你的真实剪贴板或弹出资源管理器窗口。
- 诊断日志写在 `<userData>/logs/main.log`，测试中位于临时目录内。
- Dock 可见且设备或音乐组件开启时，主进程会启动 `out/native/DockMedia.exe`，退出时随之结束。音乐组件只读取系统媒体会话。
- 主动清理临时目录的有 `core.test.ts`、`store-recovery.test.ts` 和调用 `h.finish()` 的新窗口测试（句柄延迟释放时仍可能残留），以及 `quit-guard.cjs` 的部分场景；其余脚本不清理，可以手动删除 `%TEMP%` 下 `qd-*`、`QuickDock-*` 开头的目录。
- 截图和日志里可能出现本机路径，分享前先检查。

## CI

`.github/workflows/ci.yml`：`check` 任务在每次推送和 PR 运行 `pnpm typecheck`、`pnpm test`、`pnpm build`，失败阻止合并；`window` 任务随后运行 `pnpm test:window`，退出 3 标为「受阻：无交互桌面」而不失败；`package` 任务只在推送 `main` 和手动触发时运行 `pnpm installer:win`，输出 `dist/<版本>/size-report.json` 并上传安装包、blockmap、`latest.yml`，保留 14 天，不发布。
