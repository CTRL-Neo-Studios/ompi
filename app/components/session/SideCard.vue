<script setup lang="ts">
// A side question's answer over the composer (plans/W42-composer.md §3.7, W42.D4): asked with
// `?question` or `/btw question`, answered by omp beside the conversation and never added to it.
// It streams in here and stays until closed. Ask more starts a follow-up on its topic; Send as
// steering sends the block omp offers for the main turn; Earlier lists the questions asked before.
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'

const props = defineProps<{ session: Session }>()
const earlier = defineModel<boolean>('earlier', { default: false })
const ui = useUi()
const toast = useToast()

const btw = computed(() => props.session.btw.value)
const open = computed(() => (!!btw.value && !btw.value.closed) || earlier.value)
const running = computed(() => btw.value?.status === 'running')

const past = shallowRef<Awaited<ReturnType<Session['sideHistory']>>>()
const picked = ref<string>()
watch(earlier, async (on) => {
  picked.value = undefined
  past.value = on ? await props.session.sideHistory().catch(() => []) : undefined
}, { immediate: true })

function askMore(): void {
  earlier.value = false
  ui.composerInsert.value = { text: '? ', seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
}
const sending = ref(false)
async function steer(text: string): Promise<void> {
  const side = btw.value
  sending.value = true
  try {
    await props.session.steerFromSide(text)
    if (btw.value === side) props.session.closeSide()
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t send it', description: errorText(e), color: 'error' })
  }
  finally {
    sending.value = false
  }
}
function close(): void {
  earlier.value = false
  props.session.closeSide()
}
</script>

<template>
  <div
    v-if="open"
    class="mt-6 mb-2 rounded-lg border border-default bg-elevated/50 px-3 py-2"
  >
    <div class="mb-1 flex items-center gap-2 text-xs text-dimmed">
      <UIcon
        name="i-lucide-message-circle-question"
        class="size-3.5"
      />
      <span class="flex-1">{{ earlier ? 'Earlier side questions' : 'On the side · not in the conversation' }}</span>
      <UButton
        icon="i-lucide-x"
        size="xs"
        variant="ghost"
        color="neutral"
        aria-label="Close"
        @click="close"
      />
    </div>

    <template v-if="earlier">
      <p
        v-if="past && !past.length"
        class="text-sm text-muted"
      >
        None yet. Start one with <code>?</code> and your question.
      </p>
      <div class="max-h-60 overflow-y-auto">
        <div
          v-for="r in past"
          :key="r.id"
        >
          <button
            type="button"
            class="block w-full truncate rounded px-1 py-0.5 text-left text-sm text-highlighted hover:bg-elevated"
            :aria-expanded="picked === r.id"
            @click="picked = picked === r.id ? undefined : r.id"
          >
            {{ r.question }}
          </button>
          <div
            v-if="picked === r.id"
            class="mb-2 px-1 text-sm"
          >
            <OmpMarkdown
              :value="r.answer"
              class="text-default *:my-1.5"
            />
            <template
              v-for="(turn, i) in r.followUps"
              :key="i"
            >
              <p class="font-medium text-highlighted">
                ? {{ turn.question }}
              </p>
              <OmpMarkdown
                :value="turn.answer"
                class="text-default *:my-1.5"
              />
            </template>
          </div>
        </div>
      </div>
    </template>

    <template v-else-if="btw">
      <p class="mb-1 text-sm font-medium text-highlighted">
        ? {{ btw.question }}
      </p>
      <OmpMarkdown
        v-if="btw.answer"
        :value="btw.answer"
        class="max-h-72 overflow-y-auto text-sm text-default *:my-1.5"
      />
      <p
        v-else-if="running"
        class="text-sm text-dimmed"
      >
        Thinking…
      </p>
      <p
        v-if="btw.error"
        class="text-sm text-error"
      >
        {{ btw.error }}
      </p>
      <div class="mt-1.5 flex flex-wrap gap-1">
        <UButton
          v-if="running"
          label="Stop"
          size="xs"
          color="neutral"
          variant="outline"
          @click="close"
        />
        <template v-else>
          <UButton
            label="Ask more"
            size="xs"
            color="neutral"
            variant="outline"
            @click="askMore"
          />
          <UButton
            label="Copy"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!btw.answer"
            @click="writeText(btw.answer)"
          />
          <UButton
            v-if="btw.inject"
            label="Send as steering"
            :loading="sending"
            title="omp suggests this for the main conversation"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="steer(btw.inject)"
          />
        </template>
        <UButton
          label="Earlier"
          size="xs"
          color="neutral"
          variant="link"
          class="ms-auto"
          @click="earlier = true"
        />
      </div>
    </template>
  </div>
</template>
