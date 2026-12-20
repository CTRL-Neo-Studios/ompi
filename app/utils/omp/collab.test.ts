import { expect, test } from 'bun:test'
import { browserInvite } from './collab'
import { routeSlash } from './slash'
import { expandPastes } from './composer-extras'

const room = 'example-room'
const view = `${room}.${'a'.repeat(43)}`
const control = `${room}.${'b'.repeat(64)}`
const link = `https://my.omp.sh/#${view}`

test('browser invites preserve the fragment, client origin and level of access', () => {
  expect(browserInvite(` ${link} `)?.access).toBe('view')
  for (const relay of ['relay.test', 'wss://relay.test:8080', 'ws://127.0.0.1:7475']) {
    const url = `https://client.test/guest/#${relay}/r/${control}`
    const found = browserInvite(url)
    expect(found?.url.href).toBe(url)
    expect(found?.url.origin).toBe('https://client.test')
    expect(found?.access).toBe('control')
  }
  expect(browserInvite(`http://[::1]:8000/#${view.replace('.', '%23')}`)?.access).toBe('view')
})

test('terminal codes, direct relays and unsafe or malformed URLs are not browser invites', () => {
  for (const bad of [view, `relay.test/r/${view}`, `wss://relay.test/r/${view}`, `https://relay.test/r/${view}`,
    `https://host/?secret#${view}`, `https://user:pass@host/#${view}`, `https://host/#ws://relay.test/r/${view}`,
    `http://localhost.evil.test/#${view}`, `http://127.0.0.1@evil.test/#${view}`, `file:///tmp/#${view}`,
    `javascript:alert(1)#${view}`, `https://host/#relay.test/wrong/${view}`, `https://host/#bad.${'a'.repeat(43)}`,
    'https://my.omp.sh/#help', link.slice(0, -1), link + 'x', link + '\nmore']) {
    expect(browserInvite(bad)).toBeUndefined()
  }
})

test('expanded invites stay local on Send and Follow up; agent, attached and scheduled messages are refused', () => {
  const command = `/join ${link}`
  const expanded = expandPastes('[Pasted 1 lines #1]', new Map([[1, { text: command, wrapped: false }]]))
  expect(routeSlash(expanded, false)).toEqual({ kind: 'local', name: 'join', args: link })
  expect(routeSlash(`  /JoIn:${link}`, false)).toEqual({ kind: 'local', name: 'join', args: link })
  for (const text of [expanded, '/collab view', '/leave', '/JOIN secret', '/collab:list']) expect(routeSlash(text, true).kind).toBe('refuse')
  for (const prefix of ['[Image #1] ', '/queue ', '/plan ', '? ', '/btw ', '<ATT id="1">\n', '/queue:/plan\t? /btw:']) {
    for (const name of ['join', 'CoLlAb', 'LEAVE']) {
      const route = routeSlash(`${prefix}/${name}:private`, false)
      expect(route.kind).toBe('refuse')
      expect(JSON.stringify(route)).not.toContain('private')
    }
  }
  expect(routeSlash(`open ${link}`, false).kind).toBe('refuse')
  expect(routeSlash('/joined this group', false).kind).toBe('send')
  expect(routeSlash('explain /collab and https://example.org/#topic', true).kind).toBe('send')
})
