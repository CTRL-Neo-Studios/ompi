// Dialogs omp raises and the answers it accepts. Components render these models and call the
// session with what comes back; they never build an `extension_ui_response` themselves.
import type { FormInput, HtmlForm, HtmlFormData } from './form'
import { fieldQuestions, formData, parseHtmlForm } from './form'
import type { ApprovalDialog } from './live'
import type { AskQuestion, Dialog } from './schema'

export type { ApprovalDialog }
export type ChoiceKind = 'approve' | 'approve-session' | 'deny' | 'other'

export interface Choice {
  /** omp's option text, sent back verbatim. */
  value: string
  kind: ChoiceKind
}

/** The response body for each kind of answer (merged into `extension_ui_response`). */
export type Answer
  = | { value: string }
    | { confirmed: boolean }
    | { cancelled: true, timedOut?: true }
    | { answers: { id: string, selectedOptions: string[], customInput?: string }[] }
    | { data: HtmlFormData }

/** omp 19 labels the one-call option `Approve Once` when a grant exists, else `Approve`; the
 *  session-wide grant is `Approve <tool> for this session`. Any value omp doesn't know is a deny. */
export function classify(option: string): ChoiceKind {
  if (option === 'Approve' || option === 'Approve Once') return 'approve'
  if (option === 'Deny') return 'deny'
  if (option.startsWith('Approve ')) return 'approve-session'
  return 'other'
}

export const approvalChoices = (d: ApprovalDialog): Choice[] => d.options.map(value => ({ value, kind: classify(value) }))

/** The option that approves just this call, as the dialog offers it. */
export function approveOnce(d: ApprovalDialog): Answer {
  const once = d.options.find(o => classify(o) === 'approve')
  if (!once) throw new Error(`This approval has no single-call option (${d.options.join(', ')}).`)
  return { value: once }
}

/** The tool an approval is for: the title is `Allow tool: <name>` and may carry details after it. */
export function approvalTool(d: ApprovalDialog): string | undefined {
  return /^Allow tool: (\S+)/.exec(d.title)?.[1]
}

/** The approval's explanation, without the `Allow tool: <name>` heading. */
export const approvalDetail = (d: ApprovalDialog): string => d.title.replace(/^Allow tool: \S+\n?/, '')

/** A select that asks to let a tool call run: omp's own approvals and the bridge's file guard. */
export const isApproval = (d: Dialog): d is ApprovalDialog => d.method === 'select' && (!!d.approval || d.title.startsWith('Allow tool: '))

/** The bridge's file guard (outside-workspace) card, by its options. */
const GUARD_ALLOW = 'Allow this folder'

export interface ApprovalAction {
  label: string
  /** The option sent to omp; absent for ompi's own "Always allow here". */
  answer?: string
  always?: true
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
}

const ASKS: Record<string, string> = { bash: 'Run this command?', eval: 'Run this code?', write: 'Write this file?', edit: 'Change this file?', browser: 'Use the browser?' }

/** `subject` is the call's one-line subject (command or path), when the call is known. */
export function approvalView(d: ApprovalDialog, subject?: string): ApprovalView {
  const lines = d.title.split('\n')
  if (d.options.includes(GUARD_ALLOW)) {
    const paths = lines.find(l => l.startsWith('Outside the workspace: '))?.slice('Outside the workspace: '.length)
    return {
      what: 'Reach outside this workspace?',
      why: lines.find(l => l.startsWith('Allowing adds ')),
      detail: paths ?? subject ?? '',
      actions: d.options.map(o => ({ label: o, answer: o, ...(o === GUARD_ALLOW ? { primary: true as const } : {}), ...(classify(o) === 'deny' ? { dismiss: true as const } : {}) })),
    }
  }
  const tool = d.approval?.toolName ?? approvalTool(d)
  const actions: ApprovalAction[] = []
  for (const c of approvalChoices(d)) {
    if (c.kind === 'approve') actions.push({ label: 'Allow once', answer: c.value, primary: true })
    else if (c.kind === 'approve-session') actions.push({ label: 'Allow for this session', answer: c.value })
    else if (c.kind === 'other') actions.push({ label: c.value, answer: c.value })
  }
  if (tool && actions.some(a => a.primary)) actions.push({ label: 'Always allow here', always: true })
  for (const c of approvalChoices(d)) if (c.kind === 'deny') actions.push({ label: 'Deny', answer: c.value, dismiss: true })
  actions.sort((a, b) => Number(!!b.primary) - Number(!!a.primary))
  return {
    what: (tool && ASKS[tool]) ?? (tool ? `Let omp use ${tool}?` : lines[0] ?? 'Allow this?'),
    detail: approvalDetail(d) || subject || '',
    actions,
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

/** A dialog as the UI shows it, in ompi's own terms. */
export type DialogView
  = | { kind: 'questions', questions: readonly AskQuestion[] }
    | { kind: 'form', form: HtmlForm }
    | { kind: 'choice', title: string, options: { value: string, description?: string }[] }
    | { kind: 'confirm', title: string, message: string }
    | { kind: 'text', title: string, multiline: boolean, placeholder?: string, prefill: string }

export function dialogView(d: Dialog): DialogView {
  switch (d.method) {
    case 'ask':
      return { kind: 'questions', questions: d.questions }
    case 'form':
      return { kind: 'form', form: parseHtmlForm(d.html) }
    case 'select':
      return { kind: 'choice', title: d.title, options: d.options.map((value, i) => ({ value, description: d.optionDetails?.[i]?.description })) }
    case 'confirm':
      return { kind: 'confirm', title: d.title, message: d.message }
    case 'input':
      return { kind: 'text', title: d.title, multiline: false, placeholder: d.placeholder, prefill: '' }
    case 'editor':
      return { kind: 'text', title: d.title, multiline: true, prefill: d.prefill ?? '' }
  }
}
