<script setup lang="ts">
import { baseName } from '~/utils/paths'

const props = defineProps<{ path: string }>()
const start = computed(() => props.path.lastIndexOf(baseName(props.path)))
</script>

<template>
  <code class="block text-xs wrap-anywhere text-muted select-text">{{ path.slice(0, start) }}<wbr><span class="font-medium text-highlighted">{{ path.slice(start) }}</span></code>
</template>
