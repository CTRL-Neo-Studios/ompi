import { expect, test } from 'bun:test'
import { downloaded } from './setup'

test('a download says how far it is, and never past its end', () => {
  expect(downloaded(0, 367_841_344)).toEqual({ text: '0 of 368 MB', percent: 0, done: false })
  expect(downloaded(122_130_432, 367_841_344)).toEqual({ text: '122 of 368 MB', percent: 33, done: false })
  expect(downloaded(367_841_343, 367_841_344)).toMatchObject({ percent: 99, done: false })
  expect(downloaded(367_841_344, 367_841_344)).toMatchObject({ percent: 100, done: true })
  // The musl build is another size than the one asked about.
  expect(downloaded(380_000_000, 367_841_344)).toEqual({ text: '368 of 368 MB', percent: 100, done: true })
})

test('without a total it counts what arrived', () => {
  expect(downloaded(0, null)).toEqual({ text: '', done: false })
  expect(downloaded(45_965_312)).toEqual({ text: '46 MB', done: false })
})
