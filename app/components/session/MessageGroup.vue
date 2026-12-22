<script setup lang="ts">
// One block of the transcript (`groupItems`): a user message, an event, or every step of one
// reply. Its props keep their identity while a reply streams, so a streamed frame doesn't
// re-render it; the step streaming now (`LiveTurn`) joins the reply it continues. Runs of work
// in a reply fold under one head (`WorkFold`, plans/W18-fold.md); while the turn goes on a run
// shows as Settings › Appearance › While omp works says (plans/W32-work-rows.md §3.3).
import type { Session } from '~/composables/useSession'
import type { Item, ItemGroup } from '~/utils/omp/transcript'
import { stepPlace } from '~/utils/omp/transcript'
import { KIND_LABEL, kindOf, replyArtifacts } from '~/utils/omp/artifacts'
import { THOUGHT, runSummary, underThought, workRuns, workingView } from '~/utils/omp/work'
import type { Chunk, Segment } from '~/utils/omp/work'
import { reviewFiles } from '~/utils/omp/insights'
import { reviewChecks } from '~/utils/omp/checks'

const props = defineProps<{
  session: Session
  group: ItemGroup
  historical?: boolean
  reviewSteps?: Item[]
  /** The live turn continues this reply. */
  live?: boolean
  /** The turn goes on and continues this reply, whether or not a step is streaming now: its
   *  work stays "Working" between two steps (plans/W32-work-rows.md §3.1). */
  going?: boolean
  /** The first item a pending rewind would drop. */
  cutFrom: number
  /** Items "Rewind to here" applies to (`rewindable`), by index. Not gated on streaming: that
   *  would re-render every group when a stream starts and ends; the button hides itself while
   *  streaming (MessageItem's CSS). */
  rewindable: ReadonlySet<number>
}>()
const emit = defineEmits<{ rewind: [index: number] }>()

/** The whole reply's text, which the copy action on its last step copies. */
const replyText = computed(() => props.group.steps.length > 1
  ? props.group.steps.flatMap(s => (s.kind === 'assistant' ? s.parts.flatMap(p => (p.kind === 'text' ? [p.text] : [])) : [])).join('\n\n')
  : undefined)
const stepKey = (s: Item) => (s.kind === 'event' ? `ev-${s.entryId}` : s.entryId)
/** The turn isn't over for this reply. */
const unfinished = computed(() => !!props.live || !!props.going)

const { settings } = useSettings()
/** The header overrides the default visibility of routine work for this session. */
const hidden = computed(() => toolCallsHidden(props.session))
const chunks = computed<Chunk[]>(() => {
  if (hidden.value) return workRuns(props.group.steps).filter(c => c.kind !== 'run' || (unfinished.value && c.to === props.group.steps.length))
  return settings.value.transcript.work && settings.value.transcript.tools !== 'expanded'
    ? workRuns(props.group.steps)
    : props.group.steps.map((_, index) => ({ kind: 'step', index }))
})
type Run = Extract<Chunk, { kind: 'run' }>
/** Runs, and parts of a working run, the user opened, by their first step. */
const opened = ref<Record<string, boolean>>({})
const runKey = (c: Run) => stepKey(props.group.steps[c.from]!)
const working = (c: Run) => unfinished.value && c.to === props.group.steps.length
// A rewind point inside a run opens it, so the point shows.
const isOpen = (c: Run) => !!opened.value[runKey(c)] || (props.cutFrom >= props.group.start + c.from && props.cutFrom < props.group.start + c.to)
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)
const toggle = (c: Run) => (opened.value = { ...opened.value, [runKey(c)]: !isOpen(c) })

// A check's command gone to (`TurnChanges`) comes out of its fold; the transcript opens its row.
const ui = useUi()
watch(ui.revealRequest, (r) => {
  if (!r?.call || r.seq <= callHandled.seq) return
  const at = props.group.steps.findIndex(s => stepKey(s) === r.entryId)
  if (at < 0) return
  callHandled.seq = r.seq
  const run = chunks.value.find((c): c is Run => c.kind === 'run' && c.from <= at && at < c.to)
  if (run) opened.value = { ...opened.value, [runKey(run)]: true }
}, { immediate: true })

/** What a chunk shows, in order: steps whole, and the earlier parts of a working run as their
 *  thought's line. */
type Row = { step: number } | { line: Segment, full: boolean }
const segKey = (s: Segment) => `seg-${stepKey(props.group.steps[s.from]!)}`
function rows(c: Chunk): Row[] {
  if (c.kind === 'step') return [{ step: c.index }]
  if (isOpen(c)) return range(c.from, c.to).map(step => ({ step }))
  if (!working(c)) return []
  const mode = settings.value.transcript.working
  const view = workingView(props.group.steps, c.from, c.to, mode)
  const whole = new Set(view.whole)
  const out: Row[] = []
  for (const line of view.lines) {
    // A line the user opened shows its part whole.
    if (opened.value[segKey(line)]) range(line.from, line.to).forEach(k => whole.add(k))
    // Where only thoughts show, the newest is in full, unless one is streaming under it.
    else out.push({ line, full: mode === 'thoughts' && !props.live && line === view.lines.at(-1) })
  }
  out.push(...[...whole].map(step => ({ step })))
  const at = (r: Row) => ('step' in r ? r.step : r.line.from)
  return out.sort((a, b) => at(a) - at(b))
}
const shown = computed(() => new Map(chunks.value.map(c => [c, rows(c)])))
/** What a line says its part did: its calls' icons and the lines they changed, where calls show. */
function did(s: Segment) {
  if (settings.value.transcript.working === 'thoughts') return { icons: [], added: 0, removed: 0 }
  const sum = runSummary(props.group.steps.slice(s.from, s.to))
  return { icons: sum.icons.filter(i => i !== THOUGHT), added: sum.added, removed: sum.removed }
}
/** The steps that show whole, in order: a step's place (first, last…) counts only these. */
const visible = computed(() => chunks.value.flatMap(c => shown.value.get(c)!.flatMap(r => ('step' in r ? [r.step] : []))))
const placeOf = (k: number) => stepPlace(visible.value.indexOf(k), visible.value.length, unfinished.value)
/** The reply ends in a run that is working: what the turn does now stands in it, on its rail. */
const tailRun = computed(() => {
  const last = chunks.value.at(-1)
  return last?.kind === 'run' && working(last) ? last : undefined
})
/** The step streaming now continues a thought above it (`TurnParts`' `under`). */
const liveUnder = computed(() => underThought(props.group.steps, props.group.steps.length - 1))

// The artifacts the reply made or changed, one tile each at its end, once it is done
// (plans/W19-artifact-fold.md §3.2): under its last step that shows, above the reply's actions.
const created = useArtifactCreated()
const tiles = computed(() => (unfinished.value
  ? []
  : replyArtifacts(props.group.steps).map(t => ({
      name: t.name,
      note: `${KIND_LABEL[kindOf(t.name)]} · ${created(t.name, t.first) ? 'Created' : 'Updated'}${t.changes > 1 ? ` · ${t.changes} changes` : ''}`,
    }))))
const tilesAt = computed(() => visible.value.findLast(k => props.group.steps[k]!.kind === 'assistant') ?? -1)
const changes = computed(() => !unfinished.value && props.reviewSteps ? reviewFiles(props.reviewSteps) : [])
const checks = computed(() => (changes.value.length ? reviewChecks(props.reviewSteps!) : []))
</script>

<template>
  <div class="reply flex flex-col gap-2.5">
    <template
      v-for="c in chunks"
      :key="c.kind === 'run' ? `run-${runKey(c)}` : `step-${stepKey(group.steps[c.index]!)}`"
    >
      <WorkFold
        v-if="c.kind === 'run'"
        :steps="group.steps.slice(c.from, c.to)"
        :working="working(c)"
        :open="isOpen(c)"
        @toggle="toggle(c)"
      />
      <!-- A run's rows stand together, on its rail if there is one; a step alone has no box. -->
      <div
        v-if="c.kind === 'step' || shown.get(c)!.length || c === tailRun"
        :class="c.kind === 'run' ? ['run', { rail: settings.transcript.rail }] : 'contents'"
      >
        <template
          v-for="r in shown.get(c)"
          :key="'step' in r ? stepKey(group.steps[r.step]!) : segKey(r.line)"
        >
          <WorkLine
            v-if="'line' in r"
            :thought="r.line.thought!"
            v-bind="did(r.line)"
            :full="r.full"
            @open="opened = { ...opened, [segKey(r.line)]: true }"
          />
          <template v-else>
            <div
              v-if="group.start + r.step === cutFrom"
              class="rewind-point"
            >
              Rewind point
            </div>
            <MessageItem
              :session="session"
              :item="group.steps[r.step]!"
              :historical="historical"
              :place="placeOf(r.step)"
              :reply-text="replyText"
              :can-rewind="rewindable.has(group.start + r.step)"
              :dropped="group.start + r.step >= cutFrom"
              :under="c.kind === 'run' && underThought(group.steps, r.step)"
              @rewind="emit('rewind', group.start + r.step)"
            >
              <div
                v-if="r.step === tilesAt && tiles.length"
                class="tiles"
              >
                <ArtifactCard
                  v-for="t in tiles"
                  :key="t.name"
                  v-bind="t"
                />
              </div>
              <TurnChanges
                v-if="r.step === tilesAt && changes.length"
                :files="changes"
                :checks="checks"
                :session="session"
                :cwd="session.target.cwd"
              />
            </MessageItem>
          </template>
        </template>
        <template v-if="c === tailRun">
          <LiveTurn
            v-if="live"
            :session="session"
            :under="liveUnder"
          />
          <ThinkingIndicator
            v-else
            text="Thinking"
            active
          />
        </template>
      </div>
    </template>
    <!-- A reply whose every step is folded has no step to put them under. -->
    <div
      v-if="tilesAt < 0 && tiles.length"
      class="tiles"
    >
      <ArtifactCard
        v-for="t in tiles"
        :key="t.name"
        v-bind="t"
      />
    </div>
    <TurnChanges
      v-if="tilesAt < 0 && changes.length"
      :files="changes"
      :checks="checks"
      :session="session"
      :cwd="session.target.cwd"
    />
    <template v-if="unfinished && !tailRun">
      <LiveTurn
        v-if="live"
        :session="session"
        :under="liveUnder"
      />
      <ThinkingIndicator
        v-else
        text="Thinking"
        active
      />
    </template>
  </div>
</template>

<style scoped>
.tiles { display: flex; flex-wrap: wrap; gap: 8px; align-self: stretch; min-width: 0; }
.rewind-point {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0 8px;
  font-size: 12px;
  color: var(--ui-text-dimmed);
}
.rewind-point::before, .rewind-point::after { content: ''; flex: 1; height: 1px; background: linear-gradient(to right, transparent, var(--ui-border-accented)); }
.rewind-point::after { background: linear-gradient(to right, var(--ui-border-accented), transparent); }
</style>
