import { computed, ref, shallowRef } from 'vue'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { openUrl } from '@tauri-apps/plugin-opener'
import { browserInvite } from '../utils/omp/collab'
import type { CollabAccess, CollabRoom } from '../utils/omp/collab'
import type { host } from '../utils/omp/host'

type Confirm = (question: { title: string, description: string, action: string }) => Promise<boolean>

/** One dialog owns all invite state. Never display errors from a plugin that handled a URL. */
export function useCollab(initial: string, api: Pick<typeof host, 'collabList' | 'collabLink'>, confirm: Confirm) {
  const invite = ref(initial)
  const parsed = computed(() => browserInvite(invite.value))
  const opening = ref(false)
  const openError = ref(false)
  const rooms = shallowRef<CollabRoom[]>([])
  const status = ref<'loading' | 'ready' | 'unsupported' | 'failed'>('loading')
  const copying = ref('')
  const notice = ref('')
  let closed = false

  function dismiss() {
    closed = true
    invite.value = ''
  }

  async function join() {
    if (!parsed.value || opening.value || closed) return false
    const { url } = parsed.value
    opening.value = true
    openError.value = false
    try {
      if (url.origin !== 'https://my.omp.sh' && !await confirm({
        title: 'Open this custom Collab client?',
        description: `${url.origin} will be able to read the invite. Only continue if you trust this site.`,
        action: 'Open in browser',
      })) return false
      if (closed) return false
      await openUrl(url.href)
      dismiss()
      return true
    }
    catch {
      openError.value = true
      return false
    }
    finally {
      opening.value = false
    }
  }

  async function refresh() {
    status.value = 'loading'
    notice.value = ''
    try {
      rooms.value = await api.collabList()
      status.value = 'ready'
    }
    catch (e) {
      status.value = (e instanceof Error ? e.message : e) === 'unsupported' ? 'unsupported' : 'failed'
    }
  }

  async function copy(room: CollabRoom, access: CollabAccess) {
    if (closed || copying.value || status.value !== 'ready' || !room.relayConnected) return
    if (access === 'control' && room.access !== 'control') return
    copying.value = room.instanceId
    notice.value = ''
    try {
      if (access === 'control' && !await confirm({
        title: 'Copy a control link?',
        description: `${room.sessionName || 'Untitled session'} · ${room.cwd}\n\nAnyone with this link can also send prompts, interrupt work, control agents and answer permission requests on the host. Share only with someone you trust.`,
        action: 'Copy control link',
      })) return
      if (closed) return
      const link = await api.collabLink(room, access)
      if (closed) return
      if (browserInvite(link)?.access !== access) throw new Error('changed')
      try {
        await writeText(link)
        notice.value = access === 'view' ? 'View link copied.' : 'Control link copied.'
      }
      catch {
        notice.value = 'Couldn’t copy the link to the clipboard.'
      }
    }
    catch (e) {
      if (closed) return
      if ((e instanceof Error ? e.message : e) === 'changed') {
        await refresh()
        notice.value = 'The room or its access changed. Choose a room again.'
      }
      else notice.value = 'Couldn’t get the link. Refresh and try again.'
    }
    finally {
      copying.value = ''
    }
  }

  return { invite, parsed, opening, openError, join, rooms, status, refresh, copy, copying, notice, dismiss }
}
