import { describe, expect, test } from 'bun:test'
import { countProviders, providerIcon, providerInitials } from './providers'

describe('providers', () => {
  test('a brand icon by the start of the name', () => {
    expect(providerIcon('anthropic')).toBe('i-simple-icons-anthropic')
    expect(providerIcon('openai-codex')).toBe('i-simple-icons-openai')
    expect(providerIcon('Amazon-Bedrock')).toBe('i-simple-icons-amazonwebservices')
    expect(providerIcon('local')).toBeUndefined()
  })

  test('initials for the rest', () => {
    expect(providerInitials('local')).toBe('Lo')
    expect(providerInitials('z-ai')).toBe('ZA')
    expect(providerInitials('web')).toBe('We')
    expect(providerInitials('')).toBe('')
  })

  test('counts by provider, by name', () => {
    expect(countProviders([{ provider: 'openrouter' }, { provider: 'anthropic' }, { provider: 'openrouter' }])).toEqual([
      { id: 'anthropic', count: 1 },
      { id: 'openrouter', count: 2 },
    ])
  })
})
