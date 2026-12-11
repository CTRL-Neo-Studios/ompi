// The other versions of an open conversation: the files it went back from, read by the host
// whenever the file shown or the files of its conversation change (plans/W29-conversations.md
// §3.2). Run inside the session's own scope (useTabs), so it ends with the session.
import { errorText, logError } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { sameFolder } from '~/utils/paths'
import { conversationOf } from '~/utils/sessions'
import type { Session } from './useSession'

export function watchVersions(s: Session): void {
  const ws = useWorkspaces()
  const others = computed(() => {
    const file = s.sessionFile.value
    const c = file ? conversationOf(ws.sessions.value, file) : undefined
    // Copies hold the same conversation as the file shown: only the others can differ.
    return c ? [c.meta, ...c.versions].map(m => m.file).filter(f => sameFolder(f) !== sameFolder(file!)) : []
  })
  watch([s.sessionFile, () => others.value.join('\n')], async ([file]) => {
    if (!file || !others.value.length) {
      s.versions.value = []
      return
    }
    try {
      s.versions.value = await host.sessionVersions(file, others.value)
    }
    catch (e) {
      logError(`Couldn't read the other versions of ${file}: ${errorText(e)}`)
    }
  }, { immediate: true })
}
