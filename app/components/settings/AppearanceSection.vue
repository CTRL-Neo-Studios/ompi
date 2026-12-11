<script setup lang="ts">
// Settings › Appearance: preset, theme and accent, the sidebar, the transcript, artifacts
// (`useSettings`).
import colors from 'tailwindcss/colors'
import { errorText } from '~/utils/background'
import { ACCENTS, FOLDS, PRESETS, SIDEBAR_PROJECTS, THEMES } from '~/utils/settings'
import type { Accent, Fold, Preset, Theme } from '~/utils/settings'

const { settings, update } = useSettings()
const toast = useToast()
const save = (p: Promise<void>) => p.catch((e: unknown) => toast.add({ title: 'Couldn\'t save the setting', description: errorText(e), color: 'error' }))
const appearance = computed(() => settings.value.appearance)
const transcript = computed(() => settings.value.transcript)

/** The 500 shade of each accent, for the swatches: from Tailwind's palette itself, as Nuxt UI
 *  takes an accent's shades. The stylesheet keeps only the palettes it uses. */
const swatch = (a: Accent) => (a === 'mono' ? 'var(--ui-text-highlighted)' : colors[a][500])
const accentName = (a: Accent) => (a === 'mono' ? 'Black and white' : a[0]!.toUpperCase() + a.slice(1))
</script>

<template>
  <SettingsSection
    title="Appearance"
    description="How ompi looks. omp's own theme in a terminal isn't affected."
  >
    <div class="set-card">
      <SettingRow
        id="preset"
        label="Preset"
        description="How much decoration the interface shows."
        stacked
      >
        <div
          class="grid w-full grid-cols-3 gap-2"
          role="radiogroup"
          aria-label="Preset"
        >
          <button
            v-for="p in PRESETS"
            :key="p.value"
            type="button"
            role="radio"
            class="tile"
            :class="{ on: appearance.preset === p.value }"
            :aria-checked="appearance.preset === p.value"
            :disabled="p.parked && appearance.preset !== p.value"
            @click="save(update('appearance', { preset: p.value as Preset }))"
          >
            <span class="text-sm font-medium text-highlighted">{{ p.label }}</span>
            <span class="text-xs text-muted">{{ p.description }}</span>
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="theme"
        label="Theme"
        description="Light, dark, or whichever your system is using."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Theme"
        >
          <button
            v-for="t in THEMES"
            :key="t.value"
            type="button"
            role="radio"
            :aria-checked="appearance.theme === t.value"
            :class="{ on: appearance.theme === t.value }"
            @click="save(update('appearance', { theme: t.value as Theme }))"
          >
            <UIcon
              :name="t.icon"
              class="size-3.5"
            />
            {{ t.label }}
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="accent"
        label="Accent"
        description="Marks status, the current item and slider heads."
        stacked
      >
        <div class="flex flex-wrap gap-2">
          <UTooltip
            v-for="a in ACCENTS"
            :key="a"
            :text="accentName(a)"
          >
            <button
              type="button"
              class="size-6 rounded-full ring-offset-2 ring-offset-(--ui-bg)"
              :class="appearance.accent === a ? 'ring-2 ring-(--ui-border-inverted)' : ''"
              :style="{ background: swatch(a) }"
              :aria-label="`Accent: ${accentName(a)}`"
              :aria-pressed="appearance.accent === a"
              @click="save(update('appearance', { accent: a }))"
            />
          </UTooltip>
        </div>
      </SettingRow>
    </div>

    <h3 class="mt-2 text-sm font-medium text-highlighted">
      Transcript
    </h3>
    <div class="set-card">
      <SettingRow
        id="fold-tools"
        label="Tool calls"
        description="Diffs and output under each call. Preview shows an edit's first lines and folds other output unless the call failed."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Tool calls"
        >
          <button
            v-for="f in FOLDS"
            :key="f.value"
            type="button"
            role="radio"
            :title="f.description"
            :aria-checked="transcript.tools === f.value"
            :class="{ on: transcript.tools === f.value }"
            @click="save(update('transcript', { tools: f.value as Fold }))"
          >
            {{ f.label }}
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="fold-thinking"
        label="Thinking"
        description="The model's reasoning before it answers. It opens while it streams either way."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Thinking"
        >
          <button
            v-for="f in FOLDS"
            :key="f.value"
            type="button"
            role="radio"
            :title="f.description"
            :aria-checked="transcript.thinking === f.value"
            :class="{ on: transcript.thinking === f.value }"
            @click="save(update('transcript', { thinking: f.value as Fold }))"
          >
            {{ f.label }}
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="fold-work"
        label="Fold work"
        description="A run of thinking and tool calls folds under one line: what it did and how long it took, with an icon for each kind of step. A click opens it. What the model says, asks or makes always shows."
      >
        <USwitch
          :model-value="transcript.work"
          aria-label="Fold work"
          @update:model-value="v => save(update('transcript', { work: v }))"
        />
      </SettingRow>
    </div>

    <h3 class="mt-2 text-sm font-medium text-highlighted">
      Sidebar
    </h3>
    <div class="set-card">
      <SettingRow
        id="sidebar-projects"
        label="Recent projects"
        description="How many of your most recently active projects the sidebar lists. Home has all of them; a project with a session open always shows."
      >
        <UInputNumber
          :model-value="settings.sidebar.projects"
          :min="SIDEBAR_PROJECTS.min"
          :max="SIDEBAR_PROJECTS.max"
          size="sm"
          class="w-28"
          aria-label="Recent projects"
          @update:model-value="v => v !== null && save(update('sidebar', { projects: v }))"
        />
      </SettingRow>
      <SettingRow
        id="sidebar-delete-empty"
        label="Delete empty sessions"
        description="omp writes a session each time it starts, used or not. Sessions nothing was asked in are never listed; with this on, they are deleted once untouched for a day."
      >
        <USwitch
          :model-value="settings.sidebar.deleteEmpty"
          aria-label="Delete empty sessions"
          @update:model-value="v => save(update('sidebar', { deleteEmpty: v }))"
        />
      </SettingRow>
    </div>

    <h3 class="mt-2 text-sm font-medium text-highlighted">
      Composer
    </h3>
    <div class="set-card">
      <SettingRow
        id="composer-markdown"
        label="Format Markdown as you type"
        description="Bold, italic, strikethrough, inline code, code blocks and lists take their look as you write their Markdown, and sent messages show as Markdown. The message goes out as you typed it, and pasted text stays plain."
      >
        <USwitch
          :model-value="settings.composer.markdown"
          aria-label="Format Markdown as you type"
          @update:model-value="v => save(update('composer', { markdown: v }))"
        />
      </SettingRow>
    </div>

    <h3 class="mt-2 text-sm font-medium text-highlighted">
      Artifacts
    </h3>
    <div class="set-card">
      <SettingRow
        id="artifacts-make"
        label="Artifacts on request"
        description="Ask omp for a page, document or program you want to keep, and it makes it as a file that opens beside the chat. Without asking, omp answers in the conversation. Off, omp isn't told about artifacts; ones it already made still show."
      >
        <USwitch
          :model-value="settings.artifacts.make"
          aria-label="Artifacts on request"
          @update:model-value="v => save(update('artifacts', { make: v }))"
        />
      </SettingRow>
    </div>
  </SettingsSection>
</template>

<style scoped>
.tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 12px;
  text-align: left;
  border-radius: 10px;
  background: var(--ui-bg);
  box-shadow: 0 0 0 1px var(--ui-border-muted);
  transition: box-shadow .15s ease-out, background-color .15s ease-out;
}
.tile:hover:enabled { box-shadow: 0 0 0 1px var(--ui-border-accented); }
.tile.on { box-shadow: 0 0 0 1.5px var(--ui-primary); }
.tile:disabled { opacity: .5; cursor: default; }
.tile:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
.seg { display: flex; padding: 2px; border-radius: 8px; background: var(--ui-bg-elevated); }
.seg button { display: flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 6px; font-size: 13px; color: var(--ui-text-muted); transition: background-color .15s ease-out, color .15s ease-out; }
.seg button:hover { color: var(--ui-text-highlighted); }
.seg button.on { background: var(--ui-bg); color: var(--ui-text-highlighted); box-shadow: 0 1px 2px #0000001a; }
.seg button:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
</style>
