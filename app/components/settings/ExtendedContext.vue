<script setup lang="ts">
import type { Model } from '~/utils/omp/schema'
import type { OmpConfigEntry } from '~/utils/omp/types'
import { errorText } from '~/utils/background'
import { contextStatus } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'

const entry = defineModel<OmpConfigEntry>()
const tabs = useTabs()
const catalog = useState<Model[] | undefined>('omp-models-offline', () => undefined)
const revision = useState('omp-model-revision', () => 0)
const saved = computed(() => entry.value?.type === 'boolean' && typeof entry.value.value === 'boolean' ? entry.value.value : undefined)
// Settings is a separate tab. Show the session the user came from, not the first process started.
const session = computed(() => {
  const tab = tabs.recent.value.find(t => t.kind === 'session')
  return tab && tabs.sessionOf(tab.id)
})
const live = computed(() => session.value?.handle.value === undefined ? undefined : session.value.state.value)
const previous = shallowRef<typeof live.value>()
const status = computed(() => contextStatus(saved.value, live.value, previous.value))
watch(() => session.value?.handle.value, () => {
  previous.value = undefined
})

const busy = ref(false)
const failure = ref<{ message: string, next: boolean | 'reset' }>()
const refreshError = ref<string>()
const confirm = ref<false | 'reset'>()
const usage = computed(() => Math.max(0, ...tabs.running().map(s => s.state.value?.contextUsage?.tokens ?? 0)))

async function refresh(expected?: boolean) {
  refreshError.value = undefined
  busy.value = true
  try {
    const results = await Promise.allSettled(tabs.running().map(s => s.refreshContext(expected)))
    const failed = results.find(r => r.status === 'rejected')
    if (failed) refreshError.value = `Couldn't refresh all sessions: ${errorText(failed.reason)}`
    // Only mounted pickers need a ranked page. Others fetch on opening.
    catalog.value = undefined
    revision.value++
  }
  finally {
    busy.value = false
  }
}

async function change(next: boolean | 'reset', confirmed = false) {
  if (busy.value || saved.value === undefined) return
  // omp doesn't report the alternative window, so warn before any possible reduction.
  if (!confirmed && next !== true && saved.value && tabs.running().length) {
    confirm.value = next
    return
  }
  confirm.value = undefined
  busy.value = true
  failure.value = undefined
  const before = live.value
  try {
    const result = next === 'reset' ? await host.ompConfigReset('extendedContext') : await host.ompConfigSet('extendedContext', String(next))
    if (typeof result.value !== 'boolean') throw new Error('omp did not return the saved default.')
    previous.value = before
    entry.value = result
    await refresh(result.value)
  }
  catch (e) {
    const message = errorText(e)
    failure.value = { message: /^error: (.+)$/im.exec(message)?.[1] ?? message, next }
    busy.value = false
  }
}
</script>

<template>
  <div
    id="setting-extended-context"
    tabindex="-1"
    class="scroll-m-5"
  >
    <SettingRow
      label="Extended context"
      :description="saved === undefined ? 'This version of omp does not offer this setting.' : 'omp default · all supported models, including in other clients. Larger requests may cost more. Off restores standard policy.'"
    >
      <template v-if="saved !== undefined">
        <UButton
          label="Default"
          size="sm"
          color="neutral"
          variant="ghost"
          :disabled="busy"
          @click="change('reset')"
        />
        <USwitch
          :model-value="saved"
          aria-label="Extended context"
          :loading="busy"
          :disabled="busy"
          @update:model-value="change"
        />
      </template>
    </SettingRow>
    <div
      v-if="saved !== undefined"
      class="space-y-2 pb-3"
    >
      <div
        class="flex items-center justify-between gap-2 text-sm text-muted"
        role="status"
      >
        <p class="min-w-0 wrap-anywhere">
          Saved default: {{ saved ? 'On' : 'Off' }}. {{ status }}
        </p>
        <UButton
          v-if="live"
          label="Refresh"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="busy"
          @click="refresh()"
        />
      </div>
      <UAlert
        v-if="confirm !== undefined"
        color="warning"
        variant="subtle"
        title="Return to standard context?"
        :description="`A smaller window may not fit an open conversation${usage ? ` (up to ${usage.toLocaleString()} tokens in use)` : ''}. omp may compact sooner.`"
        :actions="[{ label: 'Cancel', color: 'neutral', onClick: () => confirm = undefined }, { label: 'Continue', color: 'warning', onClick: () => change(confirm!, true) }]"
      />
      <UAlert
        v-if="failure"
        color="error"
        variant="subtle"
        title="Couldn’t save extended context"
        :description="failure.message"
        :actions="[{ label: 'Try again', onClick: () => change(failure!.next) }]"
      />
      <UAlert
        v-else-if="refreshError"
        color="error"
        variant="subtle"
        title="Check the session limit again"
        :description="refreshError"
      />
    </div>
  </div>
</template>
