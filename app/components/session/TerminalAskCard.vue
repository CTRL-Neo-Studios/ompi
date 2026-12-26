<script setup lang="ts">
// Commands omp runs that ask the user something (plans/W81-faults-from-use.md §4): omp waits for
// them, so they sit where its questions do. Answering happens in the terminal itself.
import type { TerminalAsk } from '~/utils/terminal'

defineProps<{ asks: readonly TerminalAsk[] }>()
const emit = defineEmits<{ show: [TerminalAsk], stop: [TerminalAsk] }>()
</script>

<template>
  <div>
    <div class="flex items-center gap-2 font-medium text-highlighted">
      <UIcon
        name="i-lucide-square-terminal"
        class="size-4 text-warning"
      />
      Waiting for you in the terminal
    </div>
    <div
      v-for="(a, i) in asks"
      :key="a.id"
      class="mt-2"
    >
      <p
        v-if="a.reason"
        class="text-sm text-muted"
      >
        {{ a.reason }}
      </p>
      <pre class="mt-1 max-h-32 overflow-auto font-mono text-[12.5px] whitespace-pre-wrap wrap-anywhere">{{ a.command }}</pre>
      <div class="mt-2 flex flex-wrap gap-1.5">
        <UButton
          label="Open the terminal"
          size="sm"
          @click="emit('show', a)"
        >
          <template
            v-if="!i"
            #trailing
          >
            <kbd class="opacity-60">↵</kbd>
          </template>
        </UButton>
        <UButton
          label="Stop the command"
          size="sm"
          variant="outline"
          @click="emit('stop', a)"
        />
      </div>
    </div>
    <p class="mt-3 text-xs text-muted">
      omp gets what the command prints, not what you type.
    </p>
  </div>
</template>
