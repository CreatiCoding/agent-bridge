// 4.3.c26: what a session can call with a slash, read from the skills' and commands' front matter.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { availableSkills, skillMenu } from '../../agent/skills.mjs'

function home(t) {
  const dir = mkdtempSync(join(tmpdir(), 'skills-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (path, text) => (mkdirSync(join(dir, path, '..'), { recursive: true }), writeFileSync(join(dir, path), text))
  return { dir, put }
}

test('skills: argument-hint is read like description, quotes taken off', (t) => {
  const { dir, put } = home(t)
  put('.claude/skills/book-tldr/SKILL.md', '---\nname: book-tldr\ndescription: "책 요약"\nargument-hint: "[책 파일 경로] [챕터 범위]"\ndisable-model-invocation: true\n---\nbody')
  put('.claude/skills/plain/SKILL.md', '---\nname: plain\ndescription: no hint\n---\nbody')
  put('.claude/commands/fix.md', "---\nargument-hint: '<issue>'\n---\nfix it")
  put('.claude/commands/folded.md', '---\nargument-hint: >\n  [a]\n  [b]\ndescription: |\n  one\n  two\n---\nx')
  put('.claude/skills/crlf/SKILL.md', '---\r\ndescription: d\r\nargument-hint: [x]\r\n---\r\nbody')
  const got = Object.fromEntries(availableSkills(join(dir, 'work'), { home: dir, claudeDir: join(dir, '.claude') }).map((s) => [s.name, s]))
  assert.equal(got['book-tldr'].argumentHint, '[책 파일 경로] [챕터 범위]')
  assert.equal(got['book-tldr'].description, '책 요약')
  assert.equal(got.plain.argumentHint, undefined)
  assert.equal(got.fix.argumentHint, '<issue>')
  assert.equal(got.folded.argumentHint, '[a] [b]')
  assert.equal(got.folded.description, 'one two')
  assert.equal(got.crlf.argumentHint, '[x]')
  assert.equal(got.crlf.description, 'd')
})

test('skills: the menu row carries argumentHint only when there is one', () => {
  const menu = skillMenu([{ name: 'a', kind: 'skill', source: 'user', argumentHint: '[x]' }, { name: 'b', kind: 'skill', source: 'user' }], { direct: { a: 2 }, auto: {} })
  assert.deepEqual(menu.direct, [{ name: 'a', kind: 'skill', source: 'user', count: 2, argumentHint: '[x]' }])
  assert.deepEqual(menu.other, [{ name: 'b', kind: 'skill', source: 'user', count: 0 }])
})
