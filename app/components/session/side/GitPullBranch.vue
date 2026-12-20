<script setup lang="ts">
import { errorText } from '~/utils/background'
import { publishedBranches } from '~/utils/omp/pull-create'
import { remoteRepo } from '~/utils/omp/pulls'
import type { Runner } from '~/utils/omp/repo'

const props = defineProps<{ run: Runner, host: string, repos: string[], label: string, disabled: boolean }>()
const slug = defineModel<string>('slug', { required: true })
const branch = defineModel<string>('branch', { required: true })
const emit = defineEmits<{ edited: [] }>()
const names = shallowRef<string[]>([])
const next = ref<string | null>()
const error = ref('')
const loading = ref(false)
let seq = 0
async function load(cursor?: string) {
  const id = ++seq
  error.value = ''
  loading.value = true
  try {
    const page = await publishedBranches(props.run, slug.value, cursor)
    if (seq !== id) return
    names.value = cursor ? [...names.value, ...page.names] : page.names
    if (!branch.value && page.base) branch.value = page.base
    next.value = page.next
    if (!names.value.length) error.value = 'No published branches here yet.'
  }
  catch (e) {
    if (seq === id) error.value = errorText(e)
  }
  finally {
    if (seq === id) loading.value = false
  }
}
watch(slug, () => {
  names.value = []
  next.value = undefined
  void load()
}, { immediate: true })
function selectRepo(value: string) {
  const name = value.trim()
  if (!remoteRepo(`https://${props.host}/${name}.git`)) {
    error.value = 'Enter owner/repository on this GitHub host.'
    return
  }
  if (name === slug.value) return
  branch.value = ''
  slug.value = name
  emit('edited')
}
function selectBranch(value: string) {
  branch.value = value
  emit('edited')
}
</script>

<template>
  <USelectMenu
    :model-value="slug"
    :items="repos"
    create-item="always"
    :aria-label="`${label} repository`"
    :search-input="{ placeholder: 'Find or enter owner/repository' }"
    size="sm"
    class="w-full"
    :disabled="disabled"
    @create="selectRepo"
    @update:model-value="selectRepo"
  >
    <template #create-item-label="{ item }">
      Use {{ item }}
    </template>
  </USelectMenu>
  <USelectMenu
    :model-value="branch || undefined"
    :items="branch && !names.includes(branch) ? [branch, ...names] : names"
    create-item="always"
    :aria-label="`${label} branch`"
    placeholder="Published branch"
    :search-input="{ placeholder: 'Find or enter branch' }"
    size="sm"
    class="w-full"
    :loading="loading"
    :disabled="disabled"
    @create="selectBranch"
    @update:model-value="selectBranch"
  >
    <template #create-item-label="{ item }">
      Compare {{ item }}
    </template>
  </USelectMenu>
  <p
    v-if="error"
    class="text-xs text-error"
  >
    {{ error }}
  </p>
  <UButton
    v-if="next || error"
    size="xs"
    variant="link"
    class="self-start"
    :label="error ? 'Reload branches' : 'More branches…'"
    :disabled="disabled || loading"
    @click="load(next ?? undefined)"
  />
</template>
