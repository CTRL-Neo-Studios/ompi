import { describe, expect, test } from 'bun:test'
import { bytesToBase64, textToBase64url } from './base64'

describe('base64', () => {
  test('encodes a multi-megabyte image without throwing', () => {
    const bytes = new Uint8Array(5 * 1024 * 1024).map((_, i) => (i * 31) & 0xff)
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'))
  })

  test('base64url of UTF-8 text has no padding or +/', () => {
    const text = 'é?>~'.repeat(1000)
    expect(textToBase64url(text)).toBe(Buffer.from(text, 'utf8').toString('base64url'))
  })
})
