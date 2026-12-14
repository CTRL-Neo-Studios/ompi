<script setup lang="ts">
// Settings › Appearance: layout, day or night, the palettes and the accent (plans/W31-palettes.md),
// the sidebar, the transcript, artifacts (`useSettings`, `usePalettes`).
import { invoke } from '@tauri-apps/api/core'
import { open, save as saveDialog } from '@tauri-apps/plugin-dialog'
import colors from 'tailwindcss/colors'
import { errorText } from '~/utils/background'
import { vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { BUILT_IN, COLOUR_FIELDS, accentColour, isBuiltIn, paletteFile, readPaletteFile } from '~/utils/palettes'
import type { Palette } from '~/utils/palettes'
import { ACCENTS, LAYOUTS, MODES, SIDEBAR_PROJECTS, THOUGHT_LINES, TOOL_FOLDS, WORKING } from '~/utils/settings'
import type { Accent, Layout, DayNight, ToolFold } from '~/utils/settings'
import { configArg } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'
import type { OmpConfigEntry } from '~/utils/omp/types'

const { settings, update, night } = useSettings()
const palettes = usePalettes()
const toast = useToast()
const save = (p: Promise<void>) => p.catch((e: unknown) => toast.add({ title: 'Couldn\'t save the setting', description: errorText(e), color: 'error' }))
const appearance = computed(() => settings.value.appearance)
const transcript = computed(() => settings.value.transcript)

/** omp's own keys for the empty composer (plans/W35-empty-composer.md §3.4), so its terminal
 *  and ompi agree. Read when the section opens; omp stores and checks each change. */
const omp = ref<Record<string, OmpConfigEntry>>()
onMounted(() => host.ompConfigList().then(c => (omp.value = c), () => undefined))
const ompOn = (key: string) => omp.value?.[key]?.value !== false
async function setOmp(key: string, value: unknown) {
  try {
    const entry = await host.ompConfigSet(key, configArg(omp.value?.[key]?.type ?? 'string', value))
    if (omp.value) omp.value[key] = entry
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t save the setting', description: errorText(e), color: 'error' })
  }
}
const RECAP_AFTER = [60, 120, 240]
const recapAfter = computed(() => Number(omp.value?.['recap.idleSeconds']?.value ?? 240))

/** The palette in use now, as `useSettings` puts it on the page. */
const inUse = computed(() => palettes.find(night.value ? appearance.value.night : appearance.value.day) ?? BUILT_IN[night.value ? 1 : 0]!)

/** Each accent's swatch: Tailwind's 500 shade, as Nuxt UI takes an accent's shades (the
 *  stylesheet keeps only the palettes it uses); the palette's own as it shows now. */
const swatch = (a: Accent) => (a === 'palette' ? accentColour(inUse.value) : a === 'mono' ? 'var(--ui-text-highlighted)' : colors[a][500])
const accentName = (a: Accent) => (a === 'palette' ? 'The palette\'s own' : a === 'mono' ? 'Black and white' : a[0]!.toUpperCase() + a.slice(1))

/** A palette's nine colours, as its tile shows them. */
const strip = (p: Palette) => COLOUR_FIELDS.map(f => (f.key === 'accent' ? accentColour(p) : p.colors[f.key]))
const use = (when: 'day' | 'night', p: Palette) => save(update('appearance', { [when]: p.id }))

/** The palette open in the editor: a stored one, or a new one not kept until saved. */
const editing = ref<Palette>()
const copyOf = (p: Palette, name: string): Palette => ({ ...structuredClone(toRaw(p)), id: crypto.randomUUID(), name })

async function exportPalette(p: Palette) {
  const path = await saveDialog({ title: 'Export palette', defaultPath: `${p.name.replace(/[^\w-]+/g, '-')}.json`, filters: [{ name: 'Palette', extensions: ['json'] }] })
  if (!path) return
  await invoke('palette_write', { path, content: paletteFile(p) })
  toast.add({ title: 'Palette exported', description: path, icon: 'i-lucide-check' })
}

async function importPalettes() {
  const paths = await open({ title: 'Import palettes', multiple: true, filters: [{ name: 'Palette', extensions: ['json'] }] })
  const found: Palette[] = []
  for (const path of paths ?? []) {
    try {
      found.push(...readPaletteFile(await invoke<string>('palette_read', { path })))
    }
    catch (e) {
      toast.add({ title: `Couldn't import ${path.split(/[\\/]/).pop()}`, description: errorText(e), color: 'error' })
    }
  }
  if (!found.length) return
  await palettes.save(...found)
  toast.add({ title: found.length === 1 ? `Imported ${found[0]!.name}` : `Imported ${found.length} palettes`, icon: 'i-lucide-check' })
}

/** Deleting one in use puts the built-in Light or Dark in its place; Undo puts it all back. */
async function remove(p: Palette) {
  const was = { day: appearance.value.day, night: appearance.value.night }
  const instead = { ...was.day === p.id && { day: 'light' }, ...was.night === p.id && { night: 'dark' } }
  if (Object.keys(instead).length) await update('appearance', instead)
  await palettes.remove(p.id)
  toast.add({
    title: `Deleted ${p.name}`,
    icon: 'i-lucide-trash-2',
    actions: [{ label: 'Undo', onClick: () => void palettes.save(p).then(() => update('appearance', was)).catch((e: unknown) => toast.add({ title: 'Couldn\'t put it back', description: errorText(e), color: 'error' })) }],
  })
}

const run = (what: string, f: () => Promise<void>) => () => f().catch((e: unknown) => toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' }))
function menuOf(p: Palette): MenuItems {
  const own = !isBuiltIn(p.id)
  return [
    [
      { label: 'Use by day', icon: 'i-lucide-sun', disabled: appearance.value.day === p.id, onSelect: () => use('day', p) },
      { label: 'Use by night', icon: 'i-lucide-moon', disabled: appearance.value.night === p.id, onSelect: () => use('night', p) },
    ],
    [
      ...own ? [{ label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => (editing.value = p) }] : [],
      { label: 'Duplicate', icon: 'i-lucide-copy', onSelect: () => (editing.value = copyOf(p, `${p.name} copy`)) },
      { label: 'Export…', icon: 'i-lucide-upload', onSelect: run('export the palette', () => exportPalette(p)) },
    ],
    ...own ? [[{ label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: run('delete the palette', () => remove(p)) }]] : [],
  ]
}
</script>

<template>
  <SettingsSection
    title="Appearance"
    description="How ompi looks. omp's own theme in a terminal isn't affected."
  >
    <div class="set-card">
      <SettingRow
        id="layout"
        label="Layout"
        description="How much decoration the interface shows. Any palette goes with any layout."
        stacked
      >
        <div
          class="grid w-full grid-cols-3 gap-2"
          role="radiogroup"
          aria-label="Layout"
        >
          <button
            v-for="l in LAYOUTS"
            :key="l.value"
            type="button"
            role="radio"
            class="tile"
            :class="{ on: appearance.layout === l.value }"
            :aria-checked="appearance.layout === l.value"
            @click="save(update('appearance', { layout: l.value as Layout }))"
          >
            <span class="text-sm font-medium text-highlighted">{{ l.label }}</span>
            <span class="text-xs text-muted">{{ l.description }}</span>
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="mode"
        label="Day or night"
        description="The day's palette, the night's, or as your system is."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Day or night"
        >
          <button
            v-for="m in MODES"
            :key="m.value"
            type="button"
            role="radio"
            :aria-checked="appearance.mode === m.value"
            :class="{ on: appearance.mode === m.value }"
            @click="save(update('appearance', { mode: m.value as DayNight }))"
          >
            <UIcon
              :name="m.icon"
              class="size-3.5"
            />
            {{ m.label }}
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="palettes"
        label="Palettes"
        description="The colours ompi is drawn in: one by day, one by night."
        stacked
      >
        <div class="flex w-full flex-col gap-3">
          <div class="grid grid-cols-3 gap-2">
            <div
              v-for="p in palettes.all.value"
              :key="p.id"
              v-menu="() => menuOf(p)"
              class="pal"
              :class="{ on: p.id === inUse.id }"
              :data-palette="p.id"
            >
              <div class="flex items-center gap-0.5">
                <div class="strip">
                  <i
                    v-for="(c, i) in strip(p)"
                    :key="i"
                    :style="{ background: c }"
                  />
                </div>
                <UTooltip
                  v-for="when in (['day', 'night'] as const)"
                  :key="when"
                  :text="appearance[when] === p.id ? `In use by ${when}` : `Use by ${when}`"
                >
                  <UButton
                    :icon="when === 'day' ? 'i-lucide-sun' : 'i-lucide-moon'"
                    size="xs"
                    :color="appearance[when] === p.id ? 'primary' : 'neutral'"
                    :variant="appearance[when] === p.id ? 'soft' : 'ghost'"
                    :aria-label="`Use ${p.name} by ${when}`"
                    :aria-pressed="appearance[when] === p.id"
                    @click="use(when, p)"
                  />
                </UTooltip>
                <UDropdownMenu :items="menuOf(p)">
                  <UButton
                    icon="i-lucide-ellipsis"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    :aria-label="`More for ${p.name}`"
                  />
                </UDropdownMenu>
              </div>
              <span class="truncate text-sm text-highlighted">{{ p.name }}</span>
            </div>
          </div>
          <PaletteEditor
            v-if="editing"
            :key="editing.id"
            :palette="editing"
            @close="editing = undefined"
          />
          <div
            v-else
            class="flex gap-2"
          >
            <UButton
              label="New palette"
              icon="i-lucide-plus"
              size="sm"
              color="neutral"
              variant="soft"
              @click="editing = copyOf(inUse, 'New palette')"
            />
            <UButton
              label="Import…"
              icon="i-lucide-download"
              size="sm"
              color="neutral"
              variant="ghost"
              @click="run('import palettes', importPalettes)()"
            />
          </div>
        </div>
      </SettingRow>
      <SettingRow
        id="accent"
        label="Accent"
        description="Marks status, the current item and slider heads. The palette's own, or one in its place for every palette."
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
              class="flex size-6 items-center justify-center rounded-full ring-offset-2 ring-offset-(--ui-bg)"
              :class="appearance.accent === a ? 'ring-2 ring-(--ui-border-inverted)' : ''"
              :style="{ background: swatch(a) }"
              :aria-label="`Accent: ${accentName(a)}`"
              :aria-pressed="appearance.accent === a"
              @click="save(update('appearance', { accent: a }))"
            >
              <UIcon
                v-if="a === 'palette'"
                name="i-lucide-palette"
                class="size-3.5 text-(--ui-bg)"
              />
            </button>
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
        description="Diffs and output under each call. Preview shows an edit's first lines and folds other output unless the call failed. Hidden shows only what omp writes, once its work is done; the conversation's header can hide them for one session."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Tool calls"
        >
          <button
            v-for="f in TOOL_FOLDS"
            :key="f.value"
            type="button"
            role="radio"
            :title="f.description"
            :aria-checked="transcript.tools === f.value"
            :class="{ on: transcript.tools === f.value }"
            @click="save(update('transcript', { tools: f.value as ToolFold }))"
          >
            {{ f.label }}
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="fold-thinking"
        label="Thinking"
        description="A thought shows as its own words, dimmed: how many of its lines before a click opens the rest. While it streams it shows in full either way."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Thinking"
        >
          <button
            v-for="f in THOUGHT_LINES"
            :key="f.value"
            type="button"
            role="radio"
            :title="f.description"
            :aria-checked="transcript.thinking === f.value"
            :class="{ on: transcript.thinking === f.value }"
            @click="save(update('transcript', { thinking: f.value }))"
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
      <SettingRow
        id="work-shape"
        label="While omp works"
        description="What a run shows before its turn is over. Segments: each thought on a line with what it led to, the newest part open. Thoughts: thoughts only. Steps: the last three steps with every call."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="While omp works"
        >
          <button
            v-for="w in WORKING"
            :key="w.value"
            type="button"
            role="radio"
            :title="w.description"
            :disabled="!transcript.work"
            :aria-checked="transcript.working === w.value"
            :class="{ on: transcript.working === w.value }"
            @click="save(update('transcript', { working: w.value }))"
          >
            {{ w.label }}
          </button>
        </div>
      </SettingRow>
      <SettingRow
        id="work-rail"
        label="Rail"
        description="A hairline down a run's rows, with a dot for each thought in place of its icon."
      >
        <USwitch
          :model-value="transcript.rail"
          :disabled="!transcript.work"
          aria-label="Rail"
          @update:model-value="v => save(update('transcript', { rail: v }))"
        />
      </SettingRow>
    </div>

    <h3 class="mt-2 text-sm font-medium text-highlighted">
      Browser
    </h3>
    <div class="set-card">
      <SettingRow
        id="browser-live"
        label="Show omp's browser live"
        description="The page omp works in shows in a small window over the conversation, and in its sidebar tab, and you can use it. Off, omp browses out of sight and you see its screenshots. Applies to sessions started after the change."
      >
        <USwitch
          :model-value="settings.browser.live"
          aria-label="Show omp's browser live"
          @update:model-value="v => save(update('browser', { live: v }))"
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
      <SettingRow
        id="composer-living"
        label="Living composer"
        description="The glow in the composer follows your caret and what you select, lifts as you type, wanders while omp works, answers how a run ended, and breathes when nothing is going on. Default layout; still with reduced motion."
      >
        <USwitch
          :model-value="settings.composer.living"
          aria-label="Living composer"
          @update:model-value="v => save(update('composer', { living: v }))"
        />
      </SettingRow>
      <SettingRow
        v-if="settings.composer.living"
        id="composer-pointer"
        label="Plays with the pointer"
        description="Experimental: the glow leans towards the pointer when it is near the composer."
      >
        <USwitch
          :model-value="settings.composer.pointerPlay"
          aria-label="Plays with the pointer"
          @update:model-value="v => save(update('composer', { pointerPlay: v }))"
        />
      </SettingRow>
      <template v-if="omp">
        <SettingRow
          id="composer-suggest"
          label="Suggest my next message"
          description="After each turn, the empty composer shows the message omp thinks you'll send next; Tab puts it in. One short request on the session's model after each turn. omp's own setting, which its terminal uses too; sessions started after the change follow it."
        >
          <USwitch
            :model-value="ompOn('composer.predictions')"
            aria-label="Suggest my next message"
            @update:model-value="v => setOmp('composer.predictions', v)"
          />
        </SettingRow>
        <SettingRow
          id="composer-recap"
          label="Recap after a pause"
          description="A conversation left alone says where things stand, in one muted line at its end, until your next message. One short request on the session's model after a pause. omp's own setting, which its terminal uses too."
        >
          <div class="flex items-center gap-2">
            <div
              class="seg"
              role="radiogroup"
              aria-label="Recap after"
            >
              <button
                v-for="s in RECAP_AFTER"
                :key="s"
                type="button"
                role="radio"
                :disabled="!ompOn('recap.enabled')"
                :aria-checked="recapAfter === s"
                :class="{ on: recapAfter === s }"
                @click="setOmp('recap.idleSeconds', s)"
              >
                {{ s / 60 }} min
              </button>
            </div>
            <USwitch
              :model-value="ompOn('recap.enabled')"
              aria-label="Recap after a pause"
              @update:model-value="v => setOmp('recap.enabled', v)"
            />
          </div>
        </SettingRow>
      </template>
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
.pal { display: flex; flex-direction: column; gap: 4px; padding: 6px 6px 8px 10px; border-radius: 10px; background: var(--ui-bg); box-shadow: 0 0 0 1px var(--ui-border-muted); transition: box-shadow .15s ease-out; }
.pal:hover { box-shadow: 0 0 0 1px var(--ui-border-accented); }
.pal.on { box-shadow: 0 0 0 1.5px var(--ui-primary); }
.strip { display: flex; flex: 1; height: 14px; margin-right: 4px; border-radius: 4px; overflow: hidden; box-shadow: inset 0 0 0 1px var(--ui-border-muted); }
.strip i { flex: 1; }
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
