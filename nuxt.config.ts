// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({

  modules: [
    '@nuxt/ui',
    '@comark/vue',
    '@vueuse/nuxt',
    '@nuxt/icon',
    '@nuxt/fonts',
    '@nuxt/eslint',
  ],

  // Enable SSG
  ssr: false,

  // One window, one shell: tabs replace routes.
  pages: false,

  // Component names come from the file name only (session/ToolCard.vue → <ToolCard>).
  components: [{ path: '~/components', pathPrefix: false }],
  // Off unless asked for (`NUXT_DEVTOOLS=1`): its hooks cost on every render in `tauri dev`.
  devtools: { enabled: !!process.env.NUXT_DEVTOOLS },

  css: ['~/assets/css/main.css'],

  compatibilityDate: '2026-01-20',
  vite: {
    // Better support for Tauri CLI output
    clearScreen: false,
    // Enable environment variables
    // Additional environment variables can be found at
    // https://v2.tauri.app/reference/environment-variables/
    envPrefix: ['VITE_', 'TAURI_'],
    server: {
      // Tauri requires a consistent port
      strictPort: true,
    },
    optimizeDeps: {
      // The document editor ships `.vue` files and must share CodeMirror's packages with the
      // source editor (one `@codemirror/state`), so Vite compiles it with the app.
      exclude: ['@type32/codemirror-rich-obsidian-editor'],
      include: [
        '@tauri-apps/plugin-store',
        '@comark/vue',
        '@comark/plugin-shiki',
        '@tauri-apps/plugin-dialog',
        '@tauri-apps/plugin-clipboard-manager',
        '@tauri-apps/plugin-opener',
        '@tauri-apps/plugin-updater',
        '@tauri-apps/plugin-process',
        '@tauri-apps/api/webview',
        '@tauri-apps/api/event',
        '@tauri-apps/api/core',
        'tailwindcss/colors',
        'zod',
      ],
    },
    // The Shiki worker (`app/workers/shiki.ts`) loads themes and grammars on demand, which
    // the default `iife` worker format can't split into chunks.
    worker: {
      format: 'es',
    },
  },

  eslint: {
    config: {
      stylistic: true,
    },
  },

  // The app has no server and its CSP allows no network fetch, so an icon that isn't bundled
  // shows as a blank in the built app (Home, All projects and Open a folder were blank). Every
  // `i-…` name in the app's sources goes into the client bundle; nothing is fetched.
  icon: {
    clientBundle: { scan: { globInclude: ['app/**/*.{vue,ts}'] } },
    // The micrographics copied from the pack (`scripts/micrographics.ts`) as `i-mg-…`.
    customCollections: [{ prefix: 'mg', dir: './public/micrographics/icons' }],
    fallbackToApi: false,
  },
})
