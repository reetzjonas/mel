import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { planRelease } from './release-plan.mjs'

const commits = (...subjects) => subjects.map((subject) => ({ subject, body: '' }))

for (const [baseTag, requested, subjects, version] of [
  ['mel-v0.1.0', 'auto', ['fix: repair login'], '0.1.1'],
  ['mel-v0.1.0', 'auto', ['feat(auth): add login', 'fix: repair header'], '0.2.0'],
  ['v0.8.9', 'auto', ['fix(auth)!: remove legacy login'], '0.9.0'],
  ['v1.8.9', 'auto', ['fix(auth)!: remove legacy login', 'feat: add theme'], '2.0.0'],
  ['v0.8.9', 'major', ['fix: repair header'], '1.0.0'],
  ['v1.8.9', 'patch', ['perf: reduce startup latency'], '1.8.10'],
]) {
  test(`${baseTag} / ${requested} / ${subjects.join(' + ')} plans ${version}`, () => {
    assert.equal(
      planRelease({ baseTag, requested, commits: commits(...subjects) }).version,
      version,
    )
  })
}

test('a breaking footer upgrades a non-feature commit and carries its migration note', () => {
  const plan = planRelease({
    baseTag: 'v1.3.0',
    requested: 'auto',
    commits: [
      {
        subject: 'chore: retire legacy configuration',
        body: 'Context\n\nBREAKING CHANGE: Set BASE_URL before upgrading.',
      },
    ],
  })
  assert.equal(plan.version, '2.0.0')
  assert.deepEqual(plan.breaking, [
    'chore: retire legacy configuration — Set BASE_URL before upgrading.',
  ])
})

test('an operator cannot select a patch below an inferred minor', () => {
  assert.throws(
    () =>
      planRelease({ baseTag: 'v0.1.0', requested: 'patch', commits: commits('feat: add login') }),
    /below the inferred minor/,
  )
})

test('internal commits do not release automatically; an empty range never releases', () => {
  assert.equal(
    planRelease({ baseTag: 'v0.1.0', requested: 'auto', commits: commits('ci: update workflow') })
      .kind,
    'skip',
  )
  assert.equal(planRelease({ baseTag: 'v0.1.0', requested: 'major', commits: [] }).kind, 'skip')
})

test('the Git planner reads only commits after the legacy release up to the pinned SHA', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mel-release-'))
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
  try {
    git('init', '-q')
    git('config', 'user.email', 'release-test@example.test')
    git('config', 'user.name', 'Release Test')
    git('commit', '-qm', 'feat!: old release', '--allow-empty')
    git('tag', 'mel-v0.1.0')
    git('commit', '-qm', 'fix: next release', '--allow-empty')
    const target = git('rev-parse', 'HEAD')
    git('commit', '-qm', 'feat: outside target', '--allow-empty')

    const result = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { planFromGit } from ${JSON.stringify(import.meta.resolve('./release-plan.mjs'))};
       console.log(JSON.stringify(planFromGit({baseTag: 'mel-v0.1.0', requested: 'auto', sha: process.argv[1]})))`,
        target,
      ],
      { cwd: dir, encoding: 'utf8' },
    )
    assert.equal(JSON.parse(result).version, '0.1.1')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
