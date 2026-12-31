<script setup lang="ts">
// "ompi needs omp", with the way to get it (plans/W84-install-omp.md §3): on Home, in a session
// that can't start and in Settings › About, all showing the same run.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import { background, errorText, logError } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { downloaded } from '~/utils/omp/setup'
import { tilde } from '~/utils/paths'
import { isWindows } from '~/utils/platform'

const ws = useWorkspaces()
const report = useReport()
const setup = useOmpSetup()
const { state, plan, running, need } = setup

/** Who updates an old omp that can't update itself, such as Tern. */
const manager = ref<string>()
onMounted(() => {
  // Without the size the card says less; the log has why.
  background(setup.look, logError)
  background(setup.follow, logError)
})
watch(() => need.value === 'update' && ws.omp.value?.path, (old) => {
  manager.value = undefined
  if (old) void host.ompCheckUpdate().then(r => (manager.value = r.kind === 'managed' ? r.manager : undefined), (e: unknown) => logError(errorText(e)))
}, { immediate: true })

const kind = computed(() => need.value ?? 'install')
/** What the last try said; an update that failed says nothing about installing. */
const failure = computed(() => state.value.phase === 'failed' && state.value.kind === kind.value ? state.value.text : undefined)
const title = computed(() => kind.value === 'install' ? 'ompi needs omp' : `omp ${ws.omp.value?.version ?? ''} is too old`)
const arrived = computed(() => state.value.phase === 'running' ? downloaded(state.value.got, plan.value?.bytes) : undefined)
const doing = computed(() => kind.value === 'update'
  ? 'Updating omp…'
  : arrived.value?.done ? 'Checking omp…' : `Downloading omp${arrived.value?.text ? ` · ${arrived.value.text}` : '…'}`)
const command = computed(() => kind.value === 'update' ? 'omp update' : isWindows ? 'irm https://omp.sh/install.ps1 | iex' : 'curl -fsSL https://omp.sh/install | sh')

const stopping = ref(false)
async function stop() {
  stopping.value = true
  await setup.stop().finally(() => (stopping.value = false))
}

async function pick() {
  const path = await openDialog({ title: 'Choose omp', multiple: false, directory: false })
  if (typeof path !== 'string') return
  await host.ompChoose(path)
  await ws.recheck()
}
</script>

<template>
  <section
    class="omp-setup"
    aria-labelledby="omp-setup"
  >
    <h2
      id="omp-setup"
      class="text-base font-semibold text-highlighted"
    >
      {{ title }}
    </h2>
    <p class="mt-1 text-sm text-muted">
      <template v-if="kind === 'install'">
        omp is the agent ompi runs. It’s a separate, free program.
        <button
          type="button"
          class="underline underline-offset-2 hover:text-highlighted"
          @click="background(() => openUrl('https://omp.sh'), report('open omp’s page'))"
        >
          About omp
        </button>
      </template>
      <template v-else-if="manager">
        ompi needs {{ ws.omp.value?.minVersion }} or later. {{ manager }} looks after this omp, so update it there.
      </template>
      <template v-else>
        ompi needs {{ ws.omp.value?.minVersion }} or later. Open sessions keep the omp they started with.
      </template>
    </p>

    <div
      v-if="running"
      class="mt-4"
    >
      <UProgress
        :model-value="kind === 'install' && !arrived?.done ? arrived?.percent ?? null : null"
        size="sm"
        :aria-label="doing"
      />
      <div class="mt-2 flex items-center justify-between gap-3">
        <span class="text-sm text-muted tabular-nums">{{ doing }}</span>
        <UButton
          label="Stop"
          size="sm"
          color="neutral"
          variant="ghost"
          :loading="stopping"
          @click="background(stop, report('stop'))"
        />
      </div>
    </div>
    <template v-else>
      <div
        v-if="failure"
        role="alert"
        class="mt-3 text-sm"
      >
        <p class="font-medium text-error">
          {{ kind === 'install' ? 'omp couldn’t be installed.' : 'omp couldn’t be updated.' }}
        </p>
        <pre class="mt-1 max-h-32 overflow-auto text-xs whitespace-pre-wrap text-muted">{{ failure }}</pre>
        <p class="mt-2 text-muted">
          Or run this in {{ isWindows ? 'PowerShell' : 'a terminal' }}, then come back:
        </p>
        <CopyLine
          :text="command"
          class="mt-1"
        />
      </div>
      <div class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <UButton
          v-if="!manager"
          :label="failure ? 'Try again' : kind === 'install' ? 'Install omp' : 'Update omp'"
          icon="i-lucide-download"
          @click="background(() => setup.start(kind), report(`${kind} omp`))"
        />
        <UButton
          :label="kind === 'install' ? 'I have it already…' : 'Use another omp…'"
          color="neutral"
          variant="ghost"
          @click="background(pick, report('use that file'))"
        />
        <span
          v-if="kind === 'install' && plan"
          class="text-xs text-muted"
        >
          <template v-if="plan.bytes">{{ Math.round(plan.bytes / 1e6) }} MB, </template>into <span class="font-mono">{{ tilde(plan.dir, ws.home.value) }}</span>
        </span>
      </div>
    </template>
  </section>
</template>

<style scoped>
.omp-setup { border-radius: 12px; padding: 16px 18px; background: var(--ui-bg-elevated); }
</style>
