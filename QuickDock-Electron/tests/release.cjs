const { app } = require('electron')
const path = require('node:path'),
  fs = require('node:fs'),
  os = require('node:os'),
  assert = require('node:assert/strict')
const version = require('../package.json').version
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-update-'))
for (const key of ['userData', 'sessionData']) app.setPath(key, base)
const res = path.resolve(__dirname, '../dist', version, 'win-unpacked/resources')
async function run() {
  await app.whenReady()
  const asar = path.join(res, 'app.asar')
  const { NsisUpdater } = require(path.join(asar, 'node_modules/electron-updater'))
  const provider = { provider: 'github', owner: 'QingdaoDitie', repo: 'QuickDock' }
  for (const [key, value] of Object.entries(provider))
    assert.ok(fs.readFileSync(path.join(res, 'app-update.yml'), 'utf8').includes(key + ': ' + value))
  const updater = new NsisUpdater(provider)
  updater.forceDevUpdateConfig = true
  updater.autoDownload = false
  updater.logger = null
  updater.on('error', () => {})
  try {
    const result = await updater.checkForUpdates()
    assert.ok(result?.updateInfo.version)
    console.log('manifest version', result.updateInfo.version)
  } catch (e) {
    if (!/latest\.yml|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND/.test(String(e))) throw e
    console.log('Missing latest.yml on GitHub, recognized')
  }
}
run().then(
  () => app.exit(0),
  (e) => {
    console.error(String(e).slice(0, 500))
    app.exit(1)
  },
)
