<script setup lang="ts">
// A file or folder a message names, opened from its chip (plans/W77-composer-drafts-and-tray.md
// §5): text with its lines and colours, a picture, or a folder's first names. From the composer,
// chosen lines can go with the message in place of the whole file.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { byteLabel } from '~/utils/omp/documents'
import type { Lines, Peek } from '~/utils/omp/documents'
import { revealItem } from '~/utils/menus'
import { baseName, isAbsolute, join } from '~/utils/paths'

/** `line` to `lineTo`: shown and selected when it opens. */
const props = defineProps<{ session: Session, path: string, choose?: boolean, line?: number, lineTo?: number }>()
const emit = defineEmits<{ close: [lines?: Lines] }>()

const absolute = computed(() => (isAbsolute(props.path) ? props.path : join(props.session.target.cwd, props.path)))
/** The path within the folder shown: a folder's names open in place. */
const at = ref(props.path)
const peek = shallowRef<Peek>()
const failure = ref('')
const from = ref<number>()
const to = ref<number>()
let asked = 0
watch(at, async (path) => {
  const mine = ++asked
  peek.value = undefined
  failure.value = ''
  from.value = to.value = undefined
  try {
    const found = await props.session.peekFile(path)
    if (mine === asked) peek.value = found
  }
  catch (e) {
    if (mine === asked) failure.value = errorText(e)
  }
}, { immediate: true, flush: 'post' })

const lines = computed(() => (peek.value?.kind === 'text' ? peek.value.text.split(/\r\n?|\n/) : []))
/** A last line end makes no line of its own, as editors number them. */
const count = computed(() => Math.max(1, lines.value.length - (lines.value.at(-1) === '' ? 1 : 0)))
/** Where the named lines are, for the editor. A line past the end is the last. */
const position = computed(() => {
  if (!props.line || at.value !== props.path || peek.value?.kind !== 'text') return undefined
  const text = peek.value.text.replace(/\r\n?/g, '\n')
  const starts = [0, ...[...text.matchAll(/\n/g)].map(m => m.index + 1)]
  const from = Math.min(props.line, count.value)
  const anchor = starts[from - 1]!
  const end = starts[Math.min(Math.max(props.lineTo ?? 0, from), count.value)] ?? text.length + 1
  return { selection: { anchor, head: Math.max(anchor, end - 1) }, scroll: { from: anchor, offset: 80 } }
})
const range = computed(() => {
  if (!from.value) return undefined
  const clamp = (n: number) => Math.min(count.value, Math.max(1, Math.round(n)))
  const [a, b] = [clamp(from.value), clamp(to.value || from.value)]
  return { from: Math.min(a, b), to: Math.max(a, b) }
})
const label = computed(() => (range.value ? range.value.from === range.value.to ? `Use line ${range.value.from}` : `Use lines ${range.value.from}–${range.value.to}` : 'Use lines…'))
function use(): void {
  const p = peek.value
  if (p?.kind !== 'text' || !range.value) return
  const r = range.value
  emit('close', { path: at.value, ...r, stamp: p.stamp, text: lines.value.slice(r.from - 1, r.to).join('\n') })
}
function selected(a: number, b: number): void {
  from.value = a
  to.value = b
}
const reveal = computed(() => revealItem(at.value === props.path ? absolute.value : isAbsolute(at.value) ? at.value : join(props.session.target.cwd, at.value)))
/** Folders opened on the way in, to step back through. */
const back = ref<string[]>([])
async function enter(name: string): Promise<void> {
  const next = join(at.value.replace(/[\\/]$/, ''), name.replace(/\/$/, ''))
  back.value = [...back.value, at.value]
  at.value = next
}
const note = computed(() => {
  const p = peek.value
  if (!p) return ''
  if (p.kind === 'folder') return `${p.entries.length + p.more} ${p.entries.length + p.more === 1 ? 'item' : 'items'}`
  if (p.kind !== 'text') return byteLabel(p.size)
  return p.cut ? `${byteLabel(p.size)} · the first ${byteLabel(1024 * 1024)} shown` : `${count.value.toLocaleString()} ${count.value === 1 ? 'line' : 'lines'} · ${byteLabel(p.size)}`
})
</script>

<template>
  <UModal
    :title="baseName(at)"
    :description="at"
    :ui="{ content: 'max-w-4xl', body: 'p-0 sm:p-0 min-h-0', description: 'truncate', footer: 'flex-wrap' }"
    @update:open="open => open || emit('close')"
  >
    <template #body>
      <p
        v-if="failure"
        role="alert"
        class="p-6 text-sm text-warning"
      >
        {{ failure }}
      </p>
      <p
        v-else-if="!peek"
        role="status"
        class="p-6 text-sm text-muted"
      >
        Opening…
      </p>
      <div
        v-else-if="peek.kind === 'text'"
        class="h-[min(62dvh,44rem)]"
      >
        <LazySourceEditor
          :key="at"
          :value="peek.text"
          :name="baseName(at)"
          readonly
          :wrap="false"
          :position="position"
          @select="selected"
        />
      </div>
      <LazyImageView
        v-else-if="peek.kind === 'picture'"
        :src="`data:${peek.mimeType};base64,${peek.data}`"
        :alt="baseName(at)"
        class="h-[min(62dvh,44rem)]"
      />
      <ul
        v-else-if="peek.kind === 'folder'"
        class="max-h-[min(62dvh,44rem)] overflow-y-auto p-2 text-sm"
      >
        <li
          v-for="name in peek.entries"
          :key="name"
        >
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-elevated"
            @click="enter(name)"
          >
            <UIcon
              :name="name.endsWith('/') ? 'i-lucide-folder' : 'i-lucide-file'"
              class="size-4 shrink-0 text-dimmed"
            />
            <span class="truncate font-mono text-[13px]">{{ name }}</span>
          </button>
        </li>
        <li
          v-if="peek.more"
          class="px-2 py-1 text-muted"
        >
          and {{ peek.more.toLocaleString() }} more
        </li>
        <li
          v-if="!peek.entries.length"
          class="px-2 py-4 text-muted"
        >
          This folder is empty.
        </li>
      </ul>
      <p
        v-else
        class="p-6 text-sm text-muted"
      >
        This kind of file can’t be shown here. omp may still read it.
      </p>
    </template>
    <template #footer>
      <UButton
        v-if="back.length"
        icon="i-lucide-arrow-left"
        aria-label="Back to the folder"
        size="sm"
        color="neutral"
        variant="ghost"
        @click="at = back.at(-1)!; back = back.slice(0, -1)"
      />
      <span class="num me-auto text-xs text-muted">{{ note }}</span>
      <template v-if="choose && peek?.kind === 'text'">
        <label class="flex items-center gap-1.5 text-xs text-muted">Lines
          <UInput
            v-model.number="from"
            type="number"
            :min="1"
            :max="count"
            size="xs"
            class="w-18"
            aria-label="First line"
            @keydown.enter.prevent="use"
          />
          –
          <UInput
            v-model.number="to"
            type="number"
            :min="1"
            :max="count"
            size="xs"
            class="w-18"
            aria-label="Last line"
            @keydown.enter.prevent="use"
          />
        </label>
        <UButton
          :label="label"
          size="sm"
          color="neutral"
          :disabled="!range"
          @click="use"
        />
      </template>
      <UButton
        :label="String(reveal.label)"
        size="sm"
        color="neutral"
        variant="ghost"
        @click="(e: Event) => reveal.onSelect?.(e)"
      />
    </template>
  </UModal>
</template>
