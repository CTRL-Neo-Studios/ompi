// Windows keeps room for its window buttons where macOS keeps it for the traffic lights (main.css).
export default defineNuxtPlugin(() => {
  if (isWindows) document.documentElement.dataset.os = 'windows'
})
