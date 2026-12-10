import { expect, test } from 'bun:test'
import { baseName, inside, isAbsolute, join, parentOf, sameFolder, tilde } from './paths'

test('baseName and parentOf read either separator, trailing ones ignored', () => {
  expect(['/Users/ada/proj', '/Users/ada/proj/', 'C:\\Users\\ada\\proj', 'C:\\Users\\ada\\proj\\', 'C:\\a/proj', 'proj'].map(baseName))
    .toEqual(['proj', 'proj', 'proj', 'proj', 'proj', 'proj'])
  expect(['m/docs/guide.md', 'C:\\a\\b.txt', 'C:\\a/b\\c', 'guide.md'].map(parentOf)).toEqual(['m/docs', 'C:\\a', 'C:\\a/b', ''])
})

test('isAbsolute knows a root on either system', () => {
  expect(['/a', 'C:\\a', 'c:/a', '\\\\server\\share'].every(isAbsolute)).toBe(true)
  expect(['a/b', 'a\\b', 'C:a', '~/a'].some(isAbsolute)).toBe(false)
})

test('sameFolder keeps a path without a drive as it is and folds a drive\'s spellings', () => {
  expect(sameFolder('/Users/Ada/Proj')).toBe('/Users/Ada/Proj')
  expect(sameFolder('/Users/Ada/Proj/')).toBe('/Users/Ada/Proj')
  expect(sameFolder('/')).toBe('/')
  expect(new Set(['C:\\Proj', 'c:/proj', 'C:\\Proj\\', 'c:\\PROJ/'].map(sameFolder)).size).toBe(1)
  expect(sameFolder('C:\\')).toBe('c:/')
})

test('inside answers the rest as the path spells it, or undefined outside', () => {
  expect(inside('/Users/ada', '/Users/ada/code/x')).toBe('code/x')
  expect(inside('/Users/ada/', '/Users/ada')).toBe('')
  expect(inside('/Users/ada', '/Users/adam/x')).toBeUndefined()
  expect(inside('/Users/Ada', '/Users/ada/x')).toBeUndefined()
  expect(inside('C:\\Users\\Ada', 'c:/users/ada/src\\a.ts')).toBe('src\\a.ts')
  expect(inside('C:\\a/b', 'C:\\a\\b\\c/d')).toBe('c/d')
  expect(inside('C:\\', 'C:\\x')).toBe('x')
  expect(inside('/', '/x')).toBe('x')
  expect(inside('C:\\a', 'D:\\a\\b')).toBeUndefined()
})

test('join uses the base\'s separator and keeps the rest as given', () => {
  expect(join('/work/proj', 'src/a.ts')).toBe('/work/proj/src/a.ts')
  expect(join('/work/proj/', 'a')).toBe('/work/proj/a')
  expect(join('C:\\work\\proj', 'src/a.ts')).toBe('C:\\work\\proj\\src/a.ts')
  expect(join('C:/work/proj', 'a')).toBe('C:/work/proj/a')
  expect(join('C:\\', 'a')).toBe('C:\\a')
  expect(join('/', 'a')).toBe('/a')
})

test('tilde shortens the home folder and what is inside it only', () => {
  expect(['/Users/ada/code/x', '/Users/ada', '/Users/adam/x', '/tmp/x'].map(p => tilde(p, '/Users/ada'))).toEqual(['~/code/x', '~', '/Users/adam/x', '/tmp/x'])
  expect(tilde('C:\\Users\\ada\\proj', 'C:\\Users\\ada')).toBe('~\\proj')
  expect(tilde('c:/users/ada/proj', 'C:\\Users\\ada')).toBe('~/proj')
  expect(tilde('/Users/ada/x', undefined)).toBe('/Users/ada/x')
  expect(tilde('/Users/ada/x', '')).toBe('/Users/ada/x')
})
