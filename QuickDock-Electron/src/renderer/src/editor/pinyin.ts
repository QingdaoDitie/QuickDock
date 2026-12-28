import type { Pinyin } from '../../../shared/search'

// Tone marks are dropped and ü becomes v, the way readers type it.
const flat = (syllable: string) =>
  syllable
    .normalize('NFD')
    .replace(/u\u0308/g, 'v')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
// zh, ch and sh count as one initial, but the bare first letter is offered too: both "cq" and "chq" find 重庆.
const heads = (syllable: string) => {
  const digraph = /^(zh|ch|sh)/.exec(syllable)?.[0]
  return digraph ? [digraph, digraph[0]] : [syllable[0] ?? '']
}

// The dictionary is large, so it is imported only when the search tab is first opened.
export async function loadPinyin(): Promise<Pinyin> {
  const { pinyin } = await import('pinyin-pro')
  return (text) => {
    const tokens = pinyin(text, { type: 'all', toneType: 'none' })
    let out = [['', '']]
    for (const token of tokens) {
      // Alternate readings of polyphonic characters fan out into extra variants;
      // non-Chinese characters pass through lowercased and spaces are dropped.
      const readings = token.isZh
        ? [...new Set([token.pinyin, ...token.polyphonic].map(flat).filter(Boolean))]
        : [/\S/.test(token.origin) ? token.origin.toLowerCase() : '']
      const next: string[][] = []
      for (const [full, initials] of out) {
        for (const syllable of readings.length ? readings : ['']) {
          for (const head of heads(syllable)) {
            if (next.length >= 16) break
            next.push([full + syllable, initials + head])
          }
          if (next.length >= 16) break
        }
        if (next.length >= 16) break
      }
      out = next
    }
    return {
      full: [...new Set(out.map((v) => v[0]))],
      initials: [...new Set(out.map((v) => v[1]))],
    }
  }
}
