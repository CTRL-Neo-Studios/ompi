<script setup lang="ts">
// A palette of one's own, edited (plans/W31-palettes.md §3.5): its name, light or dark, the nine
// colours, and its code theme. While open it stands in for the stored palette (`usePalettes`
// `preview`), so when it is the one in use the app follows each change. Nothing is kept until
// Save; Cancel puts the stored one back.
import { errorText } from '~/utils/background'
import { CODE_THEMES, COLOUR_FIELDS, accentColour, contrast, defaultCode, isHex } from '~/utils/palettes'
import type { ColourKey, Palette } from '~/utils/palettes'

const props = defineProps<{ palette: Palette }>()
const emit = defineEmits<{ close: [] }>()
const palettes = usePalettes()
const toast = useToast()

const draft = ref<Palette>(structuredClone(toRaw(props.palette)))
palettes.preview.value = draft.value
onBeforeUnmount(() => (palettes.preview.value = undefined))

/** The worked-out colours a duplicate brought along go once one of the nine changes: from then
 *  they are worked out from what is shown here. */
function set(key: ColourKey, value: string) {
  if (!isHex(value)) return
  draft.value.colors = { ...Object.fromEntries(COLOUR_FIELDS.map(f => [f.key, draft.value.colors[f.key]])), [key]: value } as Palette['colors']
}
const shown = (key: ColourKey) => (key === 'accent' ? accentColour(draft.value) : draft.value.colors[key])
/** The system picker takes six-digit colours only. */
const six = (c: string) => (/^#[\da-f]{6}/i.test(c) ? c.slice(0, 7) : /^#[\da-f]{3}$/i.test(c) ? `#${[...c.slice(1)].map(x => x + x).join('')}` : '#808080')

const codeItems = computed(() => [
  { label: `ompi's own (${defaultCode(draft.value.dark)})`, value: 'auto' },
  ...CODE_THEMES.map(t => ({ label: t, value: t })),
])
const code = computed({
  get: () => draft.value.code ?? 'auto',
  set: (v: string) => (draft.value.code = v === 'auto' ? undefined : v as Palette['code']),
})

/** Text that reads badly is said, never refused (W31.D9). */
const notes = computed(() => {
  const c = draft.value.colors
  return (['text', 'muted'] as const).flatMap(fg => (['panel', 'ground'] as const).flatMap((bg) => {
    const r = contrast(c[fg], c[bg])
    return r < 4.5 ? [`${fg === 'text' ? 'Text' : 'Muted text'} on the ${bg} is ${r.toFixed(1)}:1; under 4.5:1 is hard to read.`] : []
  }))
})

async function save() {
  try {
    await palettes.save({ ...toRaw(draft.value), name: draft.value.name.trim() })
    emit('close')
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t save the palette', description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <form
    class="editor"
    @submit.prevent="save"
  >
    <div class="flex items-center gap-3">
      <UInput
        v-model="draft.name"
        placeholder="Name"
        aria-label="Palette name"
        maxlength="60"
        class="flex-1"
        autofocus
      />
      <USwitch
        v-model="draft.dark"
        label="Dark"
      />
    </div>
    <div class="flex flex-col gap-2">
      <div
        v-for="f in COLOUR_FIELDS"
        :key="f.key"
        class="flex items-center gap-2"
      >
        <label
          class="swatch"
          :style="{ background: shown(f.key) }"
          :title="`Pick the ${f.label.toLowerCase()} colour`"
        >
          <input
            type="color"
            class="sr-only"
            :value="six(shown(f.key))"
            @input="set(f.key, ($event.target as HTMLInputElement).value)"
          >
        </label>
        <div class="min-w-0 flex-1">
          <div class="text-sm text-highlighted">
            {{ f.label }}
          </div>
          <div class="truncate text-xs text-dimmed">
            {{ f.hint }}
          </div>
        </div>
        <UInput
          :model-value="draft.colors[f.key]"
          :aria-label="`Hex for ${f.label.toLowerCase()}`"
          size="sm"
          class="w-28 font-mono"
          @update:model-value="set(f.key, String($event))"
        />
      </div>
    </div>
    <div class="flex items-center gap-3">
      <span class="text-sm text-highlighted">Code</span>
      <USelect
        v-model="code"
        :items="codeItems"
        size="sm"
        class="w-64"
        aria-label="Code theme"
      />
    </div>
    <p
      v-for="n in notes"
      :key="n"
      class="flex items-center gap-1.5 text-sm text-warning"
    >
      <UIcon
        name="i-lucide-triangle-alert"
        class="size-3.5 shrink-0"
      />
      {{ n }}
    </p>
    <div class="flex justify-end gap-2">
      <UButton
        label="Cancel"
        color="neutral"
        variant="ghost"
        @click="emit('close')"
      />
      <UButton
        type="submit"
        label="Save"
        :disabled="!draft.name.trim()"
      />
    </div>
  </form>
</template>

<style scoped>
.editor { display: flex; flex-direction: column; gap: 14px; padding: 14px; border-radius: 10px; box-shadow: 0 0 0 1px var(--ui-border-accented); }
.swatch { flex: none; width: 24px; height: 24px; border-radius: 6px; box-shadow: inset 0 0 0 1px var(--ui-border-accented); cursor: pointer; }
.swatch:focus-within { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
</style>
