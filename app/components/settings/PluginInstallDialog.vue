<script setup lang="ts">
// The warning before a plugin is installed (plans/W22-marketplace.md §3.4): what it is and where
// it comes from, what it adds where that can be known, and what installing means. Opened through
// useOverlay(); resolves true to install. Cancel is the default, and there is no "don't ask again".
import { openUrl } from '@tauri-apps/plugin-opener'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import type { Marketplace, MarketplaceEntry, PackageInfo } from '~/utils/omp/plugins'

const props = defineProps<{
  /** An npm package, a marketplace's plugin, or an address the user typed. */
  kind: 'npm' | 'marketplace' | 'address'
  spec: string
  marketplace?: Marketplace
  entry?: MarketplaceEntry
}>()
const emit = defineEmits<{ close: [install: boolean] }>()
const report = useReport()

const info = ref<PackageInfo>()
const infoError = ref<string>()
onMounted(async () => {
  if (props.kind !== 'npm') return
  try {
    info.value = await host.pluginPackage(props.spec)
  }
  catch (e) {
    infoError.value = errorText(e)
  }
})
const parts = computed(() => (props.kind === 'npm' ? info.value?.parts : props.entry?.parts) ?? undefined)
/** What it adds, or why that isn't known: none known isn't the same as none. */
const adds = computed(() => {
  if (props.kind === 'npm' && !info.value && !infoError.value) return 'Asking npm…'
  if (!parts.value) return 'Not known until it is installed.'
  return parts.value.length ? parts.value.join(', ') : 'Nothing omp loads.'
})
const listedBy = computed(() => {
  const m = props.marketplace
  const e = props.entry
  if (!m || !e) return ''
  const files = e.from === 'here' ? 'are in that marketplace' : `are fetched from ${e.from ?? 'a source the catalog names'}`
  return `The marketplace ${m.name} (${m.sourceUri}) lists it${e.author ? `, by ${e.author}` : ''}. Its files ${files}.`
})
const name = computed(() => props.entry?.displayName ?? props.entry?.name ?? props.spec)
const kb = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} kB`)
/** The rest of the npm sentence, once npm has answered. */
const from = computed(() => {
  const i = info.value
  return i ? ` ${i.version}, published by ${i.publisher ?? 'someone npm doesn\'t name'}${i.size ? ` (${kb(i.size)})` : ''}` : ''
})
</script>

<template>
  <UModal
    :title="`Install ${name}?`"
    :close="false"
    :ui="{ footer: 'flex-row-reverse justify-start' }"
  >
    <template #body>
      <div class="flex flex-col gap-4 text-sm">
        <section>
          <div class="font-medium text-highlighted">
            Where it comes from
          </div>
          <p
            v-if="kind === 'npm'"
            class="text-muted"
          >
            The npm package <span class="font-mono">{{ spec }}</span>{{ from }}.
            <UButton
              v-if="info?.repository"
              label="Its repository"
              icon="i-lucide-external-link"
              size="xs"
              variant="link"
              class="p-0"
              @click="openUrl(info.repository).catch(report('open the repository'))"
            />
          </p>
          <p
            v-else-if="kind === 'marketplace' && marketplace && entry"
            class="text-muted"
          >
            {{ listedBy }}
          </p>
          <p
            v-else
            class="text-muted"
          >
            <span class="font-mono">{{ spec }}</span>, fetched from npm or Git as typed.
          </p>
          <p
            v-if="infoError"
            class="mt-1 text-xs text-error"
          >
            npm didn't answer: {{ infoError }}
          </p>
        </section>

        <section>
          <div class="font-medium text-highlighted">
            What it adds
          </div>
          <p class="text-muted">
            {{ adds }}
          </p>
        </section>

        <UAlert
          v-if="info?.usesPiTui"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="This package is built on pi's terminal interface"
          description="omp no longer provides it, so omp will refuse to install the package and nothing will change."
        />
        <UAlert
          v-if="entry?.claudeHooks"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="Its Claude Code hooks won't run"
          description="It keeps hooks in hooks/hooks.json, the way Claude Code does; omp doesn't read that file."
        />

        <section class="rounded-md bg-elevated p-3">
          <div class="font-medium text-highlighted">
            What installing means
          </div>
          <p class="mt-1 text-muted">
            A plugin's extensions, tools, hooks and MCP servers are programs. They run on this computer as you, can read and change your files, and see your conversations with omp. Its skills and commands are instructions omp follows. Nobody at omp or ompi has reviewed it. Installing it runs it once, to check that it loads.
          </p>
        </section>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Install"
        @click="emit('close', true)"
      />
      <UButton
        color="neutral"
        variant="ghost"
        label="Cancel"
        autofocus
        @click="emit('close', false)"
      />
    </template>
  </UModal>
</template>
