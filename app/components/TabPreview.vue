<script setup lang="ts">
import type { Tab } from '~/composables/useTabs'
import { requestPreview } from '~/utils/home'
import type { SessionSignal } from '~/utils/notify'
import { baseName } from '~/utils/paths'

const props = defineProps<{ tab: Extract<Tab, { kind: 'session' }>, title: string, signal?: SessionSignal }>()
const tabs = useTabs()
const ws = useWorkspaces()
// Read only what is already here. sessionFor would start a process on hover.
const session = computed(() => tabs.sessionOf(props.tab.id))
const target = computed(() => session.value?.target ?? props.tab.target)
const project = computed(() => ws.byId(target.value.workspaceId))
const excerpt = computed(() => {
  const s = session.value
  const dialog = s?.dialogs.value[0]
  if (dialog) return requestPreview(dialog)
  if (s?.pendingPlan.value) return 'Review the proposed plan'
  if (props.signal === 'Needs you') return
  const live = s?.live.value.messages.at(-1)?.parts.findLast(p => p.kind === 'text')
  if (live?.text) return live.text.slice(0, 200)
  if (s?.pendingPrompt.value?.text) return s.pendingPrompt.value.text.slice(0, 200)
  const last = s?.items.value.findLast(item => item.kind !== 'event')
  const text = last?.kind === 'assistant' ? last.parts.findLast(p => p.kind === 'text')?.text : last?.text
  const file = s?.sessionFile.value ?? target.value.file
  const message = text || (file && ws.sessionByFile(file)?.lastPrompt)
  return message !== props.title ? message?.slice(0, 200) : undefined
})
</script>

<template>
  <div class="min-w-0 flex-1 text-[13px] leading-5 [overflow-wrap:anywhere]">
    <div class="mb-1.5 flex items-center gap-2 text-xs text-muted">
      <ProjectMark
        v-if="project"
        :project="project"
        class="size-5! rounded-md! text-xs!"
      />
      <span class="flex-1">{{ project?.name ?? baseName(target.cwd) }}</span>
      <span
        v-if="signal"
        class="inline-flex items-center gap-1"
        :class="{ 'text-warning': signal === 'Needs you' }"
      >
        <SessionMark
          :signal="signal"
          aria-hidden="true"
        />{{ signal }}
      </span>
    </div>
    <p class="font-medium text-highlighted">
      {{ title }}
    </p>
    <p
      v-if="excerpt"
      class="mt-0.5 line-clamp-2 text-muted"
    >
      {{ excerpt }}
    </p>
  </div>
</template>
