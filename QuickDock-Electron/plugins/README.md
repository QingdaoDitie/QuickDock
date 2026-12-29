# QuickDock 插件开发指南

## 先跑一个离线插件

1. 打开 **设置 → 插件管理 → 插件目录**。这个按钮会打开当前版本实际使用的目录。
2. 复制 [focus.plugin.json](examples/focus.plugin.json) 到该目录的第一层。文件用 UTF-8 保存，确保扩展名没有变成 `.json.txt`。
3. 右键托盘图标，点 **退出**，再启动 QuickDock。只关闭设置窗口，程序仍会留在托盘。
4. 在插件管理中打开“专注提示”，把时长改为 40 分钟，拖到应用右侧并保存。Dock 应显示“专注 40 分”。点击查看提示。这个例子只展示文字，不计时。
5. 自己写时，复制这份文件，换一个唯一的 `id`，再改 `label`、`preferences` 和 `view`。每次改文件后都要重启，界面中的偏好保存即生效。

也可以从最小的 `hello.plugin.json` 开始。

```json
{
  "manifestVersion": 1,
  "id": "hello",
  "engine": "declarative",
  "label": "我的插件",
  "icon": "info",
  "width": 94,
  "compactWidth": 40,
  "view": { "button": "你好", "lines": ["这是我的第一个 QuickDock 插件。"] }
}
```

## 删除天气或其他插件

在用户插件目录中把 `weather.plugin.json` 移到别处，或改名为 `weather.plugin.json.disabled`。从托盘退出再打开，天气按钮、侧栏、设置卡片、城市搜索和天气后台提醒一起停用。想恢复时把原文件放回去，也可复制本包的 [builtin/weather.plugin.json](builtin/weather.plugin.json)。其他内置插件分别使用 `device.plugin.json`、`music.plugin.json`、`quota.plugin.json`。自写插件同样移走对应的 `.plugin.json` 即可。

**关闭开关会保留偏好和位置。** 删除后再保存配置，缺席插件的设置与位置会从当前配置清除。需要恢复原设置时请事先导出配置，恢复插件并重启后再导入。内置插件的实现随程序编译，清单控制注册。删除清单不会缩小安装包。内置清单的 ID、文件名和后端必须匹配，具体界面与默认值由程序提供。写自己的天气插件请用新 ID。

| 运行方式 | 用户插件目录 |
| --- | --- |
| 安装版 | `%APPDATA%\QuickDock\installed\profile\plugins` |
| 免安装版 | `%APPDATA%\QuickDock\portable\profile\plugins` |
| 开发版 | `%APPDATA%\QuickDock\development\profile\plugins` |

`profile\plugin-state` 记录程序已经添加过的内置清单，后续启动不会自动补回已删除的文件。迁移时备份整个 `profile`。导出设置的 JSON 不包含插件文件。

## 接入自己的数据源

[青岛实况](examples/coastal-weather.plugin.json) 每 15 分钟从 [Open-Meteo](https://open-meteo.com/) 获取固定坐标的气温、湿度和风速。更换地点时修改 `source.url` 中的 `latitude` 和 `longitude`，同时修改标题和按钮。该示例独立于内置天气。

1. `source.url` 中的 `{{windUnit}}` 在请求前替换为经过 URL 编码的下拉框选项值，如 `ms`。只允许引用本插件声明的设置，域名和端口固定。
2. `source.bindings` 把接口响应里的字段命名。例如 `"temperature": "/current/temperature_2m"` 从嵌套 JSON 里取温度。
3. `view.button` 使用 `青岛 {{temperature}}°`，`view.lines` 放详情。点击刷新按钮可单独重试。隐藏 Dock 时外部插件停止轮询，未完成的请求会被取消。

若接口返回 `{"tasks":[{"name":"整理周报","due":"周五"}]}`，可在 `source` 对象中增加 `"items": { "pointer": "/tasks", "title": "{{name}}", "subtitle": "截止 {{due}}", "maxItems": 5 }`。每行可使用该条记录里的字段。简单值数组可用 `{{value}}`。

## 离线检查与排错

在源码的 `QuickDock-Electron` 目录安装依赖后运行以下命令。检查只读取本地文件，不启动应用、不访问接口。

```powershell
pnpm plugin:check plugins/examples/focus.plugin.json
pnpm plugin:check plugins/examples/coastal-weather.plugin.json plugins/examples/coastal-weather.response.json
```

第二条命令用[模拟响应](examples/coastal-weather.response.json)预览，预期显示 `青岛 21.3°`、湿度 `68%`、风速 `3.8 m/s`。实时报错时，先检查插件管理页顶部的加载提示，再核对数据源、返回格式和字段路径。保留稳定的 ID，修改同一个插件的文件即可升级，重复 ID 会报错。首次安装外部插件默认关闭，需在插件管理中开启并保存。

## 清单 v1 字段

| 字段 | 规则 |
| --- | --- |
| `manifestVersion`、`engine` | 外部插件固定为 `1` 和 `declarative`，仅接受已声明的字段 |
| `id` | 小写字母开头，后续允许小写字母、数字、短横线，最多 32 个字符。避免与内置插件、设置键重名 |
| `label`、`hint` | 显示名称最多 24 个字符，可选提示最多 200 个字符 |
| `icon` | 可选 `cloud`、`cpu`、`music`、`chart`、`globe`、`activity`、`clock`、`info` 或 `puzzle` |
| `width`、`compactWidth` | 必填整数，普通宽度 36–240，紧凑宽度 32–200。小于 64 时仅显示图标，悬停可读文字 |
| `order` | 初始顺序 0–10000，默认 100。已保存的顺序优先 |
| `preferences` | 最多 12 个设置项，每项包含 `key`、`kind`、`label`、`default`，可选 `hint`。字段名以小写字母开头，最多 24 个字母或数字 |
| `switch` | `default` 为布尔值 |
| `number` | 提供数值 `min`、`max` 及范围内的默认值，可选 `unit` |
| `select` | 提供 `options` 数组，1–12 个 `{ "value": "ms", "label": "米/秒" }`，默认值取其中的 `value` |
| `source` | 可省略。联网时 `type` 固定为 `httpJson`，必填 `url`。`intervalSec` 为 10–3600 秒，默认 30 秒 |
| `source.bindings` | 最多 16 个变量，每个值是 [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901)，如 `/items/0/title`。键中的 `/` 写成 `~1`，`~` 写成 `~0` |
| `source.items` | 可选列表，包含 `pointer` 和 `title`，可选 `subtitle` 和 `maxItems`（1–10，默认 5） |
| `view` | 必填 `button`，可选 `lines`（最多 10 行）。仅支持 `{{变量名}}`，缺少数据时显示 `—`。文字按纯文本渲染 |

每个清单上限 64 KiB，最多 48 个外部插件。只安装可信来源的清单，启用前核对设置卡片中的访问地址。请求使用 HTTPS GET，开发时也可访问本机回环 HTTP。禁止重定向，超时 10 秒，响应上限 256 KiB。不要在清单中存放密钥。外部插件不能执行 JS、加载 DLL、启动程序或注入 HTML。需要自定义逻辑时，可自己运行提供 JSON 的本机服务。

## 需要原生能力时

自定义媒体控制、后台通知、任意 Vue 组件等需要在源码中扩展并重新构建。以 `src/main/widgets/plugins/weather.ts` 为例，后端实现 `src/main/widgets/plugin.ts` 的 `WidgetPlugin`，在 `src/main/widgets/index.ts` 的工厂表注册。`configure` 接收已保存设置，`setActive` 跟随 Dock 可见性，`retry` 单独刷新，`dispose` 取消请求、定时器和资源。插件用 `PluginHost.publish` 更新状态，避免迟到结果覆盖新数据。

新增内置 ID 时同步更新 `src/shared/contracts.ts`、`src/shared/pluginManifest.ts`、`src/shared/plugins.ts` 和 `plugins/builtin`，在 `src/renderer/src/dock/registry.ts` 映射按钮与面板。涉及额外偏好时补上 `src/shared/prefs.ts` 中的验证。运行 `pnpm build`、`pnpm test`、`pnpm test:window` 验证。

接口设计参考了 [VS Code 扩展点注册与清单校验](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/extensions/common/extensionsRegistry.ts)、[PowerToys Run 插件元数据](https://github.com/microsoft/PowerToys/blob/main/src/modules/launcher/Wox.Plugin/PluginMetadata.cs) 和 [IPlugin 接口](https://github.com/microsoft/PowerToys/blob/main/src/modules/launcher/Wox.Plugin/IPlugin.cs)。QuickDock 使用自己的清单格式，不能直接加载这两个项目的插件。
