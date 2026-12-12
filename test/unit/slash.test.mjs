// REQ-F-153: the input box's "/" menu, filtered by what is typed and folded by prefix when nothing is.
import test from 'node:test'
import assert from 'node:assert/strict'
import { FOLD_AT, SLASH_MAX, slashGhost, slashPick, slashPrefix, slashRows } from '../../ui/src/lib/slash.ts'

const book = Array.from({ length: 40 }, (_, i) => ({ name: `book-${String.fromCharCode(97 + (i % 26))}${i}`, argumentHint: '[책 파일 경로] [챕터 범위]' }))
// The server's order: called directly first (book-z25 and book-c2 were used), then the rest.
const menu = [{ name: 'book-z25' }, { name: 'deploy' }, { name: 'book-c2' }, { name: 'Review' }, { name: 'review:review' }, { name: 'pr-check' }, ...book.filter((b) => b.name !== 'book-z25' && b.name !== 'book-c2')]

const names = (rows) => rows.map((r) => ('skill' in r ? r.skill.name : `${r.prefix}* ${r.size}`))

test('slash: a prefix keeps only the names that start with it, in name order', () => {
  const rows = names(slashRows(menu, 'book'))
  assert.equal(rows.length, 40)
  assert.deepEqual(rows, [...rows].sort())
  assert.ok(rows.every((n) => n.startsWith('book-')))
  // Not "contains": "ok" no longer finds book-*.
  assert.deepEqual(names(slashRows(menu, 'ok')), [])
})

test('slash: case is ignored and a plugin skill matches by its own part', () => {
  assert.deepEqual(names(slashRows(menu, 're')), ['Review', 'review:review'])
  assert.deepEqual(names(slashRows(menu, 'review:')), ['review:review'])
})

test('slash: with nothing typed, a prefix of FOLD_AT or more folds into one row where its first member stood', () => {
  assert.equal(FOLD_AT, 5)
  assert.deepEqual(names(slashRows(menu, '')), ['book-* 40', 'deploy', 'Review', 'review:review', 'pr-check'])
  // Four do not fold.
  const four = [{ name: 'x-a' }, { name: 'x-b' }, { name: 'x-c' }, { name: 'x-d' }]
  assert.deepEqual(names(slashRows(four, '')), ['x-a', 'x-b', 'x-c', 'x-d'])
})

test('slash: picking a skill writes it and a space, picking a fold writes its prefix', () => {
  const [fold] = slashRows(menu, '')
  assert.equal(slashPick(fold), '/book-')
  assert.equal(slashPick({ skill: { name: 'deploy' } }), '/deploy ')
  assert.equal(slashPrefix('review:review'), '')
  assert.equal(slashPrefix('-x'), '')
})

test('slash: at most SLASH_MAX rows', () => {
  const many = Array.from({ length: 100 }, (_, i) => ({ name: `s${i}` }))
  assert.equal(slashRows(many, 's').length, SLASH_MAX)
  assert.equal(slashRows(many, '').length, SLASH_MAX)
})

test('slash: the argument-hint shows after the cursor only for "/name "', () => {
  assert.equal(slashGhost(book, '/book-a0 '), '[책 파일 경로] [챕터 범위]')
  assert.equal(slashGhost(book, '/book-a0 x'), undefined)
  assert.equal(slashGhost(book, '/book-a0'), undefined)
  assert.equal(slashGhost(menu, '/deploy '), undefined)
  assert.equal(slashGhost(null, '/book-a0 '), undefined)
})
