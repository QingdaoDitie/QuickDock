#!/usr/bin/env node
// 窗口回归运行器：按清单顺序执行，每个脚本一个独立 Electron 进程。纯 Node，无第三方依赖。
// 在 QuickDock-Electron 目录下运行：
//   node scripts/test-window.mjs                      运行整份清单
//   node scripts/test-window.mjs --only editor-close  只跑名称包含该子串的测试，逗号分隔
//   node scripts/test-window.mjs --list               列出清单及文件是否存在，不运行
//   node scripts/test-window.mjs --timeout 180000     单项超时（毫秒，默认 120000）
// 退出码：0 全部通过（缺失文件忽略）；1 有失败或环境/参数错误；3 无交互桌面，全部受阻。

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, platform, tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 显式清单，按此顺序执行，不做目录扫描（A05）。新增窗口测试时在此登记一行；
// 文件尚未创建只记「缺失」，不算失败。smoke.cjs 依赖本机迁移样本和网络，见 tests/README.md 手动运行。
const TESTS = [
  'tests/editor-close.cjs',
  'tests/quit-guard.cjs',
  'tests/editor-save.cjs',
  'tests/ipc-contract.cjs',
  'tests/search-editor.cjs',
  'tests/dock-tiles.cjs',
  'tests/editor-tools.cjs',
  'tests/toast-recycle.cjs',
  'tests/widgets-channel.cjs',
  'tests/plugin-layout.cjs',
  'tests/settings-layout.cjs',
  'tests/extension-ui.cjs',
  'tests/hotzone-window.cjs',
  'tests/shortcut-conflicts.cjs',
]
const PROBE = 'tests/helpers/desktop-probe.cjs'
const PROBE_TIMEOUT = 30000
const PROBE_DIR_ENV = 'QUICKDOCK_PROBE_DIR'
const MAIN_BUNDLE = 'out/main/index.js'
const DEFAULT_TIMEOUT = 120000
const EXIT_BLOCKED = 3
const CAPTURE_LIMIT = 256 * 1024
const DETAIL_LINES = 40

const USAGE = '用法：node scripts/test-window.mjs [--only a,b] [--list] [--timeout <ms>]'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const isWindows = platform() === 'win32'

class UsageError extends Error {}

function parseArgs(argv) {
  const options = { only: [], list: false, help: false, timeout: DEFAULT_TIMEOUT }
  for (let i = 0; i < argv.length; i++) {
    let flag = argv[i]
    let inline
    const eq = flag.indexOf('=')
    if (flag.startsWith('--') && eq > 0) {
      inline = flag.slice(eq + 1)
      flag = flag.slice(0, eq)
    }
    const value = () => {
      if (inline !== undefined) return inline
      return argv[++i]
    }
    if (flag === '--list') options.list = true
    else if (flag === '--help' || flag === '-h') options.help = true
    else if (flag === '--only') {
      const names = String(value() ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      if (!names.length) throw new UsageError('--only 需要至少一个名称子串')
      options.only.push(...names)
    } else if (flag === '--timeout') {
      const raw = value()
      if (!/^\d+$/.test(String(raw)) || !(Number(raw) > 0))
        throw new UsageError('--timeout 需要正整数毫秒，收到：' + raw)
      options.timeout = Number(raw)
    } else throw new UsageError('未知参数：' + flag)
  }
  return options
}

function electronPath() {
  let resolved
  try {
    // 与 npm 相同的解析方式：由 Node 求值时 require('electron') 返回可执行文件路径。
    resolved = createRequire(import.meta.url)('electron')
  } catch (error) {
    throw new Error('无法解析 Electron，请先运行 pnpm install（' + error.message + '）')
  }
  if (typeof resolved !== 'string')
    throw new Error('请使用 node 运行本脚本，而不是 electron')
  if (!existsSync(resolved))
    throw new Error('未找到 Electron 可执行文件，请先运行 pnpm install')
  return resolved
}

// 输出中不保留用户路径：临时目录、用户目录和仓库目录替换为占位符。
function createRedactor() {
  const labels = new Map()
  const add = (value, label) => {
    for (const form of [value, value.replaceAll('\\', '/'), encodeURIComponent(value)])
      if (form && form.length >= 4) labels.set(form.toLowerCase(), label)
  }
  add(tmpdir(), '%TEMP%')
  add(homedir(), '%USERPROFILE%')
  add(path.resolve(root, '..'), '<repo>')
  add(root, '<app>')
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const known = [...labels.keys()].sort((a, b) => b.length - a.length)
  const pattern = new RegExp(known.map(escape).join('|'), 'gi')
  // 短文件名等其他形式的用户目录路径。
  const anyProfile = /[A-Za-z]:[\\/]Users[\\/][^\\/:*?"<>|\r\n]*/g
  return (text) =>
    text.replace(pattern, (m) => labels.get(m.toLowerCase())).replace(anyProfile, '%USERPROFILE%')
}

// 终端按双宽字符对齐中文。
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u
const displayWidth = (text) => [...text].reduce((n, ch) => n + (WIDE.test(ch) ? 2 : 1), 0)
function clip(text, max) {
  let out = ''
  for (const ch of text) {
    if (displayWidth(out + ch) > max) return out.trimEnd() + '…'
    out += ch
  }
  return out
}
function table(header, rows) {
  const widths = header.map((h, i) => Math.max(displayWidth(h), ...rows.map((r) => displayWidth(r[i]))))
  const line = (cells) =>
    '| ' + cells.map((c, i) => c + ' '.repeat(widths[i] - displayWidth(c))).join(' | ') + ' |'
  return [line(header), '|' + widths.map((w) => '-'.repeat(w + 2)).join('|') + '|', ...rows.map(line)].join('\n')
}

let current // 正在运行的 Electron 进程，用于 Ctrl+C 时结束整棵进程树
function killTree(child) {
  if (!child?.pid) return
  if (isWindows) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
  }
}
for (const signal of ['SIGINT', 'SIGBREAK', 'SIGTERM'])
  process.on(signal, () => {
    killTree(current)
    process.exit(130)
  })

function runElectron(exe, args, timeout, extraEnv = {}) {
  return new Promise((resolve) => {
    const started = Date.now()
    const env = { ...process.env, ...extraEnv }
    delete env.ELECTRON_RUN_AS_NODE
    const child = (current = spawn(exe, args, {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !isWindows, // 让非 Windows 上 killTree 能结束整个进程组
    }))
    const chunks = [] // 按到达顺序保留输出尾部，用于失败详情
    let size = 0
    let out = ''
    let err = ''
    let timedOut = false
    let settled = false
    const take = (stream) => (data) => {
      const text = data.toString()
      if (stream === 'out') out = (out + text).slice(-CAPTURE_LIMIT)
      else err = (err + text).slice(-CAPTURE_LIMIT)
      chunks.push(text)
      size += text.length
      while (size > CAPTURE_LIMIT && chunks.length > 1) size -= chunks.shift().length
    }
    child.stdout.on('data', take('out'))
    child.stderr.on('data', take('err'))
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, timeout)
    const finish = (result) => {
      current = undefined
      resolve({ timedOut, ms: Date.now() - started, out, err, output: chunks.join(''), ...result })
    }
    const done = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // 给被强制结束的进程树一点时间释放托盘图标、快捷键和文件句柄。
      if (timedOut) setTimeout(() => finish(result), 500)
      else finish(result)
    }
    child.on('error', (error) => done({ code: -1, error }))
    child.on('exit', (code, signal) => {
      // 进程已退出但管道仍被孤儿子进程占用时，不再等待 close。
      setTimeout(() => done({ code, signal }), 3000).unref()
    })
    child.on('close', (code, signal) => done({ code, signal }))
  })
}

// Chromium 内部日志和 Electron 安全警告不算测试错误。
const NOISE = /^\[\d+:\d+:\d+\/\d+\.\d+:\w+:[^\]]*\]/
function signalLines(text) {
  const lines = []
  let inWarning = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (/^Electron Security Warning/.test(line)) inWarning = true
    if (!line) inWarning = false
    if (line && !inWarning && !NOISE.test(line)) lines.push(line)
  }
  return lines
}
function firstError(result, timeout) {
  const signal = signalLines(result.err)[0]
  if (result.timedOut)
    return `超时（${timeout} ms），已终止进程树${signal ? '；' + signal : ''}`
  if (result.error) return result.error.message
  return signal || `退出码 ${result.code}${result.signal ? '（' + result.signal + '）' : ''}`
}
function detail(result) {
  return result.output
    .replace(/\s+$/, '')
    .split(/\r?\n/)
    .slice(-DETAIL_LINES)
    .join('\n')
}

async function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error.message + '\n' + USAGE)
    return 1
  }
  if (options.help) {
    console.log(USAGE + '\n退出码：0 全部通过，1 有失败，3 无交互桌面（受阻）。')
    return 0
  }
  const selected = options.only.length
    ? TESTS.filter((name) => options.only.some((s) => name.includes(s)))
    : TESTS
  if (!selected.length) {
    console.error(`没有匹配「${options.only.join(', ')}」的测试。可选：\n` + TESTS.map((t) => '  ' + t).join('\n'))
    return 1
  }
  const redact = createRedactor()
  if (options.list) {
    console.log(
      table(
        ['测试', '文件'],
        selected.map((name) => [name, existsSync(path.join(root, name)) ? '存在' : '缺失']),
      ),
    )
    return 0
  }
  if (!existsSync(path.join(root, MAIN_BUNDLE))) {
    console.error('请先运行 pnpm build（缺少 ' + MAIN_BUNDLE + '）')
    return 1
  }
  let exe
  try {
    exe = electronPath()
  } catch (error) {
    console.error(error.message)
    return 1
  }

  const resultOf = (name, status, ms, error) => [name, status, ms == null ? '—' : `${ms} ms`, error ?? '—']
  const summary = (rows, extra) => {
    const count = (status) => rows.filter((r) => r[1] === status).length
    return `通过 ${count('通过')} · 失败 ${count('失败')} · 受阻 ${count('受阻')} · 缺失 ${count('缺失')}${extra ? ' · ' + extra : ''}`
  }

  // 1. 桌面探测：退出 3 表示没有交互桌面，所有窗口测试记为受阻。
  const probeDir = mkdtempSync(path.join(tmpdir(), 'qd-probe-'))
  process.stdout.write('桌面探测 … ')
  const probe = await runElectron(exe, [PROBE], PROBE_TIMEOUT, { [PROBE_DIR_ENV]: probeDir })
  try {
    rmSync(probeDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  } catch {}
  if (probe.code === EXIT_BLOCKED) {
    const reason = signalLines(probe.err)[0]
    console.error(`\n受阻：无交互桌面${reason ? '（' + redact(reason) + '）' : ''}`)
    const blocked = TESTS.map((name) =>
      resultOf(name, existsSync(path.join(root, name)) ? '受阻' : '缺失', null, '受阻：无交互桌面'),
    )
    console.log(table(['测试', '结果', '耗时', '首个错误行'], blocked))
    console.log(summary(blocked))
    return EXIT_BLOCKED
  }
  if (probe.code !== 0) {
    console.error(`\n桌面探测失败：` + redact(firstError(probe, PROBE_TIMEOUT)))
    console.error(redact(detail(probe)))
    return 1
  }
  process.stdout.write('可用\n')

  // 2. 逐个运行。
  const rows = []
  let failed = 0
  for (const name of selected) {
    if (!existsSync(path.join(root, name))) {
      rows.push(resultOf(name, '缺失', null, '尚未创建，已跳过'))
      continue
    }
    process.stdout.write(`运行 ${name} … `)
    const result = await runElectron(exe, [name], options.timeout)
    const ok = result.code === 0 && !result.timedOut
    const error = ok ? undefined : clip(redact(firstError(result, options.timeout)), 100)
    process.stdout.write(`${ok ? '通过' : '失败'}，${result.ms} ms\n`)
    if (!ok) {
      failed++
      if (result.output.trim()) console.error(redact(detail(result)))
    }
    rows.push(resultOf(name, ok ? '通过' : '失败', result.ms, error))
  }
  console.log(table(['测试', '结果', '耗时', '首个错误行'], rows))
  console.log(summary(rows, failed ? `${failed} 项失败` : ''))
  if (!rows.some((r) => r[1] === '通过' || r[1] === '失败')) {
    console.error('没有可运行的测试：所选文件均不存在。')
    return 1
  }
  return failed ? 1 : 0
}

function finish(code) {
  // 输出冲刷后再退出，避免残留的管道句柄让进程挂着。
  process.stdout.write('', () => process.exit(code))
}
main().then(finish, (error) => {
  console.error(error.message)
  finish(1)
})
