// Windows keeps room for its window buttons where macOS keeps it for the traffic lights (main.css).
export default defineNuxtPlugin(() => {
  if (navigator.userAgent.includes('Windows')) document.documentElement.dataset.os = 'windows'
})
