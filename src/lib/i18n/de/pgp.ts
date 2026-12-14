import type { pgp as english } from '../en/pgp'

export const pgp: Record<keyof typeof english, string> = {
  'compose.encrypt': 'Verschlüsseln',
  'compose.sign': 'Signieren',
  'compose.securityProtocol': 'Sicherheitsformat der E-Mail',
  'compose.openPgp': 'OpenPGP',
  'compose.smime': 'S/MIME',
  'smime.noCertFor':
    'Kein verwendbares S/MIME-Zertifikat für {recipients}. Prüfe die Kontaktkarte.',
  'smime.certLocked': 'Entsperre deinen privaten S/MIME-Schlüssel zum Signieren:',
  'smime.blindCopy':
    'Bei S/MIME-Verschlüsselung ist Bcc in einer gemeinsamen Kopie nicht verborgen. Sende diesen Empfängern eine eigene Nachricht.',
  'smime.noSenderCert':
    'Kein verwendbares S/MIME-Zertifikat für diese Absenderadresse. Importiere eines unter Einstellungen → Sicherheit.',
  'compose.noKeyFor':
    'Kein OpenPGP-Schlüssel für {recipients} — füge ihn der Kontaktkarte hinzu oder schalte die Verschlüsselung aus.',
  'compose.keyLocked': 'Entsperre deinen OpenPGP-Schlüssel zum Signieren:',
  'compose.noOwnKey':
    'Importiere zuerst deinen OpenPGP-Schlüssel unter Einstellungen → Sicherheit.',
  'compose.encryptNotes':
    'Der Betreff wird nicht verschlüsselt. Verschlüsselte Nachrichten werden nicht als Entwurf auf dem Server gespeichert.',
  'pgp.section': 'OpenPGP-Schlüssel',
  'pgp.hint':
    'Mit deinem eigenen OpenPGP-Schlüssel liest mel an dich verschlüsselte Mails und erkennt deine eigenen Signaturen. Er bleibt auf diesem Gerät — mel hat nichts, wohin es ihn synchronisieren könnte — und bleibt durch seine eigene Passphrase geschützt, unabhängig von der für die Verschlüsselung lokaler Daten.',
  'pgp.none': 'Noch kein Schlüssel.',
  'smime.viaCa': 'Zertifikat von einer Stelle ausgestellt, der mel vertraut.',
  'smime.differentCert':
    'Das Signaturzertifikat stimmt nicht mit dem auf der Kontaktkarte überein. Die Karte wurde nicht geändert.',
  'smime.unconfirmedCert': 'Das Signaturzertifikat kann diese Absenderadresse nicht bestätigen.',
  'smime.unknownCert':
    'Signiert mit einem Zertifikat, für das nichts bürgt: Keine vertrauenswürdige Stelle hat es ausgestellt, und es steht nicht auf der Kontaktkarte des Absenders. Prüfe den Fingerabdruck mit der Person, bevor du es speicherst.',
  'smime.saveCert': 'Zertifikat beim Kontakt speichern',
  'smime.certSaved': 'Zertifikat bei {sender} gespeichert',
  'smime.noCertHint': 'Um sie hier zu lesen, importiere dein S/MIME-Zertifikat.',
  'smime.unreadable':
    'Diese S/MIME-Nachricht lässt sich nicht öffnen. Möglicherweise nutzt sie einen anderen Schlüssel oder ein nicht unterstütztes Format.',
  'smime.section': 'S/MIME-Zertifikat',
  'smime.hint':
    'Mit deinem S/MIME-Zertifikat und seinem privaten Schlüssel liest mel an dich verschlüsselte Mails und signiert, was du sendest. Importiere es als PKCS#12-Datei (.p12 oder .pfx). Wie der OpenPGP-Schlüssel bleibt es auf diesem Gerät, geschützt durch eine eigene Passphrase.',
  'smime.none': 'Noch kein Zertifikat importiert.',
  'smime.import': 'Zertifikat importieren',
  'smime.chooseFile': '.p12- oder .pfx-Datei wählen…',
  'smime.password': 'Passwort der Datei',
  'smime.needsPassphrase':
    'Diese Datei hat kein Passwort. mel speichert nur geschützte Schlüssel, wähle also eine Passphrase dafür.',
  'smime.wrongPassword': 'Falsches Passwort für diese Datei',
  'smime.invalid': 'Das ist keine PKCS#12-Datei, die mel lesen kann.',
  'smime.importFailed': 'Das S/MIME-Zertifikat konnte nicht importiert werden. Versuche es erneut.',
  'smime.noKey':
    'Diese Datei enthält keinen privaten Schlüssel, der zu einem ihrer Zertifikate gehört.',
  'smime.issuer': 'Ausgestellt von',
  'smime.validUntil': 'Gültig bis',
  'smime.exportCert': 'Zertifikat exportieren',
  'smime.removeTitle': 'Dieses Zertifikat aus mel entfernen?',
  'smime.removeBody':
    'An es verschlüsselte Mails sind hier dann nicht mehr lesbar. Bewahre die PKCS#12-Datei auf, aus der du es importiert hast.',
  'wkd.lookUp': 'Schlüssel online suchen',
  'wkd.looking': 'Wird gesucht…',
  'wkd.found':
    '{address} veröffentlicht diesen Schlüssel. Prüfe den Fingerabdruck wenn möglich mit der Person und speichere ihn dann, um ihn zu nutzen.',
  'wkd.nothing': 'Kein neuer Schlüssel für {address} veröffentlicht.',
  'wkd.unreachable':
    'Für {address} ließ sich kein Schlüssel suchen: Du bist offline, oder die Domain bietet kein Schlüsselverzeichnis an.',
  'wkd.differs':
    'Der für {address} veröffentlichte Schlüssel ist nicht der aus deinen Kontakten. Deine Kontakte bleiben, wie sie sind.',
  'pgp.generate': 'Schlüssel erzeugen',
  'pgp.generating': 'Wird erzeugt…',
  'pgp.generateHint':
    'Der neue Schlüssel entsteht auf diesem Gerät und wird mit der Passphrase geschützt, die du hier wählst. Nimm die Adresse, von der du Mails sendest, damit andere an sie verschlüsseln können.',
  'pgp.generateFailed': 'Der Schlüssel konnte nicht erzeugt werden',
  'pgp.name': 'Name',
  'pgp.email': 'E-Mail-Adresse',
  'pgp.revocationHint':
    'Mit dem Widerrufszertifikat kannst du anderen mitteilen, dass der Schlüssel nicht mehr gilt — auch wenn du den Schlüssel oder seine Passphrase verlierst. Bewahre es getrennt vom Schlüssel auf.',
  'pgp.exportRevocation': 'Widerrufszertifikat speichern',
  'pgp.backupNeeded': 'Dein OpenPGP-Schlüssel ist nicht gesichert',
  'pgp.backupHint':
    'Dieser Browser hat die einzige Kopie deines geheimen Schlüssels. Werden seine Daten gelöscht oder geht das Gerät verloren, sind an diesen Schlüssel verschlüsselte Mails für immer unlesbar. Exportiere ihn und bewahre die Datei sicher und getrennt von diesem Gerät auf — sie bleibt durch deine Passphrase geschützt.',
  'pgp.removeUnsaved':
    'Dieses Gerät hat die einzige Kopie dieses Schlüssels, und er wurde nie exportiert. Wird er entfernt, sind alle an ihn verschlüsselten Nachrichten endgültig unlesbar.',
  'pgp.import': 'Schlüssel importieren',
  'pgp.importPaste': 'Geheimen Schlüssel einfügen (ASCII-Armor) oder Datei wählen',
  'pgp.chooseFile': 'Datei wählen…',
  'pgp.check': 'Weiter',
  'pgp.invalid': 'Das ist kein geheimer OpenPGP-Schlüssel.',
  'pgp.isPublic':
    'Das ist ein öffentlicher Schlüssel. Um an dich verschlüsselte Mails zu lesen, braucht mel den geheimen — in GnuPG: gpg --export-secret-keys --armor',
  'pgp.protectedAsk': 'Gib die Passphrase ein, mit der dieser Schlüssel geschützt ist.',
  'pgp.unprotectedAsk':
    'Dieser Schlüssel hat keine Passphrase. mel speichert nur geschützte Schlüssel, wähle also jetzt eine — du brauchst sie, um verschlüsselte Mails zu lesen.',
  'pgp.passphrase': 'Schlüssel-Passphrase',
  'pgp.confirm': 'Schlüssel-Passphrase wiederholen',
  'pgp.mismatch': 'Passphrasen stimmen nicht überein',
  'pgp.wrongPassphrase': 'Falsche Passphrase für diesen Schlüssel',
  'pgp.importing': 'Importiere…',
  'pgp.cancel': 'Abbrechen',
  'pgp.unlocked': 'Für diese Sitzung entsperrt',
  'pgp.locked': 'Gesperrt',
  'pgp.lock': 'Sperren',
  'pgp.exportPublic': 'Öffentlichen Schlüssel exportieren',
  'pgp.exportSecret': 'Geheimen Schlüssel exportieren',
  'pgp.remove': 'Entfernen',
  'pgp.removeTitle': 'Diesen Schlüssel aus mel entfernen?',
  'pgp.removeBody':
    'An ihn verschlüsselte Mails sind hier dann nicht mehr lesbar. Wenn dieses Gerät die einzige Kopie hat, exportiere vorher den geheimen Schlüssel.',
  'pgp.fingerprint': 'Fingerabdruck',
  'pgp.userIds': 'Benutzer-ID',
  'pgp.created': 'Erstellt',
  'pgp.expires': 'Läuft ab',
  'pgp.expired': 'Abgelaufen',
  'pgp.revoked': 'Widerrufen',
  'pgp.never': 'nie',
  'pgp.encrypted': 'Verschlüsselt',
  'pgp.subjectClear': 'Der Betreff war nicht verschlüsselt.',
  'pgp.signedBy': 'Signiert von {signer}',
  'pgp.signedByYou': 'Von dir signiert',
  'pgp.notSigned': 'Nicht signiert — nichts bestätigt, wer sie geschrieben hat.',
  'pgp.unknownKey':
    'Signiert, aber der Schlüssel des Absenders steht nicht auf seiner Kontaktkarte, daher lässt sich die Signatur nicht prüfen.',
  'pgp.invalidSignature': 'Die Signatur passt nicht',
  'pgp.invalidSignatureHint':
    'Die Nachricht wurde nach dem Signieren womöglich verändert, oder die Signatur ist beschädigt. Verlass dich nicht darauf, dass der Inhalt vom Absender stammt.',
  'pgp.partial': 'Nur ein Teil dieser Nachricht ist abgedeckt, der Text drumherum nicht.',
  'pgp.lockedBand': 'Diese Nachricht ist verschlüsselt',
  'pgp.lockedHint': 'Gib deine Schlüssel-Passphrase ein, um sie zu lesen.',
  'pgp.unlock': 'Entsperren',
  'pgp.unlocking': 'Entsperre…',
  'pgp.noKeyHint': 'Um sie hier zu lesen, importiere deinen geheimen OpenPGP-Schlüssel.',
  'pgp.openSettings': 'Einstellungen öffnen',
  'pgp.undecryptable':
    'Diese Nachricht ist verschlüsselt, aber an keinen Schlüssel, den mel kennt.',
  'pgp.unavailable':
    'Was zum Prüfen von Verschlüsselung oder Signatur nötig ist, ließ sich nicht laden.',
  'pgp.checking': 'Prüfe…',
  'autocrypt.offer': '{sender} hat mit dieser Nachricht einen öffentlichen Schlüssel mitgeschickt.',
  'autocrypt.offerHint':
    'Beim Kontakt gespeichert, kannst du {sender} damit verschlüsselt schreiben. Vergleiche den Fingerabdruck möglichst mit der Person selbst.',
  'autocrypt.add': 'Schlüssel zum Kontakt hinzufügen',
  'autocrypt.adding': 'Wird hinzugefügt…',
  'autocrypt.added': 'Schlüssel beim Kontakt {sender} gespeichert',
  'autocrypt.addFailed': 'Schlüssel konnte nicht gespeichert werden',
  'autocrypt.differs':
    'Diese Nachricht enthält für {sender} einen anderen Schlüssel als den in deinen Kontakten.',
  'autocrypt.differsHint':
    'Deine Kontakte bleiben unverändert. Hat {sender} dir keinen neuen Schlüssel angekündigt, stammt die Nachricht womöglich nicht von der Person.',
}
