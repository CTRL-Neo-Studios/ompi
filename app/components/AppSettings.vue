<script setup lang="ts">
// Settings › Appearance and Notifications: ompi's own preferences (`useSettings`).
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { errorText } from '~/utils/background'
import { ACCENTS, PRESETS, THEMES } from '~/utils/settings'
import type { Accent, Preset, Theme } from '~/utils/settings'

const { settings, update } = useSettings()
const toast = useToast()
const save = (p: Promise<void>) => p.catch((e: unknown) => toast.add({ title: 'Couldn\'t save the setting', description: errorText(e), color: 'error' }))

const appearance = computed(() => settings.value.appearance)
const notifications = computed(() => settings.value.notifications)

/** The 500 shade of each accent, for the swatches. */
const swatch = (a: Accent) => (a === 'mono' ? 'var(--ui-text-highlighted)' : `var(--color-${a}-500)`)

async function test(): Promise<void> {
  try {
    const ok = (await isPermissionGranted()) || (await requestPermission()) === 'granted'
    if (!ok) {
      toast.add({ title: 'Notifications are turned off for ompi', description: 'Allow them in System Settings › Notifications.', color: 'warning' })
      return
    }
    sendNotification({ title: 'ompi', body: 'Notifications are working.' })
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t send a notification', description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <section class="flex flex-col gap-4">
    <h2 class="font-semibold text-highlighted">
      Appearance
    </h2>
    <UFormField
      label="Preset"
      help="The preset sets how much decoration the interface shows."
    >
      <URadioGroup
        :model-value="appearance.preset"
        :items="PRESETS.map(p => ({ value: p.value, label: p.label, description: p.description, disabled: p.parked && appearance.preset !== p.value }))"
        @update:model-value="v => save(update('appearance', { preset: v as Preset }))"
      />
    </UFormField>
    <UFormField label="Theme">
      <div class="flex gap-1">
        <UButton
          v-for="t in THEMES"
          :key="t.value"
          :label="t.label"
          :icon="t.icon"
          size="sm"
          color="neutral"
          :variant="appearance.theme === t.value ? 'solid' : 'outline'"
          @click="save(update('appearance', { theme: t.value as Theme }))"
        />
      </div>
    </UFormField>
    <UFormField label="Accent">
      <div class="flex flex-wrap gap-2">
        <UTooltip
          v-for="a in ACCENTS"
          :key="a"
          :text="a === 'mono' ? 'Black and white' : a[0]!.toUpperCase() + a.slice(1)"
        >
          <button
            type="button"
            class="size-6 rounded-full ring-offset-2 ring-offset-(--ui-bg)"
            :class="appearance.accent === a ? 'ring-2 ring-(--ui-border-inverted)' : 'ring-1 ring-default'"
            :style="{ background: swatch(a) }"
            :aria-label="`Accent: ${a}`"
            :aria-pressed="appearance.accent === a"
            @click="save(update('appearance', { accent: a }))"
          />
        </UTooltip>
      </div>
    </UFormField>
  </section>

  <section class="flex flex-col gap-3">
    <div class="flex items-center justify-between">
      <h2 class="font-semibold text-highlighted">
        Notifications
      </h2>
      <UButton
        label="Send a test"
        icon="i-lucide-bell"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="test"
      />
    </div>
    <p class="text-sm text-muted">
      For sessions you aren't looking at: in another tab, or while ompi is in the background.
    </p>
    <USwitch
      :model-value="notifications.needsInput"
      label="When a session needs your answer"
      description="A question or an approval."
      @update:model-value="v => save(update('notifications', { needsInput: v }))"
    />
    <USwitch
      :model-value="notifications.finished"
      label="When a session finishes its turn"
      @update:model-value="v => save(update('notifications', { finished: v }))"
    />
  </section>
</template>
