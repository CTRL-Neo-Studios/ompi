<script setup lang="ts">
// What a finished turn changed, and the checks omp ran on it (plans/W78-calmer-workspace.md §6).
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Session } from '~/composables/useSession'
import type { Check } from '~/utils/omp/checks'
import type { ChangedFile } from '~/utils/omp/insights'
import { parseDiff } from '~/utils/omp/tools'
import { inside } from '~/utils/paths'

const props = defineProps<{ files: ChangedFile[], checks: Check[], session: Session, cwd: string }>()
const reviewing = ref(false)
const total = computed(() => {
  let adds = 0
  let dels = 0
  for (const f of props.files) {
    adds += f.adds
    dels += f.dels
  }
  return { adds, dels }
})
const short = (path: string) => inside(props.cwd, path) || path

const NAMED = 2
const ended = (c: Check) => `${c.ok ? 'passed' : 'failed'}${c.stale ? ' before the last edit' : ''}`
// A failure files changed after may be mended: only one that still stands is in the error colour.
const failing = (c: Check) => !c.ok && !c.stale
const show = (c: Check) => revealCall(props.session, c.entryId, c.callId)
const more = (): DropdownMenuItem[] => props.checks.slice(NAMED).map(c => ({
  label: `${c.name} ${ended(c)}`,
  icon: c.ok ? 'i-lucide-check' : 'i-lucide-x',
  color: failing(c) ? 'error' : undefined,
  onSelect: () => show(c),
}))
</script>

<template>
  <div class="flex max-w-full flex-wrap items-center gap-x-3 self-start text-[13px] text-muted">
    <button
      type="button"
      class="turn-changes flex min-h-8 flex-wrap items-center gap-x-2 rounded-md hover:text-highlighted focus-visible:outline-2"
      aria-haspopup="dialog"
      @click="reviewing = true"
    >
      <UIcon
        name="i-lucide-file-diff"
        class="size-4"
      />
      {{ files.length }} {{ files.length === 1 ? 'file' : 'files' }} changed
      <span
        v-if="total.adds"
        class="num text-success"
      >+{{ total.adds }}</span>
      <span
        v-if="total.dels"
        class="num text-error"
      >−{{ total.dels }}</span>
      <span class="rounded-md bg-elevated px-2 py-1 font-medium text-default">Review</span>
    </button>
    <button
      v-for="(c, i) in checks.slice(0, NAMED)"
      :key="i"
      type="button"
      class="flex min-h-8 max-w-full items-center gap-1.5 rounded-md text-left focus-visible:outline-2"
      :class="failing(c) ? 'text-error' : 'hover:text-highlighted'"
      :title="c.command"
      @click="show(c)"
    >
      <UIcon
        :name="c.ok ? 'i-lucide-check' : 'i-lucide-x'"
        class="size-4 shrink-0"
      />
      <span class="min-w-0 wrap-anywhere"><span class="font-mono text-xs">{{ c.name }}</span> {{ ended(c) }}</span>
    </button>
    <UDropdownMenu
      v-if="checks.length > NAMED"
      :items="more()"
    >
      <button
        type="button"
        class="num min-h-8 rounded-md px-1 hover:text-highlighted focus-visible:outline-2"
        :aria-label="`${checks.length - NAMED} more checks`"
      >
        +{{ checks.length - NAMED }}
      </button>
    </UDropdownMenu>
  </div>
  <UModal
    v-if="reviewing"
    default-open
    title="Changes in this turn"
    description="Recorded edits in order for each file, not the current working tree."
    :ui="{ content: 'max-w-4xl' }"
    @after:leave="reviewing = false"
  >
    <template #body>
      <section
        v-for="f in files"
        :key="f.path"
        class="mb-5 last:mb-0"
      >
        <h3 class="flex items-baseline gap-2 text-sm font-medium text-highlighted">
          <span
            class="min-w-0 wrap-anywhere"
            :title="f.path"
          >{{ short(f.path) }}</span>
          <span class="text-xs font-normal text-muted">{{ f.kind }}</span>
          <span
            v-if="f.adds"
            class="num text-xs text-success"
          >+{{ f.adds }}</span>
          <span
            v-if="f.dels"
            class="num text-xs text-error"
          >−{{ f.dels }}</span>
        </h3>
        <div
          v-for="(edit, i) in f.edits"
          :key="i"
          class="mt-2"
        >
          <p
            v-if="edit.from"
            class="mb-1 text-xs wrap-anywhere text-muted"
          >
            Moved from {{ short(edit.from) }}
          </p>
          <div
            v-if="edit.diff"
            class="overflow-x-auto rounded-md bg-elevated py-2 font-mono text-[13px] leading-5 whitespace-pre"
          >
            <div
              v-for="(line, j) in parseDiff(edit.diff)"
              :key="j"
              class="min-w-max px-3"
              :class="line.kind === 'add' ? 'bg-success/10 text-success' : line.kind === 'del' ? 'bg-error/10 text-error' : 'text-muted'"
            >
              {{ line.text }}
            </div>
          </div>
          <pre
            v-else-if="edit.content"
            class="overflow-x-auto rounded-md bg-elevated px-3 py-2 text-[13px] leading-5"
          >{{ edit.content }}</pre>
          <p
            v-else-if="!edit.from"
            class="text-xs text-muted"
          >
            {{ edit.content === '' ? 'Empty file' : 'No line diff recorded.' }}
          </p>
        </div>
      </section>
    </template>
  </UModal>
</template>
