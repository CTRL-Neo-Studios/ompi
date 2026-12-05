// Links in the app come from untrusted model output. The app has one page, so no link may
// navigate the window: web and mail links open in the user's browser, everything else does nothing.

const EXTERNAL = new Set(['http:', 'https:', 'mailto:'])

/** What a click on `href` should do, for a page at `base`. */
export function linkAction(href: string, base: string): { open: string } | 'hash' | 'block' {
  if (href.startsWith('#')) return 'hash'
  let url: URL
  try {
    url = new URL(href, base)
  }
  catch {
    return 'block'
  }
  if (!EXTERNAL.has(url.protocol)) return 'block'
  // A relative link (`src/foo.ts`, `/docs`) resolves to the app's own address: never go there.
  // (Origins can't be compared: `tauri://` and `mailto:` both have the opaque origin "null".)
  const app = new URL(base)
  if (url.protocol === app.protocol && url.host === app.host) return 'block'
  return { open: url.href }
}

/** A URL omp asked the user to open, if it is a web address. */
export function webUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  }
  catch {
    return undefined
  }
}
