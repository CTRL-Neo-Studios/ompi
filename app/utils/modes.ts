// Modes: how the agent should work in a session. Build, Plan and Creator are built in; custom
// modes are instructions plus an optional model and thinking level, stored by ompi (omp has no
// modes).

export interface Mode {
  id: string
  name: string
  /** Plan mode: omp's plan-mode route through the bridge. */
  plan: boolean
  /** Joined to the system prompt of every request while the mode is active. */
  instructions?: string
  /** `provider/id` to switch to when the mode is chosen. */
  model?: string
  /** Thinking level to set when the mode is chosen. */
  thinking?: string
  icon?: string
  /** Creator Mode (plans/W24-creator-mode.md): the bridge's own instructions for making plugins,
   *  the made-plugins folder to write in, and its offer tool. */
  creator?: boolean
}

export const BUILD: Mode = { id: 'build', name: 'Build', plan: false, icon: 'i-lucide-hammer' }
export const PLAN: Mode = { id: 'plan', name: 'Plan', plan: true, icon: 'i-lucide-map' }
export const CREATOR: Mode = { id: 'creator', name: 'Creator', plan: false, icon: 'i-lucide-wand-sparkles', creator: true }
export const BUILTIN_MODES: readonly Mode[] = [BUILD, PLAN, CREATOR]

/** The mode list: built-ins first, then custom ones by name. */
export function allModes(custom: readonly Mode[]): Mode[] {
  return [...BUILTIN_MODES, ...[...custom].sort((a, b) => a.name.localeCompare(b.name))]
}

/** A custom mode as the editor saves it: trimmed, with blanks dropped. Throws on a missing name
 *  or a name a built-in already uses. */
export function cleanMode(m: Mode, custom: readonly Mode[]): Mode {
  const name = m.name.trim()
  if (!name) throw new Error('A mode needs a name.')
  if (BUILTIN_MODES.some(b => b.name.toLowerCase() === name.toLowerCase()) || custom.some(c => c.id !== m.id && c.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`There is already a mode called ${name}.`)
  }
  const model = m.model?.trim()
  if (model && !/^[^/\s]+\/\S+$/.test(model)) throw new Error('The model must be written provider/id, e.g. anthropic/claude-sonnet-5-5.')
  return {
    id: m.id,
    name,
    plan: m.plan,
    ...(m.instructions?.trim() ? { instructions: m.instructions.trim() } : {}),
    ...(model ? { model } : {}),
    ...(m.thinking?.trim() ? { thinking: m.thinking.trim() } : {}),
    icon: m.icon ?? 'i-lucide-sparkles',
  }
}
