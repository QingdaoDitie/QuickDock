<p align="center"><img src="QuickDock-Electron/build/QuickDock-Mint.png" alt="QuickDock" width="80"></p>

<h1 align="center">QuickDock</h1>

<p align="center">把鼠标移到屏幕顶部，打开常用应用、查找工具，或切换正在播放的歌。</p>

<p align="center">
  <a href="https://github.com/QingdaoDitie/QuickDock/releases/latest">下载 Windows x64 安装包</a> ·
  <a href="#从旧版迁移">从旧版迁移</a> ·
  <a href="QuickDock-Electron/README.md">使用手册</a> ·
  <a href="CHANGELOG.md">更新记录</a> ·
  <a href="CONTRIBUTING.md">参与开发</a>
</p>

<p align="center"><img src="docs/images/quickdock-2.png" alt="深色启动栏，左侧显示 CPU 和内存，中间是应用，右侧是工具、搜索、添加和设置"></p>

QuickDock 是一款常驻 Windows 托盘的桌面启动栏。常用程序放在第一排，偶尔才用的工具收在扳手按钮下面。离开启动栏后，它会自动收起。

## 第一次使用

1. 在 [Releases](https://github.com/QingdaoDitie/QuickDock/releases) 下载 `QuickDock-Setup-版本号-x64.exe`。安装包包含媒体组件所需的 .NET 运行时。当前版本未签名，请核对下载来源。
2. 安装时可以选择创建桌面快捷方式和登录 Windows 时启动，两项默认关闭。可从开始菜单打开 QuickDock。
3. 将桌面快捷方式拖到屏幕顶部中央，等启动栏展开后松开。也可以双击托盘图标，在「入口」中新增并保存。
4. 打开「工具」扫描目录，勾选要显示的工具。点击启动栏的扳手即可展开第二排。

**首次安装的入口和工具列表为空。** 截图使用示例快捷方式。关闭管理窗口后程序仍在托盘运行，右键托盘图标可以完全退出。

## 日常操作

| 想做什么 | 在哪里操作 |
| --- | --- |
| 打开程序、文件夹或网页 | 主栏最多放 32 个入口。拖动调整顺序，放大镜支持按名称和路径搜索 |
| 添加新工具 | 重新扫描目录。原有工具按路径保留勾选、排序、自定义名称和图标，新工具默认关闭 |
| 控制音乐 | 打开「设置 → 插件管理」中的音乐组件。播放器通过 Windows 媒体会话提供封面、进度与控制，支持本地 LRC 歌词 |
| 看天气 | 选择 Open-Meteo 或小米天气。两者支持七天预报和降雨变化提醒，小米天气另提供灾害预警 |
| 查看系统负载与用量 | 查看 CPU、内存、GPU 和本机可用的 Codex、Claude 额度数据 |
| 调整外观 | 四套主题均支持深浅模式，可调图标大小、透明度、悬停放大和唤出动画 |

<details>
<summary>查看外观设置截图</summary>

![QuickDock 2.0 外观设置与实时预览](docs/images/appearance-2.png)

</details>

## 从旧版迁移

先退出旧版并备份原配置。安装新版时请选择独立目录，尤其不要覆盖旧版 ZIP 的解压目录。

| 原来的版本 | 如何迁移 |
| --- | --- |
| 1.x WPF 公开版 | 保留旧目录的 `config.json`、`IconCache` 和 `widget-settings`。2.0 的一键导入仅识别 Electron 预览版，WPF 用户需在新版重新添加入口和扫描工具 |
| Electron 预览版 | 打开「设置 → 系统与备份 → 导入旧版数据」，或双击安装目录的 `Import-Previous.cmd`。核对草稿后点保存 |
| 2.x | 同一用户重装安装版会保留配置。更新前可从「系统与备份」导出 JSON，安装版支持检查、下载并重启更新 |

安装版将 SQLite 数据库放在 `%APPDATA%\QuickDock\installed\profile`，便携版和开发版分别使用 `portable` 和 `development`。右键托盘可打开当前配置目录。JSON 只含设置和路径，完整备份请退出后复制整个配置目录。

## 数据与联网

新版支持把 `.plugin.json` 文件放入「设置 → 插件管理 → 插件目录」，从托盘退出并重启后启用。移走 `weather.plugin.json` 可取消天气注册。详见[中文插件开发指南](QuickDock-Electron/plugins/README.md)及[天气插件示例](QuickDock-Electron/plugins/examples/coastal-weather.plugin.json)。启用外部数据插件前请确认卡片上显示的访问地址。

新安装时，天气、设备状态、音乐和 AI 额度插件默认关闭。可在「设置 → 插件管理」中启用，拖动插件可调整顺序或移到应用区另一侧。升级保留原有设置。天气查询会发送城市或位置参数。启用在线歌词后，如果找不到本地歌词，会向 LRCLIB 查询歌名和歌手。检查更新会访问 GitHub Releases。请勿公开包含本地路径和启动参数的配置、日志或数据库。

## 开发与窗口回归

在 `QuickDock-Electron` 目录（Node 24、pnpm 10.33.0、.NET SDK 8 或更高）执行：

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test           # 单元测试，无需桌面或网络
pnpm build          # 类型检查、三端构建与 .NET 媒体桥发布
pnpm test:window    # 按清单运行窗口回归，需交互式桌面与已构建 out/
pnpm test:window --only editor-close
pnpm test:window --list
pnpm test:window:probe   # 桌面探测：有桌面 exit 0，无桌面 exit 3
```

窗口测试会把配置和 `userData` 隔离到临时目录，但会创建临时托盘图标，部分脚本会短暂注册冷门组合的全局快捷键（结束时注销）。请阅读 [tests/README.md](QuickDock-Electron/tests/README.md) 了解每个脚本的外部进程与清理方式，不要整目录批量执行。`smoke.cjs` 依赖本机旧版样本与网络，手动运行。

## 代码与文档

- [QuickDock-Electron](QuickDock-Electron/) 是 2.x 主程序，使用 Electron、Vue 3、TypeScript、SQLite 和 .NET 8 Windows 桥接组件。
- [QuickDock](QuickDock/) 和 [QuickDock.WidgetContracts](QuickDock.WidgetContracts/) 保留旧版 WPF 源码。[1.2.1 使用说明](https://github.com/QingdaoDitie/QuickDock/blob/v1.2.1/README.md) 适用于旧版 ZIP。
- [贡献指南](CONTRIBUTING.md) · [提交问题](https://github.com/QingdaoDitie/QuickDock/issues/new/choose) · [MIT 许可证](LICENSE)
