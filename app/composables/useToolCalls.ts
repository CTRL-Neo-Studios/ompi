// Whether a conversation shows its routine tool calls: the session's own choice, else the setting
// (plans/W78-calmer-workspace.md §4). The header, the palette and the right-click menu share it.
import type { Session } from './useSession'
import { useSettings } from './useSettings'

export const toolCallsHidden = (s: Session): boolean => s.toolsHidden.value ?? useSettings().settings.value.transcript.tools === 'hidden'
export const toggleToolCalls = (s: Session): void => void (s.toolsHidden.value = !toolCallsHidden(s))
export const toolCallsItem = (s: Session) => ({
  label: toolCallsHidden(s) ? 'Show tool calls' : 'Hide tool calls',
  icon: 'i-lucide-wrench',
  onSelect: () => toggleToolCalls(s),
})
