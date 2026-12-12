import { describe, expect, test } from 'bun:test'
import type { Agent } from './agents'
import { agentRows, agentTotals, rosterAgents } from './roster'
import type { RosterEntry } from './roster'

const agent = (id: string, status: Agent['status'] = 'completed', more: Partial<Agent> = {}): Agent =>
  ({ id, index: 0, kind: 'task', assignment: '', status, steps: [], toolCount: 0, requests: 0, cost: 0, durationMs: 0, spans: [], ...more })
const entry = (id: string, parentId = 'Main', more: Partial<RosterEntry> = {}): RosterEntry => ({ id, kind: 'sub', parentId, status: 'idle', ...more })
const shape = (rows: ReturnType<typeof agentRows>) => rows.map(r => `${'  '.repeat(r.depth)}${r.agent.id}${r.folded ? ' +' : ''}`)

describe('agentRows', () => {
  const agents = [agent('Docs'), agent('Outer'), agent('Outer.Inner', 'failed'), agent('Review', 'running'), agent('Review.Scout', 'running')]
  const roster = [entry('Docs'), entry('Outer'), entry('Review'), entry('Review.Scout', 'Review')]

  test('a tree by who started whom, working first; finished families fold, working ones stay open', () => {
    // `Outer.Inner` has no record: its name says who started it.
    expect(shape(agentRows(agents, roster, 'all', '', new Set()))).toEqual(['Review', '  Review.Scout', 'Docs', 'Outer +'])
  })

  test('the user\'s click flips a fold either way', () => {
    expect(shape(agentRows(agents, roster, 'all', '', new Set(['Outer', 'Review'])))).toEqual(['Review +', 'Docs', 'Outer', '  Outer.Inner'])
  })

  test('a filter or a search shows what it keeps with the agents above them, unfolded', () => {
    expect(shape(agentRows(agents, roster, 'failed', '', new Set()))).toEqual(['Outer', '  Outer.Inner'])
    expect(shape(agentRows(agents, roster, 'finished', '', new Set()))).toEqual(['Docs', 'Outer'])
    expect(shape(agentRows(agents, roster, 'all', 'scout', new Set()))).toEqual(['Review', '  Review.Scout'])
    expect(agentRows(agents, roster, 'working', 'docs', new Set())).toEqual([])
  })

  test('a parent the list doesn\'t hold leaves its agent at the top', () => {
    expect(shape(agentRows([agent('Gone.Child')], [entry('Gone.Child', 'Gone')], 'all', '', new Set()))).toEqual(['Gone.Child'])
  })
})

describe('rosterAgents', () => {
  test('an agent only omp\'s registry knows is listed from its record; one ompi knows keeps its live counts, and gets the record\'s when it has none', () => {
    const list = rosterAgents([agent('A', 'completed', { cost: 0.5, requests: 2 }), agent('C')], [entry('A', 'Main', { metrics: { tokens: 1, requests: 1, tools: 1, cost: 9, durationMs: 1 } }), entry('C', 'Main', { metrics: { tokens: 50, requests: 3, tools: 4, cost: 0.1, durationMs: 1 } }), entry('A.B', 'A', { status: 'parked', agent: 'scout', metrics: { tokens: 300, requests: 4, tools: 7, cost: 0.2, durationMs: 5000 } })])
    expect(list.map(a => [a.id, a.kind, a.status, a.cost, a.tokens, a.toolCount])).toEqual([['A', 'task', 'completed', 0.5, undefined, 0], ['C', 'task', 'completed', 0.1, 50, 4], ['A.B', 'scout', 'ended', 0.2, 300, 7]])
  })
})

describe('agentTotals', () => {
  test('the agents\' live spend beside the session\'s, whose own part omp counts apart', () => {
    const t = agentTotals([agent('A', 'running', { cost: 1, tokens: 1000 }), agent('B', 'completed', { cost: 0.5, tokens: 500 })], { session: 2.5, agents: 0.5 })
    expect(t).toEqual({ count: 2, working: 1, cost: 1.5, tokens: 1500, session: 3.5 })
    expect(agentTotals([], undefined).session).toBeUndefined()
  })
})
