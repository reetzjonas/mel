export const login = {
  'login.title': 'Add account',
  'login.subtitle': 'Your mail stays on this device',
  'login.email': 'Email address',
  'login.server': 'Server address',
  'login.serverPlaceholder': 'mail.example.com',
  'login.noServer': 'No mail server found for that address.',
  'login.unreachable':
    'No answer from these servers. If one of them is yours, it is most likely missing CORS headers — the browser console names the real reason. Tried:',
  'login.notFoundHelp':
    'We looked for a server on the usual hostnames and found none. You can let us look up the DNS record for your domain, or enter the server address yourself.',
  'login.tryDns': 'Look up via DNS',
  'login.tryDns.privacy':
    'Sends your email domain (not your address or password) to Cloudflare’s public DNS resolver.',
  'login.noSrvRecord': 'That domain publishes no JMAP DNS record either.',
  'login.auth': 'Sign-in method',
  'login.auth.basic': 'Username + password',
  'login.auth.bearer': 'API token',
  'login.username': 'Username',
  'login.password': 'Password',
  'login.apiToken': 'API token',
  'login.connect': 'Connect',
  'login.oauth': 'Sign in with the server',
  'login.oauthDirect': 'Continue to sign-in page',
  'login.oauthDirectHelp':
    'Enter your password and, if requested, a verification code on your mail provider’s sign-in page instead of in mel.',
  'login.oauthManual': 'Enter server address manually (OAuth)',
  'login.oauthContinue': 'Open server sign-in',
  'login.oauthClientId': 'OAuth client ID',
  'login.oauthWrongAccount': 'The server signed in to a different mail account.',
  'login.oauthReturn': 'Return to the mel tab to finish signing in.',
  'login.oauthInvalidReturn': 'No matching mel sign-in. Close this tab and try again.',
  'login.usePassword': 'Use a password or API token',
  'login.connecting': 'Connecting…',
  'login.failed': 'Sign-in failed',
  'login.totp': 'Verification code',
  'login.totpUnavailable':
    'This account needs a one-time code, but the server’s token login (/api/auth) could not be reached — if a reverse proxy sits in front, it has to forward /api/auth and /auth/ as well. An app password works meanwhile.',
  'login.totpHint':
    'Your account asks for a one-time code as well — enter the one from your authenticator app.',
  'auth.expired': 'Your sign-in has expired. Mail on this device stays as it is.',
  'reauth.action': 'Sign in again',
  'reauth.title': 'Sign in again',
  'reauth.hint':
    'The server no longer accepts this device’s sign-in — it expired, was revoked, or the password changed. Nothing stored here is lost.',
  'reauth.submit': 'Sign in',
  'login.noMailAccount': 'Server reports no mail account',
}
