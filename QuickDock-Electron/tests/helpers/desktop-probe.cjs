// Desktop probe for the window-test runner (pnpm test:window:probe).
// Exit 0: a hidden BrowserWindow loaded its page, so an interactive desktop is available.
// Exit 3: no interactive desktop, or the window did not load within 10 seconds.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// Same isolation as the window tests: never touch the real profile.
// The runner passes an empty folder it removes after exit; a direct run makes its own.
const base = process.env.QUICKDOCK_PROBE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'qd-probe-'))
for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, base)

let stage = 'whenReady'
function leave(code, error) {
  clearTimeout(deadline)
  if (error)
    console.error('desktop probe failed at ' + stage + ': ' + String(error?.message ?? error))
  // Best effort only: Chromium still holds profile files until the process is gone.
  try {
    fs.rmSync(base, { recursive: true, force: true })
  } catch {}
  app.exit(code)
}
const fail = (error) => leave(3, error)
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
const deadline = setTimeout(() => fail(new Error('timed out after 10 s')), 10000)

app
  .whenReady()
  .then(async () => {
    stage = 'createWindow'
    const win = new BrowserWindow({ show: false, width: 200, height: 100 })
    await new Promise((resolve, reject) => {
      win.webContents.once('did-finish-load', resolve)
      win.webContents.once('did-fail-load', (_event, code, description) =>
        reject(new Error('did-fail-load ' + code + ' ' + description)),
      )
      stage = 'load'
      win.loadURL('data:text/html,<title>probe</title>').catch(reject)
    })
    console.log('desktop OK')
    leave(0)
  })
  .catch(fail)
