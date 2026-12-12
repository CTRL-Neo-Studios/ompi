// omp's computer use in words (plans/W36-computer-use.md): what a `computer` call will do, for
// its approval card, and what omp is doing on the desktop now, for the live line. A call is a
// chain of the prelude's helpers (`window("24209")`, then `click(640, 401)`); a window names
// itself by id, so its app is looked up in what omp listed earlier (`windowApps`).
import type { ToolView } from './transcript'

export interface ChainStep { method: string, args: unknown[] }
export interface ComputerCall { action: string, chain: ChainStep[] }

/** The call in an approval's detail (`Arguments:\n{…}`), when it is one. */
export function computerCall(detail: string): ComputerCall | undefined {
  const at = detail.indexOf('{')
  if (at < 0) return undefined
  try {
    const v = JSON.parse(detail.slice(at)) as { action?: unknown, chain?: unknown }
    const chain = Array.isArray(v.chain) ? v.chain.filter((s): s is ChainStep => !!s && typeof s === 'object' && typeof (s as ChainStep).method === 'string').map(s => ({ method: s.method, args: Array.isArray(s.args) ? s.args : [] })) : []
    return { action: typeof v.action === 'string' ? v.action : '', chain }
  }
  catch {
    return undefined
  }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: unknown): string => (typeof v === 'number' ? String(Math.round(v)) : '?')
/** A text as the card quotes it: short, on one line. */
const quote = (v: unknown): string => {
  const t = (str(v) ?? '').replace(/\s+/g, ' ')
  return `“${t.length > 60 ? `${t.slice(0, 59)}…` : t}”`
}
/** A chord as macOS writes it: `cmd+shift+p` → ⌘⇧P. */
export function chordText(chord: string): string {
  const keys: Record<string, string> = { cmd: '⌘', command: '⌘', meta: '⌘', super: '⌘', ctrl: '⌃', control: '⌃', alt: '⌥', option: '⌥', opt: '⌥', shift: '⇧', enter: '↩', return: '↩', tab: '⇥', escape: 'Esc', esc: 'Esc', backspace: '⌫', delete: '⌦', space: 'Space', up: '↑', down: '↓', left: '←', right: '→' }
  return chord.split('+').map(k => keys[k.toLowerCase()] ?? (k.length === 1 ? k.toUpperCase() : k)).join('')
}

/** The app a chain targets: a window by filter (`{ app }`) or by id, through `apps`. */
function targetApp(chain: ChainStep[], apps: ReadonlyMap<string, string>): string | undefined {
  const win = chain.find(s => s.method === 'window' || s.method === 'focusedWindow')
  const arg = win?.args[0]
  if (arg && typeof arg === 'object') return str((arg as { app?: unknown }).app)
  return str(arg) && apps.get(str(arg)!)
}

/** What a computer call will do, as the card's question: "Click in Code at 320, 180?" */
export function computerAsk(call: ComputerCall | undefined, apps: ReadonlyMap<string, string> = new Map()): string {
  if (!call) return 'Use the computer?'
  if (call.action === 'run') return 'Run a script on the desktop?'
  if (call.action === 'act') return 'Act in a window?'
  const last = call.chain.at(-1)
  if (!last) return 'Use the computer?'
  const app = targetApp(call.chain, apps)
  const inApp = app ? ` in ${app}` : call.chain.some(s => s.method === 'window') ? ' in a window' : ''
  const intoApp = app ? ` into ${app}` : ''
  const onElement = call.chain.some(s => s.method === 'ref' || s.method === 'find' || s.method === 'elementAt' || s.method === 'focusedElement')
  const [a, b] = last.args
  switch (last.method) {
    case 'click':
      return onElement ? `Click a control${inApp}?` : `Click${inApp} at ${num(a)}, ${num(b)}?`
    case 'doubleClick':
      return onElement ? `Double-click a control${inApp}?` : `Double-click${inApp} at ${num(a)}, ${num(b)}?`
    case 'type':
      return `Type ${quote(a)}${intoApp}?`
    case 'press':
      return str(a) ? `Press ${chordText(str(a)!)}${inApp}?` : `Press a control${inApp}?`
    case 'move':
      return `Move the pointer${inApp}?`
    case 'drag':
      return `Drag${inApp}?`
    case 'scroll':
      return `Scroll${inApp}?`
    case 'setValue':
      return `Set a field${inApp} to ${quote(a)}?`
    case 'selectText':
      return `Select ${quote(a)}${inApp}?`
    case 'focus':
      return `Focus a control${inApp}?`
    case 'perform':
      return `${str(a) ?? 'Act on a control'}${inApp}?`
    case 'raise':
      return `Bring ${app ?? 'a window'} to the front?`
    case 'bringToCurrentSpace':
      return `Move ${app ?? 'a window'} to this desktop?`
    case 'holdKeys':
      return `Hold ${Array.isArray(a) ? a.map(k => chordText(String(k))).join(' ') : 'keys'}${inApp}?`
    case 'holdMouse':
      return `Hold the mouse button${inApp}?`
    case 'menu.select':
      return `Choose ${(Array.isArray(a) ? a : last.args).map(String).join(' › ')}${inApp}?`
    case 'menu.items':
      return `Read the menus${inApp}?`
    case 'clipboard.write':
      return 'Put text on the clipboard?'
    case 'apps.open':
      return `Open ${str(a) ?? 'an app'}?`
    case 'control.acquire':
      return 'Take the keyboard and mouse?'
    case 'control.release':
      return 'Give back the keyboard and mouse?'
    default:
      return `Use the computer (${last.method})?`
  }
}

/** Window ids and their apps, from what omp listed or printed: `{'id': '80', …, 'app': 'Notes'}`,
 *  `<computer.Window id='24209' app='Tern'>`, or JSON. shortcut: read from text, the id within a
 *  few fields before its app; a listing that puts the app first goes unread (the card then says
 *  "a window"). Read what omp returns as data if it ever sends it. */
export function windowApps(texts: Iterable<string>): Map<string, string> {
  const apps = new Map<string, string>()
  const RE = /\bid['"]?\s*[:=]\s*['"](\d+)['"][^{}<>]{0,200}?\bapp['"]?\s*[:=]\s*['"]([^'"]+)['"]/g
  for (const t of texts) {
    for (const m of t.matchAll(RE)) apps.set(m[1]!, m[2]!)
  }
  return apps
}

/** The text tool calls returned or printed so far: where omp's window listings are. */
export function toolTexts(tools: Iterable<ToolView>): string[] {
  const out: string[] = []
  for (const t of tools) {
    for (const b of t.result?.content ?? []) if (b.type === 'text') out.push(b.text)
    const cells = (t.result?.details as { cells?: { output?: unknown }[] } | undefined)?.cells ?? []
    for (const c of cells) if (typeof c.output === 'string') out.push(c.output)
  }
  return out
}

/** The prelude's helpers that move the pointer, type, or take the controls. */
const INPUT = ['click', 'doubleClick', 'type', 'press', 'move', 'drag', 'scroll', 'setValue', 'selectText', 'focus', 'perform', 'raise', 'holdKeys', 'holdMouse', 'select', 'acquire', 'open', 'bringToCurrentSpace']
const INPUT_CALL = new RegExp(`\\.(${INPUT.join('|')})\\(`)

/** The computer calls an eval call has made so far, as its status events say
 *  (`desktop.window("24209").click(640,401)`). */
function computerEvents(tool: ToolView): { detail?: string, error?: string }[] {
  const details = tool.result?.details as { cells?: { statusEvents?: { op?: string, detail?: string, error?: string }[] }[] } | undefined
  return (details?.cells ?? []).flatMap(c => c.statusEvents ?? []).filter(e => e.op === 'computer')
}

/** omp at the controls now (W36 §3.3): the app of the input call a running eval call is on, or
 *  "" when it can't be named; undefined while omp sends no input. shortcut: the newest status
 *  event stands for the call in flight, so the line also stays while the script does other work
 *  after an input call, until its next desktop call or its end. */
export function computerAtWork(tools: Iterable<ToolView>, apps: ReadonlyMap<string, string>): string | undefined {
  for (const t of tools) {
    if (t.name !== 'eval' || t.status !== 'running') continue
    const last = computerEvents(t).at(-1)
    if (!last?.detail || last.error || !INPUT_CALL.test(last.detail)) continue
    const id = /window\("(\d+)"\)/.exec(last.detail)?.[1]
    return (id && apps.get(id)) ?? ''
  }
  return undefined
}
