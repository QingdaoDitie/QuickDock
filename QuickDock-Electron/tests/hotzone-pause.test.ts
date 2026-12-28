import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hotzonePause, duration } from '../src/main/dock/pause'

test('P17 临时暂停热区：有效期内拦截热区、到期自动恢复、手动恢复清理定时器并通知', async () => {
  const notes: string[] = []
  let changes = 0
  const pause = hotzonePause((t) => notes.push(t), () => changes++)
  assert.equal(pause.active(), false)
  pause.pause(40)
  assert.equal(pause.active(), true)
  assert.ok(pause.remaining() > 0)
  assert.equal(notes.length, 1)
  assert.equal(changes, 1)
  await new Promise((r) => setTimeout(r, 70))
  assert.equal(pause.active(), false)
  assert.equal(notes.at(-1), '热区唤出已恢复')
  assert.equal(changes, 2)

  pause.pause(60_000)
  pause.pause(10 * 60_000) // extending replaces the previous timer
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(pause.active(), true, '旧定时器到期不会提前结束新暂停')
  pause.resume()
  assert.equal(pause.active(), false)
  pause.resume() // no-op when already resumed
  assert.equal(notes.at(-1), '热区唤出已恢复')
  pause.dispose()
  assert.equal(duration(60 * 60_000), '1 小时')
  assert.equal(duration(30 * 60_000), '30 分钟')
})
