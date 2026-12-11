<script setup lang="ts">
// omp offers a plugin it made in Creator Mode (plans/W24-creator-mode.md §3.3): what it is, what
// it adds and where its files are, and what turning it on means. Turn it on links it into omp
// (the first time), answers omp, and loads it into this session when the turn ends; Not now
// answers that the user declined. The question is the bridge's `offer_plugin` select.
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { background, errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { OFFER_NOT_NOW, OFFER_ON, OFFER_PREFIX } from '~/utils/omp/plugins'
import { revealItem, vMenu } from '~/utils/menus'
import type { MadePlugin } from '~/utils/omp/plugins'
import { choose } from '~/utils/omp/requests'
import type { Dialog } from '~/utils/omp/schema'

const props = defineProps<{ session: Session, dialog: Extract<Dialog, { method: 'select' }> }>()
const changes = usePluginChanges()
const report = useReport()()

/** The folder the bridge put in the question's title. */
const folder = computed(() => {
  try {
    return String((JSON.parse(props.dialog.title.slice(OFFER_PREFIX.length)) as { folder?: unknown }).folder ?? '')
  }
  catch {
    return ''
  }
})
const made = ref<MadePlugin>()
const failed = ref<string>()
watch(folder, async (f) => {
  made.value = undefined
  failed.value = undefined
  try {
    made.value = await host.madeRead(f)
  }
  catch (e) {
    failed.value = errorText(e)
  }
}, { immediate: true })

const adds = computed(() => {
  const m = made.value
  if (!m) return []
  return [
    ...(m.extensions.length ? [`code omp runs (${m.extensions.join(', ')}): tools, commands, event handlers`] : []),
    ...(m.skills.length ? [`${m.skills.length === 1 ? 'a skill' : `${m.skills.length} skills`}: ${m.skills.join(', ')}`] : []),
    ...m.views.map(v => `a view in the sidebar: ${v.title}`),
  ]
})

const busy = ref(false)
async function turnOn(): Promise<void> {
  const m = made.value
  if (!m) return
  busy.value = true
  try {
    await host.madeLink(m.path)
    await props.session.answer(props.dialog, choose(OFFER_ON))
    props.session.loadPlugin(m.name)
    // Other open sessions get the restart line; the plugin's views are listed again.
    await changes.changed(true)
  }
  catch (e) {
    failed.value = errorText(e)
  }
  finally {
    busy.value = false
  }
}
function notNow(): void {
  void props.session.answer(props.dialog, choose(OFFER_NOT_NOW)).catch((e: unknown) => report(errorText(e)))
}
defineExpose({ notNow })
</script>

<template>
  <div v-menu="() => [[...made && !busy ? [{ label: 'Turn it on', onSelect: turnOn }] : [], { label: 'Not now', onSelect: notNow }], ...made ? [[revealItem(`${made.path}/package.json`)]] : []]">
    <div class="flex items-center gap-2 font-medium text-highlighted">
      <UIcon
        name="i-lucide-puzzle"
        class="size-4 text-warning"
      />
      <span>omp made {{ made ? `the plugin ${made.name}` : 'a plugin' }}<span
        v-if="made"
        class="num ms-1 font-normal text-muted"
      > {{ made.version }}</span></span>
    </div>
    <p
      v-if="made?.description"
      class="mt-1 text-sm text-muted"
    >
      {{ made.description }}
    </p>
    <ul
      v-if="adds.length"
      class="mt-2 list-disc ps-5 text-sm"
    >
      <li
        v-for="a in adds"
        :key="a"
      >
        {{ a }}
      </li>
    </ul>
    <p class="mt-2 text-sm text-muted">
      It is code that runs with your rights, in every session, until you switch it off or remove it in Settings › Plugins. This session starts again to load it.
    </p>
    <p
      v-if="failed"
      class="mt-2 text-sm text-error"
    >
      {{ failed }}
    </p>
    <div class="mt-3 flex flex-wrap items-center gap-1.5">
      <UButton
        label="Turn it on"
        size="sm"
        :loading="busy"
        :disabled="!made"
        @click="turnOn"
      />
      <UButton
        label="Not now"
        size="sm"
        variant="outline"
        @click="notNow"
      >
        <template #trailing>
          <kbd class="text-xs opacity-60">esc</kbd>
        </template>
      </UButton>
      <UButton
        v-if="made"
        :label="made.moreFiles ? `Show its ${made.files.length + made.moreFiles} files` : `Show its files (${made.files.length})`"
        icon="i-lucide-folder-search"
        size="sm"
        color="neutral"
        variant="ghost"
        :title="made.files.join('\n')"
        @click="background(() => revealItemInDir(`${made!.path}/package.json`), report)"
      />
    </div>
  </div>
</template>
