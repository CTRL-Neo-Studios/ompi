// bun test app/utils/omp
import { beforeAll, describe, expect, test } from 'bun:test'
import { DOMParser } from 'linkedom'
import { initialInput, parseHtmlForm, pick, setOther } from './form'
import { answeredCount, askForm, askReply, askSummary, askText, deckAnswer, deckCurrent, deckUndo, dragVerdict, isAnswered, pickedText, questionSteps } from './questions'
import type { ToolView } from './transcript'

beforeAll(() => {
  globalThis.DOMParser = DOMParser as unknown as typeof globalThis.DOMParser
})

const FORM = `<form>
  <p>Sessions live in memory and are lost on restart.</p>
  <fieldset>
    <legend>Session store</legend>
    <label><input type="radio" name="store" value="sqlite"> SQLite</label>
    <label><input type="radio" name="store" value="redis"> Redis</label>
  </fieldset>
  <p>Where else should it apply?</p>
  <label><input type="checkbox" name="where" value="rows"> Tool rows</label>
  <label><input type="checkbox" name="where" value="paths"> File paths</label>
  <label>Tokens file <input type="text" name="file" placeholder="tokens.css"></label>
</form>`

describe('questions', () => {
  test('one step per field, with the text before it as context unless it is the question', () => {
    const form = parseHtmlForm(FORM)
    const steps = questionSteps(form)
    expect(steps.map(s => s.question)).toEqual(['Session store', 'Where else should it apply?', 'Tokens file'])
    expect(steps.map(s => s.field)).toEqual([0, 1, 2])
    // The intro paragraph shows above the first question; the caption that became question 2 doesn't repeat.
    expect(steps.flatMap(s => s.context.map(b => b.kind))).toContain('text')
    expect(steps[1]!.context).toEqual([])
  })

  test('answered counts picks, "Other" text and typed text, and nothing else', () => {
    const form = parseHtmlForm(FORM)
    const steps = questionSteps(form)
    let input = initialInput(form)
    expect(answeredCount(form, input, steps)).toBe(0)
    input = pick(form, input, 0, 1)
    input = { ...input, text: { ...input.text, 2: '  ' } }
    expect([isAnswered(form, input, 0), isAnswered(form, input, 1), isAnswered(form, input, 2)]).toEqual([true, false, false])
    input = pick(form, input, 1, 0)
    input = pick(form, input, 1, 1)
    expect(pickedText(form, input, 1)).toBe('Tool rows, File paths')
    expect(answeredCount(form, input, steps)).toBe(2)
  })

  test('the older ask questions run through the same form and reply in their own shape', () => {
    const qs = [
      { id: 'face', question: 'Which mono face?', options: [{ label: 'Geist Mono' }, { label: 'Keep it', description: 'No change' }] },
      { id: 'where', question: 'Where else?', multi: true, options: [{ label: 'Rows' }, { label: 'Paths' }] },
    ]
    const form = askForm(qs)
    expect(questionSteps(form).map(s => s.question)).toEqual(['Which mono face?', 'Where else?'])
    expect(form.fields[0]!.kind === 'choice' && form.fields[0]!.options[1]!.description).toBe('No change')
    let input = initialInput(form)
    input = pick(form, input, 0, 0)
    input = setOther(form, input, 0, 'Berkeley Mono')
    input = pick(form, input, 1, 1)
    expect(askReply(qs, input)).toEqual({ answers: [
      { id: 'face', selectedOptions: [], customInput: 'Berkeley Mono' },
      { id: 'where', selectedOptions: ['Paths'] },
    ] })
  })
})

describe('card round', () => {
  const DECK = `<form><booldeck yes="Fix" no="Ignore">
    <card name="a"><p>One</p></card><card name="b"><p>Two</p></card><card name="c"><p>Three</p></card>
  </booldeck></form>`

  test('answers go in order, skips leave no verdict, and undo takes back the last', () => {
    const form = parseHtmlForm(DECK)
    expect(form.cards.length).toBe(3)
    let s = { input: initialInput(form), history: [] as number[] }
    s = deckAnswer(form, s, true)
    s = deckAnswer(form, s, undefined)
    expect([deckCurrent(form, s), s.input.cards[0], 1 in s.input.cards && s.input.cards[1]]).toEqual([2, true, undefined])
    s = deckUndo(s)
    expect([deckCurrent(form, s), 1 in s.input.cards]).toEqual([1, false])
    s = deckAnswer(form, deckAnswer(form, s, false), true)
    expect(deckCurrent(form, s)).toBeUndefined()
    expect(deckAnswer(form, s, true)).toBe(s)
    expect([dragVerdict(120), dragVerdict(-81), dragVerdict(40)]).toEqual([true, false, 'back'])
  })
})

describe('an ask call in the transcript', () => {
  const call = (args: Record<string, unknown>, status: ToolView['status'], result?: ToolView['result']): ToolView => ({ id: 'a', name: 'ask', args, status, result })
  const QUESTIONS = { questions: [
    { id: 'pm', question: 'Package manager?', options: [{ label: 'pnpm' }, { label: 'bun' }] },
    { id: 'extras', question: 'Include which extras?', options: [{ label: 'CI' }, { label: 'Changesets' }], multi: true },
    { id: 'lint', question: 'Lint?', options: [{ label: 'Biome' }] },
  ] }
  const HTML = { html: `<form>
    <fieldset><legend>Which database?</legend>
      <label><input type="radio" name="db" value="pg"> Postgres</label></fieldset>
    <fieldset><legend>Which auth flows?</legend>
      <label><input type="checkbox" name="auth" value="pw"> Email + password</label>
      <label><input type="checkbox" name="auth" value="oauth"> OAuth</label></fieldset>
    <label>Anything else? <textarea name="else"></textarea></label>
  </form>` }

  test('the older questions: picks joined, typed text quoted, none for a skip', () => {
    const s = askSummary(call(QUESTIONS, 'done', { content: [], details: { results: [
      { id: 'pm', question: 'Package manager?', options: ['pnpm', 'bun'], multi: false, selectedOptions: ['bun'] },
      { id: 'extras', question: 'Include which extras?', options: ['CI', 'Changesets'], multi: true, selectedOptions: ['CI', 'Changesets'] },
      { id: 'lint', question: 'Lint?', options: ['Biome'], multi: false, selectedOptions: [], customInput: 'oxlint' },
      { id: 'x', question: 'Skipped?', options: ['a'], multi: false, selectedOptions: [] },
    ] } }))!
    expect(s.state).toBe('answered')
    expect(s.items.map(i => [i.question, i.answer, i.typed])).toEqual([
      ['Package manager?', 'bun', false],
      ['Include which extras?', 'CI, Changesets', false],
      ['Lint?', 'oxlint', true],
      ['Skipped?', undefined, false],
    ])
    // The opened card lists every option and marks the picks.
    expect(s.items.map(i => [i.options, i.picked])).toEqual([
      [['pnpm', 'bun'], ['bun']],
      [['CI', 'Changesets'], ['CI', 'Changesets']],
      [['Biome'], []],
      [['a'], []],
    ])
    expect(askText(s)).toBe('Package manager?\nbun\n\nInclude which extras?\nCI, Changesets\n\nLint?\n"oxlint"\n\nSkipped?\n(no answer)')
  })

  test('a form: answers in words, typed ones found from the form, notes under their question', () => {
    const s = askSummary(call(HTML, 'done', { content: [], details: {
      answers: [
        { name: 'db', question: 'Which database?', answer: 'Mongo, for the documents' },
        { name: 'auth', question: 'Which auth flows?', answer: 'Email + password, OAuth' },
        { name: 'else', question: 'Anything else?', answer: 'Ship it' },
      ],
      notes: [{ name: 'auth', question: 'Which auth flows?', option: 'OAuth', value: 'oauth', text: 'GitHub first' }],
    } }))!
    expect(s.items).toEqual([
      { question: 'Which database?', answer: 'Mongo, for the documents', typed: true, notes: [], options: ['Postgres'], picked: [] },
      { question: 'Which auth flows?', answer: 'Email + password, OAuth', typed: false, notes: ['GitHub first'], options: ['Email + password', 'OAuth'], picked: ['Email + password', 'OAuth'] },
      { question: 'Anything else?', answer: 'Ship it', typed: true, notes: [] },
    ])
  })

  test('waiting and dismissed list the questions of either shape; another error is no card', () => {
    const cancelled = { content: [{ type: 'text' as const, text: 'Ask input was cancelled' }], isError: true }
    expect(askSummary(call(QUESTIONS, 'running'))).toEqual({ state: 'waiting', items: QUESTIONS.questions.map(q => ({ question: q.question, notes: [] })) })
    expect(askSummary(call(HTML, 'error', cancelled))).toEqual({ state: 'dismissed', items: ['Which database?', 'Which auth flows?', 'Anything else?'].map(question => ({ question, notes: [] })) })
    expect(askSummary(call(QUESTIONS, 'error', { content: [{ type: 'text', text: 'Ask tool was cancelled by the user' }], isError: true }))?.state).toBe('dismissed')
    expect(askSummary(call(HTML, 'error', { content: [{ type: 'text', text: 'No UI available' }], isError: true }))).toBeUndefined()
  })
})
