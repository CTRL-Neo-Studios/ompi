// bun test app/utils
import { expect, test } from 'bun:test'
import { allModes, cleanMode } from './modes'

test('built-ins come first, custom modes by name', () => {
  const list = allModes([{ id: 'w', name: 'Writing', plan: false }, { id: 'd', name: 'Discuss', plan: false }])
  expect(list.map(m => m.name)).toEqual(['Build', 'Plan', 'Creator', 'Discuss', 'Writing'])
})

test('saving a mode trims it and refuses clashes and bad models', () => {
  expect(cleanMode({ id: 'w', name: ' Writing ', plan: false, instructions: '  Prose only. ', model: '' }, [])).toEqual({
    id: 'w', name: 'Writing', plan: false, instructions: 'Prose only.', icon: 'i-lucide-sparkles',
  })
  expect(() => cleanMode({ id: 'x', name: 'plan', plan: false }, [])).toThrow('already a mode')
  expect(() => cleanMode({ id: 'x', name: 'Writing', plan: false }, [{ id: 'w', name: 'Writing', plan: false }])).toThrow('already a mode')
  expect(() => cleanMode({ id: 'x', name: 'Fast', plan: false, model: 'haiku' }, [])).toThrow('provider/id')
  expect(cleanMode({ id: 'x', name: 'Fast', plan: false, model: 'anthropic/claude-haiku-5-5' }, []).model).toBe('anthropic/claude-haiku-5-5')
})
