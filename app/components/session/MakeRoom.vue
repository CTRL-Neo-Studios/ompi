<script setup lang="ts">
// Making room in the context (plans/W82-keys-and-context.md §4), in a popover: from Session ›
// Context, and from the live line's context part.
import type { Session } from '~/composables/useSession'
import { roomDrops, roomMethods } from '~/utils/omp/room'
import { errorText } from '~/utils/background'
import { openView } from '~/composables/useUi'

/** `drop`: opened to drop this. */
const props = defineProps<{ session: Session, fromLine?: boolean, drop?: string }>()
const emit = defineEmits<{ close: [] }>()
const toast = useToast()

// USelect has no empty value.
const AUTO = 'automatic'
const methods = computed(() => [{ value: AUTO, label: 'Automatic', description: 'The first that works, in the order set in Settings.', note: true }, ...roomMethods(props.session.commands.value)])
const drops = computed(() => roomDrops(props.session.commands.value))
const how = ref<'summary' | 'drop'>(drops.value.some(d => d.value === props.drop) ? 'drop' : 'summary')
const method = ref(AUTO)
const keep = ref('')
const what = ref(props.drop)
watchEffect(() => (what.value ??= drops.value[0]?.value))
const picked = computed(() => methods.value.find(m => m.value === method.value))
const dropped = computed(() => drops.value.find(d => d.value === what.value))
const wait = computed(() => !props.session.roomFree.value)

// How much tool output there is, not what a drop frees: that can be more, with the thinking around
// it, or less (plans/W83-what-fills-the-context.md §10). Thinking and pictures have no figure that holds.
const output = ref<number>()
watch([() => props.session.figures.value, how, what], async ([f, mode, choice], _, cleanup) => {
  output.value = undefined
  if (!f?.available || mode !== 'drop' || choice !== 'elide') return
  let stale = false
  cleanup(() => {
    stale = true
  })
  const result = await f.output().catch(() => undefined)
  if (!stale) output.value = result
}, { immediate: true })
const tokens = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 0 })
const dropHelp = computed(() => (what.value === 'elide' && output.value ? `${dropped.value?.description} Tool output is about ${tokens.format(output.value).toLowerCase()} tokens now.` : dropped.value?.description))

async function go() {
  const room = how.value === 'drop' && what.value
    ? { how: 'drop' as const, what: what.value }
    : { how: 'summary' as const, ...(method.value !== AUTO && { method: method.value }), ...(picked.value?.note && { keep: keep.value }) }
  emit('close')
  try {
    await props.session.makeRoom(room)
  }
  catch (e) {
    toast.add({ title: 'Couldn’t make room', description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <form
    class="flex w-80 max-w-[90vw] flex-col gap-3 p-3 text-sm"
    aria-label="Make room in the context"
    @submit.prevent="go"
  >
    <URadioGroup
      v-if="drops.length"
      v-model="how"
      :items="[{ value: 'summary', label: 'Summarise older messages' }, { value: 'drop', label: 'Drop without summarising' }]"
      size="sm"
      aria-label="How to make room"
    />
    <template v-if="how === 'summary'">
      <UFormField
        label="Method"
        size="sm"
        :help="picked?.description"
      >
        <USelect
          v-model="method"
          :items="methods"
          class="w-full"
          :ui="{ content: 'w-80', itemDescription: 'whitespace-normal' }"
        />
      </UFormField>
      <UFormField
        label="What to keep"
        hint="Optional"
        size="sm"
        :help="picked?.note ? undefined : 'This method doesn’t take a note.'"
      >
        <UInput
          v-model="keep"
          class="w-full"
          :disabled="!picked?.note"
        />
      </UFormField>
    </template>
    <UFormField
      v-else
      label="What to drop"
      size="sm"
      :help="dropHelp"
    >
      <USelect
        v-model="what"
        :items="drops.map(d => ({ value: d.value, label: d.label }))"
        class="w-full"
      />
    </UFormField>
    <p
      v-if="how === 'drop'"
      class="text-xs text-muted"
    >
      The conversation still shows it; the model no longer sees it.
    </p>
    <div class="flex items-center gap-2">
      <UButton
        type="submit"
        size="sm"
        :label="wait ? 'Make room after this turn' : 'Make room'"
        :disabled="session.handle.value === undefined"
      />
      <UButton
        v-if="fromLine"
        type="button"
        size="sm"
        variant="link"
        color="neutral"
        label="What fills it"
        class="ms-auto"
        @click="emit('close'); openView('overview')"
      />
    </div>
  </form>
</template>
