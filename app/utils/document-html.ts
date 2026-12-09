// A document as HTML (plans/W14-artifacts.md §3.2): "Copy as formatted text" and Save as… a web
// page. Parsed as a reply is (`OmpMarkdown`): raw HTML stays text, unsafe links are dropped.
import { createMarkdownParser } from 'comark'
import alert from 'comark/plugins/alert'
import security from 'comark/plugins/security'
import taskList from 'comark/plugins/task-list'
import { renderHtmlFromDocument } from 'comark/render/html'

const parse = createMarkdownParser({ registerDefaultPlugins: false, plugins: [alert(), taskList(), security()] })

/** The document's body as HTML. */
export async function documentHtml(markdown: string): Promise<string> {
  return renderHtmlFromDocument(await parse(markdown))
}

const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** A page that stands alone: a browser opens it and prints it as it reads. */
export function htmlPage(title: string, body: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${escape(title)}</title>
<style>body{max-width:46rem;margin:3rem auto;padding:0 1.25rem;font:16px/1.6 system-ui,sans-serif;color:#1c1c1b}pre,code{font-family:ui-monospace,monospace;font-size:.9em}pre{padding:.75rem 1rem;background:#f4f4f3;border-radius:6px;overflow:auto}table{border-collapse:collapse}th,td{border:1px solid #ddd;padding:.3rem .6rem}blockquote{margin-left:0;padding-left:1rem;border-left:3px solid #ddd;color:#555}</style>
</head><body>
${body}
</body></html>
`
}
