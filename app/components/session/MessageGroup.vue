<script setup lang="ts">
// One block of the transcript (`groupItems`): a user message, an event, or every step of one
// reply. Its props keep their identity while a reply streams, so a streamed frame doesn't
// re-render it; the step streaming now (`LiveTurn`) joins the reply it continues. Runs of work
// in a reply fold under one head (`WorkFold`, plans/W18-fold.md).
import type { Session } from '~/composables/useSession'
import type { Item, ItemGroup } from '~/utils/omp/transcript'
import { stepPlace } from '~/utils/omp/transcript'
import { KIND_LABEL, kindOf, replyArtifacts } from '~/utils/omp/artifacts'
import { runSummary, workRuns } from '~/utils/omp/work'
import type { Chunk } from '~/utils/omp/work'

const props = defineProps<{
  session: Session
  group: ItemGroup
  /** The live turn continues this reply. */
  live?: boolean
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

const { settings } = useSettings()
const chunks = computed<Chunk[]>(() => (settings.value.transcript.work
  ? workRuns(props.group.steps)
  : props.group.steps.map((_, index) => ({ kind: 'step', index }))))
type Run = Extract<Chunk, { kind: 'run' }>
/** Runs the user opened, by their first step. */
const opened = ref<Record<string, boolean>>({})
const runKey = (c: Run) => stepKey(props.group.steps[c.from]!)
/** While a run is the end of the turn streaming, its last steps stay open under its head. */
const OPEN_TAIL = 3
const working = (c: Run) => !!props.live && c.to === props.group.steps.length
// A rewind point inside a run opens it, so the point shows.
const isOpen = (c: Run) => !!opened.value[runKey(c)] || (props.cutFrom >= props.group.start + c.from && props.cutFrom < props.group.start + c.to)
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)
/** The steps a chunk shows. */
function indices(c: Chunk): number[] {
  if (c.kind === 'step') return [c.index]
  if (isOpen(c)) return range(c.from, c.to)
  return working(c) ? range(Math.max(c.from, c.to - OPEN_TAIL), c.to) : []
}
/** The rows a run hides now. */
const foldedRows = (c: Run) => runSummary(props.group.steps.slice(c.from, c.to - indices(c).length)).rows
const toggle = (c: Run) => (opened.value = { ...opened.value, [runKey(c)]: !isOpen(c) })
/** The steps that show, in order: a step's place (first, last…) counts only these. */
const visible = computed(() => chunks.value.flatMap(indices))
const placeOf = (k: number) => stepPlace(visible.value.indexOf(k), visible.value.length, props.live)

// The artifacts the reply made or changed, one tile each at its end, once it is done
// (plans/W19-artifact-fold.md §3.2): under its last step that shows, above the reply's actions.
const created = useArtifactCreated()
const tiles = computed(() => (props.live
  ? []
  : replyArtifacts(props.group.steps).map(t => ({
      name: t.name,
      note: `${KIND_LABEL[kindOf(t.name)]} · ${created(t.name, t.first) ? 'Created' : 'Updated'}${t.changes > 1 ? ` · ${t.changes} changes` : ''}`,
    }))))
const tilesAt = computed(() => visible.value.findLast(k => props.group.steps[k]!.kind === 'assistant') ?? -1)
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
        :folded="foldedRows(c)"
        @toggle="toggle(c)"
      />
      <template
        v-for="k in indices(c)"
        :key="stepKey(group.steps[k]!)"
      >
        <div
          v-if="group.start + k === cutFrom"
          class="rewind-point"
        >
          Rewind point
        </div>
        <MessageItem
          :session="session"
          :item="group.steps[k]!"
          :place="placeOf(k)"
          :reply-text="replyText"
          :can-rewind="rewindable.has(group.start + k)"
          :dropped="group.start + k >= cutFrom"
          @rewind="emit('rewind', group.start + k)"
        >
          <div
            v-if="k === tilesAt && tiles.length"
            class="tiles"
          >
            <ArtifactCard
              v-for="t in tiles"
              :key="t.name"
              v-bind="t"
            />
          </div>
        </MessageItem>
      </template>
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
    <LiveTurn
      v-if="live"
      :session="session"
    />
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
