<script setup lang="ts">
// Settings › Computer use (plans/W36-computer-use.md §3.5): omp's own keys, so its terminal and
// ompi agree, and on macOS whether ompi has the permissions omp's computer use needs. macOS
// charges them to ompi, which starts omp; ompi checks them and opens the pane, never the
// system's own prompt (W36.D6).
import { errorText } from '~/utils/background'
import { configArg } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'
import type { ComputerPermissions, OmpConfigEntry } from '~/utils/omp/types'

const toast = useToast()
const omp = ref<Record<string, OmpConfigEntry>>()
const perms = ref<ComputerPermissions>()
const readPerms = () => host.computerPermissions().then(p => (perms.value = p), () => undefined)
onMounted(() => {
  host.ompConfigList().then(c => (omp.value = c), (e: unknown) => toast.add({ title: 'Couldn\'t read omp\'s settings', description: errorText(e), color: 'error' }))
  void readPerms()
})
// Back from System Settings: read them again.
useEventListener(window, 'focus', () => void readPerms())

const value = (key: string, fallback: unknown) => omp.value?.[key]?.value ?? fallback
async function set(key: string, v: unknown) {
  try {
    const entry = await host.ompConfigSet(key, configArg(omp.value?.[key]?.type ?? 'string', v))
    if (omp.value) omp.value[key] = entry
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t save the setting', description: errorText(e), color: 'error' })
  }
}

const TAKEOVER = [
  { value: 'fallback', label: 'When it must', description: 'A window that takes no input in the background comes forward for that one action, then your app gets the keyboard back.' },
  { value: 'refuse', label: 'Never', description: 'omp never brings a window forward or moves your pointer; what needs it fails instead.' },
  { value: 'foreground', label: 'In front', description: 'omp brings forward any window that holds the keyboard when it types or clicks there.' },
  { value: 'always', label: 'Always', description: 'Every action happens in front, with your pointer and keyboard.' },
]
const DISPLAYS = [
  { value: 'active', label: 'The one in use' },
  { value: 'all', label: 'All of them' },
]
const open = (pane: 'screen' | 'accessibility') => host.computerOpenPane(pane).catch((e: unknown) => toast.add({ title: 'Couldn\'t open System Settings', description: errorText(e), color: 'error' }))
</script>

<template>
  <SettingsSection
    title="Computer use"
    description="omp can see your windows, click, type and use their menus, when computer use is on for a session: the switch by its composer. It asks before anything that changes something, unless the session has Full access."
  >
    <div
      v-if="omp"
      class="set-card"
    >
      <SettingRow
        id="computer-enabled"
        label="Computer use in new sessions"
        description="On, new sessions start with it on. Each session's switch turns it on or off for that session only."
      >
        <USwitch
          :model-value="value('computer.enabled', false) === true"
          aria-label="Computer use in new sessions"
          @update:model-value="v => set('computer.enabled', v)"
        />
      </SettingRow>
      <SettingRow
        id="computer-takeover"
        label="Bringing a window forward"
        description="omp works in windows in the background, without your pointer or keyboard. Some windows take no input that way."
        stacked
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Bringing a window forward"
        >
          <button
            v-for="t in TAKEOVER"
            :key="t.value"
            type="button"
            role="radio"
            :title="t.description"
            :aria-checked="value('computer.takeover', 'fallback') === t.value"
            :class="{ on: value('computer.takeover', 'fallback') === t.value }"
            @click="set('computer.takeover', t.value)"
          >
            {{ t.label }}
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="computer-display"
        label="Screen"
        description="What a screenshot of the whole screen shows, with more than one display."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Screen"
        >
          <button
            v-for="d in DISPLAYS"
            :key="d.value"
            type="button"
            role="radio"
            :aria-checked="value('computer.display', 'active') === d.value"
            :class="{ on: value('computer.display', 'active') === d.value }"
            @click="set('computer.display', d.value)"
          >
            {{ d.label }}
          </button>
        </div>
      </SettingRow>
    </div>

    <template v-if="perms?.platform === 'macos'">
      <h3 class="mt-2 text-sm font-medium text-highlighted">
        Permissions
      </h3>
      <div class="set-card">
        <SettingRow
          id="computer-screen"
          label="Screen Recording"
          :description="perms.screen ? 'ompi has it: omp can see your windows.' : 'Missing: omp can\'t see your windows, and their titles read empty.'"
        >
          <UButton
            v-if="!perms.screen"
            label="Open System Settings"
            size="sm"
            variant="outline"
            color="neutral"
            @click="open('screen')"
          />
          <UIcon
            v-else
            name="i-lucide-check"
            class="size-4 text-success"
          />
        </SettingRow>
        <SettingRow
          id="computer-accessibility"
          label="Accessibility"
          :description="perms.accessibility ? 'ompi has it: omp can click, type and read controls.' : 'Missing: omp can look, but not click, type or read controls.'"
        >
          <UButton
            v-if="!perms.accessibility"
            label="Open System Settings"
            size="sm"
            variant="outline"
            color="neutral"
            @click="open('accessibility')"
          />
          <UIcon
            v-else
            name="i-lucide-check"
            class="size-4 text-success"
          />
        </SettingRow>
      </div>
      <p
        v-if="!perms.screen || !perms.accessibility"
        class="text-xs text-muted"
      >
        macOS asks for these from ompi, which starts omp. After you allow ompi there, quit ompi and open it again.
      </p>
    </template>
    <p
      v-else-if="perms?.platform === 'linux'"
      class="text-xs text-muted"
    >
      On Linux, omp needs X11 with XTEST, or on Wayland the desktop's remote-desktop permission, which it asks for the first time it sends input.
    </p>
  </SettingsSection>
</template>

<style scoped>
/* Appearance's segmented control (AppearanceSection.vue). */
.seg { display: flex; padding: 2px; border-radius: 8px; background: var(--ui-bg-elevated); }
.seg button { display: flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 6px; font-size: 13px; color: var(--ui-text-muted); transition: background-color .15s ease-out, color .15s ease-out; }
.seg button:hover { color: var(--ui-text-highlighted); }
.seg button.on { background: var(--ui-bg); color: var(--ui-text-highlighted); box-shadow: 0 1px 2px #0000001a; }
.seg button:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
</style>
