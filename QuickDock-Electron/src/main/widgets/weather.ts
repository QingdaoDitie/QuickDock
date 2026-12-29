import { app, net } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseXiaomi, xiaomiCity } from './xiaomi'
import type { Prefs, WidgetData, WeatherSource, City } from '../../shared/contracts'
async function fetchData(base: string, params: Record<string, string>, signal?: AbortSignal) {
  const response = await net.fetch(base + '?' + new URLSearchParams(params), {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(9000)]) : AbortSignal.timeout(9000),
    credentials: 'omit',
  })
  if (!response.ok) throw Error('天气服务暂不可用 ' + response.status)
  return response.json()
}
const mi = 'https://weatherapi.market.xiaomi.com/wtr-v3/'
export async function cities(name: string, source: WeatherSource): Promise<City[]> {
  if (source === 'xiaomi') {
    const rows = await fetchData(mi + 'location/city/search', { name, locale: 'zh_cn' })
    return Array.isArray(rows) ? rows.slice(0, 8).map(xiaomiCity) : []
  }
  const data = await fetchData('https://geocoding-api.open-meteo.com/v1/search', {
    name,
    language: 'zh',
    count: '8',
  })
  return (data.results ?? []).map(
    (r: { name: string; admin1: string; country: string; latitude: number; longitude: number }) => ({
      name: [r.name, r.admin1, r.country].filter(Boolean).join(' · '),
      lat: r.latitude,
      lon: r.longitude,
    }),
  )
}
async function xiaomiForecast(p: Prefs, signal?: AbortSignal) {
  const coords = { latitude: p.lat.toFixed(2), longitude: p.lon.toFixed(2), locale: 'zh_cn' }
  const locationKey =
    p.locationKey ||
    xiaomiCity(await fetchData(mi + 'location/city/geo', coords, signal)).locationKey!
  if (signal?.aborted) throw Error('已取消')
  // Fixed client parameters used by the public WTR v3 request format.
  const raw = await fetchData(mi + 'weather/all', {
    ...coords,
    locationKey,
    days: '7',
    isGlobal: 'false',
    appKey: 'weather20151024',
    sign: 'zUFJoAR2ZVrDy1vF3D07',
  }, signal)
  return parseXiaomi(raw)
}
function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(Error('已取消'))
    }
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
  })
}
type Forecast = NonNullable<WidgetData['weather']>
export async function forecast(p: Prefs, signal?: AbortSignal): Promise<Forecast> {
  if (signal?.aborted) throw Error('已取消')
  const path = join(app.getPath('userData'), 'profile', 'weather-' + p.weatherSource + '-cache.json')
  const key = [p.weatherSource, p.lat.toFixed(2), p.lon.toFixed(2), p.locationKey].join(',')
  const cache = await readFile(path, 'utf8')
    .then((raw) => JSON.parse(raw))
    .catch(() => null)
  if (signal?.aborted) throw Error('已取消')
  const age = Date.now() - cache?.updated
  const usable =
    cache?.key === key &&
    cache.version === 2 &&
    cache.weather?.source === p.weatherSource &&
    age >= 0 &&
    age < 6 * 3600000 &&
    Array.isArray(cache?.weather?.days) &&
    Array.isArray(cache?.weather?.hours)
  if (usable && age < Math.min(300000, p.interval * 60000)) return cache.weather
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const weather = await (p.weatherSource === 'xiaomi'
        ? xiaomiForecast(p, signal)
        : fetchForecast(p, signal))
      if (signal?.aborted) throw Error('已取消')
      await writeFile(path, JSON.stringify({ version: 2, key, updated: Date.now(), weather })).catch(
        () => {},
      )
      return weather
    } catch (e) {
      if (signal?.aborted) throw e
      if (!attempt) await delay(1200, signal)
      else if (usable) return { ...cache.weather, stale: true }
      else throw e
    }
  }
  throw Error('天气不可用')
}
async function fetchForecast(p: Prefs, signal?: AbortSignal): Promise<NonNullable<WidgetData['weather']>> {
  const {
    current: c,
    daily: d,
    hourly: h,
  } = await fetchData('https://api.open-meteo.com/v1/forecast', {
    latitude: p.lat.toFixed(2),
    longitude: p.lon.toFixed(2),
    timezone: 'auto',
    forecast_days: '7',
    current: 'temperature_2m,weather_code,relative_humidity_2m,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    hourly: 'precipitation_probability',
  }, signal)
  if (!Number.isFinite(c.temperature_2m) || !d.time.length) throw Error('没有预报')
  const i = h.time.findIndex((t: string) => t >= c.time)
  return {
    source: 'openmeteo',
    rainSoon: i >= 0 && h.precipitation_probability.slice(i, i + 2).some((v: number) => v >= 60),
    temp: Math.round(c.temperature_2m),
    code: c.weather_code,
    humidity: c.relative_humidity_2m,
    wind: Math.round(c.wind_speed_10m),
    time: c.time,
    days: d.time.map((t: string, i: number) => ({
      date: t.slice(5),
      min: Math.round(d.temperature_2m_min[i]),
      max: Math.round(d.temperature_2m_max[i]),
      rain: d.precipitation_probability_max[i] ?? null,
      code: d.weather_code[i],
    })),
    hours: i < 0 ? [] : h.precipitation_probability.slice(i, i + 12),
  }
}
