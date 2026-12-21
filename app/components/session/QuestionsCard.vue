<script setup lang="ts">
// Questions from the model, in the request slot (UI-OVERHAUL §7, Island). One question at a time:
// pips jump to any question, Back and Next step through, and nothing is sent until Submit. A
// chosen option can carry a note (sent as a follow-up message; omp drops notes over RPC). A form
// with a card round shows it after the questions: No, Skip or Yes by button, arrow key or drag.
// Keys: 1–9 choose, ← → move, Enter advances, Esc cancels.
import type { FormInput, HtmlForm } from '~/utils/omp/form'
import { OTHER_LABEL, formErrors, initialInput, isArrayChoice, pick, setOther } from '~/utils/omp/form'
import type { DeckState } from '~/utils/omp/questions'
import { answeredCount, deckAnswer, deckCurrent, deckUndo, dragVerdict, isAnswered, pickedText, questionSteps } from '~/utils/omp/questions'

const props = defineProps<{ form: HtmlForm }>()
const emit = defineEmits<{ submit: [input: FormInput, notes: Record<number, string | undefined>], cancel: [], focusControl: [field?: HTMLElement] }>()

const steps = computed(() => questionSteps(props.form))
const input = ref<FormInput>(initialInput(props.form))
const notes = ref<Record<number, string | undefined>>({})
const noting = ref<Record<number, boolean>>({})
const at = ref(0)
const heading = useTemplateRef<HTMLElement>('heading')
const { height: headingHeight } = useElementSize(heading, undefined, { box: 'border-box' })
const phase = ref<'questions' | 'deck'>(steps.value.length ? 'questions' : 'deck')
const deck = ref<DeckState>({ input: input.value, history: [] })
const tried = ref(false)

watch(() => props.form, (f) => {
  input.value = initialInput(f)
  notes.value = {}
  noting.value = {}
  at.value = 0
  phase.value = questionSteps(f).length ? 'questions' : 'deck'
  deck.value = { input: input.value, history: [] }
  tried.value = false
})

const step = computed(() => steps.value[at.value])
const field = computed(() => (step.value ? props.form.fields[step.value.field] : undefined))
const last = computed(() => at.value === steps.value.length - 1)
const count = computed(() => answeredCount(props.form, input.value, steps.value))
const errors = computed(() => formErrors(props.form, input.value))
const hasDeck = computed(() => props.form.cards.length > 0)

const isOn = (o: number) => !!step.value && (input.value.checked[step.value.field]?.includes(o) ?? false)
const otherOn = computed(() => !!step.value && input.value.other[step.value.field] !== undefined)
const multi = computed(() => field.value?.kind === 'choice' && isArrayChoice(field.value))

function choose(o: number) {
  const s = step.value
  if (!s || field.value?.kind !== 'choice') return
  if (o >= field.value.options.length) {
    if (field.value.other && o === field.value.options.length) toggleOther()
    return
  }
  if (field.value.options[o]?.disabled) return
  // A second press on a picked radio clears it, as in the mockup.
  if (!multi.value && isOn(o)) input.value = { ...input.value, checked: { ...input.value.checked, [s.field]: [] } }
  else input.value = pick(props.form, input.value, s.field, o)
}
function toggleOther() {
  const s = step.value
  if (s) input.value = setOther(props.form, input.value, s.field, otherOn.value ? undefined : '')
}
const typeOther = (v: string | number) => step.value && (input.value = setOther(props.form, input.value, step.value.field, String(v ?? '')))
const typeText = (v: string | number) => step.value && (input.value = { ...input.value, text: { ...input.value.text, [step.value.field]: String(v ?? '') } })

function go(to: number) {
  if (to < 0) return
  if (to >= steps.value.length) return finishQuestions()
  at.value = to
}

function finishQuestions() {
  // First Submit with broken hints shows them on the first such question; a second sends anyway.
  if (errors.value.size > 0 && !tried.value) {
    tried.value = true
    const first = steps.value.findIndex(s => errors.value.has(s.field))
    if (first >= 0) go(first)
    return
  }
  if (hasDeck.value) {
    deck.value = { input: input.value, history: [] }
    phase.value = 'deck'
    return
  }
  emit('submit', input.value, notes.value)
}

// --- card round

const card = computed(() => deckCurrent(props.form, deck.value))
const drag = ref<{ from: number, dx: number }>()
const leaving = ref<number>()
function verdict(v: boolean | undefined) {
  if (card.value === undefined || leaving.value !== undefined) return
  leaving.value = v === true ? 1 : v === false ? -1 : 0
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  setTimeout(() => {
    leaving.value = undefined
    drag.value = undefined
    deck.value = deckAnswer(props.form, deck.value, v)
    if (deckCurrent(props.form, deck.value) === undefined) emit('submit', deck.value.input, notes.value)
  }, reduce ? 0 : 200)
}
function undo() {
  if (deck.value.history.length) deck.value = deckUndo(deck.value)
  else if (steps.value.length) phase.value = 'questions'
}
function onDown(e: PointerEvent) {
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  drag.value = { from: e.clientX, dx: 0 }
}
const onMove = (e: PointerEvent) => drag.value && (drag.value = { ...drag.value, dx: e.clientX - drag.value.from })
function onUp() {
  if (!drag.value) return
  const v = dragVerdict(drag.value.dx)
  if (v === 'back') drag.value = undefined
  else verdict(v)
}
const cardStyle = computed(() => {
  if (leaving.value !== undefined) return { transform: leaving.value ? `translateX(${leaving.value * 60}%) rotate(${leaving.value * 6}deg)` : 'translateY(-40%)', opacity: 0 }
  if (drag.value) return { transform: `translateX(${drag.value.dx}px) rotate(${drag.value.dx / 40}deg)`, transition: 'none' }
  return {}
})

// --- keys, while focus is in the card

const typing = (e: KeyboardEvent) => e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    return emit('cancel')
  }
  if (phase.value === 'deck') {
    const map: Record<string, boolean | undefined | null> = { ArrowLeft: false, ArrowRight: true, ArrowUp: undefined }
    if (e.key in map) {
      e.preventDefault()
      verdict(map[e.key] ?? undefined)
    }
    return
  }
  if (e.key === 'Enter' && !e.shiftKey && !(e.target instanceof HTMLTextAreaElement && !(isWindows ? e.ctrlKey : e.metaKey))) {
    // Enter on a focused button presses that button; anywhere else it moves on.
    if (e.target instanceof HTMLButtonElement) return
    e.preventDefault()
    return go(at.value + 1)
  }
  if (typing(e)) return
  if (/^[1-9]$/.test(e.key)) {
    e.preventDefault()
    const index = Number(e.key) - 1
    const body = heading.value?.parentElement
    const option = body?.querySelectorAll<HTMLButtonElement>('.qopt')[index]
    if (!body || !option || option.disabled) return
    choose(index)
    const row = option.getBoundingClientRect()
    const box = body.getBoundingClientRect()
    const top = body.classList.contains('pinned') ? heading.value!.getBoundingClientRect().bottom : box.top
    if (row.top < top) body.scrollTop += row.top - top
    else if (row.bottom > box.bottom - 24) body.scrollTop += row.bottom - box.bottom + 24
  }
  else if (e.key === 'ArrowLeft') go(at.value - 1)
  else if (e.key === 'ArrowRight' && !last.value) go(at.value + 1)
}

// The slot holds focus and forwards keys here (`onKey`), so they work before anything inside is focused.
defineExpose({ onKey })

const textInput = useTemplateRef<{ inputRef?: HTMLInputElement, textareaRef?: HTMLTextAreaElement }>('textInput')
const noteInput = useTemplateRef<{ inputRef?: HTMLInputElement }>('noteInput')
watch(otherOn, async (on) => {
  if (!on) return
  await nextTick()
  emit('focusControl', textInput.value?.inputRef)
})
watch([at, phase], () => nextTick(() => {
  emit('focusControl', textInput.value?.inputRef ?? textInput.value?.textareaRef ?? noteInput.value?.inputRef)
}))
async function addNote(field: number) {
  noting.value[field] = true
  await nextTick()
  emit('focusControl', noteInput.value?.inputRef)
}
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <template v-if="phase === 'questions' && step">
      <div
        v-if="steps.length > 1"
        class="qhead"
      >
        <span class="shrink-0">Question {{ at + 1 }} of {{ steps.length }}</span>
        <div
          class="pips"
          role="group"
          :aria-label="`${count} of ${steps.length} answered`"
        >
          <button
            v-for="(s, i) in steps"
            :key="s.field"
            type="button"
            class="pip"
            :class="{ now: i === at, done: i !== at && isAnswered(form, input, s.field) }"
            :aria-current="i === at ? 'step' : undefined"
            :aria-label="`Question ${i + 1}${isAnswered(form, input, s.field) ? ', answered' : ''}`"
            :title="`Question ${i + 1}`"
            @click="go(i)"
          >
            <i />
          </button>
        </div>
      </div>

      <div
        :key="at"
        v-fade-edges
        class="q overflow-y-auto"
        :class="{ pinned: headingHeight <= 54 }"
        :style="{ '--heading': `${headingHeight}px` }"
      >
        <p
          v-if="step.section"
          class="mt-1 text-xs text-muted"
        >
          {{ step.section }}
        </p>
        <FormBlocks
          v-if="step.context.length"
          :blocks="step.context"
          class="mt-1 text-sm text-muted"
        />
        <p
          ref="heading"
          class="qtext"
        >
          {{ step.question }}
          <span
            v-if="multi || field?.required"
            class="ms-1 text-xs font-normal text-muted"
          >{{ [multi && 'Select any that apply', field?.required && 'Required'].filter(Boolean).join(' · ') }}</span>
        </p>

        <template v-if="field?.kind === 'choice'">
          <div class="qopts">
            <button
              v-for="(o, j) in field.options"
              :key="j"
              type="button"
              class="qopt"
              :class="{ on: isOn(j) }"
              :disabled="o.disabled"
              :aria-pressed="isOn(j)"
              @click="choose(j)"
            >
              <kbd class="num">{{ j < 9 ? j + 1 : '' }}</kbd>
              <span class="min-w-0 flex-1">
                <FormSpans :spans="o.label" />
                <span
                  v-if="o.description"
                  class="block text-xs text-muted"
                >{{ o.description }}</span>
              </span>
              <span class="size-4 shrink-0">
                <UIcon
                  v-if="isOn(j)"
                  name="i-lucide-check"
                  class="size-4"
                />
              </span>
            </button>
            <button
              v-if="field.other"
              type="button"
              class="qopt"
              :class="{ on: otherOn }"
              :aria-pressed="otherOn"
              @click="toggleOther"
            >
              <kbd class="num">{{ field.options.length < 9 ? field.options.length + 1 : '' }}</kbd>
              <span class="flex-1">{{ OTHER_LABEL }}</span>
              <span class="size-4 shrink-0">
                <UIcon
                  v-if="otherOn"
                  name="i-lucide-check"
                  class="size-4"
                />
              </span>
            </button>
          </div>
          <UInput
            v-if="otherOn"
            ref="textInput"
            :model-value="input.other[step.field]"
            placeholder="Your answer"
            aria-label="Your answer"
            class="mb-2.5 w-full"
            @update:model-value="typeOther"
          />
          <div
            v-if="field.name && pickedText(form, input, step.field)"
            class="qnote"
          >
            <UInput
              v-if="noting[step.field] || notes[step.field]"
              ref="noteInput"
              v-model="notes[step.field]"
              :placeholder="`Note for ${pickedText(form, input, step.field)}`"
              :aria-label="`Note for ${pickedText(form, input, step.field)}`"
              size="sm"
              class="w-full"
            />
            <button
              v-else
              type="button"
              @click="addNote(step.field)"
            >
              Add a note
            </button>
          </div>
        </template>

        <template v-else-if="field?.kind === 'text'">
          <UTextarea
            v-if="field.multiline"
            ref="textInput"
            :model-value="input.text[step.field]"
            :placeholder="field.placeholder"
            :rows="Math.min(field.rows, 6)"
            autoresize
            class="mb-2.5 w-full"
            :aria-label="step.question"
            @update:model-value="typeText"
          />
          <UInput
            v-else
            ref="textInput"
            :model-value="input.text[step.field]"
            :type="['number', 'range'].includes(field.type) ? 'number' : field.type === 'date' ? 'date' : 'text'"
            :placeholder="field.placeholder"
            :min="field.min"
            :max="field.max"
            class="mb-2.5 w-full"
            :aria-label="step.question"
            @update:model-value="typeText"
          />
        </template>
      </div>
      <p
        v-if="tried && errors.get(step.field)"
        role="alert"
        class="py-1 text-xs text-warning"
      >
        {{ errors.get(step.field) }} Submit again to answer anyway.
      </p>

      <div class="qfoot">
        <UButton
          label="Cancel"
          size="sm"
          color="neutral"
          variant="ghost"
          @click="emit('cancel')"
        >
          <template #trailing>
            <kbd class="text-xs opacity-60">esc</kbd>
          </template>
        </UButton>
        <span class="flex-1" />
        <UIcon
          name="i-lucide-chevron-down"
          class="more size-4 text-muted"
          aria-hidden="true"
        />
        <UButton
          v-if="at > 0"
          label="Back"
          size="sm"
          variant="outline"
          @click="go(at - 1)"
        />
        <UButton
          :label="last ? (hasDeck ? 'Next' : 'Submit') : 'Next'"
          size="sm"
          @click="go(at + 1)"
        >
          <template #trailing>
            <kbd class="opacity-60">↵</kbd>
          </template>
        </UButton>
      </div>
    </template>

    <template v-else-if="phase === 'deck' && card !== undefined">
      <div class="qhead">
        <span>Quick round</span>
        <span class="num ms-auto">{{ card + 1 }} of {{ form.cards.length }}</span>
      </div>
      <div class="deck">
        <div
          :key="card"
          class="cardq"
          :class="{ drag: !!drag }"
          :style="cardStyle"
          @pointerdown="onDown"
          @pointermove="onMove"
          @pointerup="onUp"
          @pointercancel="drag = undefined"
        >
          <FormBlocks :blocks="form.cards[card]!.blocks" />
        </div>
      </div>
      <div class="mb-2.5 flex justify-center gap-1.5">
        <UButton
          :label="form.cards[card]!.no"
          size="sm"
          variant="outline"
          class="min-w-18 justify-center"
          @click="verdict(false)"
        >
          <template #trailing>
            <kbd class="opacity-60">←</kbd>
          </template>
        </UButton>
        <UButton
          label="Skip"
          size="sm"
          variant="outline"
          class="min-w-18 justify-center"
          @click="verdict(undefined)"
        >
          <template #trailing>
            <kbd class="opacity-60">↑</kbd>
          </template>
        </UButton>
        <UButton
          :label="form.cards[card]!.yes"
          size="sm"
          variant="outline"
          class="min-w-18 justify-center"
          @click="verdict(true)"
        >
          <template #trailing>
            <kbd class="opacity-60">→</kbd>
          </template>
        </UButton>
      </div>
      <div class="qfoot">
        <UButton
          label="Cancel"
          size="sm"
          variant="ghost"
          color="neutral"
          @click="emit('cancel')"
        >
          <template #trailing>
            <kbd class="text-xs opacity-60">esc</kbd>
          </template>
        </UButton>
        <span class="flex-1" />
        <UButton
          v-if="deck.history.length || steps.length"
          :label="deck.history.length ? 'Undo' : 'Back'"
          size="sm"
          variant="outline"
          @click="undo"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.qhead { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--ui-text-dimmed); }
.pips { display: flex; gap: 2px; overflow-x: auto; }
.pip { padding: 8px 3px; }
.pip:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: -2px; }
.pip i { display: block; width: 16px; height: 3px; border-radius: 2px; background: var(--ui-bg-accented); transition: background-color .2s ease-out, height .15s ease-out; }
.pip.done i { background: var(--ui-text-dimmed); }
.pip.now i { background: var(--ui-text-highlighted); height: 5px; }
.pip:hover i { background: var(--ui-text-muted); }
.q { max-height: 15rem; overflow-wrap: anywhere; scroll-padding-block: 8px 26px; }
.qtext { padding: 2px 2px 8px; font-size: 15px; font-weight: 600; color: var(--ui-text-highlighted); }
.q.pinned { scroll-padding-top: calc(var(--heading) + 4px); --fade-top: 0px; }
.q:focus-within { --fade-bottom: 0px; }
.q.pinned .qtext { position: sticky; top: 0; z-index: 1; background: var(--ui-bg); }
.qopts { display: flex; flex-direction: column; margin-bottom: 6px; }
.qopt { display: flex; align-items: center; gap: 8px; padding: 6px 10px; min-height: 34px; border-radius: 7px; text-align: left; }
.qopt:enabled:hover { background: var(--ui-bg-elevated); }
.qopt:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.qopt:disabled { opacity: .55; }
.qopt kbd { flex: none; width: 1.5em; font-size: 12px; color: var(--ui-text-muted); }
.qopt.on, .qopt.on:enabled:hover { color: var(--ui-text-highlighted); background: color-mix(in srgb, var(--ui-primary) 10%, var(--ui-bg)); }
.qnote { margin: -4px 0 10px; }
.qnote button { font-size: 13px; color: var(--ui-text-muted); padding: 2px 0; }
.qnote button:hover { color: var(--ui-text-highlighted); }
.qfoot { position: relative; flex: none; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; border-top: 1px solid var(--ui-border); padding-top: 10px; }
.more { display: none; position: absolute; top: -18px; left: calc(50% - 8px); pointer-events: none; }
.q[data-fade~="bottom"] ~ .qfoot .more { display: block; }
.deck { position: relative; height: 132px; margin: 6px 0 12px; }
.deck::before { content: ''; position: absolute; inset: 8px 12px -5px; border: 1px solid var(--ui-border); border-radius: 12px; }
.cardq { position: absolute; inset: 0; display: grid; place-items: center; padding: 0 24px; text-align: center; font-size: 16px; font-weight: 500; background: var(--ui-bg); border: 1px solid var(--ui-border); border-radius: 12px; cursor: grab; touch-action: none; user-select: none; animation: rise .18s var(--ease-out); transition: transform .2s var(--ease-out), opacity .2s ease-out; }
.cardq.drag { cursor: grabbing; }
@keyframes rise { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .cardq { animation: none; } }
</style>
