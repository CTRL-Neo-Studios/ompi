<script setup lang="ts">
// The `ask` tool's form (omp 19 `form` dialog), drawn from the parsed model in utils/omp/form.
// The form's rules (required, min/max, pattern) are hints in omp: broken answers are flagged
// here and to the model, never blocked. Notes go to the model as a steer after the reply.
import type { ChoiceField, FormField, FormInput, HtmlForm } from '~/utils/omp/form'
import { OTHER_LABEL, formErrors, initialInput, isArrayChoice, pick, setOther, spansText } from '~/utils/omp/form'

const props = defineProps<{ form: HtmlForm }>()
const emit = defineEmits<{
  submit: [input: FormInput, notes: Record<number, string | undefined>]
  cancel: []
}>()

const input = ref<FormInput>(initialInput(props.form))
const notes = ref<Record<number, string | undefined>>({})
const tried = ref(false)
watch(() => props.form, (f) => {
  input.value = initialInput(f)
  notes.value = {}
  tried.value = false
})

const errors = computed(() => formErrors(props.form, input.value))
const indexOf = (f: FormField) => props.form.fields.indexOf(f)
const isChecked = (i: number, o: number) => input.value.checked[i]?.includes(o) ?? false
const otherOn = (i: number) => input.value.other[i] !== undefined
const choose = (i: number, o: number) => (input.value = pick(props.form, input.value, i, o))
const toggleOther = (i: number) => (input.value = setOther(props.form, input.value, i, otherOn(i) ? undefined : ''))
const typeOther = (i: number, text: string) => (input.value = setOther(props.form, input.value, i, text))
const multi = (f: ChoiceField) => f.multi

function selectItems(f: ChoiceField) {
  return f.options.map((o, j) => ({ label: spansText(o.label), value: j, disabled: o.disabled }))
}
function selected(i: number, f: ChoiceField): number | number[] | undefined {
  const c = input.value.checked[i] ?? []
  return isArrayChoice(f) ? c : c[0]
}
function select(i: number, v: number | number[]) {
  input.value = { ...input.value, checked: { ...input.value.checked, [i]: Array.isArray(v) ? v : [v] } }
}
function setText(i: number, v: string | number) {
  input.value = { ...input.value, text: { ...input.value.text, [i]: String(v ?? '') } }
}
function setCard(i: number, v: boolean | undefined) {
  input.value = { ...input.value, cards: { ...input.value.cards, [i]: v } }
}

const noting = ref<Record<number, boolean>>({})

function submit() {
  // First press with broken hints shows them; a second press sends anyway.
  if (errors.value.size > 0 && !tried.value) {
    tried.value = true
    return
  }
  emit('submit', input.value, notes.value)
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <section
      v-for="(section, s) in form.sections"
      :key="s"
      class="flex flex-col gap-2"
    >
      <p
        v-if="section.title.length"
        class="font-medium text-highlighted"
      >
        <FormSpans :spans="section.title" />
      </p>
      <template
        v-for="(block, b) in section.blocks"
        :key="b"
      >
        <FormBlocks
          v-if="block.kind !== 'field'"
          :blocks="[block]"
        />
        <div
          v-else
          class="flex flex-col gap-1.5"
        >
          <template v-if="block.field.kind === 'choice' && !block.field.select">
            <p
              v-if="block.field.label.length"
              class="text-sm text-highlighted"
            >
              <FormSpans :spans="block.field.label" />
            </p>
            <button
              v-for="(o, j) in block.field.options"
              :key="j"
              type="button"
              :disabled="o.disabled"
              class="flex items-start gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-elevated disabled:opacity-50"
              :class="isChecked(indexOf(block.field), j) ? 'bg-elevated text-highlighted' : 'text-default'"
              @click="choose(indexOf(block.field), j)"
            >
              <UIcon
                :name="multi(block.field)
                  ? (isChecked(indexOf(block.field), j) ? 'i-lucide-square-check' : 'i-lucide-square')
                  : (isChecked(indexOf(block.field), j) ? 'i-lucide-circle-dot' : 'i-lucide-circle')"
                class="mt-0.5 size-4 shrink-0"
              />
              <FormSpans :spans="o.label" />
            </button>
            <div
              v-if="block.field.other"
              class="flex items-center gap-2"
            >
              <button
                type="button"
                class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-elevated"
                :class="otherOn(indexOf(block.field)) ? 'text-highlighted' : 'text-muted'"
                @click="toggleOther(indexOf(block.field))"
              >
                <UIcon
                  :name="multi(block.field)
                    ? (otherOn(indexOf(block.field)) ? 'i-lucide-square-check' : 'i-lucide-square')
                    : (otherOn(indexOf(block.field)) ? 'i-lucide-circle-dot' : 'i-lucide-circle')"
                  class="size-4 shrink-0"
                />
                {{ OTHER_LABEL }}
              </button>
              <UInput
                v-if="otherOn(indexOf(block.field))"
                :model-value="input.other[indexOf(block.field)]"
                placeholder="Your answer"
                size="sm"
                class="flex-1"
                autofocus
                @update:model-value="typeOther(indexOf(block.field), String($event ?? ''))"
              />
            </div>
          </template>

          <UFormField
            v-else-if="block.field.kind === 'choice'"
            :label="spansText(block.field.label) || undefined"
          >
            <USelect
              :items="selectItems(block.field)"
              :model-value="selected(indexOf(block.field), block.field)"
              :multiple="isArrayChoice(block.field)"
              class="w-full"
              @update:model-value="select(indexOf(block.field), $event as number | number[])"
            />
          </UFormField>

          <UFormField
            v-else
            :label="spansText(block.field.label) || undefined"
          >
            <UTextarea
              v-if="block.field.multiline"
              :model-value="input.text[indexOf(block.field)]"
              :placeholder="block.field.placeholder"
              :rows="block.field.rows"
              autoresize
              class="w-full"
              @update:model-value="setText(indexOf(block.field), $event)"
            />
            <UInput
              v-else
              :model-value="input.text[indexOf(block.field)]"
              :type="['number', 'range'].includes(block.field.type) ? 'number' : block.field.type === 'date' ? 'date' : 'text'"
              :placeholder="block.field.placeholder"
              :min="block.field.min"
              :max="block.field.max"
              class="w-full"
              @update:model-value="setText(indexOf(block.field), $event)"
            />
          </UFormField>

          <p
            v-if="tried && errors.get(indexOf(block.field))"
            class="text-xs text-warning"
          >
            {{ errors.get(indexOf(block.field)) }}
          </p>

          <template v-if="block.field.name">
            <UInput
              v-if="noting[indexOf(block.field)]"
              v-model="notes[indexOf(block.field)]"
              placeholder="Note for omp about this answer"
              size="xs"
              icon="i-lucide-sticky-note"
            />
            <button
              v-else
              type="button"
              class="self-start text-xs text-dimmed hover:text-muted"
              @click="noting[indexOf(block.field)] = true"
            >
              Add a note
            </button>
          </template>
        </div>
      </template>
    </section>

    <div
      v-for="(card, c) in form.cards"
      :key="`card-${c}`"
      class="flex flex-col gap-2 rounded-md border border-default p-3"
    >
      <FormBlocks :blocks="card.blocks" />
      <div class="flex gap-2">
        <UButton
          :label="card.no"
          size="sm"
          :variant="input.cards[c] === false ? 'solid' : 'outline'"
          color="neutral"
          icon="i-lucide-x"
          @click="setCard(c, input.cards[c] === false ? undefined : false)"
        />
        <UButton
          :label="card.yes"
          size="sm"
          :variant="input.cards[c] === true ? 'solid' : 'outline'"
          :color="input.cards[c] === true ? 'primary' : 'neutral'"
          icon="i-lucide-check"
          @click="setCard(c, input.cards[c] === true ? undefined : true)"
        />
      </div>
    </div>

    <p
      v-if="tried && errors.size > 0"
      class="text-xs text-warning"
    >
      Some answers don't meet the form's hints. Send again to answer anyway; omp will point it out to the model.
    </p>
    <div class="flex justify-end gap-2">
      <UButton
        label="Skip"
        color="neutral"
        variant="ghost"
        @click="emit('cancel')"
      />
      <UButton
        label="Send answers"
        icon="i-lucide-send"
        @click="submit"
      />
    </div>
  </div>
</template>
