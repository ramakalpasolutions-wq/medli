import { escapeSearch, phoneSearchDigits } from '@/lib/utils/helpers'
import { apiError } from '@/lib/utils/apiError'
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/middleware/auth.middleware'
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import {
  supportTicketAdminTemplate,
  supportTicketUserTemplate,
} from '@/lib/emailTemplates'

export async function POST(request) {
  return withAuth(request, async (req, decoded) => {
    try {
      const me = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          isBlocked: true,
        },
      })

      if (!me) {
        return NextResponse.json(
          { success: false, error: 'User not found' },
          { status: 404 }
        )
      }

      if (me.isBlocked) {
        return NextResponse.json(
          { success: false, error: 'Account is blocked' },
          { status: 403 }
        )
      }

      const body = await req.json()
      const subject = body?.subject?.trim()
      const category = body?.category || 'other'
      const message = body?.message?.trim()

      if (!subject) {
        return NextResponse.json(
          { success: false, error: 'Subject is required' },
          { status: 400 }
        )
      }

      if (!message) {
        return NextResponse.json(
          { success: false, error: 'Message is required' },
          { status: 400 }
        )
      }

      const allowedRoles = ['user', 'doctor', 'hospital_admin', 'lab_admin', 'regional_manager']
      if (!allowedRoles.includes(me.role)) {
        return NextResponse.json(
          { success: false, error: 'This role cannot submit support tickets' },
          { status: 403 }
        )
      }

      const ticket = await prisma.supportTicket.create({
        data: {
          userId: me.id,
          name: me.name || 'Unknown',
          email: me.email || '',
          phone: me.phone || '',
          role: me.role,
          subject,
          category,
          message,
          status: 'new',
        },
      })

      const createdAt = new Date(ticket.createdAt).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      })

      const adminMail = supportTicketAdminTemplate({
        ticketId: ticket.id,
        name: ticket.name,
        email: ticket.email,
        phone: ticket.phone,
        role: ticket.role,
        subject: ticket.subject,
        category: ticket.category,
        message: ticket.message,
        createdAt,
      })

      const tasks = [
        process.env.SUPER_ADMIN_SUPPORT_EMAIL
          ? sendEmail({
              to: process.env.SUPER_ADMIN_SUPPORT_EMAIL,
              subject: adminMail.subject,
              html: adminMail.html,
              text: adminMail.text,
            })
          : Promise.resolve(),
      ]

      if (ticket.email) {
        const userMail = supportTicketUserTemplate({
          name: ticket.name,
          ticketId: ticket.id,
          subject: ticket.subject,
          category: ticket.category,
          status: ticket.status,
        })

        tasks.push(
          sendEmail({
            to: ticket.email,
            subject: userMail.subject,
            html: userMail.html,
            text: userMail.text,
          })
        )
      }

      const mailResults = await Promise.allSettled(tasks)
      console.log('[SUPPORT_MAIL_RESULTS]', mailResults)

      return NextResponse.json({
        success: true,
        message: 'Support request submitted successfully',
        data: ticket,
      })
    } catch (error) {
      console.error('[POST /api/support]', error)
      return apiError(error, 'Failed to submit support request')
    }
  })
}

export async function GET(request) {
  return withAuth(request, async (req, decoded) => {
    try {
      const me = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: {
          id: true,
          role: true,
          isBlocked: true,
        },
      })

      if (!me) {
        return NextResponse.json(
          { success: false, error: 'User not found' },
          { status: 404 }
        )
      }

      if (me.isBlocked) {
        return NextResponse.json(
          { success: false, error: 'Account is blocked' },
          { status: 403 }
        )
      }

      if (me.role !== 'super_admin') {
        return NextResponse.json(
          { success: false, error: 'Forbidden' },
          { status: 403 }
        )
      }

      const { searchParams } = new URL(req.url)
      const status = searchParams.get('status')
      const role = searchParams.get('role')
      const search = searchParams.get('search')

      const where = {}

      if (status && status !== 'all') where.status = status
      if (role && role !== 'all') where.role = role

      if (search) {
        where.OR = [
          { name: { contains: escapeSearch(search), mode: 'insensitive' } },
          { email: { contains: escapeSearch(search), mode: 'insensitive' } },
          { phone: { contains: phoneSearchDigits(search) || escapeSearch(search) } },
          { subject: { contains: escapeSearch(search), mode: 'insensitive' } },
          { message: { contains: escapeSearch(search), mode: 'insensitive' } },
        ]
      }

      const tickets = await prisma.supportTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
      })

      return NextResponse.json({
        success: true,
        data: tickets,
      })
    } catch (error) {
      console.error('[GET /api/support]', error)
      return apiError(error, 'Failed to fetch tickets')
    }
  })
}