export type Pixels = { data: Buffer; width: number; height: number }
export type ShellIconLoader = ((path: string, resourceIndex?: number) => Pixels | undefined) & {
  genericExe?: () => Pixels | undefined
}

// Ask Explorer's shell and PE resources on the main (STA) thread. Koffi worker threads
// are not STA-initialized, so async SHGetFileInfoW/PrivateExtractIconsW calls intermittently
// return no icon or the generic application icon.
export function shellIconFactory(): ShellIconLoader | undefined {
  if (process.platform !== 'win32') return
  try {
    const k: typeof import('koffi') = require('koffi')
    const shell = k.load('shell32.dll')
    const user = k.load('user32.dll')
    const gdi = k.load('gdi32.dll')
    const fileInfo = k.struct({
      hIcon: 'void*', iIcon: 'int', attributes: 'uint32',
      name: k.array('char16_t', 260), type: k.array('char16_t', 80),
    })
    const iconInfo = k.struct({
      isIcon: 'int', x: 'uint32', y: 'uint32', mask: 'void*', color: 'void*',
    })
    const bitmap = k.struct({
      type: 'int32', width: 'int32', height: 'int32', stride: 'int32',
      planes: 'uint16', depth: 'uint16', bits: 'void*',
    })
    const lookup = shell.func('SHGetFileInfoW', 'uintptr_t', [
      'str16', 'uint32', k.out(k.pointer(fileInfo)), 'uint32', 'uint32',
    ])
    const fromList = k.load('comctl32.dll').func('ImageList_GetIcon', 'void*', ['void*', 'int', 'uint32'])
    const extract = user.func('PrivateExtractIconsW', 'uint32', [
      'str16', 'int', 'int', 'int', 'void*', 'void*', 'uint32', 'uint32',
    ])
    const getIcon = user.func('GetIconInfo', 'int', ['void*', k.out(k.pointer(iconInfo))])
    const destroy = user.func('DestroyIcon', 'int', ['void*'])
    const getBitmap = gdi.func('GetObjectW', 'int', ['void*', 'int', k.out(k.pointer(bitmap))])
    const createDC = gdi.func('CreateCompatibleDC', 'void*', ['void*'])
    const deleteDC = gdi.func('DeleteDC', 'int', ['void*'])
    const release = gdi.func('DeleteObject', 'int', ['void*'])
    const read = gdi.func('GetDIBits', 'int', [
      'void*', 'void*', 'uint32', 'uint32', 'void*', 'void*', 'uint32',
    ])

    function read32(handle: bigint, width: number, height: number) {
      const header = Buffer.alloc(40)
      header.writeUInt32LE(40)
      header.writeInt32LE(width, 4)
      header.writeInt32LE(-height, 8)
      header.writeUInt16LE(1, 12)
      header.writeUInt16LE(32, 14)
      const data = Buffer.alloc(width * height * 4)
      // GetDIBits requires a bitmap that is not selected into any DC.
      const dc = createDC(null)
      if (!dc) return
      try {
        if (read(dc, handle, 0, height, data, header, 0) !== height) return
      } finally {
        deleteDC(dc)
      }
      return data
    }

    function pixels(hIcon: bigint): Pixels | undefined {
      const icon: { color?: bigint; mask?: bigint } = {}
      try {
        if (!getIcon(hIcon, icon) || !icon.color) return
        const bm = {} as { width: number; height: number; depth: number }
        if (!getBitmap(icon.color, k.sizeof(bitmap), bm)) return
        const width = bm.width, height = Math.abs(bm.height)
        if (width < 1 || height < 1 || width > 512 || height > 512) return
        const data = read32(icon.color, width, height)
        if (!data) return
        let visible = false
        for (let i = 3; i < data.length; i += 4) {
          if (data[i]) {
            visible = true
            break
          }
        }
        if (!visible) {
          // Legacy 24bpp icons carry transparency in the AND mask instead of alpha.
          const mask = icon.mask ? read32(icon.mask, width, height) : undefined
          for (let i = 0; i < data.length; i += 4) {
            // In a 1bpp AND mask black (0) keeps the color pixel and white (1) clears it.
            const opaque = mask ? mask[i] + mask[i + 1] + mask[i + 2] < 384 : true
            data[i + 3] = opaque ? 255 : 0
            if (opaque) visible = true
          }
        }
        if (!visible) return
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3]
          // Electron expects premultiplied BGRA.
          for (let c = i; c < i + 3; c++) data[c] = Math.round((data[c] * alpha) / 255)
        }
        return { data, width, height }
      } finally {
        if (icon.color) release(icon.color)
        if (icon.mask) release(icon.mask)
      }
    }

    const load: ShellIconLoader = (input: string, resourceIndex?: number) => {
      // SHGetFileInfoW's system image list lookup rejects forward-slash paths.
      const path = input.replace(/\//g, '\\')
      const file: { hIcon?: bigint; iIcon?: number } = {}
      try {
        if (resourceIndex !== undefined) {
          // Preserve signed indices. Negative values identify individual resources in DLLs.
          const handle = Buffer.alloc(8)
          const count = extract(path, resourceIndex, 256, 256, handle, null, 1, 0)
          if (count !== 1) return
          file.hIcon = handle.readBigUInt64LE()
        } else {
          // SHGFI_SYSICONINDEX returns the shared list. Copy only the base icon, without overlays.
          const list = lookup(path, 0, file, k.sizeof(fileInfo), 0x4000)
          if (!list || file.iIcon == null) return
          file.hIcon = fromList(list, file.iIcon, 1)
        }
        return file.hIcon ? pixels(file.hIcon) : undefined
      } finally {
        if (file.hIcon) destroy(file.hIcon)
      }
    }
    load.genericExe = () => {
      const file: { hIcon?: bigint } = {}
      try {
        // SHGFI_USEFILEATTRIBUTES | SHGFI_ICON returns the stock EXE icon without touching the file.
        if (!lookup('C:\\__quickdock_generic__.exe', 0x80, file, k.sizeof(fileInfo), 0x10 | 0x100) || !file.hIcon)
          return
        return pixels(file.hIcon)
      } finally {
        if (file.hIcon) destroy(file.hIcon)
      }
    }
    return load
  } catch (e) {
    console.warn(e)
    return
  }
}
