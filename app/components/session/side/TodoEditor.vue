<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Session } from '~/composables/useSession'
import type { TodoTask } from '~/utils/omp/todos'

const { session } = defineProps<{ session: Session }>()
const editor = session.todoEditor
const { draft, base, latest, conflict, busy, error, empty, blocked, detached } = editor
const statuses: Record<TodoTask['status'], string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  completed: 'Completed',
  abandoned: 'Abandoned',
}
const choices = (Object.keys(statuses) as TodoTask['status'][]).map(value => ({ value, label: statuses[value] }))
const metadata = computed(() => {
  const current = latest.value ?? base.value
  return current?.loss ? JSON.stringify(current.hidden ?? current.phases, null, 2) : undefined
})
const confirm = ref<'save' | 'reload'>()
const loss = 'omp keeps only phase names, task text and status. Saving drops notes, details and other extra fields from the list.'
const latestPanel = useTemplateRef<HTMLElement>('latestPanel')
watch(conflict, async (changed) => {
  if (!changed) return
  await nextTick()
  if (latestPanel.value?.offsetParent) latestPanel.value.focus()
})

function actions<T>(rows: T[], index: number, kind: 'phase' | 'task', previous?: T[], next?: T[]): DropdownMenuItem[] {
  function move(to: T[], at: number) {
    if (!busy.value) to.splice(at, 0, rows.splice(index, 1)[0]!)
  }
  const items: DropdownMenuItem[] = [
    { label: `Move ${kind} up`, icon: 'i-lucide-arrow-up', disabled: index === 0, onSelect: () => move(rows, index - 1) },
    { label: `Move ${kind} down`, icon: 'i-lucide-arrow-down', disabled: index === rows.length - 1, onSelect: () => move(rows, index + 1) },
  ]
  if (previous) items.push({ label: 'Move to previous phase', onSelect: () => move(previous, previous.length) })
  if (next) items.push({ label: 'Move to next phase', onSelect: () => move(next, 0) })
  items.push({ label: `Remove ${kind}`, icon: 'i-lucide-trash-2', color: 'error', onSelect: () => {
    if (!busy.value) rows.splice(index, 1)
  } })
  return items
}

function save() {
  if (empty.value || base.value?.loss) confirm.value = 'save'
  else void editor.save()
}
function accept() {
  if (confirm.value === 'reload') editor.reload()
  else if (confirm.value === 'save') void editor.save(true)
  confirm.value = undefined
}
</script>

<template>
  <div class="space-y-2 text-xs wrap-anywhere">
    <template v-if="!draft">
      <p
        v-if="session.todos.value.length === 1"
        class="text-muted"
      >
        {{ session.todos.value[0]?.name }}
      </p>
      <TodoList :phases="session.todos.value" />
      <UButton
        :label="session.todos.value.length ? 'Edit list' : 'Add a to-do list'"
        :icon="session.todos.value.length ? 'i-lucide-pencil' : 'i-lucide-plus'"
        size="xs"
        color="neutral"
        variant="ghost"
        :loading="busy"
        :disabled="session.handle.value === undefined || !session.state.value || session.controlBusy.value || session.phase.value === 'starting'"
        @click="editor.open"
      />
    </template>

    <template v-else>
      <div class="compare">
        <section
          v-if="latest"
          ref="latestPanel"
          tabindex="-1"
          class="min-w-0 space-y-2 rounded-md border border-muted p-2"
          aria-label="Latest list"
        >
          <p class="font-medium text-highlighted">
            Latest list
          </p>
          <p v-if="!latest.phases.length">
            Empty list
          </p>
          <div
            v-for="(p, i) in latest.phases"
            :key="i"
          >
            <p class="font-medium">
              {{ p.name }}
            </p>
            <p
              v-for="(t, j) in p.tasks"
              :key="j"
              class="whitespace-pre-wrap text-muted"
            >
              {{ statuses[t.status] }} · {{ t.content }}
            </p>
          </div>
          <p
            v-if="conflict"
            role="alert"
            class="text-warning"
          >
            The list changed. Reload it to discard your draft, or review your edits and reconcile them by hand.
          </p>
          <p v-else>
            Saving replaces this entire list with your draft.
          </p>
          <div class="flex flex-wrap gap-2">
            <UButton
              label="Reload list"
              size="xs"
              color="neutral"
              variant="outline"
              :disabled="busy || detached"
              @click="confirm = 'reload'"
            />
            <UButton
              v-if="conflict"
              label="Review my edits"
              size="xs"
              :disabled="busy || detached"
              @click="editor.review"
            />
          </div>
        </section>

        <div class="min-w-0 space-y-3">
          <p
            v-if="latest"
            class="font-medium text-highlighted"
          >
            My draft
          </p>
          <div
            v-for="(p, i) in draft"
            :key="p.key"
            class="space-y-2 border-b border-muted pb-2"
          >
            <div class="flex items-center gap-1">
              <UInput
                v-model="p.name"
                size="sm"
                class="min-w-0 flex-1"
                placeholder="Phase name"
                :aria-label="`Phase ${i + 1} name`"
                :disabled="busy"
              />
              <UDropdownMenu :items="actions(draft, i, 'phase')">
                <UButton
                  icon="i-lucide-ellipsis"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :disabled="busy"
                  :aria-label="`Phase ${i + 1} actions`"
                />
              </UDropdownMenu>
            </div>
            <div
              v-for="(t, j) in p.tasks"
              :key="t.key"
              class="ms-2 space-y-1"
            >
              <UTextarea
                v-model="t.content"
                class="w-full"
                size="sm"
                placeholder="Task"
                :aria-label="`Phase ${i + 1}, task ${j + 1}`"
                :rows="1"
                autoresize
                :maxrows="6"
                :disabled="busy"
              />
              <div class="flex items-center justify-between gap-1">
                <USelect
                  v-model="t.status"
                  :items="choices"
                  size="xs"
                  color="neutral"
                  variant="soft"
                  :aria-label="`Phase ${i + 1}, task ${j + 1} status`"
                  :disabled="busy"
                />
                <UDropdownMenu :items="actions(p.tasks, j, 'task', draft[i - 1]?.tasks, draft[i + 1]?.tasks)">
                  <UButton
                    icon="i-lucide-ellipsis"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    :disabled="busy"
                    :aria-label="`Phase ${i + 1}, task ${j + 1} actions`"
                  />
                </UDropdownMenu>
              </div>
            </div>
            <UButton
              label="Add task"
              icon="i-lucide-plus"
              size="xs"
              color="neutral"
              variant="ghost"
              :disabled="busy"
              @click="p.tasks.push(editor.task())"
            />
          </div>
          <UButton
            label="Add phase"
            icon="i-lucide-plus"
            size="xs"
            color="neutral"
            variant="outline"
            :disabled="busy"
            @click="draft?.push(editor.phase())"
          />
        </div>
      </div>
      <details v-if="metadata">
        <summary class="cursor-pointer text-warning">
          {{ loss }}
        </summary>
        <pre class="mt-1 max-h-52 overflow-auto whitespace-pre-wrap">{{ metadata }}</pre>
      </details>
      <p
        v-if="blocked && !busy"
        role="status"
        :class="detached ? 'text-warning' : 'text-muted'"
      >
        {{ blocked }}
      </p>
      <div class="flex flex-wrap gap-2">
        <UButton
          label="Save"
          size="sm"
          :loading="busy"
          :disabled="!!blocked"
          @click="save"
        />
        <UButton
          label="Cancel"
          size="sm"
          color="neutral"
          variant="ghost"
          :disabled="busy"
          @click="editor.cancel"
        />
      </div>
      <UModal
        :open="!!confirm"
        :title="confirm === 'reload' ? 'Discard your edits?' : empty ? 'Save an empty list?' : 'Save without extra fields?'"
        :description="confirm === 'reload' ? 'Your draft will be replaced with the latest list shown here.' : `This replaces the entire list on this branch.${base?.loss ? ` ${loss}` : ''}`"
        @update:open="confirm = undefined"
      >
        <template #footer>
          <UButton
            label="Cancel"
            color="neutral"
            variant="outline"
            @click="confirm = undefined"
          />
          <UButton
            :label="confirm === 'reload' ? 'Discard and reload' : empty ? 'Save empty list' : 'Save without extra fields'"
            color="error"
            :disabled="busy || detached || (confirm === 'save' && !!blocked)"
            @click="accept"
          />
        </template>
      </UModal>
    </template>
    <p
      v-if="error"
      role="alert"
      class="text-error"
    >
      {{ error }}
    </p>
    <p
      v-if="session.atStart.value && (draft || session.todos.value.length)"
      class="text-muted"
    >
      Until the first message, omp keeps the list in memory only.
    </p>
  </div>
</template>

<style scoped>
.compare { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); align-items: start; gap: 12px; }
</style>
