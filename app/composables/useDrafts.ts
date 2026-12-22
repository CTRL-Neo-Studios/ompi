// Unsent messages, saved while they are typed and put back when their session opens again
// (plans/W77-composer-drafts-and-tray.md §3). Nothing waits for the page on the way out (a quit, a
// killed or hung page), so a draft is written shortly after each pause, never at the end.
import { computed, onScopeDispose, shallowReactive, toRaw, watch } from 'vue'
import { errorText, logError } from '~/utils/background'
import { delivered, draftFor, isEmpty, keptIn, readDrafts, secret, tidy, worthKeeping, KEEP_PER_PROJECT } from '~/utils/drafts'
import type { DraftContent, SavedDraft } from '~/utils/drafts'
import { dropImageMarker } from '~/utils/omp/composer-extras'
import { host } from '~/utils/omp/host'
import type { TakenBack } from '~/utils/omp/queue'
import { imageBlock } from '~/utils/omp/schema'
import type { ImageBlock } from '~/utils/omp/schema'
import { tell } from '~/utils/store'
import type { Session } from './useSession'

/** After a pause this long, and at least this often while typing goes on. */
const PAUSE_MS = 400
const LONGEST_MS = 2000

const saved = shallowReactive(new Map<string, SavedDraft>())
/** One write at a time per draft, in order. */
const writes = new Map<string, Promise<void>>()
let failures = 0
function write(id: string, work: () => Promise<void>): void {
  const next = (writes.get(id) ?? Promise.resolve()).then(work).then(() => {
    failures = 0
  }, (e: unknown) => {
    logError(`Couldn't save a draft: ${errorText(e)}`)
    if (++failures === 2) tell('drafts', 'Couldn\'t save your unsent messages', `They stay in their composers until ompi quits: ${errorText(e)}`)
  }).finally(() => {
    if (writes.get(id) === next) writes.delete(id)
  })
  writes.set(id, next)
}

// Pictures are saved once, by an id of their own, whatever drafts hold them.
const pictureIds = new WeakMap<ImageBlock, string>()
const onDisk = new Set<string>()
function idsOf(images: readonly ImageBlock[]): DraftContent['images'] {
  return images.map((image) => {
    const raw = toRaw(image)
    if (!pictureIds.has(raw)) pictureIds.set(raw, crypto.randomUUID())
    return { id: pictureIds.get(raw)!, mimeType: raw.mimeType }
  })
}
async function savePictures(images: readonly ImageBlock[]): Promise<void> {
  for (const image of images) {
    const raw = toRaw(image)
    const id = pictureIds.get(raw)!
    if (onDisk.has(id)) continue
    await host.draftPictureWrite(id, raw.data)
    onDisk.add(id)
  }
}
async function readPictures(images: DraftContent['images']): Promise<(ImageBlock | undefined)[]> {
  return Promise.all(images.map(async ({ id, mimeType }) => {
    const data = await host.draftPicture(id).catch((e: unknown) => logError(errorText(e)))
    if (!data) return undefined
    const block = imageBlock(data, mimeType)
    pictureIds.set(block, id)
    onDisk.add(id)
    return block
  }))
}

function put(d: SavedDraft, images: readonly ImageBlock[] = []): void {
  saved.set(d.id, d)
  write(d.id, async () => {
    await savePictures(images)
    await host.draftWrite(d.id, JSON.stringify(d))
  })
}
const picturesIn = (d: SavedDraft) => [...d.images, ...d.outbox?.images ?? []].map(i => i.id)
function remove(id: string): void {
  const old = saved.get(id)
  if (!old) return
  saved.delete(id)
  write(id, async () => {
    await host.draftWrite(id, null)
    const used = new Set([...saved.values()].flatMap(picturesIn))
    for (const picture of picturesIn(old)) {
      if (used.has(picture)) continue
      onDisk.delete(picture)
      await host.draftPictureWrite(picture, null)
    }
  })
}

let loaded = false
let loading: Promise<void> | undefined
/** Read once, when first asked for. */
const ready = (): Promise<void> => (loading ??= (async () => {
  try {
    const { drafts, unread } = await host.draftsLoad()
    for (const d of readDrafts(drafts)) saved.set(d.id, d)
    if (unread || saved.size < drafts.length) logError(`${unread + drafts.length - saved.size} saved drafts couldn't be read`)
  }
  catch (e) {
    logError(`Couldn't read the saved drafts: ${errorText(e)}`)
  }
  loaded = true
})())

/** Which saved draft an open session writes to. */
const own = new WeakMap<object, string>()

const pastesIn = (s: Session, text: string): DraftContent['pastes'] =>
  [...s.draft.pastes.value].filter(([n]) => text.includes(` #${n}]`)).map(([n, p]) => [n, { ...p }])
function contentOf(s: Session): DraftContent {
  const { text, files, images } = s.draft
  return { text: text.value, files: [...files.value], pastes: pastesIn(s, text.value), images: idsOf(images.value) }
}

/** Put a saved draft in a session's composer. */
async function load(s: Session, d: DraftContent): Promise<void> {
  const { draft } = s
  draft.pastes.value = new Map([...draft.pastes.value, ...d.pastes])
  draft.pasteCount = Math.max(draft.pasteCount, ...d.pastes.map(([n]) => n))
  draft.files.value = [...d.files]
  draft.text.value = d.text
  if (!d.images.length) return
  const images = await readPictures(d.images)
  // Later pictures move up over one that can't be read, and so do their marks.
  for (let i = images.length - 1; i >= 0; i--) if (!images[i]) draft.text.value = dropImageMarker(draft.text.value, i)
  draft.images.value = [...images.filter(i => !!i), ...draft.images.value]
}

/** Offer `content` again with ↑ in this project. */
function offer(s: Session, content: DraftContent, images: readonly ImageBlock[]): void {
  if (!worthKeeping(content)) return
  const { workspaceId } = s.target
  put({ ...content, id: crypto.randomUUID(), at: Date.now(), workspaceId, kept: true }, images)
  for (const d of keptIn(saved.values(), workspaceId).slice(KEEP_PER_PROJECT)) remove(d.id)
}

/** Save what a session's composer holds from now on, and put back what was saved. Called in the
 *  session's scope: closing it writes the last change. `hint` names a reopened tab's draft. */
function attach(s: Session, tab: string, hint?: string): void {
  let bound = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let since: number | undefined
  /** A send from before ompi stopped: kept until its session has started and says whether it
   *  arrived, then while `row` stands under Taken back. */
  let unsettled: { box: NonNullable<SavedDraft['outbox']>, row?: TakenBack } | undefined
  const started = new Promise<void>((resolve) => {
    watch(() => s.phase.value === 'idle' || s.phase.value === 'streaming', on => on && resolve(), { immediate: true })
  })
  let id: string = crypto.randomUUID()
  own.set(s, id)

  function save(closing = false): void {
    clearTimeout(timer)
    since = undefined
    if (!bound) return
    const content = contentOf(s)
    const sent = s.outbox.value
    if (unsettled?.row && !s.takenBack.value.includes(unsettled.row)) unsettled = undefined
    const outbox = sent
      ? { text: sent.text, files: [...sent.files], pastes: [...sent.pastes], images: idsOf(sent.images), message: sent.message, at: sent.at }
      : unsettled?.box
    if (secret(content.text) || (isEmpty(content) && !outbox)) return remove(id)
    const fresh = s.provisional.value
    put({
      ...content,
      id,
      at: Date.now(),
      workspaceId: s.target.workspaceId,
      tab,
      ...(!fresh && { file: s.sessionFile.value, sessionId: s.state.value?.sessionId ?? s.target.sessionId }),
      ...(outbox && { outbox }),
      // A session never sent has no row in the sidebar to come back through.
      ...(closing && fresh && !outbox && { kept: true }),
    }, [...s.draft.images.value, ...sent?.images ?? []])
  }
  function soon(): void {
    if (!bound) return
    const now = Date.now()
    since ??= now
    clearTimeout(timer)
    timer = setTimeout(save, Math.max(0, Math.min(PAUSE_MS, since + LONGEST_MS - now)))
  }

  async function bind(): Promise<void> {
    const d = draftFor(saved.values(), { hint, tab, file: s.target.provisional ? undefined : s.target.file, sessionId: s.target.provisional ? undefined : s.target.sessionId })
    if (d) {
      // Typed before the saved drafts were read: keep both.
      if (s.drafting.value) put({ ...d, kept: true, tab: undefined })
      else {
        id = d.id
        own.set(s, id)
        await load(s, d)
      }
    }
    if (d?.outbox && id === d.id) {
      unsettled = { box: d.outbox }
      void settle(d.outbox)
    }
    bound = true
    soon()
  }

  /** ompi stopped between Send and omp's answer: say so, unless the conversation has it. */
  async function settle(box: NonNullable<SavedDraft['outbox']>): Promise<void> {
    const images = (await readPictures(box.images)).filter(i => !!i)
    await started
    const q = s.queue.value
    if (q?.followUp.includes(box.message) || q?.steering.includes(box.message) || delivered(s.entries.value, box)) {
      unsettled = undefined
      return save()
    }
    const row: TakenBack = { queue: 'followUp', text: box.text || box.files.join(', '), images, unconfirmed: { text: box.text, files: box.files, pastes: new Map(box.pastes) } }
    unsettled = { box, row }
    s.takenBack.value = [...s.takenBack.value, row]
    s.queueWarning.value = 'ompi stopped while sending this message. Check the conversation before sending it again.'
  }

  const { draft } = s
  watch([draft.text, draft.files, draft.images, draft.pastes, s.takenBack, s.sessionFile, s.provisional, () => s.target.workspaceId], soon)
  // Before omp is asked, and as soon as it has answered.
  watch(s.outbox, () => save(), { flush: 'sync' })
  // Deleted in one go (select all, a cut): offered again. What stays attached stays in the draft.
  watch(draft.text, (text, before) => {
    if (!text && bound && !draft.leaving) offer(s, { text: before.replace(/ ?\[Image #\d+\]/g, ''), files: [], images: [], pastes: pastesIn(s, before) }, [])
  }, { flush: 'sync' })
  onScopeDispose(() => save(true))
  if (loaded) void bind()
  else void ready().then(bind)
}

export function useDrafts() {
  return {
    ready,
    attach,
    load,
    /** The id a closed tab's draft is found by when it is reopened. */
    idOf: (s: Session): string | undefined => own.get(s),
    /** The user clears the composer: offer what it held again. */
    keep: (s: Session): void => offer(s, contentOf(s), s.draft.images.value),
    kept: (workspaceId: string): SavedDraft[] => keptIn(saved.values(), workspaceId),
    forget: remove,
    /** Its session was deleted, and its unsent message with it. */
    forgetSession(file: string): void {
      for (const d of [...saved.values()]) if (d.file === file) remove(d.id)
    },
    /** Once at startup, with the tabs that are open. */
    settleTabs(tabs: ReadonlySet<string>): void {
      const { keep, drop } = tidy([...saved.values()], tabs, Date.now())
      for (const d of drop) remove(d.id)
      for (const d of keep) if (d !== saved.get(d.id)) put(d)
    },
    count: computed(() => saved.size),
    /** Delete every saved draft. Open composers keep their text, saved again when it changes. */
    async clear(): Promise<void> {
      await Promise.all(writes.values())
      await host.draftsClear()
      saved.clear()
      onDisk.clear()
    },
  }
}
