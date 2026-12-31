import './globals.css'
import './tailwind.theme.css'
import { Inter } from 'next/font/google'
import { SWRConfig } from 'swr'
import { AuthProvider } from '@/context/AuthContext'
import { ToastProvider } from '@/context/ToastContext'
import { GoogleAnalytics } from "@next/third-parties/google";

// Served from our own site, so the page never waits for Google Fonts.
const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' })

// No maximum-scale: people with low vision need to be able to zoom.
export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#6366f1',
}

export const metadata = {
  title: 'MEDLI – Healthcare Platform',
  description: 'Book hospital appointments, lab tests and online consultations',
  keywords: 'hospital booking, lab tests, doctor consultation, healthcare India',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={inter.variable}>
      <body
        style={{
          margin: 0,
          padding: 0,
          fontFamily:
            "var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
          backgroundColor: '#f8fafc',
          color: '#0f172a',
          WebkitFontSmoothing: 'antialiased',
          MozOsxFontSmoothing: 'grayscale',
          lineHeight: 1.5,
          minHeight: '100vh',
          overflowX: 'hidden',
        }}
      >
        <SWRConfig
          value={{
            revalidateOnFocus: false,
            dedupingInterval: 10000,
            errorRetryCount: 3,
          }}
        >
          <AuthProvider>
            <ToastProvider>
              {children}
            </ToastProvider>
          </AuthProvider>
        </SWRConfig>
      </body>

      {/* Google Analytics */}
      <GoogleAnalytics gaId="G-T72E5QT479" />
    </html>
  )
}