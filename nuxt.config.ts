// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
    devtools: {enabled: true},

    modules: [
      "@nuxt/ui",
      "@comark/vue",
      "@vueuse/nuxt",
      "@nuxt/icon",
      "@nuxt/fonts",
      "@nuxt/eslint",
    ],

    eslint: {
        config: {
            stylistic: true,
        },
    },

    css: ["~/assets/css/main.css"],

    // One window, one shell: tabs replace routes.
    pages: false,

    // Component names come from the file name only (session/ToolCard.vue → <ToolCard>).
    components: [{ path: "~/components", pathPrefix: false }],

    compatibilityDate: "2026-01-20",

    // Enable SSG
    ssr: false,
    vite: {
        // Better support for Tauri CLI output
        clearScreen: false,
        // Enable environment variables
        // Additional environment variables can be found at
        // https://v2.tauri.app/reference/environment-variables/
        envPrefix: ["VITE_", "TAURI_"],
        server: {
            // Tauri requires a consistent port
            strictPort: true,
        },
        optimizeDeps: {
            include: [
                "@tauri-apps/plugin-store",
                "@comark/vue",
                "@comark/plugin-shiki",
                "@tauri-apps/plugin-dialog",
                "@tauri-apps/plugin-clipboard-manager",
                "@tauri-apps/plugin-opener",
                "@tauri-apps/api/webview",
                "@tauri-apps/api/event",
                "@tauri-apps/api/core",
                "tailwindcss/colors",
                "@vue/devtools-core",
                "@vue/devtools-kit",
                "zod",
            ]
        }
    },
});