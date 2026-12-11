<script setup lang="ts">
// Overview › To-do: the agent's list as omp keeps it, by phase. The task in progress stands out;
// a task's details show on hover.
import type { TodoPhase, TodoTask } from '~/utils/omp/todos'
import { copyItem, vMenu } from '~/utils/menus'

defineProps<{ phases: readonly TodoPhase[] }>()

const ICONS: Record<TodoTask['status'], string> = {
  pending: 'i-lucide-circle',
  in_progress: 'i-lucide-circle-dot',
  completed: 'i-lucide-circle-check',
  abandoned: 'i-lucide-circle-slash',
}
const LABELS: Record<TodoTask['status'], string> = {
  pending: 'Waiting',
  in_progress: 'In progress',
  completed: 'Done',
  abandoned: 'Dropped',
}
</script>

<template>
  <div>
    <template
      v-for="(p, i) in phases"
      :key="i"
    >
      <p
        v-if="p.name && phases.length > 1"
        class="phase"
      >
        {{ p.name }}
      </p>
      <ul>
        <li
          v-for="(t, j) in p.tasks"
          :key="j"
          v-menu="() => [copyItem('Copy task', t.details ? `${t.content}\n${t.details}` : t.content)]"
          :class="t.status"
          :title="t.details"
        >
          <UIcon
            :name="ICONS[t.status]"
            class="size-3.5 shrink-0"
            :aria-label="LABELS[t.status]"
          />
          <span>{{ t.content }}</span>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.phase { margin: 8px 0 2px; font-size: 12px; color: var(--ui-text-dimmed); }
li { display: flex; align-items: baseline; gap: 8px; padding: 2px 0; font-size: 13px; color: var(--ui-text-muted); }
li .iconify { translate: 0 2px; }
li.in_progress { color: var(--ui-text-highlighted); }
li.completed .iconify { color: var(--ui-text-dimmed); }
li.abandoned { color: var(--ui-text-dimmed); text-decoration: line-through; }
</style>
