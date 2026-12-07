<script setup lang="ts">
// omp's browser for this session: the tabs it manages now, the pages the agent visited, the
// newest screenshot, and a switch to show the browser in a real window.
import type { BrowserTab, Session } from '~/composables/useSession'
import { openUrl } from '@tauri-apps/plugin-opener'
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
/** The page omp looked at last: the newest tab, else the newest page it visited. */
const current = computed(() => tabs.value.at(-1)?.url ?? activity.value.urls.at(-1))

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
  <!-- The browser omp is driving (UI-OVERHAUL §7, §8; plans/W13 O3): the newest screenshot, which
       opens full-window, every tab omp has open with its title and address, and a switch to show
       the browser in a window. A screenshot per tab isn't available to ompi (plans/W13 §6). -->
  <div class="side-pane">
    <div class="shot">
      <div class="url">
        <UIcon
          name="i-lucide-globe"
          class="size-3.5 shrink-0"
        />
        <span :title="current">{{ current ?? 'No page yet' }}</span>
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="ghost"
          class="ms-auto -me-1"
          aria-label="Reload tabs"
          :loading="loading"
          :disabled="!session.caps.value.browser"
          @click="load"
        />
      </div>
      <ProseImg
        v-if="activity.screenshot"
        :src="`data:${activity.screenshot.image.mimeType};base64,${activity.screenshot.image.data}`"
        alt="The browser's newest screenshot"
        class="block w-full rounded-none"
        tabindex="0"
        @keydown.enter.prevent="($event.target as HTMLElement).click()"
      />
      <p
        v-else
        class="side-note grid aspect-[16/10] place-items-center px-4 text-center"
      >
        No screenshot in this session yet.
      </p>
    </div>
    <button
      v-if="activity.screenshot"
      type="button"
      class="side-note -mt-2 flex items-center gap-1 self-start hover:text-highlighted"
      @click="emit('reveal', activity.screenshot.entryId)"
    >
      The newest of any tab. Show where it was taken<UIcon
        name="i-lucide-chevron-right"
        class="size-3.5"
      />
    </button>

    <div class="flex flex-col">
      <div class="kv">
        <span>Driven by omp</span>
        <span
          v-if="session.caps.value.browser"
          class="num"
        >{{ tabs.length }} tab{{ tabs.length === 1 ? '' : 's' }}</span>
      </div>
      <p
        v-if="!session.caps.value.browser"
        class="side-note"
      >
        This omp version doesn't let ompi list its browser tabs.
      </p>
      <p
        v-else-if="error"
        class="text-xs text-error"
      >
        {{ error }}
      </p>
      <button
        v-for="t in tabs"
        :key="t.name"
        type="button"
        class="-mx-2 flex flex-col rounded-md px-2 py-1 text-left text-[13px] hover:bg-elevated"
        :title="`Open ${t.url} in your browser`"
        @click="openUrl(t.url).catch(() => undefined)"
      >
        <span class="flex items-center gap-1.5 truncate text-highlighted">
          <span class="truncate">{{ t.title || t.name }}</span>
          <UBadge
            v-if="t.url === current"
            label="Last opened"
            size="sm"
            color="neutral"
            variant="subtle"
          />
        </span>
        <span class="truncate text-xs text-dimmed">{{ t.url }}</span>
      </button>
    </div>

    <div class="flex flex-wrap gap-1.5">
      <UButton
        label="Open in a window"
        size="sm"
        variant="outline"
        :disabled="session.handle.value === undefined"
        @click="show(true)"
      />
      <UButton
        label="Run headless"
        size="sm"
        variant="ghost"
        :disabled="session.handle.value === undefined"
        @click="show(false)"
      />
    </div>

    <details
      v-if="activity.urls.length"
      class="text-[13px]"
    >
      <summary class="side-sec cursor-pointer">
        Visited ({{ activity.urls.length }})
      </summary>
      <span
        v-for="u in activity.urls"
        :key="u"
        class="block truncate text-xs text-muted"
        :title="u"
      >{{ u }}</span>
    </details>
    <p class="side-note">
      The headless browser omp uses in this session. omp closes idle tabs after a while.
    </p>
  </div>
</template>

<style scoped>
.shot { overflow: hidden; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-bg); }
.shot .url { display: flex; align-items: center; gap: 6px; padding: 3px 8px; border-bottom: 1px solid var(--ui-border); font-size: 12px; color: var(--ui-text-muted); }
.shot .url span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kv { display: flex; align-items: baseline; gap: 6px; padding: 2px 0; font-size: 13px; }
.kv > :last-child { margin-left: auto; color: var(--ui-text); font-size: 12.5px; }
</style>
