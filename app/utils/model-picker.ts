import type { Model, PickerRow } from './omp/schema'
import { formatPrice } from './price'
import { matchWords, searchTerms } from './search'

export const modelKey = (m: PickerRow) => `${m.provider}/${m.id}`

function mergeRow(model: Model | undefined, row: PickerRow) {
  return model ? { ...model, ...row, name: row.name || model.name } : row
}

// Seed in ranked order. Updating an existing key with catalogue details doesn't reorder it.
export function modelIndex(catalog: Model[], ranked: PickerRow[], current?: Model, effectiveWindow?: number) {
  const index = new Map<string, Model & PickerRow>()
  for (const row of ranked) index.set(modelKey(row), row)
  for (const m of catalog) {
    const key = modelKey(m)
    const row = index.get(key)
    index.set(key, row ? mergeRow(m, row) : m)
  }
  // The session can still be using a different window from the saved default.
  if (current) {
    const key = modelKey(current)
    const row = index.get(key)
    if (row) index.set(key, { ...mergeRow(current, row), contextWindow: effectiveWindow ?? row.contextWindow ?? current.contextWindow })
  }
  return index
}

export type ModelItem = { key: string, suffix: string, label: string, row: Model & PickerRow }
type Entry = ModelItem | { key: string, heading: string }
interface Filter {
  favourites: string[]
  provider?: string
  onlyFavourites?: boolean
  recent?: PickerRow[]
  search?: string
  matches?: PickerRow[]
}

export function modelItems(index: Map<string, Model & PickerRow>, filter: Filter): { items: Entry[], total: number } {
  const { favourites, provider, onlyFavourites, recent, search = '', matches } = filter
  const quick = matches && search.startsWith('@')
  const words = matches ? [] : searchTerms(search)
  const saved = new Map<string, ModelItem | undefined>()
  for (const key of favourites) saved.set(key, undefined)
  const others: ModelItem[] = []
  const seen = !quick && (recent || matches) ? new Set<string>() : undefined
  for (const source of recent ?? matches ?? index.values()) {
    if (provider && source.provider !== provider) continue
    const suffix = modelKey(source)
    if (seen?.has(suffix) || (onlyFavourites && !saved.has(suffix))) continue
    // @ results carry one role, not the default model's roles, level or current flag.
    const row = quick && source.role
      ? { ...index.get(suffix), ...source, roles: [{ role: source.role, label: `@${source.role}` }], thinkingLevel: source.thinkingLevel, current: source.current }
      : matches ? mergeRow(index.get(suffix), source) : recent ? index.get(suffix)! : source
    const label = row.name || row.id
    if (words.length && !matchWords(`${label} ${suffix}`, words)) continue
    seen?.add(suffix)
    // Quick roles can resolve to the same provider and ID. Keep each server row in place.
    const key = quick ? `${suffix}#${source.role ?? others.length}` : suffix
    const item = { key, suffix, label, row }
    if (!recent && !quick && saved.has(suffix)) saved.set(suffix, item)
    else others.push(item)
  }
  const items: Entry[] = []
  for (const item of saved.values()) {
    if (!item) continue
    if (!items.length) items.push({ key: 'favourites', heading: 'Favorited' })
    items.push(item)
  }
  if (!items.length) return { items: others, total: others.length }
  const total = items.length - 1 + others.length
  if (others.length) items.push({ key: 'all', heading: 'All' })
  return { items: items.concat(others), total }
}

export function modelPosition(items: Entry[], key?: string) {
  const found = key ? items.findIndex(item => item.key === key) : -1
  return found < 0 ? items.findIndex(item => 'row' in item) : found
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
