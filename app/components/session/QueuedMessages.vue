<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import { copyItem, vMenu } from '~/utils/menus'
import { errorText } from '~/utils/background'
import { typedCommand } from '~/utils/omp/slash'
import { queueRows } from '~/utils/omp/queue'
import type { Queued, TakenBack } from '~/utils/omp/queue'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ edit: [] }>()
const { queue, takenBack, queueWarning, controlBusy, admitting, drafting, queueSupported } = props.session
const rows = computed(() => queueRows(queue.value))
const busy = computed(() => controlBusy.value || admitting.value)
const expanded = ref(false)
const listId = useId()
const next = computed(() => rows.value.find(row => row.queue === 'followUp'))
const shown = computed(() => (expanded.value || rows.value.length < 2 ? rows.value : [next.value ?? rows.value[0]!]))
const together = computed(() => !!next.value && props.session.state.value?.followUpMode === 'all')
const duplicates = computed(() => rows.value.some(row => row.duplicate))
const promoteHint = 'Move to steering. The current tool may finish first. If idle, starts a turn.'
watch(() => rows.value.length, (n) => {
  if (n < 2) expanded.value = false
})

async function change(row: Queued, action: 'edit' | 'remove' | 'promote') {
  try {
    if (await props.session.changeQueued(row, action)) emit('edit')
  }
  catch (e) { queueWarning.value ||= errorText(e) }
}
function actions(row: Queued) {
  const disabled = row.duplicate || busy.value
  return [[
    { label: 'Edit', icon: 'i-lucide-pencil', disabled, onSelect: () => change(row, 'edit') },
    ...(row.queue === 'followUp' && queueSupported.value ? [{ label: 'Send now', description: promoteHint, icon: 'i-lucide-corner-down-right', disabled, onSelect: () => change(row, 'promote') }] : []),
    { label: 'Remove', icon: 'i-lucide-x', disabled, onSelect: () => change(row, 'remove') },
  ], [copyItem('Copy text', row.text)]]
}
function take(item: TakenBack) {
  if (props.session.useRecovered(item, drafting.value ? 'append' : 'edit')) emit('edit')
}
</script>

<template>
  <span
    class="sr-only"
    role="status"
    aria-atomic="true"
  >{{ queue?.steering.length ?? 0 }} steering, {{ queue?.followUp.length ?? 0 }} follow-ups waiting, {{ takenBack.length }} taken back.</span>
  <UAlert
    v-if="queueWarning"
    color="warning"
    variant="subtle"
    :description="queueWarning"
    close
    class="mb-2"
    @update:open="queueWarning = ''"
  />
  <details
    v-if="takenBack.length"
    class="mb-2 max-h-[24vh] overflow-y-auto overscroll-contain rounded-md bg-elevated px-2.5 py-1 text-sm"
  >
    <summary class="cursor-pointer font-medium text-highlighted">
      Taken back · {{ takenBack.length }} <span class="text-xs font-normal text-muted">{{ takenBack.some(item => item.unconfirmed) ? 'Check delivery' : 'Not queued' }}</span>
    </summary>
    <div
      v-for="(item, i) in takenBack"
      :key="i"
      class="flex flex-wrap items-center gap-1 border-t border-muted py-1"
    >
      <div class="min-w-32 flex-1">
        <span
          v-if="item.unconfirmed"
          class="text-xs text-warning"
        >Unconfirmed · check before resending</span>
        <span
          v-else
          class="text-xs text-muted"
        >{{ item.queue === 'steering' ? 'Steering' : 'Follow-up' }}</span>
        <p class="whitespace-pre-wrap wrap-anywhere">
          {{ item.text }}
        </p>
        <img
          v-for="(image, j) in item.images"
          :key="j"
          :src="`data:${image.mimeType};base64,${image.data}`"
          :alt="`Image #${j + 1}`"
          class="me-1 inline-block size-12 rounded object-contain"
        >
      </div>
      <UButton
        size="xs"
        variant="soft"
        :label="drafting ? 'Append' : 'Edit'"
        :disabled="busy"
        @click="take(item)"
      />
      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        label="Discard"
        :disabled="busy"
        @click="session.useRecovered(item, 'discard')"
      />
    </div>
  </details>
  <section
    v-if="rows.length"
    class="relative @container mx-2 -mb-2 pb-2 text-sm"
    :class="{ 'pt-1.5': rows.length > 1 && !expanded }"
    aria-label="Queued messages"
  >
    <div
      v-if="rows.length > 1 && !expanded"
      aria-hidden="true"
      class="pointer-events-none absolute inset-x-3 top-0 h-4 rounded-t-xl border border-muted bg-accented"
    />
    <div class="relative -mb-2 rounded-t-xl border border-default bg-elevated px-2 pt-1 pb-3">
      <p
        v-if="!queueSupported"
        class="px-1 py-0.5 text-xs text-warning"
      >
        This version of omp can’t promote messages and may continue with queued input after Stop.
      </p>
      <p
        v-if="duplicates"
        class="px-1 py-0.5 text-xs text-muted"
      >
        Same text? Only the first match in each queue can change, even with different pictures.
      </p>
      <p
        v-if="together"
        class="px-1 py-0.5 text-xs font-medium text-muted"
      >
        Follow-ups go together.
      </p>
      <div class="flex items-start gap-1">
        <UButton
          v-if="rows.length > 1"
          :label="String(rows.length)"
          :icon="expanded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'"
          :aria-label="expanded ? 'Collapse queued messages' : `Show all ${rows.length} queued messages`"
          :aria-controls="listId"
          :aria-expanded="expanded"
          class="num mt-1 shrink-0 rounded-full"
          variant="soft"
          size="xs"
          color="neutral"
          @click="expanded = !expanded"
        />
        <ol
          :id="listId"
          class="max-h-[24vh] min-w-0 flex-1 divide-y divide-muted overflow-y-auto overscroll-contain"
        >
          <li
            v-for="row in shown"
            :key="row.key"
            v-menu="() => actions(row)"
            class="flex items-center gap-1 rounded-md p-1"
          >
            <span class="me-1 shrink-0 text-xs font-medium text-muted">
              {{ row.queue === 'steering' ? 'Steering' : row === next ? 'Next' : 'Follow-up' }}
            </span>
            <span
              class="min-w-0 flex-1 text-highlighted"
              :class="expanded ? 'line-clamp-2 wrap-anywhere' : 'truncate'"
              :title="row.text"
            >{{ typedCommand(row.text) ?? (row.text || 'Picture') }}</span>
            <span
              v-if="row.duplicate"
              class="text-xs text-muted"
            >First match only</span>
            <template v-else>
              <UButton
                class="hidden @sm:inline-flex"
                label="Edit"
                title="Withdraw from the queue to edit"
                size="xs"
                variant="ghost"
                color="neutral"
                :disabled="busy"
                @click="change(row, 'edit')"
              />
              <UButton
                v-if="row.queue === 'followUp' && queueSupported"
                class="hidden @md:inline-flex"
                label="Send now"
                :title="promoteHint"
                size="xs"
                variant="soft"
                :disabled="busy"
                @click="change(row, 'promote')"
              />
            </template>
            <UDropdownMenu :items="actions(row)">
              <UButton
                icon="i-lucide-ellipsis"
                aria-label="Queued message actions"
                color="neutral"
                variant="ghost"
                size="xs"
              />
            </UDropdownMenu>
          </li>
        </ol>
      </div>
    </div>
  </section>
</template>
