import { getCalendarClient, isCalendarImpersonating } from '../utils/google.js'

// Links are made in google-meet.service.js. These keep the calendar events of
// bookings made before January 2027 in step.

export async function updateConsultationEvent({
  calendarEventId,
  newStartTime,
  newEndTime,
  timezone,
}) {
  const calendar = getCalendarClient()

  const response = await calendar.events.patch({
    calendarId: 'primary',
    eventId: calendarEventId,
    resource: {
      start: {
        dateTime: new Date(newStartTime).toISOString(),
        timeZone: timezone || 'Asia/Kolkata',
      },
      end: {
        dateTime: new Date(newEndTime).toISOString(),
        timeZone: timezone || 'Asia/Kolkata',
      },
    },
    sendUpdates: isCalendarImpersonating() ? 'all' : 'none',
  })

  return response.data
}

export async function cancelConsultationEvent({ calendarEventId }) {
  const calendar = getCalendarClient()

  await calendar.events.delete({
    calendarId: 'primary',
    eventId: calendarEventId,
    sendUpdates: isCalendarImpersonating() ? 'all' : 'none',
  })

  return { cancelled: true }
}
