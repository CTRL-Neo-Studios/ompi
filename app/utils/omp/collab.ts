// Browser links produced by omp's formatCollabWebLink. The secret stays in the fragment.
export type CollabAccess = 'view' | 'control'
export interface CollabRoom {
  instanceId: string
  generation: number
  sessionName: string | null
  cwd: string
  participants: number
  relayConnected: boolean
  access: CollabAccess
}

const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
const invite = /^(?:((?:(?:wss?|https?):\/\/)?[^/?#@]+)\/r\/)?[\w-]{10,64}(?:\.|#|%23)([\w-]{43}|[\w-]{64})$/i

export function browserInvite(input: string): { url: URL, access: CollabAccess } | undefined {
  const raw = input.trim()
  if (!/^https?:\/\/[^/@?#]+(?:\/|#)/i.test(raw) || /[\s\\?]/.test(raw)) return
  const url = URL.parse(raw)
  if (!url || url.username || url.password || (url.protocol === 'http:' && !loopback.has(url.hostname))) return
  const match = invite.exec(url.hash.slice(1))
  if (!match) return
  if (match[1]) {
    const relay = URL.parse(match[1].includes('://') ? match[1] : `wss://${match[1]}`)
    if (!relay || (['ws:', 'http:'].includes(relay.protocol) && !loopback.has(relay.hostname))) return
  }
  // 32 bytes for view, 48 for control, unpadded base64url.
  return { url, access: match[2]!.length === 43 ? 'view' : 'control' }
}

export const isCollabCommand = (name: string) => /^(?:join|collab|leave)$/i.test(name)

/** Check the expanded draft before agent, queue, attachment or scheduled delivery. */
export function collabDraft(text: string, restricted: boolean) {
  const m = /^\s*\/(\S+)(?:\s+([\s\S]*))?$/.exec(text)
  if (m && isCollabCommand(m[1]!)) {
    if (restricted) return 'refuse'
    return { name: m[1]!.toLowerCase(), args: m[2]?.trim() ?? '' }
  }
  // Forwarding commands, wrapped pastes and picture markers can hide the leading slash.
  if (/^\s*(?:(?:\/(?:queue|plan|btw)\b|\?|<ATT id="\d+">|\[Image #\d+\])\s*)+\/(?:join|collab|leave)(?:\s|$)/i.test(text)) return 'refuse'
  if (text.includes('#') && /(?:#|\/r\/)[\w-]{10,64}(?:\.|#|%23)[\w-]{43}/.test(text)) return 'refuse'
}
