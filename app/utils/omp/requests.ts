// Dialogs omp raises and the answers it accepts. Components render these models and call the
// session with what comes back; they never build an `extension_ui_response` themselves.
import type { FormInput, HtmlForm, HtmlFormData } from './form'
import { fieldQuestions, formData, parseHtmlForm } from './form'
import type { ApprovalDialog } from './live'
import type { AskQuestion, Dialog } from './schema'
import { computerAsk, computerCall } from './computer'

export type { ApprovalDialog }
export type ChoiceKind = 'approve' | 'approve-session' | 'remember' | 'deny' | 'other'

export interface Choice {
  /** omp's option text, sent back verbatim. */
  value: string
  kind: ChoiceKind
  /** A `remember` choice: what it covers (`target`: a call's exact file, URL or command), for how
   *  long, and the folder a `folder` grant names. */
  grant?: { covers: 'folder' | 'file' | 'target', always: boolean, folder?: string }
}

/** The response body for each kind of answer (merged into `extension_ui_response`). */
export type Answer
  = | { value: string }
    | { confirmed: boolean }
    | { cancelled: true, timedOut?: true }
    | { answers: { id: string, selectedOptions: string[], customInput?: string }[] }
    | { data: HtmlFormData }

/** omp's Ask and remember grants (`always-ask-cached`, plans/W11): `Approve Directory: <folder>`,
 *  `Approve File`, or a bare `Approve` for a target that isn't a file; each with an `Always`
 *  twin that lasts across sessions. */
const GRANT = /^(Always )?Approve(?: Directory: (.+)| (File))?$/

/** omp 19 labels the one-call option `Approve` alone, and `Approve Once` when grants are offered
 *  beside it, where a bare `Approve` is a grant instead. The session-wide grant of the other modes
 *  is `Approve <tool> for this session`. So an option is read against the whole set. */
export function approvalChoices(d: ApprovalDialog): Choice[] {
  const grants = d.options.includes('Approve Once')
  return d.options.map((value): Choice => {
    if (value === 'Deny') return { value, kind: 'deny' }
    if (value === 'Approve Once' || (value === 'Approve' && !grants)) return { value, kind: 'approve' }
    const m = grants ? GRANT.exec(value) : null
    if (m) return { value, kind: 'remember', grant: { covers: m[2] ? 'folder' : m[3] ? 'file' : 'target', always: !!m[1], ...(m[2] ? { folder: m[2] } : {}) } }
    return { value, kind: value.startsWith('Approve ') ? 'approve-session' : 'other' }
  })
}

/** The option that approves just this call, as the dialog offers it. */
export function approveOnce(d: ApprovalDialog): Answer {
  const once = approvalChoices(d).find(c => c.kind === 'approve')
  if (!once) throw new Error(`This approval has no single-call option (${d.options.join(', ')}).`)
  return { value: once.value }
}

/** The gated tool (not its enclosing eval or bash call), from the bridge or omp's title. */
export function approvalTool(d: ApprovalDialog): string | undefined {
  return typeof d.approval === 'object' ? d.approval.toolName : /^Allow tool: (\S+)/.exec(d.title)?.[1]
}

/** The approval's explanation, without the `Allow tool: <name>` heading. */
export const approvalDetail = (d: ApprovalDialog): string => d.title.replace(/^Allow tool: \S+\n?/, '')

/** A select that asks to let a tool call run: omp's own approvals and the bridge's file guard. */
export const isApproval = (d: Dialog): d is ApprovalDialog => d.method === 'select' && (!!d.approval || d.title.startsWith('Allow tool: '))

/** The bridge's file guard (outside-workspace) card, by its options. */
const GUARD_ALLOW = 'Allow this folder'

export interface ApprovalAction {
  label: string
  /** A second line, in the Remember menu: the folder a grant covers. */
  description?: string
  /** The option sent to omp; absent for ompi's own "Always allow here", and for the browser "Allow
   *  for this session", which omp's card leaves out. */
  answer?: string
  always?: true
  session?: true
  /** Enter picks the primary action, Esc the dismissing one. */
  primary?: true
  dismiss?: true
}

/** An approval as the request card shows it (UI-OVERHAUL §7, Island). */
export interface ApprovalView {
  what: string
  why?: string
  /** The command, path or paths, shown as code. */
  detail: string
  actions: ApprovalAction[]
  /** Ask and remember's grants, then ompi's own "Always allow <tool> here": the card's
   *  "Remember…" menu. Empty in the other modes, whose actions hold "Always allow here". */
  remember: ApprovalAction[]
}

const ASKS: Record<string, string> = { bash: 'Run this command?', ask_in_terminal: 'Run this command in the terminal, for you to answer?', eval: 'Run this code?', write: 'Write this file?', edit: 'Change this file?', browser: 'Use the browser?', goal: 'Change the goal: update it or mark it complete?' }
/** What a grant covers, as its menu item starts. */
const COVERS: Record<NonNullable<Choice['grant']>['covers'], string> = { folder: 'This folder', file: 'This file', target: 'This one' }
/** A folder by its last two names (`…/workspace/notes`), with the separator the path uses: a
 *  menu line cut from the end would keep only the part every folder shares. The card's detail
 *  has the whole path. */
const folderEnd = (path: string): string => {
  const parts = path.split(/[\\/]/).filter(Boolean)
  const sep = path.includes('\\') ? '\\' : '/'
  return parts.length > 2 ? `…${sep}${parts.slice(-2).join(sep)}` : path
}

/** omp's confirmation before it takes the foreground (`computer.control.acquire`). */
const CONTROL_ASK = 'Allow foreground computer control?'

/** `subject` is the call's one-line subject (command or path), when the call is known; `apps`
 *  names windows by id, for a computer call (plans/W36 §3.2). */
export function approvalView(d: ApprovalDialog, subject?: string, apps?: ReadonlyMap<string, string>): ApprovalView {
  const lines = d.title.split('\n')
  if (d.options.includes(GUARD_ALLOW)) {
    const paths = lines.slice(1, -1).join('\n').replace(/^Outside the workspace: /, '')
    return {
      what: 'Reach outside this workspace?',
      why: lines.at(-1),
      detail: paths || subject || '',
      actions: d.options.map(o => ({ label: o, answer: o, ...(o === GUARD_ALLOW ? { primary: true as const } : {}), ...(o === 'Deny' ? { dismiss: true as const } : {}) })),
      remember: [],
    }
  }
  const tool = approvalTool(d)
  const choices = approvalChoices(d)
  if (tool === 'media') {
    // The nested permission is for one invocation. A workspace grant would cover every
    // kind of media, not just the action named in the prompt.
    const detail = approvalDetail(d)
    const op = /^\s*"op":\s*"([a-z]+\.[a-zA-Z]+)"/m.exec(detail)?.[1]
    const actions: ApprovalAction[] = []
    const once = choices.find(c => c.kind === 'approve')
    if (once) actions.push({ label: 'Allow once', answer: once.value, primary: true })
    if (d.options.includes('Deny')) actions.push({ label: 'Deny', answer: 'Deny', dismiss: true })
    return {
      what: op ? `Allow media.${op}?` : 'Allow this media request?',
      why: 'Only this request in the running code. The provider may charge for it.',
      detail,
      actions,
      remember: [],
    }
  }
  const actions: ApprovalAction[] = []
  const remember: ApprovalAction[] = []
  for (const c of choices) {
    if (c.kind === 'approve') actions.push({ label: 'Allow once', answer: c.value, primary: true })
    else if (c.kind === 'approve-session') actions.push({ label: 'Allow for this session', answer: c.value })
    else if (c.kind === 'remember' && c.grant) remember.push({ label: `${COVERS[c.grant.covers]}, ${c.grant.always ? 'always' : 'for this session'}`, answer: c.value, description: c.grant.folder && folderEnd(c.grant.folder) })
    else if (c.kind === 'other') actions.push({ label: c.value, answer: c.value })
  }
  // Each step in a page asks. Only the browser: elsewhere omp leaves it out where every call must ask.
  if (tool === 'browser' && !remember.length && actions.some(a => a.primary) && !choices.some(c => c.kind === 'approve-session')) actions.push({ label: 'Allow for this session', session: true })
  if (tool && actions.some(a => a.primary)) (remember.length ? remember : actions).push({ label: remember.length ? `Always allow ${tool} here` : 'Always allow here', always: true })
  for (const c of choices) if (c.kind === 'deny') actions.push({ label: 'Deny', answer: c.value, dismiss: true })
  actions.sort((a, b) => Number(!!b.primary) - Number(!!a.primary))
  return {
    what: tool === 'computer' ? computerAsk(computerCall(approvalDetail(d)), apps) : (tool && ASKS[tool]) ?? (tool ? `Let omp use ${tool}?` : lines[0] ?? 'Allow this?'),
    detail: approvalDetail(d) || subject || '',
    actions,
    remember,
  }
}

export const choose = (value: string): Answer => ({ value })
export const confirm = (confirmed: boolean): Answer => ({ confirmed })
export const text = (value: string): Answer => ({ value })
export const cancel = (timedOut = false): Answer => (timedOut ? { cancelled: true, timedOut: true } : { cancelled: true })

/** Seconds a dialog stays open before it answers itself, when omp sets a limit. */
export const timeoutOf = (d: Dialog): number | undefined => ('timeout' in d ? d.timeout : undefined)

export type Picks = Record<string, string[]>
export type Typed = Record<string, string | undefined>

/** Every question has a pick or typed text. */
export const askReady = (questions: readonly AskQuestion[], picked: Picks, typed: Typed): boolean =>
  questions.every(q => (picked[q.id]?.length ?? 0) > 0 || !!typed[q.id]?.trim())

/** omp rejects an answer that has both picks and typed text, so typed text wins: it is the
 *  "Other" answer and replaces the picks for that question. */
export function askAnswer(questions: readonly AskQuestion[], picked: Picks, typed: Typed): Answer {
  return {
    answers: questions.map((q) => {
      const own = typed[q.id]?.trim()
      return own ? { id: q.id, selectedOptions: [], customInput: own } : { id: q.id, selectedOptions: picked[q.id] ?? [] }
    }),
  }
}

/** Toggle a pick: single-choice questions keep one. */
export function togglePick(picked: Picks, qid: string, label: string, multi: boolean): Picks {
  const cur = picked[qid] ?? []
  return { ...picked, [qid]: multi ? (cur.includes(label) ? cur.filter(l => l !== label) : [...cur, label]) : [label] }
}

/** A form's reply: exactly the names and value shapes omp accepts (see `form.ts`). */
export const formAnswer = (form: HtmlForm, input: FormInput): Answer => ({ data: formData(form, input) })

/**
 * omp drops notes over RPC, so ompi sends them as a steer right after the form reply. Undefined
 * when there are none. `notes` is keyed by field index, like `FormInput`.
 */
export function notesMessage(form: HtmlForm, notes: Record<number, string | undefined>): string | undefined {
  const questions = fieldQuestions(form)
  const lines = form.fields.flatMap((f, i) => {
    const note = notes[i]?.trim()
    return note ? [`- ${questions.get(f) ?? f.name}: ${note}`] : []
  })
  return lines.length ? `Notes on my answers:\n${lines.join('\n')}` : undefined
}

/** A dialog as the UI shows it, in ompi's own terms. A choice's `value` is what omp is sent,
 *  `label` what the card says. */
export type DialogView
  = | { kind: 'questions', questions: readonly AskQuestion[] }
    | { kind: 'form', form: HtmlForm }
    | { kind: 'choice', title: string, options: { value: string, label: string, description?: string }[] }
    | { kind: 'confirm', title: string, message: string }
    | { kind: 'text', title: string, multiline: boolean, placeholder?: string, prefill: string }

/** omp's `/review` questions in words (plans/W17-review.md §3.2); omp is answered with its own. */
const TITLES: Record<string, string> = {
  'Review Mode': 'What should omp review?',
  'Select base branch to compare against': 'Compare with which branch?',
  'Select commit to review': 'Which commit?',
}
const BASE_BRANCH = 'Select base branch to compare against'

/** Options numbered "1. …", "2. …" in order read without the numbers: the card is a list. */
function choiceLabels(options: readonly string[]): string[] {
  const numbered = options.length > 1 && options.every((o, i) => o.startsWith(`${i + 1}. `))
  return numbered ? options.map(o => o.slice(o.indexOf(' ') + 1)) : [...options]
}

/** `checkedOut`: the branch the session is on, which omp's base-branch question lists and then
 *  refuses ("No changes between feature and feature"); it goes last, saying so. */
export function dialogView(d: Dialog, checkedOut?: string): DialogView {
  switch (d.method) {
    case 'ask':
      return { kind: 'questions', questions: d.questions }
    case 'form':
      return { kind: 'form', form: parseHtmlForm(d.html) }
    case 'select': {
      const labels = choiceLabels(d.options)
      const options = d.options.map((value, i) => ({ value, label: labels[i]!, description: d.optionDetails?.[i]?.description }))
      if (d.title === BASE_BRANCH && checkedOut) {
        const at = options.findIndex(o => o.value === checkedOut)
        if (at >= 0) options.push({ ...options.splice(at, 1)[0]!, description: 'Checked out: nothing to compare' })
      }
      return { kind: 'choice', title: TITLES[d.title] ?? d.title, options }
    }
    case 'confirm':
      // omp asking for the keyboard and mouse (`computer.control.acquire`, plans/W36 §3.2).
      if (d.title === CONTROL_ASK) return { kind: 'confirm', title: 'omp wants to take the keyboard and mouse', message: `${(d.message ?? '').split('\n\n')[0]}\n\nFor this task only. Esc on your keyboard, or Stop, takes them back.` }
      return { kind: 'confirm', title: d.title, message: d.message }
    case 'input':
      return { kind: 'text', title: d.title, multiline: false, placeholder: d.placeholder, prefill: '' }
    case 'editor':
      return { kind: 'text', title: d.title, multiline: true, prefill: d.prefill ?? '' }
  }
}
