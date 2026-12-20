import { expect, test } from 'bun:test'
import { PickerRow } from './omp/schema'
import { exceedsContext, modelDetail, modelIndex, modelItems, modelKey, modelPosition } from './model-picker'

const model = { provider: 'local', id: 'team/model', name: 'Small', contextWindow: 8192 }

test('roles and limits stay with the exact provider, including model ids containing slashes', () => {
  const other = { ...model, provider: 'remote', contextWindow: 128000 }
  const roles = [{ role: 'slow', label: 'Slow' }]
  const index = modelIndex([model, other], [{ provider: 'local', id: model.id, name: '', roles }])
  expect(index.get('local/team/model')).toEqual({ ...model, roles })
  expect(index.get('remote/team/model')).toEqual(other)
})

const remote = { ...model, provider: 'remote' }
const other = { ...model, id: 'other', name: 'Other' }
const localKey = modelKey(model)
const remoteKey = modelKey(remote)
const otherKey = modelKey(other)
const labels = (items: { key: string, heading?: string }[]) => items.map(item => item.heading ?? item.key)

test('the active session window wins over stale catalogue limits, not for a namesake on another route', () => {
  const index = modelIndex([model, remote], [remote, model], model, 922000)
  expect(index.get(localKey)?.contextWindow).toBe(922000)
  expect(index.get(remoteKey)?.contextWindow).toBe(8192)
})

test('no available stars leaves the usual order, even if the unavailable current model is saved', () => {
  const index = modelIndex([remote, model], [model, remote], other)
  for (const favourites of [[], [otherKey]]) {
    const list = modelItems(index, { favourites })
    expect(labels(list.items)).toEqual([localKey, remoteKey])
    expect(list.total).toBe(2)
  }
})

test('late catalogue adds off-page stars once and keeps the highlighted identity across both moves', () => {
  const page = Array.from({ length: 100 }, (_, i) => ({ ...model, id: String(i) }))
  const first = page[0]!
  const favourites = [remoteKey, modelKey(first), remoteKey]
  const initial = modelItems(modelIndex([], page), { favourites })
  expect(labels(initial.items).slice(0, 4)).toEqual(['Favorited', 'local/0', 'All', 'local/1'])
  const focused = initial.items[3]!.key
  const index = modelIndex([remote, ...page.toReversed()], page)
  const loaded = modelItems(index, { favourites })
  expect(labels(loaded.items).slice(0, 5)).toEqual(['Favorited', remoteKey, 'local/0', 'All', 'local/1'])
  expect(loaded.total).toBe(101)
  expect(modelPosition(loaded.items, focused)).toBe(4)
  expect(modelPosition(loaded.items)).toBe(1)
  const unstarred = modelItems(index, { favourites: [modelKey(first)] })
  expect(modelPosition(unstarred.items, remoteKey)).toBe(102)
  expect(modelPosition(unstarred.items, 'gone')).toBe(1)
})

test('offline stars use saved order, omit empty groups and respect provider, search and stars-only', () => {
  const index = modelIndex([model, other, remote], [])
  const favourites = [remoteKey, localKey]
  expect(labels(modelItems(index, { favourites }).items)).toEqual(['Favorited', remoteKey, localKey, 'All', otherKey])
  expect(labels(modelItems(index, { favourites, provider: 'local' }).items)).toEqual(['Favorited', localKey, 'All', otherKey])
  expect(labels(modelItems(index, { favourites, search: 'SMALL' }).items)).toEqual(['Favorited', remoteKey, localKey])
  expect(labels(modelItems(index, { favourites, search: 'other' }).items)).toEqual([otherKey])
  expect(labels(modelItems(index, { favourites, onlyFavourites: true }).items)).toEqual(['Favorited', remoteKey, localKey])
  expect(labels(modelItems(index, { favourites: [otherKey, ...favourites] }).items)).toEqual(['Favorited', otherKey, remoteKey, localKey])
  expect(modelItems(index, { favourites, search: 'other', onlyFavourites: true }).items).toEqual([])
})

test('server matches define membership even for nonliteral queries, with metadata intact', () => {
  const roles = [{ role: 'fast', label: 'Fast' }]
  const index = modelIndex([other, model, remote], [{ ...model, roles }])
  const matches = [other, { provider: 'local', id: model.id, name: '', overContext: true }, other]
  const filter = { favourites: [remoteKey, localKey], search: 'alias', matches }
  const list = modelItems(index, filter)
  expect(labels(list.items)).toEqual(['Favorited', localKey, 'All', otherKey])
  expect(list.total).toBe(2)
  expect(list.items[1]).toMatchObject({ row: { ...model, roles, overContext: true } })
  expect(modelItems(index, { ...filter, provider: 'remote' }).items).toEqual([])
  expect(modelItems(index, { ...filter, matches: [] }).items).toEqual([])
})

test('Recent stays chronological and quick roles sharing a starred model remain separate', () => {
  const recent = [other, remote, model]
  const index = modelIndex([], recent)
  const favourites = [localKey, remoteKey]
  expect(labels(modelItems(index, { favourites, recent }).items)).toEqual([otherKey, remoteKey, localKey])
  const matches = ['fast', 'slow'].map(role => PickerRow.parse({ ...model, role }))
  const { items } = modelItems(index, { favourites, matches, search: '@' })
  expect(items.map(item => 'row' in item && item.row.roles?.[0]?.label)).toEqual(['@fast', '@slow'])
  expect(modelPosition(items, items[1]!.key)).toBe(1)
})

test('respect the ranked warning; derive it only when both limits are known', () => {
  expect(exceedsContext(model, 8192)).toBe(false)
  expect(exceedsContext(model, 8193)).toBe(true)
  expect(exceedsContext({ ...model, overContext: false }, 9000)).toBe(false)
  expect(exceedsContext({ ...model, overContext: true })).toBe(true)
  expect(exceedsContext({ ...model, contextWindow: undefined }, 9000)).toBe(false)
  expect(exceedsContext(model)).toBe(false)
})

test('details omit missing costs without hiding known zero prices or inventing capabilities', () => {
  expect(modelDetail(model)).toBe('')
  expect(modelDetail({ ...model, cost: { input: 0 } })).toBe('$0 in per 1M')
  expect(modelDetail({ ...model, pricingStatus: 'included', input: ['audio'], cost: { input: 3 } })).toBe('Included (list price: $3 in per 1M) · Audio')
  expect(modelDetail({ ...model, pricingStatus: 'unknown', cost: { input: 0 } })).toBe('Price unknown')
  expect(modelDetail({ ...model, reasoning: true, thinkingLevel: 'high', input: ['image'], cost: { output: 1.25 } })).toBe('$1.25 out per 1M · Thinking high · Images')
})
