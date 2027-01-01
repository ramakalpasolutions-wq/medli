import { apiError } from '@/lib/utils/apiError'
import { prisma }         from '@/lib/prisma'
import { verifyAuth }     from '@/lib/middleware/auth.middleware'
import { checkRole }      from '@/lib/middleware/rbac.middleware'
import { logAdminAction } from '@/lib/middleware/audit.middleware'
import { deletePatientAccount } from '@/lib/services/account.service'
import { canViewUser }    from '@/lib/utils/entityAccess'
import { hasPhoneProof, clearOtpProof } from '@/lib/utils/otpProof'
import {
  sanitizeInput,
  sanitizePhone,
  validatePhone,
  validateEmail,
} from '@/lib/utils/validators'
import {
  successResponse,
  errorResponse,
  handleOptions,
} from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

const ROLES = ['user', 'doctor', 'hospital_admin', 'lab_admin', 'regional_manager', 'super_admin']

/* ─────────────────────────────────────────────────────────────────────────
   GET /api/users/[id] — Get single user
───────────────────────────────────────────────────────────────────────── */
export async function GET(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      const { id } = await params

      if (!(await canViewUser(user, id))) {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
      }

      const found = await prisma.user.findUnique({
        where: { id },
        select: {
          id: true, name: true, email: true, phone: true,
          role: true, isVerified: true, isBlocked: true,
          avatar: true, wallet: true, familyMembers: true,
          createdAt: true, updatedAt: true,
        },
      })

      if (!found) return errorResponse('User not found', 404)
      return successResponse(found)

    } catch (error) {
      console.error('[GET /api/users/[id]]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}

/* ─────────────────────────────────────────────────────────────────────────
   PUT /api/users/[id] — Update user
───────────────────────────────────────────────────────────────────────── */
export async function PUT(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      const { id } = await params

      if (user.userId !== id && user.role !== 'super_admin') {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
      }

      const current = await prisma.user.findUnique({
        where:  { id },
        select: { id: true, phone: true, email: true, role: true },
      })
      if (!current) return errorResponse('User not found', 'NOT_FOUND', 404)

      const body = await request.json()
      const updateData = {}

      if (body.name !== undefined) {
        const name = sanitizeInput(body.name || '').trim()
        if (!name) return errorResponse('Name is required', 400)
        if (name.length > 100) return errorResponse('Name must be 100 characters or fewer', 'VALIDATION_ERROR', 400)
        updateData.name = name
      }

      if (body.email !== undefined) {
        const email = sanitizeInput(body.email || '').trim().toLowerCase()

        if (email) {
          if (!validateEmail(email)) return errorResponse('Enter a valid email address', 'VALIDATION_ERROR', 400)
          const existing = await prisma.user.findFirst({
            where: { email, NOT: { id } },
            select: { id: true },
          })

          if (existing) {
            return errorResponse('Email already exists', 409)
          }
          updateData.email = email
        } else {
          updateData.email = null
        }
      }

      if (body.phone !== undefined) {
        const phone = sanitizePhone(body.phone)
        const changed = phone !== (current.phone || '')
        if (phone) {
          if (!validatePhone(phone)) {
            return errorResponse('Enter a valid 10-digit phone number', 'VALIDATION_ERROR', 400)
          }
          // The phone number is the login. Its owner proves the new one with
          // an OTP (/api/auth/otp/verify, purpose "verify_only").
          if (changed && user.role !== 'super_admin' && !(await hasPhoneProof(phone))) {
            return errorResponse(
              'Verify the new phone number with an OTP before changing it',
              'OTP_REQUIRED',
              400
            )
          }
          const existing = await prisma.user.findFirst({
            where: { phone, NOT: { id } },
            select: { id: true },
          })
          if (existing) {
            return errorResponse('Phone already exists', 409)
          }
          updateData.phone = phone
        } else if (changed) {
          return errorResponse('Phone number cannot be removed: it is used to log in', 'VALIDATION_ERROR', 400)
        }
      }

      if (body.avatar !== undefined) updateData.avatar = body.avatar

      // Only super_admin can change role
      if (body.role !== undefined && user.role === 'super_admin') {
        if (!ROLES.includes(body.role)) return errorResponse('Invalid role', 'VALIDATION_ERROR', 400)
        if (user.userId === id && body.role !== current.role) {
          return errorResponse('You cannot change your own role', 'VALIDATION_ERROR', 400)
        }
        updateData.role = body.role
      }

      const updated = await prisma.user.update({
        where: { id },
        data:  updateData,
        select: {
          id: true, name: true, phone: true, email: true,
          role: true, isVerified: true, isBlocked: true,
          avatar: true, wallet: true, familyMembers: true,
          createdAt: true, updatedAt: true,
        },
      })

      if (updateData.phone && updateData.phone !== current.phone) {
        await clearOtpProof({ phone: updateData.phone })
      }
      if (user.userId !== id) {
        logAdminAction(request, user, 'USER_UPDATED', 'User', id, { fields: Object.keys(updateData) })
          .catch((e) => console.warn('[audit]', e?.message))
      }

      return successResponse(updated, 'User updated successfully')

    } catch (error) {
      console.error('[PUT /api/users/[id]]', error)
      if (error.code === 'P2002') {
        return errorResponse('Duplicate field — email or phone already in use', 409)
      }
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}

/* ─────────────────────────────────────────────────────────────────────────
   DELETE /api/users/[id] — Delete user (super_admin only)
───────────────────────────────────────────────────────────────────────── */
export async function DELETE(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      const { id } = await params

      // Patients may delete their own account.
      if (user.userId === id && user.role === 'user') {
        const body = await request.json().catch(() => ({}))
        if (body?.confirm !== 'DELETE') {
          return errorResponse('Type DELETE to confirm', 'CONFIRM_REQUIRED', 400)
        }
        await deletePatientAccount(id)
        return successResponse({ id }, 'Your account has been deleted')
      }

      checkRole(user, 'super_admin')

      if (user.userId === id) {
        return errorResponse('Cannot delete your own account', 400)
      }

      const existing = await prisma.user.findUnique({
        where:  { id },
        select: { id: true, name: true, role: true },
      })

      if (!existing) {
        return errorResponse('User not found', 404)
      }

      // Unlink from hospital/lab before deleting
      if (existing.role === 'hospital_admin') {
        await prisma.hospital.updateMany({
          where: { adminUserId: id },
          data:  { adminUserId: null },
        }).catch(() => {})
      }
      if (existing.role === 'lab_admin') {
        await prisma.lab.updateMany({
          where: { adminUserId: id },
          data:  { adminUserId: null },
        }).catch(() => {})
      }

      if (existing.role === 'doctor') {
        await prisma.doctor.updateMany({ where: { userId: id }, data: { userId: null } })
      }
      if (existing.role === 'regional_manager') {
        await prisma.region.updateMany({ where: { managerId: id }, data: { managerId: null } })
      }

      await prisma.user.delete({ where: { id } })

      logAdminAction(
        request,
        user,
        'USER_DELETED',
        'User',
        id,
        { deletedName: existing.name, deletedRole: existing.role }
      ).catch((e) => console.warn('[audit]', e?.message))

      return successResponse({ id }, 'User deleted successfully')

    } catch (error) {
      console.error('[DELETE /api/users/[id]]', error)
      return apiError(error, 'Failed to delete user')
    }
  })
}