// Run after pnpm build on Windows. Only a locally compiled, non-elevated probe is launched.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { setTimeout: wait } = require('node:timers/promises')
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'QuickDock-launch-'))
const directory = path.join(base, '便携 工具')
const config = path.join(base, 'electron-v1')
fs.mkdirSync(directory)
fs.mkdirSync(config)
const file = path.join(directory, 'Launch Probe.exe')
const output = path.join(directory, 'working-directory.txt')
const source = path.join(base, 'Probe.cs')
fs.writeFileSync(
  source,
  'using System; using System.IO; class Probe { static void Main() { File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "working-directory.txt"), Environment.CurrentDirectory); } }',
)
execFileSync(
  path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  ['/nologo', '/target:winexe', '/out:' + file, source],
  { windowsHide: true },
)
const settings = {
  weather: false,
  music: false,
  device: false,
  quota: false,
  tools: [
    { id: 'probe', name: 'Probe', path: file, enabled: true },
    { id: 'disabled', name: 'Disabled', path: file, enabled: false },
    { id: 'missing', name: 'Missing', path: path.join(directory, 'missing.exe'), enabled: true },
  ],
}
fs.writeFileSync(
  path.join(config, 'config.json'),
  JSON.stringify({ Version: 1, items: [], Settings: settings }),
)
for (const key of ['userData', 'sessionData', 'appData']) app.setPath(key, base)
process.argv.push('--preview')
require('../out/main/index.js')
async function run() {
  await app.whenReady()
  let dock
  for (let i = 0; i < 100; i++) {
    dock = BrowserWindow.getAllWindows().find(
      (w) => w.isVisible() && w.webContents.getURL().endsWith('#dock'),
    )
    if (dock) break
    await wait(100)
  }
  assert.ok(dock)
  const launch = (id) =>
    dock.webContents.executeJavaScript('window.quickDock.tool(' + JSON.stringify(id) + ')')
  assert.equal((await launch('disabled')).code, 'NOT_FOUND')
  const missing = await launch('missing')
  assert.equal(missing.code, 'LAUNCH')
  assert.match(missing.message, /Missing/)
  const result = await launch('probe')
  assert.ok(result.ok, result.message)
  for (let i = 0; i < 100 && !fs.existsSync(output); i++) await wait(100)
  assert.ok(fs.existsSync(output), 'The probe did not start')
  assert.equal(
    fs.realpathSync.native(fs.readFileSync(output, 'utf8')).toLowerCase(),
    fs.realpathSync.native(directory).toLowerCase(),
  )
  console.log(
    'PASS Windows tool launch, Unicode/space path, working directory, missing/disabled entries',
  )
}
run().then(
  () => app.quit(),
  (err) => {
    console.error(err)
    app.exit(1)
  },
)
