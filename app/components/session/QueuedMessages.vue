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

async function change(row: Queued, action: 'edit' | 'remove' | 'promote') {
  try {
    await props.session.changeQueued(row, action)
    if (action === 'edit' && !takenBack.value.length) emit('edit')
  }
  catch (e) { queueWarning.value ||= errorText(e) }
}
function actions(row: Queued) {
  const disabled = row.duplicate || busy.value
  return [[
    ...(row.queue === 'followUp' && queueSupported.value ? [{ label: 'Steer now', icon: 'i-lucide-corner-down-right', disabled, onSelect: () => change(row, 'promote') }] : []),
    { label: 'Edit', icon: 'i-lucide-pencil', disabled, onSelect: () => change(row, 'edit') },
    { label: 'Remove', icon: 'i-lucide-x', disabled, onSelect: () => change(row, 'remove') },
  ], [copyItem('Copy text', row.text)]]
}
function take(item: TakenBack) {
  props.session.useRecovered(item, drafting.value ? 'append' : 'edit')
  emit('edit')
}
</script>

<template>
  <UAlert
    v-if="queueWarning"
    color="warning"
    variant="subtle"
    :description="queueWarning"
    close
    class="mb-2"
    @update:open="queueWarning = ''"
  />
  <div
    v-if="rows.length || takenBack.length"
    class="mb-2 flex max-h-[30vh] flex-col gap-1 overflow-auto text-sm"
  >
    <p
      v-if="rows.length && !queueSupported"
      class="text-xs text-warning"
    >
      This version of omp may continue with queued messages after Stop.
    </p>
    <details
      v-if="takenBack.length"
      class="rounded-md bg-elevated px-2.5 py-1"
    >
      <summary class="cursor-pointer font-medium text-highlighted">
        Taken back · {{ takenBack.length }} <span class="text-xs font-normal text-muted">Not queued</span>
      </summary>
      <div
        v-for="(item, i) in takenBack"
        :key="i"
        class="flex flex-wrap items-center gap-1 border-t border-muted py-1"
      >
        <div class="min-w-32 flex-1">
          <span class="text-xs text-muted">{{ item.queue === 'steering' ? 'Steering' : 'Follow-up' }}</span>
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
    <div
      v-for="(row, i) in rows"
      :key="`${row.queue}:${i}`"
      v-menu="() => actions(row)"
      class="flex items-center gap-1 rounded-md bg-elevated px-2 py-1"
    >
      <UIcon
        :name="row.queue === 'steering' ? 'i-lucide-corner-down-right' : 'i-lucide-list-end'"
        class="size-4 shrink-0 text-muted"
      />
      <span
        class="min-w-0 flex-1 truncate"
        :title="row.text"
      >{{ typedCommand(row.text) ?? row.text }}</span>
      <span class="text-xs text-muted">{{ row.duplicate ? 'First match only' : row.queue === 'steering' ? 'Steering' : 'After this turn' }}</span>
      <UButton
        v-if="!row.duplicate && row.queue === 'followUp' && queueSupported"
        label="Steer now"
        title="Move to steering. If idle, starts a turn."
        size="xs"
        variant="soft"
        :disabled="busy"
        @click="change(row, 'promote')"
      />
      <UDropdownMenu :items="actions(row)">
        <UButton
          icon="i-lucide-ellipsis"
          aria-label="Queued message actions"
          color="neutral"
          variant="ghost"
          size="xs"
        />
      </UDropdownMenu>
    </div>
  </div>
</template>
