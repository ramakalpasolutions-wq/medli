import { getCalendarClient, isCalendarImpersonating } from '../utils/google.js'

export async function createConsultationEvent({
  bookingId,
  doctorEmail,
  patientEmail,
  patientName,
  doctorName,
  startTime,
  endTime,
  timezone,
}) {
  const calendar = getCalendarClient()
  const inviteAttendees = isCalendarImpersonating()

  const event = {
    summary: `MEDLI Consultation – ${doctorName} & ${patientName}`,
    description: `Online consultation booked via MEDLI.\nBooking ID: ${bookingId}`,
    start: {
      dateTime: new Date(startTime).toISOString(),
      timeZone: timezone || 'Asia/Kolkata',
    },
    end: {
      dateTime: new Date(endTime).toISOString(),
      timeZone: timezone || 'Asia/Kolkata',
    },
    // Service accounts can only invite attendees when impersonating a
    // Workspace user. Without that, the link is shared by email/app instead.
    ...(inviteAttendees && {
      attendees: [
        doctorEmail && { email: doctorEmail, displayName: doctorName },
        patientEmail && { email: patientEmail, displayName: patientName },
      ].filter(Boolean),
    }),
    conferenceData: {
      createRequest: {
        requestId: `medli-${bookingId}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 60 },
        { method: 'popup', minutes: 15 },
      ],
    },
  }

  const response = await calendar.events.insert({
    calendarId: 'primary',
    resource: event,
    conferenceDataVersion: 1,
    sendUpdates: inviteAttendees ? 'all' : 'none',
  })

  const meetLink =
    response.data.conferenceData?.entryPoints?.find((e) => e.entryPointType === 'video')?.uri ||
    response.data.hangoutLink ||
    null

  if (!meetLink) {
    // Event exists but Google didn't attach Meet (common without
    // impersonation). Remove it so a retry starts clean.
    await calendar.events
      .delete({ calendarId: 'primary', eventId: response.data.id, sendUpdates: 'none' })
      .catch(() => {})
    throw new Error(
      'Google created the event but no Meet link. Set GOOGLE_CALENDAR_IMPERSONATE to a Workspace user with domain-wide delegation.'
    )
  }

  return {
    meetLink,
    calendarEventId: response.data.id,
  }
}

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
