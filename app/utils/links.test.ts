import { describe, expect, test } from 'bun:test'
import { linkAction, webUrl } from './links'

const BASE = 'tauri://localhost/'

describe('linkAction', () => {
  test('web and mail links open outside the app', () => {
    expect(linkAction('https://example.com/a?b=1', BASE)).toEqual({ open: 'https://example.com/a?b=1' })
    expect(linkAction('http://localhost:8080/', BASE)).toEqual({ open: 'http://localhost:8080/' })
    expect(linkAction('mailto:someone@example.com', BASE)).toEqual({ open: 'mailto:someone@example.com' })
  })

  test('relative links and other schemes never navigate the window', () => {
    expect(linkAction('src/foo.ts', BASE)).toBe('block')
    expect(linkAction('/docs', 'http://localhost:3000/')).toBe('block')
    expect(linkAction('file:///etc/passwd', BASE)).toBe('block')
    expect(linkAction('javascript:alert(1)', BASE)).toBe('block')
    expect(linkAction('tauri://localhost/other', BASE)).toBe('block')
    expect(linkAction('http://[bad', BASE)).toBe('block')
  })

  test('in-page anchors are left alone', () => {
    expect(linkAction('#section', BASE)).toBe('hash')
  })
})

describe('webUrl', () => {
  test('only http and https', () => {
    expect(webUrl('https://auth.example.com/device?code=1')).toBe('https://auth.example.com/device?code=1')
    expect(webUrl('file:///tmp/x')).toBeUndefined()
    expect(webUrl('not a url')).toBeUndefined()
    expect(webUrl(undefined)).toBeUndefined()
  })
})
