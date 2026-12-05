// bun test app/utils/omp
import { beforeAll, describe, expect, test } from 'bun:test'
import { DOMParser } from 'linkedom'
import { initialInput, parseHtmlForm, pick, setOther } from './form'
import { answeredCount, askForm, askReply, deckAnswer, deckCurrent, deckUndo, dragVerdict, isAnswered, pickedText, questionSteps } from './questions'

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
