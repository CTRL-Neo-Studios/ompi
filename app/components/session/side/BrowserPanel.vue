<script setup lang="ts">
// omp's browser for this session: the tabs it manages now, the pages the agent visited, the
// newest screenshot, and a switch to show the browser in a real window.
import type { BrowserTab, Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ reveal: [entryId: string] }>()
const toast = useToast()

const tabs = ref<BrowserTab[]>([])
const loading = ref(false)
const error = ref('')

async function load(): Promise<void> {
  if (!props.session.caps.value.browser || props.session.handle.value === undefined) return
  loading.value = true
  try {
    tabs.value = await props.session.browserTabs()
    error.value = ''
  }
  catch (e) {
    error.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
watch([() => props.session.settled.value, () => props.session.caps.value.browser], () => void load(), { immediate: true })

const activity = computed(() => props.session.browser.value)

async function show(visible: boolean): Promise<void> {
  try {
    await props.session.showBrowser(visible)
    toast.add({ title: visible ? 'The browser will open in a window' : 'The browser will run headless', description: 'This is omp\'s browser setting, so it applies to its other sessions too.', icon: 'i-lucide-app-window', color: 'neutral' })
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t switch the browser', description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 text-xs">
    <section class="flex flex-col gap-1">
      <div class="flex items-center justify-between">
        <p class="text-sm font-medium text-highlighted">
          Open tabs
        </p>
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Reload tabs"
          :loading="loading"
          :disabled="!session.caps.value.browser"
          @click="load"
        />
      </div>
      <p
        v-if="!session.caps.value.browser"
        class="text-muted"
      >
        This omp version doesn't let ompi list its browser tabs.
      </p>
      <p
        v-else-if="error"
        class="text-error"
      >
        {{ error }}
      </p>
      <p
        v-else-if="!tabs.length"
        class="text-muted"
      >
        No tabs open. omp closes idle tabs after a while.
      </p>
      <div
        v-for="t in tabs"
        :key="t.name"
        class="flex flex-col rounded-md border border-default px-2 py-1.5"
      >
        <span class="truncate font-medium text-highlighted">{{ t.title || t.name }}</span>
        <span class="truncate text-muted">{{ t.url }}</span>
        <span class="text-dimmed">{{ t.name }} · {{ t.kind }}</span>
      </div>
    </section>

    <section
      v-if="activity.screenshot"
      class="flex flex-col gap-1"
    >
      <p class="text-sm font-medium text-highlighted">
        Last screenshot
      </p>
      <button
        type="button"
        class="overflow-hidden rounded-md border border-default"
        title="Show the message that took it"
        @click="emit('reveal', activity.screenshot.entryId)"
      >
        <img
          :src="`data:${activity.screenshot.image.mimeType};base64,${activity.screenshot.image.data}`"
          alt="The browser's last screenshot"
          class="w-full"
        >
      </button>
    </section>

    <section
      v-if="activity.urls.length"
      class="flex flex-col gap-1"
    >
      <p class="text-sm font-medium text-highlighted">
        Visited
      </p>
      <span
        v-for="u in activity.urls"
        :key="u"
        class="truncate text-muted"
        :title="u"
      >{{ u }}</span>
    </section>

    <section class="flex gap-2 border-t border-default pt-3">
      <UButton
        label="Show in a window"
        icon="i-lucide-app-window"
        size="sm"
        color="neutral"
        variant="outline"
        :disabled="session.handle.value === undefined"
        @click="show(true)"
      />
      <UButton
        label="Run headless"
        size="sm"
        color="neutral"
        variant="ghost"
        :disabled="session.handle.value === undefined"
        @click="show(false)"
      />
    </section>
  </div>
</template>
