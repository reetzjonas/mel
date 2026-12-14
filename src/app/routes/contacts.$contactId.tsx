import { createFileRoute } from '@tanstack/react-router'
import { ContactDetail } from '../../features/contacts/ContactDetail'

export const Route = createFileRoute('/contacts/$contactId')({
  component: ContactDetailRoute,
})

function ContactDetailRoute() {
  const { contactId } = Route.useParams()
  return <ContactDetail contactId={contactId} />
}
