<script setup lang="ts">
// A session omp couldn't start picks a model to resume with here (`onPick`); a running session
// uses the composer's model popover instead.
import type { Session } from '~/composables/useSession'

const props = defineProps<{ session: Session, onPick?: (selector: string) => Promise<void> }>()
const open = defineModel<boolean>('open', { default: false })
const { offline, search, loading, picker, catalog, groups } = useModelList(props.session, open, props.onPick)
</script>

<template>
  <UModal
    v-model:open="open"
    title="Choose a model"
    :ui="{ content: 'max-w-2xl' }"
  >
    <template #content>
      <UCommandPalette
        v-model:search-term="search"
        :groups="groups"
        :loading="loading"
        :virtualize="{ estimateSize: 52 }"
        placeholder="Search models…"
        :fuse="{ resultLimit: 200, fuseOptions: { keys: ['label', 'suffix'] } }"
        class="h-[28rem]"
        close
        @update:open="open = $event"
      >
        <template #footer>
          <div class="flex items-center justify-between text-xs text-muted">
            <span>{{ offline ? `${catalog?.length ?? 0} models` : `${picker?.total ?? 0} models, ranked by omp` }}. Changes apply to this session only.</span>
          </div>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>
