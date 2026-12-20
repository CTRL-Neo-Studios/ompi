<script setup lang="ts">
import { editState } from '~/utils/omp/pull-author'

const props = defineProps<{ field: 'Title' | 'Description' | 'Comment', before: string, current?: string, busy: boolean, allowed: boolean, blocked?: boolean }>()
const emit = defineEmits<{ save: [], cancel: [], reapply: [] }>()
const text = defineModel<string>({ required: true })
const preview = ref(false)
const conflict = computed(() => props.current !== undefined && editState(props.before, props.current, text.value) === 'conflict')
const disabled = computed(() => !props.allowed || props.busy || props.blocked || conflict.value || props.current === undefined || (props.field !== 'Description' && !text.value.trim()))
</script>

<template>
  <form
    class="flex min-w-0 flex-col gap-2"
    @submit.prevent="!disabled && emit('save')"
  >
    <div
      v-if="conflict"
      class="max-h-40 overflow-y-auto text-xs whitespace-pre-wrap text-warning"
    >
      <p>{{ field }} changed on GitHub:</p>
      <p>{{ current || '(empty)' }}</p>
      <p>Your draft:</p>
    </div>
    <p
      v-else-if="current === undefined || !allowed"
      class="text-xs text-warning"
    >
      {{ current === undefined ? 'This comment is no longer available.' : `You can’t save this ${field.toLowerCase()} now.` }} Your draft is still here.
    </p>
    <template v-if="preview">
      <p
        v-if="field === 'Title'"
        class="font-semibold"
      >
        {{ text }}
      </p>
      <GitPullMarkdown
        v-else
        :value="text"
      />
    </template>
    <UInput
      v-else-if="field === 'Title'"
      v-model="text"
      aria-label="Title"
      size="sm"
      autofocus
      class="w-full"
      :disabled="busy"
    />
    <UTextarea
      v-else
      v-model="text"
      :aria-label="field"
      :rows="field === 'Description' ? 6 : 3"
      :maxrows="20"
      autofocus
      autoresize
      class="w-full"
      :disabled="busy"
      @keydown.meta.enter.prevent="!disabled && emit('save')"
    />
    <slot />
    <div class="flex flex-wrap justify-end gap-1">
      <UButton
        :label="preview ? 'Write' : 'Preview'"
        variant="ghost"
        size="xs"
        class="me-auto"
        @click="preview = !preview"
      />
      <UButton
        :label="conflict ? 'Reload' : 'Cancel'"
        variant="ghost"
        color="neutral"
        size="xs"
        :disabled="busy"
        @click="emit('cancel')"
      />
      <UButton
        v-if="conflict"
        label="Reapply mine"
        size="xs"
        :disabled="busy"
        @click="emit('reapply')"
      />
      <UButton
        v-else
        type="submit"
        label="Save"
        size="xs"
        :disabled="disabled"
      />
    </div>
  </form>
</template>
