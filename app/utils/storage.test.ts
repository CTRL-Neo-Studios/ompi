import { expect, test } from 'bun:test'
import { gcLines } from './storage'

test('a dry run says what would go, with sizes people read', () => {
  expect(gcLines({ blobs: { wouldDelete: 160, bytes: 69_124_356 }, archive: { wouldArchive: 7 }, wal: { walBytes: 2_496_784 } }, false)).toEqual([
    '7 old sessions would be archived: compressed, and no longer listed.',
    '160 saved images and files no session uses would be deleted (69.1 MB).',
    '2.5 MB of database logs would be folded into omp\'s databases.',
  ])
})

test('an applied clean-up says what went, in the singular for one', () => {
  expect(gcLines({ blobs: { deleted: 1, bytes: 512 }, archive: { archived: 1 }, wal: { walBytes: 9 } }, true)).toEqual([
    '1 old session was archived: compressed, and no longer listed.',
    '1 saved image or file no session uses was deleted (1 KB).',
  ])
})

test('nothing to do is said too', () => {
  expect(gcLines({}, false)).toEqual(['Nothing to clean up.'])
  expect(gcLines({ blobs: { wouldDelete: 3 } }, true)).toEqual(['There was nothing to clean up.'])
})
