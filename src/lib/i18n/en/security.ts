export const security = {
  'crypto.unlockTitle': 'Unlock mel',
  'crypto.unlock': 'Unlock',
  'crypto.passphrase': 'Passphrase',
  'crypto.wrongPassphrase': 'Wrong passphrase',
  'crypto.section': 'Encryption at rest',
  'crypto.enabled': 'Local data is encrypted',
  'crypto.enable': 'Encrypt local data',
  'crypto.enableHint':
    'Mail, contacts and calendar data in this browser are encrypted with a passphrase. Without it, the local data cannot be read.',
  'crypto.confirm': 'Repeat passphrase',
  'crypto.mismatch': 'Passphrases do not match',
  'crypto.working': 'Encrypting…',
  'crypto.disable': 'Disable encryption',
  'crypto.lockNow': 'Lock now',
  'crypto.changePassphrase': 'Change passphrase',
  'crypto.currentPassphrase': 'Current passphrase',
  'crypto.newPassphrase': 'New passphrase',
  'crypto.changed': 'Passphrase changed',
  'ear.section': 'Encryption on the server',
  'ear.hint':
    'The server can encrypt every incoming message to your OpenPGP key before it stores it, so mail sitting on the server can only be read with your secret key.',
  'ear.noKey': 'Generate or import an OpenPGP key above first.',
  'ear.key': 'Key to encrypt to',
  'ear.backupFirst':
    'Export this key first. Mail encrypted to it would be lost for good with the only copy.',
  'ear.turnOn': 'Encrypt incoming mail',
  'ear.turnOnTitle': 'Encrypt incoming mail on the server?',
  'ear.cost':
    'From now on the server cannot search the text of new messages, their previews stay empty, and they can only be read on devices that hold your secret key. Mail already on the server is not changed.',
  'ear.on': 'Incoming mail is encrypted to this key',
  'ear.notHeld':
    'mel does not hold this key, so new mail cannot be read here. Import the secret key above.',
  'ear.offHint':
    'Turning it off only affects mail that arrives from now on. Messages already encrypted stay encrypted.',
  'ear.turnOff': 'Stop encrypting',
  'ear.turnOffTitle': 'Stop encrypting incoming mail?',
  'ear.failed': 'Could not read this setting from the server.',
  'ear.refused': 'The server did not accept the change.',
}
