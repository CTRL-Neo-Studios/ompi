// The questions card and the card round (UI-OVERHAUL §7, Island). Both run on the form model in
// `form.ts`: omp 19's `ask` sends an HTML form, and the older `ask` questions are turned into one
// here, so there is a single set of answer rules. Nothing is sent until the user submits.
import type { Answer } from './requests'
import type { ChoiceField, FormBlock, FormInput, FormSpan, HtmlForm } from './form'
import { fieldQuestions, spansText } from './form'
import type { AskQuestion } from './schema'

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
