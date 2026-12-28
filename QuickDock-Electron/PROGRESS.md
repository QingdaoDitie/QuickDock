# QuickDock 2.0.0 开发交接

## 2.0 安装与更新

安装程序在安装目录写入 QuickDock.installed。主进程在单实例锁之前分离 installed、portable、development 数据。旧 electron-v1 仅通过用户选择导入。安装页桌面图标、自启均为可选，默认关闭。更新从 QingdaoDitie/QuickDock 的稳定版获取，构建命令禁止自动发布。发布步骤见 README.md。

构建后执行 pnpm exec electron tests/clean.cjs 验证 JSON 导入，加 --local 使用旧 SQLite 的临时副本。pnpm exec electron tests/release.cjs 从成品加载更新模块，仅检查线上清单。

## 当前产品约定

- 仓库根目录保留原版 WPF，重构版在 QuickDock-Electron 下独立开发，使用 Electron、Vue 和 TypeScript。当前交付目标为 Windows x64。媒体、GPU、启动权限和屏幕交互依赖 Windows，尚无 macOS 版本。
- 主栏的音乐、工具、设置只显示居中图标，保留悬停提示和无障碍名称。天气、设备和额度继续显示数据。搜索、添加可独立隐藏。工具向下展开，扫描目录时保留已选工具、名称、图标和顺序。
- 窗口、托盘和程序文件统一使用 build/QuickDock-Mint.ico。用户可更换单个入口和工具的图标。读取快捷方式时优先使用指定资源或目标程序的图标，启动仍交给原快捷方式。
- 设置采用四套手工调整的深浅配色和分档开关。高级启动选项默认折叠。档位行显示当前参数和单位，“原值”指打开编辑器时已保存的参数。
- 小米天气支持灾害预警，两种天气来源均支持降雨变化提醒。系统媒体优先选择播放中的会话，歌词优先使用本地 LRC，联网匹配默认关闭。额度面板只展示有效数据。
- 旧版迁移、配置备份、运行环境和构建命令见 [README](README.md)。历史方案 [REFACTOR_PLAN](REFACTOR_PLAN.md) 和 [ICON_FIX_PLAN](ICON_FIX_PLAN.md) 用于追溯设计，具体行为以当前代码和回归测试为准。

## 模块分工

- 主进程 src/main 负责配置、平台输入、窗口、托盘、启动和组件服务。shared 维护数据类型，preload 暴露白名单方法，renderer/src 下的 dock、editor 分别负责快捷栏和管理窗口。
- native/Bridge.csproj 通过标准输入输出提供 Windows 媒体与 GPU 查询。electron-builder.yml 将配套文件放在 resources/native 下。

## 版本记录

- 0.2 增加第二排工具、天气、设备、音乐、额度、快速搜索、外观和交互设置、拖入和排序、配置导入导出、图标与启动选项。新功能和实测范围以 README 和本文件为准，REFACTOR_PLAN.md 保留为初版手册。
- 0.2.1 新增自定义窗口控件、应用和工具图标、保留现有工具的重新扫描。主栏按内容收紧图标区，应用图标随包分发。
- 0.2.2 支持在设置中分别显示或隐藏搜索和添加按钮。已验证四种组合，旧配置默认显示两个按钮。天气继续使用 Open-Meteo。
- 0.3.0 设置按外观、入口、天气、交互、系统分组。theme.ts 保存 Material 3 的四套深浅色板，presets.ts 定义分档。旧值按需替换，预览不改动原配置。天气可选 Open-Meteo 或小米，缓存按来源分开，已分别验证城市查询与预报面板。
- 0.3.1 修复 GeekUninstaller 等需要提升权限的程序直接启动报错。复现 Node EACCES 和 Win32 错误 740。工具使用 ShellExecuteW 的 open 动作，按 Windows 的权限提示处理。
- 0.3.2 保留高清图标并提供可选的本地图标放大与边缘增强，缓存按增强状态区分。已验证预览、配置持久化、ICO 帧选取和透明边缘。
- 0.4.0 统一设置开关，入口增加折叠高级选项，恢复顶部拖入快捷方式、小米灾害预警和降雨变化提醒。
- 0.4.1 通过 Windows 外壳异步读取快捷方式图标，并标记本地目标已删除的快捷方式。保留手选图标和原有放大设置。
- 0.4.2 快捷方式优先提取指定资源或目标程序的原图，保留启动参数。窗口与托盘固定使用内置图标，忽略旧配置中的品牌图标。
- 0.5.0 改为系统媒体会话，增加选源、封面与同步歌词。重排额度和 Dock 操作区，保留旧主题键并更新四组深浅配色。
- 0.5.1 原值标注到对应档位并显示实际数值。媒体支持拖动进度条和 QQ 音乐窗口兼容定位。
- 0.5.2 使用薄荷绿 Q 图标，统一开发版和打包版资源。
- 0.5.3 移除音乐、工具、设置图标下的常驻文字，检查垂直居中和无障碍名称。隔离歌词测试中的系统媒体实时更新。
- 0.5.4 管理页按需补齐未勾选工具和新增工具的图标，最多并行读取三个，不改变工具启用状态。
- 0.5.5 工具图标在内存和本地磁盘缓存原图，重新扫描时更新，增强图按需生成。

- 0.6.0 提供 Windows x64 NSIS 安装向导和自包含媒体组件。配置迁至 SQLite，旧 JSON 留作升级前副本，JSON 导入导出沿用原有格式。

## 2.0.0 后续工作进展（2026-12-28，未发布）

本轮在 `feat/electron-vue` 本地按类别提交，未推送、未打标签、未发布。详细逐项结论与未验证清单见仓库根目录 `docs/QuickDock-2.0.0-需求评估与完成情况.md`。

本地提交链（基于 `9e5fa34`）：

- `e687c6a` test：窗口回归运行器 `scripts/test-window.mjs`、共享隔离启动器 `tests/helpers/harness.cjs`、桌面探测、提交阶段强杀子进程、10 项窗口回归测试、CI（`.github/workflows/ci.yml`）。
- `d34a74f` fix：退出/保存判定表与一次性放弃授权（`closePolicy.ts`、`updatesFlow.ts`）、脏状态延迟核对与取消退出复位（`windows/factory.ts`、`index.ts`）、SQLite schema v1→v2 迁移与 `quickdock.sqlite.v1.bak` 保留、分阶段写入错误与备份优先恢复（`database.ts`、`store.ts`）、事件标识型脱敏诊断（`diagnostics.ts`，1 MiB×3 轮换）、组件推送去重（`widgets/index.ts`）。
- `f4d50b1` feat：P01–P07、P09、P17、P24、P39–P41、P60（撤销、导入差异、重定位、批量工具、快捷键管理 `shortcuts.ts`、热区暂停 `dock/pause.ts`、引导），并修复弹窗主按钮对比度与批量复选框样式。
- `3848f71` feat：P08、P12–P15、P25、P29、P30、P34、P35、P38、P45、P51–P53、P57（拼音/标签搜索、右键菜单、组件排序紧凑与重试、播放器测试、跟随系统明暗、歌词偏移），并修复 Dock 菜单裁切与标签遮挡。
- `b8b7d21` test：P17 热区暂停单测与完整 A05 测试清单 `tests/README.md`。

2026-12-28 实测结果（Windows 11 build 22631，2560×1600、150% 缩放、单显示器，Node 24.14.0 / pnpm 10.33.0 / Electron 44.7.0 / .NET SDK 10.0.101）：

- `pnpm typecheck`：通过。
- `pnpm test`：99 个测试，99 通过、0 失败（`tests/*.test.ts`）。
- `pnpm build`（含 `dotnet publish native`）：通过。
- `pnpm test:window`：10 通过、0 失败、0 受阻、0 缺失（`editor-close` 1726 ms、`quit-guard` 15759 ms、`editor-save` 15497 ms、`ipc-contract` 726 ms、`search-editor` 2262 ms、`dock-tiles` 4632 ms、`editor-tools` 1914 ms、`toast-recycle` 18163 ms、`widgets-channel` 12548 ms、`shortcut-conflicts` 3104 ms）。
- 旧隔离脚本 `drag.cjs`、`icon.cjs`、`tool-icons.cjs`、`clean.cjs`、`launch.cjs` 全部 exit 0；`smoke.cjs`（本机 `electron-v1` 只读样本副本）exit 0。
- 截图复核 `docs/images/` 7 张新功能截图，修复了主按钮对比度、复选框样式、菜单越界/遮挡、快捷键输入框边框与迁移提示误记 `startup.failed` 的问题。
- 用户正在运行的安装版 `D:\QuickDock\QuickDock.exe --autostart` 与自启注册表项全程未改动。

### 本批未验证项（不得写成已通过）

- 未在本机做安装、卸载、覆盖升级、从 2.0.0 正式版升级回退、注销与系统关机测试（需可还原虚拟机）。
- 未打 NSIS 包，未验证 G01–G05 体积与 Setup/blockmap/latest.yml 同包一致性；CI 未在 GitHub 实际运行。
- 未做真实物理按键（Alt+F4、长按 Esc、物理热键启动目标）、任务栏关闭路径、真实资源管理器弹窗（测试中 `showItemInFolder` 用替身）验证。
- 未做多显示器/缩放矩阵、睡眠唤醒、8 小时长稳、100 次热唤出 P95 录屏、渲染器崩溃重建、DockMedia H01–H05 发布裁剪矩阵与 PDH 原型实验。

## 验证与限制

当前（2026-12-28 未发布批次）的测试日期、提交号、99 项单测与 10 项窗口回归结果见上方「2.0.0 后续工作进展」；更早一轮的验证记录如下。

- 已跑通 pnpm test 的 29 个逻辑用例、pnpm smoke 的五面板展开和收起、工具拖动、搜索计数、编辑器上移、隔离保存、导入自定义图标和添加新文件后的重复扫描。Windows x64 免安装版启动和安装包内压缩数据完整性检查通过。已核对迁移前后的入口、工具顺序、勾选和设置值。未在用户系统执行完整安装与卸载。
- 本机已验证 QQ 音乐封面、进度和跳转。系统不提供定位时使用窗口进度条兼容方案，最小化窗口可能短暂显示，皮肤或布局变化可能导致识别失败。多来源选择和同步歌词用模拟数据验证，未逐个实测其他播放器。
- 尚未覆盖管理员 UAC、开机启动、有效 Claude 状态栏缓存、物理多屏切换、全部游戏及缩放比例。打包版未签名。
