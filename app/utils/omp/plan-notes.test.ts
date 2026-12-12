// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { planFeedback } from './plan-notes'

describe('planFeedback', () => {
  test('groups quote notes by section in plan order, the preamble as omp names it', () => {
    const got = planFeedback([
      { section: 2, title: 'Tests', quote: 'add a  test\nfor it', note: 'Cover the empty case' },
      { section: 0, title: '', quote: 'Goal', note: 'Say why' },
      { section: 1, title: 'Steps', quote: 'edit the file', note: 'Which file?' },
      { section: 2, title: 'Tests', quote: 'run them', note: 'Only the new ones' },
    ])
    expect(got).toBe(`Refinement feedback on the plan:

## Plan preamble
> "Goal"
- Say why

## Steps
> "edit the file"
- Which file?

## Tests
> "add a test for it"
- Cover the empty case
> "run them"
- Only the new ones
`)
  })

  test('a multi-line note goes in a fence longer than one it holds', () => {
    const note = 'Use this:\n```ts\nfoo()\n```'
    expect(planFeedback([{ section: 1, title: 'Steps', quote: 'x', note }])).toBe(`Refinement feedback on the plan:

## Steps
> "x"
\`\`\`\`md
${note}
\`\`\`\`
`)
  })

  test('the free comments follow the notes, or go alone', () => {
    expect(planFeedback([{ section: 0, title: '', quote: 'x', note: 'y' }], '  Shorter, please \n')).toBe('Refinement feedback on the plan:\n\n## Plan preamble\n> "x"\n- y\n\nShorter, please')
    expect(planFeedback([], ' Shorter ')).toBe('Shorter')
    expect(planFeedback([])).toBe('')
  })
})
