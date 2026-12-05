<script setup lang="ts">
import type { ApprovalDialog, Choice } from '~/utils/omp/requests'
import { approvalChoices, approvalDetail } from '~/utils/omp/requests'
import { toolCallView } from '~/utils/omp/tools'
import type { ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ call: ToolView, approval?: ApprovalDialog, streaming?: boolean }>()
const emit = defineEmits<{ answer: [value: string], alwaysAllow: [] }>()

const view = computed(() => toolCallView(props.call))

const label = computed(() => {
  const name = props.call.name
  if (props.call.status === 'running') return props.approval ? `Waiting for approval: ${name}` : `Running ${name}`
  return props.call.status === 'error' ? `${name} failed` : name
})

const STYLE: Record<Choice['kind'], { icon?: string, color: 'primary' | 'neutral', variant?: 'outline' | 'soft' }> = {
  'approve': { icon: 'i-lucide-check', color: 'primary' },
  'deny': { icon: 'i-lucide-x', color: 'neutral', variant: 'outline' },
  'approve-session': { color: 'neutral', variant: 'soft' },
  'other': { color: 'neutral', variant: 'soft' },
}

// omp's own options (Approve / Approve bash for this session / Deny), plus ompi's per-workspace rule.
const actions = computed(() =>
  props.approval
    ? [
        ...approvalChoices(props.approval).map(c => ({ label: c.value, ...STYLE[c.kind], onClick: () => emit('answer', c.value) })),
        { label: `Always allow ${props.call.name} here`, color: 'neutral' as const, variant: 'ghost' as const, onClick: () => emit('alwaysAllow') },
      ]
    : undefined,
)
</script>

<template>
  <UChatTool
    :text="label"
    :suffix="view.subject"
    :icon="view.icon"
    :loading="call.status === 'running' && !approval"
    :streaming="streaming && call.status === 'running'"
    :default-open="!!approval || call.status === 'error'"
    :actions="actions"
    variant="card"
    :ui="{ suffix: 'truncate font-mono text-xs', root: call.status === 'error' ? 'ring-1 ring-error/40' : approval ? 'ring-1 ring-warning/60' : '' }"
  >
    <div class="flex max-h-96 flex-col gap-2 overflow-auto text-xs">
      <pre
        v-if="approval"
        class="rounded bg-warning/10 p-2 whitespace-pre-wrap text-default"
      >{{ approvalDetail(approval) }}</pre>
      <pre
        v-if="view.command"
        class="rounded bg-elevated p-2 font-mono whitespace-pre-wrap"
      >$ {{ view.command }}</pre>
      <div
        v-if="view.diff"
        class="overflow-x-auto rounded border border-default font-mono"
      >
        <div
          v-for="(l, i) in view.diff"
          :key="i"
          class="px-2 whitespace-pre"
          :class="l.kind === 'add' ? 'bg-success/10 text-success' : l.kind === 'del' ? 'bg-error/10 text-error' : 'text-muted'"
        >
          {{ l.text }}
        </div>
      </div>
      <pre
        v-else-if="view.content"
        class="rounded bg-elevated p-2 font-mono whitespace-pre-wrap"
      >{{ view.content }}</pre>
      <pre
        v-if="view.output && !view.diff"
        class="rounded bg-elevated p-2 font-mono whitespace-pre-wrap"
        :class="{ 'text-error': call.status === 'error' }"
      >{{ view.output }}</pre>
      <details
        v-if="view.rawArgs"
        class="text-muted"
      >
        <summary class="cursor-pointer">
          Arguments
        </summary>
        <pre class="mt-1 rounded bg-elevated p-2 font-mono whitespace-pre-wrap">{{ JSON.stringify(view.rawArgs, null, 2) }}</pre>
      </details>
    </div>
  </UChatTool>
</template>
