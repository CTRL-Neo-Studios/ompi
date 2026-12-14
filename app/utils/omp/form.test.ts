// bun test app/utils/omp
import { beforeAll, describe, expect, test } from 'bun:test'
import { DOMParser } from 'linkedom'
import { requestPreview } from '../home'
import type { ChoiceField, TextField } from './form'
import { cardQuestion, fieldError, fieldQuestions, formData, formErrors, initialInput, parseHtmlForm, pick, setOther, spansText } from './form'

beforeAll(() => {
  // The app uses the browser's DOMParser; tests use linkedom's.
  globalThis.DOMParser = DOMParser as unknown as typeof globalThis.DOMParser
})

// omp 19.4.4's own example from the ask tool's prompt.
const STORE = `<form>
  <p>Sessions live in memory and are lost on restart.</p>
  <fieldset>
    <legend>Session store</legend>
    <label><input type="radio" name="store" value="sqlite" checked> SQLite: one file, no new service</label>
    <label><input type="radio" name="store" value="redis"> Redis: shared across instances, needs ops</label>
  </fieldset>
  <label>Session lifetime (days) <input type="number" name="ttl_days" value="30" min="1"></label>
</form>`

const DECK = `<form>
  <p>Which findings should I fix?</p>
  <booldeck yes="Fix" no="Ignore">
    <card name="n_plus_one">
      <pre class="mermaid">flowchart LR
  orders --> q1</pre>
      <p>N+1 queries in /orders</p>
    </card>
    <card name="stale_badge" no="Later"><img src="shots/badge.png" alt="Badge after logout"><p>Badge count lags after logout</p></card>
  </booldeck>
</form>`

test('Home previews the question, not the raw form, context or prefilled answer', () => {
  expect(requestPreview({ id: '1', method: 'form', html: STORE })).toBe('Session store')
  expect(requestPreview({ id: '2', method: 'form', html: DECK })).toBe('N+1 queries in /orders')
})

describe('parsing', () => {
  test('omp\'s example: context, a fieldset with a radio group, a number field', () => {
    const form = parseHtmlForm(STORE)
    expect(form.sections.map(s => spansText(s.title))).toEqual(['', 'Session store', ''])
    expect(form.sections[0]!.blocks[0]).toEqual({ kind: 'text', spans: [{ text: 'Sessions live in memory and are lost on restart.' }], heading: false })
    const [store, ttl] = form.fields as [ChoiceField, TextField]
    expect(store).toMatchObject({ kind: 'choice', name: 'store', multi: false, other: true })
    expect(store.options.map(o => [o.value, spansText(o.label), o.checked])).toEqual([
      ['sqlite', 'SQLite: one file, no new service', true],
      ['redis', 'Redis: shared across instances, needs ops', false],
    ])
    expect(ttl).toMatchObject({ kind: 'text', name: 'ttl_days', type: 'number', value: '30', min: 1 })
    expect(spansText(ttl.label)).toBe('Session lifetime (days)')
    expect([...fieldQuestions(form).values()]).toEqual(['Session store', 'Session lifetime (days)'])
  })

  test('the HTML gemma wrote in the real run: a question in a <p>, Yes/No radios', () => {
    const form = parseHtmlForm('<form>\n  <p>Should "world" be appended to notes.txt?</p>\n  <fieldset>\n    <legend>Choice</legend>\n    <label><input type="radio" name="append_world" value="Yes"> Yes</label>\n    <label><input type="radio" name="append_world" value="No"> No</label>\n  </fieldset>\n</form>')
    expect(form.fields).toHaveLength(1)
    expect(form.fields[0]).toMatchObject({ name: 'append_world', other: true })
  })

  test('a deck: cards with their own side labels, pictures and diagrams; nothing else becomes a field', () => {
    const form = parseHtmlForm(DECK)
    expect(form.fields).toEqual([])
    expect(form.cards.map(c => [c.name, c.yes, c.no, cardQuestion(c)])).toEqual([
      ['n_plus_one', 'Fix', 'Ignore', 'N+1 queries in /orders'],
      ['stale_badge', 'Fix', 'Later', 'Badge count lags after logout'],
    ])
    expect(form.cards[0]!.blocks[0]).toEqual({ kind: 'mermaid', source: 'flowchart LR\n  orders --> q1' })
    expect(form.cards[1]!.blocks[0]).toEqual({ kind: 'image', src: 'shots/badge.png', alt: 'Badge after logout' })
  })

  test('selects default to their first enabled option; an own "Other" option suppresses ours', () => {
    const form = parseHtmlForm(`<form>
      <label>Region <select name="region"><option disabled>pick</option><option value="eu">Europe</option><option>US</option></select></label>
      <label><input type="checkbox" name="langs" value="ts"> TypeScript</label>
      <label><input type="checkbox" name="langs" value="rs"> Rust</label>
      <label><input type="checkbox" name="langs" value="x"> Other (say which)</label>
    </form>`)
    const [region, langs] = form.fields as [ChoiceField, ChoiceField]
    expect(region.options.map(o => [o.value, o.checked])).toEqual([['pick', false], ['eu', true], ['US', false]])
    expect(region.other).toBe(false)
    expect(langs).toMatchObject({ multi: true, other: false })
  })

  test('hidden inputs, label-for, buttons and scripts', () => {
    const form = parseHtmlForm(`<form><input type="hidden" name="v" value="2"><script>alert(1)</script>
      <label for="n">Name</label><input id="n" name="name" required><button>Go</button><input type="submit"></form>`)
    expect(form.hidden).toEqual([['v', '2']])
    expect(form.fields).toHaveLength(1)
    expect(form.fields[0]).toMatchObject({ name: 'name', required: true, label: [{ text: 'Name' }] })
    expect(JSON.stringify(form)).not.toContain('alert')
  })

  test('a table of controls: rows become text, unlabelled controls take the column header', () => {
    const form = parseHtmlForm(`<form><table>
      <tr><th>Finding</th><th>Fix now</th></tr>
      <tr><td>Slow query</td><td><input type="checkbox" name="fix_query"></td></tr>
    </table></form>`)
    expect(form.sections[0]!.blocks[0]).toEqual({ kind: 'text', spans: [{ text: 'Slow query' }], heading: false })
    expect(form.fields[0]).toMatchObject({ name: 'fix_query', multi: true })
    expect(spansText((form.fields[0] as ChoiceField).options[0]!.label)).toBe('Fix now')
  })

  test('inline styles and line breaks survive; whitespace collapses', () => {
    const form = parseHtmlForm('<form><p>Run   <code>bun test</code><br>  then <strong>ship</strong></p></form>')
    expect(form.sections[0]!.blocks[0]).toEqual({ kind: 'text', heading: false, spans: [{ text: 'Run ' }, { text: 'bun test', style: 'code' }, { text: '\nthen ' }, { text: 'ship', style: 'strong' }] })
  })
})

describe('answers', () => {
  test('defaults submit the preselected option and the prefilled number', () => {
    const form = parseHtmlForm(STORE)
    expect(formData(form, initialInput(form))).toEqual({ store: 'sqlite', ttl_days: 30 })
  })

  test('picking a radio replaces; "Other" text stands in for its value and clears the pick', () => {
    const form = parseHtmlForm(STORE)
    let input = pick(form, initialInput(form), 0, 1)
    expect(formData(form, input).store).toBe('redis')
    input = setOther(form, input, 0, '  Postgres  ')
    expect(input.checked[0]).toEqual([])
    expect(formData(form, input).store).toBe('Postgres')
    input = pick(form, input, 0, 0)
    expect(formData(form, input).store).toBe('sqlite')
  })

  test('a checkbox group toggles and reports an array, "Other" text joins it', () => {
    const form = parseHtmlForm('<form><label><input type="checkbox" name="l" value="ts"> TS</label><label><input type="checkbox" name="l" value="rs"> Rust</label></form>')
    let input = initialInput(form)
    expect(formData(form, input)).toEqual({ l: [] })
    input = pick(form, pick(form, input, 0, 1), 0, 0)
    expect(formData(form, input).l).toEqual(['ts', 'rs'])
    input = setOther(form, pick(form, input, 0, 1), 0, 'Go')
    expect(formData(form, input).l).toEqual(['ts', 'Go'])
  })

  test('an unchecked lone checkbox or radio group is omitted; blank Other counts as no answer', () => {
    const form = parseHtmlForm('<form><label><input type="checkbox" name="ok" value="yes"> Agree</label><label><input type="radio" name="r" value="a"> A</label><label><input type="radio" name="r" value="b"> B</label></form>')
    const input = setOther(form, initialInput(form), 1, '   ')
    expect(formData(form, input)).toEqual({})
    expect(formData(form, pick(form, input, 0, 0))).toEqual({ ok: 'yes' })
  })

  test('cards answer true or false; skipped ones are left out', () => {
    const form = parseHtmlForm(DECK)
    const input = { ...initialInput(form), cards: { 0: true } }
    expect(formData(form, input)).toEqual({ n_plus_one: true })
    expect(formData(form, { ...input, cards: { 0: true, 1: false } })).toEqual({ n_plus_one: true, stale_badge: false })
  })

  test('hidden values are kept; unnamed fields never submit', () => {
    const form = parseHtmlForm('<form><input type="hidden" name="v" value="2"><input type="text" value="x"></form>')
    expect(formData(form, initialInput(form))).toEqual({ v: '2' })
  })

  test('rules are flagged, not enforced: required, numbers, length, email, url, pattern', () => {
    const form = parseHtmlForm(`<form>
      <input name="a" required><input type="number" name="n" min="1" max="5"><input name="p" pattern="[a-z]+">
      <input type="email" name="e"><input type="url" name="u"><input name="m" minlength="3">
      <label><input type="checkbox" name="c" value="1" required>x</label><label><input type="checkbox" name="c" value="2">y</label>
    </form>`)
    const input = { ...initialInput(form), text: { 0: '', 1: '9', 2: 'ABC', 3: 'nope', 4: 'example.com', 5: 'ab' } }
    expect([...formErrors(form, input).values()]).toEqual(['Required', 'Must be at most 5', 'Must match [a-z]+', 'Enter an email address', 'Enter a full URL', 'Needs at least 3 characters', 'Select at least one'])
    expect(fieldError(form.fields[1]!, 3)).toBeUndefined()
    expect(formData(form, input).n).toBe(9)
  })
})
