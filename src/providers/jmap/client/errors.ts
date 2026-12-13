import type { SetFailure } from '../../types'
import type { JmapProblem, SetError } from './types/core'

export type JmapErrorKind = 'auth' | 'network' | 'server' | 'protocol' | 'ratelimit'

export class JmapError extends Error {
  /** Coarse taxonomy the sync engine acts on. */
  readonly kind: JmapErrorKind
  readonly problem?: JmapProblem
  readonly status?: number
  /** Retry-After in ms, when the server sent one. */
  readonly retryAfterMs?: number

  constructor(
    message: string,
    kind: JmapErrorKind,
    problem?: JmapProblem,
    status?: number,
    retryAfterMs?: number,
  ) {
    super(message)
    this.name = 'JmapError'
    this.kind = kind
    this.problem = problem
    this.status = status
    this.retryAfterMs = retryAfterMs
  }

  get transient(): boolean {
    return this.kind === 'network' || this.kind === 'server' || this.kind === 'ratelimit'
  }
}

/**
 * A failed response as the error the caller acts on.
 *
 * Exported because the session fetch needs exactly this taxonomy and used to
 * carry its own, shorter copy: it had no case for 429, so a rate-limited
 * server came back as a `protocol` error — permanent, never retried, and
 * rendered as "server unreachable" while the server was answering perfectly
 * well and saying when to come back.
 */
export async function toError(res: Response): Promise<JmapError> {
  let problem: JmapProblem | undefined
  try {
    problem = (await res.json()) as JmapProblem
  } catch {
    /* non-JSON error body */
  }
  const retryAfter = res.headers.get('Retry-After')
  const retryAfterMs = retryAfter ? Number(retryAfter) * 1000 : undefined
  const msg = problem?.detail ?? `HTTP ${res.status}`
  if (res.status === 401 || res.status === 403)
    return new JmapError(msg, 'auth', problem, res.status)
  if (res.status === 429)
    return new JmapError(msg, 'ratelimit', problem, res.status, retryAfterMs ?? 30_000)
  if (res.status >= 500) return new JmapError(msg, 'server', problem, res.status)
  return new JmapError(msg, 'protocol', problem, res.status)
}

/**
 * Set-error types no retry can fix: the request itself is wrong, and sending
 * it again sends the same thing. Each object type adds its own on top.
 */
export const PERMANENT_SET_ERRORS: ReadonlySet<string> = new Set([
  'invalidProperties',
  'invalidPatch',
  'notFound',
  'forbidden',
  'overQuota',
])

/**
 * A /set method's error as the failure the outbox acts on. A missing error
 * (the id is in neither the success nor the failure map) counts as a server
 * fault, which is worth retrying.
 */
export function toSetFailure(
  e: SetError | undefined,
  permanent: ReadonlySet<string> = PERMANENT_SET_ERRORS,
): SetFailure {
  return {
    type: e?.type ?? 'serverFail',
    description: e?.description,
    permanent: e ? permanent.has(e.type) : false,
  }
}
