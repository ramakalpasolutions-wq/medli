// src/lib/services/settlement.service.js

import prisma from '../prisma.js'
import { decrypt } from '../utils/encryption.js'
import { generateSettlementNumber } from '../utils/helpers.js'
import { emailQueue } from '../queues/setup.js'
import { HttpError } from '../utils/httpError.js'
import {
  computePayout,
  PAYABLE_BOOKING_WHERE,
  PAYOUT_BOOKING_SELECT,
  OPEN_SETTLEMENT_STATUSES,
} from '../utils/payout.js'

// ─── Which bookings are owed, and how much ───────────────────────────────────

/** Bookings already inside a started, not yet finished settlement. */
export async function bookingIdsInOpenSettlements(entity = null) {
  const open = await prisma.settlement.findMany({
    where:  { status: { in: OPEN_SETTLEMENT_STATUSES }, ...(entity || {}) },
    select: { bookingIds: true },
  })
  return new Set(open.flatMap((s) => s.bookingIds || []))
}

export async function calculateSettlement({
  entityType,
  entityId,
  periodFrom,
  periodTo
}) {
  if (!['hospital', 'lab'].includes(entityType)) {
    throw new HttpError(400, 'entityType must be hospital or lab')
  }

  const where = {
    ...PAYABLE_BOOKING_WHERE,
    ...(entityType === 'hospital' ? { hospitalId: entityId } : { labId: entityId }),
  }

  if (periodFrom || periodTo) {
    where.startTime = {}
    if (periodFrom) where.startTime.gte = new Date(periodFrom)
    if (periodTo)   where.startTime.lte = new Date(periodTo)
  }

  const [rows, taken] = await Promise.all([
    prisma.booking.findMany({ where, select: PAYOUT_BOOKING_SELECT }),
    bookingIdsInOpenSettlements({ entityType, entityId }),
  ])
  const bookings = rows.filter((b) => !taken.has(b.id))

  return { ...computePayout(bookings), bookingIds: bookings.map((b) => b.id) }
}

/** The account payouts go to: the linked one, else the primary one on file. */
export async function getPayoutBankAccount(entityType, entityId, bankAccountId) {
  if (bankAccountId) {
    const linked = await prisma.bankAccount.findUnique({ where: { id: bankAccountId } })
    if (linked) return linked
  }
  return prisma.bankAccount.findFirst({
    where: { entityType, entityId, isPrimary: true, isActive: true },
  })
}

/** What the super admin types into the bank to pay this settlement. */
export async function getTransferInstructions(settlement) {
  const bank = settlement.bankAccountId
    ? await prisma.bankAccount.findUnique({ where: { id: settlement.bankAccountId } })
    : null

  // The account number frozen into the settlement wins over later edits.
  const stored = settlement.beneficiaryAccount || bank?.accountNumber || ''
  let accountNumber = stored
  try {
    accountNumber = decrypt(stored) || stored
  } catch {
    // Older rows may hold a plain number.
  }

  return {
    amount:          settlement.netSettlementAmount,
    beneficiaryName: settlement.beneficiaryName || bank?.accountHolderName || null,
    accountNumber,
    ifscCode:        settlement.beneficiaryIFSC || bank?.ifscCode || null,
    bankName:        settlement.bankName || bank?.bankName || null,
    accountType:     bank?.accountType || null,
    upiId:           bank?.upiId || null,
    referenceNote:   settlement.settlementNumber,
    note: `Transfer ₹${settlement.netSettlementAmount} to ${settlement.entityName || 'the account below'}. Use reference: ${settlement.settlementNumber}`,
  }
}

// ─── Step 1: Initiate settlement (creates record + shows bank details) ────────

export async function initiateSettlement({
  entityType,
  entityId,
  periodFrom,
  periodTo,
  initiatedBy,
  notes
}) {
  const calc = await calculateSettlement({
    entityType,
    entityId,
    periodFrom,
    periodTo
  })

  if (calc.totalBookings === 0) {
    throw new HttpError(409, 'Nothing to pay: no completed, paid bookings are waiting. They may already be in a started settlement.')
  }
  if (calc.netSettlementAmount <= 0) {
    throw new HttpError(409, 'Nothing to pay: the net amount is ₹0')
  }

  const entity = await prisma[entityType].findUnique({
    where:  { id: entityId },
    select: { name: true, bankAccountId: true },
  })
  if (!entity) throw new HttpError(404, `${entityType === 'lab' ? 'Lab' : 'Hospital'} not found`)

  const entityName  = entity.name
  const bankAccount = await getPayoutBankAccount(entityType, entityId, entity.bankAccountId)

  if (!bankAccount) {
    throw new HttpError(400, 'No bank account found for this entity')
  }
  if (!bankAccount.isVerified) {
    throw new HttpError(400, 'Bank account must be verified before initiating settlement')
  }

  const settlementNumber = generateSettlementNumber()

  const settlement = await prisma.settlement.create({
    data: {
      settlementNumber,
      entityType,
      entityId,
      entityName,
      periodFrom:         periodFrom ? new Date(periodFrom) : null,
      periodTo:           periodTo ? new Date(periodTo) : null,
      totalBookings:      calc.totalBookings,
      grossAmount:        calc.grossAmount,
      platformFee:        calc.platformFee,
      gst:                calc.gst,
      couponAbsorbed:     calc.couponAbsorbed,
      refundsDeducted:    calc.refundsDeducted,
      netSettlementAmount:calc.netSettlementAmount,
      bankAccountId:      bankAccount.id,
      beneficiaryName:    bankAccount.accountHolderName,
      beneficiaryAccount: bankAccount.accountNumber,
      beneficiaryIFSC:    bankAccount.ifscCode,
      bankName:           bankAccount.bankName,
      // Status = processing means "awaiting admin manual transfer"
      status:             'processing',
      initiatedBy,
      notes,
      bookingIds:         calc.bookingIds
    }
  })

  // Two "Start" clicks at the same moment: the earlier one keeps the
  // bookings, the later one is withdrawn.
  const clash = await prisma.settlement.findFirst({
    where: {
      id:         { lt: settlement.id },
      entityType,
      entityId,
      status:     { in: OPEN_SETTLEMENT_STATUSES },
      bookingIds: { hasSome: calc.bookingIds },
    },
    select: { settlementNumber: true },
  })
  if (clash) {
    await prisma.settlement.delete({ where: { id: settlement.id } })
    throw new HttpError(409, `These bookings are already in settlement ${clash.settlementNumber}`)
  }

  return { settlement, transferInstructions: await getTransferInstructions(settlement) }
}

/** Used by the background "settle everyone" job. */
export async function processSettlement(args) {
  const { settlement } = await initiateSettlement(args)
  return settlement
}

// ─── Step 2: Admin confirms with UTR after manual bank transfer ───────────────

export async function confirmSettlement({
  settlementId,
  utrNumber,
  transferMode,
  confirmedBy
}) {
  const settlement = await prisma.settlement.findUnique({
    where: { id: settlementId }
  })

  if (!settlement) throw new HttpError(404, 'Settlement not found')

  if (settlement.status === 'completed') throw new HttpError(409, 'Settlement is already completed')
  if (settlement.status === 'failed') throw new HttpError(409, 'Cannot confirm a failed or cancelled settlement')
  if (!utrNumber || !utrNumber.trim()) throw new HttpError(400, 'UTR number is required to confirm settlement')

  const utr = utrNumber.trim().toUpperCase()
  const ids = settlement.bookingIds || []

  const [sameUtr, alreadyPaid] = await Promise.all([
    prisma.settlement.findFirst({
      where:  { utrNumber: utr, status: 'completed', id: { not: settlementId } },
      select: { settlementNumber: true },
    }),
    ids.length
      ? prisma.booking.count({ where: { id: { in: ids }, isSettled: true, settlementId: { not: settlementId } } })
      : 0,
  ])
  if (sameUtr) {
    throw new HttpError(409, `This UTR is already recorded on settlement ${sameUtr.settlementNumber}. Check the number.`)
  }
  if (alreadyPaid) {
    throw new HttpError(409, `${alreadyPaid} booking${alreadyPaid === 1 ? ' in this settlement was' : 's in this settlement were'} already paid out. Cancel it and start a new one.`)
  }

  // Only one confirm can win, even if two arrive together.
  const claimed = await prisma.settlement.updateMany({
    where: { id: settlementId, status: { in: OPEN_SETTLEMENT_STATUSES } },
    data: {
      status:        'completed',
      utrNumber:     utr,
      transferMode:  transferMode || 'NEFT',
      transferredAt: new Date(),
      confirmedBy
    }
  })
  if (claimed.count !== 1) throw new HttpError(409, 'This settlement was just changed. Refresh and try again.')

  if (ids.length) {
    await prisma.booking.updateMany({
      where: { id: { in: ids } },
      data:  { isSettled: true, settlementId }
    })
  }

  const updated = await prisma.settlement.findUnique({ where: { id: settlementId } })

  // Tell the hospital / lab. A queue problem must not undo the payout.
  try {
    const entity = await prisma[settlement.entityType === 'lab' ? 'lab' : 'hospital'].findUnique({
      where:  { id: settlement.entityId },
      select: { contactEmail: true, adminUserId: true },
    })
    const admin = entity?.adminUserId
      ? await prisma.user.findUnique({ where: { id: entity.adminUserId }, select: { email: true } })
      : null
    const to = admin?.email || entity?.contactEmail
    if (to) {
      await emailQueue.add('settlement_done', {
        to,
        entityName:       settlement.entityName,
        settlementNumber: settlement.settlementNumber,
        amount:           settlement.netSettlementAmount,
        utrNumber:        utr,
        entityId:         settlement.entityId,
        entityType:       settlement.entityType,
        transferMode:     transferMode || 'NEFT'
      })
    }
  } catch (error) {
    console.error('[Settlement] Email queue failed:', error?.message)
  }

  return updated
}

// ─── Cancel a processing settlement ──────────────────────────────────────────

export async function cancelSettlement({ settlementId, reason, cancelledBy }) {
  const settlement = await prisma.settlement.findUnique({
    where: { id: settlementId }
  })

  if (!settlement) throw new HttpError(404, 'Settlement not found')

  if (!OPEN_SETTLEMENT_STATUSES.includes(settlement.status)) {
    throw new HttpError(409, `Cannot cancel a settlement that is already ${settlement.status}`)
  }

  return await prisma.settlement.update({
    where: { id: settlementId },
    data: {
      status:        'failed',
      failureReason: reason || `Cancelled by admin`
    }
  })
}