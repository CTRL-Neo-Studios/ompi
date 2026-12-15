<script setup lang="ts">
// A session omp couldn't start picks a model to resume with here (`onPick`); a running session
// uses the composer's model popover instead.
import type { Session } from '~/composables/useSession'

const props = defineProps<{ session: Session, onPick?: (selector: string) => Promise<void> }>()
const open = defineModel<boolean>('open', { default: false })
const { offline, search, loading, picker, catalog, groups, provider, providers, all } = useModelList(props.session, open, props.onPick)
</script>

<template>
  <UModal
    v-model:open="open"
    title="Choose a model"
    :ui="{ content: 'max-w-2xl' }"
  >
    <template #content>
      <div class="flex h-[28rem] min-h-0">
        <ModelProviders
          v-model:provider="provider"
          :providers="providers"
          :total="all.length"
        />
        <UCommandPalette
          v-model:search-term="search"
          :groups="groups"
          :loading="loading"
          :virtualize="{ estimateSize: 52 }"
          :placeholder="provider ? `Search ${provider} models…` : 'Search models…'"
          :fuse="{ resultLimit: 400, fuseOptions: { keys: ['label', 'suffix'] } }"
          class="model-list h-full min-w-0 flex-1"
          close
          @update:open="open = $event"
        >
          <template #footer>
            <div class="flex items-center justify-between text-xs text-muted">
              <span>{{ offline ? `${catalog?.length ?? 0} models` : `${picker?.total ?? 0} models, ranked by omp` }}. Changes apply to this session only.</span>
            </div>
          </template>
        </UCommandPalette>
      </div>
    </template>
  </UModal>
</template>
