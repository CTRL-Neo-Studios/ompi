// Default's dot-matrix spinner and caret, and the thinking indicator's matrix, step through
// frames generated in `utils/dots.ts`; their keyframes go into the document once, here. The rules
// that use them are in main.css and ThinkingIndicator.vue.
import { dotGlyphCss, matrixCss } from '~/utils/dots'

export default defineNuxtPlugin(() => {
  if (document.getElementById('ompi-dots')) return
  const style = document.createElement('style')
  style.id = 'ompi-dots'
  style.textContent = dotGlyphCss() + matrixCss()
  document.head.append(style)
})
