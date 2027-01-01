const SITE = 'https://www.medli.in'

export default function robots() {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/user/', '/doctor/', '/hospital-admin/', '/lab-admin/', '/regional/', '/super-admin/', '/auth/', '/payment/'],
    },
    sitemap: `${SITE}/sitemap.xml`,
  }
}
