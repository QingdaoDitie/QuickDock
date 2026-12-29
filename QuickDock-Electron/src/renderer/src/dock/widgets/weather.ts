import { Sun, CloudSun, CloudRain, Snowflake, CloudLightning, Cloud, CloudFog } from '@lucide/vue'

export function condition(code: number) {
  if (code < 0) return ['未知', Cloud] as const
  if (code === 0) return ['晴', Sun] as const
  if (code <= 2) return ['多云', CloudSun] as const
  if (code === 3) return ['阴', Cloud] as const
  if (code === 45 || code === 48) return ['雾', CloudFog] as const
  if (code >= 95) return ['雷雨', CloudLightning] as const
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['雪', Snowflake] as const
  return ['雨', CloudRain] as const
}
