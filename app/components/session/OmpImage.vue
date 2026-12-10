<script setup lang="ts">
// A picture from a session: pasted with a prompt, returned by a tool, or drawn by the model.
// Live frames carry its base64; a session's saved entries carry `blob:sha256:<hash>` instead,
// whose bytes the host reads from omp's blob store.
import type { ImageBlock } from '~/utils/omp/schema'
import { host } from '~/utils/omp/host'
import { errorText } from '~/utils/background'

const props = defineProps<{ image: Pick<ImageBlock, 'data' | 'mimeType'>, alt?: string }>()

const REF = /^blob:sha256:([a-f0-9]{64})$/i
const src = ref<string>()
/** Why the picture's bytes couldn't be read; shown where it would be (plans/W26 §3.1). */
const failed = ref<string>()
watchEffect(async () => {
  const { data, mimeType } = props.image
  const hash = REF.exec(data)?.[1]
  failed.value = undefined
  if (!hash) return (src.value = `data:${mimeType};base64,${data}`)
  src.value = undefined
  const base64 = await blob(hash).catch((e: unknown) => {
    if (props.image.data === data) failed.value = errorText(e)
    return undefined
  })
  if (base64 && props.image.data === data) src.value = `data:${mimeType};base64,${base64}`
})
</script>

<script lang="ts">
// ponytail: every image looked at stays cached for the app's life; an LRU if sessions with many
// large pictures make that show.
const cache = new Map<string, Promise<string>>()
function blob(hash: string): Promise<string> {
  let p = cache.get(hash)
  if (!p) {
    p = host.ompBlob(hash)
    p.catch(() => cache.delete(hash))
    cache.set(hash, p)
  }
  return p
}
</script>

<template>
  <!-- Nuxt UI's prose image: a click (or Enter on it) opens it fitted to the window; a click or
       Escape closes it (plans/W13 O2). -->
  <ProseImg
    v-if="src"
    :src="src"
    :alt="alt ?? 'Picture'"
    class="w-auto max-w-full"
    tabindex="0"
    @keydown.enter.prevent="($event.target as HTMLElement).click()"
  />
  <p
    v-else-if="failed"
    class="flex items-center gap-1.5 text-xs text-dimmed"
    :title="failed"
  >
    <UIcon
      name="i-lucide-image-off"
      class="size-4 shrink-0"
    />
    Couldn't load this picture
  </p>
</template>
