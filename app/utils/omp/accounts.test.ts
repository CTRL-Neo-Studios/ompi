// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import type { Account, LoginProvider } from './accounts'
import { accountGroups } from './accounts'

const p = (id: string, name: string, authenticated = false): LoginProvider => ({ id, name, available: true, authenticated })
const a = (provider: string, credentialId: number, label: string, type: Account['type'] = 'oauth'): Account => ({ credentialId, provider, label, detail: '', type, active: credentialId === 1 })

describe('accounts', () => {
  test('a store two sign-in routes share shows once, under its own name; the rest are not signed in', () => {
    const providers = [p('anthropic', 'Anthropic (Claude Pro/Max)', true), p('anthropic-long-lived', 'Anthropic (1-year token)', true), p('google', 'Gemini API key', true), p('zai', 'Z.AI (API key)')]
    const me = a('anthropic', 1, 'me@example.com')
    const { signedIn, others } = accountGroups(providers, {
      'anthropic': [me, a('anthropic', 2, 'work@example.com')],
      'anthropic-long-lived': [me],
      'google': [a('google', 1, 'API key #1', 'api_key')],
      'zai': [],
    })
    expect(signedIn.map(g => [g.provider, g.name, g.accounts.map(x => x.label)])).toEqual([
      ['anthropic', 'Anthropic (Claude Pro/Max)', ['me@example.com', 'work@example.com']],
      ['google', 'Gemini API key', ['API key #1']],
    ])
    expect(others.map(x => x.id)).toEqual(['zai'])
  })

  test('an authenticated route whose credentials live elsewhere is not offered again', () => {
    const { signedIn, others } = accountGroups([p('anthropic-long-lived', 'Anthropic (1-year token)', true)], { 'anthropic-long-lived': [a('anthropic', 1, 'me')] })
    expect(signedIn.map(g => [g.provider, g.name])).toEqual([['anthropic', 'Anthropic (1-year token)']])
    expect(others).toEqual([])
  })
})
