// omp's accounts (plans/W8-accounts.md): the providers its `/login` offers, and the credentials it
// holds for each, from RPC `get_login_providers` and `get_logout_accounts`.
import { z } from 'zod'

export const LoginProvider = z.object({
  id: z.string(),
  name: z.string(),
  available: z.boolean().catch(true),
  authenticated: z.boolean().catch(false),
})
export type LoginProvider = z.infer<typeof LoginProvider>
export const LoginProviders = z.object({ providers: z.array(LoginProvider) })

export const Account = z.object({
  credentialId: z.number(),
  /** The provider the credential is stored under, which several sign-in routes can share. */
  provider: z.string(),
  label: z.string(),
  detail: z.string().catch(''),
  type: z.enum(['api_key', 'oauth']).catch('oauth'),
  active: z.boolean().catch(false),
})
export type Account = z.infer<typeof Account>
export const Accounts = z.object({ accounts: z.array(Account) })

/** A provider omp takes an API key for, the environment variable it reads one from, and where
 *  the credential in use comes from (`api_key` is a stored key; `env` that variable). */
export const KeyProvider = z.object({ id: z.string(), env: z.string().optional(), source: z.string().optional() })
export type KeyProvider = z.infer<typeof KeyProvider>
export const KeyProviders = z.object({ providers: z.array(KeyProvider) })

export interface AccountGroup {
  /** The provider the credentials are stored under; `logout` takes it. */
  provider: string
  name: string
  accounts: Account[]
}

/** Signed-in providers with their credentials, and the rest. Two sign-in routes to one store
 *  (Anthropic's browser and 1-year-token routes) list the same credentials; they show once, under
 *  the route whose id is the store's, else the first. */
export function accountGroups(providers: readonly LoginProvider[], accountsOf: Readonly<Record<string, readonly Account[]>>): { signedIn: AccountGroup[], others: LoginProvider[] } {
  const groups = new Map<string, AccountGroup>()
  for (const p of providers) {
    for (const a of accountsOf[p.id] ?? []) {
      const g = groups.get(a.provider) ?? { provider: a.provider, name: providers.find(x => x.id === a.provider)?.name ?? p.name, accounts: [] }
      if (!g.accounts.some(x => x.credentialId === a.credentialId)) g.accounts.push(a)
      groups.set(a.provider, g)
    }
  }
  const stored = new Set(groups.keys())
  const signedIn = [...groups.values()]
  return { signedIn, others: providers.filter(p => !p.authenticated && !stored.has(p.id)) }
}
