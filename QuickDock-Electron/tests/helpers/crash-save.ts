// Child process for crash injection: saves a draft and kills itself at a commit boundary.
// Usage: node --import tsx tests/helpers/crash-save.ts <directory> <stage> <name>
import { ConfigStore } from '../../src/main/config/store'

async function main() {
  const [directory, stage, name] = process.argv.slice(2)
  const store = new ConfigStore(directory, (at) => {
    if (at === stage) process.kill(process.pid, 'SIGKILL')
  })
  const loaded = await store.load()
  if (loaded.warning) throw Error(loaded.warning)
  // The parent uses this marker to know the process reached the save.
  console.log('loaded ' + loaded.revision)
  const item = { ...loaded.items[0], name }
  const result = await store.save({ revision: loaded.revision, items: [item] })
  console.log(JSON.stringify({ ok: result.ok, revision: store.current().revision }))
}
main().catch((e) => {
  console.error(e)
  process.exit(3)
})
