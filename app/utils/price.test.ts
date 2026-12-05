// bun test app/utils
import { expect, test } from 'bun:test'
import { formatPrice } from './price'

test('prices lose float noise and keep meaningful digits', () => {
  expect(formatPrice(0.049999999999999996)).toBe('$0.05')
  expect(formatPrice(0.39999999999999997)).toBe('$0.4')
  expect(formatPrice(0.15)).toBe('$0.15')
  expect(formatPrice(15)).toBe('$15')
  expect(formatPrice(0.0175)).toBe('$0.0175')
  expect(formatPrice(0)).toBe('$0')
  expect(formatPrice(Number.NaN)).toBe('?')
})
