import { apiError } from '@/lib/utils/apiError'
import { getSetting } from '@/lib/utils/platformSettings'
import { successResponse, handleOptions } from '@/lib/utils/apiResponse'

export const dynamic = 'force-dynamic'

export function OPTIONS() {
  return handleOptions()
}

// The sample number from the first setup. Showing it would send people nowhere.
const isSampleNumber = (phone) => /^(91)?90{9}$/.test(String(phone || '').replace(/\D/g, ''))

/** Public: the support email and phone from Super Admin → Settings → Branding. */
export async function GET() {
  try {
    const { supportEmail, supportPhone } = await getSetting('branding')
    const response = successResponse({
      email: supportEmail || 'support@medli.in',
      phone: isSampleNumber(supportPhone) ? null : supportPhone || null,
    })
    response.headers.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600')
    return response
  } catch (error) {
    console.error('[GET /api/public/contact]', error?.message)
    return apiError(error, 'Could not load the contact details')
  }
}
