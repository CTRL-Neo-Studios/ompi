<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import { copyItem, vMenu } from '~/utils/menus'
import { errorText } from '~/utils/background'
import { typedCommand } from '~/utils/omp/slash'
import { queueRows } from '~/utils/omp/queue'
import type { Queued, TakenBack } from '~/utils/omp/queue'

const props = defineProps<{ session: Session, blocked: boolean }>()
const emit = defineEmits<{ edit: [] }>()
const { queue, takenBack, queueWarning, controlBusy, admitting, drafting, queueSupported } = props.session
const rows = computed(() => queueRows(queue.value))
const busy = computed(() => controlBusy.value || admitting.value)
const expanded = ref(false)
const listId = useId()
const preview = ref<string>()
const steering = computed(() => queue.value?.steering.length ?? 0)
const next = computed(() => rows.value[steering.value])
const shown = computed(() => (expanded.value || rows.value.length < 2 ? rows.value : [next.value ?? rows.value[0]!]))
const together = computed(() => rows.value.length - steering.value > 1 && props.session.state.value?.followUpMode === 'all')
const groups = computed(() => {
  const n = rows.value.length - steering.value
  if (!n || (!steering.value && !together.value)) return ''
  const prefix = steering.value ? `${steering.value} steering · ` : ''
  return `${prefix}${n} follow-up${n === 1 ? '' : 's'}${together.value ? ' go together' : ''}`
})
const duplicates = computed(() => {
  const matches = { steering: new Set<string>(), followUp: new Set<string>() }
  for (const row of rows.value) {
    if (row.duplicate) matches[row.queue].add(row.text)
  }
  return matches
})
const duplicateHint = 'Only the first message with this text in this queue can be changed, even if the pictures differ.'
const promoteHint = 'Move to steering without answering a question or interrupting a running tool. If idle, starts a turn.'
const hintUi = { itemDescription: 'max-w-[min(15rem,60vw)] whitespace-normal' }
watch(() => props.blocked, (blocked) => {
  if (blocked) expanded.value = false
})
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
  const read = [
    { label: 'View full text', icon: 'i-lucide-file-text', onSelect: () => (preview.value = row.text) },
    copyItem('Copy text', row.text),
  ]
  if (row.duplicate) return [read]
  const disabled = busy.value
  const description = duplicates.value[row.queue].has(row.text) ? duplicateHint : 'Withdraw from the queue to edit.'
  return [[
    { label: 'Edit', description, ui: hintUi, icon: 'i-lucide-pencil', disabled, onSelect: () => change(row, 'edit') },
    ...(row.queue === 'followUp' && queueSupported.value ? [{ label: 'Send now', description: promoteHint, ui: hintUi, icon: 'i-lucide-corner-down-right', disabled, onSelect: () => change(row, 'promote') }] : []),
    { label: 'Remove', icon: 'i-lucide-x', disabled, onSelect: () => change(row, 'remove') },
  ], read]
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
  <p
    v-if="rows.length && !queueSupported"
    class="mb-2 text-xs text-warning"
  >
    This version of omp can’t promote messages and may continue with queued input after Stop.
  </p>
  <UModal
    v-if="preview !== undefined"
    default-open
    title="Queued message"
    @after:leave="preview = undefined"
  >
    <template #body>
      <p
        tabindex="0"
        class="text-sm whitespace-pre-wrap wrap-anywhere select-text"
      >
        {{ preview || 'Picture' }}
      </p>
    </template>
  </UModal>
  <section
    v-if="rows.length"
    class="queue-shelf @container relative flex flex-wrap items-center gap-x-1 rounded-t-[12px] border border-b-0 border-default bg-muted px-2 text-sm"
    :class="{ 'mt-1': rows.length > 1 && !expanded }"
    aria-label="Queued messages"
  >
    <span
      v-if="rows.length > 1 && !expanded"
      aria-hidden="true"
      class="pointer-events-none absolute inset-x-3 -top-[5px] h-1 rounded-t-md bg-accented"
    />
    <span
      :id="`${listId}-promote`"
      hidden
    >{{ promoteHint }}</span>
    <UButton
      v-if="rows.length > 1"
      :label="expanded ? `Queued · ${rows.length}` : String(rows.length)"
      :icon="expanded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'"
      :aria-label="expanded ? `Collapse ${rows.length} queued messages` : `Show all ${rows.length} queued messages`"
      :aria-controls="listId"
      :aria-expanded="expanded"
      class="num my-1 shrink-0 px-1.5"
      variant="ghost"
      size="xs"
      color="neutral"
      @mousedown.prevent
      @click="expanded = !expanded"
    />
    <span
      v-if="groups"
      class="px-1 text-xs text-muted"
      :class="expanded ? 'ms-auto py-1' : 'order-first w-full pt-1.5'"
    >{{ groups }}</span>
    <ol
      :id="listId"
      class="min-w-0 divide-y divide-muted"
      :class="expanded ? 'max-h-[clamp(4.5rem,24vh,14rem)] w-full overflow-y-auto overscroll-contain border-t border-muted' : 'flex-1'"
    >
      <li
        v-for="(row, i) in shown"
        :key="row.key"
        v-menu="() => actions(row)"
        class="flex items-center gap-1 py-1 ps-1"
      >
        <span
          class="num me-1 shrink-0 text-xs font-medium text-muted"
          :class="{ 'w-14': expanded && steering, 'w-8': expanded && !steering }"
        >
          {{ row.queue === 'steering' ? 'Steering' : row === next && (!expanded || !together) ? 'Next' : i + 1 - steering }}
        </span>
        <div class="flex min-w-0 flex-1 items-center gap-1 @max-[15rem]:flex-col @max-[15rem]:items-start">
          <span
            :id="`${listId}-${i}`"
            class="w-full min-w-0 text-highlighted"
            :class="expanded ? 'line-clamp-2 whitespace-pre-wrap wrap-anywhere' : 'truncate'"
          >{{ typedCommand(row.text) ?? (row.text || 'Picture') }}</span>
          <UPopover v-if="row.duplicate">
            <UButton
              label="Duplicate"
              size="xs"
              variant="soft"
              color="neutral"
              class="shrink-0"
            />
            <template #content>
              <p
                tabindex="0"
                class="w-64 max-w-[calc(100vw-2rem)] p-3 text-sm"
              >
                {{ duplicateHint }}
              </p>
            </template>
          </UPopover>
        </div>
        <template v-if="!row.duplicate">
          <UButton
            class="hidden @min-[17rem]:inline-flex"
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
            class="hidden @min-[24rem]:inline-flex"
            label="Send now"
            :title="promoteHint"
            :aria-describedby="`${listId}-promote`"
            size="xs"
            variant="soft"
            :disabled="busy"
            @click="change(row, 'promote')"
          />
        </template>
        <UDropdownMenu
          :items="actions(row)"
          :content="{ align: 'end', side: 'top' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            aria-label="Queued message actions"
            :aria-describedby="`${listId}-${i}`"
            color="neutral"
            variant="ghost"
            size="xs"
          />
        </UDropdownMenu>
      </li>
    </ol>
  </section>
</template>
