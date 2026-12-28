# 参与 QuickDock 开发

日常维护以 `QuickDock-Electron/` 下的 2.x 为主。修复 1.x 时请在标题写明 WPF，避免同时改动两个版本。讨论交互改动时，请附上操作步骤、预期结果和脱敏截图。

## 在 Windows 上运行

使用 Windows x64、Node.js 24、pnpm 10.33.0 和 .NET 8 SDK。首次构建需要联网下载 Electron、NuGet 包和打包工具。

```powershell
git clone https://github.com/QingdaoDitie/QuickDock.git
Set-Location QuickDock/QuickDock-Electron
pnpm install --frozen-lockfile
pnpm dev
```

开发版配置单独存放在 `%APPDATA%\QuickDock\development\profile`。避免用真实账户数据编写测试样本。

| 目录 | 职责 |
| --- | --- |
| `src/main` | 托盘、窗口、启动、配置、更新和组件数据 |
| `src/preload` 与 `src/shared` | 渲染层可用的接口、消息类型和输入校验 |
| `src/renderer` | Vue 界面、主题和交互 |
| `native` | Windows 媒体和 GPU 桥接 |
| `build` | 安装向导、图标和手动导入脚本 |

## 提交前验证

```powershell
pnpm typecheck
pnpm test
pnpm build
pnpm exec electron tests/clean.cjs
# 有交互式桌面时可继续运行 10 项窗口回归清单：
pnpm test:window
```

按改动范围补充验证。调整工具扫描时，先启用 A、B，再增加 E 并重新扫描，确认 A、B 仍启用且 E 关闭。修改配置时验证取消导入不覆盖原值。涉及媒体、天气或安装向导时，在 PR 中注明实际环境、已验证行为与未覆盖部分。更多命令见[使用手册](QuickDock-Electron/README.md#开发)。

## 提交 PR

1. 从最新 main 创建分支，集中处理一个问题。需要外部协作时先 Fork。
2. 提交源码和必要的锁文件。不要提交个人配置、图标缓存、数据库、令牌、安装包或本机截图中的个人信息。
3. 说明改动原因、复现方式、验证结果及数据兼容性。面向用户的行为发生变化时同步更新文档。

## 发布维护

确认版本号与标签一致，执行 `pnpm installer:win`，从 `dist/版本号` 取出同一次构建的安装程序、对应的 `.exe.blockmap` 和 `latest.yml`。检查安装包名称、大小和 SHA-512 与清单一致。在 GitHub 创建以 v 开头的正式版本，上传三个文件并验证下载。避免将调试文件、未压缩目录和个人配置作为附件。
