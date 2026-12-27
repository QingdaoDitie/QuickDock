# 更新记录

## [2.0.0](https://github.com/QingdaoDitie/QuickDock/releases/tag/v2.0.0)

QuickDock 2.0 将 Windows 主程序重构为 Electron、Vue 3 和 TypeScript，使用 .NET 8 组件接入 Windows 媒体会话和 GPU 信息。1.x 的源码和发布包继续保留。

### 使用变化

- 将快捷方式拖到屏幕顶部即可添加。主栏和下拉工具栏均支持拖动排序，搜索可覆盖已启用工具。
- 工具重新扫描按路径合并。保留已选工具及自定义信息，新增工具排在末尾并默认关闭。首次扫描缓存图标，手动重扫时刷新。
- 音乐面板支持切换系统媒体来源、查看封面、拖动进度和同步歌词。可用操作取决于播放器。
- 天气可选 Open-Meteo 和小米，支持七天预报、降雨变化提醒及小米灾害预警。额度面板可显示本机可用的 Codex 和 Claude 数据。
- 新增深浅主题、成套配色、图标增强 Beta 和带原值标记的布局、动画档位。

### 安装和迁移

- Windows x64 安装包包含运行时，桌面快捷方式和登录自启默认关闭。安装版支持从 GitHub Releases 检查更新。
- 配置改用 SQLite，保存前备份，支持 JSON 导入导出。安装版、便携版、开发版的数据相互独立。
- 首次启动不带个人入口。Electron 预览版可以按需导入，WPF 1.x 用户请保留旧配置并手动重建入口。详见[迁移说明](README.md#从旧版迁移)。

## [1.2.1](https://github.com/QingdaoDitie/QuickDock/releases/tag/v1.2.1)

WPF 版，提供独立 ZIP 下载。默认小组件为天气和 AI 额度。
