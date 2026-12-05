// Model providers as the picker's side strip shows them: a brand icon where Simple Icons has one,
// else a two-letter monogram. omp names providers freely (`openai-codex`, `amazon-bedrock`,
// `alibaba-coding-plan`), so the match is on the name's start.

const BRANDS: [prefix: string, icon: string][] = [
  ['anthropic', 'i-simple-icons-anthropic'],
  ['claude', 'i-simple-icons-claude'],
  ['openai', 'i-simple-icons-openai'],
  ['openrouter', 'i-simple-icons-openrouter'],
  ['ollama', 'i-simple-icons-ollama'],
  ['lmstudio', 'i-simple-icons-lmstudio'],
  ['lm-studio', 'i-simple-icons-lmstudio'],
  ['deepseek', 'i-simple-icons-deepseek'],
  ['google', 'i-simple-icons-google'],
  ['gemini', 'i-simple-icons-googlegemini'],
  ['vertex', 'i-simple-icons-googlecloud'],
  ['mistral', 'i-simple-icons-mistralai'],
  ['huggingface', 'i-simple-icons-huggingface'],
  ['perplexity', 'i-simple-icons-perplexity'],
  ['xai', 'i-simple-icons-x'],
  ['apple', 'i-simple-icons-apple'],
  ['amazon', 'i-simple-icons-amazonwebservices'],
  ['bedrock', 'i-simple-icons-amazonwebservices'],
  ['alibaba', 'i-simple-icons-alibabacloud'],
  ['qwen', 'i-simple-icons-qwen'],
  ['cloudflare', 'i-simple-icons-cloudflare'],
  ['github', 'i-simple-icons-githubcopilot'],
  ['copilot', 'i-simple-icons-githubcopilot'],
  ['nvidia', 'i-simple-icons-nvidia'],
  ['meta', 'i-simple-icons-meta'],
  ['vercel', 'i-simple-icons-vercel'],
  ['minimax', 'i-simple-icons-minimax'],
  ['replicate', 'i-simple-icons-replicate'],
  ['azure', 'i-simple-icons-microsoftazure'],
]

/** The icon for a provider, or undefined when it has no brand icon (use `providerInitials`). */
export function providerIcon(provider: string): string | undefined {
  const p = provider.toLowerCase()
  const hit = BRANDS.find(([prefix]) => p.startsWith(prefix))
  return hit?.[1]
}

/** Two letters standing for a provider: `local` → `Lo`, `z-ai` → `ZA`. */
export function providerInitials(provider: string): string {
  const words = provider.split(/[^a-z0-9]+/i).filter(Boolean)
  const [a = '', b = ''] = words
  if (b) return (a.charAt(0) + b.charAt(0)).toUpperCase()
  return a.charAt(0).toUpperCase() + a.charAt(1).toLowerCase()
}

export interface ProviderCount { id: string, count: number }

/** Providers with how many models each has, by name. */
export function countProviders(models: readonly { provider: string }[]): ProviderCount[] {
  const by = new Map<string, number>()
  for (const m of models) by.set(m.provider, (by.get(m.provider) ?? 0) + 1)
  return [...by].map(([id, count]) => ({ id, count })).sort((a, b) => a.id.localeCompare(b.id))
}
