import { describe, expect, test } from 'bun:test'
import { isRunning, parseLspStatus, serverLook } from './servers'

describe('servers', () => {
  test('omp\'s language server report reads as servers, commas inside a state included', () => {
    expect(parseLspStatus('Language servers: typescript (ready), rust-analyzer (configured, not started), pyright (indexing: 40%)\nlspmux: installed but server not running')).toEqual([
      { name: 'typescript', state: 'ready' },
      { name: 'rust-analyzer', state: 'configured, not started' },
      { name: 'pyright', state: 'indexing: 40%' },
    ])
    expect(parseLspStatus('No language servers configured for this project')).toEqual([])
    expect(serverLook('ready')).toBe('ok')
    expect(serverLook('indexing: 40%')).toBe('busy')
    expect(serverLook('configured, not started')).toBe('off')
    expect(serverLook('unusable: no such component')).toBe('bad')
  })

  test('a service runs until it has exited or failed', () => {
    const s = (state: string) => ({ name: 'web', state, pids: [], restarts: 0 })
    expect(isRunning(s('ready'))).toBe(true)
    expect(isRunning(s('starting'))).toBe(true)
    expect(isRunning(s('exited'))).toBe(false)
    expect(isRunning(s('failed'))).toBe(false)
  })
})
