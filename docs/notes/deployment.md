# Deployment

Static image, no backend: the `Dockerfile` builds the bundle and serves it with
**nginx-unprivileged** (uid 101, port 8080), so it drops into a hardened Kubernetes
`securityContext` (`runAsNonRoot`, `readOnlyRootFilesystem`) without a shim.
Examples in the repo: `compose.yaml` (port 8081, because 8080 belongs to the dev
Stalwart) and `deploy/k8s/` (Deployment, Service, Ingress).

Two traps, both verified:

- **nginx does not inherit `add_header`**: as soon as a `location` sets a header of
  its own it loses _every_ inherited one. The security headers therefore live in
  `docker/nginx-headers.conf` and are `include`d per block. Without that they were
  missing on exactly the path that matters — `/` falls through to `/index.html`
  internally.
- **`sw.js` must not be cached**, or users stay pinned to an old build for as long as
  the entry lives. Only `/assets/*` (hashed) is `immutable`.

Important when deploying: the app talks to the JMAP server **straight from the
browser**, so the origin decides what is needed. Served from a _different_ origin —
the usual case, and note that another subdomain already counts — the mail server has
to permit mel's origin via CORS; without it everything fails as an opaque
`TypeError` that nothing on our side can fix or even diagnose. Served from the _same_
origin, CORS never applies at all, but then the proxy in front must route `/jmap`,
`/.well-known/jmap` (and `/dav`) to the mail server first: mel's SPA fallback answers
those paths with `index.html` otherwise (verified against the image), shadowing the
mail server.

**The token login needs three more paths on Stalwart** (see `token-login.md`):
`/api/auth`, `/auth/` and `/.well-known/oauth-authorization-server`. This applies
behind any reverse proxy, same origin or not. A proxy that forwards only `/jmap`
answers the login's preflight itself (a 405 with no CORS headers). mel then falls
back to Basic auth, and an account with TOTP gets a 402 there. Forward
`/api/auth` exactly, not all of `/api/`: Stalwart's management API lives under the
same prefix. A real deployment ran into this: nginx in front of Stalwart forwarded
`/jmap` only.

## Releases

1. In GitHub, open **Actions → Release → Run workflow**, select `main`, and
   leave `dry_run` on. The run summary shows the preceding release, the proposed
   version, the change counts, and the exact commit.
2. Choose `auto`, or explicitly select `patch`, `minor`, or `major`. Review the
   plan before starting a run with `dry_run` off. A new dispatch uses the current
   `main` commit; if `main` moved, preview the new commit first.

The planner reads non-merge commit messages since the latest published GitHub
Release, including the legacy `mel-v0.1.0` tag. The strongest change wins: `fix:`
is patch, `feat:` is minor, and `!` or a `BREAKING CHANGE:` footer is major.
Before `1.0.0` a breaking change is minor instead; use explicit `major` to ship
`1.0.0`. Internal-only changes do not release in `auto`, an empty range never
releases, and an override cannot lower the inferred bump. Breaking changes are
listed first in the release notes. The GitHub tag, not the private npm
manifest, is the source of truth for release versions.

Ordinary CI checks and builds without publishing. For a release, the workflow
pushes a uniquely named GHCR candidate, runs the same CI checks with Playwright
against the candidate **by digest**, and then points the version tag and `latest`
at that exact digest before creating the GitHub Release. Use the digest in the
release notes for reproducible deployments. Candidate tags can be visible in
GHCR and are not releases. The workflow token needs write access to the GHCR
package. If publishing fails after promotion, **re-run failed jobs** on the
same run to reuse the tested candidate; a different digest cannot overwrite
an existing version tag.

The old Release Please PR and manifest are no longer part of the process. Do
not merge the outstanding generated release PR (#92) when switching workflows.
