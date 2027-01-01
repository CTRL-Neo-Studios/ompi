// Dev-only: stand in for Tauri's IPC in a plain browser, so the app can be driven end to end
// against the real Rust host (`src-tauri/src/e2e.rs`) and a real omp. ompi's own commands go over
// a WebSocket to that host; plugins it needs are answered here (store in localStorage, dialogs
// from the host's e2e workspace). Installed by `plugins/e2e.client.ts` when the page has `?e2e=`.
import { emit } from '@tauri-apps/api/event'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'

/** Commands the Rust host serves; the rest are plugin calls handled in the page. */
const HOST_COMMANDS = new Set([
  'artifact_folder', 'artifact_moves', 'artifact_organize',
  'omp_info', 'omp_redetect', 'omp_models', 'omp_usage', 'omp_stats', 'omp_history', 'session_artifacts', 'artifact_read', 'artifact_preview', 'artifact_history', 'artifact_version', 'artifact_save', 'artifact_write', 'artifact_comments', 'artifact_comment', 'artifact_page', 'session_list', 'session_open', 'session_attach', 'session_detach', 'session_status', 'session_live', 'session_send',
  'session_visible', 'session_request', 'session_refresh_file', 'session_close', 'session_delete', 'session_versions', 'plan_read', 'plan_write', 'plan_save', 'palette_read', 'palette_write',
  'scope_set', 'browser_allow', 'workspace_rules_set', 'omp_candidates', 'omp_choose', 'omp_check_update', 'omp_setup_plan', 'omp_setup_start', 'omp_setup_state', 'omp_setup_stop', 'session_page',
  'session_access', 'session_pin', 'session_search', 'session_text', 'storage_report', 'storage_clean',
  'omp_config_list', 'omp_config_set', 'omp_config_reset', 'omp_config_options', 'mcp_servers', 'mcp_save', 'mcp_test', 'omp_blob', 'omp_auth_key', 'dir_bytes', 'memory_list',
  'model_context', 'save_model_context',
  'drafts_load', 'draft_write', 'draft_picture_write', 'draft_picture', 'drafts_bytes', 'drafts_clear',
  'folders', 'folder_editors', 'open_folder', 'clipboard_files',
  'collab_list', 'collab_link',
  'plugin_list', 'plugin_set_enabled', 'plugin_features', 'plugin_set_features', 'plugin_settings', 'plugin_set_setting', 'plugin_doctor', 'plugin_upgrade', 'plugin_uninstall',
  'plugin_search', 'plugin_package', 'plugin_install', 'marketplace_list', 'marketplace_add', 'marketplace_refresh', 'marketplace_remove', 'marketplace_upgrade', 'plugin_updates',
  'no_project_root', 'no_project_new', 'no_project_files', 'no_project_remove', 'missing_folders',
  'made_root', 'made_read', 'made_link', 'made_remove', 'plugin_view_page',
  'terminal_open', 'terminal_write', 'terminal_resize', 'terminal_close', 'terminal_busy',
])

type Args = Record<string, unknown>
interface Reply { id: number, ok: boolean, value?: unknown, error?: string }
interface ChannelLike { id: number }

declare global {
  interface Window {
    __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void }
  }
}

/** Connect to the e2e host at `url` and route IPC through it. Resolves once connected. */
export async function installE2eIpc(url: string): Promise<void> {
  const ws = new WebSocket(url)
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = () => reject(new Error(`e2e host not reachable at ${url}`))
  })

  // System notifications are recorded instead of shown, so a test can read them back.
  const sent: { title: string, body?: string }[] = []
  Object.assign(window, { __ompiNotifications: sent })
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: Object.assign(function (title: string, options?: { body?: string }) {
      sent.push({ title, body: options?.body })
    }, { permission: 'granted', requestPermission: async () => 'granted' }),
  })

  let nextId = 1
  const pending = new Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void }>()
  // Channel id → index of the next message, which Tauri's Channel uses to keep order.
  const channels = new Map<number, number>()

  ws.onmessage = (e: MessageEvent<string>) => {
    const msg = JSON.parse(e.data) as Partial<Reply> & { event?: string, payload?: unknown, channel?: number, message?: unknown, bytes?: string }
    if (msg.channel !== undefined) {
      const index = channels.get(msg.channel) ?? 0
      channels.set(msg.channel, index + 1)
      // A terminal's raw bytes come as base64 (`e2e.rs`); Tauri hands raw channel messages over as an ArrayBuffer.
      const message = msg.bytes === undefined ? msg.message : Uint8Array.from(atob(msg.bytes), c => c.charCodeAt(0)).buffer
      window.__TAURI_INTERNALS__.runCallback(msg.channel, { index, message })
    }
    else if (msg.event) {
      void emit(msg.event, msg.payload)
    }
    else if (msg.id !== undefined) {
      const p = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.ok) p?.resolve(msg.value ?? null)
      else p?.reject(new Error(msg.error ?? 'e2e host error'))
    }
  }
  ws.onclose = () => {
    for (const p of pending.values()) p.reject(new Error('e2e host connection closed'))
    pending.clear()
    console.error('[e2e] host connection closed')
  }

  const call = (cmd: string, args: Args = {}): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, cmd, args }))
    })

  mockWindows('main')
  mockIPC(async (cmd, payload) => {
    const args = (payload ?? {}) as Args
    if (HOST_COMMANDS.has(cmd)) {
      if (cmd === 'session_attach' || cmd === 'terminal_open') {
        const key = cmd === 'session_attach' ? 'channel' : 'output'
        const channel = args[key] as ChannelLike
        channels.set(channel.id, 0)
        return call(cmd, { ...args, [key]: channel.id })
      }
      return call(cmd, args)
    }
    if (cmd.startsWith('plugin:store|')) return store(cmd.slice('plugin:store|'.length), args)
    return plugin(cmd, args, call)
  }, { shouldMockEvents: true })
}

// --- plugin-store, kept in localStorage so a reload restores tabs and workspaces like the app does

const STORE_PREFIX = 'ompi-e2e:store:'
const stores = new Map<number, { path: string, data: Map<string, unknown> }>()
let nextRid = 1

function readStore(path: string): Map<string, unknown> {
  try {
    return new Map(Object.entries(JSON.parse(localStorage.getItem(STORE_PREFIX + path) ?? '{}') as Record<string, unknown>))
  }
  catch {
    return new Map()
  }
}

function store(op: string, args: Args): unknown {
  if (op === 'load' || op === 'get_store') {
    const path = String(args.path)
    for (const [rid, s] of stores) if (s.path === path) return rid
    if (op === 'get_store') return null
    const rid = nextRid++
    stores.set(rid, { path, data: readStore(path) })
    return rid
  }
  const s = stores.get(Number(args.rid))
  if (!s) throw new Error(`store ${String(args.rid)} is not loaded`)
  const key = String(args.key)
  const ops: Record<string, () => unknown> = {
    set: () => void s.data.set(key, args.value),
    get: () => [s.data.get(key) ?? null, s.data.has(key)],
    has: () => s.data.has(key),
    delete: () => s.data.delete(key),
    clear: () => s.data.clear(),
    reset: () => s.data.clear(),
    keys: () => [...s.data.keys()],
    values: () => [...s.data.values()],
    entries: () => [...s.data.entries()],
    length: () => s.data.size,
    reload: () => void (s.data = readStore(s.path)),
    save: () => localStorage.setItem(STORE_PREFIX + s.path, JSON.stringify(Object.fromEntries(s.data))),
  }
  return ops[op]?.() ?? null
}

// --- other plugins: dialogs come from the host's e2e workspace; the rest use browser APIs or do nothing

async function plugin(cmd: string, args: Args, call: (cmd: string, args?: Args) => Promise<unknown>): Promise<unknown> {
  const options = (args.options ?? {}) as { directory?: boolean, multiple?: boolean, title?: string }
  switch (cmd) {
    case 'plugin:dialog|open': {
      const path = await call('e2e_pick', { directory: options.directory ?? false, title: options.title })
      return options.multiple ? [path] : path
    }
    case 'plugin:dialog|save':
      return call('e2e_save_path', { name: (args.options as { defaultPath?: string } | undefined)?.defaultPath })
    case 'plugin:dialog|ask':
    case 'plugin:dialog|confirm':
      return window.confirm(String(args.message ?? ''))
    case 'plugin:dialog|message':
      return 'Ok'
    case 'plugin:clipboard-manager|write_text':
      await navigator.clipboard.writeText(String(args.text ?? ''))
      return null
    case 'plugin:clipboard-manager|read_text':
      return navigator.clipboard?.readText().catch(() => '') ?? ''
    case 'plugin:opener|open_url':
      window.open(String(args.url), '_blank', 'noopener')
      return null
    // ompi's own updates. A debug build has no updater, which is what a page gets here too;
    // `localStorage['ompi-e2e:update'] = '9.9.9'` stands in for a release, whose download
    // stops at 42% and never installs. `window.__ompiUpdateCheck` holds the last check's
    // options (the channel header).
    case 'plugin:updater|check': {
      Object.assign(window, { __ompiUpdateCheck: args })
      const version = localStorage.getItem('ompi-e2e:update')
      if (!version) throw new Error('updater.check not allowed. Plugin not found')
      return { rid: 1, currentVersion: '0.0.0', version, rawJson: {} }
    }
    case 'plugin:updater|download_and_install': {
      const { id } = args.onEvent as ChannelLike
      window.__TAURI_INTERNALS__.runCallback(id, { index: 0, message: { event: 'Started', data: { contentLength: 100 } } })
      window.__TAURI_INTERNALS__.runCallback(id, { index: 1, message: { event: 'Progress', data: { chunkLength: 42 } } })
      return new Promise(() => {})
    }
    // A browser can't know the user's folders: `homeDir()` answers `''`, so paths keep their
    // whole text, as with no home folder.
    case 'plugin:path|resolve_directory':
      return ''
    default:
      // Window chrome, drag-drop registration, revealing a file in the file manager and the like
      // have no browser counterpart; they succeed and do nothing.
      return null
  }
}
