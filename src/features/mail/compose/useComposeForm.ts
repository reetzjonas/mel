import { useEffect, useReducer, useState } from 'react'
import type { ComposeInit } from '../../../domain/compose'
import type { Identity } from '../../../domain/identity'
import { getIdentities } from '../../../services/identities'
import { composeFormReducer, initialComposeForm } from './composeForm'

/** The identity a draft was written as; two may share an address and differ in name. */
function identityOf(list: Identity[], from: ComposeInit['from']): Identity | undefined {
  const sameAddress = list.filter((i) => i.email.toLowerCase() === from?.email.toLowerCase())
  return sameAddress.find((i) => i.name === (from?.name ?? '')) ?? sameAddress[0] ?? list[0]
}

/** The form's state plus the identities it can send from, one of them preselected. */
export function useComposeForm(accountId: string, init: ComposeInit) {
  const [form, dispatch] = useReducer(composeFormReducer, init, initialComposeForm)
  const [identities, setIdentities] = useState<Identity[]>([])

  useEffect(() => {
    void getIdentities(accountId).then((list) => {
      setIdentities(list)
      const start = identityOf(list, init.from)
      if (start) dispatch({ type: 'defaultIdentity', identityId: start.id })
    })
  }, [accountId, init.from])

  const identity = identities.find((i) => i.id === form.identityId)
  return { form, dispatch, identities, identity }
}
