// One action list feeds the ⌘K palette, keyboard shortcuts and menus.
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { computed } from 'vue'
import type { ComputedRef } from 'vue'
import { newSessionIn, useTabTitle, useTabs } from './useTabs'
import { useUi } from './useUi'
import { SCOPES, addWorkspaceFolder, useWorkspaces, workspaceId } from './useWorkspaces'
import { background } from '~/utils/background'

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

export function useActions(): { groups: ComputedRef<CommandPaletteGroup<CommandPaletteItem>[]> } {
  const tabs = useTabs()
  const ws = useWorkspaces()
  const u = useUi()
  const toast = useToast()
  const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })

  const insert = (text: string) => {
    u.composerInsert.value = { text, seq: (u.composerInsert.value?.seq ?? 0) + 1 }
  }

  const groups = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() => {
    const s = tabs.activeSession.value
    const out: CommandPaletteGroup<CommandPaletteItem>[] = [
      {
        id: 'tabs',
        label: 'Tabs',
        items: [
          { label: 'New tab', icon: 'i-lucide-square-plus', kbds: ['meta', 't'], onSelect: () => tabs.open({ kind: 'empty' }) },
          { label: 'Close tab', icon: 'i-lucide-x', kbds: ['meta', 'w'], onSelect: () => tabs.activeId.value && tabs.close(tabs.activeId.value) },
          { label: 'Reopen closed tab', icon: 'i-lucide-rotate-ccw', kbds: ['meta', 'shift', 't'], onSelect: () => tabs.reopenClosed() },
          ...tabs.tabs.value.map(t => ({
            label: `Go to: ${useTabTitle(t.id)}`,
            icon: 'i-lucide-arrow-right',
            onSelect: () => tabs.activate(t.id),
          })),
        ],
      },
      {
        id: 'sessions',
        label: 'Sessions',
        items: [
          {
            label: 'New session in…',
            icon: 'i-lucide-plus',
            kbds: ['meta', 'n'],
            children: ws.workspaces.value.map(w => ({ label: w.name, suffix: w.path, icon: 'i-lucide-folder', onSelect: () => newSessionIn(w) })),
          },
          {
            label: 'Open session…',
            icon: 'i-lucide-history',
            children: ws.sessions.value.slice(0, 300).map(m => ({
              label: m.title ?? 'Untitled session',
              suffix: m.cwd.split('/').at(-1),
              icon: 'i-lucide-message-square',
              onSelect: () => {
                const w = ws.byPath(m.cwd)
                tabs.openSession({ cwd: m.cwd, workspaceId: w?.id ?? workspaceId(m.cwd), file: m.file, extraDirs: w?.prefs.extraDirs })
              },
            })),
          },
          { label: 'Add workspace folder…', icon: 'i-lucide-folder-plus', onSelect: () => addWorkspaceFolder() },
        ],
      },
    ]
    if (s) {
      out.push({
        id: 'session',
        label: 'This session',
        items: [
          { label: s.planning.value ? 'Leave plan mode' : 'Plan mode', icon: 'i-lucide-map', kbds: ['meta', 'shift', 'p'], disabled: !s.caps.value.plan, onSelect: () => s.setPlanning(!s.planning.value) },
          { label: 'Change model…', icon: 'i-lucide-cpu', kbds: ['meta', 'm'], onSelect: () => u.modelPickerRequest.value++ },
          {
            label: 'Access scope',
            icon: 'i-lucide-shield',
            children: SCOPES.map(sc => ({ label: sc.label, description: sc.description, icon: sc.icon, onSelect: () => s.setScope(sc.value) })),
          },
          { label: 'Compact context', icon: 'i-lucide-shrink', onSelect: () => s.prompt('/compact') },
          { label: 'Fork session', icon: 'i-lucide-git-fork', onSelect: () => s.fork() },
          { label: 'Abort', icon: 'i-lucide-square', kbds: ['escape'], disabled: !s.streaming.value, onSelect: () => s.abort() },
          { label: 'Toggle side panel', icon: 'i-lucide-panel-right', kbds: ['meta', '\\'], onSelect: () => (u.sidePanelOpen.value = !u.sidePanelOpen.value) },
        ],
      })
      const bySource = new Map<string, CommandPaletteItem[]>()
      for (const c of s.commands.value) {
        if (c.name === 'ompi') continue
        const item: CommandPaletteItem = {
          label: `/${c.name}`,
          description: c.description,
          icon: 'i-lucide-terminal',
          ...(c.subcommands?.length
            ? { children: c.subcommands.map(sc => ({ label: `/${c.name} ${sc.name}`, description: sc.description, onSelect: () => (sc.usage ? insert(`/${c.name} ${sc.name} `) : s.prompt(`/${c.name} ${sc.name}`)) })) }
            : { onSelect: () => (c.input?.hint ? insert(`/${c.name} `) : s.prompt(`/${c.name}`)) }),
        }
        const list = bySource.get(c.source) ?? []
        list.push(item)
        bySource.set(c.source, list)
      }
      const SOURCE_LABEL: Record<string, string> = { builtin: 'Commands', skill: 'Skills', extension: 'Extensions', custom: 'Custom commands', mcp_prompt: 'MCP prompts', file: 'File commands' }
      for (const [src, items] of bySource) out.push({ id: `cmd-${src}`, label: SOURCE_LABEL[src] ?? src, items })
    }
    out.push({
      id: 'app',
      label: 'App',
      items: [
        { label: 'Settings', icon: 'i-lucide-settings', kbds: ['meta', ','], onSelect: () => tabs.open({ kind: 'settings' }) },
        { label: 'Toggle sidebar', icon: 'i-lucide-panel-left', kbds: ['meta', 'b'], onSelect: () => (u.sidebarCollapsed.value = !u.sidebarCollapsed.value) },
        { label: 'Refresh sessions', icon: 'i-lucide-refresh-cw', onSelect: () => ws.refresh() },
      ],
    })
    return out.map(g => ({ ...g, items: guarded(g.items ?? [], report) }))
  })

  return { groups }
}
