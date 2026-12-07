<script setup lang="ts">
// An `ask` call (plans/QOL1-PATCH1.md §3.6), shown as a card in place of its tool row: each
// question over its answer, or the questions while omp waits (the form itself is in the request
// slot above the composer), or after the user dismissed them. Any other error stays a tool row.
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import type { AskSummary } from '~/utils/omp/questions'
import { askText } from '~/utils/omp/questions'

const props = defineProps<{ summary: AskSummary }>()

/** Long forms show their first questions; the rest open on request. */
const FIRST = 4
const all = ref(false)
const shown = computed(() => (all.value ? props.summary.items : props.summary.items.slice(0, FIRST)))
const menu = (): MenuItems => (props.summary.state === 'answered' ? [[copyItem('Copy answers', askText(props.summary))]] : [])
</script>

<template>
  <div
    v-menu="menu"
    class="ask-card"
  >
    <div class="flex items-center gap-1.5 text-xs text-muted">
      <UIcon
        name="i-lucide-message-circle-question"
        class="size-3.5 shrink-0"
      />
      <span>omp asked</span>
      <template v-if="summary.state === 'waiting'">
        <i
          class="size-1.5 shrink-0 rounded-full bg-warning"
          aria-hidden="true"
        />
        <span>Waiting for your answer</span>
      </template>
      <span v-else-if="summary.state === 'dismissed'">· Dismissed</span>
    </div>
    <div
      v-for="(q, i) in shown"
      :key="i"
      class="min-w-0"
    >
      <div :class="summary.state === 'answered' ? 'text-muted' : 'text-default'">
        {{ q.question }}
      </div>
      <div
        v-if="summary.state === 'answered'"
        class="text-highlighted"
      >
        {{ q.answer === undefined ? 'No answer' : q.typed ? `“${q.answer}”` : q.answer }}
      </div>
      <div
        v-for="(n, j) in q.notes"
        :key="j"
        class="mt-0.5 border-l-2 border-default pl-2 text-muted"
      >
        {{ n }}
      </div>
    </div>
    <button
      v-if="summary.items.length > FIRST && !all"
      type="button"
      class="self-start text-xs text-muted hover:text-default"
      @click="all = true"
    >
      Show all {{ summary.items.length }}
    </button>
  </div>
</template>

<style scoped>
.ask-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 560px;
  margin: 4px 0;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-bg-elevated);
  font-size: 13.5px;
  line-height: 1.45;
}
</style>
