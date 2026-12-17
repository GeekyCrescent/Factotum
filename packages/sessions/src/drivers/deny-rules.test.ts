import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_DENY_COMMANDS, deniedBy, denyReason } from './deny-rules.ts'

const D = DEFAULT_DENY_COMMANDS

test('the four rules deny their commands, with arguments too', () => {
  assert.equal(deniedBy('git push --force', D), 'git push --force')
  assert.equal(deniedBy('git push -f origin main', D), 'git push -f')
  assert.equal(deniedBy('npm publish --access public', D), 'npm publish')
  assert.equal(deniedBy('pip upload dist/*', D), 'pip upload')
})

test('whole words, as Claude measured (A4): --force-with-lease and git pushx are NOT denied', () => {
  assert.equal(deniedBy('git push --force-with-lease', D), undefined)
  assert.equal(deniedBy('git pushx -f', D), undefined)
  assert.equal(deniedBy('git push origin main', D), undefined)
  assert.equal(deniedBy('npm publisher', D), undefined)
})

test('compound commands are split: &&, ||, ;, |, and a newline', () => {
  for (const command of ['cd sub && git push -f', 'false || git push -f', 'ls; git push -f', 'echo | git push -f', 'ls\ngit push -f']) {
    assert.equal(deniedBy(command, D), 'git push -f', command)
  }
})

test('runs of spaces and tabs are one space; leading spaces do not matter', () => {
  assert.equal(deniedBy('git  push  -f   .', D), 'git push -f')
  assert.equal(deniedBy('   git\tpush\t-f', D), 'git push -f')
})

test('an explicit empty list denies nothing; blank rules are ignored', () => {
  assert.equal(deniedBy('git push -f', []), undefined)
  assert.equal(deniedBy('git push -f', ['', '   ']), undefined)
})

test('the reason names the rule and whose it is', () => {
  assert.equal(denyReason('git push -f'), "factotum denies `git push -f` (the owner's rule)")
})

test('cheap wrappers do not escape a rule (review E, MEDIUM-6): env, sudo, time, subshells, &, git’s own options', () => {
  for (const command of [
    'FOO=1 git push -f',
    'GIT_X=1 npm publish',
    'sudo git push -f',
    'env git push -f',
    'time git push -f',
    '(git push -f)',
    '{ git push -f; }',
    'true & git push -f',
    'git -C . push -f',
    'git --no-pager push -f',
    'git -c a.b=c push --force',
  ]) {
    assert.notEqual(deniedBy(command, D), undefined, command)
  }
})

test('a force flag AFTER the remote is still a force push (`git push origin -f`), lease is still not', () => {
  assert.equal(deniedBy('git push origin -f', D), 'git push -f')
  assert.equal(deniedBy('git push origin main --force', D), 'git push --force')
  assert.equal(deniedBy('git push origin main --force-with-lease', D), undefined)
  assert.equal(deniedBy('git push -fx', D), undefined)
})
