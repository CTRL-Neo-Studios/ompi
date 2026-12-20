// What a session's menu does with the session as a whole (plans/W50-sessions.md §3.2–3.4): pin
// it, export it as a page, share a link, copy it as text, move it to another project. An open
// session's own omp runs the command (another omp on the same file would copy it); a closed
// one's runs in an omp started on it in the background and closed again (W50.D3).
import { save } from '@tauri-apps/plugin-dialog'
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import ConfirmModal from '~/components/ConfirmModal.vue'
import { LazyCollabModal } from '#components'
import type { Session } from '~/composables/useSession'
import { workspaceId } from '~/composables/useWorkspaces'
import { z } from 'zod'
import { SHARED } from '~/utils/omp/session-state'
import { errorText } from '~/utils/background'
import { stripAnsi } from '~/utils/ansi'
import { host } from '~/utils/omp/host'
import type { SessionMeta } from '~/utils/omp/types'
import type { SessionNode } from '~/utils/sessions'
import { baseName } from '~/utils/paths'
import { fileManager } from '~/utils/platform'

/** `work` done in a closed session: omp started on it in the background, then closed again.
 *  `heard(answer)` waits for omp's command output that `answer` matches. */
async function inBackground<T>(meta: SessionMeta, workspaceId: string, work: (handle: number, heard: (answer: RegExp) => Promise<string>) => Promise<T>): Promise<T> {
  const opened = await host.open({ cwd: meta.cwd, resume: meta.file, sessionId: meta.id, workspaceId, runKey: `background-${crypto.randomUUID()}`, scope: 'always-ask', planning: false })
  const said: string[] = []
  let wake = () => {}
  const heard = (answer: RegExp) => {
    const line = said.find(t => answer.test(t))
    return line !== undefined
      ? Promise.resolve(line)
      : new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('omp didn\'t answer in time.')), 120_000)
          wake = () => {
            const l = said.find(t => answer.test(t))
            if (l === undefined) return
            clearTimeout(timer)
            resolve(l)
          }
        })
  }
  try {
    await host.attach(opened.handle, (raw) => {
      const f = raw as { type?: unknown, text?: unknown }
      if (f.type !== 'command_output' || typeof f.text !== 'string') return
      said.push(stripAnsi(f.text))
      wake()
    })
    return await work(opened.handle, heard)
  }
  finally {
    await host.close(opened.handle).catch(() => {})
  }
}

/** A slash command sent as the user would, for its answer only. */
const command = (handle: number, message: string) => host.request(handle, { type: 'prompt', message }, undefined, { timeoutMs: 120_000 })
const Exported = z.object({ path: z.string() })

export function useOpenCollab() {
  const overlay = useOverlay()
  return (initial = '', roomsFirst = false) => {
    overlay.create(LazyCollabModal, { destroyOnClose: true }).open({ initial, roomsFirst })
  }
}

export function useSessionTools() {
  const toast = useToast()
  const overlay = useOverlay()
  const tabs = useTabs()
  const ws = useWorkspaces()
  const destination = useMoveDestination()
  const fail = (what: string) => (e: unknown) => void toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })

  /** The running session holding `file`, if any; a tab whose omp hasn't started holds nothing. */
  function liveOf(file: string): Session | undefined {
    for (const t of tabs.tabs.value) {
      const s = t.kind === 'session' ? tabs.sessionOf(t.id) : undefined
      if (s?.sessionFile.value === file && s.handle.value !== undefined) return s
    }
    return undefined
  }
  const workspaceOf = (meta: SessionMeta) => ws.byPath(meta.cwd, meta.file)?.id ?? workspaceId(meta.cwd)
  /** `work` in the session's own omp when it runs, else in one started for it (W50.D3). */
  const inOmp = <T>(meta: SessionMeta, live: (s: Session, handle: number) => Promise<T>, closed: (handle: number, heard: (answer: RegExp) => Promise<string>) => Promise<T>) => {
    const s = liveOf(meta.file)
    return s ? live(s, s.handle.value!) : inBackground(meta, workspaceOf(meta), closed)
  }

  async function pin(files: SessionMeta[], on: boolean): Promise<void> {
    try {
      for (const f of files) await host.pinSession(f.id, on)
      await ws.refresh()
    }
    catch (e) {
      fail(on ? 'pin it' : 'unpin it')(e)
    }
  }

  async function exportPage(meta: SessionMeta): Promise<void> {
    const name = (meta.title ?? 'session').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'session'
    const path = await save({ title: 'Export the session as a page', defaultPath: `${name}.html`, filters: [{ name: 'Web page', extensions: ['html'] }] })
    if (!path) return
    try {
      // omp's own request, not `/export`: its argument can't hold a path with a space.
      const exported = (h: number) => host.request(h, { type: 'export_html', outputPath: path }, Exported, { timeoutMs: 120_000 })
      const { path: where } = await inOmp(meta, (_, h) => exported(h), exported)
      toast.add({ title: 'Exported', description: baseName(where), actions: [{ label: `Show in ${fileManager}`, onClick: () => void revealItemInDir(where) }] })
    }
    catch (e) {
      fail('export it')(e)
    }
  }

  /** Share a link: says first where the copy goes and who can read it (W50.D5). */
  async function share(meta: SessionMeta): Promise<void> {
    const cfg = await host.ompConfigList().catch(() => ({} as Record<string, { value?: unknown }>))
    const value = (k: string) => cfg[k]?.value
    const gist = value('share.store') === 'gist'
    const server = typeof value('share.serverUrl') === 'string' ? new URL(String(value('share.serverUrl'))).host : 'my.omp.sh'
    const redacted = value('share.redactSecrets') !== false
    const go = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
      title: `Share “${meta.title ?? 'this session'}”?`,
      description: [
        gist ? 'An encrypted copy goes to a secret GitHub gist of yours (or, failing that, to ' + server + ').' : `An encrypted copy goes to ${server}.`,
        'Anyone with the link can read it.',
        redacted ? 'Secrets omp recognises are left out.' : 'Secrets are not left out: omp\'s share.redactSecrets is off.',
      ].join(' '),
      action: 'Share',
      safe: true,
    }).result
    if (!go) return
    try {
      const said = await inOmp(meta, s => s.share(), async (h, heard) => {
        await command(h, '/share')
        const line = await heard(SHARED)
        if (line.startsWith('Failed')) throw new Error(line.replace(/^Failed to share session: /, ''))
        return line
      })
      const link = /Share URL: (\S+)/.exec(said)?.[1]
      if (!link) throw new Error(said)
      const pick = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({ title: 'Shared', description: `Anyone with this link can read the session:\n${link}`, action: 'Copy link', other: 'Open', safe: true }).result
      if (pick === true) await writeText(link)
      else if (pick === 'other') await openUrl(link)
    }
    catch (e) {
      fail('share it')(e)
    }
  }

  /** What was said, as Markdown, from the file: no omp needed (§3.2). */
  async function copyText(meta: SessionMeta): Promise<void> {
    try {
      await writeText(await host.sessionText(meta.file))
      toast.add({ title: 'Copied the session as text' })
    }
    catch (e) {
      fail('copy it')(e)
    }
  }

  /** Move a session to another folder (§3.4); an open one is moved by its own omp (W16). */
  async function move(meta: SessionMeta): Promise<void> {
    try {
      const picked = await destination(meta.cwd)
      if (!picked) return
      await inOmp(meta, s => s.prompt(`/move ${picked}`), async (h, heard) => {
        await command(h, `/move ${picked}`)
        // The background omp runs nothing else, so its first answer is the move's.
        const said = await heard(/./)
        if (!said.startsWith('Moved to ')) throw new Error(said)
      })
      await ws.refresh()
    }
    catch (e) {
      fail('move it')(e)
    }
  }

  function duplicateItem(meta?: SessionMeta) {
    const reason = meta ? tabs.duplicateBlock(meta) : 'Send a message to save this session first'
    return {
      label: 'Duplicate session',
      icon: 'i-lucide-copy-plus',
      disabled: !!reason,
      description: reason ?? 'New tab, same project files',
      onSelect: () => {
        if (meta) void tabs.duplicateSession(meta).catch(fail('duplicate the session'))
      },
    }
  }

  /** Pin, export, share and copy, as menu items: the sidebar row, the header's title and the
   *  palette offer the same (§3.2). `node`: the conversation `meta` shows, pinned by any file. */
  function items(meta: SessionMeta, node?: SessionNode) {
    const files = node ? [node.meta, ...node.copies, ...node.versions] : [meta]
    const pinned = files.filter(f => f.pinned)
    return [
      pinned.length
        ? { label: 'Unpin', icon: 'i-lucide-pin-off', onSelect: () => void pin(pinned, false) }
        : { label: 'Pin', icon: 'i-lucide-pin', onSelect: () => void pin([meta], true) },
      duplicateItem(meta),
      { label: 'Export as a page…', icon: 'i-lucide-file-output', onSelect: () => void exportPage(meta) },
      { label: 'Share a snapshot…', icon: 'i-lucide-share-2', onSelect: () => void share(meta) },
      { label: 'Copy as text', icon: 'i-lucide-clipboard-copy', onSelect: () => void copyText(meta) },
    ]
  }

  return { move, items, duplicateItem }
}
