import { useEffect, useReducer, useState } from 'react'
import type { ComposeInit } from '../../../domain/compose'
import type { Identity } from '../../../domain/identity'
import { getIdentities } from '../../../services/send'
import { composeFormReducer, initialComposeForm } from './composeForm'

/** The form's state plus the identities it can send from, the first one preselected. */
export function useComposeForm(accountId: string, init: ComposeInit) {
  const [form, dispatch] = useReducer(composeFormReducer, init, initialComposeForm)
  const [identities, setIdentities] = useState<Identity[]>([])

  useEffect(() => {
    void getIdentities(accountId).then((list) => {
      setIdentities(list)
      if (list[0]) dispatch({ type: 'defaultIdentity', identityId: list[0].id })
    })
  }, [accountId])

  const identity = identities.find((i) => i.id === form.identityId)
  return { form, dispatch, identities, identity }
}
