// The `ask` tool's HTML form (omp 19 `form` dialog), as a typed model ompi renders itself.
// A port of omp 19.4.4's `tools/html-form/parse.ts` and `data.ts`, so what ompi shows and sends
// matches what omp accepts: omp fails the whole call on one bad value, with no retry.
//
// The HTML is model output. It is parsed with `DOMParser` (inert: no scripts, no loads) and never
// inserted into the page; components render from the model.

/** Inline emphasis a span keeps from `<code>`, `<strong>`/`<b>`, `<em>`/`<i>` and `<mark>`. */
export type FormSpanStyle = 'code' | 'strong' | 'em' | 'mark'

/** A run of inline text; `"\n"` inside `text` is a hard line break. */
export interface FormSpan {
  text: string
  style?: FormSpanStyle
}

export interface ChoiceOption {
  value: string
  label: FormSpan[]
  checked: boolean
  disabled: boolean
  /** A line under the option (the older `ask` questions have one). */
  description?: string
}

/** A radio group (`multi: false`), checkbox group (`multi: true`) or `<select>` (`select: true`). */
export interface ChoiceField {
  kind: 'choice'
  name: string
  multi: boolean
  select: boolean
  /** The host adds a free-text "Other" answer (radio and checkbox groups of two or more options without one). */
  other: boolean
  label: FormSpan[]
  options: ChoiceOption[]
  required: boolean
}

export interface TextField {
  kind: 'text'
  name: string
  /** The `<input type>`, or `textarea`. */
  type: string
  multiline: boolean
  label: FormSpan[]
  value: string
  placeholder: string
  required: boolean
  min?: number
  max?: number
  pattern?: string
  minLength?: number
  maxLength?: number
  rows: number
}

export type FormField = ChoiceField | TextField

/** One yes/no card of a `<booldeck>`: swiped right (`true`), left (`false`) or skipped (no answer). */
export interface SwipeCard {
  name: string
  blocks: FormBlock[]
  yes: string
  no: string
}

export type FormBlock
  = | { kind: 'text', spans: FormSpan[], heading: boolean }
    | { kind: 'list', items: FormSpan[][], ordered: boolean }
    | { kind: 'pre', text: string }
    | { kind: 'table', rows: FormSpan[][][], headerRows: number }
    | { kind: 'image', src: string, alt: string }
    | { kind: 'svg', markup: string, alt: string }
    | { kind: 'mermaid', source: string }
    | { kind: 'field', field: FormField, optionsEnd?: number }

export interface FormSection {
  title: FormSpan[]
  blocks: FormBlock[]
  fieldset: boolean
}

export interface HtmlForm {
  sections: FormSection[]
  fields: FormField[]
  hidden: [name: string, value: string][]
  cards: SwipeCard[]
}

const SKIPPED = new Set(['button', 'head', 'iframe', 'link', 'meta', 'noscript', 'script', 'style', 'template', 'title'])
const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'dd', 'details', 'div', 'dl', 'dt', 'figure', 'figcaption', 'footer', 'header', 'li', 'main', 'nav', 'p', 'section'])
const HEADING = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary'])
const STYLE_OF: Record<string, FormSpanStyle> = { b: 'strong', code: 'code', em: 'em', i: 'em', kbd: 'code', mark: 'mark', samp: 'code', strong: 'strong', tt: 'code' }
const IGNORED_INPUTS = new Set(['button', 'file', 'image', 'reset', 'submit'])
const CONTROL_SELECTOR = 'input, select, textarea'
const ELEMENT = 1
const TEXT = 3

const kids = (e: Element): Element[] => Array.from(e.children)
const all = (root: ParentNode, selector: string): Element[] => Array.from(root.querySelectorAll(selector))

/** Parse agent-written form HTML; content outside the first `<form>` is ignored when one exists. */
export function parseHtmlForm(html: string): HtmlForm {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return new FormBuilder(doc.querySelector('form') ?? doc.body ?? doc.documentElement).build()
}

function appendSpan(spans: FormSpan[], text: string, style: FormSpanStyle | undefined): void {
  if (!text) return
  const last = spans.at(-1)
  if (last && last.style === style) last.text += text
  else spans.push(style ? { text, style } : { text })
}

/** Collapse whitespace like HTML layout: runs become one space, spaces by a hard break vanish, ends trim. */
function normalizeSpans(spans: FormSpan[]): FormSpan[] {
  const out: FormSpan[] = []
  for (const span of spans) appendSpan(out, span.text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n'), span.style)
  if (out[0]) out[0].text = out[0].text.replace(/^\s+/, '')
  const last = out.at(-1)
  if (last) last.text = last.text.replace(/\s+$/, '')
  return out.filter(s => s.text !== '')
}

export function spansText(spans: readonly FormSpan[]): string {
  return spans.map(s => s.text).join('')
}

function svgTitle(svg: Element): string {
  const label = svg.getAttribute('aria-label')
  if (label) return label.trim()
  const title = kids(svg).find(c => c.localName === 'title')
  return (title?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function mermaidSource(pre: Element): string | undefined {
  const children = kids(pre)
  const code = children.length === 1 && children[0]!.localName === 'code' ? children[0] : undefined
  const classes = `${pre.getAttribute('class') ?? ''} ${code?.getAttribute('class') ?? ''}`
  return /(?:^|\s)(?:language-)?mermaid(?:\s|$)/i.test(classes) ? (pre.textContent ?? '').trim() : undefined
}

function sideLabel(e: Element, name: 'yes' | 'no'): string | undefined {
  return e.getAttribute(name)?.replace(/\s+/g, ' ').trim() || undefined
}

function placeholderAttr(control: Element): string {
  return (control.getAttribute('placeholder') ?? '').replace(/[^\S\n]*\r?\n\s*/g, ' ')
}

function numberAttr(e: Element, name: string): number | undefined {
  const raw = e.getAttribute(name)
  if (raw === null || raw.trim() === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

class FormBuilder {
  private readonly sections: FormSection[] = []
  private readonly fields: FormField[] = []
  private readonly hidden: [string, string][] = []
  private readonly cards: SwipeCard[] = []
  private inCard = false
  private readonly groups = new Map<string, { field: ChoiceField, section: FormSection, block: Extract<FormBlock, { kind: 'field' }> }>()
  private readonly labelFor = new Map<string, Element>()
  private section: FormSection = { title: [], blocks: [], fieldset: false }
  private inline: FormSpan[] = []
  private fieldsetDepth = 0

  constructor(private readonly root: Element) {
    this.sections.push(this.section)
  }

  build(): HtmlForm {
    const ids = new Set<string>()
    for (const control of all(this.root, CONTROL_SELECTOR)) if (control.id) ids.add(control.id)
    for (const label of all(this.root, 'label')) {
      const target = label.getAttribute('for')
      if (target && ids.has(target) && !this.labelFor.has(target)) this.labelFor.set(target, label)
    }
    this.children(this.root, undefined)
    this.flush(false)
    for (const field of this.fields) {
      if (field.kind !== 'choice' || field.select || field.options.length < 2) continue
      field.other = !field.options.some(o => /^\s*other\b/i.test(spansText(o.label)))
    }
    return {
      sections: this.sections.filter(s => s.blocks.length > 0 || s.title.length > 0),
      fields: this.fields,
      hidden: this.hidden,
      cards: this.cards,
    }
  }

  private children(node: Node, style: FormSpanStyle | undefined): void {
    for (const child of Array.from(node.childNodes)) this.walk(child, style)
  }

  private walk(node: Node, style: FormSpanStyle | undefined): void {
    if (node.nodeType === TEXT) {
      appendSpan(this.inline, (node as Text).data, style)
      return
    }
    if (node.nodeType !== ELEMENT) return
    const el = node as Element
    const tag = el.localName
    if (SKIPPED.has(tag)) return
    switch (tag) {
      case 'br':
        appendSpan(this.inline, '\n', undefined)
        return
      case 'hr':
        this.flush(false)
        return
      case 'input':
      case 'select':
      case 'textarea':
        this.control(el, undefined)
        return
      case 'label':
        this.label(el, style)
        return
      case 'fieldset':
        if (this.inCard) break
        this.fieldset(el)
        return
      case 'booldeck':
        if (!this.inCard) this.deck(el)
        return
      case 'card':
        if (this.inCard) return
        break
      case 'legend':
        this.flush(false)
        this.children(el, style)
        this.flush(true)
        return
      case 'ul':
      case 'ol':
        this.list(el, tag === 'ol')
        return
      case 'pre': {
        this.flush(false)
        const source = mermaidSource(el)
        this.section.blocks.push(source === undefined
          ? { kind: 'pre', text: (el.textContent ?? '').replace(/^\n/, '').trimEnd() }
          : { kind: 'mermaid', source })
        return
      }
      case 'table':
        this.table(el)
        return
      case 'img': {
        const src = el.getAttribute('src')?.trim()
        if (!src) return
        this.flush(false)
        this.section.blocks.push({ kind: 'image', src, alt: (el.getAttribute('alt') ?? '').trim() })
        return
      }
      case 'svg':
        this.flush(false)
        this.section.blocks.push({ kind: 'svg', markup: el.outerHTML, alt: svgTitle(el) })
        return
    }
    if (HEADING.has(tag)) {
      this.flush(false)
      this.children(el, style)
      this.flush(true)
      return
    }
    if (BLOCK.has(tag) || tag === 'fieldset') {
      this.flush(false)
      this.children(el, style)
      this.flush(false)
      return
    }
    this.children(el, STYLE_OF[tag] ?? style)
  }

  private deck(deck: Element): void {
    this.flush(false)
    const yes = sideLabel(deck, 'yes') ?? 'Yes'
    const no = sideLabel(deck, 'no') ?? 'No'
    const outer = this.section
    this.inCard = true
    for (const card of all(deck, 'card')) {
      this.section = { title: [], blocks: [], fieldset: false }
      this.children(card, undefined)
      this.flush(false)
      this.cards.push({ name: card.getAttribute('name') ?? '', blocks: this.section.blocks, yes: sideLabel(card, 'yes') ?? yes, no: sideLabel(card, 'no') ?? no })
    }
    this.inCard = false
    this.section = outer
  }

  private flush(heading: boolean): void {
    const spans = normalizeSpans(this.inline)
    this.inline = []
    if (spans.length > 0) this.section.blocks.push({ kind: 'text', spans, heading })
  }

  /** Inline spans of `element`, skipping controls (their label is the text around them). */
  private spansOf(element: Element): FormSpan[] {
    const spans: FormSpan[] = []
    const visit = (node: Node, style: FormSpanStyle | undefined): void => {
      if (node.nodeType === TEXT) {
        appendSpan(spans, (node as Text).data, style)
        return
      }
      if (node.nodeType !== ELEMENT) return
      const el = node as Element
      const tag = el.localName
      if (SKIPPED.has(tag) || tag === 'input' || tag === 'select' || tag === 'textarea' || tag === 'svg') return
      if (tag === 'br') {
        appendSpan(spans, '\n', undefined)
        return
      }
      if (tag === 'img') {
        appendSpan(spans, el.getAttribute('alt') ?? '', style)
        return
      }
      if (BLOCK.has(tag) || HEADING.has(tag)) appendSpan(spans, ' ', undefined)
      for (const child of Array.from(el.childNodes)) visit(child, STYLE_OF[tag] ?? style)
    }
    for (const child of Array.from(element.childNodes)) visit(child, undefined)
    return normalizeSpans(spans)
  }

  private label(label: Element, style: FormSpanStyle | undefined): void {
    const controls = all(label, CONTROL_SELECTOR)
    if (controls.length === 0) {
      const target = label.getAttribute('for')
      if (target && this.labelFor.get(target) === label) return
      this.children(label, style)
      return
    }
    this.flush(false)
    const spans = this.spansOf(label)
    for (const control of controls) this.control(control, spans)
  }

  private fieldset(fieldset: Element): void {
    this.flush(false)
    const legend = kids(fieldset).find(c => c.localName === 'legend')
    if (this.fieldsetDepth > 0) {
      if (legend) this.walk(legend, undefined)
    }
    else {
      this.startSection(legend ? this.spansOf(legend) : [], true)
    }
    this.fieldsetDepth++
    for (const child of Array.from(fieldset.childNodes)) if (child !== legend) this.walk(child, undefined)
    this.flush(false)
    this.fieldsetDepth--
    if (this.fieldsetDepth === 0) this.startSection([], false)
  }

  private startSection(title: FormSpan[], fieldset: boolean): void {
    if (this.section.blocks.length === 0 && this.section.title.length === 0) {
      this.section.title = title
      this.section.fieldset = fieldset
      return
    }
    this.section = { title, blocks: [], fieldset }
    this.sections.push(this.section)
  }

  private list(list: Element, ordered: boolean): void {
    this.flush(false)
    if (list.querySelector(CONTROL_SELECTOR)) {
      this.children(list, undefined)
      this.flush(false)
      return
    }
    const items = kids(list).filter(c => c.localName === 'li').map(li => this.spansOf(li)).filter(s => s.length > 0)
    if (items.length > 0) this.section.blocks.push({ kind: 'list', items, ordered })
  }

  private table(table: Element): void {
    this.flush(false)
    const rows = all(table, 'tr').filter(row => row.closest('table') === table)
    const cellsOf = (row: Element) => kids(row).filter(c => c.localName === 'td' || c.localName === 'th')
    if (!table.querySelector(CONTROL_SELECTOR)) {
      const cells = rows.map(row => cellsOf(row).map(cell => this.spansOf(cell)))
      let headerRows = 0
      while (headerRows < rows.length && (rows[headerRows]!.closest('thead') !== null || cellsOf(rows[headerRows]!).every(c => c.localName === 'th'))) headerRows++
      if (cells.some(row => row.length > 0)) this.section.blocks.push({ kind: 'table', rows: cells, headerRows })
      return
    }
    // A table of controls: each row's text becomes a line, unlabelled controls borrow their column header.
    let header: FormSpan[][] = []
    for (const row of rows) {
      const cells = cellsOf(row)
      if (cells.every(c => c.localName === 'th') && !row.querySelector(CONTROL_SELECTOR)) {
        header = cells.map(c => this.spansOf(c))
        continue
      }
      const text: FormSpan[] = []
      for (const cell of cells) {
        if (cell.querySelector(CONTROL_SELECTOR)) continue
        const spans = this.spansOf(cell)
        if (spans.length === 0) continue
        if (text.length > 0) appendSpan(text, ' · ', undefined)
        for (const span of spans) appendSpan(text, span.text, span.style)
      }
      if (text.length > 0) this.section.blocks.push({ kind: 'text', spans: text, heading: false })
      cells.forEach((cell, column) => {
        for (const control of all(cell, CONTROL_SELECTOR)) {
          const own = control.closest('label')
          const spans = own && cell.contains(own) ? this.spansOf(own) : this.spansOf(cell)
          this.control(control, spans.length > 0 ? spans : (header[column] ?? []))
        }
      })
    }
  }

  private detachedLabel(control: Element): FormSpan[] {
    const label = control.id ? this.labelFor.get(control.id) : undefined
    if (label) return this.spansOf(label)
    const text = control.getAttribute('aria-label') ?? control.getAttribute('title')
    return text ? normalizeSpans([{ text }]) : []
  }

  private control(control: Element, wrapping: FormSpan[] | undefined): void {
    this.flush(false)
    if (this.inCard) return
    const label = wrapping && wrapping.length > 0 ? wrapping : this.detachedLabel(control)
    const name = control.getAttribute('name') ?? ''
    const required = control.hasAttribute('required')
    const tag = control.localName
    if (tag === 'select') {
      const multi = control.hasAttribute('multiple')
      const options: ChoiceOption[] = all(control, 'option').map((o) => {
        const text = (o.textContent ?? '').replace(/\s+/g, ' ').trim()
        return { value: o.getAttribute('value') ?? text, label: [{ text }], checked: o.hasAttribute('selected'), disabled: o.hasAttribute('disabled') }
      })
      if (!multi && !options.some(o => o.checked)) {
        const first = options.find(o => !o.disabled)
        if (first) first.checked = true
      }
      this.addField({ kind: 'choice', name, multi, select: true, other: false, label, options, required })
      return
    }
    if (tag === 'textarea') {
      this.addField({
        kind: 'text',
        name,
        type: 'textarea',
        multiline: true,
        label: label.length > 0 ? label : nameLabel(name),
        value: (control.textContent ?? '').replace(/^\r?\n/, ''),
        placeholder: placeholderAttr(control),
        required,
        minLength: numberAttr(control, 'minlength'),
        maxLength: numberAttr(control, 'maxlength'),
        rows: numberAttr(control, 'rows') ?? 4,
      })
      return
    }
    const type = (control.getAttribute('type') ?? 'text').toLowerCase()
    if (IGNORED_INPUTS.has(type)) return
    const value = control.getAttribute('value')
    if (type === 'hidden') {
      if (name) this.hidden.push([name, value ?? ''])
      return
    }
    if (type === 'radio' || type === 'checkbox') {
      const option: ChoiceOption = {
        value: value ?? 'on',
        label: label.length > 0 ? label : [{ text: value ?? name }],
        checked: control.hasAttribute('checked'),
        disabled: control.hasAttribute('disabled'),
      }
      const key = `${type}\0${name}`
      const group = this.groups.get(key)
      if (group) {
        group.field.options.push(option)
        group.field.required ||= required
        if (group.section === this.section && this.section.blocks.at(-1) !== group.block) group.block.optionsEnd = this.section.blocks.length
        return
      }
      const field: ChoiceField = { kind: 'choice', name, multi: type === 'checkbox', select: false, other: false, label: [], options: [option], required }
      this.groups.set(key, { field, section: this.section, block: this.addField(field) })
      return
    }
    this.addField({
      kind: 'text',
      name,
      type,
      multiline: false,
      label: label.length > 0 ? label : nameLabel(name),
      value: value ?? '',
      placeholder: placeholderAttr(control),
      required,
      min: numberAttr(control, 'min'),
      max: numberAttr(control, 'max'),
      pattern: control.getAttribute('pattern') ?? undefined,
      minLength: numberAttr(control, 'minlength'),
      maxLength: numberAttr(control, 'maxlength'),
      rows: 1,
    })
  }

  private addField(field: FormField): Extract<FormBlock, { kind: 'field' }> {
    const block: Extract<FormBlock, { kind: 'field' }> = { kind: 'field', field }
    this.fields.push(field)
    this.section.blocks.push(block)
    return block
  }
}

function nameLabel(name: string): FormSpan[] {
  return name ? [{ text: name.replace(/[_-]+/g, ' ') }] : []
}

// --- answers (omp's data.ts)

/** A submitted value: text, a number for `number`/`range`, a group's checked values, or a card's verdict. */
export type HtmlFormValue = string | number | boolean | string[]
export type HtmlFormData = Record<string, HtmlFormValue>

export const OTHER_LABEL = 'Other'

/** A checkbox group or multi-select reports an array; everything else one value. */
export function isArrayChoice(field: ChoiceField): boolean {
  return field.multi && field.options.length > 1
}

/** What a choice field contributes: typed "Other" text stands in for a radio's value or joins a group's array. */
export function choiceValue(field: ChoiceField, checked: ReadonlySet<number>, other?: string): HtmlFormValue | undefined {
  const typed = field.other ? other?.trim() : undefined
  const values = field.options.flatMap((o, i) => (checked.has(i) && !o.disabled ? [o.value] : []))
  if (isArrayChoice(field)) return typed ? [...values, typed] : values
  return typed || values[0]
}

/** What a text field contributes: a number for non-empty numeric `number`/`range` inputs, else the text. */
export function textValue(field: TextField, text: string): HtmlFormValue {
  if ((field.type === 'number' || field.type === 'range') && text.trim() !== '') {
    const n = Number(text)
    if (Number.isFinite(n)) return n
  }
  return text
}

/** Why `value` is not acceptable for `field`, or undefined when it is. */
export function fieldError(field: FormField, value: HtmlFormValue | undefined): string | undefined {
  if (field.kind === 'choice') {
    const empty = value === undefined || (Array.isArray(value) && value.length === 0)
    if (!field.required || !empty) return undefined
    return isArrayChoice(field) ? 'Select at least one' : 'Required'
  }
  const text = value === undefined ? '' : String(value)
  if (text.trim() === '') return field.required ? 'Required' : undefined
  if (field.type === 'number' || field.type === 'range') {
    const n = Number(text)
    if (!Number.isFinite(n)) return 'Enter a number'
    if (field.min !== undefined && n < field.min) return `Must be at least ${field.min}`
    if (field.max !== undefined && n > field.max) return `Must be at most ${field.max}`
  }
  if (field.minLength !== undefined && text.length < field.minLength) return `Needs at least ${field.minLength} characters`
  if (field.maxLength !== undefined && text.length > field.maxLength) return `At most ${field.maxLength} characters`
  if (field.type === 'email' && !/^[^\s@]+@[^\s@]+$/.test(text)) return 'Enter an email address'
  if (field.type === 'url' && !URL.canParse(text)) return 'Enter a full URL'
  if (field.pattern && compilePattern(field.pattern)?.test(text) === false) {
    return `Must match ${field.pattern.length > 40 ? `${field.pattern.slice(0, 39)}…` : field.pattern}`
  }
  return undefined
}

function compilePattern(pattern: string): RegExp | undefined {
  try {
    return new RegExp(`^(?:${pattern})$`, 'v')
  }
  catch {
    return undefined
  }
}

/** The question each field answers: its own label, else the text right before it, else its section title, else a lone option's label, else its name. */
export function fieldQuestions(form: HtmlForm): Map<FormField, string> {
  const questions = new Map<FormField, string>()
  for (const section of form.sections) {
    const title = spansText(section.title)
    let caption = ''
    for (const block of section.blocks) {
      if (block.kind === 'field') {
        const f = block.field
        const lone = f.kind === 'choice' && f.options.length === 1 ? spansText(f.options[0]!.label) : ''
        questions.set(f, flattenLine(spansText(f.label) || caption || title || lone || f.name))
        caption = ''
        continue
      }
      caption = block.kind === 'text' ? spansText(block.spans) : ''
    }
  }
  return questions
}

/** The question a card asks: its first text block, else a picture's alt text, else its name. */
export function cardQuestion(card: SwipeCard): string {
  for (const b of card.blocks) if (b.kind === 'text') return flattenLine(spansText(b.spans))
  for (const b of card.blocks) if ((b.kind === 'image' || b.kind === 'svg') && b.alt) return flattenLine(b.alt)
  return card.name
}

function flattenLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

// --- what the user has entered, and the reply built from it

/** The user's input, keyed by field index in `form.fields` and card index in `form.cards`. */
export interface FormInput {
  /** Choice fields: checked option indices. */
  checked: Record<number, number[]>
  /** Choice fields: the "Other" text, when chosen. */
  other: Record<number, string | undefined>
  /** Text fields. */
  text: Record<number, string>
  /** Cards: true (yes), false (no); absent when skipped. */
  cards: Record<number, boolean | undefined>
}

/** The input a form starts with: preselected options and prefilled text. */
export function initialInput(form: HtmlForm): FormInput {
  const input: FormInput = { checked: {}, other: {}, text: {}, cards: {} }
  form.fields.forEach((f, i) => {
    if (f.kind === 'text') input.text[i] = f.value
    else input.checked[i] = f.options.flatMap((o, j) => (o.checked ? [j] : []))
  })
  return input
}

/** Pick option `option` of choice field `index`: radios and single selects replace, checkbox groups toggle. Picking clears "Other" on a radio. */
export function pick(form: HtmlForm, input: FormInput, index: number, option: number): FormInput {
  const f = form.fields[index]
  if (f?.kind !== 'choice' || f.options[option]?.disabled) return input
  const now = input.checked[index] ?? []
  const multi = isArrayChoice(f) || (f.multi && f.options.length === 1)
  const checked = multi ? (now.includes(option) ? now.filter(o => o !== option) : [...now, option]) : [option]
  return { ...input, checked: { ...input.checked, [index]: checked }, other: multi ? input.other : { ...input.other, [index]: undefined } }
}

/** Set the "Other" text of choice field `index` (undefined: not chosen). On a radio it replaces the picked option. */
export function setOther(form: HtmlForm, input: FormInput, index: number, text: string | undefined): FormInput {
  const f = form.fields[index]
  if (f?.kind !== 'choice' || !f.other) return input
  const checked = isArrayChoice(f) || text === undefined ? input.checked : { ...input.checked, [index]: [] }
  return { ...input, checked, other: { ...input.other, [index]: text } }
}

/** Each field's value under the current input, by field index. */
export function fieldValues(form: HtmlForm, input: FormInput): Map<number, HtmlFormValue | undefined> {
  const values = new Map<number, HtmlFormValue | undefined>()
  form.fields.forEach((f, i) => {
    values.set(i, f.kind === 'text' ? textValue(f, input.text[i] ?? '') : choiceValue(f, new Set(input.checked[i] ?? []), input.other[i]))
  })
  return values
}

/** Validation errors by field index; empty when the form can be sent. Unnamed fields are not submitted, so not checked. */
export function formErrors(form: HtmlForm, input: FormInput): Map<number, string> {
  const errors = new Map<number, string>()
  for (const [i, value] of fieldValues(form, input)) {
    const f = form.fields[i]!
    if (!f.name) continue
    const error = fieldError(f, value)
    if (error) errors.set(i, error)
  }
  return errors
}

/**
 * The `data` omp's `form` reply carries: hidden inputs, then each named field's value (one entry per
 * name, the last field with a value winning, as omp reads it), then each answered card.
 */
export function formData(form: HtmlForm, input: FormInput): HtmlFormData {
  const data: HtmlFormData = Object.create(null) as HtmlFormData
  for (const [name, value] of form.hidden) data[name] = value
  for (const [i, value] of fieldValues(form, input)) {
    const name = form.fields[i]!.name
    if (name && value !== undefined) data[name] = value
  }
  form.cards.forEach((card, i) => {
    const verdict = input.cards[i]
    if (card.name && verdict !== undefined) data[card.name] = verdict
  })
  return data
}
