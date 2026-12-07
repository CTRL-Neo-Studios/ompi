// What a session loads (plans/W5-project-inventory.md): the list omp's `/extensions` shows, from
// the bridge's `inventory` op, grouped and worded for the "Loaded" tab.
import { z } from 'zod'

const Item = z.object({
  id: z.string(),
  kind: z.string(),
  name: z.string(),
  displayName: z.string().optional().catch(undefined),
  description: z.string().optional().catch(undefined),
  trigger: z.string().optional().catch(undefined),
  path: z.string().catch(''),
  source: z.object({ provider: z.string().catch(''), providerName: z.string().catch(''), level: z.string().catch('user') }),
  // omp 19.4: active, disabled, shadowed.
  state: z.string().catch('active'),
})
export type InventoryItem = z.infer<typeof Item>
export const Inventory = z.object({ items: z.array(Item).catch([]) })

/** omp's kinds, in the order the tab lists them. A kind omp adds later goes under Other. */
const GROUPS: Record<string, string> = {
  'context-file': 'Context files',
  'skill': 'Skills',
  'rule': 'Rules',
  'mcp': 'MCP servers',
  'extension-module': 'Extensions',
  'slash-command': 'Commands',
  'prompt': 'Prompts',
  'instruction': 'Instructions',
  'hook': 'Hooks',
  'tool': 'Tools',
}

export interface InventoryGroup { kind: string, label: string, items: InventoryItem[] }

/** Items by kind, in `GROUPS` order, empty groups left out. Within a group the active ones come
 *  first, then by name. `query` keeps items whose name or description has it. */
export function inventoryGroups(items: readonly InventoryItem[], query = ''): InventoryGroup[] {
  const q = query.trim().toLowerCase()
  const shown = q ? items.filter(i => `${itemName(i)} ${i.description ?? ''}`.toLowerCase().includes(q)) : items
  const byKind = new Map<string, InventoryItem[]>()
  for (const i of shown) byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i])
  const order = [...Object.keys(GROUPS), ...[...byKind.keys()].filter(k => !(k in GROUPS))]
  return order.flatMap((kind) => {
    const list = byKind.get(kind)
    if (!list) return []
    list.sort((a, b) => Number(a.state !== 'active') - Number(b.state !== 'active') || itemName(a).localeCompare(itemName(b)))
    return [{ kind, label: GROUPS[kind] ?? 'Other', items: list }]
  })
}

/** A context file's name is omp's `project:AGENTS.md`; the file name says it. */
export const itemName = (i: InventoryItem): string => (i.kind === 'context-file' ? i.path.split('/').at(-1) || i.name : i.displayName || i.name)

/** Sources from other tools, by omp's provider id, for items in the user's own folders. */
const OTHER_TOOLS: Record<string, string> = {
  'agents': 'Your .agents folder',
  'claude': 'Claude Code',
  'claude-plugins': 'A Claude Code plugin',
  'codex': 'Codex',
  'opencode': 'OpenCode',
  'mcp-json': 'An mcp.json',
  'custom-context': 'Your extra context files',
}

/** Where an item comes from, in the user's words: the project, their omp folder, a plugin by its
 *  package name, omp itself, or another tool whose files omp also reads. */
export function sourceText(i: InventoryItem): string {
  const { provider, providerName, level } = i.source
  if (level === 'project') return provider === 'native' || provider === 'agents-md' ? 'This project' : `This project, from ${OTHER_TOOLS[provider] ?? providerName}`
  if (provider === 'native') return 'Your omp folder'
  // The package's own name: its scope (`@dietrichgebert/`) only crowds the row.
  if (provider === 'omp-plugins') return `${/\/node_modules\/(?:@[^/]+\/)?([^/]+)\//.exec(i.path)?.[1] ?? 'An omp'} plugin`
  if (providerName === 'Builtin Defaults' || level === 'native') return 'Built into omp'
  return OTHER_TOOLS[provider] ?? providerName
}

/** What a row says about its state; nothing when it is on. */
export function stateText(i: InventoryItem): string | undefined {
  if (i.state === 'disabled') return 'Off'
  if (i.state === 'shadowed') return 'Another copy wins'
  return undefined
}
