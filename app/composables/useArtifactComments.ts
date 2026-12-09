// The comments on one document artifact (plans/W14-artifacts.md §3.3): read from its log in the
// session folder, and the user's side of it written there. omp's side arrives through its
// comments tool; the stage loads them again when a call to it ends.
import type { Session } from '~/composables/useSession'
import { commentId, foldComments } from '~/utils/omp/comments'
import type { CommentEvent, Thread } from '~/utils/omp/comments'
import { host } from '~/utils/omp/host'

type Anchor = Pick<Thread, 'quote' | 'prefix' | 'suffix'>

export function useArtifactComments(session: Session, name: () => string) {
  const threads = ref<Thread[]>([])
  const file = () => {
    const f = session.sessionFile.value
    if (!f) throw new Error('This session isn\'t saved yet.')
    return f
  }
  async function load(): Promise<void> {
    if (session.sessionFile.value) threads.value = foldComments(await host.artifactComments(file(), name()))
  }
  async function put(e: CommentEvent): Promise<void> {
    await host.artifactComment(file(), name(), e)
    await load()
  }
  return {
    threads,
    load,
    /** A new thread by the user; its id. */
    async add(anchor: Anchor, text: string): Promise<string> {
      const id = commentId()
      await put({ type: 'thread', id, at: Date.now(), by: 'user', ...anchor, text })
      return id
    },
    reply: (id: string, text: string) => put({ type: 'reply', id, at: Date.now(), by: 'user', text }),
    resolve: (id: string) => put({ type: 'resolve', id, at: Date.now() }),
    reopen: (id: string) => put({ type: 'reopen', id, at: Date.now() }),
    remove: (id: string) => put({ type: 'delete', id, at: Date.now() }),
  }
}
