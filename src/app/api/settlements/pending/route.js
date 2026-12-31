import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'
import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { getRegionScope } from '@/lib/utils/regionScope'
import { maskSensitive } from '@/lib/utils/encryption'
import {
  bookingIdsInOpenSettlements,
  getPayoutBankAccount,
} from '@/lib/services/settlement.service'
import {
  computePayout,
  round2,
  PAYABLE_BOOKING_WHERE,
  PAYOUT_BOOKING_SELECT,
} from '@/lib/utils/payout'

export async function OPTIONS() {
  return handleOptions()
}

function publicBankAccount(account) {
  if (!account) return null
  return {
    id:                 account.id,
    accountHolderName:  account.accountHolderName,
    accountNumber:      maskSensitive(account.accountNumber),
    ifscCode:           account.ifscCode,
    bankName:           account.bankName,
    branchName:         account.branchName,
    accountType:        account.accountType,
    upiId:              account.upiId,
    gstin:              account.gstin,
    isVerified:         account.isVerified,
    verificationMethod: account.verificationMethod,
    verifiedAt:         account.verifiedAt,
  }
}

const ENTITY_SELECT = { id: true, name: true, regionId: true, bankAccountId: true }

/** Every hospital / lab with money waiting, using the settlement formula. */
async function pendingFor(entityType, where, bookings) {
  const idField = entityType === 'lab' ? 'labId' : 'hospitalId'
  const groups = new Map()
  for (const b of bookings) {
    if (!b[idField]) continue
    if (!groups.has(b[idField])) groups.set(b[idField], [])
    groups.get(b[idField]).push(b)
  }
  if (!groups.size) return []

  const entities = await prisma[entityType].findMany({
    where:  { ...where, id: { in: [...groups.keys()] } },
    select: ENTITY_SELECT,
  })

  const rows = await Promise.all(
    entities.map(async (e) => {
      const payout = computePayout(groups.get(e.id))
      if (payout.netSettlementAmount <= 0) return null
      const bank = await getPayoutBankAccount(entityType, e.id, e.bankAccountId)
      return {
        ...e,
        entityId:    e.id,
        entityType,
        bankAccount: publicBankAccount(bank),
        ...payout,
      }
    })
  )
  return rows.filter(Boolean)
}

export async function GET(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)

    const allowedRoles = ['super_admin', 'regional_manager', 'hospital_admin', 'lab_admin']
    if (!allowedRoles.includes(user.role)) {
      return errorResponse('Access denied', 'ACCESS_DENIED', 403)
    }

    const regionId = new URL(request.url).searchParams.get('regionId')
    const scope = await getRegionScope(user)

    let hospitalWhere = {}
    let labWhere = {}
    if (user.role === 'hospital_admin') {
      hospitalWhere = { adminUserId: user.id }
      labWhere = null
    } else if (user.role === 'lab_admin') {
      hospitalWhere = null
      labWhere = { adminUserId: user.id }
    } else if (scope) {
      const regions = regionId ? scope.regionIds.filter((r) => r === regionId) : scope.regionIds
      hospitalWhere = labWhere = { regionId: { in: regions } }
    } else if (regionId) {
      hospitalWhere = labWhere = { regionId }
    }

    // Admins and regional managers only load their own places' bookings.
    const bookingWhere = { ...PAYABLE_BOOKING_WHERE }
    if (user.role === 'hospital_admin' || user.role === 'lab_admin') {
      const isLab = user.role === 'lab_admin'
      const own = await prisma[isLab ? 'lab' : 'hospital'].findFirst({
        where:  { adminUserId: user.id },
        select: { id: true },
      })
      if (!own) return successResponse({ total: 0, totalAmount: 0, hospitals: [], labs: [] })
      bookingWhere[isLab ? 'labId' : 'hospitalId'] = own.id
    } else if (scope) {
      bookingWhere.OR = [
        { hospitalId: { in: scope.hospitalIds } },
        { labId: { in: scope.labIds } },
      ]
    }

    const [rows, taken] = await Promise.all([
      prisma.booking.findMany({ where: bookingWhere, select: PAYOUT_BOOKING_SELECT }),
      bookingIdsInOpenSettlements(),
    ])
    const bookings = rows.filter((b) => !taken.has(b.id))

    const [hospitals, labs] = await Promise.all([
      hospitalWhere ? pendingFor('hospital', hospitalWhere, bookings) : [],
      labWhere ? pendingFor('lab', labWhere, bookings) : [],
    ])

    const all = [...hospitals, ...labs]
    return successResponse({
      total:       all.length,
      totalAmount: round2(all.reduce((s, e) => s + e.netSettlementAmount, 0)),
      hospitals,
      labs,
    })
  } catch (err) {
    console.error('Settlements pending error:', err)
    return apiError(err, 'Failed to fetch pending settlements')
  }
}
