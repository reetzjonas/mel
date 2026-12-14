export const pgp = {
  'compose.encrypt': 'Encrypt',
  'compose.sign': 'Sign',
  'compose.securityProtocol': 'Mail security format',
  'compose.openPgp': 'OpenPGP',
  'compose.smime': 'S/MIME',
  'smime.noCertFor': 'No usable S/MIME certificate for {recipients}. Check their contact card.',
  'smime.certLocked': 'Unlock your S/MIME private key to sign:',
  'smime.blindCopy':
    'S/MIME encryption cannot hide Bcc recipients in a shared copy. Send them a separate message.',
  'smime.noSenderCert':
    'No usable S/MIME certificate for this From address. Import one in Settings → Security.',
  'compose.noKeyFor':
    'No OpenPGP key for {recipients} — add it to their contact card, or turn encryption off.',
  'compose.keyLocked': 'Unlock your OpenPGP key to sign:',
  'compose.noOwnKey': 'Import your OpenPGP key in Settings → Security first.',
  'compose.encryptNotes':
    'The subject line is not encrypted. Encrypted messages are not saved as drafts on the server.',
  'pgp.section': 'OpenPGP key',
  'pgp.hint':
    'Your own OpenPGP key reads mail encrypted to you and recognises your own signatures. It stays on this device — mel has nowhere to sync it to — and it is kept protected by its own passphrase, separate from the one for encrypting local data.',
  'pgp.none': 'No key yet.',
  'pgp.generate': 'Generate key',
  'pgp.generating': 'Generating…',
  'pgp.generateHint':
    'A new key is made on this device and protected by the passphrase you choose here. Use the address you send mail from, so others can encrypt to it.',
  'pgp.generateFailed': 'Could not generate the key',
  'pgp.name': 'Name',
  'pgp.email': 'Email address',
  'pgp.revocationHint':
    'The revocation certificate lets you tell others the key is no longer valid, even if you lose the key or its passphrase. Keep it separate from the key.',
  'pgp.exportRevocation': 'Save revocation certificate',
  'pgp.backupNeeded': 'Your OpenPGP key has not been backed up',
  'pgp.backupHint':
    'This browser holds the only copy of your secret key. If its data is cleared, or this device is lost, mail encrypted to this key can never be read again. Export it and keep the file somewhere safe, away from this device — it stays protected by your passphrase.',
  'pgp.removeUnsaved':
    'This device holds the only copy of this key, and it has never been exported. Removing it makes every message encrypted to it unreadable, for good.',
  'pgp.import': 'Import key',
  'pgp.importPaste': 'Paste your secret key (ASCII armor) or choose a file',
  'pgp.chooseFile': 'Choose file…',
  'pgp.check': 'Continue',
  'pgp.invalid': 'This is not an OpenPGP secret key.',
  'pgp.isPublic':
    'This is a public key. To read mail encrypted to you, mel needs the secret key — in GnuPG: gpg --export-secret-keys --armor',
  'pgp.protectedAsk': 'Enter the passphrase this key is protected with.',
  'pgp.unprotectedAsk':
    'This key has no passphrase. mel only stores protected keys, so choose one now — you will need it to read encrypted mail.',
  'pgp.passphrase': 'Key passphrase',
  'pgp.confirm': 'Repeat key passphrase',
  'pgp.mismatch': 'Passphrases do not match',
  'pgp.wrongPassphrase': 'Wrong passphrase for this key',
  'pgp.importing': 'Importing…',
  'pgp.cancel': 'Cancel',
  'pgp.unlocked': 'Unlocked for this session',
  'pgp.locked': 'Locked',
  'pgp.lock': 'Lock',
  'pgp.exportPublic': 'Export public key',
  'pgp.exportSecret': 'Export secret key',
  'pgp.remove': 'Remove',
  'pgp.removeTitle': 'Remove this key from mel?',
  'pgp.removeBody':
    'Mail encrypted to it can no longer be read here. If this device holds the only copy, export the secret key first.',
  'pgp.fingerprint': 'Fingerprint',
  'pgp.userIds': 'User ID',
  'pgp.created': 'Created',
  'pgp.expires': 'Expires',
  'pgp.expired': 'Expired',
  'pgp.revoked': 'Revoked',
  'pgp.never': 'never',
  'pgp.encrypted': 'Encrypted',
  'pgp.subjectClear': 'The subject line was not encrypted.',
  'pgp.signedBy': 'Signed by {signer}',
  'pgp.signedByYou': 'Signed by you',
  'pgp.notSigned': 'Not signed — nothing confirms who wrote it.',
  'pgp.unknownKey':
    'Signed, but the sender’s key is not on their contact card, so the signature cannot be checked.',
  'pgp.invalidSignature': 'The signature does not match',
  'pgp.invalidSignatureHint':
    'The message may have been changed after it was signed, or the signature is damaged. Do not trust its content as coming from the sender.',
  'pgp.partial': 'Only part of this message is covered; the text around it is not.',
  'pgp.lockedBand': 'This message is encrypted',
  'pgp.lockedHint': 'Enter your key passphrase to read it.',
  'pgp.unlock': 'Unlock',
  'pgp.unlocking': 'Unlocking…',
  'pgp.noKeyHint': 'To read it here, import your OpenPGP secret key.',
  'pgp.openSettings': 'Open settings',
  'pgp.undecryptable': 'This message is encrypted, but not to any key stored in mel.',
  'pgp.unavailable':
    'Could not load what is needed to check this message’s encryption or signature.',
  'pgp.checking': 'Checking…',
  'wkd.lookUp': 'Look up key online',
  'wkd.looking': 'Looking up…',
  'wkd.found':
    '{address} publishes this key. Check the fingerprint with them if you can, then save it to use it.',
  'wkd.nothing': 'No new key published for {address}.',
  'wkd.unreachable':
    'Could not look up a key for {address}: you are offline, or the domain does not offer a key directory.',
  'wkd.differs':
    'The key published for {address} is not the one in your contacts. Your contacts stay as they are.',
  'smime.viaCa': 'Certificate issued by an authority mel trusts.',
  'smime.differentCert':
    'Signed with a different certificate from the one on the sender’s contact card. The card was not changed.',
  'smime.unconfirmedCert': 'The signature certificate cannot confirm this From address.',
  'smime.unknownCert':
    'Signed with a certificate nothing vouches for: no trusted authority issued it, and it is not on the sender’s contact card. Check the fingerprint with them before saving it.',
  'smime.saveCert': 'Save certificate to contact',
  'smime.certSaved': 'Certificate saved to {sender}’s contact',
  'smime.noCertHint': 'To read it here, import your S/MIME certificate.',
  'smime.unreadable':
    'Could not open this S/MIME message. It may use a different key or an unsupported format.',
  'smime.section': 'S/MIME certificate',
  'smime.hint':
    'Your S/MIME certificate and its private key read mail encrypted to you and sign what you send. Import it as a PKCS#12 file (.p12 or .pfx). Like the OpenPGP key, it stays on this device, protected by its own passphrase.',
  'smime.none': 'No certificate imported yet.',
  'smime.import': 'Import certificate',
  'smime.chooseFile': 'Choose .p12 or .pfx file…',
  'smime.password': 'File password',
  'smime.needsPassphrase':
    'This file has no password. mel only stores protected keys, so choose a passphrase for it.',
  'smime.wrongPassword': 'Wrong password for this file',
  'smime.invalid': 'This is not a PKCS#12 file mel can read.',
  'smime.importFailed': 'Could not import the S/MIME certificate. Try again.',
  'smime.noKey': 'This file holds no private key that belongs to a certificate in it.',
  'smime.issuer': 'Issued by',
  'smime.validUntil': 'Valid until',
  'smime.exportCert': 'Export certificate',
  'smime.removeTitle': 'Remove this certificate from mel?',
  'smime.removeBody':
    'Mail encrypted to it can no longer be read here. Keep the PKCS#12 file you imported it from.',
  'autocrypt.offer': '{sender} sent their public key along with this message.',
  'autocrypt.offerHint':
    'Saved to the contact, it lets you send {sender} encrypted mail. Check the fingerprint with them if you can.',
  'autocrypt.add': 'Add key to contact',
  'autocrypt.adding': 'Adding…',
  'autocrypt.added': 'Key saved to {sender}’s contact',
  'autocrypt.addFailed': 'Could not save the key',
  'autocrypt.differs':
    'This message carries a different key for {sender} than the one in your contacts.',
  'autocrypt.differsHint':
    'Your contacts stay as they are. If {sender} has not told you about a new key, the message may not be from them.',
}
