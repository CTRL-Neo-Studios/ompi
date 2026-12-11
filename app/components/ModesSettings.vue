<script setup lang="ts">
// Custom modes: create, edit, delete. Build and Plan are built in and not listed here.
import type { Mode } from '~/utils/modes'
import { errorText } from '~/utils/background'
import { vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'

const modes = useModes()
const toast = useToast()

// The select can't hold an empty string: KEEP stands for "no thinking level of its own".
const KEEP = 'keep'
const THINKING = [KEEP, 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const draft = ref<Mode>()
const confirmRemove = ref<Mode>()

function edit(m?: Mode) {
  draft.value = m ? { ...m } : { id: crypto.randomUUID(), name: '', plan: false, instructions: '' }
}

async function save() {
  if (!draft.value) return
  try {
    await modes.save(draft.value)
    draft.value = undefined
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t save the mode', description: errorText(e), color: 'error' })
  }
}

async function remove() {
  const m = confirmRemove.value
  confirmRemove.value = undefined
  if (m) await modes.remove(m.id)
}
const modeMenu = (m: Mode): MenuItems => [
  [{ label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => edit(m) }],
  [{ label: 'Delete', icon: 'i-lucide-trash', color: 'error', onSelect: () => (confirmRemove.value = m) }],
]
</script>

<template>
  <SettingsSection
    title="Modes"
    description="Instructions that join the system prompt of every request while the mode is on, with an optional model and thinking level to switch to. Build and Plan are built in."
  >
    <template #actions>
      <UButton
        v-if="!draft"
        label="New mode"
        icon="i-lucide-plus"
        size="sm"
        variant="soft"
        @click="edit()"
      />
    </template>

    <p
      v-if="!modes.custom.value.length && !draft"
      class="text-sm text-dimmed"
    >
      No modes of your own yet.
    </p>
    <ul
      v-if="modes.custom.value.length"
      class="set-card"
    >
      <li
        v-for="m in modes.custom.value"
        :id="`setting-mode-${m.id}`"
        :key="m.id"
        v-menu="() => modeMenu(m)"
        class="flex items-start gap-3 py-3"
      >
        <UIcon
          :name="m.icon ?? 'i-lucide-sparkles'"
          class="mt-0.5 size-4 shrink-0 text-muted"
        />
        <div class="min-w-0 flex-1">
          <div class="text-sm font-medium text-highlighted">
            {{ m.name }}
          </div>
          <div class="truncate text-xs text-muted">
            {{ [m.model, m.thinking && `thinking ${m.thinking}`, m.instructions?.split('\n')[0]].filter(Boolean).join(' · ') }}
          </div>
        </div>
        <UButton
          icon="i-lucide-pencil"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Edit mode"
          @click="edit(m)"
        />
        <UButton
          icon="i-lucide-trash"
          size="xs"
          color="error"
          variant="ghost"
          aria-label="Delete mode"
          @click="confirmRemove = m"
        />
      </li>
    </ul>

    <form
      v-if="draft"
      class="set-card flex flex-col gap-3 py-4"
      @submit.prevent="save"
    >
      <UFormField label="Name">
        <UInput
          v-model="draft.name"
          placeholder="Writing"
          autofocus
          class="w-full"
        />
      </UFormField>
      <UFormField
        label="Instructions"
        help="How the agent should work in this mode."
      >
        <UTextarea
          v-model="draft.instructions"
          :rows="5"
          autoresize
          placeholder="Answer in plain prose. Don't edit files; suggest changes instead."
          class="w-full"
        />
      </UFormField>
      <div class="grid grid-cols-2 gap-3">
        <UFormField
          label="Model"
          help="Optional; empty keeps the session's."
        >
          <ModelSelect
            v-model="draft.model"
            empty-label="The session's model"
            empty-description="Don't switch models"
            class="w-full"
          />
        </UFormField>
        <UFormField label="Thinking">
          <USelect
            :model-value="draft.thinking ?? KEEP"
            :items="THINKING.map(t => ({ label: t === KEEP ? 'keep the session\'s' : t, value: t }))"
            class="w-full"
            @update:model-value="v => draft && (draft.thinking = v === KEEP ? undefined : String(v))"
          />
        </UFormField>
      </div>
      <UCheckbox
        v-model="draft.plan"
        label="Plan first (omp's plan mode)"
      />
      <div class="flex justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="draft = undefined"
        />
        <UButton
          type="submit"
          label="Save mode"
        />
      </div>
    </form>

    <UModal
      :open="!!confirmRemove"
      :title="`Delete ${confirmRemove?.name}?`"
      description="Sessions using it go back to Build the next time they start."
      :close="false"
      @update:open="v => !v && (confirmRemove = undefined)"
    >
      <template #footer>
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="confirmRemove = undefined"
        />
        <UButton
          color="error"
          label="Delete"
          @click="remove"
        />
      </template>
    </UModal>
  </SettingsSection>
</template>
