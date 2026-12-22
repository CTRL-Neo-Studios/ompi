// The open views, `{ id, kind, params }`, shown as tabs across the window's top in the order
// opened (plans/W58-shell.md §3.2). A tab stays until closed (W58.D3); the most recently shown
// RECENT_VIEWS stay mounted so switching back keeps scroll and drafts, and older quiet ones are
// parked: out of the page, their session let go, until shown again. A kind is an entry in the
// registry below. Session views own a live `Session` (kept here, not in components, so switching
// never restarts omp).
import type { Store } from '@tauri-apps/plugin-store'
import type { Component, ComputedRef, EffectScope, Ref } from 'vue'
import { computed, defineAsyncComponent, defineComponent, effectScope, h, markRaw, ref, shallowReactive, watch } from 'vue'
import { errorText, logError } from '~/utils/background'
import ConfirmModal from '~/components/ConfirmModal.vue'
import { host } from '~/utils/omp/host'
import { SessionState } from '~/utils/omp/schema'
import { openStore } from '~/utils/store'
import type { HostStatus, Scope, SessionMeta } from '~/utils/omp/types'
import { useDrafts } from './useDrafts'
import { createSession } from './useSession'
import type { Session, SessionTarget } from './useSession'
import { useModes } from './useModes'
import { useSettings } from './useSettings'
import { NO_PROJECT, useWorkspaces, workspaceId } from './useWorkspaces'
import { projectInfo, projectPaths } from '~/utils/projects'
import { sameFolder } from '~/utils/paths'
import type { ProjectInfo, Workspace } from './useWorkspaces'
import { useUi } from './useUi'
import { CREATOR } from '~/utils/modes'
import type { SettingsSection } from './useUi'

export type TabParams
  = | { kind: 'empty' }
    | { kind: 'session', target: SessionTarget }
    | { kind: 'settings' }

export type Tab = { id: string } & TabParams

export interface TabKind {
  component: Component
  title(tab: Tab, session?: Session): string
  icon(tab: Tab, session?: Session): string
}

export const TAB_KINDS: Record<TabParams['kind'], TabKind> = {
  // Home (QoL1 §3.1): every project, recent conversations and a prompt box to start anywhere.
  // The kind keeps its first id, `empty`, which saved views already hold.
  empty: {
    component: markRaw(defineAsyncComponent(() => import('~/components/tabs/EmptyTab.vue'))),
    title: () => 'Home',
    icon: () => 'i-lucide-house',
  },
  session: {
    // Resolve once after the async import. A leaving pane keeps its session through remounts;
    // a tab already closed or parked when the import finishes gets no pane.
    component: markRaw(defineAsyncComponent(async () => {
      const SessionTab = (await import('~/components/tabs/SessionTab.vue')).default
      return defineComponent({
        props: { tab: { type: Object as () => Tab, required: true } },
        setup(props) {
          const session = useTabs().sessionFor(props.tab.id)
          return () => (session ? h(SessionTab, { tab: props.tab, session }) : null)
        },
      })
    })),
    title(tab, session) {
      const name = session?.state.value?.sessionName
      if (name) return name
      if (tab.kind !== 'session') return 'Session'
      // The session's own file: `/wt` and `/move` rename it (plans/W16 §6).
      const file = session?.sessionFile.value ?? tab.target.file
      const meta = file ? useWorkspaces().sessionByFile(file) : undefined
      return meta?.title ?? (tab.target.file && !session?.atStart.value ? 'Untitled session' : 'New session')
    },
    icon: () => 'i-lucide-message-square',
  },
  settings: {
    component: markRaw(defineAsyncComponent(() => import('~/components/tabs/SettingsTab.vue'))),
    title: () => 'Settings',
    icon: () => 'i-lucide-settings',
  },
}

export interface Tabs {
  tabs: Ref<Tab[]>
  activeId: Ref<string | undefined>
  active: ComputedRef<Tab | undefined>
  activeSession: ComputedRef<Session | undefined>
  sessionOf(tabId: string): Session | undefined
  /** The session of an open session tab, made now if it isn't yet; none for a tab that has gone
   *  or is parked. What a session pane mounts with (`TAB_KINDS.session`). */
  sessionFor(tabId: string): Session | undefined
  /** Sessions whose omp process is running. */
  running(): Session[]
  /** `agents`: how many of the task tool's agents are working. */
  statusOf(tabId: string): { streaming: boolean, needsInput: boolean, planning: boolean, exited: boolean, agents: number }
  /** Running and needs-input state of any session process, by session file, from `omp:status`. */
  liveStatus(file: string): { streaming: boolean, needsInput: boolean } | undefined
  /** Rename a session: through its process if one is running, else a short-lived one. */
  renameSession(meta: SessionMeta, name: string): Promise<void>
  duplicateBlock(meta: SessionMeta): string | undefined
  duplicateSession(meta: SessionMeta): Promise<void>
  /** Views, most recently shown first. */
  recent: ComputedRef<Tab[]>
  /** Tabs whose pane is out of the page and whose session was let go (`RECENT_VIEWS`). */
  parked: ReadonlySet<string>
  /** Show a view. Settings and the new-session view exist once and are reused. */
  open(params: TabParams, opts?: { replace?: string, background?: boolean }): string
  openSession(target: SessionTarget, opts?: { inActiveIfEmpty?: boolean }): string
  /** Close a view and go back to the one shown before it. */
  close(id: string): Promise<void>
  reopenClosed(): void
  activate(id: string): void
  /** Step through views by recency: 1 goes back to the previous one. */
  cycle(step: 1 | -1): void
}

// Vite can replace this module while old panes and host callbacks still use it. Only a
// fresh page should restore tabs from disk and attach to running processes again.
const shared: { tabs?: Tabs } = import.meta.hot?.data ?? {}

/** Session processes kept running while hidden, besides any that are busy or waiting. */
export const LIVE_SESSIONS = 4
/** Tabs kept mounted. Older quiet ones are parked until shown again. */
export const RECENT_VIEWS = 8

/** Settings, opened at one of its sections. */
export function openSettings(section: SettingsSection): void {
  useUi().settingsSection.value = section
  useTabs().open({ kind: 'settings' })
}

export function useTabs(): Tabs {
  if (shared.tabs) return shared.tabs
  const tabs = ref<Tab[]>([])
  const activeId = ref<string>()
  const sessions = shallowReactive(new Map<string, Session>())
  /** Each session's watchers and computeds, stopped when the session is dropped: a watcher on
   *  app-wide state (Settings) would otherwise keep a closed session's whole history in memory
   *  (plans/W25-performance.md §6.6). */
  const scopes = new Map<string, EffectScope>()
  /** Forget a session's view; its process is the caller's to stop. */
  function drop(id: string): Session | undefined {
    const s = sessions.get(id)
    sessions.delete(id)
    scopes.get(id)?.stop()
    scopes.delete(id)
    return s
  }
  const closed: TabParams[] = []
  const parked = shallowReactive(new Set<string>())
  const statusByFile = shallowReactive(new Map<string, HostStatus>())
  let store: Store | undefined
  let restored = false
  /** Each session's access level by session file, so a resumed session keeps the one it had
   *  instead of the workspace default. Written with the tabs. */
  let accessByFile: Record<string, Scope> = {}

  const active = computed(() => tabs.value.find(t => t.id === activeId.value))
  /** View ids, most recently shown first. Kept apart from `tabs` so the panes' DOM order
   *  (and with it their scroll positions) never changes. */
  const order = ref<string[]>([])
  const recent = computed(() => order.value.map(id => tabs.value.find(t => t.id === id)).filter((t): t is Tab => !!t))

  function ensureSession(tab: Tab): Session | undefined {
    if (tab.kind !== 'session') return undefined
    let s = sessions.get(tab.id)
    if (!s) {
      const projects = useWorkspaces()
      const ws = projects.byId(tab.target.workspaceId)
      const saved = tab.target.file ? accessByFile[tab.target.file] : undefined
      const modes = useModes()
      const settings = useSettings().settings
      const scope = effectScope(true)
      scopes.set(tab.id, scope)
      s = scope.run(() => {
        const sess = createSession({
          ...tab.target,
          sessionId: tab.target.sessionId ?? (tab.target.file ? projects.sessionByFile(tab.target.file)?.id : undefined),
          rules: ws?.prefs.rules,
          mode: modes.modeFor(tab.target.file),
          artifacts: () => settings.value.artifacts.make,
          project: () => projectFor(sess.target),
        }, saved ?? ws?.prefs.scope ?? 'write', tab.id)
        watch(() => sess.target.cwd, (cwd) => {
          const choice = sess.target.moveTo
          sess.target.moveTo = undefined
          if (projects.worktreeOf(cwd)) return
          const key = sameFolder(cwd)
          const current = projects.byId(sess.target.workspaceId)
          if (current && projectPaths(current).some(path => sameFolder(path) === key)) return
          const moved = choice && sameFolder(choice.path) === key ? projects.byId(choice.id) : projects.byPath(cwd)
          if (moved) {
            sess.target.workspaceId = moved.id
            sess.target.rules = moved.prefs.rules
          }
        })
        watch([sess.sessionFile, () => sess.target.workspaceId], ([file, id]) => {
          if (file) projects.remember(file, id)
        }, { immediate: true })
        watch(sess.scope, () => void persist())
        // A session with a draft and no file yet is saved as a session, not as Home.
        watch(sess.drafting, () => void persist())
        useDrafts().attach(sess, tab.id, tab.target.draft)
        // A change to the project's folders or words reaches the running session at once (W56.D6).
        watch(() => JSON.stringify(projectFor(sess.target)), () => void sess.sendProject().catch((e: unknown) => logError(`Couldn't give a session its project: ${errorText(e)}`)))
        watchVersions(sess)
        // Recorded by session file, so the session is back in its mode after a restart.
        watch(() => [sess.mode.value.id, sess.sessionFile.value] as const, ([id, file]) => {
          if (file) void modes.recordActive(file, id).catch((e: unknown) => logError(`Couldn't record the mode of ${file}: ${errorText(e)}`))
        })
        watch(() => settings.value.artifacts.make, on => void sess.setArtifacts(on).catch((e: unknown) => logError(`Couldn't tell a session the artifacts setting: ${errorText(e)}`)))
        // omp deletes a moved session's old file (plans/W16 §6): save the new one at once.
        watch([sess.sessionFile, () => sess.target.cwd, () => sess.target.workspaceId, sess.gitFolder, sess.provisional, () => sess.state.value?.sessionId], ([file, cwd, workspaceId, gitFolder, provisional, id]) => {
          const sessionId = id ?? (file === tab.target.file ? tab.target.sessionId : undefined)
          tab.target = { ...tab.target, file, cwd, workspaceId, gitFolder, sessionId, provisional }
          void persist()
        })
        return sess
      })!
      sessions.set(tab.id, s)
    }
    return s
  }

  /** Save the tabs. Every caller fires and forgets, so a failure goes to the log; the store says
   *  repeated ones (`utils/store.ts`). */
  function persist(): Promise<void> {
    return save().catch((e: unknown) => logError(`Couldn't save the tabs: ${errorText(e)}`))
  }
  async function save(): Promise<void> {
    if (!restored) return
    store ??= await openStore('tabs.json')
    // A session tab is persisted by its file, so it resumes the same session after restart. In
    // the row's order, which the tabs keep across launches.
    const saved = tabs.value.map((t) => {
      if (t.kind !== 'session') return t
      const s = sessions.get(t.id)
      const file = s?.sessionFile.value ?? t.target.file
      if (!file && !s?.drafting.value) return { id: t.id, kind: 'empty' as const }
      const sessionId = s?.state.value?.sessionId ?? t.target.sessionId
      return { ...t, target: { ...t.target, file, sessionId, provisional: s?.provisional.value ?? t.target.provisional, cwd: s?.target.cwd ?? t.target.cwd } }
    })
    await store.set('tabs', saved)
    for (const sess of sessions.values()) {
      const file = sess.sessionFile.value
      if (file) accessByFile[file] = sess.scope.value
    }
    await store.set('access', accessByFile)
    await store.set('active', activeId.value)
    await store.save()
  }

  /** After a webview reload the host still runs the processes of hidden tabs. Reattach them
   *  so they count toward the cap and show their status, and close any no tab owns any more
   *  (a tab closed while the page was going away, a rename that was cut off). */
  async function adoptLive(): Promise<void> {
    for (const { key, handle } of await host.live().catch(() => [])) {
      const tab = tabs.value.find(t => t.id === key)
      const s = tab && ensureSession(tab)
      if (s) {
        void s.ensureRunning()
          .then(() => s.setVisible(key === activeId.value))
          .then(stopBeyondCap)
          .catch(() => undefined)
      }
      else if (!tab) void host.close(handle).catch((e: unknown) => logError(`Couldn't stop a session no tab owns: ${errorText(e)}`))
    }
  }

  /** When each tab was last shown, for keeping the most recent sessions' processes. */
  const lastShown = new Map<string, number>()

  function activate(id: string): void {
    activeId.value = id
    lastShown.set(id, Date.now())
    parked.delete(id)
    order.value = [id, ...order.value.filter(x => x !== id && tabs.value.some(t => t.id === x))]
    parkOldViews()
    const tab = tabs.value.find(t => t.id === id)
    if (tab) void ensureSession(tab)?.ensureRunning().then(stopBeyondCap)
    // Only the shown session counts as in use; the host stops hidden ones once idle a while.
    for (const [tid, s] of sessions) void s.setVisible(tid === id).catch((e: unknown) => logError(`Couldn't tell the host which session is shown: ${errorText(e)}`))
    stopBeyondCap()
    void persist()
  }

  /** Each omp process holds a few hundred MB. Beyond the most recently shown LIVE_SESSIONS,
   *  a hidden session that is quiet (settled, nothing waiting on the user) is stopped now
   *  rather than when the reaper gets to it; showing it again resumes it. */
  function stopBeyondCap(): void {
    const running = [...sessions].filter(([, s]) => s.handle.value !== undefined)
    running.sort(([a], [b]) => (lastShown.get(b) ?? 0) - (lastShown.get(a) ?? 0))
    for (const [tid, s] of running.slice(LIVE_SESSIONS)) {
      const quiet = tid !== activeId.value && s.settled.value && !s.streaming.value && s.dialogs.value.length === 0 && !s.pendingPlan.value
      if (quiet && !s.gitAction.value && !s.hasControlDrafts.value && !s.controlBusy.value && !s.admitting.value) void s.stop().catch((e: unknown) => logError(`Couldn't stop a hidden session: ${errorText(e)}`))
    }
  }

  const quiet = (id: string): boolean => {
    const s = sessions.get(id)
    return !s || (!s.gitDrafts.size && !s.gitAction.value && !s.gitFailures.size && !s.artifactSaves.size
      && !s.hasControlDrafts.value && !s.controlBusy.value && !s.admitting.value && !s.drafting.value
      && !s.submitting.value && !s.streaming.value && s.dialogs.value.length === 0 && !s.pendingPlan.value
      && !useTerminals().of(s).some(t => t.busy))
  }

  /** Park tabs beyond RECENT_VIEWS, unless they are busy or waiting: showing one again mounts it
   *  and resumes its session, as a restored tab's. */
  function parkOldViews(): void {
    for (const id of order.value.slice(RECENT_VIEWS)) {
      if (id === activeId.value || parked.has(id) || !quiet(id)) continue
      parked.add(id)
      void drop(id)?.stop().catch((e: unknown) => logError(`Couldn't stop a parked tab's session: ${errorText(e)}`))
    }
  }

  function open(params: TabParams, opts: { replace?: string, background?: boolean, id?: string, after?: string } = {}): string {
    if (params.kind !== 'session' && !opts.replace) {
      const existing = tabs.value.find(t => t.kind === params.kind)
      if (existing) {
        if (!opts.background) activate(existing.id)
        return existing.id
      }
    }
    // A replacing tab gets a new id too: the id is the session's process key, and the old
    // process may still be shutting down under the old one.
    const id = opts.id ?? crypto.randomUUID()
    const tab: Tab = { id, ...params }
    if (opts.replace && quiet(opts.replace)) {
      void drop(opts.replace)?.stop().catch((e: unknown) => logError(`Couldn't stop a replaced view's session: ${errorText(e)}`))
      tabs.value = tabs.value.map(t => (t.id === opts.replace ? tab : t))
      order.value = order.value.map(x => (x === opts.replace ? id : x))
    }
    else {
      const after = opts.after ? tabs.value.findIndex(t => t.id === opts.after) : -1
      tabs.value = after < 0 ? [...tabs.value, tab] : tabs.value.toSpliced(after + 1, 0, tab)
      order.value = [...order.value, id]
    }
    if (!opts.background) activate(id)
    else void persist()
    return id
  }

  const duplicating = shallowReactive(new Set<string>())
  function sourceTab(meta: SessionMeta) {
    return tabs.value.find(t => t.kind === 'session' && (sessions.get(t.id)?.sessionFile.value ?? t.target.file) === meta.file)
  }

  function duplicateBlock(meta: SessionMeta): string | undefined {
    if (duplicating.has(meta.id)) return 'Already duplicating this session'
    const tab = sourceTab(meta)
    const s = tab && sessions.get(tab.id)
    if (!s) return
    if (s.readOnly.value) return s.readOnly.value.message
    if (s.controlBusy.value || s.admitting.value || s.submitting.value || s.gitAction.value || s.artifactSaves.size
      || s.phase.value === 'starting') return 'Wait for the current action to finish'
    if (s.provisional.value) return 'Send a message to save this session first'
    if (s.handle.value === undefined) {
      // No live writer left to confirm a branch selection that differs from the last record.
      if (s.entries.value.length && s.leafId.value !== s.entries.value.at(-1)?.id) return 'Reopen this session to check its saved position'
      return
    }
    if (s.state.value?.sessionId !== meta.id || s.stale.value) return 'Refresh this conversation first'
    if (s.goal.value) return 'End the goal first'
    if (s.loop.value && !s.loop.value.paused) return 'Pause the loop first'
    if (s.queue.value?.followUp.length || s.queue.value?.steering.length || s.scheduled.value.length) return 'Messages are still waiting'
    if (!s.context.idle.value || !s.settled.value || s.shellRunning.value || s.jobs.value.running.length || s.activeAgents.value.length) return 'Wait for the session to finish working'
  }

  async function duplicateSession(meta: SessionMeta) {
    const reason = duplicateBlock(meta)
    if (reason) throw new Error(reason)
    const tab = sourceTab(meta)
    const source = tab && sessions.get(tab.id)
    const previous = activeId.value
    const projects = useWorkspaces()
    const project = projects.byPath(meta.cwd, meta.file)
    const target: SessionTarget = { cwd: meta.cwd, workspaceId: source?.target.workspaceId ?? project?.id ?? workspaceId(meta.cwd) }
    const prefs = projects.byId(target.workspaceId)?.prefs
    const id = crypto.randomUUID()
    duplicating.add(meta.id)
    if (source) source.controlBusy.value = true
    try {
      const handle = source?.handle.value
      const opened = await host.open({
        ...target, runKey: id, scope: prefs?.scope ?? 'write', rules: prefs?.rules,
        extraDirs: projectFor(target)?.folders.slice(1).map(f => f.path),
        duplicate: { file: meta.file, id: meta.id, handle, modifiedMs: handle === undefined ? meta.modifiedMs : undefined },
      })
      // Only the verified destination goes into tabs.json. Activation rejoins this process by id.
      try {
        const copy = await host.request(opened.handle, { type: 'get_state' }, SessionState)
        if (copy.sessionId !== id || !copy.sessionFile || copy.sessionFile === meta.file) throw new Error('Unexpected duplicate identity.')
        target.file = copy.sessionFile
        target.sessionId = id
        const name = `Copy of ${copy.sessionName || meta.title || 'Untitled session'}`
        await host.request(opened.handle, { type: 'set_session_name', name })
      }
      catch (e) {
        await host.close(opened.handle).catch((err: unknown) => logError(errorText(err)))
        throw new Error(`Copy created (${target.file ?? id}) but not opened. ${errorText(e)}`, { cause: e })
      }
      const background = previous !== activeId.value
      open({ kind: 'session', target }, { id, after: tab?.id ?? previous, background })
      const session = ensureSession(tabs.value.find(t => t.id === id)!)!
      await session.ensureRunning()
      if (session.handle.value === undefined) throw new Error(`Copy created at ${target.file}. ${session.exit.value ?? 'Couldn’t open the copy.'}`)
      await session.setVisible(activeId.value === id)
      stopBeyondCap()
    }
    finally {
      if (source) source.controlBusy.value = false
      duplicating.delete(meta.id)
    }
  }

  host.onStatus((s: HostStatus) => {
    for (const sess of sessions.values()) sess.onStatus(s)
    if (s.sessionFile) {
      if (s.phase === 'exited') statusByFile.delete(s.sessionFile)
      else statusByFile.set(s.sessionFile, s)
    }
    // A process that just started counts toward the cap too (showing its tab came first).
    if (s.phase !== 'exited') stopBeyondCap()
    void persist()
  })

  shared.tabs = {
    tabs,
    activeId,
    active,
    recent,
    parked,
    activeSession: computed(() => (active.value ? sessions.get(active.value.id) : undefined)),
    sessionOf: id => sessions.get(id),
    sessionFor(id) {
      const had = sessions.get(id)
      if (had) return had
      const tab = tabs.value.find(t => t.id === id)
      const s = tab && !parked.has(id) ? ensureSession(tab) : undefined
      if (s && id === activeId.value) void s.ensureRunning().then(stopBeyondCap)
      return s
    },
    running: () => [...sessions.values()].filter(s => s.handle.value !== undefined),
    statusOf(id) {
      const s = sessions.get(id)
      return {
        streaming: s?.streaming.value ?? false,
        needsInput: (s?.dialogs.value.length ?? 0) > 0 || !!s?.pendingPlan.value,
        planning: s?.planning.value ?? false,
        exited: s?.phase.value === 'exited' && !!s.exit.value,
        agents: s?.activeAgents.value.length ?? 0,
      }
    },
    liveStatus(file) {
      const s = statusByFile.get(file)
      return s && { streaming: s.phase === 'streaming', needsInput: s.needsInput }
    },
    duplicateBlock,
    duplicateSession,
    async renameSession(meta, name) {
      const live = [...sessions.values()].find(s => s.sessionFile.value === meta.file && s.handle.value !== undefined)
      if (live) return live.rename(name)
      const w = useWorkspaces().byPath(meta.cwd, meta.file)
      const temp = createSession({ cwd: meta.cwd, workspaceId: w?.id ?? workspaceId(meta.cwd), file: meta.file, sessionId: meta.id }, 'always-ask', `rename-${crypto.randomUUID()}`)
      try {
        await temp.ensureRunning()
        if (temp.handle.value === undefined) throw new Error(temp.exit.value ?? 'omp did not start')
        await temp.rename(name)
      }
      finally {
        await temp.stop()
      }
    },
    open,
    openSession(target, { inActiveIfEmpty = true } = {}) {
      if (target.file) {
        target.sessionId ??= useWorkspaces().sessionByFile(target.file)?.id
        const existing = tabs.value.find((t) => {
          if (t.kind !== 'session') return false
          const s = sessions.get(t.id)
          return (s?.sessionFile.value ?? t.target.file) === target.file
            || (!!target.sessionId && (s?.state.value?.sessionId ?? t.target.sessionId) === target.sessionId)
        })
        if (existing) {
          activate(existing.id)
          return existing.id
        }
      }
      const replace = inActiveIfEmpty && active.value?.kind === 'empty' ? active.value.id : undefined
      return open({ kind: 'session', target }, { replace })
    },
    async close(id) {
      const i = tabs.value.findIndex(t => t.id === id)
      if (i < 0) return
      const tab = tabs.value[i]!
      const s = sessions.get(id)
      if (s?.controlBusy.value || s?.admitting.value) {
        useToast().add({ title: 'Wait for the session action to finish before closing.', color: 'warning' })
        return
      }
      if (s?.unsavedWork.value) {
        if (!await useOverlay().create(ConfirmModal, { destroyOnClose: true }).open({
          title: 'Discard unsaved session work?',
          description: 'Taken-back messages and unsaved to-do edits in this tab will be lost.',
          action: 'Discard and close',
        }).result) return
        s.takenBack.value = []
      }
      if (s?.gitAction.value) {
        useToast().add({ title: 'Wait for the Git operation to finish before closing.', color: 'warning' })
        return
      }
      if (s?.gitDrafts.size && !await useOverlay().create(ConfirmModal, { destroyOnClose: true }).open({
        title: 'Discard unsaved Git edits?',
        description: [...s.gitDrafts].map(key => key.slice(1).replaceAll('/', ' / ')).join('\n'),
        action: 'Discard and close',
      }).result) return
      if (s?.artifactSaves.size) {
        await Promise.all(Array.from(s.artifactSaves.values(), flush => flush()))
        if (s.artifactSaves.size) return
      }
      // Its terminals end with it, after asking if a command still runs (plans/W41 §3.1).
      if (s && !(await useTerminals().closeAll(s))) return
      if (s?.controlBusy.value || s?.admitting.value || s?.gitAction.value || s?.artifactSaves.size || !tabs.value.includes(tab)) return
      const file = s?.sessionFile.value
      const draft = s?.drafting.value ? useDrafts().idOf(s) : undefined
      closed.push(tab.kind === 'session' && (file || draft) ? { kind: 'session', target: { ...tab.target, file, draft } } : { kind: tab.kind === 'session' ? 'empty' : tab.kind } as TabParams)
      // Drop the view first so the UI moves on at once; omp's clean shutdown can take seconds.
      drop(id)
      parked.delete(id)
      tabs.value = tabs.value.filter(t => t.id !== id)
      order.value = order.value.filter(x => x !== id)
      if (activeId.value === id) {
        const next = order.value[0]
        if (next) activate(next)
        else open({ kind: 'empty' })
      }
      void persist()
      await s?.stop()
    },
    reopenClosed() {
      const p = closed.pop()
      if (!p) return
      if (p.kind === 'session') {
        const ws = useWorkspaces()
        const { workspaceId, cwd } = p.target
        const w = ws.byId(workspaceId)
        if (!w || (w.id !== NO_PROJECT && !projectPaths(w).some(path => sameFolder(path) === sameFolder(ws.homeOf(cwd))))) {
          open({ kind: 'empty' })
          return
        }
      }
      if (p.kind === 'session') shared.tabs!.openSession(p.target, { inActiveIfEmpty: false })
      else open(p)
    },
    activate,
    cycle(step) {
      const ids = order.value
      if (ids.length < 2) return
      activate((step === 1 ? ids[1] : ids.at(-1))!)
    },
  }

  // Restore the saved tabs. Whatever fails, the app opens: with the tabs it could read, or an
  // empty one (plans/W26-error-handling.md §3.5).
  void (async () => {
    // Saved in the row's order.
    let saved: Tab[] = []
    let active: string | undefined
    try {
      store = await openStore('tabs.json')
      await useModes().ready
      saved = (await store.get<Tab[]>('tabs')) ?? []
      accessByFile = (await store.get<Record<string, Scope>>('access')) ?? {}
      active = await store.get<string>('active')
    }
    catch (e) {
      logError(`Couldn't restore the tabs: ${errorText(e)}`)
    }
    const projects = useWorkspaces()
    await Promise.all([projects.ready, useDrafts().ready()])
    // An old folder-only tab has no project to run under. Its history stays available on Home.
    saved = saved.filter((t) => {
      if (t.kind !== 'session') return true
      const { cwd, file, workspaceId } = t.target
      const w = projects.isNoProject(cwd) ? projects.noProject.value : (workspaceId !== NO_PROJECT && projects.byId(workspaceId)) || projects.byPath(cwd, file)
      if (!w) return false
      t.target.workspaceId = w.id
      if (file) projects.remember(file, w.id)
      return true
    })
    // Tabs opened while the store loaded (a sidebar click at startup) are kept, after the saved ones.
    const opened = tabs.value.filter(t => t.kind !== 'empty')
    // Tab lists saved before the overhaul can hold several Settings or New-session views.
    const all = [...saved, ...opened].filter((t, i, list) => t.kind === 'session' || list.findIndex(u => u.kind === t.kind) === i)
    tabs.value = all.length ? all : [{ id: crypto.randomUUID(), kind: 'empty' }]
    order.value = tabs.value.map(t => t.id)
    restored = true
    useDrafts().settleTabs(new Set(order.value))
    const want = opened.at(-1)?.id ?? active
    activate(tabs.value.some(t => t.id === want) ? want! : tabs.value[0]!.id)
    await adoptLive().catch((e: unknown) => logError(`Couldn't reattach running sessions: ${errorText(e)}`))
  })().catch((e: unknown) => logError(`Couldn't restore the tabs: ${errorText(e)}`))
  return shared.tabs
}

export async function newSessionIn(ws: Workspace, source?: Session): Promise<void> {
  const target = ws.id === NO_PROJECT ? await oneOffTarget() : { cwd: ws.path, workspaceId: ws.id, model: ws.prefs.model }
  const tabs = useTabs()
  // Recheck after the folder dialog or one-off allocation. Never retarget a running process.
  if (source && source === tabs.activeSession.value && source.atStart.value && !source.drafting.value
    && !source.controlBusy.value && !source.hasControlDrafts.value && !source.admitting.value
    && !source.submitting.value && !source.target.file && !source.state.value?.sessionName
    && !source.dialogs.value.length && !source.pendingPlan.value && !source.scheduled.value.length
    && !useTerminals().of(source).length) {
    tabs.open({ kind: 'session', target }, { replace: tabs.activeId.value })
  }
  else tabs.openSession(target)
}

/** The top row, shortcut and palette all respect the project in front, including No project. */
export function useNewSessionHere() {
  const ws = useWorkspaces()
  const tabs = useTabs()
  const ui = useUi()
  return async () => {
    await ws.ready
    const active = tabs.activeSession.value
    const w = active && ws.byId(active.target.workspaceId)
    if (w) return newSessionIn(w)
    ui.destinationOpen.value = true
  }
}

async function oneOffTarget() {
  return { cwd: await host.noProjectNew(), workspaceId: NO_PROJECT }
}

/** A conversation without a project (plans/W23-no-project.md): an empty folder of its own, made
 *  now; it starts on "Ask first" with memory off (the host's overlay). Resolves with its view. */
export async function newConversation(): Promise<string> {
  return useTabs().openSession(await oneOffTarget())
}

/** A conversation without a project in Creator Mode (plans/W24-creator-mode.md §3.1), with
 *  `text` waiting in its composer for the user to finish. */
export async function newCreatorConversation(text?: string): Promise<void> {
  const id = await newConversation()
  const s = useTabs().sessionOf(id)
  if (!s) return
  await s.ensureRunning()
  await s.setMode(CREATOR)
  if (text) {
    const ui = useUi()
    ui.composerInsert.value = { text, append: false, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
  }
}

/** A session's project (plans/W56-projects.md §3.3): the project's folders, the session's own
 *  folder in place of the project's (a worktree's session works in the worktree). None for a
 *  conversation without a project. */
function projectFor({ cwd, workspaceId }: SessionTarget): ProjectInfo | undefined {
  const ws = useWorkspaces()
  const w = ws.byId(workspaceId)
  if (!w || w.id === NO_PROJECT) return undefined
  return projectInfo(w, cwd, ws.homeOf(cwd))
}

export function useTabTitle(tabId: string): string {
  const tabs = useTabs()
  const tab = tabs.tabs.value.find(t => t.id === tabId)
  if (!tab) return ''
  return TAB_KINDS[tab.kind].title(tab, tabs.sessionOf(tab.id))
}
