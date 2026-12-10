import { execFileSync } from 'node:child_process'

const releaseTag = /^(?:mel-)?v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const levels = ['none', 'patch', 'minor', 'major']
const conventional = /^([a-z]+)(?:\([^)\r\n]+\))?(!)?: /

class ReleasePlanError extends Error {}

export function planRelease({ baseTag, commits, requested }) {
  const parsed = releaseTag.exec(baseTag ?? 'v0.0.0')
  if (!parsed) throw new ReleasePlanError(`Unsupported release tag: ${baseTag}`)
  if (requested !== 'auto' && !levels.slice(1).includes(requested)) {
    throw new ReleasePlanError(`Unsupported bump: ${requested}`)
  }
  const [major, minor, patch] = parsed.slice(1).map(BigInt)

  const counts = { fix: 0, feat: 0, breaking: 0 }
  const breaking = []
  for (const { subject, body } of commits) {
    const header = conventional.exec(subject)
    if (header?.[1] === 'fix') counts.fix++
    if (header?.[1] === 'feat') counts.feat++
    const footer = /(?:^|\r?\n)BREAKING[ -]CHANGE:[ \t]+([^\r\n]+)/.exec(body)
    if (header?.[2] || footer) {
      counts.breaking++
      breaking.push(footer ? `${subject} — ${footer[1]}` : subject)
    }
  }

  const inferred =
    counts.breaking > 0 && major > 0n
      ? 'major'
      : counts.breaking > 0 || counts.feat > 0
        ? 'minor'
        : counts.fix > 0
          ? 'patch'
          : 'none'
  if (commits.length === 0 || (requested === 'auto' && inferred === 'none')) {
    return {
      kind: 'skip',
      reason: commits.length === 0 ? 'No unreleased commits.' : 'No release-worthy commits.',
    }
  }
  if (requested !== 'auto' && levels.indexOf(requested) < levels.indexOf(inferred)) {
    throw new ReleasePlanError(`Requested ${requested} is below the inferred ${inferred} bump.`)
  }
  const bump = requested === 'auto' ? inferred : requested
  const version =
    bump === 'major'
      ? `${major + 1n}.0.0`
      : bump === 'minor'
        ? `${major}.${minor + 1n}.0`
        : `${major}.${minor}.${patch + 1n}`

  return { kind: 'release', version, tag: `v${version}`, bump, inferred, counts, breaking }
}

export function planFromGit({ baseTag, sha, requested }) {
  if (baseTag !== null && !releaseTag.test(baseTag)) {
    throw new ReleasePlanError(`Unsupported release tag: ${baseTag}`)
  }
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new ReleasePlanError('Expected a full commit SHA.')
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
  if (baseTag) git('merge-base', '--is-ancestor', `refs/tags/${baseTag}^{commit}`, sha)
  const range = baseTag ? `refs/tags/${baseTag}..${sha}` : sha
  const messages = git('log', '--no-merges', '-z', '--format=%s%x00%b', range, '--').split('\0')
  const commits = []
  for (let i = 0; i + 1 < messages.length; i += 2) {
    commits.push({ subject: messages[i], body: messages[i + 1] })
  }
  return { ...planRelease({ baseTag, commits, requested }), baseTag, sha }
}
