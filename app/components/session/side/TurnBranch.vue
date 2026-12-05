<script setup lang="ts">
// One level of the session tree: each turn's chain of single answers in a column, and where a turn
// branches, its answers one level in under a single connector line.
import type { TurnNode } from '~/utils/omp/sidebar'
import { chainOf } from '~/utils/omp/sidebar'

defineProps<{ turns: TurnNode[], selected?: string }>()
const emit = defineEmits<{ select: [turn: TurnNode], menu: [turn: TurnNode, e: MouseEvent] }>()
</script>

<template>
  <template
    v-for="start in turns"
    :key="start.id"
  >
    <button
      v-for="t in chainOf(start).turns"
      :id="`turn-${t.id}`"
      :key="t.id"
      type="button"
      role="treeitem"
      class="node"
      :class="{ path: t.onPath, here: t.here }"
      :aria-selected="t.id === selected"
      :aria-current="t.here ? 'step' : undefined"
      @click="emit('select', t)"
      @contextmenu="emit('menu', t, $event)"
    >
      <i aria-hidden="true" />
      <span>{{ t.text }}</span>
      <em v-if="t.label">{{ t.label }}</em>
      <small class="num">{{ t.onPath ? `${t.steps} step${t.steps === 1 ? '' : 's'}` : t.steps }}</small>
    </button>
    <div
      v-if="chainOf(start).branches.length"
      class="kids"
      role="group"
    >
      <TurnBranch
        :turns="chainOf(start).branches"
        :selected="selected"
        @select="t => emit('select', t)"
        @menu="(t, e) => emit('menu', t, e)"
      />
    </div>
  </template>
</template>

<style scoped>
.kids { margin-left: 13px; padding-left: 4px; border-left: 1px solid var(--ui-border); }
.node { display: flex; align-items: baseline; gap: 8px; width: 100%; padding: 5px 8px; border-radius: 6px; text-align: left; font-size: 13px; color: var(--ui-text-muted); transition: background-color .15s ease-out; }
.node:hover { background: var(--ui-bg-elevated); }
.node[aria-selected="true"] { background: var(--ui-bg-accented); }
.node:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.node i { width: 7px; height: 7px; flex: none; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--ui-text-dimmed); transform: translateY(-1px); }
.node.path { color: var(--ui-text-highlighted); }
.node.path i { background: var(--ui-text-highlighted); box-shadow: none; }
.node.here i { background: var(--ui-primary); }
.node span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.node small { font-size: 12px; color: var(--ui-text-dimmed); white-space: nowrap; }
.node em { padding: 0 6px; font-size: 11px; font-style: normal; color: var(--ui-text-muted); border: 1px solid var(--ui-border); border-radius: 999px; white-space: nowrap; }
</style>
