import ClearContextModal from '~/components/ClearContextModal.vue'
import type { Session } from './useSession'

/** False leaves a typed /clear intact, including when the user takes input back instead. */
export function useClearContext() {
  const overlay = useOverlay()
  return async (session: Session, current: () => boolean) => {
    const choice = await session.context.clear(current, async (review, revised) => {
      const modal = overlay.create(ClearContextModal, { destroyOnClose: true })
      const answer = await modal.open({ review, revised, recover: session.queueSupported.value })
      return answer === 'clear' || answer === 'recover' ? answer : 'cancel'
    })
    if (choice === 'recover') {
      if (!current() || !session.context.idle.value || session.shellRunning.value || session.admitting.value || !session.queueSupported.value) {
        throw new Error('The session changed. Review the queue before taking messages back.')
      }
      await session.stopAndRecover()
    }
    return choice === 'clear'
  }
}
