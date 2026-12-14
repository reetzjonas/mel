import { createFileRoute } from '@tanstack/react-router'
import { CalendarApp } from '../../features/calendar/CalendarApp'

export const Route = createFileRoute('/calendar')({
  component: CalendarApp,
})
