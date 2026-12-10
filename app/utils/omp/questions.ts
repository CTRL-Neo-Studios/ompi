// The questions card and the card round (UI-OVERHAUL §7, Island). Both run on the form model in
// `form.ts`: omp 19's `ask` sends an HTML form, and the older `ask` questions are turned into one
// here, so there is a single set of answer rules. Nothing is sent until the user submits.
import type { Answer } from './requests'
import type { ChoiceField, FormBlock, FormField, FormInput, FormSpan, HtmlForm } from './form'
import { fieldQuestions, parseHtmlForm, spansText } from './form'
import type { AskQuestion } from './schema'
import type { ToolView } from './transcript'

/** One question as the card shows it: a field of the form, with what the form says before it. */
export interface QuestionStep {
  /** Index in `form.fields`. */
  field: number
  question: string
  /** The section's title, on the first question of a section that has one and doesn't use it as the question. */
  section?: string
  /** Text, lists, code and pictures between the previous question and this one. */
  context: FormBlock[]
}

/** The form's questions in order. A text block that became a question's wording is not repeated as
 *  context. Text after the last question is dropped: forms end on their questions. */
export function questionSteps(form: HtmlForm): QuestionStep[] {
  const questions = fieldQuestions(form)
  const steps: QuestionStep[] = []
  // Text in a section without questions (an introduction) leads into the next question.
  let context: FormBlock[] = []
  for (const section of form.sections) {
    const title = spansText(section.title).replace(/\s+/g, ' ').trim()
    let firstInSection = true
    for (const block of section.blocks) {
      if (block.kind !== 'field') {
        context.push(block)
        continue
      }
      const question = questions.get(block.field) ?? block.field.name
      const last = context.at(-1)
      if (last?.kind === 'text' && spansText(last.spans).replace(/\s+/g, ' ').trim() === question) context = context.slice(0, -1)
      steps.push({
        field: form.fields.indexOf(block.field),
        question,
        ...(firstInSection && title && title !== question ? { section: title } : {}),
        context,
      })
      firstInSection = false
      context = []
    }
  }
  return steps
}

/** A question has an answer: a pick, "Other" text, or typed text. */
export function isAnswered(form: HtmlForm, input: FormInput, field: number): boolean {
  const f = form.fields[field]
  if (!f) return false
  if (f.kind === 'text') return !!input.text[field]?.trim()
  return (input.checked[field]?.length ?? 0) > 0 || !!input.other[field]?.trim()
}

export const answeredCount = (form: HtmlForm, input: FormInput, steps: readonly QuestionStep[]): number =>
  steps.filter(s => isAnswered(form, input, s.field)).length

/** What the user's text says the answer is, for a note's placeholder ("Note for Geist Mono"). */
export function pickedText(form: HtmlForm, input: FormInput, field: number): string {
  const f = form.fields[field]
  if (f?.kind !== 'choice') return ''
  const picked = (input.checked[field] ?? []).map(o => spansText(f.options[o]?.label ?? []))
  const other = input.other[field]?.trim()
  return [...picked, ...(other ? [other] : [])].join(', ')
}

// --- the older `ask` questions, as a form

const span = (text: string): FormSpan[] => [{ text }]

/** omp's `ask` questions as a form: one choice field per question, each with "Other". */
export function askForm(questions: readonly AskQuestion[]): HtmlForm {
  const fields: ChoiceField[] = questions.map(q => ({
    kind: 'choice',
    name: q.id,
    multi: !!q.multi,
    select: false,
    other: true,
    label: span(q.question),
    options: q.options.map(o => ({ value: o.label, label: span(o.label), checked: false, disabled: false, ...(o.description ? { description: o.description } : {}) })),
    required: false,
  }))
  return {
    sections: fields.map(field => ({ title: [], blocks: [{ kind: 'field', field }], fieldset: false })),
    fields,
    hidden: [],
    cards: [],
  }
}

/** The `ask` reply from form input. omp rejects picks and typed text together, so typed text wins. */
export function askReply(questions: readonly AskQuestion[], input: FormInput): Answer {
  return {
    answers: questions.map((q, i) => {
      const own = input.other[i]?.trim()
      if (own) return { id: q.id, selectedOptions: [], customInput: own }
      return { id: q.id, selectedOptions: (input.checked[i] ?? []).flatMap(o => (q.options[o] ? [q.options[o].label] : [])) }
    }),
  }
}

// --- the card round

/** Cards answered so far, in order: undo takes back the last. A skipped card has no verdict. */
export interface DeckState {
  input: FormInput
  history: number[]
}

/** The card on top, or undefined when every card has an answer or a skip. */
export const deckCurrent = (form: HtmlForm, state: DeckState): number | undefined =>
  state.history.length < form.cards.length ? state.history.length : undefined

/** Answer the top card: true is yes, false is no, undefined skips it. */
export function deckAnswer(form: HtmlForm, state: DeckState, verdict: boolean | undefined): DeckState {
  const card = deckCurrent(form, state)
  if (card === undefined) return state
  return { input: { ...state.input, cards: { ...state.input.cards, [card]: verdict } }, history: [...state.history, card] }
}

export function deckUndo(state: DeckState): DeckState {
  const card = state.history.at(-1)
  if (card === undefined) return state
  const cards = Object.fromEntries(Object.entries(state.input.cards).filter(([k]) => Number(k) !== card))
  return { input: { ...state.input, cards }, history: state.history.slice(0, -1) }
}

/** A drag far enough to the right says yes, to the left no; anything shorter springs back. */
export const DRAG_ANSWER_PX = 80
export function dragVerdict(dx: number): boolean | 'back' {
  return Math.abs(dx) > DRAG_ANSWER_PX ? dx > 0 : 'back'
}

// --- an `ask` call in the transcript

/** One question of an `ask` as its card in the transcript shows it. */
export interface AskItem {
  question: string
  /** Picks joined with commas, or the typed text; none while waiting, dismissed, or skipped. */
  answer?: string
  /** The answer was typed, not picked: the card quotes it. */
  typed?: boolean
  notes: string[]
  /** The choices offered, for the opened card (plans/W13 O1); absent for a typed-only question. */
  options?: string[]
  /** The options picked. */
  picked?: string[]
}

export interface AskSummary {
  state: 'answered' | 'waiting' | 'dismissed'
  items: AskItem[]
}

/** omp's two errors for a dismissed `ask`: the form closed, or the turn stopped while it waited. */
const CANCELLED = /Ask input was cancelled|Ask tool was cancelled by the user/
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const records = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The questions as the model sent them: omp's older `questions`, or an HTML form (its fields, then
 *  its swipe cards, each by its first line of text). */
function asked(args: Record<string, unknown>, form: HtmlForm | undefined): AskItem[] {
  if (form) {
    const cards = form.cards.map(c => c.blocks.find(b => b.kind === 'text')).map(b => (b?.kind === 'text' ? clean(spansText(b.spans)) : ''))
    return [...questionSteps(form).map(s => s.question), ...cards].filter(Boolean).map(question => ({ question, notes: [] }))
  }
  return records(args.questions).map(q => ({ question: str(q.question), notes: [] }))
}

/** A form's answer was typed: a text field's, or a choice's "Other" text, which names none of its options. */
function typedIn(field: FormField | undefined, answer: string): boolean {
  if (!field) return false
  return field.kind === 'text' || !field.options.some(o => answer.includes(clean(spansText(o.label))))
}

/** An `ask` call as a card: what was asked and what came back (omp's `details`). Undefined for an
 *  error other than the user dismissing it, which stays a tool row with its text. */
export function askSummary(call: ToolView): AskSummary | undefined {
  const html = str(call.args.html)
  const form = html ? parseHtmlForm(html) : undefined
  if (call.status === 'error') {
    const text = call.result?.content.map(b => (b.type === 'text' ? b.text : '')).join('') ?? ''
    return CANCELLED.test(text) ? { state: 'dismissed', items: asked(call.args, form) } : undefined
  }
  if (call.status === 'running') return { state: 'waiting', items: asked(call.args, form) }
  const d = call.result?.details ?? {}
  // omp's older questions: the picks, or the text typed in place of them.
  const results = records(d.results)
  if (results.length) {
    // omp's result repeats the options; the call's arguments have them as `{label}` otherwise.
    const offered = new Map(records(call.args.questions).map(q => [str(q.question), records(q.options).map(o => str(o.label))]))
    return { state: 'answered', items: results.map((q) => {
      const typed = str(q.customInput)
      const chosen = Array.isArray(q.selectedOptions) ? q.selectedOptions.filter(o => typeof o === 'string') : []
      const options = (Array.isArray(q.options) ? q.options.filter(o => typeof o === 'string') : offered.get(str(q.question)) ?? []).filter(Boolean)
      return { question: str(q.question), answer: typed || chosen.join(', ') || undefined, typed: !!typed, notes: [], ...(options.length ? { options, picked: chosen } : {}) }
    }) }
  }
  // A form: each answer already in words (picks joined), and notes on the picks, by field name.
  const fields = new Map(form?.fields.map(f => [f.name, f]))
  const notes = records(d.notes)
  return { state: 'answered', items: records(d.answers).map((a) => {
    const name = str(a.name)
    const answer = str(a.answer)
    const field = fields.get(name)
    const options = field?.kind === 'choice' ? field.options.map(o => clean(spansText(o.label))).filter(Boolean) : []
    return {
      question: str(a.question),
      answer: answer || undefined,
      typed: !!answer && typedIn(field, answer),
      notes: notes.filter(n => n.name === name).map(n => str(n.text)).filter(Boolean),
      // ponytail: picks are matched by label in the joined answer, so a label holding ", " matches whole only.
      ...(options.length ? { options, picked: options.filter(o => answer === o || answer.split(', ').includes(o)) } : {}),
    }
  }) }
}

/** The answers as plain text, for Copy answers: each question, then its answer and notes. */
export const askText = (s: AskSummary): string =>
  s.items.map(i => [i.question, i.answer ? (i.typed ? `"${i.answer}"` : i.answer) : '(no answer)', ...i.notes].join('\n')).join('\n\n')
