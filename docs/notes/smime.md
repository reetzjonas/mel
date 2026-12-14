# S/MIME (issue #100)

Import a PKCS#12 (`.p12` or `.pfx`) in **Settings → Security → S/MIME
certificate**. mel matches the private key to the leaf certificate and
retains the rest of the certificate chain. A password-protected file uses
its password for future unlocks; a file with no password requires a new
passphrase. IndexedDB stores the private key sealed with AES-GCM under a
PBKDF2-SHA-256 key (600,000 iterations, random salt). Unlocked keys stay in
memory and are forgotten on reload, lock or sign-out. The private key
isn't synced or exported; keep the original PKCS#12.

## Trust and reading

- The reading pane verifies detached `multipart/signed` and opaque
  `signed-data`. It accepts a message signature only for a single From
  address the actual signer certificate names. It checks certificate dates
  against the current time, not an asserted signing time. It does not show
  the rest of a MIME structure as verified by a detached signature.
- The leaf must be an end-entity certificate suitable for email signing.
  mel checks the signer's path against the bundled email-trusted Mozilla NSS
  roots. `npm run smime:roots` refreshes the snapshot and records the source
  digest. Roots with email distrust-after dates are excluded, and the sender's
  included roots cannot add trust. There is no live OCSP or CRL lookup.
- An otherwise valid signature with an untrusted leaf offers its fingerprint
  and a **Save certificate to contact** action. The contact editor also takes
  PEM and DER public certificates. Verify the fingerprint with
  the sender before saving. Pinning does not replace an existing certificate
  and a different pin is reported as a mismatch, even if a CA could vouch for
  the new certificate. Update the contact explicitly for a known rotation.
- A top-level `enveloped-data` message can be opened with a matching RSA
  certificate and an unlocked key. PKIjs and WebCrypto handle CMS and AES;
  node-forge is loaded only to unwrap RSA PKCS#1 v1.5 content keys. RSA-OAEP
  and AES-CBC are covered; legacy 3DES and ECDH recipient encryption are not.
  The opened content stays in memory; remote images remain blocked until
  released for this message.

Stalwart lists `.p7s` and `.p7m` as attachments. Those parts are only a
hint: mel fetches the original MIME message and checks the outer entity
before interpreting it as S/MIME. The raw first entity is the input to
detached verification; for opaque mail the signed or encrypted bytes are
inside the `.p7m`.

## Sending

Compose offers Sign and Encrypt once the sender has a key. When both
OpenPGP and S/MIME are available, the format can be selected. S/MIME uses
a certificate that matches the selected From address. Each visible
recipient must have one usable, unambiguous certificate on a contact
card. mel also encrypts to the sender so that the copy in Sent can be
opened. Encrypted S/MIME refuses Bcc: recipient certificate identifiers
would be visible in the shared CMS envelope. Send blind copies separately.

mel signs with SHA-256, producing a detached signature. When encrypting and
signing together it puts the complete signed MIME entity inside a CMS
envelope; encryption uses RSA-OAEP and AES-256-CBC. It finishes the MIME
before queuing `Email/import` and `EmailSubmission/set` (the same raw send
path as OpenPGP). Replies to known encrypted messages start with the same
format enabled, and a missing key does not turn encryption off.
The subject is not protected, decrypted originals are not quoted, and
encrypted drafts are not autosaved to the server.

## Verification

The unit fixtures exercise OpenSSL-generated PKCS#12 and MIME. The desktop
Playwright spec (`e2e/smime.spec.ts`) needs OpenSSL on the test runner. It
imports an OpenSSL message into Stalwart, opens it in Chromium, saves the
sender's certificate, reloads and unlocks, then sends an encrypted reply.
OpenSSL decrypts the recipient's delivered copy and independently verifies
the signature against the expected certificate.
