// bun test app/utils/omp/memory.test.ts
import { expect, test } from 'bun:test'
import { turnText } from './memory'

test('a kept turn reads as dialogue; other memories as they are', () => {
  const kept = '[role: user]\nWhen do we ship?\n[user:end]\n\n[role: assistant]\n[timestamp: 2026-12-07]\nOn Fridays.\nAfter the tests.\n[assistant:end]'
  expect(turnText(kept)).toBe('You: When do we ship?\nomp: On Fridays.\nAfter the tests.')
  expect(turnText('Deploys happen on Fridays.')).toBe('Deploys happen on Fridays.')
  expect(turnText(kept.replaceAll('\n', '\r\n'))).toBe('You: When do we ship?\nomp: On Fridays.\r\nAfter the tests.')
})
