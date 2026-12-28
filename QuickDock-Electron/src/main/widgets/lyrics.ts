import { app, net } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
export type Line = { time: number; text: string }
export function parseLrc(raw: string) {
  const lines: Line[] = []
  const offset = Number(raw.match(/\[offset:([+-]?\d{1,7})\]/i)?.[1] || 0) / 1000
  const stamp = /\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g
  for (const row of raw.slice(0, 262144).split(/\r?\n/)) {
    const text = row.replace(stamp, '').trim().slice(0, 220)
    for (const m of row.matchAll(stamp)) {
      const time = +m[1] * 60 + +m[2] + Number('0.' + (m[3] || 0)) - offset
      if (lines.length < 1500) lines.push({ time: Math.max(0, time), text })
    }
  }
  return lines.sort((a, b) => a.time - b.time)
}
export async function findLyrics(
  folder: string,
  title: string,
  artist: string,
  duration: number,
  online: boolean,
  signal: AbortSignal,
) {
  for (const name of [artist + ' - ' + title, title + ' - ' + artist, title]) {
    if (/[<>:"/\\|?*\x00-\x1f]/.test(name) || name.length > 220) continue
    const file = join(folder, name + '.lrc')
    const info = await stat(file).catch(() => null)
    if (!info?.isFile() || info.size > 262144) continue
    const lines = parseLrc(await readFile(file, 'utf8'))
    if (lines.length) return lines
  }
  if (!online || !artist || signal.aborted) return []
  const query = new URLSearchParams({ track_name: title, artist_name: artist })
  const r = await net.fetch('https://lrclib.net/api/search?' + query, {
    headers: { 'User-Agent': `QuickDock/${app.getVersion()} (Windows desktop)` },
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    redirect: 'error',
  })
  if (!r.ok) return []
  const rows = (await r.json()) as { duration: number; syncedLyrics: string }[]
  const best = rows
    .filter((x) => x.syncedLyrics && Math.abs(x.duration - duration) < 4)
    .sort((a, b) => Math.abs(a.duration - duration) - Math.abs(b.duration - duration))[0]
  return parseLrc(best?.syncedLyrics || '')
}
