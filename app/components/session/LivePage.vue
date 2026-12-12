<script setup lang="ts">
// The box one of omp's pages shows in, live (plans/W34-browser-pip.md §3.1, §3.2): the native
// web view sits over it while `on`. Under it, the page's last picture: what shows while a menu
// or a dialog reaches over the box.
import type { Holder } from '~/composables/useLivePages'

const props = defineProps<{ block: number, on: boolean, by: Holder }>()
const box = ref<HTMLElement>()
const { picture } = useLivePlace(() => props.block, box, () => props.on, props.by)
</script>

<template>
  <div
    ref="box"
    class="live"
  >
    <img
      v-if="picture"
      :src="picture"
      alt=""
    >
  </div>
</template>

<style scoped>
.live { position: relative; overflow: hidden; background: var(--ui-bg); }
.live img { width: 100%; height: 100%; object-fit: contain; }
</style>
