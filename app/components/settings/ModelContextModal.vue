<script setup lang="ts">
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import type { ModelOverride, ModelWindow } from '~/utils/omp/model-context'
import type { SessionState } from '~/utils/omp/schema'
import { shrinkWarning, windowDraft, windowStatus, type WindowMode } from '~/utils/model-window'

// The dialog keeps the exact route it opened with, even if the originating tab changes models.
const props = defineProps<{ provider: string, modelId: string }>()
const emit = defineEmits<{ close: [] }>()
const tabs = useTabs()
const { catalog, loading, invalidate } = useModelCatalog()
const matches = (m?: { provider: string, id: string }) => m?.provider === props.provider && m.id === props.modelId
const offline = computed(() => catalog.value?.find(matches)?.contextWindow)
const running = computed(() => tabs.running())
const affected = computed(() => running.value.filter(s => matches(s.state.value?.model)).map(s => s.state.value!))
const here = computed(() => {
  const tab = tabs.recent.value.find(t => t.kind === 'session')
  const session = tab && tabs.sessionOf(tab.id)
  const state = session?.handle.value === undefined ? undefined : session.state.value
  return matches(state?.model) ? state : undefined
})
const limit = (state: SessionState) => state.contextUsage?.contextWindow ?? state.model?.contextWindow
const tokens = (n?: number) => n ? `${n.toLocaleString()} input tokens` : 'Input limit unknown'
function describe(window: ModelWindow) {
  if (!window.maxContextWindow) return window.contextWindow ? tokens(window.contextWindow) : 'Inherit'
  return `${window.contextWindow?.toLocaleString() ?? 'Inherited'} standard · ${window.maxContextWindow.toLocaleString()} extended`
}

const profile = shallowRef<ModelOverride>()
const busy = ref<'load' | 'save'>()
const failure = ref<string>()
const saved = ref(false)
const skipped = shallowRef<number[]>([])
const modes: { value: WindowMode, label: string, description: string }[] = [
  { value: 'inherit', label: 'Inherit', description: 'Remove only the exact window fields. Matching rules still apply.' },
  { value: 'fixed', label: 'Fixed', description: 'Pin the same input limit in both modes where supported.' },
  { value: 'paired', label: 'Standard + extended', description: 'The Extended context default selects the tier on supported models.' },
]
const mode = ref<WindowMode>('inherit')
const standard = ref('')
const extended = ref('')
const draft = computed(() => profile.value && windowDraft(mode.value, standard.value, extended.value, profile.value))
const changed = computed(() => {
  const value = draft.value?.value
  const exact = profile.value?.exact
  return !!value && (value.contextWindow !== exact?.contextWindow || value.maxContextWindow !== exact?.maxContextWindow)
})
const warning = computed(() => changed.value && shrinkWarning(draft.value!.value!, profile.value!, affected.value))
const status = (state: SessionState) => profile.value && windowStatus(profile.value, limit(state), state.extendedContextEnabled, saved.value ? offline.value : undefined)
const clamped = computed(() => (here.value ? status(here.value) : profile.value && windowStatus(profile.value, offline.value)) === 'Clamped')
const reopen = computed(() => running.value.filter((s) => {
  const state = s.state.value
  return skipped.value.includes(s.handle.value!) || (state && matches(state.model) && status(state) === 'Reopen required')
}).length)

function populate(result: ModelOverride) {
  profile.value = result
  const { exact, inherited } = result
  mode.value = exact.maxContextWindow ? 'paired' : exact.contextWindow ? 'fixed' : 'inherit'
  standard.value = String(exact.contextWindow ?? inherited.contextWindow ?? '')
  extended.value = String(exact.maxContextWindow ?? inherited.maxContextWindow ?? '')
}
async function load() {
  busy.value = 'load'
  failure.value = undefined
  saved.value = false
  profile.value = undefined
  try {
    populate(await host.modelContext(props.provider, props.modelId))
  }
  catch (e) {
    failure.value = errorText(e)
  }
  finally {
    busy.value = undefined
  }
}
onMounted(load)

async function save() {
  const before = profile.value
  const value = draft.value?.value
  if (busy.value || !before || before.readOnly || !changed.value || !value) return
  busy.value = 'save'
  failure.value = undefined
  saved.value = false
  try {
    const result = await host.saveModelContext(props.provider, props.modelId, before.revision, value)
    populate(result)
    saved.value = true
    // Each running session has its own picker registry, including those using other models.
    const sessions = running.value
    const handles = sessions.map(s => s.handle.value!)
    const results = await Promise.allSettled(sessions.map(s => s.refreshModelOverrides(result.file)))
    skipped.value = handles.filter((_, i) => {
      const r = results[i]!
      return r.status === 'rejected' || !r.value
    })
    invalidate()
  }
  catch (e) {
    failure.value = errorText(e)
  }
  finally {
    busy.value = undefined
  }
}
</script>

<template>
  <UModal
    title="Context overrides"
    description="Local input budget · shared with other omp clients using this profile."
    :close="false"
    :dismissible="busy !== 'save'"
  >
    <template #body>
      <form
        id="model-context-form"
        class="space-y-4 text-sm wrap-anywhere"
        @submit.prevent="save"
      >
        <div>
          <p class="font-medium text-highlighted">
            {{ provider }} / <span class="mono">{{ modelId }}</span>
          </p>
          <p class="text-xs text-muted">
            {{ profile?.file }}
          </p>
        </div>
        <div
          class="space-y-1 text-muted"
          role="status"
        >
          <p v-if="busy === 'load'">
            Reading profile…
          </p>
          <template v-if="profile">
            <p>
              <span class="text-default">{{ saved ? 'Saved' : 'Configured input' }}:</span> {{ describe(profile.exact) }}
            </p>
            <p v-if="profile.rules.length">
              Inherited: {{ describe(profile.inherited) }} · <span class="mono">{{ profile.rules.join(' → ') }}</span>
            </p>
            <p v-if="profile.ceiling">
              Known ceiling: {{ tokens(profile.ceiling) }}
            </p>
          </template>
          <p>
            <template v-if="here">
              <span class="text-default">Effective here:</span> {{ tokens(limit(here)) }}<template v-if="here.contextUsage">
                · {{ here.contextUsage.tokens.toLocaleString() }} in use
              </template>
            </template>
            <template v-else>
              Not active here. Offline catalog: {{ loading ? 'Checking…' : tokens(offline) }}
            </template>
            <span
              v-if="clamped"
              class="text-warning"
            > · Clamped</span>
          </p>
          <p v-if="busy === 'save' && saved">
            Refreshing open sessions…
          </p>
          <p
            v-else-if="reopen"
            class="text-warning"
          >
            Reopen required · {{ reopen }} {{ reopen === 1 ? 'session has' : 'sessions have' }} not picked up this profile. No session was restarted.
          </p>
        </div>
        <UAlert
          v-if="failure"
          color="error"
          variant="subtle"
          :title="profile ? 'Couldn’t save the override' : 'Couldn’t read this profile'"
          :description="failure"
          :actions="[{ label: profile ? 'Discard edits and reload' : 'Try again', onClick: load }]"
        />
        <UAlert
          v-if="profile?.readOnly"
          color="warning"
          variant="subtle"
          title="Read only"
          :description="profile.readOnly"
        />
        <template v-else-if="profile">
          <URadioGroup
            v-model="mode"
            :items="modes"
            :disabled="!!busy"
            aria-label="Context override mode"
          />
          <div
            v-if="mode !== 'inherit'"
            class="flex flex-wrap gap-3"
          >
            <UFormField
              :label="mode === 'fixed' ? 'Fixed input tokens' : 'Standard input tokens'"
              :error="draft?.standardError"
              class="min-w-0 flex-[1_1_12rem]"
            >
              <UInput
                v-model="standard"
                inputmode="numeric"
                :disabled="!!busy"
                class="w-full"
              />
            </UFormField>
            <UFormField
              v-if="mode === 'paired'"
              label="Extended input tokens"
              :error="draft?.extendedError"
              class="min-w-0 flex-[1_1_12rem]"
            >
              <UInput
                v-model="extended"
                inputmode="numeric"
                :disabled="!!busy"
                class="w-full"
              />
            </UFormField>
          </div>
          <p class="text-xs text-muted">
            Larger requests may cost more. <template v-if="!profile.ceiling">
              The server limit is unverified.
            </template>A local budget cannot raise the provider’s limit or prevent earlier compaction.
          </p>
          <UAlert
            v-if="warning"
            color="warning"
            variant="subtle"
            title="This conversation may not fit"
            :description="warning"
          />
        </template>
      </form>
    </template>
    <template #footer>
      <UButton
        color="neutral"
        variant="ghost"
        :label="profile && !profile.readOnly && (changed || !draft?.value) ? 'Cancel' : 'Done'"
        :disabled="busy === 'save'"
        @click="emit('close')"
      />
      <UButton
        v-if="profile && !profile.readOnly"
        type="submit"
        form="model-context-form"
        :label="mode === 'inherit' ? 'Reset to inherited' : 'Save'"
        :loading="busy === 'save'"
        :disabled="!!busy || !changed"
      />
    </template>
  </UModal>
</template>
