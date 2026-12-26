<script setup lang="ts">
// The parts of one assistant message: thinking, text, images and tool calls. Consecutive tool
// calls form one block of rows. Used for saved messages and for the turn that is streaming.
// An artifact omp is writing now shows as its tile; once written it is a row, and the reply
// ends with its tile (`MessageGroup`, plans/W19-artifact-fold.md).
import ArtifactCard from '~/components/session/ArtifactCard.vue'
import AskCard from '~/components/session/AskCard.vue'
import AgentsBlock from '~/components/session/agents/AgentsBlock.vue'
import ToolCard from '~/components/session/ToolCard.vue'
import ReviewBlock from '~/components/session/ReviewBlock.vue'
import { KIND_LABEL, artifactTargets, kindOf } from '~/utils/omp/artifacts'
import { draftTail } from '~/utils/omp/live'
import { askSummary } from '~/utils/omp/questions'
import type { Part, ToolView } from '~/utils/omp/transcript'
import { routineCall } from '~/utils/omp/work'

/** `under`: these calls follow a thought in the step before, so they are set in under it too
 *  (`underThought`, plans/W32-work-rows.md §3.3). */
const props = defineProps<{ parts: Part[], streaming?: boolean, under?: boolean }>()

type Segment = { kind: 'tools', calls: ToolView[] } | Exclude<Part, { kind: 'tool' }>

// Questions, reviews, failures and pending approvals survive even when tools are hidden.
const { settings } = useSettings()
const session = useSessionHere()
const hidden = computed(() => session ? toolCallsHidden(session) : settings.value.transcript.tools === 'hidden')
const segments = computed(() => {
  const out: Segment[] = []
  for (const p of props.parts) {
    const last = out.at(-1)
    // A thinking block with no text (models that think silently) would show an empty "Thought".
    if (p.kind === 'thinking' && !p.text.trim()) continue
    if (p.kind === 'tool' && hidden.value && routineCall(p.call)) continue
    if (p.kind !== 'tool') out.push(p)
    else if (last?.kind === 'tools') last.calls.push(p.call)
    else out.push({ kind: 'tools', calls: [p.call] })
  }
  return out
})
/** Only the newest segment is still arriving. */
const live = (i: number) => props.streaming && i === segments.value.length - 1

// A thought's row shows as many of its lines as Settings › Appearance › Thinking says: one, a
// few, or all. While it streams it shows in full, and folds again when it ends (`ThoughtFold`).
const lines = computed(() => (({ folded: 'one', preview: 'few', expanded: 'all' }) as const)[settings.value.transcript.thinking])
const opened = ref<Record<number, boolean>>({})
/** A block of calls is set in under the thought it follows: one in this message, or `under`,
 *  while nothing was said in between. */
const setIn = (i: number) => {
  const before = segments.value.slice(0, i)
  return before.some(s => s.kind === 'thinking') || (!!props.under && before.every(s => s.kind === 'tools'))
}
const isWriting = (c: ToolView) => c.status === 'running' && artifactTargets(c).length > 0
/** How far a write has got: while the model writes it, the content is in the draft; once it
 *  runs, in the arguments. */
function writingNote(c: ToolView, name: string): string {
  const lines = c.draft === undefined ? (typeof c.args.content === 'string' ? c.args.content.split('\n').length : undefined) : draftTail(c.draft, 'content', 0)?.lines
  const state = c.name !== 'write' || lines === undefined ? 'Updating…' : `Writing… ${lines.toLocaleString()} ${lines === 1 ? 'line' : 'lines'}`
  return `${KIND_LABEL[kindOf(name)]} · ${state}`
}
/** An `ask` is a card with its answers; a failed one other than dismissed stays a row. */
const asks = computed(() => new Map(props.parts.flatMap((p) => {
  if (p.kind !== 'tool' || p.call.name !== 'ask') return []
  const s = askSummary(p.call)
  return s ? [[p.call.id, s] as const] : []
})))
</script>

<template>
  <template
    v-for="(s, i) in segments"
    :key="i"
  >
    <ThoughtFold
      v-if="s.kind === 'thinking'"
      :open="opened[i] ?? false"
      :text="s.text"
      :streaming="live(i)"
      :lines="lines"
      class="self-stretch"
      @update:open="v => (opened[i] = v)"
    >
      <OmpMarkdown
        :value="s.text"
        :streaming="live(i)"
        class="thought-prose text-[13px] text-inherit"
      />
    </ThoughtFold>
    <OmpMarkdown
      v-else-if="s.kind === 'text'"
      :value="s.text"
      :streaming="live(i)"
      class="answer"
    />
    <OmpImage
      v-else-if="s.kind === 'image'"
      :image="s"
      class="max-h-72 self-start rounded-md"
      alt="Image from the model"
    />
    <div
      v-else
      class="tool-calls flex flex-col gap-0.5 self-stretch text-[13px]"
      :class="{ 'ps-[23px]': setIn(i), '-mt-1.5': segments[i - 1]?.kind === 'thinking' }"
    >
      <!-- A task call shows the agents it started (it falls back to a row when there are none). -->
      <template
        v-for="c in s.calls"
        :key="c.id"
      >
        <template v-if="isWriting(c)">
          <ArtifactCard
            v-for="name in artifactTargets(c)"
            :key="name"
            :name="name"
            :note="writingNote(c, name)"
            running
            class="my-1 self-start"
          />
        </template>
        <AskCard
          v-else-if="asks.has(c.id)"
          :summary="asks.get(c.id)!"
        />
        <component
          :is="c.name === 'task' && c.status !== 'error' ? AgentsBlock : ToolCard"
          v-else
          :call="c"
          :streaming="streaming"
        />
        <ReviewBlock
          v-if="c.review"
          :review="c.review"
        />
      </template>
    </div>
  </template>
</template>
