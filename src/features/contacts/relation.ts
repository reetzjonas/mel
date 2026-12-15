import { RELATION_TYPES } from '../../domain/contact'
import { t, type MsgKey } from '../../lib/i18n'

export function isKnownRelation(relation: string): boolean {
  return (RELATION_TYPES as readonly string[]).includes(relation)
}

/** A relation type in words; one another client wrote and mel has no name for stays as written. */
export function relationLabel(relation: string): string {
  return isKnownRelation(relation) ? t(`contacts.relation.${relation}` as MsgKey) : relation
}
