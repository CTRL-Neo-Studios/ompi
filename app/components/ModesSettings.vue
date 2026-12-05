<script setup lang="ts">
// Custom modes: create, edit, delete. Build and Plan are built in and not listed here.
import type { Mode } from '~/utils/modes'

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
    toast.add({ title: 'Couldn\'t save the mode', description: e instanceof Error ? e.message : String(e), color: 'error' })
  }
}

async function remove() {
  const m = confirmRemove.value
  confirmRemove.value = undefined
  if (m) await modes.remove(m.id)
}
</script>

<template>
  <section class="flex flex-col gap-3">
    <div class="flex items-center justify-between">
      <h2 class="font-semibold text-highlighted">
        Modes
      </h2>
      <UButton
        v-if="!draft"
        label="New mode"
        icon="i-lucide-plus"
        size="sm"
        color="neutral"
        variant="soft"
        @click="edit()"
      />
    </div>
    <p class="text-sm text-muted">
      A mode is instructions that join the system prompt of every request while it's active, with an optional model and thinking level to switch to. Build and Plan are built in.
    </p>

    <ul
      v-if="modes.custom.value.length"
      class="flex flex-col divide-y divide-default rounded-md border border-default"
    >
      <li
        v-for="m in modes.custom.value"
        :key="m.id"
        class="flex items-start gap-3 px-3 py-2"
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
      class="flex flex-col gap-3 rounded-md border border-default p-3"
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
          help="Optional, provider/id"
        >
          <UInput
            v-model="draft.model"
            placeholder="keep the session's"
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
  </section>
</template>
