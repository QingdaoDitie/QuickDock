import type { City, WidgetData } from '../../shared/contracts'

type Value<T> = { value: T }
type Range = { from: string; to: string }
type XiaomiForecast = {
  alerts?: { alertId?: string; title?: string; detail?: string; pubTime?: string; endTime?: string }[]
  minutely?: {
    precipitation?: {
      status?: number
      shortDescription?: string
      description?: string
      value?: number[]
      probability?: number[]
      pubTime?: string
    }
  }
  current: {
    pubTime: string
    temperature: Value<string>
    humidity: Value<string>
    weather: string
    wind: { speed: Value<string> }
  }
  forecastDaily: {
    temperature: Value<Range[]>
    weather: Value<Range[]>
    sunRiseSet: Value<Range[]>
    precipitationProbability?: Value<string[]>
  }
}
type XiaomiPlace = {
  name: string
  affiliation?: string
  latitude: string
  longitude: string
  locationKey: string
}
export function xiaomiCity(place: XiaomiPlace): City {
  const lat = Number(place.latitude),
    lon = Number(place.longitude)
  if (
    !place.name ||
    !place.locationKey ||
    !/^[\w:.-]{1,120}$/.test(place.locationKey) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  )
    throw Error('无效的城市信息')
  return {
    name: [place.name, place.affiliation].filter(Boolean).join(' · '),
    lat,
    lon,
    locationKey: place.locationKey,
  }
}

// Convert weathercn conditions to the WMO groups shared by both providers.
function condition(code: string) {
  const c = Number(code)
  if (c === 0) return 0
  if (c === 1) return 2
  if (c === 2) return 3
  if (c === 4 || c === 5) return 95
  if (c === 6 || (c >= 13 && c <= 17) || (c >= 26 && c <= 28) || c === 33) return 73
  if (c === 18 || c === 20 || c === 29 || c === 30 || (c >= 31 && c <= 32) || (c >= 53 && c <= 58))
    return 45
  if (c === 3 || (c >= 7 && c <= 12) || c === 19 || (c >= 21 && c <= 25) || c === 301) return 63
  return -1
}
function number(v: string) {
  if (v == null || !String(v).trim() || !Number.isFinite(Number(v))) throw Error('小米天气数据不完整')
  return Math.round(Number(v))
}
export function parseXiaomi({
  current: c,
  forecastDaily: d,
  alerts,
  minutely,
}: XiaomiForecast): NonNullable<WidgetData['weather']> {
  const days = d.temperature.value.slice(0, 7).map((day, i) => {
    const a = number(day.from),
      b = number(day.to)
    const rain = d.precipitationProbability?.value?.[i]
    return {
      date: d.sunRiseSet.value[i].from.slice(5, 10),
      min: Math.min(a, b),
      max: Math.max(a, b),
      code: condition(d.weather.value[i].from),
      rain: rain != null && String(rain).trim() && +rain >= 0 && +rain <= 100 ? Math.round(+rain) : null,
    }
  })
  if (!days.length || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(c.pubTime)) throw Error('小米天气暂无预报')
  const precip = minutely?.precipitation
  const fresh =
    precip?.status === 0 &&
    (!precip.pubTime || Math.abs(Date.parse(precip.pubTime) - Date.parse(c.pubTime)) <= 7200000)
  const rainSoon = !!(
    fresh &&
    (precip?.value?.some((v) => Number(v) > 0) || precip?.probability?.some((v) => Number(v) >= 60))
  )
  const label = fresh ? (precip?.shortDescription || precip?.description)?.slice(0, 120) : undefined
  const names: Record<string, string> = {
    '3': '阵雨',
    '4': '雷阵雨',
    '5': '雷雨伴冰雹',
    '6': '雨夹雪',
    '7': '小雨',
    '8': '中雨',
    '9': '大雨',
    '10': '暴雨',
    '11': '大暴雨',
    '12': '特大暴雨',
    '19': '冻雨',
    '21': '小到中雨',
    '22': '中到大雨',
    '23': '大到暴雨',
    '24': '暴雨到大暴雨',
    '25': '大暴雨到特大暴雨',
    '301': '雨',
  }
  return {
    source: 'xiaomi',
    alerts: Array.isArray(alerts)
      ? alerts.flatMap((a) =>
          a?.title && a.pubTime
            ? [
                {
                  id: a.alertId || a.title + a.pubTime,
                  title: a.title.slice(0, 120),
                  time: a.pubTime,
                  detail: (a.detail || '').slice(0, 1200),
                  expires: a.endTime,
                },
              ]
            : [],
        )
      : [],
    precipitation: label,
    rainSoon,
    rainState: names[c.weather],
    temp: number(c.temperature.value),
    humidity: number(c.humidity.value),
    wind: number(c.wind.speed.value),
    code: condition(c.weather),
    time: c.pubTime.slice(0, 16),
    days,
    hours: [],
  }
}
