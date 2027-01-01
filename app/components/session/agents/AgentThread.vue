<script setup lang="ts">
// One agent's own conversation, shown in place of the session's: its assignment as the first
// message, then its steps, the messages other agents sent it, and what it answered. Read from
// the agent's session file, and read again while it works.
import type { Session } from '~/composables/useSession'
import { doingOf, isActive } from '~/utils/omp/agents'
import { errorText } from '~/utils/background'
import { parseEntries } from '~/utils/omp/schema'
import type { Entry } from '~/utils/omp/schema'
import { buildItems, buildTree } from '~/utils/omp/transcript'

const props = defineProps<{ session: Session, id: string }>()

const agent = computed(() => props.session.agents.value.find(a => a.id === props.id))
const busy = computed(() => !!agent.value && isActive(agent.value))

const entries = shallowRef<Entry[]>([])
const failed = ref<string>()
const loaded = ref(false)
let next = 0
let pulling = false
async function pull() {
  if (pulling) return
  pulling = true
  try {
    const page = await props.session.agentEntries(props.id, next)
    const fresh = parseEntries(page.entries)
    const known = new Set(page.reset ? [] : entries.value.map(e => e.id))
    const add = fresh.filter(e => !known.has(e.id))
    if (page.reset) entries.value = add
    else if (add.length) entries.value = [...entries.value, ...add]
    next = page.nextByte
    failed.value = undefined
  }
  catch (e) {
    if (!entries.value.length) failed.value = errorText(e)
  }
  finally {
    pulling = false
    loaded.value = true
  }
}
const { pause, resume } = useIntervalFn(pull, 1500, { immediate: false })
// One more read when it stops: its last message is written as it ends.
watch(busy, b => (b ? resume() : (pause(), void pull())), { immediate: true })

const items = computed(() => buildItems(buildTree(entries.value), entries.value.at(-1)?.id ?? null, undefined, props.session.artifactMoves.value))
const firstUser = computed(() => items.value.findIndex(i => i.kind === 'user'))
/** The thread ends on a call still running: its row says what the agent is doing, so the
 *  status line under it would only say it again. */
const endsRunning = computed(() => {
  const last = items.value.at(-1)
  const part = last?.kind === 'assistant' ? last.parts.at(-1) : undefined
  return part?.kind === 'tool' && part.call.status === 'running'
})

// omp wraps the assignment in a fixed opening line.
const brief = (text: string) => text.replace(/^Complete assignment thoroughly:\s*/, '')
const whole = ref(false)

// Follow the end while it grows, unless the user scrolled up.
const root = useTemplateRef<HTMLElement>('root')
watch(() => items.value.length, async () => {
  const sc = root.value?.closest<HTMLElement>('.overflow-y-auto')
  if (!sc) return
  const atEnd = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160
  await nextTick()
  if (atEnd) sc.scrollTop = sc.scrollHeight
})
</script>

<template>
  <div
    ref="root"
    class="thread flex flex-1 flex-col gap-4 px-[13px] pt-(--ui-header-height) pb-6"
  >
    <UAlert
      v-if="failed"
      color="neutral"
      variant="subtle"
      icon="i-lucide-file-question"
      :title="`${id}'s conversation can't be read`"
      :description="failed"
    />
    <p
      v-else-if="loaded && !items.length"
      class="text-sm text-dimmed"
    >
      {{ busy ? `${id} hasn't written anything yet.` : `${id} left no conversation.` }}
    </p>

    <template
      v-for="(item, i) in items"
      :key="item.entryId"
    >
      <div
        v-if="item.kind === 'user' && i === firstUser"
        class="brief"
        :class="{ whole }"
      >
        <small>Assignment from the main session</small>
        <p>{{ brief(item.text) }}</p>
        <button
          v-if="brief(item.text).length > 320"
          type="button"
          @click="whole = !whole"
        >
          {{ whole ? 'Show less' : 'Show the whole assignment' }}
        </button>
      </div>
      <p
        v-else-if="item.kind === 'user'"
        class="you ms-auto max-w-[85%] rounded-[10px] bg-elevated px-3 py-2 whitespace-pre-wrap text-highlighted"
      >
        <UserText :text="item.text" />
      </p>
      <div
        v-else-if="item.kind === 'assistant'"
        class="flex flex-col items-start gap-2.5"
      >
        <TurnParts :parts="item.parts" />
        <UAlert
          v-if="item.error"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="item.error"
        />
      </div>
      <div
        v-else-if="item.from"
        class="letter"
      >
        <span class="who"><em aria-label="from">←</em>{{ item.from }}</span>
        <span class="txt">{{ item.text }}</span>
      </div>
    </template>

    <div
      v-if="busy && agent && !endsRunning"
      class="flex items-center gap-2 text-[13px] text-muted"
      role="status"
    >
      <AgentGlyph status="running" />
      <span class="truncate">{{ doingOf(agent) }}</span>
    </div>
  </div>
</template>

<style scoped>
.brief { align-self: flex-end; max-width: 85%; padding: 8px 12px; border-radius: 10px; background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.brief small { display: block; margin-bottom: 2px; font-size: 12px; color: var(--ui-text-dimmed); }
.brief p { display: -webkit-box; overflow: hidden; white-space: pre-wrap; -webkit-box-orient: vertical; -webkit-line-clamp: 6; }
.brief.whole p { display: block; }
.brief button { margin-top: 4px; font-size: 12px; color: var(--ui-text-dimmed); }
.brief button:hover { color: var(--ui-text-highlighted); }
.letter { display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 10px; align-items: baseline; font-size: 13px; color: var(--ui-text); }
.letter .who { white-space: nowrap; color: var(--ui-text-highlighted); }
.letter .who em { padding-right: 4px; font-style: normal; color: var(--ui-text-dimmed); }
.letter .txt { white-space: pre-wrap; }
:root[data-preset="technical"] :is(.brief small, .letter .who) { font-family: var(--font-mono); }
:root[data-preset="technical"] .brief { max-width: none; align-self: stretch; padding: 0 0 0 12px; border-radius: 0; background: none; box-shadow: inset 2px 0 var(--ui-text-highlighted); }
</style>
