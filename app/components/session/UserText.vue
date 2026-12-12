<script setup lang="ts">
// A user message's text as typed, its mentions as chips in place (plans/W15-mentions.md §3.2):
// the session's bubbles without Markdown, and a message to an agent. The links omp's other
// mentions write (a pull request, a branch, a chat…) are chips too, and omp's magic keywords are
// tinted as its terminal tints them (plans/W42-composer.md §3.1, §3.9).
import { MENTION_CHIPS } from '~/composables/useSessionHere'
import { mentionChip, mentionPieces } from '~/utils/omp/mentions'
import type { FileRead, Piece } from '~/utils/omp/mentions'
import { linkPieces } from '~/utils/omp/mention-kinds'
import type { LinkPiece } from '~/utils/omp/mention-kinds'
import { keywordsIn } from '~/utils/omp/composer-extras'

const props = defineProps<{ text: string, read?: Readonly<Record<string, FileRead>> }>()
const chipFor = (path: string) => mentionChip(props.read, path)
provide(MENTION_CHIPS, chipFor)
const session = useSessionHere()
const pieces = computed(() => mentionPieces(props.text).flatMap<string | LinkPiece | Exclude<Piece, string>>(p => (typeof p === 'string' ? linkPieces(p) : [p])))

/** `s` cut at omp's keywords that are on, each marked. */
function words(s: string): { t: string, kw: boolean }[] {
  const on = session?.keywordList.value ?? []
  const found = keywordsIn(s, on)
  if (!found.length) return [{ t: s, kw: false }]
  const re = new RegExp(`(?<![\\w-])(${found.map(k => k.word).join('|')})(?![\\w-])`)
  return s.split(re).map((t, i) => ({ t, kw: i % 2 === 1 }))
}
</script>

<template>
  <template
    v-for="(p, i) in pieces"
    :key="i"
  >
    <template v-if="typeof p === 'string'">
      <span
        v-for="(w, j) in words(p)"
        :key="j"
        :class="{ kw: w.kw }"
        v-text="w.t"
      />
    </template>
    <LinkChip
      v-else-if="'link' in p"
      :piece="p"
    />
    <MentionChip
      v-else-if="chipFor(p.path)"
      :path="p.path"
    />
    <span
      v-else
      v-text="p.raw"
    />
  </template>
</template>

<style scoped>
.kw { background: linear-gradient(90deg, var(--ui-primary), var(--ui-warning)); -webkit-background-clip: text; background-clip: text; color: transparent; font-weight: 600; }
</style>
