// What omp remembers, as people read it (plans/W9-memory.md).

/** A turn omp kept as written, which it frames as `[role: user]\n…\n[user:end]` per message
 *  (`hindsight/content.ts`), as plain dialogue: "You: …", "omp: …". Other text is left as it is. */
export function turnText(text: string): string {
  if (!text.startsWith('[role: ')) return text
  return text
    .replace(/^\[role: (\w+)\]\r?\n(?:\[timestamp: [^\]\r\n]*\]\r?\n)?([\s\S]*?)\r?\n\[\1:end\][\r\n]*/gm, (_, role: string, body: string) => `${role === 'user' ? 'You' : 'omp'}: ${body.trim()}\n`)
    .trim()
}
