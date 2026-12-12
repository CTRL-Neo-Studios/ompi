<script setup lang="ts">
// A turn that stopped on a usage limit (plans/W44-watching.md §3.10, W44.D3): when it resets,
// counting down, and what to do meanwhile: another model, the same message sent at the reset
// (W42's Send later), a saved reset spent, or the usage itself.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { spanText } from '~/utils/omp/modes'

const props = defineProps<{ session: Session, error: string }>()
const ui = useUi()
const toast = useToast()
const now = useNow({ interval: 30_000 })
const at = ref<number>()
watch(() => props.session.handle.value, async (h) => {
  if (h !== undefined) at.value = await props.session.usageResetAt().catch(() => undefined)
}, { immediate: true })
const left = computed(() => (at.value === undefined ? undefined : Math.max(0, at.value - now.value.getTime())))
/** Claude and Codex accounts keep resets omp can spend (`/usage reset`).
 *  shortcut: offered by provider; ask `/usage reset` for the count if it misleads. */
const provider = computed(() => props.session.state.value?.model?.provider)
const resets = computed(() => provider.value === 'anthropic' || provider.value === 'openai-codex')

async function run(what: string, fn: () => Promise<void>, done?: string): Promise<void> {
  try {
    await fn()
    if (done) toast.add({ title: done })
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <div class="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm">
    <p class="font-medium text-warning">
      Usage limit reached{{ left === undefined ? '' : left === 0 ? ' · it should have reset' : ` · resets in ${spanText(left / 1000)}` }}
    </p>
    <p class="text-xs text-muted">
      {{ error }}
    </p>
    <div class="flex flex-wrap items-center gap-1.5">
      <UButton
        label="Switch model"
        size="xs"
        color="neutral"
        variant="outline"
        @click="ui.modelPickerRequest.value++"
      />
      <UButton
        v-if="session.caps.value.schedule"
        label="Send when it resets"
        size="xs"
        color="neutral"
        variant="outline"
        @click="run('schedule it', () => session.scheduleSend('/retry', 'reset'), 'It tries again when the limit resets')"
      />
      <UButton
        v-if="resets"
        label="Spend a saved reset"
        size="xs"
        color="neutral"
        variant="outline"
        @click="run('spend a reset', () => session.prompt(`/usage reset ${provider}/active`))"
      />
      <UButton
        label="Usage"
        size="xs"
        color="neutral"
        variant="link"
        @click="ui.usageOpen.value = true"
      />
    </div>
  </div>
</template>
