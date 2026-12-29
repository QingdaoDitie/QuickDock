// Hot-zone coordinates use Electron screen DIPs (logical pixels), so a display's
// workArea and the cursor point already share scale and origin without scaleFactor math.
export type Point = { x: number; y: number }
export type WorkArea = { x: number; y: number; width: number; height: number }

export function hotZoneRect(area: WorkArea, hotWidth: number, edge: number) {
  const width = Math.min(area.width, Math.max(0, (area.width * hotWidth) / 100))
  return {
    x: area.x + (area.width - width) / 2,
    y: area.y,
    width,
    height: edge,
  }
}

export function inHotZone(point: Point, area: WorkArea, hotWidth: number, edge: number) {
  const zone = hotZoneRect(area, hotWidth, edge)
  return (
    point.x >= zone.x &&
    point.x < zone.x + zone.width &&
    point.y >= zone.y &&
    point.y <= zone.y + zone.height
  )
}

export function inTopDragZone(point: Point, area: WorkArea, height = 12) {
  return (
    point.x >= area.x &&
    point.x < area.x + area.width &&
    point.y >= area.y &&
    point.y <= area.y + height
  )
}

// Top-edge drag-to-summon and hover share pause/dialog guards; an open editor
// window intentionally does not disable edge summon.
export function edgeHotActive(opts: {
  point: Point
  workArea: WorkArea
  hotWidth: number
  edge: number
  dragging?: boolean
  paused: boolean
  dialogOpen: boolean
}) {
  if (opts.paused || opts.dialogOpen) return false
  if (opts.dragging && inTopDragZone(opts.point, opts.workArea)) return true
  return inHotZone(opts.point, opts.workArea, opts.hotWidth, opts.edge)
}
