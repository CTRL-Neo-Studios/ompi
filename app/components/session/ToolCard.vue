<script setup lang="ts">
// One tool call as a single row (UI-OVERHAUL §7): "Read path", "Edited path +2 −1", "Ran
// command". An edit's diff sits inline under its row; other output opens from the row. A browser
// row switches the right sidebar to Browser. A call waiting for approval shows its request under
// the row until Phase 4 moves approvals into the composer's request slot.
import type { ApprovalDialog, Choice } from '~/utils/omp/requests'
import { approvalChoices, approvalDetail } from '~/utils/omp/requests'
import { toolCallView } from '~/utils/omp/tools'
import type { ToolView } from '~/utils/omp/transcript'

const props = defineProps<{ call: ToolView, approval?: ApprovalDialog, streaming?: boolean }>()
const emit = defineEmits<{ answer: [value: string], alwaysAllow: [] }>()

const view = computed(() => toolCallView(props.call))
const failed = computed(() => props.call.status === 'error')
const running = computed(() => props.call.status === 'running')
const isBrowser = computed(() => props.call.name === 'browser')
/** Output, content or arguments to open from the row. The diff is always shown. */
const hasDetail = computed(() => !!(view.value.output && !view.value.diff) || !!view.value.content || !!view.value.rawArgs || !!(view.value.command && view.value.command.includes('\n')))
const open = ref(failed.value)
watch(failed, f => f && (open.value = true))

function onRow() {
  if (isBrowser.value) showSideTab('browser')
  else if (hasDetail.value) open.value = !open.value
}

const STYLE: Record<Choice['kind'], { icon?: string, variant: 'solid' | 'outline' | 'soft' }> = {
  'approve': { icon: 'i-lucide-check', variant: 'solid' },
  'deny': { icon: 'i-lucide-x', variant: 'outline' },
  'approve-session': { variant: 'soft' },
  'other': { variant: 'soft' },
}
</script>

<template>
  <div class="flex min-w-0 flex-col">
    <component
      :is="isBrowser || hasDetail ? 'button' : 'div'"
      :type="isBrowser || hasDetail ? 'button' : undefined"
      class="tool-row group"
      :class="{ link: isBrowser || hasDetail }"
      :title="isBrowser ? 'Show the browser' : undefined"
      :aria-expanded="hasDetail && !isBrowser ? open : undefined"
      @click="onRow"
    >
      <i
        v-if="running && !approval"
        class="spin"
        aria-hidden="true"
      />
      <span class="shrink-0">{{ view.verb }}</span>
      <span
        v-if="view.subject"
        class="subject"
      >{{ view.subject.split('\n')[0] }}</span>
      <span
        v-if="view.after"
        class="shrink-0"
      >{{ view.after }}</span>
      <span
        v-if="view.added !== undefined"
        class="num shrink-0"
      ><span class="text-success">+{{ view.added }}</span> <span class="text-error">−{{ view.removed }}</span></span>
      <span
        v-if="failed"
        class="shrink-0 text-error"
      >failed</span>
      <span
        v-if="approval"
        class="shrink-0 text-warning"
      >needs your approval</span>
      <UIcon
        v-if="hasDetail && !isBrowser"
        name="i-lucide-chevron-right"
        class="size-3.5 shrink-0 text-dimmed opacity-0 transition duration-150 ease-out group-hover:opacity-100"
        :class="{ 'rotate-90 opacity-100': open }"
      />
    </component>

    <div
      v-if="view.diff"
      class="diff"
    >
      <div
        v-for="(l, i) in view.diff"
        :key="i"
        :class="l.kind === 'add' ? 'text-success' : l.kind === 'del' ? 'text-error' : 'text-muted'"
      >
        {{ l.text }}
      </div>
    </div>

    <div
      v-if="open && hasDetail"
      class="detail"
    >
      <pre v-if="view.command && view.command.includes('\n')">$ {{ view.command }}</pre>
      <pre v-if="view.content">{{ view.content }}</pre>
      <pre
        v-if="view.output && !view.diff"
        :class="{ 'text-error': failed }"
      >{{ view.output }}</pre>
      <pre v-if="view.rawArgs">{{ JSON.stringify(view.rawArgs, null, 2) }}</pre>
    </div>

    <div
      v-if="approval"
      class="mt-1 mb-2 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm"
    >
      <pre class="max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-default">{{ approvalDetail(approval) }}</pre>
      <div class="flex flex-wrap gap-1.5">
        <UButton
          v-for="c in approvalChoices(approval)"
          :key="c.value"
          :label="c.value"
          :icon="STYLE[c.kind].icon"
          :variant="STYLE[c.kind].variant"
          size="sm"
          @click="emit('answer', c.value)"
        />
        <UButton
          :label="`Always allow ${call.name} here`"
          variant="ghost"
          size="sm"
          @click="emit('alwaysAllow')"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tool-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 2px 0;
  text-align: left;
  color: var(--ui-text-muted);
}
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
.tool-row:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 4px; }
.diff, .detail {
  max-height: 20rem;
  overflow: auto;
  margin: 4px 0 6px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.6;
}
.diff { padding: 8px 0; }
.diff > div { padding: 0 12px; white-space: pre; }
.detail { display: flex; flex-direction: column; gap: 8px; padding: 8px 12px; }
.detail pre { white-space: pre-wrap; word-break: break-word; color: var(--ui-text-muted); }
</style>
