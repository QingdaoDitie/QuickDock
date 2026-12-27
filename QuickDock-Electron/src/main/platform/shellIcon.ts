export type Pixels = { data: Buffer; width: number; height: number }

// Ask Explorer's shell for the link's own icon, including custom DLL resources and shell targets.
export function shellIconFactory() {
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
    return async (path: string, resourceIndex?: number): Promise<Pixels | undefined> => {
      const file: { hIcon?: bigint; iIcon?: number } = {}
      const icon: { color?: bigint; mask?: bigint } = {}
      try {
        if (resourceIndex !== undefined) {
          // Preserve signed indices. Negative values identify individual resources in DLLs.
          const handle = Buffer.alloc(8)
          const count = await new Promise<number>((resolve, reject) => {
            extract.async(path, resourceIndex, 256, 256, handle, null, 1, 0,
              (error: Error | null, n: number) => error ? reject(error) : resolve(n))
          })
          if (count !== 1) return
          file.hIcon = handle.readBigUInt64LE()
        } else {
          // SHGFI_SYSICONINDEX returns the shared list. Copy only the base icon, without overlays.
          const list = await new Promise<bigint>((resolve, reject) => {
            lookup.async(path, 0, file, k.sizeof(fileInfo), 0x4000, (error: Error | null, result: bigint) =>
              error ? reject(error) : resolve(result),
            )
          })
          if (!list || file.iIcon == null) return
          file.hIcon = fromList(list, file.iIcon, 1)
        }
        if (!file.hIcon || !getIcon(file.hIcon, icon) || !icon.color) return
        const bm = {} as { width: number; height: number; depth: number }
        if (!getBitmap(icon.color, k.sizeof(bitmap), bm) || bm.depth !== 32) return
        const width = bm.width, height = Math.abs(bm.height)
        if (width < 1 || height < 1 || width > 512 || height > 512) return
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
          if (read(dc, icon.color, 0, height, data, header, 0) !== height) return
        } finally {
          deleteDC(dc)
        }
        let visible = false
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3]
          if (alpha) visible = true
          // Electron expects premultiplied BGRA.
          for (let c = i; c < i + 3; c++) data[c] = Math.round((data[c] * alpha) / 255)
        }
        if (visible) return { data, width, height }
      } finally {
        if (icon.color) release(icon.color)
        if (icon.mask) release(icon.mask)
        if (file.hIcon) destroy(file.hIcon)
      }
    }
  } catch (e) {
    console.warn(e)
    return
  }
}
