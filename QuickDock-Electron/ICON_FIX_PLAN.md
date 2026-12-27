# 快捷方式图标修复计划（.lnk 显示为“白纸 + 箭头”）

状态：仅计划，未改任何代码。排查脚本在 `%LOCALAPPDATA%\Temp\qd-icon-diag\`（diag.cjs、diag2.cjs、probe2.cjs），可改造成测试。

## 1　结论

**根因**：Electron 44.7 的 `app.getFileIcon` 在 Windows 上对**任何** `.lnk` 都返回系统通用的“白纸 + 蓝箭头”图标，不会解析快捷方式。拖入的快捷方式走 `src/main/config/imported.ts` 的 `readIcon()`，非图片文件一律交给 `getFileIcon(快捷方式本身)`，于是所有快捷方式入口、以及工具栏里扫描到的 `.lnk`，全部显示成失效图标。

本机实测（新建、目标完好的记事本快捷方式）：`getFileIcon(notepad.lnk, 'large')` 返回 32×32 通用图标；`getFileIcon(notepad.exe, 'large')` 返回 48×48 真实图标。扫描本机开始菜单和桌面的 244 个快捷方式：

| 路线 | 做法 | 得到正确图标 |
|---|---|---|
| A 现状 | `app.getFileIcon(.lnk)` | 0 |
| B | `shell.readShortcutLink` 解析目标 → `getFileIcon(target)` | 185 |
| C | koffi 调 `shell32.SHGetFileInfoW(.lnk)` | 237 |
| D | koffi 调 `user32.PrivateExtractIconsW(图标位置或目标, 256px)` | 213 |

- C 剩下的 7 个，资源管理器里也没有专属图标（目标已卸载，或 exe 本身不含图标资源）。
- B 不用写原生代码，但 109 个自带图标的快捷方式会显示成目标的图标，4 个系统快捷方式（控制面板、运行等）读不出来。
- D 只提升清晰度，覆盖面不比 C 多。

## 2　修改方案

只动主进程两个文件。renderer、shared、preload、打包配置都不用改。

### P0　必做：.lnk 改由系统外壳解析图标

**`src/main/platform/windows.ts`** 新增 `shellIconFactory()`。沿用本文件 `readInputFactory` 的写法：非 win32 或 koffi 加载失败返回 `undefined`。不引入 electron，只返回像素，方便 `tsx` 单测。

```ts
export type Pixels = { data: Buffer; width: number; height: number }
export function shellIconFactory() {
  if (process.platform !== 'win32') return
  try {
    const koffi: typeof import('koffi') = require('koffi')
    const shell = koffi.load('shell32.dll'), user = koffi.load('user32.dll'), gdi = koffi.load('gdi32.dll')
    const FileInfo = koffi.struct('SHFILEINFOW', {
      hIcon: 'void*', iIcon: 'int', dwAttributes: 'uint32',
      szDisplayName: koffi.array('char16_t', 260), szTypeName: koffi.array('char16_t', 80),
    })
    const IconInfo = koffi.struct('ICONINFO', { fIcon: 'int', xHotspot: 'uint32', yHotspot: 'uint32', hbmMask: 'void*', hbmColor: 'void*' })
    const Bitmap = koffi.struct('BITMAP', { bmType: 'int32', bmWidth: 'int32', bmHeight: 'int32', bmWidthBytes: 'int32', bmPlanes: 'uint16', bmBitsPixel: 'uint16', bmBits: 'void*' })
    const fileInfo = shell.func('SHGetFileInfoW', 'intptr_t', ['str16', 'uint32', koffi.out(koffi.pointer(FileInfo)), 'uint32', 'uint32'])
    const iconInfo = user.func('GetIconInfo', 'int', ['void*', koffi.out(koffi.pointer(IconInfo))])
    const destroyIcon = user.func('DestroyIcon', 'int', ['void*'])
    const object = gdi.func('GetObjectW', 'int', ['void*', 'int', koffi.out(koffi.pointer(Bitmap))])
    const createDc = gdi.func('CreateCompatibleDC', 'void*', ['void*'])
    const select = gdi.func('SelectObject', 'void*', ['void*', 'void*'])
    const dibits = gdi.func('GetDIBits', 'int', ['void*', 'void*', 'uint32', 'uint32', 'void*', 'void*', 'uint32'])
    const deleteDc = gdi.func('DeleteDC', 'int', ['void*'])
    const deleteObject = gdi.func('DeleteObject', 'int', ['void*'])
    return (path: string): Pixels | undefined => {
      const info = {} as { hIcon: bigint }
      if (!fileInfo(path, 0, info, koffi.sizeof(FileInfo), 0x100)) return
      const icon = {} as { hbmColor?: bigint; hbmMask?: bigint }
      try {
        if (!iconInfo(info.hIcon, icon) || !icon.hbmColor) return
        const bm = {} as { bmWidth: number; bmHeight: number; bmBitsPixel: number }
        object(icon.hbmColor, koffi.sizeof(Bitmap), bm)
        const width = bm.bmWidth, height = Math.abs(bm.bmHeight)
        if (bm.bmBitsPixel !== 32 || !width) return
        const dc = createDc(null), old = select(dc, icon.hbmColor)
        const header = Buffer.alloc(40) // BITMAPINFOHEADER, top-down 32bpp
        header.writeUInt32LE(40, 0)
        header.writeInt32LE(width, 4)
        header.writeInt32LE(-height, 8)
        header.writeUInt16LE(1, 12)
        header.writeUInt16LE(32, 14)
        const data = Buffer.alloc(width * height * 4)
        const lines = dibits(dc, icon.hbmColor, 0, height, data, header, 0)
        select(dc, old)
        deleteDc(dc)
        if (lines !== height) return
        for (let i = 0; i < data.length; i += 4) {
          // Straight alpha to premultiplied, as required by nativeImage bitmaps.
          const alpha = data[i + 3]
          for (let c = 0; c < 3; c++) data[i + c] = Math.round((data[i + c] * alpha) / 255)
        }
        return { data, width, height }
      } finally {
        if (icon.hbmColor) deleteObject(icon.hbmColor)
        if (icon.hbmMask) deleteObject(icon.hbmMask)
        destroyIcon(info.hIcon)
      }
    }
  } catch (e) {
    console.warn(e)
    return
  }
}
```

以上签名、结构体大小（696 / 32 / 32 字节）、Buffer 传参和像素转换均已在本机 Electron 44.7 + koffi 3.5.1 下实测通过，透明边缘正确。

**`src/main/config/imported.ts`** 的 `readIcon()`，`.lnk` 先走外壳解析，失败再维持原逻辑：

```ts
import { shellIconFactory } from '../platform/windows'
let shell: ReturnType<typeof shellIconFactory>
const shellIcon = (path: string) => (shell ??= shellIconFactory())?.(path)

async function readIcon(path: string) {
  if (!/\.(png|jpg|jpeg|ico)$/i.test(path)) {
    if (/\.lnk$/i.test(path)) {
      // getFileIcon returns the generic link icon for every shortcut; let the shell resolve it.
      const px = shellIcon(path)
      if (px) return nativeImage.createFromBitmap(px.data, px)
    }
    const large = await app.getFileIcon(path, { size: 'large' }).catch(() => null)
    return large && !large.isEmpty() ? large : app.getFileIcon(path, { size: 'normal' })
  }
  // 以下不变
```

入口图标、工具栏图标、管理窗口的图标预览和“恢复默认”都经过 `loadIcon → readIcon`，一处修改全部生效。`.lnk` 以外的路径行为不变。

### P1　可选：256px 高清图标

P0 得到的图标边长随系统 DPI（本机 150% 为 48px，100% 为 32px），与现有 exe 入口一致。要更清晰，在 P0 之前多试一步：

```ts
const extract = user.func('PrivateExtractIconsW', 'uint32', ['str16', 'int', 'uint32', 'uint32', 'void **', 'void **', 'uint32', 'uint32'])
function hdIcon(path: string, index = 0): Pixels | undefined {
  const handle = Buffer.alloc(8), id = Buffer.alloc(4)
  const count = extract(path, index, 256, 256, handle, id, 1, 0)
  const h = handle.readBigUInt64LE(0)
  return count >= 1 && h ? iconPixels(h) : undefined // iconPixels = 上面 GetIconInfo 到预乘的那段，改成接收 HICON
}
```

- `.lnk`：`shell.readShortcutLink` → 有 `icon` 就对 `icon` 取（先展开 `%windir%` 这类变量，`iconIndex` 小于 0 按 0），否则对 `target` 取；取不到退回 P0。
- `.exe` / `.com` 同样可以先试 `hdIcon(path)`，失败退回 `getFileIcon`。
- 环境变量展开复用 `src/main/launch/launch.ts` 里的 `expand`，需要把它导出。

### 不要用

`shell32.SHDefExtractIconW`：在 Electron 44.7 主进程里一请求真实图标就段错误（实测三次，进程直接退出）。

## 3　测试方案

### 自动化

1. 单元测试，`pnpm test`，新建 `tests/shellIcon.test.ts`：
   - 按 `tests/core.test.ts` 里 `readInputFactory` 的写法加 `{ skip: process.platform !== 'win32' }`。
   - `shellIconFactory()('C:\\Windows\\System32\\notepad.exe')` 返回 `{ width ≥ 32, data.length === width * height * 4 }`。
   - 不存在的路径返回 `undefined`。
   - 做 P1 时，把“选图标来源”抽成纯函数，测 `iconIndex: -1` 归 0、`%windir%` 展开、无 `icon` 时取 `target`。
2. 集成测试，编译后运行 `pnpm exec electron tests/icon.cjs`，新建，沿用 `tests/drag.cjs` 的隔离方式：
   - 临时目录用 `shell.writeShortcutLink` 造三个快捷方式：指向 notepad.exe；指向 notepad.exe 且 `icon` 设为 `build/QuickDock-Mint.ico`、`iconIndex: 0`；指向不存在的目标。
   - 写隔离 `config.json`，三个 App 入口分别指向它们，`--preview` 启动。
   - 读取 Dock 页面 `.strip .tile img` 的 `src`，用 `nativeImage.createFromDataURL` 取尺寸并比较：
     - 基线 = `app.getFileIcon(任一 .lnk, 'large')`。
     - 入口 1 不等于基线，边长 ≥ 48（做了 P1 则 ≥ 128）。
     - 入口 2 不等于入口 1，也不等于基线。
     - 入口 3 等于基线或没有 `img`，并且带 `.status.missing`。
3. 回归：`pnpm typecheck`、`pnpm test`、`pnpm smoke`、`pnpm exec electron tests/drag.cjs`、`pnpm exec electron tests/launch.cjs`。

### 手工

1. `pnpm dev`，把桌面的 `米哈游启动器.lnk` 拖到屏幕顶部再移到 Dock，显示启动器图标。
2. 打开管理窗口，该入口的图标正确；点“恢复默认”后仍正确。
3. 工具页“扫描目录”，目录里含 `.lnk` 时工具行和 Dock 第二排图标正确。
4. 拖一个开始菜单里自带图标的快捷方式（如“放大镜”），显示快捷方式自带的图标。
5. 拖一个失效快捷方式，保持白纸加右上红点，悬浮提示“找不到目标”。
6. `pnpm pack:win` 后运行 `dist/<版本>/win-unpacked/QuickDock.exe`，重复第 1、4 步。`electron-builder.yml` 已解包 koffi，不用改。

## 4　风险与边界

- **句柄泄漏**：`HICON`、`HBITMAP`、`HDC` 必须在 `finally` 释放。图标按路径缓存在现有的 `loadIcon` 里，调用次数很少。
- **主线程阻塞**：`SHGetFileInfoW` 本机实测中位 3.3 毫秒、最大 14.5 毫秒。指向网络路径的快捷方式可能更慢，与现有 `getFileIcon` 同一级别。
- **非 32 位图标**：8 位或 24 位的旧图标返回 `undefined`，退回原逻辑，不会更差。
- **IPC 体积（仅 P1）**：256px 源经 `renderIcon` 压到不超过 128px 后放进 `icons`，随每次 snapshot 推送，体积约增大 5 到 10 倍。介意就把 `renderIcon` 的上限降到 64 或 96。
- **失效快捷方式**仍显示白纸箭头，与资源管理器一致，另有红点状态提示。

## 5　实施顺序

1. `platform/windows.ts` 加 `shellIconFactory`。
2. `imported.ts` 改 `readIcon`。
3. 加单测，`pnpm typecheck`、`pnpm test`。
4. `pnpm build`，写 `tests/icon.cjs` 并跑通。
5. 手工验证第 1 到 5 步。
6. 视情况做 P1，重跑第 3 到 5 步。
7. 打包验证；README 开发段补一行 `pnpm exec electron tests/icon.cjs`，PROGRESS.md 记为 0.4.1。
