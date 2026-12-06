// The session a part of the transcript belongs to, for components deep in a message (a task
// call's agents, a tool row's approval) that would otherwise need it handed down through every level.
import type { ComputedRef, InjectionKey } from 'vue'
import type { Session } from './useSession'
import { approvalsByCall } from '~/utils/omp/live'
import type { ApprovalDialog } from '~/utils/omp/requests'
import { pendingCalls } from '~/utils/omp/transcript'

const KEY: InjectionKey<Session> = Symbol('session')
const APPROVAL: InjectionKey<(callId: string) => ApprovalDialog | undefined> = Symbol('approval')
const none = new Map<string, ApprovalDialog>()

export function provideSession(s: Session) {
  provide(KEY, s)
  // Which tool calls wait on an approval, so their rows can say so; the cards are in the request
  // slot. Persisted calls first: after a reload the call an approval is for is only in the entries.
  // Live calls are read only while a dialog is open, so streamed frames don't reach the rows.
  const byCall = computed(() => (s.dialogs.value.length ? approvalsByCall(s.dialogs.value, [...pendingCalls(s.items.value), ...s.live.value.tools.values()]) : none))
  provide(APPROVAL, id => byCall.value.get(id))
}
export const useSessionHere = () => inject(KEY, undefined)
/** The approval this tool call waits on. Each row reads its own, so only the row it concerns updates. */
export function useApproval(callId: () => string): ComputedRef<ApprovalDialog | undefined> {
  const of = inject(APPROVAL, () => undefined)
  return computed(() => of(callId()))
}
