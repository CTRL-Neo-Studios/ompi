import type { Model, PickerRow } from './omp/schema'
import { formatPrice } from './price'

export const modelKey = (m: PickerRow) => `${m.provider}/${m.id}`

// The ranked page carries roles and warnings, the catalogue carries capabilities and limits.
export function modelIndex(catalog: Model[], ranked: PickerRow[], current?: Model) {
  const index = new Map<string, Model & PickerRow>()
  if (current) index.set(modelKey(current), current)
  for (const m of catalog) index.set(modelKey(m), m)
  for (const row of ranked) {
    const key = modelKey(row)
    const m = index.get(key)
    index.set(key, m ? { ...m, ...row, name: row.name || m.name } : row)
  }
  return index
}

export function exceedsContext(m: Model & PickerRow, tokens?: number) {
  return m.overContext ?? (tokens !== undefined && !!m.contextWindow && tokens > m.contextWindow)
}

export function modelDetail(m: Model & PickerRow) {
  const { input, output } = m.cost ?? {}
  const prices = [input !== undefined && `${formatPrice(input)} in`, output !== undefined && `${formatPrice(output)} out`].filter(Boolean)
  const rate = prices.length ? `${prices.join(' / ')} per 1M` : ''
  const pricing = { free: 'Free', included: rate ? `Included (list price: ${rate})` : 'Included', variable: 'Price varies', unknown: 'Price unknown' }
  return [
    m.pricingStatus ? pricing[m.pricingStatus] : rate,
    m.thinkingLevel ? `Thinking ${m.thinkingLevel}` : m.reasoning && 'Thinking',
    m.input?.includes('image') && 'Images',
    m.input?.includes('audio') && 'Audio',
    m.roles?.map(r => r.label).join(', '),
  ].filter(Boolean).join(' · ')
}
