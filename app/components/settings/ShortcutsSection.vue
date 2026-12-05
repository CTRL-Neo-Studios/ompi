<script setup lang="ts">
// Settings › Shortcuts, read from the table the app binds them from (utils/shortcuts).
import { shortcutGroups } from '~/utils/shortcuts'

const groups = shortcutGroups()
</script>

<template>
  <SettingsSection
    title="Shortcuts"
    description="The keys ompi listens for. They can't be changed yet."
  >
    <div
      v-for="g in groups"
      :key="g.group"
      class="flex flex-col gap-2"
    >
      <h3 class="text-xs font-medium text-dimmed">
        {{ g.group }}
      </h3>
      <div class="set-card">
        <div
          v-for="s in g.items"
          :id="`setting-shortcut-${s.id}`"
          :key="s.id"
          class="flex items-center justify-between gap-4 py-2.5 text-sm"
        >
          <span>{{ s.label }}</span>
          <span class="flex gap-0.5">
            <UKbd
              v-for="k in s.keys"
              :key="k"
              :value="k"
            />
          </span>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>
