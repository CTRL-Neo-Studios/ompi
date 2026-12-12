<script setup lang="ts">
// One of omp's browser tabs, in a sidebar tab of its own (plans/W20-sidebar-tabs.md §3.3): its
// title and address, and the page. A page omp opened in ompi's window shows live, and the user
// can use it (plans/W34-browser-pip.md §3.2); any other shows its newest screenshot from the
// conversation, as old as omp's last look (W20.0 (b)), and so does a live page once it is gone.
import { openUrl } from '@tauri-apps/plugin-opener'
import type { BrowserTab } from '~/composables/useSession'
import { copyItem, vMenu } from '~/utils/menus'
import type { BrowserShot } from '~/utils/omp/insights'

const props = defineProps<{ tab: BrowserTab, shot?: BrowserShot, handle?: number, active?: boolean }>()
const emit = defineEmits<{ reveal: [entryId: string] }>()
const report = useReport()
const open = (url: string) => openUrl(url).catch(report('open the page'))
const live = useLivePages()
/** The page's block in ompi's window, while it is there. */
const block = computed(() => {
  const b = /^\d+$/.test(props.tab.targetId) ? Number(props.tab.targetId) : Number.NaN
  return live.pages.get(b)?.handle === props.handle ? b : undefined
})
</script>

<template>
  <div class="side-pane">
    <div
      v-menu="() => tab.url ? [[{ label: 'Open in your browser', icon: 'i-lucide-external-link', onSelect: () => open(tab.url) }], [copyItem('Copy address', tab.url)]] : []"
      class="flex items-start gap-2"
    >
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-medium text-highlighted">
          {{ tab.title || tab.name }}
        </h2>
        <p
          class="truncate text-xs text-dimmed"
          :title="tab.url"
        >
          {{ tab.url || 'No page yet' }}
        </p>
      </div>
      <UButton
        v-if="tab.url"
        icon="i-lucide-external-link"
        size="xs"
        variant="ghost"
        aria-label="Open in your browser"
        title="Open in your browser"
        @click="open(tab.url)"
      />
    </div>
    <LivePage
      v-if="block !== undefined"
      :block="block"
      :on="!!active"
      by="side"
      class="shot aspect-[16/10]"
    />
    <template v-else>
      <div
        v-menu="() => shot ? [{ label: 'Show where it was taken', onSelect: () => emit('reveal', shot!.entryId) }] : []"
        class="shot"
      >
        <OmpImage
          v-if="shot"
          :image="shot.image"
          :alt="`omp's latest screenshot of ${tab.title || tab.name}`"
        />
        <p
          v-else
          class="side-note grid aspect-[16/10] place-items-center px-4 text-center"
        >
          No picture of this tab yet.
        </p>
      </div>
      <button
        v-if="shot"
        type="button"
        class="side-note -mt-2 flex items-center gap-1 self-start hover:text-highlighted"
        @click="emit('reveal', shot.entryId)"
      >
        omp's latest look at it. Show where it was taken<UIcon
          name="i-lucide-chevron-right"
          class="size-3.5"
        />
      </button>
    </template>
  </div>
</template>

<style scoped>
.shot { overflow: hidden; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-bg); }
</style>
