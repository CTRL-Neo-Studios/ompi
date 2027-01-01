// Thin typed wrapper over the Rust session host commands.
import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { z } from 'zod'
import { useSettings } from '~/composables/useSettings'
import { fit } from './fit'
import { OwnershipError } from './ownership'
import type { ComputerPermissions, HostStatus, McpProbe, McpServer, MemoryRow, OmpCandidate, OmpConfigEntry, OmpInfo, OmpSetupState, OwnershipBlock, Scope, SearchHit, SessionMeta, SessionsChanged, StorageReport, Version } from './types'
import type { CommentEvent } from './comments'
import type { ModelOverride, ModelWindow } from './model-context'
import type { CollabAccess, CollabRoom } from './collab'
import type { CatalogPackage, DoctorCheck, MadePlugin, Marketplace, PackageInfo, PluginFeatures, PluginList, PluginSettings, PluginUpdate, ViewTheme } from './plugins'

export interface OpenArgs {
  cwd: string
  resume?: string
  sessionId?: string
  /** One launch only: fork this saved source into a new session whose id is runKey. */
  duplicate?: { file: string, id: string, handle?: number, modifiedMs?: number }
  provisional?: boolean
  openForChat?: boolean
  model?: string
  apiKey?: string
  extraDirs?: string[]
  workspaceId: string
  runKey: string
  scope: Scope
  planning?: boolean
  rules?: Record<string, Policy>
  /** omp's pages show live in ompi's window (W34.D7); on unless said. */
  liveBrowser?: boolean
}

/** A file in a session's artifact folder. `name` is relative to it. */
export interface Artifact {
  name: string
  path: string
  size: number
  modified: number
}

export type ArtifactContent
  = | { kind: 'text', text: string, truncated: boolean }
    | { kind: 'image', mime: string, base64: string }
    | { kind: 'binary', size: number }

/** One saved state of an artifact. `user`: the user's edits in ompi, one per run of them;
 *  `disk`: the file differs from the last of the others. */
export interface ArtifactVersion { at: number, agent: string, tool: 'write' | 'edit' | 'user' | 'disk', size: number }
/** An artifact (a file name in the session's `local/artifacts/`) and its versions, oldest first. */
export interface ArtifactHistory { name: string, versions: ArtifactVersion[] }
export interface ArtifactMove { from: string, to: string, calls: string[], at: number }
export type ArtifactAction = 'create' | 'move' | 'remove'

export type Policy = 'allow' | 'prompt' | 'deny'

export interface Opened {
  handle: number
  /** The executable that started this process, including after a webview reload. */
  ompVersion?: string
  supportsBashExcludeFromContext?: boolean
  /** The key already had a live process (webview reload); `scope` and `planning` are what it runs with. */
  reattached: boolean
  scope: Scope
  planning: boolean
}

export interface RequestOptions {
  /** How long Rust waits for omp's response. Default 60 s; compaction needs longer. */
  timeoutMs?: number
}

const Response = z.object({ success: z.boolean(), command: z.string(), data: z.unknown().optional(), error: z.string().optional() })

/** Each attached session's channel, by handle. Tauri keeps a channel's callback until the host
 *  says the channel ended, and with it the whole session it feeds: a closed session's channel
 *  lets go of it here (plans/W25-performance.md §6.6). The empty callback stays until then. */
const channels = new Map<number, Channel<unknown>>()
function release(handle: number): void {
  const c = channels.get(handle)
  if (c) c.onmessage = () => {}
  channels.delete(handle)
}

export const host = {
  ompInfo: () => invoke<OmpInfo>('omp_info'),
  collabList: () => invoke<CollabRoom[]>('collab_list'),
  collabLink: ({ instanceId, generation }: CollabRoom, access: CollabAccess) => invoke<string>('collab_link', { instanceId, generation, access }),
  /** Unsent messages (`utils/drafts.ts`): each one's JSON as saved; `null` removes one. */
  draftsLoad: () => invoke<{ drafts: string[], unread: number }>('drafts_load'),
  draftWrite: (id: string, body: string | null) => invoke('draft_write', { id, body }),
  draftPictureWrite: (id: string, data: string | null) => invoke('draft_picture_write', { id, data }),
  draftPicture: (id: string) => invoke<string>('draft_picture', { id }),
  draftsBytes: () => invoke<number>('drafts_bytes'),
  draftsClear: () => invoke('drafts_clear'),
  /** An image a session's entries refer to as `blob:sha256:<hash>`, as base64. */
  ompBlob: (hash: string) => invoke<string>('omp_blob', { hash }),
  /** Look for omp again, after it was installed or updated. */
  ompRedetect: () => invoke<OmpInfo>('omp_redetect'),
  ompCheckUpdate: () => invoke<{ kind: 'current' } | { kind: 'available', version: string } | { kind: 'managed', manager: string, latest: string }>('omp_check_update'),
  /** Where omp would be installed, and its size when known. */
  ompSetupPlan: () => invoke<{ dir: string, bytes: number | null }>('omp_setup_plan'),
  /** Install or update omp in the background; joins one that runs already. */
  ompSetupStart: (kind: 'install' | 'update') => invoke('omp_setup_start', { kind }),
  ompSetupState: () => invoke<OmpSetupState>('omp_setup_state'),
  /** Resolves once it has stopped and its unfinished file is gone. */
  ompSetupStop: () => invoke('omp_setup_stop'),
  /** Every omp install found (PATH, then the usual places), with versions. */
  ompCandidates: () => invoke<OmpCandidate[]>('omp_candidates'),
  /** Run this omp from now on; `null` goes back to the one ompi finds itself. */
  ompChoose: (path: string | null) => invoke<OmpInfo>('omp_choose', { path }),
  /** `deleteEmpty`: also delete sessions nothing was asked in, untouched for a day. */
  sessionList: (deleteEmpty = false) => invoke<SessionMeta[]>('session_list', { deleteEmpty }),
  /** Every key of omp's own config, with value, type and description (`omp config list --json`). */
  ompConfigList: () => invoke<Record<string, OmpConfigEntry>>('omp_config_list'),
  /** `omp config set`: `value` is one argument (JSON for arrays and records). Resolves with the
   *  key as omp stored it; rejects with omp's own words when it refuses the value. */
  ompConfigSet: (key: string, value: string) => invoke<OmpConfigEntry>('omp_config_set', { key, value }),
  /** Bytes in the folders `paths` name, files below them included; missing ones count 0. */
  dirBytes: (paths: string[]) => invoke<number>('dir_bytes', { paths }),
  /** Which of `paths` are folders, in order. */
  folders: (paths: string[]) => invoke<boolean[]>('folders', { paths }),
  folderEditors: () => invoke<string[]>('folder_editors'),
  openFolder: (path: string, editor?: string) => invoke('open_folder', { path, editor: editor ?? null }),
  /** Files and folders copied in Finder or File Explorer, as paths; empty when none were. */
  clipboardFiles: () => invoke<string[]>('clipboard_files'),
  /** What omp remembers about a project, newest first, from the memory file omp's status names. */
  memoryList: (db: string) => invoke<MemoryRow[]>('memory_list', { db }),
  /** `omp config reset`: back to omp's default. Resolves with the key as it is afterwards. */
  ompConfigReset: (key: string) => invoke<OmpConfigEntry>('omp_config_reset', { key }),
  /** The values an enum key accepts. Only for keys of type `enum`. */
  ompConfigOptions: (key: string) => invoke<string[]>('omp_config_options', { key }),
  /** Whether macOS lets ompi, and so omp, see and work the screen (plans/W36 §3.5). */
  computerPermissions: () => invoke<ComputerPermissions>('computer_permissions'),
  /** System Settings at the pane that grants `pane`. */
  computerOpenPane: (pane: 'screen' | 'accessibility') => invoke('computer_open_pane', { pane }),
  /** Start the user's shell on a terminal in `cwd` (plans/W41-terminal.md). `onOutput` gets its
   *  bytes, then `{ exit }` once the shell has ended. Resolves with the terminal's id. With
   *  `command`, the shell runs that and ends with it. */
  terminalOpen: (cwd: string, cols: number, rows: number, onOutput: (m: Uint8Array | { exit: number }) => void, command?: string) => {
    const output = new Channel<ArrayBuffer | { exit: number }>()
    output.onmessage = m => onOutput(m instanceof ArrayBuffer ? new Uint8Array(m) : m)
    return invoke<number>('terminal_open', { cwd, cols, rows, command: command ?? null, output })
  },
  terminalWrite: (id: number, data: string) => invoke('terminal_write', { id, data }),
  terminalResize: (id: number, cols: number, rows: number) => invoke('terminal_resize', { id, cols, rows }),
  terminalClose: (id: number) => invoke('terminal_close', { id }),
  /** What runs in front of each terminal's shell, by name; null while the shell waits. */
  terminalBusy: (ids: number[]) => invoke<(string | null)[]>('terminal_busy', { ids }),
  /** Store an API key for a provider omp's `/login` doesn't offer (`omp auth import`; the key
   *  goes over stdin). Sessions started afterwards use it; open ones don't (plans/W8 §6). */
  ompAuthKey: (provider: string, key: string) => invoke('omp_auth_key', { provider, key }),
  /** The servers in omp's own `mcp.json`, by name, in file order. */
  mcpServers: () => invoke<Record<string, McpServer>>('mcp_servers'),
  /** Add (`renameFrom: null`), replace (`renameFrom`: its name before editing) or remove
   *  (`server: null`) one server. Resolves with the servers afterwards. */
  mcpSave: (name: string, server: McpServer | null, renameFrom: string | null) => invoke<Record<string, McpServer>>('mcp_save', { name, server, renameFrom }),
  /** Connect to a server definition and list its tools. Failures come back as `ok: false`. */
  mcpTest: (server: McpServer) => invoke<McpProbe>('mcp_test', { server }),
  // omp's plugins through its `omp plugin` CLI (plans/W21-plugins.md). A change resolves with
  // what it changed as omp has it afterwards.
  pluginList: () => invoke<PluginList>('plugin_list'),
  /** `scope` for a marketplace plugin. */
  pluginSetEnabled: (name: string, enabled: boolean, scope?: string) => invoke<PluginList>('plugin_set_enabled', { name, enabled, scope }),
  pluginFeatures: (name: string) => invoke<PluginFeatures>('plugin_features', { name }),
  /** Exactly these features on. */
  pluginSetFeatures: (name: string, on: string[]) => invoke<PluginFeatures>('plugin_set_features', { name, on }),
  pluginSettings: (name: string) => invoke<PluginSettings>('plugin_settings', { name }),
  /** `value: null` deletes the setting, back to its default. */
  pluginSetSetting: (name: string, key: string, value: string | null) => invoke<PluginSettings>('plugin_set_setting', { name, key, value }),
  pluginDoctor: (fix: boolean) => invoke<DoctorCheck[]>('plugin_doctor', { fix }),
  pluginUpgrade: (name: string) => invoke<{ upgraded: string, from?: string, to: string, changed: boolean }>('plugin_upgrade', { name }),
  pluginUninstall: (name: string) => invoke<PluginList>('plugin_uninstall', { name }),
  // Finding and installing (plans/W22-marketplace.md).
  /** A page of pi's catalog; `more` when there is another. */
  pluginSearch: (text: string, from: number) => invoke<{ results: CatalogPackage[], more: boolean }>('plugin_search', { text, from }),
  pluginPackage: (name: string) => invoke<PackageInfo>('plugin_package', { name }),
  /** An npm name, a Git source or `name@marketplace`. Resolves with the installed list. */
  pluginInstall: (spec: string) => invoke<PluginList>('plugin_install', { spec }),
  marketplaces: () => invoke<Marketplace[]>('marketplace_list'),
  marketplaceAdd: (source: string) => invoke<Marketplace[]>('marketplace_add', { source }),
  /** One marketplace's catalog again, or all with `null`. */
  marketplaceRefresh: (name: string | null) => invoke<Marketplace[]>('marketplace_refresh', { name }),
  marketplaceRemove: (name: string) => invoke<Marketplace[]>('marketplace_remove', { name }),
  marketplaceUpgrade: (id: string) => invoke<PluginList>('marketplace_upgrade', { id }),
  pluginUpdates: () => invoke<PluginUpdate[]>('plugin_updates'),
  // Conversations without a project (plans/W23-no-project.md): a folder each, under this root.
  noProjectRoot: () => invoke<string>('no_project_root'),
  noProjectNew: () => invoke<string>('no_project_new'),
  noProjectFiles: (path: string) => invoke<number>('no_project_files', { path }),
  noProjectRemove: (path: string) => invoke('no_project_remove', { path }),
  /** Which of a project's folders can't be found now (plans/W56-projects.md §3.2). */
  missingFolders: (paths: string[]) => invoke<string[]>('missing_folders', { paths }),
  // Creator Mode (plans/W24-creator-mode.md): made plugins' folder, offers, views.
  madeRoot: () => invoke<string>('made_root'),
  madeRead: (path: string) => invoke<MadePlugin>('made_read', { path }),
  madeLink: (path: string) => invoke<PluginList>('made_link', { path }),
  madeRemove: (path: string) => invoke('made_remove', { path }),
  /** A frame's URL for view `view` of the plugin in `dir`; `state` and `theme` start its `window.ompi`. */
  pluginViewPage: (dir: string, view: string, state: unknown, theme: ViewTheme) => invoke<string>('plugin_view_page', { dir, view, state, theme }),
  /** omp's model catalogue without a session (`omp models --json`). */
  ompModels: () => invoke<unknown[]>('omp_models'),
  modelContext: (provider: string, modelId: string) => invoke<ModelOverride>('model_context', { provider, modelId }),
  saveModelContext: (provider: string, modelId: string, revision: string, input: ModelWindow) => invoke<ModelOverride>('save_model_context', { provider, modelId, revision, input }),
  /** `omp usage --json`: quota windows for every signed-in account. */
  ompUsage: () => invoke<unknown>('omp_usage'),
  /** `omp stats --json`: request history for the last 24 hours. */
  ompStats: () => invoke<unknown>('omp_stats'),
  /** A year by day and 30 days by model from omp's `stats.db` (runs `omp stats` first to update it). */
  ompHistory: (daysFrom: number, modelsFrom: number) => invoke<unknown>('omp_history', { daysFrom, modelsFrom }),
  sessionLog: (file: string, id: string) => invoke<string>('session_log', { file, id }),
  artifacts: (file: string) => invoke<Artifact[]>('session_artifacts', { file }),
  artifactFolder: (file: string, folder: string, search: boolean) => invoke<{ folders: string[], files: Artifact[], history: ArtifactHistory[] }>('artifact_folder', { file, folder, search }),
  artifactMoves: (file: string) => invoke<ArtifactMove[]>('artifact_moves', { file }),
  artifactOrganize: (file: string, action: ArtifactAction, name: string, destination?: string) => invoke<ArtifactMove[]>('artifact_organize', { file, action, name, destination }),
  readArtifact: (file: string, name: string) => invoke<ArtifactContent>('artifact_read', { file, name }),
  /** The start of an artifact, for its tile in the Artifacts view (plans/W19 §3.4). */
  artifactPreview: (file: string, name: string) => invoke<ArtifactContent>('artifact_preview', { file, name }),
  /** Every artifact with its versions, most recently changed first. */
  artifactHistory: (file: string, name?: string) => invoke<ArtifactHistory[]>('artifact_history', { file, name }),
  /** Version `index` (0-based, as `artifactHistory` lists them) of artifact `name`. */
  artifactVersion: (file: string, name: string, index: number) => invoke<ArtifactContent>('artifact_version', { file, name, index }),
  /** Write version `index` of artifact `name`, in full, to `dest` (an absolute path); or that
   *  version in another form the app made: `converted` as text (a document as a web page),
   *  `picture` as a PNG in base64 (an SVG drawn). */
  artifactSave: (file: string, name: string, index: number, dest: string, converted?: string, picture?: string) => invoke('artifact_save', { file, name, index, dest, converted, picture }),
  /** The comments log of artifact `name` (`utils/omp/comments.ts`); empty when it has none. */
  artifactComments: (file: string, name: string) => invoke<string>('artifact_comments', { file, name }),
  /** Add one event to the comments log of artifact `name`. */
  artifactComment: (file: string, name: string, event: CommentEvent) => invoke('artifact_comment', { file, name, event: JSON.stringify(event) }),
  /** Save the user's `text` of artifact `name` as version `run` (one per run of edits), then to
   *  the file if it still holds `base`. Whether the file was written. */
  artifactWrite: (file: string, name: string, text: string, base: string, run: number) => invoke<boolean>('artifact_write', { file, name, text, base, run }),
  /** Register version `index` of page artifact `name` for a sandboxed frame, allowed to load
   *  from `hosts`; the URL the frame may load, once. */
  artifactPage: (file: string, name: string, index: number, hosts: string[]) => invoke<string>('artifact_page', { file, name, index, hosts }),
  /** Opens a session; omp's pages show in ompi unless Settings say not (W34.D7). */
  async open(args: OpenArgs): Promise<Opened> {
    const result = await invoke<Opened | OwnershipBlock>('session_open', { args: { liveBrowser: useSettings().settings.value.browser.live, ...args } })
    if ('reason' in result) throw new OwnershipError(result)
    return result
  },
  async checkSession(file: string): Promise<void> {
    const block = await invoke<OwnershipBlock | null>('session_access', { file, handle: null })
    if (block) throw new OwnershipError(block, ' Open this version separately to read its history.')
  },
  async checkOwner(handle: number, file: string): Promise<void> {
    const block = await invoke<OwnershipBlock | null>('session_access', { file, handle })
    if (block) throw new OwnershipError(block)
  },
  async verifySession(handle: number, file: string): Promise<void> {
    try {
      await host.checkOwner(handle, file)
    }
    catch (e) {
      await host.close(handle)
      throw e
    }
  },
  close: (handle: number) => {
    release(handle)
    return invoke('session_close', { handle })
  },
  status: (handle: number) => invoke<HostStatus | null>('session_status', { handle }),
  /** Every running session process by key (a tab id), for reattaching after a reload. */
  live: () => invoke<{ key: string, handle: number }[]>('session_live'),
  detach: (handle: number) => {
    release(handle)
    return invoke('session_detach', { handle })
  },
  /** Hidden idle sessions are stopped after a while and resumed when shown. */
  setVisible: (handle: number, visible: boolean) => invoke('session_visible', { handle, visible }),
  refreshFile: (handle: number) => invoke('session_refresh_file', { handle }),
  deleteSession: (file: string) => invoke('session_delete', { file }),
  /** Pin or unpin a session by id, in omp's own pins (plans/W50-sessions.md §3.3). */
  pinSession: (id: string, pinned: boolean) => invoke('session_pin', { id, pinned }),
  /** All matching messages in the best 20 files, scoped before ranking. */
  searchSessions: (query: string, files?: string[]) => invoke<SearchHit[]>('session_search', { query, limit: 20, files: files ?? null }),
  /** A session as plain Markdown: what the user and omp said (W50 §3.2, Copy as text). */
  sessionText: (file: string) => invoke<string>('session_text', { file }),
  storageReport: () => invoke<StorageReport>('storage_report'),
  /** `omp gc --apply`: what it did. */
  storageClean: () => invoke<unknown>('storage_clean'),
  /** How `others`, the rest of `file`'s conversation, leave it (plans/W29 §3.2). */
  sessionVersions: (file: string, others: string[]) => invoke<Version[]>('session_versions', { file, others }),
  readPlan: (file: string, slug: string) => invoke<string>('plan_read', { file, slug }),
  writePlan: (file: string, slug: string, content: string) => invoke('plan_write', { file, slug, content }),
  /** Complete entry lines of a session file read backwards from byte `before` (default: its end),
   *  up to `maxBytes` (default 4 MiB, at least one line). `start` is where the first returned
   *  line begins (the next older page's `before`; 0 means nothing older); `size` the file's
   *  length when read. */
  sessionPage: (file: string, before?: number, maxBytes?: number) => invoke<unknown>('session_page', { file, before, maxBytes }),
  setScope: (runKey: string, scope: Scope, planning: boolean) => invoke('scope_set', { runKey, scope, planning }),
  allowBrowser: (runKey: string) => invoke('browser_allow', { runKey }),
  setWorkspaceRules: (workspaceId: string, rules: Record<string, Policy>) => invoke('workspace_rules_set', { workspaceId, rules }),

  /** Fire-and-forget frame; replies arrive on the attached channel. */
  send: (handle: number, frame: object) => invoke('session_send', { handle, frame: JSON.stringify(frame) }),

  /** Request/response: Rust assigns the id. Resolves with `data`, throws omp's error. */
  async request<T = unknown>(handle: number, command: object, schema?: z.ZodType<T>, opts: RequestOptions = {}): Promise<T> {
    const raw: unknown = await invoke('session_request', { handle, command: JSON.stringify(command), timeoutMs: opts.timeoutMs })
    const what = String((command as { type?: unknown }).type)
    const r = fit(Response, raw, what)
    if (!r.success) throw new Error(r.error ?? `${r.command} failed`)
    return schema ? fit(schema, r.data, what) : (r.data as T)
  },

  async attach(handle: number, onFrame: (raw: unknown) => void): Promise<void> {
    const channel = new Channel<unknown>()
    channel.onmessage = onFrame
    release(handle)
    channels.set(handle, channel)
    await invoke('session_attach', { handle, channel })
  },

  onStatus: (fn: (s: HostStatus) => void): Promise<UnlistenFn> => listen<HostStatus>('omp:status', e => fn(e.payload)),
  /** Session files that appeared, changed or went away in omp's store, from the folder watcher. */
  onSessions: (fn: (c: SessionsChanged) => void): Promise<UnlistenFn> => listen<SessionsChanged>('omp:sessions', e => fn(e.payload)),
}

/** What a session needs from the host; tests pass a fake. */
export type HostApi = Pick<typeof host, 'open' | 'close' | 'status' | 'attach' | 'setVisible' | 'refreshFile' | 'readPlan' | 'sessionPage' | 'setScope' | 'send' | 'request'> & Partial<Pick<typeof host, 'checkSession' | 'verifySession' | 'allowBrowser' | 'artifactMoves' | 'artifactOrganize'>>
