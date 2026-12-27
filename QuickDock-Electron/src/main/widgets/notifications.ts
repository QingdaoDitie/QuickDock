import type { Prefs, WidgetData } from '../../shared/contracts'
type Forecast = NonNullable<WidgetData['weather']>
type Alert = NonNullable<Forecast['alerts']>[number]

export function currentAlerts(alerts: Alert[], now = Date.now()) {
  return alerts.filter((a) => {
    const issued = Date.parse(a.time)
    const expires = Date.parse(a.expires ?? '')
    return (
      Number.isFinite(issued) &&
      issued <= now &&
      (Number.isFinite(expires) ? expires > now : now - issued < 86400000)
    )
  })
}
export function rainLabel(code: number) {
  if (code >= 95) return '雷雨'
  if ([51, 53, 55, 56, 57].includes(code)) return '毛毛雨'
  if ([61, 80].includes(code)) return '小雨'
  if ([63, 81].includes(code)) return '中雨'
  if ([65, 82].includes(code)) return '大雨'
  if ([66, 67].includes(code)) return '冻雨'
  return ''
}
export class WeatherChanges {
  private seen = new Set<string>()
  private rain?: string
  private soon = false
  private site = ''
  update(p: Prefs, weather: Forecast, now = Date.now()) {
    if (weather.stale || !p.weather || weather.source !== p.weatherSource) return []
    const site = JSON.stringify([p.weatherSource, p.lat, p.lon, p.locationKey])
    if (this.site !== site) {
      this.site = site
      this.rain = undefined
      this.soon = false
      this.seen.clear()
    }
    const notices: string[] = []
    if (p.weatherAlerts && weather.source === 'xiaomi') {
      for (const a of currentAlerts(weather.alerts ?? [], now)) {
        if (this.seen.has(a.id)) continue
        this.seen.add(a.id)
        if (this.seen.size > 200) this.seen.delete(this.seen.values().next().value!)
        notices.push(a.title)
      }
    }
    if (!p.rainChanges) {
      this.rain = undefined
      this.soon = false
      return notices
    }
    if (weather.code < 0) return notices
    const rain = weather.rainState ?? rainLabel(weather.code)
    const soon = !rain && !!weather.rainSoon
    const city = p.city.split(' · ')[0]
    if (rain && rain !== this.rain)
      notices.push(city + ' · ' + (this.rain ? '降雨转为' : '当前有') + rain)
    if (!rain && this.rain) notices.push(city + ' · 降雨已停')
    if (soon && !this.soon)
      notices.push(city + ' · ' + (weather.precipitation || '未来两小时可能有降水'))
    this.rain = rain
    this.soon = soon
    return notices
  }
}
