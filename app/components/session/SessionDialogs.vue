<script setup lang="ts">
// Renders omp's blocking UI requests that aren't tool approvals: the `ask` tool's form,
// choices, confirms, text inputs and editors. Timeouts are enforced here, as RPC asks.
import type { Session } from '~/composables/useSession'
import type { Dialog } from '~/utils/omp/schema'
import type { FormInput } from '~/utils/omp/form'
import type { Answer, Picks, Typed } from '~/utils/omp/requests'
import { askAnswer, askReady, cancel as cancelled, choose, confirm, dialogView, formAnswer, notesMessage, text as typedText, timeoutOf, togglePick } from '~/utils/omp/requests'
import { errorText } from '~/utils/background'

const props = defineProps<{ session: Session, dialog: Dialog }>()

const view = computed(() => dialogView(props.dialog))
const text = ref('')
const picked = ref<Picks>({})
const custom = ref<Typed>({})
let timer: ReturnType<typeof setTimeout> | undefined

watch(
  () => props.dialog,
  (d) => {
    clearTimeout(timer)
    const v = dialogView(d)
    text.value = v.kind === 'text' ? v.prefill : ''
    picked.value = {}
    custom.value = {}
    const timeout = timeoutOf(d)
    if (timeout) timer = setTimeout(() => void reply(cancelled(true), d), timeout)
  },
  { immediate: true },
)
onBeforeUnmount(() => clearTimeout(timer))

const toast = useToast()
/** Answers to a session that has gone away fail; say so rather than dropping the error. */
const reply = (answer: Answer, d: Dialog = props.dialog) =>
  props.session.answer(d, answer).catch((e: unknown) => toast.add({ title: 'Couldn\'t send the answer', description: errorText(e), color: 'error' }))

const cancel = () => reply(cancelled())
const toggle = (qid: string, label: string, multi: boolean) => (picked.value = togglePick(picked.value, qid, label, multi))
const ready = computed(() => view.value.kind !== 'questions' || askReady(view.value.questions, picked.value, custom.value))

/** The form's reply, then any notes as a steer: omp drops notes over RPC. */
async function submitForm(input: FormInput, notes: Record<number, string | undefined>) {
  if (view.value.kind !== 'form') return
  const form = view.value.form
  const sent = await props.session.answer(props.dialog, formAnswer(form, input)).then(() => true, (e: unknown) => {
    toast.add({ title: 'Couldn\'t send the answers', description: errorText(e), color: 'error' })
    return false
  })
  const message = notesMessage(form, notes)
  if (sent && message) {
    await props.session.prompt(message).catch((e: unknown) => toast.add({ title: 'Couldn\'t send your notes', description: errorText(e), color: 'error' }))
  }
}

function submitQuestions() {
  if (view.value.kind === 'questions') void reply(askAnswer(view.value.questions, picked.value, custom.value))
}
</script>

<template>
  <UCard
    class="border-warning/50 ring-1 ring-warning/40"
    :ui="{ body: 'flex flex-col gap-3' }"
  >
    <FormDialog
      v-if="view.kind === 'form'"
      :form="view.form"
      @submit="submitForm"
      @cancel="cancel"
    />

    <template v-else-if="view.kind === 'questions'">
      <div
        v-for="q in view.questions"
        :key="q.id"
        class="flex flex-col gap-2"
      >
        <p class="font-medium text-highlighted">
          {{ q.question }}
        </p>
        <div class="flex flex-wrap gap-2">
          <UButton
            v-for="o in q.options"
            :key="o.label"
            :label="o.label"
            :title="o.description"
            :variant="picked[q.id]?.includes(o.label) ? 'solid' : 'outline'"
            :color="picked[q.id]?.includes(o.label) ? 'primary' : 'neutral'"
            size="sm"
            @click="toggle(q.id, o.label, !!q.multi)"
          />
        </div>
        <UInput
          v-model="custom[q.id]"
          placeholder="Or type your own answer"
          size="sm"
        />
      </div>
      <div class="flex justify-end gap-2">
        <UButton
          label="Skip"
          color="neutral"
          variant="ghost"
          @click="cancel"
        />
        <UButton
          label="Answer"
          icon="i-lucide-send"
          :disabled="!ready"
          @click="submitQuestions"
        />
      </div>
    </template>

    <template v-else-if="view.kind === 'choice'">
      <p class="font-medium whitespace-pre-wrap text-highlighted">
        {{ view.title }}
      </p>
      <div class="flex flex-col gap-1">
        <UButton
          v-for="o in view.options"
          :key="o.value"
          :label="o.value"
          :description="o.description"
          color="neutral"
          variant="outline"
          class="justify-start"
          @click="reply(choose(o.value))"
        />
      </div>
      <div class="flex justify-end">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="cancel"
        />
      </div>
    </template>

    <template v-else-if="view.kind === 'confirm'">
      <p class="font-medium text-highlighted">
        {{ view.title }}
      </p>
      <p class="text-sm whitespace-pre-wrap text-muted">
        {{ view.message }}
      </p>
      <div class="flex justify-end gap-2">
        <UButton
          label="No"
          color="neutral"
          variant="outline"
          @click="reply(confirm(false))"
        />
        <UButton
          label="Yes"
          @click="reply(confirm(true))"
        />
      </div>
    </template>

    <template v-else>
      <p class="font-medium text-highlighted">
        {{ view.title }}
      </p>
      <UTextarea
        v-if="view.multiline"
        v-model="text"
        autoresize
        :rows="6"
        class="font-mono"
      />
      <UInput
        v-else
        v-model="text"
        :placeholder="view.placeholder"
        autofocus
        @keydown.enter="reply(typedText(text))"
      />
      <div class="flex justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="cancel"
        />
        <UButton
          label="Submit"
          @click="reply(typedText(text))"
        />
      </div>
    </template>
  </UCard>
</template>
