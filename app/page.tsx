import { AppHeader, SiteFooter } from '@/components/app-header'
import { VisitAnalysis } from '@/components/visit-analysis'
import { loadVisitDataset } from '@/lib/data-loader'

function formatDotRange(start: string, end: string) {
  return `${start.replaceAll('-', '.')} – ${end.replaceAll('-', '.')}`
}

export default function HomePage() {
  const dataset = loadVisitDataset()
  const { dateRange } = dataset.manifest

  return (
    <>
      <AppHeader />
      <main className="page-shell main-page">
        <section className="page-intro" aria-labelledby="page-title">
          <p className="eyebrow"><span className="eyebrow-line" /> 올림픽공원 공공데이터 탐색</p>
          <div className="intro-row">
            <div>
              <h1 id="page-title">내 강좌 시간의 공연·주차 기록</h1>
              <p className="intro-copy">날짜와 강좌를 선택하면 같은 시간대의 공연 기록과 P5 주차 등록 기록을 함께 보여드립니다.</p>
            </div>
            <div className="scope-note" aria-label="자료 기준 범위">
              <span className="scope-label">자료 범위</span>
              <strong>{formatDotRange(dateRange.start, dateRange.end)}</strong>
              <span>
                {dataset.mode === 'processed'
                  ? `검증된 공공데이터 (${dataset.manifest.dataVersion})`
                  : 'PRD 기재 사례 미리보기'}
              </span>
            </div>
          </div>
        </section>
        <VisitAnalysis dataset={dataset} />
      </main>
      <SiteFooter />
    </>
  )
}
