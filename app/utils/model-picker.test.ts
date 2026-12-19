import { expect, test } from 'bun:test'
import { exceedsContext, modelDetail, modelIndex } from './model-picker'

const model = { provider: 'local', id: 'team/model', name: 'Small', contextWindow: 8192 }

test('roles and limits stay with the exact provider, including model ids containing slashes', () => {
  const other = { ...model, provider: 'remote', contextWindow: 128000 }
  const roles = [{ role: 'slow', label: 'Slow' }]
  const index = modelIndex([model, other], [{ provider: 'local', id: model.id, name: '', roles }])
  expect(index.get('local/team/model')).toEqual({ ...model, roles })
  expect(index.get('remote/team/model')).toEqual(other)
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
