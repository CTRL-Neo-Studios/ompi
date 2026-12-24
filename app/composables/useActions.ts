// One action list feeds the ⌘K palette, keyboard shortcuts and menus.
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { computed } from 'vue'
import type { Ref } from 'vue'
import { newSessionIn, useTabTitle, useTabs } from './useTabs'
import { openGit, openPull, openView, revealEntry, useUi } from './useUi'
import { SCOPES, useWorkspaces } from './useWorkspaces'
import { useMoveSession } from './useMoveSession'
import { useOpenCollab, useSessionTools } from './useSessionTools'
import { routeSlash, visibleCommand } from '~/utils/omp/slash'
import { background } from '~/utils/background'
import { firstLine } from '~/utils/omp/outline'
import type { Item } from '~/utils/omp/transcript'
import { conversationOf } from '~/utils/sessions'
import { kbds } from '~/utils/shortcuts'

/** Every action's onSelect, with failures reported instead of dropped. */
function guarded(items: CommandPaletteItem[], report: (message: string) => void): CommandPaletteItem[] {
  return items.map((item) => {
    const { onSelect, children } = item
    return {
      ...item,
      ...(onSelect ? { onSelect: (e: Event) => background(() => onSelect(e), report) } : {}),
      ...(children ? { children: guarded(children, report) } : {}),
    }
  })
}

/** A session's prompts, newest first, each going to its place in the conversation: Go to message
 *  (plans/W29-conversations.md §3.4). */
const promptItems = (items: readonly Item[]): CommandPaletteItem[] =>
  items.flatMap(i => (i.kind === 'user' ? [{ label: firstLine(i.text) || '(attachments)', icon: 'i-lucide-message-square', onSelect: () => revealEntry(i.entryId) }] : [])).reverse()

export function useActions(scope: Ref<string>) {
  const tabs = useTabs()
  const ws = useWorkspaces()
  const newSessionHere = useNewSessionHere()
  const create = useNewProject()
  const appearance = useSettings()
  const u = useUi()
  const report = useReport()()
  const move = useMoveSession()
  const tools = useSessionTools()
  const collab = useOpenCollab()
  const clearContext = useClearContext()
  const pluginViews = usePluginViews()
  const livePages = useLivePages()

  const insert = (text: string) => {
    u.composerInsert.value = { text, seq: (u.composerInsert.value?.seq ?? 0) + 1 }
  }

  const groups = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() => {
    const active = tabs.activeSession.value
    const s = !scope.value || active?.target.workspaceId === scope.value ? active : undefined
    const projects = ws.workspaces.value.filter(w => !scope.value || w.id === scope.value)
    const out: CommandPaletteGroup<CommandPaletteItem>[] = [
      {
        id: 'views',
        label: 'Views',
        items: [
          { label: 'Close this view', icon: 'i-lucide-x', kbds: kbds('closeView'), onSelect: () => tabs.activeId.value && tabs.close(tabs.activeId.value) },
          { label: 'Reopen closed view', icon: 'i-lucide-rotate-ccw', kbds: kbds('reopenView'), onSelect: () => tabs.reopenClosed() },
          ...tabs.recent.value.slice(1).flatMap((t, i) => scope.value && t.kind === 'session' && t.target.workspaceId !== scope.value
            ? []
            : [{
                label: `Go to: ${useTabTitle(t.id)}`,
                icon: 'i-lucide-arrow-right',
                ...(i < 9 ? { kbds: ['meta', String(i + 1)] } : {}),
                onSelect: () => tabs.activate(t.id),
              }]),
        ],
      },
      {
        id: 'sessions',
        label: 'Sessions',
        items: [
          {
            label: 'New session',
            icon: 'i-lucide-plus',
            kbds: kbds('newSession'),
            onSelect: newSessionHere,
          },
          {
            label: 'New conversation without a project',
            icon: 'i-lucide-message-square-dashed',
            kbds: kbds('newConversation'),
            onSelect: () => newConversation(),
          },
          {
            label: 'Make a plugin',
            icon: 'i-lucide-wand-sparkles',
            suffix: 'Creator Mode',
            onSelect: () => newCreatorConversation(),
          },
          {
            label: 'Home',
            icon: 'i-lucide-house',
            kbds: kbds('home'),
            onSelect: () => tabs.open({ kind: 'empty' }),
          },
          ...(projects.length
            ? [{
                label: 'New session in…',
                icon: 'i-lucide-folder-plus',
                children: projects.map(w => ({ label: w.name, suffix: w.path, icon: 'i-lucide-folder', onSelect: () => newSessionIn(w) })),
              }]
            : []),
          { label: 'New project…', icon: 'i-lucide-folder-plus', onSelect: () => create() },
          { label: 'Collab…', icon: 'i-lucide-users', description: 'Join a live session or copy an invite', onSelect: () => collab() },
        ],
      },
    ]
    if (s) {
      const meta = ws.sessions.value.find(m => m.file === s.sessionFile.value)
      out.push({
        id: 'session',
        label: 'This session',
        items: [
          { label: s.planning.value ? 'Leave plan mode' : 'Plan mode', icon: 'i-lucide-map', kbds: kbds('plan'), disabled: !s.caps.value.plan || s.phase.value !== 'idle' || s.shellRunning.value || !!s.pendingPrompt.value || !!s.pendingPlan.value || !!s.dialogs.value.length, onSelect: () => s.setPlanning(!s.planning.value) },
          { label: 'Change model…', icon: 'i-lucide-cpu', kbds: kbds('model'), onSelect: () => u.modelPickerRequest.value++ },
          { label: 'Go to message…', icon: 'i-lucide-text-search', kbds: kbds('goToMessage'), children: promptItems(s.items.value) },
          { label: 'Show the outline', icon: 'i-lucide-list-tree', onSelect: () => openView('outline') },
          ...(newsOf(s) ? [{ label: 'Go to what\'s new', icon: 'i-lucide-arrow-up', onSelect: () => revealEntry(newsOf(s)!.entryId) }] : []),
          toolCallsItem(s),
          // The page omp acted in last, live in its sidebar tab (plans/W34-browser-pip.md §3.4); else the Browser view.
          {
            label: 'Show omp\'s browser',
            icon: 'i-lucide-globe',
            onSelect: () => {
              const page = livePages.of(s.handle.value)[0]
              openView('browser', page && `#${page.block}`)
            },
          },
          {
            label: 'Access scope',
            icon: 'i-lucide-shield',
            children: SCOPES.map(sc => ({ label: sc.label, description: sc.description, icon: sc.icon, onSelect: () => s.setScope(sc.value) })),
          },
          { label: 'Compact context', icon: 'i-lucide-shrink', onSelect: () => s.makeRoom({ how: 'summary' }) },
          { label: 'Clear context…', suffix: '/clear', icon: 'i-lucide-history', disabled: !s.context.idle.value || s.controlBusy.value, onSelect: () => clearContext(s, () => tabs.activeSession.value === s) },
          { label: 'Reconnect to provider', suffix: '/fresh', icon: 'i-lucide-refresh-cw', disabled: !s.context.idle.value || s.controlBusy.value || !s.context.reconnectSupported.value, onSelect: () => s.context.reconnect(() => tabs.activeSession.value === s) },
          { label: 'Show what this session loads', icon: 'i-lucide-layers', onSelect: () => openView('loaded') },
          { label: 'Show the agents', icon: 'i-lucide-bot', disabled: !s.agents.value.length, onSelect: () => openView('agents') },
          { label: 'Open the terminal', icon: 'i-lucide-square-terminal', kbds: kbds('terminal'), onSelect: () => openView('terminal') },
          { label: 'Show the repository (Git)', icon: 'i-lucide-git-compare', disabled: !s.caps.value.git, onSelect: () => openView('git') },
          // Git beyond the changes (plans/W33-git-window.md §3.5): the view does each, in its words.
          { label: 'Fetch', icon: 'i-lucide-refresh-cw', disabled: !s.caps.value.git, onSelect: () => openGit('fetch') },
          { label: 'Pull', icon: 'i-lucide-arrow-down', disabled: !s.caps.value.git, onSelect: () => openGit('pull') },
          { label: 'Push', icon: 'i-lucide-arrow-up', disabled: !s.caps.value.git, onSelect: () => openGit('push') },
          { label: 'Switch branch…', icon: 'i-lucide-git-branch', disabled: !s.caps.value.git, onSelect: () => openGit('branches') },
          { label: 'New branch…', icon: 'i-lucide-git-branch-plus', disabled: !s.caps.value.git, onSelect: () => openGit('new-branch') },
          { label: 'Show the history', icon: 'i-lucide-history', disabled: !s.caps.value.git, onSelect: () => openGit('history') },
          { label: 'Pull requests', icon: 'i-lucide-git-pull-request', disabled: !s.caps.value.git, onSelect: () => openGit('pulls') },
          { label: 'New pull request…', icon: 'i-lucide-git-pull-request-create', disabled: !s.caps.value.git, onSelect: () => openPull('new') },
          // Plugins' views (plans/W24-creator-mode.md §3.4), in the sidebar.
          ...pluginViews.views.value.map(v => ({ label: `Show ${v.title}`, suffix: v.plugin, icon: v.icon, onSelect: () => openView('plugin-view', v.key) })),
          { label: 'Review changes…', icon: 'i-lucide-scan-search', disabled: s.streaming.value, onSelect: () => s.prompt('/review') },
          { label: 'Forget remembered approvals', icon: 'i-lucide-eraser', onSelect: () => s.prompt('/forget-approvals') },
          { label: 'Fork session', description: 'Continue in this tab', icon: 'i-lucide-git-fork', onSelect: () => s.fork() },
          { label: 'Move to a new worktree…', icon: 'i-lucide-git-branch-plus', onSelect: () => move.toWorktree(s) },
          { label: 'Move to another project…', icon: 'i-lucide-folder-input', onSelect: () => move.toFolder(s) },
          // Pin, export, share, copy (plans/W50-sessions.md §3.2), once omp has written the file.
          ...(meta ? tools.items(meta, conversationOf(ws.sessions.value, meta.file)) : [tools.duplicateItem()]),
          { label: s.queueSupported.value ? 'Stop and take back queued messages' : 'Stop · queued input may start another turn', icon: 'i-lucide-square', kbds: kbds('stop'), disabled: !s.streaming.value || s.controlBusy.value, onSelect: () => s.stopAndRecover() },
        ],
      })
      const bySource = new Map<string, CommandPaletteItem[]>()
      const choose = (command: string, more?: string) => {
        if (tabs.activeSession.value !== s) return
        const route = routeSlash(command, false, s.commands.value, s.phase.value !== 'idle' || s.shellRunning.value || !!s.pendingPrompt.value)
        if (route.kind === 'refuse') throw new Error(route.reason)
        if (more || route.kind === 'local') {
          if (s.draft.text.value.trim()) throw new Error('Finish or clear the current draft before inserting a command.')
          return insert(`${command} `)
        }
        return s.prompt(command)
      }
      for (const c of s.commands.value) {
        if (!visibleCommand(c)) continue
        const item: CommandPaletteItem = {
          label: `/${c.name}`,
          description: c.description,
          icon: 'i-lucide-terminal',
          ...(c.subcommands?.length
            ? { children: c.subcommands.map(sc => ({ label: `/${c.name} ${sc.name}`, description: sc.description, onSelect: () => choose(`/${c.name} ${sc.name}`, sc.usage) })) }
            : { onSelect: () => choose(`/${c.name}`, c.input?.hint) }),
        }
        const list = bySource.get(c.source) ?? []
        list.push(item)
        bySource.set(c.source, list)
      }
      const SOURCE_LABEL: Record<string, string> = { builtin: 'Commands', skill: 'Skills', extension: 'Extensions', custom: 'Custom commands', mcp_prompt: 'MCP prompts', file: 'File commands' }
      // Commands, skills and the rest show once there is a query: each row costs ~1.5 ms to mount,
      // and listing them all on open more than doubled the palette's open time (PERFORMANCE.md).
      // The composer's `/` menu lists them without a query.
      for (const [src, items] of bySource) out.push({ id: `cmd-${src}`, label: SOURCE_LABEL[src] ?? src, items })
    }
    out.push({
      id: 'app',
      label: 'App',
      items: [
        { label: 'Settings', icon: 'i-lucide-settings', kbds: kbds('settings'), onSelect: () => tabs.open({ kind: 'settings' }) },
        { label: 'Usage', icon: 'i-lucide-gauge', onSelect: () => (u.usageOpen.value = true) },
        { label: 'Toggle sessions sidebar', icon: 'i-lucide-panel-left', kbds: kbds('sidebar'), onSelect: toggleSessions },
        ...(tabs.active.value?.kind === 'session' ? [{ label: u.focus.value ? 'Leave focus mode' : 'Focus mode', icon: 'i-lucide-focus', kbds: kbds('focus'), onSelect: () => (u.focus.value = !u.focus.value) }] : []),
        ...(tabs.active.value?.kind === 'session' ? [{ label: 'Toggle details sidebar', icon: 'i-lucide-panel-right', kbds: kbds('details'), onSelect: () => (u.sidePanelOpen.value = !u.sidePanelOpen.value) }] : []),
        { label: 'Refresh sessions', icon: 'i-lucide-refresh-cw', onSelect: () => ws.refresh() },
      ],
    })
    out.push({
      id: 'theme',
      label: 'Theme',
      items: (['system', 'day', 'night'] as const).map(mode => ({
        label: mode === 'system' ? 'System theme' : mode === 'day' ? 'Light theme' : 'Dark theme',
        icon: mode === 'system' ? 'i-lucide-monitor' : mode === 'day' ? 'i-lucide-sun' : 'i-lucide-moon',
        onSelect: () => appearance.update('appearance', { mode }),
      })),
    })
    return out.map(g => ({ ...g, items: guarded(g.items ?? [], report) }))
  })

  /** Go to message alone (⌘G): the palette opens on it. */
  const messages = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() => {
    const s = tabs.activeSession.value
    return s ? [{ id: 'messages', label: 'Go to message', items: guarded(promptItems(s.items.value), report) }] : []
  })

  return { groups, messages }
}
