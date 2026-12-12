// The `@` list's kinds beyond files (plans/W42-composer.md §3.1), gathered for one session each
// time the list opens: omp's models, this project's other conversations, git's branches, tags and
// recent commits, GitHub's open pull requests and issues, omp's MCP resources and mentionable
// preludes, SSH hosts and saved secrets. Each source adds its rows as it answers; one that fails
// adds none.
import { z } from 'zod'
import type { Session } from '~/composables/useSession'
import type { MentionKind, MentionRow } from '~/utils/omp/mention-kinds'
import { MENTION_SCOPES } from '~/utils/omp/mention-kinds'
import { sameFolder } from '~/utils/paths'

const icon = (k: MentionKind) => MENTION_SCOPES.find(s => s.value === k)!.icon
// shortcut: omp's mentionable preludes, as its 19.5 list names them (`eval/mentionable-preludes.ts`
// isn't loadable from an extension); a new one shows once added here.
const PRELUDES: MentionRow[] = [
  { kind: 'integrations', label: 'Computer', detail: 'omp sees and works your windows', insert: 'help://eval/computer', icon: 'i-lucide-mouse-pointer-2' },
  { kind: 'integrations', label: 'Browser', detail: 'omp drives a browser', insert: 'help://eval/browser', icon: 'i-lucide-globe' },
]
const GhList = z.array(z.object({ number: z.number(), title: z.string().catch('') }))

export function useMentionRows(session: Session, open: Ref<boolean>) {
  const rows = shallowRef<MentionRow[]>([])
  const ws = useWorkspaces()
  let round = 0

  const add = (n: number, more: MentionRow[]) => {
    if (n === round && more.length) rows.value = [...rows.value, ...more]
  }
  const run = async (program: 'git' | 'gh', args: string[]) => {
    const r = await session.gitRun(program, args)
    if (r.code !== 0) throw new Error(r.err)
    return r.out
  }

  watch(open, (on) => {
    if (!on) return
    const n = ++round
    rows.value = []
    // This project's other conversations, newest first.
    const here = sameFolder(session.target.cwd)
    add(n, ws.sessions.value
      .filter(m => sameFolder(m.cwd) === here && m.file !== session.sessionFile.value)
      .sort((a, b) => b.lastActivityMs - a.lastActivityMs)
      .slice(0, 40)
      .map(m => ({ kind: 'chats', label: m.title || m.lastPrompt || 'Untitled', insert: `session://${m.id}`, icon: icon('chats') })))
    add(n, PRELUDES)
    void session.models().then(list => add(n, list.map(m => ({ kind: 'models', label: m.name || m.id, detail: m.provider, insert: `^${m.provider}/${m.id}`, icon: icon('models') }))), () => undefined)
    void session.mentionExtras().then(x => add(n, [
      ...x.resources.map(r => ({ kind: 'integrations' as const, label: r.label, detail: r.server, insert: `mcp://${r.uri}`, icon: icon('integrations') })),
      ...x.ssh.map(h => ({ kind: 'ssh' as const, label: h, insert: `ssh://${h}`, icon: icon('ssh') })),
      ...x.secrets.map(id => ({ kind: 'secrets' as const, label: id, detail: 'saved secret', insert: `@s:${id}`, icon: icon('secrets') })),
    ]), () => undefined)
    if (!session.caps.value.git) return
    // The diffs only in a repository: refs and log simply fail outside one.
    void session.gitStatus().then(st => st.repo && add(n, [
      { kind: 'git', label: 'Uncommitted changes', detail: 'diff', insert: 'git://diff', icon: 'i-lucide-file-diff' },
      { kind: 'git', label: 'Staged changes', detail: 'diff', insert: 'git://diff/staged', icon: 'i-lucide-file-diff' },
      { kind: 'git', label: 'Unstaged changes', detail: 'diff', insert: 'git://diff/unstaged', icon: 'i-lucide-file-diff' },
    ]), () => undefined)
    void run('git', ['for-each-ref', '--sort=-committerdate', '--count=60', '--format=%(refname)', 'refs/heads', 'refs/tags']).then(out => add(n, out.split('\n').filter(Boolean).map((ref) => {
      const tag = ref.startsWith('refs/tags/')
      const name = ref.replace(/^refs\/(?:heads|tags)\//, '')
      return { kind: 'git' as const, label: name, detail: tag ? 'tag' : 'branch', insert: `git://${tag ? 'tag' : 'branch'}/${name}`, icon: tag ? 'i-lucide-tag' : icon('git') }
    })), () => undefined)
    void run('git', ['log', '-n', '30', '--format=%H%x09%s']).then(out => add(n, out.split('\n').filter(Boolean).map((line) => {
      const [sha, subject] = line.split('\t')
      return { kind: 'git' as const, label: subject || sha!.slice(0, 7), detail: sha!.slice(0, 7), insert: `git://commit/${sha}`, icon: 'i-lucide-git-commit-horizontal' }
    })), () => undefined)
    for (const what of ['pr', 'issue'] as const) {
      void run('gh', [what, 'list', '--limit', '30', '--json', 'number,title']).then(out => add(n, GhList.parse(JSON.parse(out)).map(p => ({
        kind: 'github' as const, label: p.title, detail: `${what === 'pr' ? 'pull request' : 'issue'} #${p.number}`, insert: `${what}://${p.number}`, icon: what === 'pr' ? icon('github') : 'i-lucide-circle-dot',
      }))), () => undefined)
    }
  })

  return rows
}
