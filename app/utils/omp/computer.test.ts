import { describe, expect, test } from 'bun:test'
import { chordText, computerAsk, computerAtWork, computerCall, windowApps } from './computer'
import type { ToolView } from './transcript'

// The approval detail omp sends for a computer call (W36.0).
const detail = (chain: object[], action = 'call') => `Arguments:\n${JSON.stringify({ chain, action }, null, 2)}`
const ask = (chain: object[], apps = new Map<string, string>()) => computerAsk(computerCall(detail(chain)), apps)

describe('computerAsk', () => {
  const apps = new Map([['24209', 'Tern']])
  test('a call says what it does, in the app its window belongs to', () => {
    expect(ask([{ method: 'window', args: ['24209'] }, { method: 'click', args: [640, 401.4] }], apps)).toBe('Click in Tern at 640, 401?')
    expect(ask([{ method: 'window', args: [{ app: 'Code' }] }, { method: 'press', args: ['cmd+shift+p'] }])).toBe('Press ⌘⇧P in Code?')
    expect(ask([{ method: 'window', args: ['24209'] }, { method: 'type', args: ['Format Document'] }], apps)).toBe('Type “Format Document” into Tern?')
    expect(ask([{ method: 'window', args: ['7'] }, { method: 'menu.select', args: [['File', 'Export…']] }])).toBe('Choose File › Export… in a window?')
    expect(ask([{ method: 'window', args: ['24209'] }, { method: 'ref', args: ['e5'] }, { method: 'click', args: [] }], apps)).toBe('Click a control in Tern?')
  })
  test('calls on the desktop as a whole, and scripts', () => {
    expect(ask([{ method: 'control.acquire', args: [{ reason: 'drag' }] }])).toBe('Take the keyboard and mouse?')
    expect(ask([{ method: 'clipboard.write', args: ['x'] }])).toBe('Put text on the clipboard?')
    expect(computerAsk(computerCall(detail([], 'run')))).toBe('Run a script on the desktop?')
    expect(computerAsk(computerCall('not json'))).toBe('Use the computer?')
  })
  test('chords as macOS writes them', () => {
    expect(chordText('ctrl+alt+Delete')).toBe('⌃⌥⌦')
    expect(chordText('cmd+F5')).toBe('⌘F5')
    expect(chordText('enter')).toBe('↩')
  })
})

describe('windowApps', () => {
  test('what omp printed of its windows names their apps', () => {
    const apps = windowApps([
      '{\'id\': \'80\', \'title\': \'\', \'app\': \'Alcove\', \'x\': 444}',
      'win: <computer.Window id=\'24209\' app=\'Tern\'>',
      '[{"id":"5","title":"Notes","app":"Notes","x":0}]',
    ])
    expect([...apps]).toEqual([['80', 'Alcove'], ['24209', 'Tern'], ['5', 'Notes']])
  })
})

describe('computerAtWork', () => {
  const evalCall = (events: object[], status: ToolView['status'] = 'running'): ToolView => ({ id: 'c', name: 'eval', args: {}, status, result: { content: [], details: { cells: [{ statusEvents: events }] } } })
  const apps = new Map([['24209', 'Tern']])
  test('an input call in flight brings it, with its app', () => {
    expect(computerAtWork([evalCall([{ op: 'computer', detail: 'desktop.window("24209").click(640,401)' }])], apps)).toBe('Tern')
    expect(computerAtWork([evalCall([{ op: 'computer', detail: 'desktop.control.acquire({"reason":"x"})' }])], apps)).toBe('')
  })
  test('reads, a refused call, a finished call and other tools don\'t', () => {
    expect(computerAtWork([evalCall([{ op: 'computer', detail: 'desktop.window("24209").screenshot({"silent":true})' }])], apps)).toBeUndefined()
    expect(computerAtWork([evalCall([{ op: 'computer', detail: 'desktop.focusedWindow()' }])], apps)).toBeUndefined()
    expect(computerAtWork([evalCall([{ op: 'computer', error: 'Eval prelude call denied by user: computer' }])], apps)).toBeUndefined()
    expect(computerAtWork([evalCall([{ op: 'computer', detail: 'desktop.window("24209").click(1,2)' }], 'done')], apps)).toBeUndefined()
    expect(computerAtWork([evalCall([{ op: 'browser', detail: 'tab.click("a")' }])], apps)).toBeUndefined()
  })
})
