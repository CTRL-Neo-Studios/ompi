<script setup lang="ts">
// Settings › Accounts (W8.1): the providers omp signs in to and the credentials it holds for each,
// with Sign out. Credentials are omp's, shared by every project, session and the omp terminal, so
// a helper omp in the home folder answers; it starts with the section and stops when it closes.
// It never gets a message, so it writes no session file.
import { workspaceId } from '~/composables/useWorkspaces'
import { createSession } from '~/composables/useSession'
import { accountGroups } from '~/utils/omp/accounts'
import type { Account, LoginProvider } from '~/utils/omp/accounts'
import { errorText } from '~/utils/background'

const toast = useToast()

let helper: ReturnType<typeof createSession> | undefined
const providers = ref<LoginProvider[]>()
const accountsOf = ref<Record<string, Account[]>>({})
const loading = ref(false)
const loadError = ref<string>()
const confirming = ref<string>()
const signingOut = ref<string>()

const groups = computed(() => accountGroups(providers.value ?? [], accountsOf.value))
const key = (a: Account) => `${a.provider}:${a.credentialId}`

async function start() {
  const home = await import('@tauri-apps/api/path').then(m => m.homeDir()).catch(() => '')
  const cwd = home || useWorkspaces().omp.value?.agentDir
  if (!cwd) throw new Error('No folder to start omp in')
  const s = createSession({ cwd, workspaceId: workspaceId(cwd) }, 'always-ask', `accounts-${crypto.randomUUID()}`)
  helper = s
  await s.ensureRunning()
  if (s.handle.value === undefined) throw new Error(s.exit.value ?? 'omp did not start')
  return s
}

async function load() {
  loading.value = true
  try {
    const s = helper ?? await start()
    const list = await s.loginProviders()
    // Only providers holding a credential have accounts to ask for.
    const held = await Promise.all(list.filter(p => p.authenticated).map(async p => [p.id, await s.accounts(p.id)] as const))
    providers.value = list
    accountsOf.value = Object.fromEntries(held)
    loadError.value = undefined
  }
  catch (e) {
    loadError.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
onMounted(load)
onBeforeUnmount(() => void helper?.stop())

async function signOut(a: Account) {
  if (!helper) return
  signingOut.value = key(a)
  try {
    await helper.logout(a.provider, a.credentialId)
    confirming.value = undefined
    await load()
  }
  catch (e) {
    toast.add({ title: `Couldn't sign out of ${a.label}`, description: errorText(e), color: 'error', icon: 'i-lucide-circle-alert' })
  }
  finally {
    signingOut.value = undefined
  }
}
</script>

<template>
  <SettingsSection
    title="Accounts"
    description="The providers omp signs in to. Every project and session uses these, and so does omp in the terminal."
  >
    <template #actions>
      <UButton
        label="Refresh"
        icon="i-lucide-refresh-cw"
        size="sm"
        color="neutral"
        variant="ghost"
        :loading="loading"
        @click="load"
      />
    </template>
    <UAlert
      v-if="loadError"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="Couldn't ask omp for its accounts"
      :description="loadError"
    />
    <p
      v-else-if="!providers"
      class="text-sm text-dimmed"
    >
      Asking omp…
    </p>
    <template v-else>
      <p
        v-if="!groups.signedIn.length"
        class="text-sm text-dimmed"
      >
        omp isn't signed in to any provider yet.
      </p>
      <div
        v-for="g in groups.signedIn"
        :id="`setting-accounts-${g.provider}`"
        :key="g.provider"
      >
        <h3 class="mb-2 text-sm font-medium text-muted">
          {{ g.name }}
        </h3>
        <div class="set-card list">
          <div
            v-for="a in g.accounts"
            :key="key(a)"
            class="account"
          >
            <UIcon
              :name="a.type === 'api_key' ? 'i-lucide-key-round' : 'i-lucide-user-round'"
              class="size-4 shrink-0 text-dimmed"
            />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2">
                <span class="truncate text-sm font-medium text-highlighted">{{ a.label }}</span>
                <UBadge
                  v-if="a.active && g.accounts.length > 1"
                  label="In use"
                  size="sm"
                  color="primary"
                  variant="subtle"
                />
              </span>
              <span
                v-if="a.detail"
                class="block truncate text-xs text-dimmed"
              >{{ a.detail }}</span>
            </span>
            <template v-if="confirming === key(a)">
              <UButton
                label="Yes, sign out"
                size="xs"
                color="error"
                variant="soft"
                :loading="signingOut === key(a)"
                @click="signOut(a)"
              />
              <UButton
                label="Cancel"
                size="xs"
                color="neutral"
                variant="ghost"
                @click="confirming = undefined"
              />
            </template>
            <UButton
              v-else
              label="Sign out"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="`Sign out of ${a.label}`"
              @click="confirming = key(a)"
            />
          </div>
        </div>
      </div>
    </template>
  </SettingsSection>
</template>

<style scoped>
.account { display: flex; align-items: center; gap: 12px; padding: 8px 0; }
</style>
