import { computed, ref, shallowRef } from 'vue'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import type { ArtifactContent, ArtifactVersion } from '~/utils/omp/host'
import type { Session } from './useSession'

const SAVE_AFTER = 800
const RUN_GAP = 5 * 60_000

/** One open file. An edit invalidates outstanding reads; only an acknowledged write can
 *  advance the base for the next save. The host keeps a user version even on conflict. */
export function useArtifactFile(session: Pick<Session, 'sessionFile' | 'artifactSaves' | 'noteEdited'>, name: string, report: (error: unknown) => void, api: Pick<typeof host, 'artifactHistory' | 'artifactVersion' | 'artifactWrite'> = host) {
  const versions = shallowRef<ArtifactVersion[]>([])
  const index = ref(-1)
  const newest = computed(() => index.value >= 0 && index.value === versions.value.length - 1)
  const content = shallowRef<ArtifactContent>()
  const error = ref('')
  const draft = ref<string>()
  const text = computed(() => draft.value ?? (content.value?.kind === 'text' ? content.value.text : ''))
  const saving = ref(false)
  const saveError = ref('')
  const keptAt = ref<number>()
  const pending = computed(() => draft.value !== undefined || saving.value)
  let read = 0
  let run = 0
  let lastSave = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let flight: Promise<void> | undefined

  async function history(file: string) {
    const [found] = await api.artifactHistory(file, name)
    if (!found) throw new Error('This artifact is no longer in the session\'s folder.')
    return found.versions
  }

  /** An explicit version switch clears the previous body first, never showing it under
   *  a different number. A refresh leaves the current editor usable while reading. */
  async function load(pick?: number, force = false): Promise<void> {
    const file = session.sessionFile.value
    if (!file || pending.value) return
    const id = ++read
    const previous = versions.value[index.value]
    const target = pick ?? (newest.value || index.value < 0 ? undefined : index.value)
    if (pick !== undefined) {
      index.value = pick
      content.value = undefined
    }
    error.value = ''
    try {
      const list = pick !== undefined && versions.value.length ? versions.value : await history(file)
      if (id !== read || file !== session.sessionFile.value) return
      const i = Math.min(target ?? list.length - 1, list.length - 1)
      const v = list[i]!
      const same = !force && previous?.at === v.at && previous.tool === v.tool && previous.size === v.size
      const body = same && content.value ? content.value : await api.artifactVersion(file, name, i)
      if (id !== read || file !== session.sessionFile.value) return
      if (!same) run = 0
      versions.value = list
      index.value = i
      content.value = body
    }
    catch (e) {
      if (id === read) error.value = errorText(e)
    }
  }

  function edit(value: string): void {
    if (value === text.value) return
    read++
    draft.value = value
    saveError.value = ''
    keptAt.value = undefined
    session.artifactSaves.set(name, flush)
    clearTimeout(timer)
    timer = setTimeout(flush, SAVE_AFTER)
  }

  async function save(): Promise<void> {
    const file = session.sessionFile.value
    const original = content.value
    if (!file || original?.kind !== 'text') throw new Error('The file is not available. Your edits are still open.')
    let base = original.text
    while (draft.value !== undefined) {
      const value = draft.value
      const now = Date.now()
      if (!run || now - lastSave > RUN_GAP) run = now
      lastSave = now
      const wrote = await api.artifactWrite(file, name, value, base, run)
      if (wrote) {
        base = value
        content.value = { kind: 'text', text: value, truncated: false }
        session.noteEdited(name)
      }
      if (draft.value !== value) continue
      const list = await history(file)
      if (draft.value !== value) continue
      const mine = list.findLastIndex(v => v.tool === 'user')
      if (mine < 0) throw new Error('Could not find your saved version. Your edits are still open.')
      if (!wrote || mine !== list.length - 1) {
        keptAt.value = mine
        run = 0
      }
      versions.value = list
      index.value = mine
      if (!wrote) content.value = { kind: 'text', text: value, truncated: false }
      draft.value = undefined
    }
  }

  function flush(): Promise<void> {
    clearTimeout(timer)
    if (flight) return flight
    if (draft.value === undefined) return Promise.resolve()
    saving.value = true
    saveError.value = ''
    flight = save().catch((e: unknown) => {
      saveError.value = errorText(e)
      report(e)
    }).finally(() => {
      flight = undefined
      saving.value = false
      if (draft.value === undefined && session.artifactSaves.get(name) === flush) session.artifactSaves.delete(name)
    })
    return flight
  }

  function discard(): void {
    if (saving.value || !saveError.value) return
    clearTimeout(timer)
    draft.value = undefined
    saveError.value = ''
    session.artifactSaves.delete(name)
    void load(undefined, true)
  }

  async function restore(): Promise<void> {
    const file = session.sessionFile.value
    const c = content.value
    if (!file || pending.value || newest.value || c?.kind !== 'text' || c.truncated) return
    const id = ++read
    const i = versions.value.length - 1
    const last = await api.artifactVersion(file, name, i)
    const current = await history(file)
    if (id !== read || file !== session.sessionFile.value) return
    const expected = versions.value[i]!
    const latest = current.at(-1)!
    if (current.length !== versions.value.length || expected.at !== latest.at || expected.tool !== latest.tool || expected.size !== latest.size) {
      versions.value = current
      await load(current.length - 1, true)
      throw new Error('The file changed. Review the latest version before restoring.')
    }
    if (last.kind !== 'text' || last.truncated) throw new Error('The newest version is too large to replace here.')
    run = 0
    content.value = last
    edit(c.text)
    if (draft.value === undefined) await load(versions.value.length - 1)
    else await flush()
  }

  function cancelRead(): void {
    read++
  }

  return { versions, content, index, newest, error, text, pending, saving, saveError, keptAt, edit, flush, load, cancelRead, restore, discard }
}
