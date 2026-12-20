<script setup lang="ts">
import ConfirmModal from './ConfirmModal.vue'
import { host } from '~/utils/omp/host'

const props = defineProps<{ initial: string, roomsFirst: boolean }>()
const emit = defineEmits<{ close: [] }>()
const overlay = useOverlay()
const { invite, parsed, opening, openError, join, rooms, status, refresh, copy, copying, notice, dismiss } = useCollab(
  props.initial, host, async q => (await overlay.create(ConfirmModal, { destroyOnClose: true }).open(q).result) === true,
)
const file = useTabs().activeSession.value?.sessionFile.value
const snapshot = file && useWorkspaces().sessions.value.some(s => s.file === file)
async function openInvite() {
  if (await join()) emit('close')
}
onMounted(refresh)
onBeforeUnmount(dismiss)
</script>

<template>
  <UModal
    title="Collab"
    description="Join a live session or invite someone to a room hosted by omp."
    :ui="{ body: 'space-y-5 text-sm', content: 'max-w-xl' }"
    @update:open="!$event && dismiss()"
  >
    <template #body>
      <UFormField
        label="Browser invite"
        :error="invite.trim() && !parsed ? 'Ask for the browser link, with the invite after #.' : openError ? 'Couldn’t open the browser. Try again.' : undefined"
      >
        <div class="flex flex-wrap gap-2">
          <UInput
            v-model="invite"
            type="password"
            autocomplete="off"
            placeholder="Paste a browser link"
            icon="i-lucide-link"
            class="min-w-40 flex-1"
            :autofocus="!roomsFirst"
            :disabled="opening"
            @update:model-value="openError = false"
          />
          <UButton
            label="Open in browser"
            trailing-icon="i-lucide-external-link"
            :disabled="!parsed"
            :loading="opening"
            @click="openInvite"
          />
        </div>
        <p
          v-if="parsed"
          class="mt-2 text-xs text-muted"
        >
          <bdi class="font-medium break-all text-highlighted">{{ parsed.url.origin }}</bdi> · {{ parsed.access === 'view' ? 'View only' : 'Control' }}
          <br>Leave in the browser. Its history may keep the invite.
        </p>
      </UFormField>
      <section class="space-y-2 border-t border-default pt-4">
        <div class="flex items-center justify-between">
          <h3 class="font-medium text-highlighted">
            Rooms on this computer
          </h3>
          <UButton
            v-if="status !== 'unsupported'"
            :label="status === 'failed' ? 'Retry' : 'Refresh'"
            icon="i-lucide-refresh-cw"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="status === 'loading'"
            :disabled="!!copying"
            @click="refresh"
          />
        </div>
        <p
          v-if="notice"
          role="status"
          class="font-medium text-highlighted"
        >
          {{ notice }}
        </p>
        <p v-if="status === 'unsupported'">
          This version of omp can’t list local rooms. You can still join with an invite.
        </p>
        <p
          v-else-if="status === 'failed'"
          role="alert"
        >
          Couldn’t load local rooms.
        </p>
        <template v-else-if="status === 'ready'">
          <p
            v-if="!rooms.length"
            class="text-muted"
          >
            No sessions are sharing on this computer.
          </p>
          <template v-else>
            <p class="text-muted">
              Anyone with a link can see the earlier conversation, live messages, tool output and subagent work. Nothing is redacted.
            </p>
            <ul class="divide-y divide-default">
              <li
                v-for="room in rooms"
                :key="room.instanceId"
                class="space-y-1 py-3"
              >
                <div class="flex flex-wrap items-center gap-2">
                  <bdi class="min-w-0 flex-1 truncate font-medium text-highlighted">{{ room.sessionName || 'Untitled session' }}</bdi>
                  <span class="text-xs text-muted">{{ room.access === 'view' ? 'View only' : 'Control' }} · {{ room.participants - 1 }} {{ room.participants === 2 ? 'guest' : 'guests' }}</span>
                </div>
                <bdi class="block text-xs break-all text-muted">{{ room.cwd }}</bdi>
                <div
                  v-if="room.relayConnected"
                  class="flex flex-wrap gap-2 pt-1"
                >
                  <UButton
                    size="sm"
                    variant="soft"
                    label="Copy view link"
                    icon="i-lucide-copy"
                    :disabled="!!copying"
                    @click="copy(room, 'view')"
                  />
                  <UButton
                    v-if="room.access === 'control'"
                    size="sm"
                    color="neutral"
                    variant="ghost"
                    label="Copy control link…"
                    :disabled="!!copying"
                    @click="copy(room, 'control')"
                  />
                </div>
                <span
                  v-else
                  class="text-warning"
                >Reconnecting…</span>
              </li>
            </ul>
          </template>
        </template>
      </section>
      <p class="text-xs text-muted">
        Start and stop live sharing in the omp terminal. ompi can’t host this tab.
        <template v-if="snapshot">
          To share a copy, use Share a snapshot… in the session menu.
        </template>
      </p>
    </template>
  </UModal>
</template>
