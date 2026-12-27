import type { Check, Item, Snapshot } from '../../shared/contracts'

export async function refreshChecks(
  source: Snapshot,
  check: (item: Item) => Promise<Check>,
  current: () => boolean,
  publish: () => void,
) {
  const queue = source.items.slice()
  let timer: ReturnType<typeof setTimeout> | undefined
  function flush() {
    if (!timer) return
    clearTimeout(timer)
    timer = undefined
    if (current()) publish()
  }
  async function worker() {
    while (queue.length && current()) {
      const item = queue.shift()!
      const result = await check(item)
      if (!current()) return
      const old = source.checks[item.id]
      if (old?.state === result.state && old.message === result.message) continue
      source.checks[item.id] = result
      // Batch cache hits but let fast results through while slow paths are pending.
      timer ??= setTimeout(flush, 40)
    }
  }
  try {
    await Promise.all([worker(), worker()])
  } finally {
    flush()
  }
}
