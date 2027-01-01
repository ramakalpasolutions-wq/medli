import { prisma } from '@/lib/prisma'

const SITE = 'https://www.medli.in'

export const dynamic = 'force-dynamic'

export default async function sitemap() {
  const pages = ['', '/hospitals', '/labs', '/doctors', '/about', '/privacy', '/terms', '/refunds', '/delete-account']
  const select = { id: true, updatedAt: true }

  let places = []
  try {
    const [hospitals, labs, doctors] = await Promise.all([
      prisma.hospital.findMany({ where: { isActive: true, isApproved: true }, select }),
      prisma.lab.findMany({ where: { isActive: true, isApproved: true }, select }),
      prisma.doctor.findMany({ where: { isActive: true, isVerified: true }, select }),
    ])
    places = [['hospitals', hospitals], ['labs', labs], ['doctors', doctors]].flatMap(([path, rows]) =>
      rows.map((row) => ({ url: `${SITE}/${path}/${row.id}`, lastModified: row.updatedAt }))
    )
  } catch (error) {
    console.error('[sitemap]', error?.message)
  }

  return [...pages.map((path) => ({ url: SITE + path })), ...places]
}
