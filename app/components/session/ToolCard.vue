<script setup lang="ts">
// One tool call as a single row (UI-OVERHAUL §7): "Read path", "Edited path +2 −1", "Ran
// command". An edit's diff and other output open under the row, folded or previewed by default
// (Settings › Appearance › Tool calls). A browser
// row switches the right sidebar to Browser, and a change to an artifact opens it on the stage,
// where its content and versions are (plans/W19-artifact-fold.md §3.1). A call waiting for
// approval says so; the approval itself is a card in the composer's request slot.
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { artifactPath } from '~/utils/omp/artifacts'
import { openPath, openUrl } from '@tauri-apps/plugin-opener'
import { baseName, join } from '~/utils/paths'
import { MEMORY_TOOLS, toolCallView } from '~/utils/omp/tools'
import { changesOf } from '~/utils/omp/insights'
import { clockText } from '~/utils/omp/agents'
import { jobGlyph } from '~/utils/omp/jobs'
import type { ToolView } from '~/utils/omp/transcript'
import { ciWatch } from '~/utils/omp/ci'
import { checkoutOf, refOf } from '~/utils/omp/refs'
import { toolPull } from '~/utils/omp/pulls'

const props = defineProps<{ call: ToolView, streaming?: boolean }>()
const approval = useApproval(() => props.call.id)
const session = useSessionHere()
const changed = computed(() => (props.call.result ? changesOf(props.call.name, props.call.result.details, props.call.args, props.call.status === 'error').map(c => c.path) : []))

const view = computed(() => toolCallView(props.call))
// A path in another of the project's folders says which (plans/W66 §3.3): `library › src/a.ts`,
// and a row in words gets the folder's name after it.
const { home } = useWorkspaces()
const subjectLine = computed(() => {
  const line = view.value.subject.split('\n')[0]!
  return artifact.value ? line : placedPath(session, line, home.value)
})
const sentenceFolder = computed(() => {
  const arg = props.call.args?.path
  const path = typeof arg === 'string' ? arg : changed.value[0]
  const p = view.value.sentence && path ? placeFor(session, path, home.value) : undefined
  return p?.folder && p.rest ? p.folder : undefined
})
const failed = computed(() => props.call.status === 'error')
const running = computed(() => props.call.status === 'running')
const isBrowser = computed(() => props.call.name === 'browser')
const artifact = computed(() => view.value.artifact)

/** What opens under the row: an edit's diff, or output, content, arguments, a long command. */
const blocks = computed(() => {
  const v = view.value
  const out: { text: string, error?: boolean }[] = []
  // A trailing newline isn't a line of its own.
  const trim = (t: string) => t.replace(/\n+$/, '')
  // A row that says what the call was for keeps its command for here.
  if (v.command && (v.sentence || v.command.includes('\n'))) out.push({ text: `$ ${v.command}` })
  if (v.content) out.push({ text: trim(v.content) })
  if (v.output && !v.diff) out.push({ text: trim(v.output), error: failed.value })
  if (v.rawArgs) out.push({ text: JSON.stringify(v.rawArgs, null, 2) })
  return out
})
const extra = computed(() => {
  const v = view.value
  return !!(v.code || v.views || v.changes?.length || v.problems || v.answer || v.sources?.length || v.log)
})
const hasBody = computed(() => !isBrowser.value && !artifact.value && (!!view.value.diff?.length || blocks.value.length > 0 || !!view.value.jobs?.length || view.value.images.length > 0 || extra.value))
// The whole output omp kept when it cut one short: `local://<id>.log` sits in the session's
// `local/` folder, beside its artifacts, so it opens in the default app.
const logPath = computed(() => {
  const file = session?.sessionFile.value
  return view.value.log && file ? join(join(file.replace(/\.jsonl$/, ''), 'local'), view.value.log.slice('local://'.length)) : undefined
})
const report = useReport()
const openLog = () => void openPath(logPath.value!).catch(report('open the full output'))
const openLink = (url: string) => void openUrl(url).catch(report('open the page'))
/** A cell's code as a fenced block, so it highlights as a reply's code does; the fence is longer
 *  than any run of backticks inside. */
const codeBlock = computed(() => {
  const c = view.value.code
  if (!c) return ''
  const fence = '`'.repeat(Math.max(3, ...[...c.text.matchAll(/`+/g)].map(m => m[0].length + 1)))
  return `${fence}${c.lang}\n${c.text}\n${fence}`
})
/** The row does something on a click: opens its view, or what is under it. */
const link = computed(() => isBrowser.value || !!artifact.value || hasBody.value)
const lineCount = computed(() => view.value.diff?.length ?? blocks.value.reduce((n, b) => n + b.text.split('\n').length, 0))

// Folding (UI-POLISH, from Settings › Appearance › Tool calls): Folded shows only the row;
// Preview shows an edit's first lines, keeps other output folded unless the call failed; Expanded
// shows everything. The row toggles folded and open; "Show all" opens the rest of a preview.
const PREVIEW_LINES = 6
const { settings } = useSettings()
type Shown = 'folded' | 'preview' | 'all'
function initial(): Shown {
  const pref = settings.value.transcript.tools
  if (pref === 'expanded') return 'all'
  if (failed.value) return 'preview'
  // Pictures count as a preview: what a screenshot or an image `read` shows is the result.
  if (pref === 'preview' && (view.value.diff?.length || view.value.images.length)) return 'preview'
  return 'folded'
}
const shown = ref<Shown>(initial())
watch(() => settings.value.transcript.tools, () => (shown.value = initial()))
// A live call's result, and its pictures, arrive after the row is drawn.
watch(() => view.value.images.length > 0, has => has && shown.value === 'folded' && settings.value.transcript.tools === 'preview' && (shown.value = 'preview'))
watch(failed, f => f && shown.value === 'folded' && (shown.value = 'preview'))
const clipped = computed(() => shown.value === 'preview' && lineCount.value > PREVIEW_LINES)
const diffLines = computed(() => (clipped.value ? view.value.diff?.slice(0, PREVIEW_LINES) : view.value.diff) ?? [])
const shownBlocks = computed(() => {
  if (!clipped.value) return blocks.value
  let left = PREVIEW_LINES
  const out: { text: string, error?: boolean }[] = []
  for (const b of blocks.value) {
    if (left <= 0) break
    const lines = b.text.split('\n')
    out.push({ ...b, text: lines.slice(0, left).join('\n') })
    left -= lines.length
  }
  return out
})

function onRow() {
  // omp's `browser` tool names its tab ("main" when it doesn't); the sidebar shows that tab.
  if (isBrowser.value) openView('browser', typeof props.call.args.name === 'string' ? props.call.args.name : 'main')
  else if (artifact.value) openView('artifact', artifact.value)
  else if (hasBody.value) shown.value = shown.value === 'folded' ? (settings.value.transcript.tools === 'expanded' || lineCount.value <= PREVIEW_LINES ? 'all' : 'preview') : 'folded'
}

/** The right-click menu: what the row names (its command, path or URL) and its output. */
function contextMenu(): MenuItems {
  const v = view.value
  const { path, url } = props.call.args
  const file = session?.sessionFile.value
  const onDisk = file && artifact.value ? artifactPath(file, artifact.value) : undefined
  return [
    ...(artifact.value ? [...artifactOpenItems(artifact.value), ...(onDisk ? [revealItem(onDisk)] : [])] : []),
    ...(v.command ? [copyItem('Copy command', v.command)] : typeof path === 'string' ? [copyItem('Copy path', path)] : typeof url === 'string' ? [copyItem('Copy URL', url)] : []),
    ...(v.output ? [copyItem('Copy output', v.output)] : []),
    ...(MEMORY_TOOLS.has(props.call.name) ? [{ label: 'Open Memory', icon: 'i-lucide-brain-circuit', onSelect: () => openView('memory') }] : []),
    // A commit omp made opens in its tab (plans/W49 §3.1).
    ...(v.commits ? [...v.commits.map(c => ({ label: v.commits!.length > 1 ? `Show “${c.subject}”` : 'Show commit', icon: 'i-lucide-git-commit-horizontal', onSelect: () => openCommit(c.sha) })), ...v.commits.map(c => copyItem(v.commits!.length > 1 ? `Copy hash of “${c.subject}”` : 'Copy hash', c.sha))] : []),
    // A pull request omp opened, updated or checked out opens in its tab (plans/W47 §3.8).
    ...(v.pull && session?.caps.value.git ? [{ label: `Show pull request #${v.pull}`, icon: 'i-lucide-git-pull-request', onSelect: () => openPull(toolPull(v.pull!, props.call.args, v.output)) }] : []),
    // The files an edit or write changed, each opening on its diff in the Git view (plans/W10 §3.4).
    ...(session?.caps.value.git ? changed.value.map(p => ({ label: changed.value.length > 1 ? `Show ${baseName(p)} in Git` : 'Show in Git', icon: 'i-lucide-git-compare', onSelect: () => void showFileInGit(session, p).catch(() => openView('git', p)) })) : []),
  ]
}
</script>

<template>
  <div
    v-menu="contextMenu"
    :data-call="call.id"
    class="flex min-w-0 flex-col"
    :class="{ 'working-call': running && !approval }"
  >
    <component
      :is="link ? 'button' : 'div'"
      :type="link ? 'button' : undefined"
      class="tool-row group"
      :class="{ link }"
      :title="isBrowser ? 'Show the browser' : artifact ? 'Open it' : view.title ?? (view.sentence && view.subject !== view.sentence ? view.subject : undefined)"
      :aria-expanded="hasBody ? shown !== 'folded' : undefined"
      @click="onRow"
    >
      <i
        v-if="running && !approval"
        class="spin work-flow"
        aria-hidden="true"
      />
      <UIcon
        v-else
        :name="view.icon"
        class="ico"
      />
      <template v-if="view.sentence">
        <span class="truncate">{{ view.sentence }}</span>
        <span
          v-if="sentenceFolder"
          class="shrink-0 text-dimmed"
        >· {{ sentenceFolder }}</span>
      </template>
      <template v-else>
        <span class="shrink-0">{{ view.verb }}</span>
        <span
          v-if="view.subject"
          class="subject"
          :class="{ art: artifact }"
        >{{ subjectLine }}</span>
        <span
          v-if="view.after"
          class="shrink-0"
        >{{ view.after }}</span>
      </template>
      <span
        v-if="view.added !== undefined"
        class="num shrink-0"
      ><span class="text-success">+{{ view.added }}</span> <span class="text-error">−{{ view.removed }}</span></span>
      <span
        v-for="(m, i) in view.marks"
        :key="i"
        class="num shrink-0"
        :class="m.tone && `text-${m.tone}`"
      >{{ m.text }}</span>
      <!-- shortcut: any stopped debug call in the live turn says Paused, not only the newest; pass the turn's newest debug call down if older ones mislead. -->
      <span
        v-if="view.paused && streaming"
        class="shrink-0 text-warning"
      >Paused</span>
      <span
        v-if="failed && !view.marks?.some(m => m.tone === 'error')"
        class="shrink-0 text-error"
      >failed</span>
      <span
        v-if="approval"
        class="shrink-0 text-warning"
      >needs your approval</span>
      <span
        v-else-if="running && call.name === 'ask_in_terminal'"
        class="shrink-0 text-warning"
      >waiting for you in the terminal</span>
      <UIcon
        v-if="hasBody"
        name="i-lucide-chevron-right"
        class="size-3.5 shrink-0 text-dimmed opacity-0 transition duration-150 ease-out group-hover:opacity-100"
        :class="{ 'rotate-90 opacity-100': shown !== 'folded' }"
      />
    </component>

    <!-- A CI run as a card while it runs, and what a pull request or issue is (plans/W44 §3.8). -->
    <CiCard
      v-if="ciWatch(call)"
      :call="call"
    />
    <RefCard
      v-else-if="refOf(call) || checkoutOf(call)"
      :call="call"
    />

    <!-- A wait's jobs show while it waits, like omp's tiles; once it is done they fold with the rest. -->
    <div
      v-if="view.jobs?.length && (running || shown !== 'folded')"
      class="jobs"
    >
      <div
        v-for="j in view.jobs"
        :key="j.id"
      >
        <AgentGlyph :status="jobGlyph(j)" />
        <span class="truncate">{{ j.title }}</span>
        <small
          v-if="j.durationMs !== undefined"
          class="num"
        >{{ clockText(j.durationMs) }}</small>
      </div>
    </div>
    <template v-if="hasBody && shown !== 'folded'">
      <OmpMarkdown
        v-if="view.code"
        :value="codeBlock"
        eager
        class="cell"
      />
      <div
        v-if="view.images.length"
        class="pics"
      >
        <OmpImage
          v-for="(img, i) in view.images"
          :key="i"
          :image="img"
          alt="Image from the tool"
        />
      </div>
      <div
        v-if="view.diff?.length"
        class="diff"
        :class="{ clipped }"
      >
        <div
          v-for="(l, i) in diffLines"
          :key="i"
          :class="l.kind === 'add' ? 'text-success' : l.kind === 'del' ? 'text-error' : 'text-muted'"
        >
          {{ l.text }}
        </div>
      </div>
      <div
        v-else-if="shownBlocks.length"
        class="detail"
        :class="{ clipped }"
      >
        <pre
          v-for="(b, i) in shownBlocks"
          :key="i"
          :class="{ 'text-error': b.error }"
        >{{ b.text }}</pre>
      </div>
      <template
        v-for="(cv, i) in view.views"
        :key="i"
      >
        <div
          v-if="cv.kind === 'table'"
          class="detail"
        >
          <table>
            <thead>
              <tr>
                <th
                  v-for="(c, j) in cv.columns"
                  :key="j"
                >
                  {{ c }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(r, j) in cv.rows"
                :key="j"
              >
                <td
                  v-for="(c, k) in r"
                  :key="k"
                >
                  {{ c }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div
          v-else-if="cv.kind === 'json'"
          class="detail"
        >
          <pre>{{ cv.text }}</pre>
        </div>
        <OmpMarkdown
          v-else
          :value="cv.text"
          class="md"
        />
      </template>
      <!-- Files a command or cell changed, each with its diff, as an edit shows one. -->
      <div
        v-for="c in view.changes"
        :key="c.path"
        class="diff"
      >
        <div class="text-highlighted">
          {{ c.path }}
        </div>
        <div
          v-for="(l, i) in c.diff"
          :key="i"
          :class="l.kind === 'add' ? 'text-success' : l.kind === 'del' ? 'text-error' : 'text-muted'"
        >
          {{ l.text }}
        </div>
      </div>
      <div
        v-if="view.problems"
        class="detail"
      >
        <pre
          v-for="(p, i) in view.problems"
          :key="i"
          :class="/\berror\b/i.test(p) ? 'text-error' : /\bwarn/i.test(p) ? 'text-warning' : undefined"
        >{{ p }}</pre>
      </div>
      <OmpMarkdown
        v-if="view.answer"
        :value="view.answer"
        class="md"
      />
      <ul
        v-if="view.sources?.length"
        class="sources"
      >
        <li
          v-for="s in view.sources"
          :key="s.url"
        >
          <a
            :href="s.url"
            :title="s.url"
            @click.prevent="openLink(s.url)"
          >{{ s.title }}</a>
          <small>{{ s.host }}<template v-if="s.date"> · {{ s.date }}</template></small>
        </li>
      </ul>
      <small
        v-if="view.provider"
        class="foot"
      >via {{ view.provider }}</small>
      <div
        v-if="view.log"
        class="foot"
      >
        Cut short ·
        <button
          v-if="logPath"
          type="button"
          class="more"
          @click="openLog"
        >
          Open the full output
        </button>
        <span
          v-else
          class="font-mono"
        >{{ view.log }}</span>
      </div>
      <button
        v-if="clipped || (shown === 'all' && lineCount > PREVIEW_LINES && settings.transcript.tools !== 'expanded')"
        type="button"
        class="more"
        @click="shown = clipped ? 'all' : 'preview'"
      >
        <template v-if="clipped">
          <span class="num">{{ lineCount - PREVIEW_LINES }}</span> more {{ lineCount - PREVIEW_LINES === 1 ? 'line' : 'lines' }} · Show all
        </template>
        <template v-else>
          Show less
        </template>
      </button>
      <button
        v-if="MEMORY_TOOLS.has(call.name)"
        type="button"
        class="more"
        @click="openView('memory')"
      >
        Open Memory
      </button>
    </template>
  </div>
</template>

<style scoped>
.tool-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 2px 0;
  text-align: left;
  color: var(--ui-text-muted);
}
/* The icon's column, 15 px wide as a thought's: the spinner keeps to it while the call runs. */
.tool-row .ico { flex: none; width: 15px; height: 15px; color: var(--ui-text-dimmed); }
.tool-row > .spin { margin: 0 1.5px; }
.tool-row .subject {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12.5px;
  color: var(--ui-text);
}
.tool-row.link:hover .subject { text-decoration: underline; text-underline-offset: 2px; }
/* An artifact is named by its title, in the text's own face, and reads as the link it is. */
.tool-row .subject.art { font-family: inherit; font-size: inherit; text-decoration: underline; text-decoration-color: var(--ui-border-accented); text-underline-offset: 3px; }
.tool-row.link:hover .subject.art { text-decoration-color: currentColor; }
.tool-row:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 4px; }
.diff, .detail {
  max-height: 20rem;
  overflow: auto;
  margin: 4px 0 6px;
  background: var(--ui-bg-elevated);
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.6;
}
.diff { padding: 8px 0; }
/* A preview fades out at its last line, where "Show all" sits. */
.clipped { overflow: hidden; -webkit-mask-image: linear-gradient(#000 60%, transparent); mask-image: linear-gradient(#000 60%, transparent); margin-bottom: 0; }
.more { align-self: flex-start; margin: 2px 0 6px; padding: 2px 8px; font-size: 12px; color: var(--ui-text-muted); border-radius: 6px; background: var(--ui-bg-elevated); transition: background-color .15s ease-out, color .15s ease-out; }
.more:hover { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
.more:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
.diff > div { padding: 0 12px; white-space: pre; }
:root[data-preset="digitization"] .working-call > .diff > :is(.text-success, .text-error) {
  background: repeating-linear-gradient(135deg, currentColor 0 2px, transparent 2px 4px) 3px 0 / 3px 100% no-repeat;
}
.detail { display: flex; flex-direction: column; gap: 8px; padding: 8px 12px; }
.detail pre { white-space: pre-wrap; word-break: break-word; color: var(--ui-text-muted); }
.jobs { display: flex; flex-direction: column; gap: 2px; margin: 2px 0 6px; padding: 6px 12px; border-radius: 8px; background: var(--ui-bg-elevated); font-size: 13px; color: var(--ui-text); }
.jobs > div { display: flex; align-items: center; gap: 8px; min-width: 0; }
.jobs small { flex: none; margin-left: auto; font-size: 12px; color: var(--ui-text-dimmed); }
/* A tool's pictures at a size that reads, never wider than the column or taller than a screenful. */
.pics { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 6px; }
.pics img { max-width: 100%; max-height: 20rem; border-radius: 8px; border: 1px solid var(--ui-border); }
.cell, .md { margin: 4px 0 6px; font-size: 13px; }
.cell :deep(pre) { margin: 0; max-height: 20rem; overflow: auto; }
.detail table { border-collapse: collapse; font-size: 12px; }
.detail th, .detail td { padding: 2px 8px; border-bottom: 1px solid var(--ui-border); text-align: left; }
.sources { display: flex; flex-direction: column; gap: 2px; margin: 2px 0 6px; font-size: 13px; }
.sources a { color: var(--ui-text-highlighted); text-decoration: underline; text-decoration-color: var(--ui-border-accented); text-underline-offset: 3px; }
.sources a:hover { text-decoration-color: currentColor; }
.sources small { margin-left: 8px; color: var(--ui-text-dimmed); }
.foot { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; font-size: 12px; color: var(--ui-text-dimmed); }
.foot .more { margin: 0; }
</style>
