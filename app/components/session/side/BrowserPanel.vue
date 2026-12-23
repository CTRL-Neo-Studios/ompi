<script setup lang="ts">
// omp's browser for this session as a whole: the pages the agent visited and a switch to show
// the browser in a real window. Each tab omp has open is a sidebar tab of its own
// (plans/W20-sidebar-tabs.md §3.3).
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'

const props = defineProps<{ session: Session }>()
const toast = useToast()

const activity = computed(() => props.session.browser.value)
const livePages = useLivePages()
/** omp opens this session's pages in ompi's window (W34). */
const live = computed(() => livePages.of(props.session.handle.value).length > 0)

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
  <!-- The browser omp is driving (UI-OVERHAUL §7, §8; plans/W13 O3, plans/W20 §3.3). -->
  <div class="side-pane">
    <p
      v-if="live"
      class="side-note"
    >
      omp's pages show live in ompi: in a small window over the conversation while it works in
      one, which you can enlarge, and in a tab of this sidebar each. You can use them in both.
    </p>
    <p
      v-else
      class="side-note"
    >
      The headless browser omp uses in this session. Each tab it has open shows as a tab of this
      sidebar, with omp's latest screenshot of it. omp closes idle tabs after a while.
    </p>
    <p
      v-if="!session.caps.value.browser"
      class="side-note"
    >
      This omp version doesn't let ompi list its browser tabs.
    </p>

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
        v-menu="() => [copyItem('Copy address', u)]"
        class="block truncate text-xs text-muted"
        :title="u"
      >{{ u }}</span>
    </details>
  </div>
</template>
