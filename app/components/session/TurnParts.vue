<script setup lang="ts">
// The parts of one assistant message: thinking, text, images and tool calls. Consecutive tool
// calls form one block of rows. Used for saved messages and for the turn that is streaming.
import type { ApprovalDialog } from '~/utils/omp/requests'
import type { Part, ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ parts: Part[], approvals: Map<string, ApprovalDialog>, streaming?: boolean }>()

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
</script>

<template>
  <template
    v-for="(s, i) in segments"
    :key="i"
  >
    <UChatReasoning
      v-if="s.kind === 'thinking'"
      :text="s.text"
      :streaming="live(i)"
      chevron="leading"
    >
      <OmpMarkdown
        :value="s.text"
        :streaming="live(i)"
        class="text-sm text-muted"
      />
    </UChatReasoning>
    <OmpMarkdown
      v-else-if="s.kind === 'text'"
      :value="s.text"
      :streaming="live(i)"
    />
    <img
      v-else-if="s.kind === 'image'"
      :src="`data:${s.mimeType};base64,${s.data}`"
      class="max-h-72 self-start rounded-md"
      alt="Image from the model"
    >
    <div
      v-else
      class="flex flex-col gap-0.5 self-stretch text-[13px]"
    >
      <ToolCard
        v-for="c in s.calls"
        :key="c.id"
        :call="c"
        :approval="approvals.get(c.id)"
        :streaming="streaming"
      />
    </div>
  </template>
</template>
