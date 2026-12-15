<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { exceedsContext, modelDetail, modelKey } from '~/utils/model-picker'
import { providerIcon, providerInitials } from '~/utils/providers'

const props = defineProps<{ session: Session, onPick?: (selector: string) => Promise<void> }>()
const emit = defineEmits<{ close: [] }>()
const toast = useToast()
const { search, provider, providers, scope, favourites, toggleFavourite, loading, index, ranked, current, items, total, capacity } = useModelList(props.session, !!props.onPick)
const groups = computed(() => [{ id: 'models', items: items.value, ignoreFilter: ranked.value }])
type Item = (typeof items.value)[number]
const highlighted = shallowRef<Item>()
watch([items, search], () => {
  highlighted.value = undefined
})
const filter = { resultLimit: Infinity, fuseOptions: { keys: ['label', 'suffix'] } }
const input = { 'aria-label': 'Search models', 'ui': { trailing: 'static shrink-0 gap-0.5', base: 'min-w-0 pe-1' } }
const virtual = { estimateSize: 34 }
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const tokens = computed(() => props.onPick ? undefined : props.session.state.value?.contextUsage?.tokens)
const info = (item: Item) => index.value.get(item.suffix) ?? item.row
const isCurrent = (item: Item) => current.value ? modelKey(current.value) === item.suffix : item.row.current
const warning = (item: Item) => item.row.overContext ?? exceedsContext(info(item), tokens.value)
function roleLabel(item: Item) {
  const roles = item.row.roles ?? info(item).roles
  if (!roles?.length) return ''
  return roles.length === 1 ? roles[0]!.label : `${roles[0]!.label} +${roles.length - 1}`
}
const preview = computed(() => {
  const item = highlighted.value
  if (!item) return
  const model = { ...info(item), ...item.row }
  // The slider can change this session's level without reloading the ranked page.
  if (isCurrent(item)) model.thinkingLevel = props.session.state.value?.thinkingLevel ?? model.thinkingLevel
  return { key: item.suffix, detail: modelDetail(model), warning: warning(item), starred: favourites.value.includes(item.suffix) }
})
const root = useTemplateRef('root')
function focusSearch() {
  root.value?.querySelector('input')?.focus()
}
watch(scope, focusSearch, { flush: 'post' })
function addProvider() {
  emit('close')
  openSettings('accounts')
}
async function choose(item: Item) {
  emit('close')
  try {
    if (props.onPick) await props.onPick(item.suffix)
    else await props.session.setModel(item.row.provider, item.row.id)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t switch model', description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <div
    ref="root"
    class="picker"
    :style="{ '--rows': Math.min(7, Math.max(2, capacity ?? 7)) }"
  >
    <!-- @vue-generic {typeof groups.value[number], Item} -->
    <UCommandPalette
      v-model:search-term="search"
      :groups="groups"
      :loading="loading"
      :virtualize="virtual"
      placeholder="Search models"
      :input="input"
      :fuse="filter"
      :ui="{ item: 'items-center h-[34px] px-2 py-0 gap-2 rounded-md text-[13px]', content: 'flex-1', input: 'shrink-0' }"
      class="model-list min-h-0"
      @highlight="highlighted = $event?.value"
      @update:model-value="choose"
    >
      <template #close>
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
      <template #item="{ item }">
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
            class="role max-w-2/5 shrink-0 truncate text-xs text-muted"
          >{{ roleLabel(item) }}</span>
        </span>
        <span class="vendor truncate text-start text-xs text-muted">{{ item.row.provider }}</span>
        <span class="num flex w-16 shrink-0 items-center justify-end gap-1 text-xs text-muted">
          <template v-if="warning(item)">
            <UIcon
              name="i-lucide-triangle-alert"
              class="size-3.5 text-warning"
            />
            <span class="sr-only">Conversation exceeds context</span>
          </template>
          <span v-if="info(item).contextWindow">{{ compact.format(info(item).contextWindow!) }}</span>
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
          @click.stop.prevent="toggleFavourite(item.suffix)"
        >
          <UIcon
            name="i-lucide-star"
            class="size-3.5"
          />
        </span>
      </template>
      <template #empty>
        <span v-if="loading">Loading models…</span>
        <span v-else-if="!search && !provider && scope === 'favourites'">Star a model to save it here.</span>
        <span v-else-if="!search && !provider && scope === 'recent'">No recent models yet.</span>
        <span v-else>No matching models.</span>
      </template>
    </UCommandPalette>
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
          icon="i-lucide-star"
          size="sm"
          :aria-label="preview.starred ? 'Remove from favourites' : 'Add to favourites'"
          :aria-pressed="preview.starred"
          class="sr-only focus-visible:not-sr-only"
          :color="preview.starred ? 'primary' : 'neutral'"
          variant="ghost"
          @click="toggleFavourite(preview.key)"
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
}
.picker :deep(.model-list) { height: calc(58px + 34px * var(--rows)); }
.star:not(.starred) { opacity: 0; }
:deep([data-highlighted]) .star { opacity: 1; }
.star.starred { color: var(--ui-primary); }
.vendor { width: 24%; }
.detail { min-height: 52px; }
@container (width < 425px) {
  .role { display: none; }
  .vendor { width: 21%; }
}
</style>
