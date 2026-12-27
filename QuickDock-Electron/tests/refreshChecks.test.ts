import assert from 'node:assert/strict'
import test from 'node:test'
import { refreshChecks } from '../src/main/ipc/refreshChecks'
import type { Check, Snapshot } from '../src/shared/contracts'

function snapshot(count: number): Snapshot {
  const items = Array.from({ length: count }, (_, i) => ({
    id: String(i), type: 'App' as const, name: '', target: 'a.exe', arguments: '', workingDirectory: '',
  }))
  return { items, checks: {}, revision: 1 }
}
const valid: Check = { state: 'ok', message: '目标有效' }

test('32 项快速检查只发一次快照，结果不变时不发，消息变化时更新', async () => {
  const data = snapshot(32)
  let sent = 0
  const refresh = () => refreshChecks(data, async () => ({ ...valid }), () => true, () => sent++)
  await refresh()
  assert.equal(sent, 1)
  assert.equal(Object.keys(data.checks).length, 32)
  await refresh()
  assert.equal(sent, 1)
  data.checks['0'].message = '旧消息'
  await refresh()
  assert.equal(sent, 2)
})

test('慢路径不阻塞首批结果，切换快照后丢弃过期结果', async () => {
  const data = snapshot(2)
  let current = true
  let release!: (value: Check) => void
  const slow = new Promise<Check>((resolve) => { release = resolve })
  const sizes: number[] = []
  await refreshChecks(data, async (item) => item.id === '0' ? slow : valid, () => current, () => {
    sizes.push(Object.keys(data.checks).length)
    current = false
    release(valid)
  })
  assert.deepEqual(sizes, [1])
  assert.equal(data.checks['0'], undefined)
})
