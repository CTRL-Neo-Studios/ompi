// One way to say a failure of something the user just did (plans/W26-error-handling.md §3.1):
// a toast, "Couldn't <what>", with the reason under it; "That didn't work" when the action has
// no better name. `useReport()(what)` is the handler for `background` and `.catch`.
import { errorText } from '~/utils/background'

export function useReport(): (what?: string) => (e: unknown) => void {
  const toast = useToast()
  return what => (e) => {
    toast.add({ title: what ? `Couldn't ${what}` : 'That didn\'t work', description: errorText(e), color: 'error' })
  }
}
