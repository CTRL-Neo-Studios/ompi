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
