<script setup lang="ts">
// Settings › Accounts (W8): the providers omp signs in to and the credentials it holds for each,
// with Sign in, API keys and Sign out. Credentials are omp's, shared by every project, session
// and the omp terminal, so a helper omp in the home folder answers; it starts with the section
// and stops when it closes. It never gets a message, so it writes no session file.
import { openUrl } from '@tauri-apps/plugin-opener'
import { workspaceId } from '~/composables/useWorkspaces'
import { createSession } from '~/composables/useSession'
import { accountGroups } from '~/utils/omp/accounts'
import type { Account, KeyProvider, LoginProvider } from '~/utils/omp/accounts'
import { host } from '~/utils/omp/host'
import { errorText, logError } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { SelectMenuItem } from '@nuxt/ui'

const toast = useToast()

const helper = shallowRef<ReturnType<typeof createSession>>()
const providers = ref<LoginProvider[]>()
/** Providers omp takes a plain API key for. Where `/login` also offers one, omp checks the key
 *  there; a key stored from this list isn't checked. */
const keyProviders = ref<KeyProvider[]>([])
const accountsOf = ref<Record<string, Account[]>>({})
const loading = ref(false)
const loadError = ref<string>()
const confirming = ref<string>()
const signingOut = ref<string>()

/** `/login`'s providers, then those only a stored key reaches, under their id. */
const listed = computed(() => {
  const login = providers.value ?? []
  const ids = new Set(login.map(p => p.id))
  return [...login, ...keyProviders.value.filter(k => !ids.has(k.id)).map(k => ({ id: k.id, name: k.id, available: true, authenticated: k.source === 'api_key' }))]
})
const groups = computed(() => accountGroups(listed.value, accountsOf.value))
/** Keys omp reads from its environment: they work, and only the environment can remove them. */
const fromEnv = computed(() => keyProviders.value.filter(k => k.source === 'env' && k.env))
const key = (a: Account) => `${a.provider}:${a.credentialId}`

/** The sign-in under way. omp shows its steps as the helper's notices (the page to open, then
 *  progress) and asks for a pasted code or key as an input dialog; `since` is the last notice
 *  before it started. */
const signing = ref<{ id: string, name: string, since: number, error?: string }>()
const answer = ref('')
const sent = ref(false)
const steps = computed(() => (signing.value && helper.value?.notices.value.filter(n => n.id > signing.value!.since)) || [])
const page = computed(() => steps.value.findLast(n => n.url))
const progress = computed(() => steps.value.findLast(n => !n.url && n.level === 'info')?.text)
const asked = computed(() => (signing.value && helper.value?.dialogs.value.find(d => d.method === 'input')) || undefined)
const secret = computed(() => asked.value?.method === 'input' && /key|token|secret/i.test(`${asked.value.title} ${asked.value.placeholder ?? ''}`))
const pickable = computed((): SelectMenuItem[][] => [
  [{ type: 'label', label: 'Sign in' }, ...(providers.value ?? []).map(p => ({ label: p.name, value: `login:${p.id}`, disabled: !p.available }))],
  [{ type: 'label', label: 'API key' }, ...keyProviders.value.map(k => ({ label: k.env ? `${k.id} (${k.env})` : k.id, value: `key:${k.id}` }))],
])
/** The picker is an action, not a setting: it remounts empty after each pick, since the menu
 *  keeps showing its last item when the value is cleared. */
const pick = ref<string>()
const picker = ref(0)
watch(pick, (v) => {
  if (!v) return
  pick.value = undefined
  picker.value++
  const [kind, id] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)]
  if (kind === 'key') keying.value = { ...keyProviders.value.find(k => k.id === id)!, text: '' }
  else void signIn(id)
})

/** An API key being typed for a provider `/login` doesn't take one for. */
const keying = ref<KeyProvider & { text: string, error?: string, saving?: boolean }>()
async function saveKey() {
  const k = keying.value
  if (!k?.text.trim()) return
  k.saving = true
  try {
    await host.ompAuthKey(k.id, k.text.trim())
    keying.value = undefined
    toast.add({ title: `Saved the key for ${k.id}`, description: 'Sessions started from now use it; open ones keep what they had.', color: 'success', icon: 'i-lucide-circle-check' })
    // The key was written by another omp process; the helper only sees it once it starts again.
    const old = helper.value
    helper.value = undefined
    await old?.stop()
    await load()
  }
  catch (e) {
    k.error = errorText(e)
  }
  finally {
    k.saving = false
  }
}

/** omp in RPC mode exits when it has no model, which is exactly when Accounts is needed. Then the
 *  helper starts again on a model whose key is a placeholder held in memory: it never prompts, so
 *  the key is never used, and nothing is stored (plans/W8 §6). */
const NO_MODEL = { model: 'openai/gpt-4o-mini', apiKey: 'ompi-accounts-placeholder' }

async function start() {
  const home = await import('@tauri-apps/api/path').then(m => m.homeDir()).catch(() => '')
  const cwd = home || useWorkspaces().omp.value?.agentDir
  if (!cwd) throw new Error('No folder to start omp in')
  const open = async (extra: Partial<typeof NO_MODEL> = {}) => {
    const s = createSession({ cwd, workspaceId: workspaceId(cwd), ...extra }, 'always-ask', `accounts-${crypto.randomUUID()}`)
    helper.value = s
    await s.ensureRunning()
    return s
  }
  let s = await open()
  if (s.handle.value === undefined) s = await open(NO_MODEL)
  if (s.handle.value === undefined) throw new Error(s.exit.value ?? 'omp did not start')
  return s
}

async function load() {
  loading.value = true
  try {
    const s = helper.value ?? await start()
    const [list, keys] = await Promise.all([s.loginProviders(), s.keyProviders()])
    providers.value = list
    keyProviders.value = keys
    // Only providers holding a credential have accounts to ask for.
    const held = await Promise.all(listed.value.filter(p => p.authenticated).map(async p => [p.id, await s.accounts(p.id)] as const))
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
onBeforeUnmount(() => void helper.value?.stop().catch((e: unknown) => logError(`Couldn't stop the sign-in helper: ${errorText(e)}`)))

// The user asked to sign in, so the page omp names opens at once, as in omp's terminal; the
// button stays for a second try, so a failure here goes to the log.
watch(() => page.value?.url, url => url && void openUrl(url).catch((e: unknown) => logError(`Couldn't open the sign-in page: ${errorText(e)}`)))

async function signIn(id: string) {
  const s = helper.value
  const p = providers.value?.find(x => x.id === id)
  if (!s || !p || (signing.value && !signing.value.error)) return
  signing.value = { id, name: p.name, since: s.notices.value.at(-1)?.id ?? 0 }
  answer.value = ''
  sent.value = false
  try {
    await s.login(id)
    // omp leaves its paste dialog open after a browser sign-in finishes on its own (W8.0).
    for (const d of s.dialogs.value) if (d.method === 'input') await s.answer(d, { cancelled: true })
    signing.value = undefined
    toast.add({ title: `Signed in to ${p.name}`, color: 'success', icon: 'i-lucide-circle-check' })
    await load()
  }
  catch (e) {
    // A cancelled sign-in stopped the helper; its error is no news.
    if (signing.value?.id === id && helper.value === s) signing.value = { ...signing.value, error: errorText(e) }
  }
}

async function sendAnswer() {
  const d = asked.value
  if (!d || !helper.value || !answer.value.trim()) return
  sent.value = true
  try {
    await helper.value.answer(d, { value: answer.value.trim() })
    answer.value = ''
  }
  catch (e) {
    // Not sent: the answer can go again.
    sent.value = false
    toast.add({ title: 'Couldn\'t send your answer', description: errorText(e), color: 'error' })
  }
}

/** omp has no way to stop a sign-in, so cancelling stops the helper and starts a fresh one. */
async function cancelSignIn() {
  const s = helper.value
  signing.value = undefined
  if (!s) return
  helper.value = undefined
  await s.stop()
  await load()
}

async function signOut(a: Account) {
  if (!helper.value) return
  signingOut.value = key(a)
  try {
    await helper.value.logout(a.provider, a.credentialId)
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
      <USelectMenu
        :key="picker"
        v-model="pick"
        :items="pickable"
        value-key="value"
        placeholder="Add an account…"
        icon="i-lucide-plus"
        size="sm"
        :search-input="{ placeholder: 'Search providers' }"
        :disabled="!providers || (!!signing && !signing.error)"
        :ui="{ content: 'min-w-80' }"
        class="w-56"
        aria-label="Sign in to a provider"
      />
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
    <div
      v-if="signing"
      class="set-card signing"
      role="status"
    >
      <div class="flex items-center gap-2">
        <UIcon
          :name="signing.error ? 'i-lucide-circle-alert' : 'i-lucide-loader-circle'"
          class="size-4 shrink-0"
          :class="signing.error ? 'text-error' : 'animate-spin text-dimmed'"
        />
        <span class="flex-1 text-sm font-medium text-highlighted">
          {{ signing.error ? `Couldn't sign in to ${signing.name}` : `Signing in to ${signing.name}` }}
        </span>
        <UButton
          :label="signing.error ? 'Close' : 'Cancel'"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="signing.error ? signing = undefined : cancelSignIn()"
        />
      </div>
      <p
        v-if="signing.error"
        class="text-sm text-error"
      >
        {{ signing.error }}
      </p>
      <template v-else>
        <p
          v-if="page"
          class="text-sm text-muted"
        >
          {{ page.text }}
        </p>
        <p
          v-if="progress"
          class="text-xs text-dimmed"
        >
          {{ progress }}
        </p>
        <UButton
          v-if="page?.url"
          :label="secret ? 'Open the provider\'s key page' : 'Open the sign-in page'"
          icon="i-lucide-external-link"
          size="sm"
          color="neutral"
          variant="outline"
          class="self-start"
          @click="openUrl(page.url!)"
        />
        <form
          v-if="asked?.method === 'input'"
          class="flex flex-col gap-1.5"
          @submit.prevent="sendAnswer"
        >
          <label
            for="accounts-answer"
            class="text-xs text-muted"
          >{{ secret ? asked.title : `${asked.title.replace(/:\s*$/, '')}. Only needed if the browser can't come back here.` }}</label>
          <div class="flex gap-2">
            <UInput
              id="accounts-answer"
              v-model="answer"
              :type="secret ? 'password' : 'text'"
              :placeholder="asked.placeholder"
              autocomplete="off"
              spellcheck="false"
              class="flex-1 font-mono"
            />
            <UButton
              type="submit"
              :label="secret ? 'Save' : 'Continue'"
              size="sm"
              :disabled="!answer.trim()"
            />
          </div>
        </form>
        <p
          v-else-if="sent"
          class="text-xs text-dimmed"
        >
          Checking with the provider…
        </p>
      </template>
    </div>
    <form
      v-if="keying"
      class="set-card signing"
      @submit.prevent="saveKey"
    >
      <div class="flex items-center gap-2">
        <UIcon
          name="i-lucide-key-round"
          class="size-4 shrink-0 text-dimmed"
        />
        <span class="flex-1 text-sm font-medium text-highlighted">API key for {{ keying.id }}</span>
        <UButton
          label="Cancel"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="keying = undefined"
        />
      </div>
      <label
        for="accounts-key"
        class="text-xs text-muted"
      >{{ keying.env ? `The key omp would otherwise read from ${keying.env}. It replaces a key stored for ${keying.id} before.` : `It replaces a key stored for ${keying.id} before.` }}</label>
      <div class="flex gap-2">
        <UInput
          id="accounts-key"
          v-model="keying.text"
          type="password"
          autocomplete="off"
          spellcheck="false"
          class="flex-1 font-mono"
          autofocus
        />
        <UButton
          type="submit"
          label="Save"
          size="sm"
          :loading="keying.saving"
          :disabled="!keying.text.trim()"
        />
      </div>
      <p
        v-if="keying.error"
        class="text-sm text-error"
      >
        {{ keying.error }}
      </p>
    </form>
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
        v-if="!groups.signedIn.length && !fromEnv.length"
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
            v-menu="() => [[{ label: 'Sign out', onSelect: () => (confirming = key(a)) }], [copyItem('Copy name', a.label)]]"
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
      <div v-if="fromEnv.length">
        <h3 class="mb-2 text-sm font-medium text-muted">
          From the environment
        </h3>
        <div class="set-card list">
          <div
            v-for="k in fromEnv"
            :key="k.id"
            v-menu="() => k.env ? [copyItem('Copy variable name', k.env)] : []"
            class="account"
          >
            <UIcon
              name="i-lucide-variable"
              class="size-4 shrink-0 text-dimmed"
            />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium text-highlighted">{{ k.id }}</span>
              <span class="block truncate font-mono text-xs text-dimmed">{{ k.env }}, set where omp starts. Remove it there.</span>
            </span>
          </div>
        </div>
      </div>
    </template>
  </SettingsSection>
</template>

<style scoped>
.account { display: flex; align-items: center; gap: 12px; padding: 8px 0; }
.set-card.signing { display: flex; flex-direction: column; gap: 10px; padding-block: 12px; }
.set-card.signing > * + * { border-top: 0; }
</style>
