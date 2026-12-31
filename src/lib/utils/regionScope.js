// src/lib/utils/regionScope.js
//
// A regional manager works only with the hospitals and labs of the regions
// assigned to them. No region assigned = nothing to see.

import { prisma } from '../prisma.js'

/** null for everyone except regional managers (no region limit applies). */
export async function getRegionScope(user) {
  if (user?.role !== 'regional_manager') return null

  const regions = await prisma.region.findMany({
    where:  { managerId: user.userId || user.id, isActive: true },
    select: { id: true },
  })
  const regionIds = regions.map((r) => r.id)
  if (!regionIds.length) return { regionIds, hospitalIds: [], labIds: [] }

  const where = { regionId: { in: regionIds } }
  const [hospitals, labs] = await Promise.all([
    prisma.hospital.findMany({ where, select: { id: true } }),
    prisma.lab.findMany({ where, select: { id: true } }),
  ])
  return {
    regionIds,
    hospitalIds: hospitals.map((h) => h.id),
    labIds:      labs.map((l) => l.id),
  }
}

/** Limits a booking query to the region. */
export const bookingsInScope = (scope) => ({
  OR: [
    { hospitalId: { in: scope.hospitalIds } },
    { labId:      { in: scope.labIds } },
  ],
})

/** Limits a settlement / invoice query (entityType + entityId) to the region. */
export const entitiesInScope = (scope) => ({
  OR: [
    { entityType: 'hospital', entityId: { in: scope.hospitalIds } },
    { entityType: 'lab',      entityId: { in: scope.labIds } },
  ],
})

export const isInScope = (scope, { hospitalId, labId, entityType, entityId } = {}) =>
  !scope ||
  (!!hospitalId && scope.hospitalIds.includes(hospitalId)) ||
  (!!labId && scope.labIds.includes(labId)) ||
  (entityType === 'hospital' && scope.hospitalIds.includes(entityId)) ||
  (entityType === 'lab' && scope.labIds.includes(entityId))
