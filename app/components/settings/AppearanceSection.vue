<script setup lang="ts">
// Settings › Appearance: layout, day or night, the palettes and the accent (plans/W31-palettes.md),
// the sidebar, the transcript, artifacts (`useSettings`, `usePalettes`).
import { invoke } from '@tauri-apps/api/core'
import { open, save as saveDialog } from '@tauri-apps/plugin-dialog'
import { errorText } from '~/utils/background'
import { vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { BUILT_IN, COLOUR_FIELDS, accentColour, isBuiltIn, paletteFile, readPaletteFile } from '~/utils/palettes'
import type { Palette } from '~/utils/palettes'
import type { AttachmentPolicy } from '~/utils/attachment-policy'
import { ACCENTS, ATTACHMENT_INCLUDE, ATTACHMENT_LIMITS, ATTACHMENT_OVERFLOW, LAYOUTS, MODES, SIDEBAR_PROJECTS, THOUGHT_LINES, TOOL_FOLDS, WORKING } from '~/utils/settings'
import type { Accent } from '~/utils/settings'
import { configArg } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'
import type { OmpConfigEntry } from '~/utils/omp/types'

const { settings, update, night } = useSettings()
const palettes = usePalettes()
const toast = useToast()
const save = (p: Promise<void>) => p.catch((e: unknown) => toast.add({ title: 'Couldn\'t save the setting', description: errorText(e), color: 'error' }))
const appearance = computed(() => settings.value.appearance)
const transcript = computed(() => settings.value.transcript)
const attachments = computed(() => settings.value.composer.attachments)
const setAttachments = (patch: Partial<AttachmentPolicy>) => save(update('composer', { attachments: { ...attachments.value, ...patch } }))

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
const RECAP_AFTER = [60, 120, 240].map(value => ({ value, label: `${value / 60} min` }))
const recapAfter = computed(() => Number(omp.value?.['recap.idleSeconds']?.value ?? 240))

/** Match useSettings even when a stored palette is missing. */
const chosen = computed(() => ({
  day: palettes.find(appearance.value.day) ?? BUILT_IN[0]!,
  night: palettes.find(appearance.value.night) ?? BUILT_IN[1]!,
}))
const inUse = computed(() => (night.value ? chosen.value.night : chosen.value.day))
const swatch = (a: Accent) => (a === 'mono' ? 'var(--ui-text-highlighted)' : accentColour(inUse.value, a === 'palette' ? undefined : a))
const accentName = (a: Accent) => (a === 'palette' ? 'The palette\'s own' : a === 'mono' ? 'Black and white' : a[0]!.toUpperCase() + a.slice(1))

/** A palette's nine colours, as its tile shows them. */
const strip = (p: Palette) => COLOUR_FIELDS.map(f => (f.key === 'accent' ? accentColour(p) : p.colors[f.key]))
const use = (when: 'day' | 'night', id: string) => save(update('appearance', { [when]: id }))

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
      { label: 'Use by day', icon: 'i-lucide-sun', disabled: chosen.value.day.id === p.id, onSelect: () => use('day', p.id) },
      { label: 'Use by night', icon: 'i-lucide-moon', disabled: chosen.value.night.id === p.id, onSelect: () => use('night', p.id) },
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
    description="Layouts and colours don’t change omp’s terminal theme."
  >
    <div class="set-card">
      <SettingRow
        id="layout"
        label="Layout"
        stacked
      >
        <div
          class="layouts grid w-full gap-2"
          role="radiogroup"
          aria-label="Layout"
        >
          <label
            v-for="l in LAYOUTS"
            :key="l.value"
            class="tile"
            :class="{ on: appearance.layout === l.value }"
            :title="l.description"
          >
            <input
              type="radio"
              name="appearance-layout"
              class="sr-only"
              :checked="appearance.layout === l.value"
              :aria-description="l.description"
              @change="save(update('appearance', { layout: l.value }))"
            >
            <span
              class="preview"
              :class="l.value"
              aria-hidden="true"
            >
              <i class="question" />
              <i class="answer" />
              <i class="draft" />
            </span>
            <span class="flex items-center justify-between gap-1 px-1 text-sm font-medium text-highlighted">
              {{ l.label }}
              <UIcon
                v-if="appearance.layout === l.value"
                name="i-lucide-check"
                class="size-3.5 shrink-0"
              />
            </span>
          </label>
        </div>
      </SettingRow>
      <SettingRow
        id="mode"
        label="Day or night"
        :description="appearance.mode === 'system' ? `Following your system: ${night ? 'night' : 'day'}.` : undefined"
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Day or night"
        >
          <label
            v-for="m in MODES"
            :key="m.value"
          >
            <input
              type="radio"
              name="appearance-mode"
              class="sr-only"
              :checked="appearance.mode === m.value"
              @change="save(update('appearance', { mode: m.value }))"
            >
            <UIcon
              :name="m.icon"
              class="size-3.5"
            />
            {{ m.label }}
          </label>
        </div>
      </SettingRow>
      <SettingRow
        id="palettes"
        label="Palettes"
        stacked
      >
        <div class="w-full min-w-0">
          <div class="pair grid grid-cols-2 gap-3">
            <div
              v-for="when in (['day', 'night'] as const)"
              :key="when"
              class="min-w-0"
            >
              <div class="mb-1 flex items-center gap-1.5 text-xs text-muted">
                <UIcon
                  :name="when === 'day' ? 'i-lucide-sun' : 'i-lucide-moon'"
                  class="size-3.5"
                />
                {{ when === 'day' ? 'Day' : 'Night' }}
                <span
                  v-if="night === (when === 'night')"
                  class="ml-auto text-toned"
                >In use</span>
              </div>
              <USelect
                :model-value="chosen[when].id"
                :items="palettes.all.value"
                label-key="name"
                value-key="id"
                :aria-label="when === 'day' ? 'Day palette' : 'Night palette'"
                class="w-full"
                size="sm"
                @update:model-value="id => use(when, id)"
              >
                <template #item-leading="{ item }">
                  <span
                    class="size-3 shrink-0 rounded-full ring ring-accented"
                    :style="{ background: item.colors.panel, border: `3px solid ${accentColour(item)}` }"
                  />
                </template>
              </USelect>
              <div class="strip mt-2">
                <i
                  v-for="(c, i) in strip(chosen[when])"
                  :key="i"
                  :style="{ background: c }"
                />
              </div>
            </div>
          </div>
          <details class="mt-1">
            <summary>Manage and import palettes</summary>
            <div class="gallery grid gap-2 py-2">
              <div
                v-for="p in palettes.all.value"
                :key="p.id"
                v-menu="() => menuOf(p)"
                class="pal"
                :class="{ on: p.id === inUse.id }"
                :data-palette="p.id"
              >
                <div class="flex items-center gap-1">
                  <span
                    class="min-w-0 flex-1 truncate text-xs text-highlighted"
                    :title="p.name"
                  >{{ p.name }}</span>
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
                <div class="strip">
                  <i
                    v-for="(c, i) in strip(p)"
                    :key="i"
                    :style="{ background: c }"
                  />
                </div>
              </div>
            </div>
            <div
              v-if="!editing"
              class="flex flex-wrap gap-2 pt-1"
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
          </details>
          <PaletteEditor
            v-if="editing"
            :key="editing.id"
            class="mt-2"
            :palette="editing"
            @close="editing = undefined"
          />
        </div>
      </SettingRow>
      <SettingRow
        id="accent"
        label="Accent"
        :description="appearance.accent === 'palette' ? 'Each palette uses its own accent.' : `${accentName(appearance.accent)} for every palette.`"
        stacked
      >
        <div
          class="flex flex-wrap gap-2.5 py-1"
          role="radiogroup"
          aria-label="Accent"
        >
          <label
            v-for="a in ACCENTS"
            :key="a"
            class="relative grid place-items-center"
          >
            <UTooltip :text="accentName(a)">
              <input
                type="radio"
                name="appearance-accent"
                class="accent size-6 appearance-none rounded-full"
                :style="{ background: swatch(a) }"
                :aria-label="`Accent: ${accentName(a)}`"
                :checked="appearance.accent === a"
                @change="save(update('appearance', { accent: a }))"
              >
            </UTooltip>
            <UIcon
              v-if="a === 'palette'"
              name="i-lucide-palette"
              class="pointer-events-none absolute size-3.5 text-(--ui-bg)"
            />
          </label>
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
        description="Preview shows the start of edits and failures. Hidden keeps questions, failures and results for review. You can also hide calls per session."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Tool calls"
        >
          <label
            v-for="f in TOOL_FOLDS"
            :key="f.value"
            :title="f.description"
          >
            <input
              type="radio"
              name="transcript-tools"
              class="sr-only"
              :checked="transcript.tools === f.value"
              @change="save(update('transcript', { tools: f.value }))"
            >
            {{ f.label }}
          </label>
        </div>
      </SettingRow>
      <SettingRow
        id="fold-thinking"
        label="Thinking"
        description="How much to show after streaming. Click a thought to read it all."
      >
        <div
          class="seg"
          role="radiogroup"
          aria-label="Thinking"
        >
          <label
            v-for="f in THOUGHT_LINES"
            :key="f.value"
            :title="f.description"
          >
            <input
              type="radio"
              name="transcript-thinking"
              class="sr-only"
              :checked="transcript.thinking === f.value"
              @change="save(update('transcript', { thinking: f.value }))"
            >
            {{ f.label }}
          </label>
        </div>
      </SettingRow>
      <SettingRow
        id="fold-work"
        label="Fold work"
        description="Group thoughts and calls under a step count and elapsed time. Expanded calls stay open."
      >
        <USwitch
          :model-value="transcript.work"
          aria-label="Fold work"
          @update:model-value="v => save(update('transcript', { work: v }))"
        />
      </SettingRow>
      <details>
        <summary>
          Folded work details
          <span>{{ transcript.work ? WORKING.find(w => w.value === transcript.working)?.label : 'Fold work is off' }}</span>
        </summary>
        <SettingRow
          id="work-shape"
          label="While omp works"
          description="Segments: each thought and its calls, latest open. Thoughts: no calls. Steps: the last three steps with all calls."
        >
          <div
            class="seg"
            role="radiogroup"
            aria-label="While omp works"
          >
            <label
              v-for="w in WORKING"
              :key="w.value"
              :title="w.description"
            >
              <input
                type="radio"
                name="transcript-working"
                class="sr-only"
                :disabled="!transcript.work"
                :checked="transcript.working === w.value"
                @change="save(update('transcript', { working: w.value }))"
              >
              {{ w.label }}
            </label>
          </div>
        </SettingRow>
        <SettingRow
          id="work-rail"
          label="Rail"
          description="Connect the steps with a line and mark each thought with a dot."
        >
          <USwitch
            :model-value="transcript.rail"
            :disabled="!transcript.work"
            aria-label="Rail"
            @update:model-value="v => save(update('transcript', { rail: v }))"
          />
        </SettingRow>
      </details>
    </div>

    <h3 class="mt-2 text-sm font-medium text-highlighted">
      Workspace
    </h3>
    <div class="set-card">
      <SettingRow
        id="browser-live"
        label="Show omp's browser live"
        description="In new sessions, use the live page in a floating window or the sidebar. Turn off to see screenshots instead."
      >
        <USwitch
          :model-value="settings.browser.live"
          aria-label="Show omp's browser live"
          @update:model-value="v => save(update('browser', { live: v }))"
        />
      </SettingRow>
      <SettingRow
        id="sidebar-projects"
        label="Recent projects"
        description="How many to list in the sidebar. Open projects always show. Home lists them all."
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
        description="Delete sessions with no prompts after a day of inactivity. They stay hidden either way."
      >
        <USwitch
          :model-value="settings.sidebar.deleteEmpty"
          aria-label="Delete empty sessions"
          @update:model-value="v => save(update('sidebar', { deleteEmpty: v }))"
        />
      </SettingRow>
      <SettingRow
        id="artifacts-make"
        label="Artifacts on request"
        description="Tell omp to make files that open beside the chat when you ask. Turning this off keeps existing artifacts."
      >
        <USwitch
          :model-value="settings.artifacts.make"
          aria-label="Artifacts on request"
          @update:model-value="v => save(update('artifacts', { make: v }))"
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
        description="Format selected text and show long pastes and images as chips. Turn off for plain text in the composer and your messages."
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
        description="In Clean and Digitization, light follows the caret, selection or pointer and drifts at rest. Reduced motion keeps it still."
      >
        <USwitch
          :model-value="settings.composer.living"
          aria-label="Living composer"
          @update:model-value="v => save(update('composer', { living: v }))"
        />
      </SettingRow>
      <details>
        <summary>Attachments <span>UTF-8 text files you drop, paste as files or pick</span></summary>
        <SettingRow
          id="attachment-limit"
          label="Maximum text file size"
          description="Per file. Unlimited removes only this size limit. Model and transfer limits still apply."
        >
          <USelect
            :items="ATTACHMENT_LIMITS"
            :model-value="attachments.limit"
            size="sm"
            class="w-44"
            aria-label="Maximum text file size"
            @update:model-value="v => setAttachments({ limit: v })"
          />
        </SettingRow>
        <SettingRow
          id="attachment-include"
          label="Include full contents"
          :description="attachments.include === 'preview'
            ? 'Send only the first 8 KiB of each file, or less for shorter files.'
            : attachments.include === 'always'
              ? 'Keep the draft unless all files fit in one request. Confirm full files over 5 MiB before sending.'
              : 'Send all files in full when they fit. Confirm full files over 5 MiB before sending.'"
        >
          <USelect
            :items="ATTACHMENT_INCLUDE"
            :model-value="attachments.include"
            size="sm"
            class="w-44"
            aria-label="Include full contents"
            @update:model-value="v => setAttachments({ include: v })"
          />
        </SettingRow>
        <SettingRow
          v-if="attachments.include === 'auto'"
          id="attachment-overflow"
          label="When context is insufficient"
          description="Progressive reading lets the model request one part at a time. Refuse keeps your draft unsent."
        >
          <USelect
            :items="ATTACHMENT_OVERFLOW"
            :model-value="attachments.overflow"
            size="sm"
            class="w-44"
            aria-label="When context is insufficient"
            @update:model-value="v => setAttachments({ overflow: v })"
          />
        </SettingRow>
      </details>
      <details v-if="omp">
        <summary>Suggestions and recaps <span>Shared with omp in the terminal</span></summary>
        <SettingRow
          id="composer-suggest"
          label="Suggest my next message"
          description="In new sessions, make one short model request after each turn. Press Tab in the empty composer to accept the suggestion."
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
          description="Make one short model request after a pause. The recap stays until your next message."
        >
          <div class="flex flex-wrap items-center gap-3">
            <URadioGroup
              :items="RECAP_AFTER"
              :model-value="recapAfter"
              :disabled="!ompOn('recap.enabled')"
              orientation="horizontal"
              size="sm"
              loop
              aria-label="Recap after"
              @update:model-value="v => setOmp('recap.idleSeconds', v)"
            />
            <USwitch
              :model-value="ompOn('recap.enabled')"
              aria-label="Recap after a pause"
              @update:model-value="v => setOmp('recap.enabled', v)"
            />
          </div>
        </SettingRow>
      </details>
    </div>
  </SettingsSection>
</template>

<style scoped>
.layouts { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.tile, .pal { min-width: 0; padding: 6px; border-radius: 9px; background: var(--ui-bg); box-shadow: 0 0 0 1px var(--ui-border); }
.tile { position: relative; display: grid; gap: 5px; }
.tile:hover, .pal:hover { box-shadow: 0 0 0 1px var(--ui-border-accented); }
.tile.on, .pal.on { box-shadow: 0 0 0 1.5px var(--ui-primary); }
.tile:has(:focus-visible), .accent:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 3px; }

/* The same exchange on four canvases, in the colours currently in use. */
.preview {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 8% 5px 29%;
  background: linear-gradient(to right, var(--ground) 22%, var(--ui-bg) 22%);
  border-radius: 5px;
  box-shadow: inset 0 0 0 1px var(--ui-border);
  overflow: hidden;
}
.preview::before {
  content: '';
  position: absolute;
  inset: 11px auto auto 4%;
  width: 14%;
  height: 3px;
  border-radius: 2px;
  background: var(--ui-primary);
  box-shadow: 0 7px var(--ui-border-accented), 0 14px var(--ui-border-accented);
}
.question { align-self: flex-end; width: 57%; height: 8px; border-radius: 4px; background: color-mix(in srgb, var(--ui-primary) 24%, var(--ui-bg)); }
.answer { width: 80%; height: 7px; background: linear-gradient(var(--ui-text-muted) 0 2px, transparent 2px), linear-gradient(var(--ui-text-dimmed) 0 0) left bottom / 68% 2px no-repeat; }
.draft { height: 12px; border: 1px solid var(--ui-border-accented); border-radius: 4px; }
.clean .draft {
  background: radial-gradient(ellipse at 30% 100%, color-mix(in srgb, var(--ui-primary) 46%, transparent), transparent 70%), var(--glass);
  box-shadow: 0 1px 4px var(--edge), inset 0 1px var(--shine);
}
.digitization::after {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--ui-primary);
  mask: url('/bayer-edge.svg') left / 32px 4px repeat-y;
  opacity: .45;
}
.digitization .draft { background: radial-gradient(var(--ui-primary) 1px, transparent 1px) 0 0 / 3px 3px; }
.technical { background: radial-gradient(var(--ui-border-accented) .7px, transparent 1px) 0 0 / 5px 5px, var(--ground); }
.technical, .technical .draft { border-radius: 0; }
.technical .question { align-self: flex-start; border-radius: 0; border-left: 2px solid var(--ui-text); }
.technical .draft { background: var(--glass); font: 10px/10px var(--font-mono); color: var(--ui-primary); padding-left: 2px; }
.technical .draft::before { content: '>'; }

.strip { display: flex; height: 8px; border-radius: 3px; overflow: hidden; box-shadow: 0 0 0 1px var(--ui-border); }
.strip i { flex: 1; }
.gallery { grid-template-columns: repeat(auto-fit, minmax(min(164px, 100%), 1fr)); }
.pal { padding: 2px 8px 8px; }
.pal .strip { margin-top: 3px; }
.accent { box-shadow: inset 0 0 0 1px var(--ui-border); }
.accent:checked { box-shadow: 0 0 0 2px var(--ui-bg), 0 0 0 4px var(--ui-border-inverted); }
.accent:checked:focus-visible { outline-offset: 5px; }

summary { padding: 9px 0; color: var(--ui-text-toned); font-size: 13px; cursor: pointer; }
summary:hover { color: var(--ui-text-highlighted); }
summary span { margin-inline-start: 6px; font-size: 12px; color: var(--ui-text-muted); }
summary:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
details .set-row { border-top: 1px solid var(--ui-border-muted); }
.seg { display: flex; flex-wrap: wrap; padding: 2px; border-radius: 8px; background: var(--ui-bg-elevated); }
.seg label { display: flex; align-items: center; justify-content: center; gap: 5px; padding: 4px 8px; border-radius: 6px; font-size: 13px; color: var(--ui-text-toned); }
.seg label:hover { color: var(--ui-text-highlighted); }
.seg label:has(:checked) { background: var(--ui-bg); color: var(--ui-text-highlighted); box-shadow: 0 1px 2px var(--edge); }
.seg label:has(:disabled) { opacity: .55; }
.seg label:has(:focus-visible) { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }

@container preferences (width < 540px) {
  .layouts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .seg label { padding-inline: 6px; }
}
@container preferences (width < 400px) {
  .pair { grid-template-columns: 1fr; }
  .seg:has(label:nth-child(4)) { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }
  .editor :deep([aria-label="Code theme"]), .editor :deep(.flex-1) { min-width: 0; }
}
</style>
