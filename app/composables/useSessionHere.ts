// The session a part of the transcript belongs to, for components deep in a message (a task
// call's agents, a tool row's approval, an artifact card) that would otherwise need it handed
// down through every level.
import type { ComputedRef, InjectionKey } from 'vue'
import type { Session } from './useSession'
import { artifactTargets, firstCalls } from '~/utils/omp/artifacts'
import { approvalsByCall } from '~/utils/omp/live'
import type { ApprovalDialog } from '~/utils/omp/requests'
import type { Chip } from '~/utils/omp/mentions'
import { pendingCalls } from '~/utils/omp/transcript'

const KEY: InjectionKey<Session> = Symbol('session')
const APPROVAL: InjectionKey<(callId: string) => ApprovalDialog | undefined> = Symbol('approval')
const CREATED: InjectionKey<(name: string, callId: string) => boolean> = Symbol('created')
const KNOWN: InjectionKey<(name: string) => boolean> = Symbol('known artifact')
export const ARTIFACT_TIME: InjectionKey<() => number> = Symbol('artifact reference time')
/** A user message's mention chips by path (plans/W15 §3.2): `MessageItem` provides it, each
 *  `MentionChip` in its bubble reads it. */
export const MENTION_CHIPS: InjectionKey<(path: string) => Chip | undefined> = Symbol('mention chips')
const none = new Map<string, ApprovalDialog>()

export function provideSession(s: Session) {
  provide(KEY, s)
  // Which tool calls wait on an approval, so their rows can say so; the cards are in the request
  // slot. Persisted calls first: after a reload the call an approval is for is only in the entries.
  // Live calls are read only while a dialog is open, so streamed frames don't reach the rows.
  const byCall = computed(() => (s.dialogs.value.length ? approvalsByCall(s.dialogs.value, [...pendingCalls(s.items.value), ...s.live.value.tools.values()]) : none))
  provide(APPROVAL, id => byCall.value.get(id))

  // Saved calls only: a call of the turn still running made its artifact if no saved one did.
  const firsts = computed(() => firstCalls(s.items.value))
  const created = (name: string, callId: string) => (firsts.value.get(name) ?? callId) === callId
  provide(CREATED, created)
  provide(KNOWN, name => firsts.value.has(name))

  // D5 (plans/ARTIFACTS.md): the first artifact a turn creates opens on the stage, if this
  // session is in front, as soon as the model starts writing it, so the stage shows it coming;
  // later ones in the turn get a tab behind it (plans/W20-sidebar-tabs.md §3.2), and updates
  // don't take the view.
  const tabs = useTabs()
  const opened = new Set<string>()
  watch(s.settled, (settled) => {
    if (!settled) opened.clear()
  })
  watch(() => s.live.value.tools, (tools) => {
    for (const call of tools.values()) {
      if (call.status === 'error') continue
      for (const name of artifactTargets(call)) {
        if (opened.has(name) || !created(name, call.id)) continue
        if (tabs.activeSession.value === s) openView('artifact', name, undefined, opened.size > 0)
        opened.add(name)
      }
    }
  })
}
export const useSessionHere = () => inject(KEY, undefined)
/** The approval this tool call waits on. Each row reads its own, so only the row it concerns updates. */
export function useApproval(callId: () => string): ComputedRef<ApprovalDialog | undefined> {
  const of = inject(APPROVAL, () => undefined)
  return computed(() => of(callId()))
}
/** Whether a call made an artifact (rather than changed one). */
export const useArtifactCreated = () => inject(CREATED, () => true)
/** Whether a file name is an artifact omp made in this session: its name in a reply's text
 *  opens it (plans/W19-artifact-fold.md §3.3). */
export const useArtifactKnown = () => inject(KNOWN, () => false)
/** Below this component, no file name reads as an artifact's link. */
export const keepArtifactNames = () => provide(KNOWN, () => false)
