<script setup lang="ts">
// The parts of one assistant message: thinking, text, images and tool calls. Consecutive tool
// calls form one block of rows. Used for saved messages and for the turn that is streaming.
import ArtifactCard from '~/components/session/ArtifactCard.vue'
import AskCard from '~/components/session/AskCard.vue'
import AgentsBlock from '~/components/session/agents/AgentsBlock.vue'
import ToolCard from '~/components/session/ToolCard.vue'
import ReviewBlock from '~/components/session/ReviewBlock.vue'
import { artifactTargets } from '~/utils/omp/artifacts'
import { askSummary } from '~/utils/omp/questions'
import type { Part, ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ parts: Part[], streaming?: boolean }>()

type Segment = { kind: 'tools', calls: ToolView[] } | Exclude<Part, { kind: 'tool' }>

const segments = computed(() => {
  const out: Segment[] = []
  for (const p of props.parts) {
    const last = out.at(-1)
    // A thinking block with no text (models that think silently) would show an empty "Thought".
    if (p.kind === 'thinking' && !p.text.trim()) continue
    if (p.kind !== 'tool') out.push(p)
    else if (last?.kind === 'tools') last.calls.push(p.call)
    else out.push({ kind: 'tools', calls: [p.call] })
  }
  return out
})
/** Only the newest segment is still arriving. */
const live = (i: number) => props.streaming && i === segments.value.length - 1

// Thinking folds as Settings › Appearance › Thinking says: Folded shows only "Thought", Preview
// adds its first two lines (a click opens the rest), Expanded shows it all. While it streams it
// opens, and folds again when it ends, except in Expanded (`ThoughtFold`).
const { settings } = useSettings()
const thinking = computed(() => settings.value.transcript.thinking)
const opened = ref<Record<number, boolean>>({})
const isOpen = (i: number) => opened.value[i] ?? thinking.value === 'expanded'
/** A `write` or `edit` of an artifact is a card; failed, it stays a row with its error. */
const isArtifact = (c: ToolView) => c.status !== 'error' && artifactTargets(c).length > 0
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
    <div
      v-if="s.kind === 'thinking'"
      class="thought"
    >
      <ThoughtFold
        :open="isOpen(i)"
        :text="s.text"
        :streaming="live(i)"
        :stay-open="thinking === 'expanded'"
        @update:open="v => (opened[i] = v)"
      >
        <OmpMarkdown
          :value="s.text"
          :streaming="live(i)"
          class="text-sm text-muted"
        />
      </ThoughtFold>
      <button
        v-if="thinking === 'preview' && !isOpen(i) && !live(i)"
        type="button"
        class="peek"
        @click="opened[i] = true"
      >
        {{ s.text.trim() }}
      </button>
    </div>
    <OmpMarkdown
      v-else-if="s.kind === 'text'"
      :value="s.text"
      :streaming="live(i)"
    />
    <OmpImage
      v-else-if="s.kind === 'image'"
      :image="s"
      class="max-h-72 self-start rounded-md"
      alt="Image from the model"
    />
    <div
      v-else
      class="flex flex-col gap-0.5 self-stretch text-[13px]"
    >
      <!-- A task call shows the agents it started (it falls back to a row when there are none). -->
      <template
        v-for="c in s.calls"
        :key="c.id"
      >
        <ArtifactCard
          v-if="isArtifact(c)"
          :call="c"
        />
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

<style scoped>
.thought { display: flex; flex-direction: column; align-self: stretch; min-width: 0; }
/* Preview: the thought's first two lines, dimmed, under its toggle. */
.peek { display: -webkit-box; margin: 2px 0 0 22px; overflow: hidden; font-size: 13px; font-style: italic; line-height: 1.5; text-align: left; color: var(--ui-text-dimmed); -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.peek:hover { color: var(--ui-text-muted); }
</style>
