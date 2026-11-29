'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowUpRight, CircleDot, ParkingSquare, ScrollText } from 'lucide-react'

const navigation = [
  { href: '/', label: '방문 분석', icon: CircleDot },
  { href: '/parking', label: '주차 기록', icon: ParkingSquare },
  { href: '/about-data', label: '데이터 출처', icon: ScrollText },
]

export function AppHeader() {
  const pathname = usePathname()

  return (
    <>
      <header className="site-header">
        <div className="header-inner page-shell">
          <Link className="brand" href="/" aria-label="공연의 그림자, 방문 분석으로 이동">
            <span className="brand-mark" aria-hidden="true">
              <span />
              <i />
              <b />
            </span>
            <span className="brand-name">공연의 그림자</span>
          </Link>
          <nav className="primary-nav" aria-label="주요 메뉴">
            {navigation.map(({ href, label, icon: Icon }) => {
              const active = pathname === href
              return (
                <Link
                  key={href}
                  className={`nav-link${active ? ' is-active' : ''}`}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              )
            })}
          </nav>
        </div>
      </header>
      <div className="notice-strip" role="note">
        <div className="page-shell notice-inner">
          <span className="notice-dot" aria-hidden="true" />
          <span>과거 공공데이터 기반 시제품 · 현재 주차 상태를 나타내지 않습니다.</span>
          <span className="notice-place">올림픽공원 · 올림픽스포츠센터 · P5</span>
        </div>
      </div>
    </>
  )
}

export function SiteFooter() {
  return (
    <footer className="site-footer page-shell">
      <div>
        <span className="footer-brand">공연의 그림자</span>
        <p>공연과 생활체육이 함께하는 시간, 공공데이터로 살펴봅니다.</p>
      </div>
      <Link href="/about-data" className="footer-link">
        데이터 해석 기준 <ArrowUpRight aria-hidden="true" />
      </Link>
    </footer>
  )
}
