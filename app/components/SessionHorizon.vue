<script lang="ts">
import type { Tab } from '~/composables/useTabs'

// A parked tab can remount. Its first light belongs to the tab, not the element.
const seen = new WeakSet<Tab>()
</script>

<script setup lang="ts">
const props = defineProps<{ tab: Tab }>()
const light = useTemplateRef('light')

if (!seen.has(props.tab)) {
  seen.add(props.tab)
  onMounted(() => {
    if (document.documentElement.dataset.preset === 'minimal' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    light.value?.animate([
      { opacity: 0.2, clipPath: 'inset(0 42%)' },
      { opacity: 1, clipPath: 'inset(0)' },
    ], { duration: 300, easing: 'ease-out' })
  })
}
</script>

<template>
  <span
    class="horizon deco"
    aria-hidden="true"
  >
    <span ref="light" />
  </span>
</template>

<style scoped>
.horizon {
  position: relative;
  display: block;
  flex: none;
  width: 176px;
  height: 56px;
  pointer-events: none;
  color: color-mix(in srgb, var(--ui-primary) 85%, var(--ui-text-highlighted));
}
.horizon > span {
  --rise: 32px;
  --sun: 50%;
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, transparent, currentColor var(--sun), transparent) 0 var(--rise) / 100% 1px no-repeat,
    radial-gradient(ellipse 72px 7px at var(--sun) var(--rise), color-mix(in srgb, currentColor 42%, transparent), transparent),
    radial-gradient(ellipse 76px 24px at var(--sun) var(--rise), color-mix(in srgb, currentColor 22%, transparent), transparent);
}
:root[data-preset="clean"] .horizon > span::before {
  content: '';
  position: absolute;
  inset: 20px 76px auto;
  height: 12px;
  border-radius: 12px 12px 0 0;
  background: linear-gradient(currentColor, transparent);
  opacity: .6;
}
:root[data-preset="digitization"] .horizon::before {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--ui-text-muted);
  mask: url('/illustrations/horizon.svg') no-repeat;
}
/* The waterline and sun in the etching. Reveal the light through fixed cells. */
:root[data-preset="digitization"] .horizon > span {
  --rise: 40px;
  --sun: 62%;
  mask: linear-gradient(#000 0 0) 0 var(--rise) / 100% 2px no-repeat, url('/composer-fringe.svg');
}
:root[data-preset="technical"] .horizon > span {
  background:
    linear-gradient(currentColor 0 0) center / 113px 1px no-repeat,
    linear-gradient(currentColor 0 0) center / 1px 13px no-repeat,
    repeating-linear-gradient(90deg, currentColor 0 1px, transparent 1px 8px) center / 113px 5px no-repeat;
}
</style>
