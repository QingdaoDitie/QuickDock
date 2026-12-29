import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaults, validatePrefs } from '../src/shared/prefs'
import { encode, decode } from '../src/main/config/codec'
import { ConfigStore } from '../src/main/config/store'
import {
  hotZoneRect,
  inHotZone,
  inTopDragZone,
  edgeHotActive,
} from '../src/main/dock/hotzone'
import { nativeDialogOpen, trackDialog } from '../src/main/dock/dialogs'

test('横向触发宽度默认 50%，范围 5–100，并经 SQLite 与 JSON 持久化', async () => {
  assert.equal(defaults.hotWidth, 50)
  assert.equal(validatePrefs({ tools: [] }).hotWidth, 50)
  assert.equal(validatePrefs({ tools: [], hotWidth: 5 }).hotWidth, 5)
  assert.equal(validatePrefs({ tools: [], hotWidth: 100 }).hotWidth, 100)
  for (const bad of [4, 101, NaN, '50']) assert.throws(() => validatePrefs({ tools: [], hotWidth: bad }))

  const root = await mkdtemp(join(tmpdir(), 'qd-hotzone-'))
  try {
    const store = new ConfigStore(root)
    const loaded = await store.load()
    assert.equal(loaded.prefs!.hotWidth, 50)
    const prefs = { ...loaded.prefs!, hotWidth: 80 }
    const saved = await store.save({ revision: loaded.revision, items: loaded.items, prefs })
    assert.equal(saved.ok, true)
    const reopened = new ConfigStore(root)
    assert.equal((await reopened.load()).prefs!.hotWidth, 80)
    assert.equal(decode(encode([], prefs)).prefs!.hotWidth, 80)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('热区按目标显示器工作区居中，支持负坐标多屏、DPI 逻辑像素与全宽', () => {
  // Negative-origin secondary display at 150% scale: Electron already reports DIPs.
  const area = { x: -2560, y: -40, width: 2560, height: 1440 }
  const half = hotZoneRect(area, 50, 4)
  assert.deepEqual(half, { x: -1920, y: -40, width: 1280, height: 4 })
  assert.equal(inHotZone({ x: -1920, y: -40 }, area, 50, 4), true)
  assert.equal(inHotZone({ x: -639, y: -40 }, area, 50, 4), false)
  assert.equal(inHotZone({ x: -1280, y: -36 }, area, 50, 4), true)
  assert.equal(inHotZone({ x: -1280, y: -35 }, area, 50, 4), false)
  assert.equal(inHotZone({ x: -1280, y: -41 }, area, 50, 4), false)

  // Far outside the Dock window width still triggers on the configured work-area percentage.
  assert.equal(inHotZone({ x: area.x + 100, y: area.y + 2 }, area, 100, 4), true)
  assert.equal(inHotZone({ x: area.x - 1, y: area.y + 2 }, area, 100, 4), false)
  assert.equal(inTopDragZone({ x: area.x, y: area.y + 12 }, area), true)
  assert.equal(inTopDragZone({ x: area.x - 1, y: area.y + 5 }, area), false)
})

test('暂停和原生对话框同时阻止悬停与拖放唤出', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1040 }
  const base = { workArea, hotWidth: 50, edge: 4 }
  // No editor/editing flag participates in edgeHotActive: an open editor never blocks summon.
  assert.equal(edgeHotActive({ ...base, point: { x: 960, y: 2 }, paused: false, dialogOpen: false }), true)
  assert.equal(edgeHotActive({ ...base, point: { x: 100, y: 2 }, paused: false, dialogOpen: false }), false)

  // Pausing and native dialogs also guard drag-to-top.
  for (const guard of [{ paused: true, dialogOpen: false }, { paused: false, dialogOpen: true }]) {
    assert.equal(edgeHotActive({ ...base, ...guard, point: { x: 960, y: 2 } }), false)
    assert.equal(edgeHotActive({ ...base, ...guard, point: { x: 100, y: 6 }, dragging: true }), false)
  }
  assert.equal(edgeHotActive({ ...base, point: { x: 100, y: 6 }, dragging: true, paused: false, dialogOpen: false }), true)
})

test('异步原生对话框计数在并发与失败后归零', async () => {
  assert.equal(nativeDialogOpen(), false)
  let release!: () => void
  const pending = new Promise<void>((resolve) => (release = resolve))
  const a = trackDialog(pending)
  const b = trackDialog(Promise.reject(new Error('cancelled')))
  assert.equal(nativeDialogOpen(), true)
  await assert.rejects(b, /cancelled/)
  assert.equal(nativeDialogOpen(), true)
  release()
  await a
  assert.equal(nativeDialogOpen(), false)
})
