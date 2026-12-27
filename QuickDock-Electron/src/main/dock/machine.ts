type Point = { x: number; y: number }
type Sample = Point & { t: number }
export class Machine {
  shown = false
  private armedAt?: number
  private dragAt?: number
  private left?: number
  private last = 0
  private dwell?: number
  private points: Sample[] = []
  reset() {
    this.shown = false
    this.dragAt = undefined
    this.armedAt = this.left = this.dwell = undefined
    this.points = []
  }
  tick(
    t: number,
    p: Point,
    hot: boolean,
    inside: boolean,
    blocked: boolean,
    delay = 150,
    dragging = false,
  ) {
    if (!this.shown && t - this.last > 600) this.reset()
    this.last = t
    if (!dragging || !hot || blocked) this.dragAt = undefined
    if (!this.shown && dragging && hot && !blocked) {
      this.dragAt ??= t
      this.dwell = undefined
      this.points = []
      if (t - this.dragAt >= 120) this.shown = true
      return this.shown
    }
    if (this.shown) {
      if (inside) this.left = undefined
      else if (t - (this.left ??= t) >= 400) this.reset()
    } else if (!hot) {
      this.armedAt ??= t
      this.dwell = undefined
      this.points = []
    } else if (blocked || this.armedAt === undefined || t - this.armedAt < 400) {
      this.points = []
      this.dwell = undefined
    } else {
      this.dwell ??= t
      this.points.push({ ...p, t })
      this.points = this.points.filter((a) => t - a.t <= 600)
      const ref = this.points.filter((a) => t - a.t >= 100).pop()
      if (
        t - this.dwell >= Math.max(100, delay) &&
        ref &&
        this.points.every((a) => a.t < ref.t || (p.x - a.x) ** 2 + (p.y - a.y) ** 2 <= 225)
      )
        this.shown = true
    }
    return this.shown
  }
}
