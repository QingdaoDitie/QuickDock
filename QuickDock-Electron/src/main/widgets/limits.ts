import { app } from 'electron'
import { readFile, readdir } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import type { WidgetData } from '../../shared/contracts'
type Limits = NonNullable<WidgetData['limits']>
type WindowLimit = {
  usedPercent?: number
  used_percentage?: number
  resetsAt?: number
  resets_at?: number
  windowDurationMins?: number
}
export function periods(provider: string, values: Record<string, WindowLimit>): Limits {
  const result: Limits = []
  for (const [name, v] of Object.entries(values)) {
    if (!['primary', 'secondary', 'five_hour', 'seven_day'].includes(name) || !v) continue
    const used = v.usedPercent ?? v.used_percentage,
      reset = v.resetsAt ?? v.resets_at
    if (typeof used !== 'number' || typeof reset !== 'number' || reset * 1000 <= Date.now()) continue
    const period = v.windowDurationMins
      ? v.windowDurationMins >= 1440
        ? v.windowDurationMins / 1440 + 'd'
        : v.windowDurationMins / 60 + 'h'
      : ['primary', 'five_hour'].includes(name)
        ? '5h'
        : '7d'
    result.push({ provider, period, left: Math.round(Math.max(0, Math.min(100, 100 - used))), reset })
  }
  return result
}
const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
async function codex(signal?: AbortSignal): Promise<Limits> {
  if (signal?.aborted) return []
  const base = join(local, 'OpenAI', 'Codex', 'bin')
  const paths = await readdir(base, { recursive: true }).catch(() => [])
  if (signal?.aborted) return []
  const path = paths
    .filter((x) => /(^|[\\/])codex\.exe$/i.test(x))
    .sort()
    .pop()
  if (!path) return []
  return new Promise((resolve) => {
    const child = spawn(join(base, path), ['app-server'], {
      cwd: homedir(),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const lines = createInterface({ input: child.stdout })
    let closed = false
    function finish(out: Limits = []) {
      if (closed) return
      closed = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      lines.close()
      child.stdin.end()
      child.kill()
      resolve(out)
    }
    const onAbort = () => finish()
    const timer = setTimeout(() => finish(), 12000)
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', () => finish())
    child.stdin.on('error', () => finish())
    child.once('exit', () => finish())
    const send = (msg: unknown) => child.stdin.write(JSON.stringify(msg) + '\n')
    lines.on('line', (line) => {
      if (signal?.aborted) return
      try {
        const msg = JSON.parse(line)
        if (msg.id === 1 && msg.result) {
          send({ method: 'initialized' })
          send({ id: 2, method: 'account/rateLimits/read' })
        } else if (msg.id === 2) {
          const data = msg.result?.rateLimitsByLimitId?.codex ?? msg.result?.rateLimits
          finish(data ? periods('Codex', data) : [])
        }
      } catch {
        finish()
      }
    })
    if (signal?.aborted) finish()
    else
      send({
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'quickdock', version: app.getVersion() } },
      })
  })
}
export async function limits(signal?: AbortSignal, provider: 'auto' | 'Codex' | 'Claude' = 'auto') {
  const claude =
    provider === 'Codex'
      ? Promise.resolve([])
      : readFile(join(local, 'QuickDock', 'claude-quota.json'), 'utf8').then((raw) =>
          periods('Claude', JSON.parse(raw)),
        )
  const codexRows = provider === 'Claude' ? Promise.resolve([]) : codex(signal).catch(() => [])
  const rows = (await Promise.all([codexRows, claude.catch(() => [])])).flat()
  return signal?.aborted ? [] : rows
}
