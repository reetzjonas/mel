import type { EmailBody, EmailHeader } from '../domain/email'
import type { MailProvider } from '../providers/types'
import { connectionFor } from '../sync/connections'
import { syncAccount } from '../sync/engine'

/*
 * Messages that are files (.eml): attached to another message, or lying on
 * the user's disk. The server does the reading in both cases, so a file has
 * to be uploaded before anything can be said about it.
 */

async function mailProvider(accountId: string): Promise<MailProvider> {
  const { mail } = await connectionFor(accountId)
  if (!mail) throw new Error('no mail provider')
  return mail
}

export async function uploadMessageFile(accountId: string, file: File): Promise<string> {
  const mail = await mailProvider(accountId)
  return (await mail.uploadBlob(await file.arrayBuffer(), 'message/rfc822')).blobId
}

/** The message in a blob, without storing it; null when it is not one. */
export async function readMessageBlob(
  accountId: string,
  blobId: string,
): Promise<{ header: EmailHeader; body: EmailBody } | null> {
  return (await mailProvider(accountId)).parseEmail(blobId)
}

/** Files the message in a blob into a folder. Throws when the server refuses it. */
export async function importMessageBlob(
  accountId: string,
  blobId: string,
  mailboxId: string,
): Promise<void> {
  const failure = await (await mailProvider(accountId)).importEmail(blobId, mailboxId)
  if (failure) throw new Error(failure.description ?? failure.type)
  void syncAccount(accountId).catch(() => {})
}

/** Files each file into a folder, and names the ones that could not be. */
export async function importMessageFiles(
  accountId: string,
  files: readonly File[],
  mailboxId: string,
): Promise<{ imported: number; refused: string[] }> {
  const refused: string[] = []
  // One at a time: a dropped folder of messages would run into the server's
  // limit on uploads in parallel.
  for (const file of files) {
    try {
      const mail = await mailProvider(accountId)
      const failure = await mail.importEmail(await uploadMessageFile(accountId, file), mailboxId)
      if (failure) refused.push(file.name)
    } catch {
      refused.push(file.name)
    }
  }
  void syncAccount(accountId).catch(() => {})
  return { imported: files.length - refused.length, refused }
}
