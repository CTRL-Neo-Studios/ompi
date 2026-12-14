<script setup lang="ts">
// Settings › Notifications (`useSettings`), with a test notification: where they are said (in
// ompi while it is in front, the system's while it isn't, plans/W60 §3.2), then which moments.
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { errorText } from '~/utils/background'

const { settings, update } = useSettings()
const toast = useToast()
const save = (p: Promise<void>) => p.catch((e: unknown) => toast.add({ title: 'Couldn\'t save the setting', description: errorText(e), color: 'error' }))
const notifications = computed(() => settings.value.notifications)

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
  <SettingsSection
    title="Notifications"
    description="For sessions you aren't looking at. Each is also kept in the list under the bell, at the top right."
  >
    <template #actions>
      <UButton
        label="Send a test"
        icon="i-lucide-bell"
        size="sm"
        variant="ghost"
        @click="test"
      />
    </template>
    <div class="set-card">
      <SettingRow
        id="in-app"
        label="In ompi"
        description="A notice at the top right while ompi is in front."
      >
        <USwitch
          :model-value="notifications.inApp"
          aria-label="In ompi"
          @update:model-value="v => save(update('notifications', { inApp: v }))"
        />
      </SettingRow>
      <SettingRow
        id="system"
        label="System notifications"
        description="While ompi is in the background."
      >
        <USwitch
          :model-value="notifications.system"
          aria-label="System notifications"
          @update:model-value="v => save(update('notifications', { system: v }))"
        />
      </SettingRow>
    </div>
    <div class="set-card">
      <SettingRow
        id="needs-input"
        label="When a session needs your answer"
        description="A question or an approval."
      >
        <USwitch
          :model-value="notifications.needsInput"
          aria-label="When a session needs your answer"
          @update:model-value="v => save(update('notifications', { needsInput: v }))"
        />
      </SettingRow>
      <SettingRow
        id="finished"
        label="When a session finishes its turn"
        description="The model has stopped and nothing is queued."
      >
        <USwitch
          :model-value="notifications.finished"
          aria-label="When a session finishes its turn"
          @update:model-value="v => save(update('notifications', { finished: v }))"
        />
      </SettingRow>
    </div>
  </SettingsSection>
</template>
