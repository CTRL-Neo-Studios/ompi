<script setup lang="ts">
// The strip beside a model list: All models on top, then one button per provider that has models,
// each a brand icon (or two letters) with its name and count in a tooltip, and last "Add a
// provider…", which opens Settings › Accounts.
import type { ProviderCount } from '~/utils/providers'
import { providerIcon, providerInitials } from '~/utils/providers'

defineProps<{ providers: ProviderCount[], total: number }>()
const provider = defineModel<string | undefined>('provider')
</script>

<template>
  <div
    class="strip"
    role="tablist"
    aria-label="Providers"
    aria-orientation="vertical"
  >
    <UTooltip
      :text="`All models · ${total.toLocaleString()}`"
      :content="{ side: 'left' }"
    >
      <button
        type="button"
        role="tab"
        :aria-selected="!provider"
        aria-label="All models"
        @click="provider = undefined"
      >
        <UIcon name="i-lucide-layers" />
      </button>
    </UTooltip>
    <span
      class="rule"
      aria-hidden="true"
    />
    <UTooltip
      v-for="p in providers"
      :key="p.id"
      :text="`${p.id} · ${p.count.toLocaleString()}`"
      :content="{ side: 'left' }"
    >
      <button
        type="button"
        role="tab"
        :aria-selected="provider === p.id"
        :aria-label="p.id"
        @click="provider = p.id"
      >
        <UIcon
          v-if="providerIcon(p.id)"
          :name="providerIcon(p.id)!"
        />
        <span
          v-else
          class="mono"
        >{{ providerInitials(p.id) }}</span>
      </button>
    </UTooltip>
    <UTooltip
      text="Add a provider…"
      :content="{ side: 'left' }"
    >
      <button
        type="button"
        aria-label="Add a provider"
        @click="openSettings('accounts')"
      >
        <UIcon name="i-lucide-plus" />
      </button>
    </UTooltip>
  </div>
</template>

<style scoped>
.strip {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  width: 44px;
  padding: 8px 0;
  overflow-y: auto;
  scrollbar-width: none;
  border-right: 1px solid var(--ui-border);
}
.strip::-webkit-scrollbar { display: none; }
button {
  display: grid;
  flex: none;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  color: var(--ui-text-muted);
  transition: background-color .15s ease-out, color .15s ease-out;
}
button:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
button[aria-selected="true"] { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
button:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
button :deep(svg), button > span:not(.mono) { width: 16px; height: 16px; }
.mono { font-size: 11px; font-weight: 600; letter-spacing: -.01em; }
.rule { flex: none; width: 18px; height: 1px; margin: 4px 0; background: var(--ui-border); }
</style>
