<script setup lang="ts">
import ModelContextModal from '~/components/settings/ModelContextModal.vue'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { exceedsContext, modelDetail, modelKey, modelPosition, type ModelItem } from '~/utils/model-picker'
import { providerIcon, providerInitials } from '~/utils/providers'

const props = defineProps<{ session: Session, onPick?: (selector: string) => Promise<void> }>()
const emit = defineEmits<{ close: [] }>()
const toast = useToast()
const overlay = useOverlay()
const { search, provider, providers, scope, favourites, toggleFavourite, loading, current, items, total, capacity } = useModelList(() => props.session, !!props.onPick)
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const tokens = computed(() => props.onPick ? undefined : props.session.state.value?.contextUsage?.tokens)
const isCurrent = (item: ModelItem) => current.value && !item.row.role ? modelKey(current.value) === item.suffix : item.row.current
function roleLabel(item: ModelItem) {
  const roles = item.row.roles
  if (!roles?.length) return ''
  return roles.length === 1 ? roles[0]!.label : `${roles[0]!.label} +${roles.length - 1}`
}

// UCommandPalette flattens virtual groups and highlights the first item on every update.
// As in SearchPalette, keep the input focused and track the active option by identity.
const field = useTemplateRef('field')
const results = useTemplateRef('results')
const listId = useId()
const rowHeight = 34
const selected = ref<string>()
const active = computed(() => modelPosition(items.value, selected.value))
const activeId = computed(() => active.value < 0 ? undefined : `${listId}-${active.value}`)
const highlighted = computed(() => {
  const item = items.value[active.value]
  return item && 'row' in item ? item : undefined
})
const preview = computed(() => {
  const item = highlighted.value
  if (!item) return
  const model = { ...item.row }
  // The slider can change this session's level without reloading the ranked page.
  if (isCurrent(item)) model.thinkingLevel = props.session.state.value?.thinkingLevel ?? model.thinkingLevel
  return { key: item.suffix, detail: modelDetail(model), warning: exceedsContext(model, tokens.value), starred: favourites.value.includes(item.suffix) }
})
function focusSearch() {
  field.value?.inputRef?.focus({ preventScroll: true })
}
function reveal() {
  const el = results.value
  const i = active.value
  if (!el || i < 0) return
  // The option may not be mounted yet after a jump between groups.
  const top = i * rowHeight
  const previous = items.value[i - 1]
  const start = previous && 'heading' in previous ? top - rowHeight : top
  if (start < el.scrollTop) el.scrollTop = start
  else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight
}
watch([search, provider, scope], () => {
  selected.value = undefined
  if (results.value) results.value.scrollTop = 0
})
watch(scope, focusSearch, { flush: 'post' })
watch(items, (_, previous) => {
  const item = highlighted.value
  if (!item) return
  selected.value = item.key
  if (previous?.[active.value]?.key !== item.key) reveal()
}, { immediate: true, flush: 'post' })
function star(item: ModelItem) {
  selected.value = item.key
  toggleFavourite(item.suffix)
  focusSearch()
}
function keydown(e: KeyboardEvent) {
  if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
  if (e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat && highlighted.value) void choose(highlighted.value)
    return
  }
  const down = e.key === 'ArrowDown' || e.key === 'Home'
  if (!down && e.key !== 'ArrowUp' && e.key !== 'End') return
  e.preventDefault()
  const step = down ? 1 : -1
  const start = e.key === 'Home' ? 0 : e.key === 'End' ? items.value.length - 1 : active.value + step
  for (let i = start; i >= 0 && i < items.value.length; i += step) {
    const item = items.value[i]!
    if ('heading' in item) continue
    selected.value = item.key
    reveal()
    break
  }
}
function addProvider() {
  emit('close')
  openSettings('accounts')
}
function editContext(item: ModelItem) {
  emit('close')
  overlay.create(ModelContextModal, { destroyOnClose: true }).open({ provider: item.row.provider, modelId: item.row.id })
}
async function choose(item: ModelItem) {
  emit('close')
  try {
    if (props.onPick) await props.onPick(item.suffix)
    else await props.session.setModel(item.row.provider, item.row.id, item.row.role, item.row.role ? item.row.thinkingLevel : undefined)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t switch model', description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <div
    class="picker"
    :style="{ '--rows': Math.min(7, Math.max(2, capacity ?? 7)), '--row': `${rowHeight}px` }"
  >
    <UInput
      ref="field"
      v-model="search"
      role="combobox"
      aria-label="Search models"
      aria-expanded="true"
      :aria-controls="listId"
      aria-autocomplete="list"
      :aria-activedescendant="activeId"
      autocomplete="off"
      placeholder="Search models"
      autofocus
      icon="i-lucide-search"
      variant="none"
      :loading="loading"
      :ui="{ trailing: 'static shrink-0 gap-0.5', base: 'min-w-0 h-12 pe-1' }"
      class="shrink-0 border-b border-default"
      @keydown="keydown"
    >
      <template #trailing>
        <UTooltip
          v-if="!onPick"
          text="Recent models"
        >
          <UButton
            icon="i-lucide-history"
            aria-label="Recent models"
            :aria-pressed="scope === 'recent'"
            :color="scope === 'recent' ? 'primary' : 'neutral'"
            :variant="scope === 'recent' ? 'soft' : 'ghost'"
            size="xs"
            @click="scope = scope === 'recent' ? 'all' : 'recent'"
          />
        </UTooltip>
        <UTooltip text="Favourite models">
          <UButton
            icon="i-lucide-star"
            aria-label="Favourite models"
            :aria-pressed="scope === 'favourites'"
            :color="scope === 'favourites' ? 'primary' : 'neutral'"
            :variant="scope === 'favourites' ? 'soft' : 'ghost'"
            size="xs"
            @click="scope = scope === 'favourites' ? 'all' : 'favourites'"
          />
        </UTooltip>
        <ModelProviders
          v-model:provider="provider"
          :providers="providers"
          @add="addProvider"
          @return-focus="focusSearch"
        />
        <UButton
          v-if="onPick"
          icon="i-lucide-x"
          aria-label="Close"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="emit('close')"
        />
      </template>
    </UInput>
    <div
      :id="listId"
      ref="results"
      class="model-list m-1 overflow-y-auto"
      role="listbox"
      aria-label="Models"
    >
      <VirtualRows
        v-if="items.length"
        :items="items"
        :row="rowHeight"
        :key-of="item => item.key"
      >
        <template #default="{ item }">
          <div
            v-if="'heading' in item"
            role="presentation"
            class="flex h-(--row) items-center px-2 text-xs font-medium text-muted"
          >
            {{ item.heading }}
          </div>
          <button
            v-else
            :id="item === highlighted ? activeId : undefined"
            role="option"
            type="button"
            tabindex="-1"
            data-slot="item"
            :data-highlighted="item === highlighted ? '' : undefined"
            :aria-selected="item === highlighted"
            class="relative flex h-(--row) w-full items-center gap-2 rounded-md px-2 text-left text-[13px] select-none aria-selected:bg-elevated/50"
            @pointermove="selected = item.key"
            @mousedown.prevent
            @click="choose(item)"
          >
            <UIcon
              v-if="providerIcon(item.row.provider)"
              :name="providerIcon(item.row.provider)!"
              class="size-4 shrink-0 text-muted"
            />
            <span
              v-else
              class="mono w-4 shrink-0 text-center text-[11px] text-muted"
            >{{ providerInitials(item.row.provider) }}</span>
            <span class="flex min-w-0 flex-1 items-center gap-1.5">
              <span class="truncate text-highlighted">{{ item.label }}</span>
              <span
                v-if="roleLabel(item)"
                class="max-w-2/5 shrink-0 truncate text-xs text-muted"
                :class="{ role: !item.row.role }"
              >{{ roleLabel(item) }}</span>
            </span>
            <span class="vendor truncate text-start text-xs text-muted">{{ item.row.provider }}</span>
            <span
              class="context num flex h-6 w-16 shrink-0 items-center justify-end gap-1 text-xs text-muted"
              title="Context…"
              @pointerdown.prevent
              @click.stop.prevent="editContext(item)"
            >
              <template v-if="exceedsContext(item.row, tokens)">
                <UIcon
                  name="i-lucide-triangle-alert"
                  class="size-3.5 text-warning"
                />
                <span class="sr-only">Conversation exceeds context</span>
              </template>
              <span v-if="item.row.contextWindow">{{ compact.format(item.row.contextWindow) }}</span>
              <span class="context-action text-primary">Context…</span>
            </span>
            <span class="grid w-4 shrink-0 place-items-center">
              <template v-if="isCurrent(item)">
                <UIcon
                  name="i-lucide-check"
                  class="size-4 text-primary"
                />
                <span class="sr-only">Current model</span>
              </template>
            </span>
            <span
              class="star grid size-6 shrink-0 place-items-center rounded text-muted hover:bg-accented hover:text-highlighted"
              :class="{ starred: favourites.includes(item.suffix) }"
              :title="favourites.includes(item.suffix) ? 'Remove from favourites' : 'Add to favourites'"
              @pointerdown.prevent
              @click.stop.prevent="star(item)"
            >
              <UIcon
                name="i-lucide-star"
                class="size-3.5"
              />
            </span>
          </button>
        </template>
      </VirtualRows>
      <div
        v-else
        class="py-6 text-center text-sm text-muted"
      >
        <span v-if="loading">Loading models…</span>
        <span v-else-if="!search && !provider && scope === 'favourites'">Star a model to save it here.</span>
        <span v-else-if="!search && !provider && scope === 'recent'">No recent models yet.</span>
        <span v-else>No matching models.</span>
      </div>
    </div>
    <div class="detail flex shrink-0 items-center gap-2 border-t border-default px-3 text-xs">
      <template v-if="preview">
        <div class="min-w-0 flex-1">
          <div
            class="mono truncate text-default"
            :title="preview.key"
          >
            {{ preview.key }}
          </div>
          <div
            class="truncate text-muted"
            :title="preview.detail"
          >
            <span
              v-if="preview.warning"
              class="text-warning"
            >Conversation exceeds this model’s context. </span>{{ preview.detail }}
          </div>
        </div>
        <UButton
          label="Context…"
          size="xs"
          color="neutral"
          variant="ghost"
          :title="`Context overrides for ${preview.key}`"
          @click="editContext(highlighted!)"
        />
        <UButton
          icon="i-lucide-star"
          size="sm"
          :aria-label="preview.starred ? 'Remove from favourites' : 'Add to favourites'"
          :aria-pressed="preview.starred"
          class="sr-only focus-visible:not-sr-only"
          :color="preview.starred ? 'primary' : 'neutral'"
          variant="ghost"
          @click="star(highlighted!)"
        />
      </template>
    </div>
    <slot :total="total" />
  </div>
</template>

<style scoped>
.picker {
  display: flex;
  flex-direction: column;
  container-type: inline-size;
  width: min(510px, calc(100vw - 24px));
  max-width: 100%;
  max-height: var(--reka-popover-content-available-height, 85vh);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.model-list {
  height: calc(var(--row) * var(--rows));
  min-height: calc(2 * var(--row));
  overflow-anchor: none;
}
.context:not(:hover) .context-action,
.context:hover > :not(.context-action) { display: none; }
.star:not(.starred) { opacity: 0; }
[data-highlighted] .star { opacity: 1; }
.star.starred { color: var(--ui-primary); }
.vendor { width: 24%; }
.detail { min-height: 52px; }
@container (width < 425px) {
  .role { display: none; }
  .vendor { width: 21%; }
}
</style>
