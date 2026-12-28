import { powerMonitor, screen } from 'electron'
import { defaults } from '../../shared/prefs'
import { Machine } from './machine'
import { readInputFactory, dragButtonFactory } from '../platform/windows'

export const layout = { prefs: defaults, count: 0, height: 64, display: 0 }
export function bounds() {
  const area = (
    screen.getAllDisplays().find((d) => d.id === layout.display) ?? screen.getPrimaryDisplay()
  ).workArea
  const p = layout.prefs
  // Compact widgets and a larger hit area change the width the renderer will ask for.
  const compact = +p.compactWidgets
  const extras =
    +p.weather * (compact ? 50 : 100) +
    +p.device * (compact ? 64 : 100) +
    +p.music * 46 +
    +p.quota * (compact ? 64 : 88)
  const actions = 130 + (Number(p.showSearch) + Number(p.showAdd)) * 37
  const width = Math.min(
    area.width,
    Math.max(
      490,
      Math.min(
        1100,
        Math.max(1, layout.count) * (p.size + p.gap + 12 + (p.largeTargets ? 8 : 0)) +
          extras +
          actions,
      ),
    ),
  )
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y,
    width,
    height: layout.height + 14,
  }
}
export function controller(
  change: (v: boolean) => void,
  relocate: () => void,
  warn: (s: string) => void,
  // While paused the hot zone and top-edge drops stay inert; an already shown Dock still hides normally.
  paused: () => boolean = () => false,
) {
  const machine = new Machine()
  let locked = false,
    sleeping = false,
    editing = false,
    rect = bounds()
  const read = readInputFactory()
  const dragButton = dragButtonFactory()
  let notified = false,
    previewUntil = 0
  function hide() {
    previewUntil = 0
    machine.reset()
    change(false)
  }
  function move() {
    hide()
    rect = bounds()
    relocate()
  }
  const lock = () => {
      locked = true
      hide()
    },
    unlock = () => {
      locked = false
      hide()
    }
  const suspend = () => {
      sleeping = true
      hide()
    },
    resume = () => {
      sleeping = false
      move()
    }
  powerMonitor
    .on('lock-screen', lock)
    .on('unlock-screen', unlock)
    .on('suspend', suspend)
    .on('resume', resume)
  screen.on('display-added', move).on('display-removed', move).on('display-metrics-changed', move)
  const timer = setInterval(() => {
    if (locked || sleeping) return
    const p = screen.getCursorScreenPoint(),
      x = p.x - rect.x,
      y = p.y - rect.y
    const display =
      layout.prefs.screen === 'cursor' ? screen.getDisplayNearestPoint(p) : screen.getPrimaryDisplay()
    if (!machine.shown && layout.display !== display.id) {
      layout.display = display.id
      move()
      return
    }
    const button = y >= 0 && y <= Math.max(layout.height, 12) && dragButton()
    const dragging = button === true
    const atTop =
      dragging &&
      p.x >= display.workArea.x &&
      p.x < display.workArea.x + display.workArea.width &&
      y <= 12
    const hot =
      !paused() &&
      (atTop ||
        (!editing &&
          Math.abs(x - rect.width / 2) <= (display.workArea.width * layout.prefs.hotWidth) / 200 &&
          y >= 0 &&
          y <= layout.prefs.edge))
    const inside = (dragging || (x >= 0 && x <= rect.width)) && y >= 0 && y <= layout.height
    let blocked = false
    if (hot && !machine.shown) {
      try {
        if (!read) throw Error()
        blocked = button === 'moving' || read()
      } catch {
        if (!notified) warn('全屏和拖动检测不可用，仍可从托盘管理入口')
        notified = true
      }
    }
    if (previewUntil > performance.now()) return
    const before = machine.shown
    const visible = machine.tick(
      performance.now(),
      p,
      hot,
      inside,
      blocked,
      layout.prefs.delay,
      dragging,
    )
    if (before !== visible) change(visible)
  }, 33)
  return {
    preview(ms = 3500) {
      if (editing || locked || sleeping) return
      const display =
        layout.prefs.screen === 'cursor'
          ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
          : screen.getPrimaryDisplay()
      if (layout.display !== display.id) {
        layout.display = display.id
        rect = bounds()
        relocate()
      }
      previewUntil = performance.now() + ms
      machine.shown = true
      change(true)
    },
    move,
    hide,
    edit(value: boolean) {
      editing = value
      hide()
    },
    dispose() {
      clearInterval(timer)
      screen.off('display-added', move).off('display-removed', move).off('display-metrics-changed', move)
      powerMonitor
        .off('lock-screen', lock)
        .off('unlock-screen', unlock)
        .off('suspend', suspend)
        .off('resume', resume)
    },
  }
}
