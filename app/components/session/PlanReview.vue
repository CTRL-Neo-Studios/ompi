<script setup lang="ts">
import { save } from '@tauri-apps/plugin-dialog'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import { invoke } from '@tauri-apps/api/core'
import type { ApproveMode, Session } from '~/composables/useSession'

const props = defineProps<{ session: Session }>()
const toast = useToast()

const plan = ref<string>()
const error = ref<string>()
const comments = ref('')
const working = ref(false)

watch(
  () => props.session.pendingPlan.value?.planFilePath,
  async (p) => {
    plan.value = undefined
    error.value = undefined
    if (!p) return
    try {
      plan.value = await props.session.readPendingPlan()
    }
    catch (e) {
      error.value = errorText(e)
    }
  },
  { immediate: true },
)

async function run(what: string, fn: () => Promise<void>) {
  working.value = true
  try {
    await fn()
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
  finally {
    working.value = false
  }
}

const approve = (mode: ApproveMode) => run('approve the plan', () => props.session.approvePlan(mode))

function refine() {
  const note = comments.value.trim() || 'Refine the plan.'
  comments.value = ''
  void run('send your comments', () => props.session.refinePlan(note))
}

async function saveAs() {
  const title = props.session.pendingPlan.value?.title ?? 'plan'
  const path = await save({ title: 'Save plan', defaultPath: `${title.replace(/[^\w-]+/g, '-')}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] })
  if (!path || !plan.value) return
  await run('save the plan', async () => {
    await invoke('plan_save', { path, content: plan.value })
    await props.session.setPlanning(false)
    toast.add({ title: 'Plan saved', description: path, icon: 'i-lucide-check' })
  })
}
</script>

<template>
  <!-- In the request slot: the plan, comments for a revision, and what to do with it. -->
  <div class="flex flex-col gap-2.5">
    <div class="flex items-center gap-2 font-medium text-highlighted">
      <UIcon
        name="i-lucide-map"
        class="size-4 text-muted"
      />
      Review the plan: {{ session.pendingPlan.value?.title ?? "plan" }}
    </div>
    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      :description="error"
    />
    <div
      v-else-if="plan"
      v-menu="() => working ? [copyItem('Copy plan', plan!)] : [[{ label: 'Approve', onSelect: () => approve('here') }, { label: 'Approve in a new session', icon: 'i-lucide-square-plus', onSelect: () => approve('new') }, { label: 'Approve and compact', icon: 'i-lucide-shrink', onSelect: () => approve('compact') }, { label: 'Revise', onSelect: refine }, { label: 'Save plan…', onSelect: saveAs }], [copyItem('Copy plan', plan!)]]"
      class="max-h-[40vh] overflow-y-auto rounded-lg border border-default px-3 py-2 text-sm"
    >
      <OmpMarkdown :value="plan" />
    </div>
    <USkeleton
      v-else
      class="h-32 w-full"
    />
    <UTextarea
      v-model="comments"
      placeholder="Comments for a revised plan (optional)"
      :rows="1"
      autoresize
      class="w-full"
    />
    <div class="flex flex-wrap items-center gap-1.5">
      <UButton
        label="Approve"
        size="sm"
        :loading="working"
        :disabled="!plan"
        @click="approve('here')"
      />
      <UDropdownMenu
        :items="[
          { label: 'Approve in a new session', description: 'Fresh context with only the plan', icon: 'i-lucide-square-plus', onSelect: () => approve('new') },
          { label: 'Approve and compact', description: 'Summarise this discussion, then implement', icon: 'i-lucide-shrink', onSelect: () => approve('compact') },
        ]"
      >
        <UButton
          icon="i-lucide-chevron-down"
          size="sm"
          variant="outline"
          :disabled="!plan || working"
          aria-label="More ways to approve"
        />
      </UDropdownMenu>
      <UButton
        label="Revise"
        size="sm"
        variant="outline"
        :disabled="working"
        @click="refine"
      />
      <UButton
        label="Save plan…"
        size="sm"
        variant="ghost"
        :disabled="!plan || working"
        @click="saveAs"
      />
    </div>
  </div>
</template>
