'use client'

import { useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePublicStats } from '@/hooks/usePublicStats'
import { useContact } from '@/hooks/useContact'
import {
  Building2,
  FlaskConical,
  Stethoscope,
  Search,
  Lightbulb,
  Briefcase,
  FileText,
  Mail,
  Lock,
  ScrollText,
  RotateCcw,
  UserX,
  Shield,
  Phone,
  LifeBuoy,
  Heart,
} from 'lucide-react'

const LINKS = {
  Platform: [
    { label: 'Hospitals', href: '/hospitals', Icon: Building2 },
    { label: 'Labs', href: '/labs', Icon: FlaskConical },
    { label: 'Doctors', href: '/doctors', Icon: Stethoscope },
    { label: 'Search', href: '/search', Icon: Search },
  ],
  Company: [
    { label: 'About', href: '/about', Icon: Lightbulb },
    { label: 'Support', href: '/user/support', Icon: LifeBuoy },
  ],
  Legal: [
    { label: 'Privacy Policy', href: '/privacy', Icon: Lock },
    { label: 'Terms of Service', href: '/terms', Icon: ScrollText },
    { label: 'Refund Policy', href: '/refunds', Icon: RotateCcw },
    { label: 'Delete my account', href: '/delete-account', Icon: UserX },
    { label: 'Admin Dashboard Policy', href: '/admin-policy', Icon: Shield },
  ],
}
const STATS = [
  { key: 'patients', label: 'Patients' },
  { key: 'hospitals', label: 'Hospitals' },
  { key: 'labs', label: 'Labs' },
  { key: 'doctors', label: 'Doctors' },
]

export default function Footer() {
  const stats = usePublicStats()
  const contact = useContact()
  const year = new Date().getFullYear()
  const [credHover, setCredHover] = useState(false)

  return (
    <>
      <style>{`
        @keyframes ft-float {
          0%,100% { transform:translateY(0); }
          50% { transform:translateY(-4px); }
        }

        @keyframes ft-heartbeat {
          0%,100% { transform:scale(1); }
          15% { transform:scale(1.25); }
          30% { transform:scale(1); }
          45% { transform:scale(1.18); }
          60% { transform:scale(1); }
        }

        .ft-link {
          display:flex;
          align-items:center;
          gap:8px;
          color:#94a3b8;
          text-decoration:none;
          font-size:13px;
          font-weight:500;
          padding:5px 0;
          transition:all .15s ease;
        }

        .ft-link:hover {
          color:#818cf8;
          transform:translateX(3px);
        }

        @media (max-width:900px) {
          .ft-grid {
            grid-template-columns: 1fr 1fr !important;
          }
        }

        @media (max-width:560px) {
          .ft-grid {
            grid-template-columns: 1fr !important;
          }
        }
      `}</style>

      <footer
        style={{
          background: 'linear-gradient(180deg,#0d0d1a 0%,#080810 100%)',
          color: '#94a3b8',
          borderTop: '1px solid rgba(255,255,255,.06)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: -100,
            left: '20%',
            width: 400,
            height: 400,
            borderRadius: '50%',
            background: 'radial-gradient(circle,rgba(99,102,241,.06) 0%,transparent 70%)',
            filter: 'blur(60px)',
            pointerEvents: 'none',
          }}
        />
        <div
          style={{
            position: 'absolute',
            bottom: -80,
            right: '15%',
            width: 300,
            height: 300,
            borderRadius: '50%',
            background: 'radial-gradient(circle,rgba(139,92,246,.05) 0%,transparent 70%)',
            filter: 'blur(50px)',
            pointerEvents: 'none',
          }}
        />

        <div
          style={{
            maxWidth: 1280,
            margin: '0 auto',
            padding: 'clamp(48px,7vw,80px) clamp(16px,3vw,32px) 0',
            position: 'relative',
            zIndex: 1,
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))',
              gap: 1,
              marginBottom: 56,
              background: 'rgba(255,255,255,.05)',
              borderRadius: 20,
              border: '1px solid rgba(255,255,255,.07)',
              overflow: 'hidden',
            }}
          >
            {STATS.map((s) => (
              <StatItem key={s.key} value={stats ? stats[s.key].toLocaleString('en-IN') : '—'} label={s.label} />
            ))}
          </div>

          <div
            className="ft-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'clamp(220px,30%,320px) repeat(3,1fr)',
              gap: 'clamp(24px,4vw,56px)',
              marginBottom: 56,
              alignItems: 'start',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 18 }}>
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 13,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 4,
                    flexShrink: 0,
                    overflow: 'hidden',
                  }}
                >
                  <Image
                    src="/MEDLI-LOGOICON.png"
                    alt="MEDLI Logo"
                    width={32}
                    height={32}
                    style={{
                      objectFit: 'contain',
                      display: 'block',
                    }}
                  />
                </div>

                <div>
                  <div
                    style={{
                      fontWeight: 900,
                      fontSize: 22,
                      background: 'linear-gradient(135deg,#818cf8,#a78bfa)',
                      WebkitBackgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                      backgroundClip: 'text',
                      letterSpacing: '-0.5px',
                    }}
                  >
                    MEDLI
                  </div>
                  <div
                    style={{
                      fontSize: 9,
                      color: '#94a3b8',
                      letterSpacing: '1.8px',
                      fontWeight: 600,
                    }}
                  >
                    HEALTHCARE PLATFORM
                  </div>
                </div>
              </div>

              <p style={{ fontSize: 13, color: '#94a3b8', lineHeight: 1.85, marginBottom: 22 }}>
                Making quality healthcare accessible to every Indian. Book hospitals, labs &amp;
                doctors — anytime, anywhere.
              </p>

            </div>

            {Object.entries(LINKS).map(([heading, items]) => (
              <div key={heading}>
                <h3
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: '#fff',
                    marginBottom: 16,
                    letterSpacing: '1.5px',
                    textTransform: 'uppercase',
                  }}
                >
                  {heading}
                </h3>

                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {items.map((item) => (
                    <Link key={item.href} href={item.href} className="ft-link">
                      <item.Icon size={14} strokeWidth={2.2} style={{ flexShrink: 0 }} />
                      {item.label}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div
            style={{
              borderTop: '1px solid rgba(255,255,255,.06)',
              paddingTop: 24,
              paddingBottom: 20,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 20px', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: '#94a3b8', fontWeight: 500 }}>
                © {year} Sectirmeld — MEDLI Healthcare Platform
              </span>

              <span
                style={{
                  fontSize: 10,
                  background: 'rgba(99,102,241,.08)',
                  border: '1px solid rgba(99,102,241,.12)',
                  borderRadius: 100,
                  padding: '2px 8px',
                  fontWeight: 600,
                  color: '#a5b4fc',
                }}
              >
                v2.0
              </span>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', alignItems: 'center' }}>
              {contact.phone && <ContactItem Icon={Phone} text={contact.phone} href={`tel:${contact.phone.replace(/[^+\d]/g, '')}`} />}
              <ContactItem Icon={Mail} text={contact.email} href={`mailto:${contact.email}`} />
              {process.env.NEXT_PUBLIC_GSTIN && (
                <span style={{ fontSize: 11, color: '#94a3b8' }}>GSTIN: {process.env.NEXT_PUBLIC_GSTIN}</span>
              )}
            </div>
          </div>

          {/* ✅ NEW — Designed & Developed credit (centered, bottom) */}
          <div
            style={{
              borderTop: '1px solid rgba(255,255,255,.04)',
              padding: '18px 0 28px',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <a
              href="https://www.ramakalpasolutions.in/"
              target="_blank"
              rel="noopener noreferrer"
              onMouseEnter={() => setCredHover(true)}
              onMouseLeave={() => setCredHover(false)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 18px',
                borderRadius: 100,
                background: credHover
                  ? 'linear-gradient(135deg,rgba(99,102,241,.12),rgba(139,92,246,.10))'
                  : 'rgba(255,255,255,.03)',
                border: `1px solid ${credHover ? 'rgba(99,102,241,.30)' : 'rgba(255,255,255,.06)'}`,
                textDecoration: 'none',
                fontSize: 12,
                fontWeight: 500,
                color: credHover ? '#a5b4fc' : '#94a3b8',
                transition: 'all .25s ease',
                transform: credHover ? 'translateY(-1px)' : 'translateY(0)',
                boxShadow: credHover ? '0 6px 18px rgba(99,102,241,.18)' : 'none',
              }}
            >
              <span>Designed &amp; Developed</span>
              <span>by</span>
              <span
                style={{
                  fontWeight: 700,
                  background: 'linear-gradient(135deg,#818cf8,#a78bfa)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                  backgroundClip: 'text',
                  letterSpacing: '0.2px',
                }}
              >
                Ramakalpa Solutions
              </span>
            </a>
          </div>
        </div>
      </footer>
    </>
  )
}

function StatItem({ value, label }) {
  const [h, setH] = useState(false)

  return (
    <div
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        padding: 'clamp(16px,3vw,24px)',
        textAlign: 'center',
        borderRight: '1px solid rgba(255,255,255,.05)',
        background: h ? 'rgba(99,102,241,.06)' : 'transparent',
        transition: 'background .2s ease',
        cursor: 'default',
      }}
    >
      <div
        style={{
          fontSize: 'clamp(20px,3vw,28px)',
          fontWeight: 800,
          background: 'linear-gradient(135deg,#818cf8,#a78bfa)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          backgroundClip: 'text',
          letterSpacing: '-0.5px',
          marginBottom: 4,
          transform: h ? 'scale(1.05)' : 'scale(1)',
          transition: 'transform .2s ease',
          display: 'block',
        }}
      >
        {value}
      </div>

      <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600, letterSpacing: '0.3px' }}>
        {label}
      </div>
    </div>
  )
}

function ContactItem({ Icon, text, href }) {
  const [h, setH] = useState(false)

  return (
    <a
      href={href}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        fontSize: 12,
        color: h ? '#a5b4fc' : '#94a3b8',
        display: 'flex',
        alignItems: 'center',
        gap: 5,
        transition: 'color .15s ease',
        textDecoration: 'none',
      }}
    >
      <Icon size={13} strokeWidth={2.2} />
      {text}
    </a>
  )
}