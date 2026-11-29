import { ArrowUpRight, Check, CircleHelp, Clock3, Database, ExternalLink, Info, RefreshCcw, ShieldAlert } from 'lucide-react'
import { AppHeader, SiteFooter } from '@/components/app-header'
import { loadVisitDataset } from '@/lib/data-loader'
import { officialLinks } from '@/lib/fixture-data'

const caveats = [
  ['실제 방문·출석 인원', '강좌 정원과 관람객 수를 실제 방문자나 강좌 출석 인원으로 해석할 수 없습니다.'],
  ['인과관계·피해', '공연 기록과 주차 상태가 함께 나타나도 강좌 이용자의 실제 피해나 인과관계는 확인할 수 없습니다.'],
  ['공연 시작 시각', '공연 시간대 기록 시각은 실제 공연 시작 시각이 아니며, 시간대 결합 구간 [정시, 정시+1시간)으로만 비교합니다.'],
  ['주차 상태 지속시간', '등록된 주차 상태는 해당 시각의 점 기록이며 다음 기록까지 이어지지 않습니다.'],
  ['차량·날씨 값', '데이터셋 이름에 차량·날씨가 포함되어도 실제 응답 필드에 해당 값이 없어 화면에 표시하지 않습니다.'],
  ['강좌 운영 여부', '강좌정보는 공개된 예정 일정이며 당일 실제 운영·휴강·공휴일 여부를 확인하지 않습니다.'],
]

export default function AboutDataPage() {
  const dataset = loadVisitDataset()
  const { manifest, qualityReport } = dataset
  const isProcessed = dataset.mode === 'processed'

  return (
    <>
      <AppHeader />
      <main className="page-shell secondary-page data-page">
        <section className="secondary-intro" aria-labelledby="data-title">
          <p className="eyebrow"><span className="eyebrow-line" /> 자료 설명</p>
          <h1 id="data-title">데이터와 해석 기준</h1>
          <p>어떤 기록을 비교하는지, 그 기록으로 어디까지 말할 수 있는지 설명합니다.</p>
        </section>
        <p className="data-lede">
          {isProcessed ? (
            <>
              <strong>검증된 공공데이터 전처리 스냅샷({manifest.dataVersion})을 사용 중입니다.</strong>{' '}
              처리 시각: {manifest.processedAt ?? '미기록'} · 조회 범위: {manifest.dateRange.start} ~ {manifest.dateRange.end}.
            </>
          ) : (
            <>
              <strong>현재 화면은 원본 파일 미연결 상태의 PRD 사례 미리보기입니다.</strong>{' '}
              원본 JSON·CSV를 <code>data/raw/</code>에 배치하고 전처리를 실행하면 전체 검증 데이터로 자동 전환됩니다.
            </>
          )}
        </p>

        <section className="surface data-section" aria-labelledby="data-connection-title">
          <div className="data-section-heading">
            <span className="data-section-number">01</span>
            <div>
              <h2 id="data-connection-title">서비스가 연결하는 정보</h2>
              <p>
                {isProcessed
                  ? '전처리 검증을 통과한 공공데이터 산출물을 기준으로 날짜·강좌·주차·공연 기록을 결합합니다.'
                  : '현재 미리보기에는 아래 네 데이터셋의 설명과 PRD 기재 사례 일부만 반영했습니다.'}
              </p>
            </div>
          </div>
          <ul className="method-list">
            <li><Database aria-hidden="true" /><span>날짜·강좌를 기준으로 공개 강좌정보의 예정 시간과 같은 시간대의 공연 시간대 기록, 주차 등록 기록을 비교합니다.</span></li>
            <li><Info aria-hidden="true" /><span>관람객 수는 기록의 원본 필드로 표시합니다. 여러 시간대에 같은 값이 있어도 합산하거나 개별 공연별 인원으로 나누지 않습니다.</span></li>
          </ul>
        </section>

        <section className="surface data-section" aria-labelledby="sources-title">
          <div className="data-section-heading">
            <span className="data-section-number">02</span>
            <div>
              <h2 id="sources-title">데이터셋별 출처와 수록 범위</h2>
              <p>
                {isProcessed
                  ? '전처리 manifest 기준 원본 건수·가공 건수·수록 기간·상충/누락 현황입니다.'
                  : '원본 건수는 PRD 기재 현황이며, 현재 로드된 건수는 미리보기 사례 건수입니다.'}
              </p>
            </div>
          </div>
          <div className="source-list">
            {manifest.datasets.map((source) => (
              <div className="source-row" key={source.datasetId}>
                <div>
                  <strong>{source.name}</strong>
                  <p>
                    {source.note}
                    {source.dateRange.start && source.dateRange.end
                      ? ` · 수록 기간 ${source.dateRange.start}~${source.dateRange.end}`
                      : ''}
                    {source.conflictCount > 0 ? ` · 상충 조합 ${source.conflictCount}건` : ''}
                    {source.missingCount > 0 ? ` · 누락 시간 ${source.missingCount}건` : ''}
                  </p>
                </div>
                <span className="source-count">
                  {isProcessed
                    ? `${source.processedCount.toLocaleString('ko-KR')}건`
                    : `${source.rawCount.toLocaleString('ko-KR')}건 (미리보기 ${source.processedCount}건)`}
                </span>
                <a className="source-link" href={source.sourceUrl} target="_blank" rel="noreferrer" aria-label={`${source.name} 공공데이터포털 원문 (새 창에서 열림)`}>
                  공공데이터포털 출처 보기 <ExternalLink aria-hidden="true" />
                </a>
              </div>
            ))}
          </div>
          {qualityReport && (
            <p className="refresh-note" style={{ marginTop: 13 }}>
              품질 리포트 요약: 원본 합계 {qualityReport.totalRawRecords.toLocaleString('ko-KR')}건 · 공연명 기록 {qualityReport.eventHours.recordedName.toLocaleString('ko-KR')}건 · 공란 {qualityReport.eventHours.emptyName.toLocaleString('ko-KR')}건 · P5 {qualityReport.parking.p5Total}건(만차 {qualityReport.parking.p5Full} / 혼잡 {qualityReport.parking.p5Crowded} / 원활 {qualityReport.parking.p5Clear}) · 상충 조합 {qualityReport.parking.conflictCombinations}개.
            </p>
          )}
        </section>

        <section className="surface data-section" aria-labelledby="time-criteria-title">
          <div className="data-section-heading">
            <span className="data-section-number">03</span>
            <div>
              <h2 id="time-criteria-title">시간 구간과 판정 기준</h2>
              <p>모든 시각 비교는 한국 표준시(Asia/Seoul) 기준이며 시간 구간은 끝 시각을 포함하지 않습니다.</p>
            </div>
          </div>
          <ul className="method-list">
            <li><Clock3 aria-hidden="true" /><span><strong>접근 검토 구간:</strong> 강좌 시작 30분 전부터 시작 시각 직전까지, <code>[시작−30분, 시작)</code> 입니다. 자정을 넘는 경우 전날 기록도 함께 조회합니다.</span></li>
            <li><Clock3 aria-hidden="true" /><span><strong>강좌 예정 시간:</strong> <code>[시작, 종료)</code> 입니다. 시작 정각에 등록된 주차 기록은 접근 전이 아니라 강좌 진행 구간으로 분류합니다.</span></li>
            <li><Clock3 aria-hidden="true" /><span><strong>공연 시간대 결합 구간:</strong> <code>[기록 정시, 기록 정시+1시간)</code>으로 중첩을 판정합니다. 공연명 공란·누락·파싱 실패는 확정 공연 중첩으로 처리하지 않습니다.</span></li>
            <li><Check aria-hidden="true" /><span>판정은 접근 주의 기록 확인(REVIEW_ACCESS), 주차 혼잡 기록 확인(PARKING_ONLY), 강좌 진행 중 혼잡 기록(DURING_CLASS), 공연 기록/일정 중첩(EVENT_OVERLAP), 확인 가능한 기록에서 중첩 미확인(NO_OBSERVED_OVERLAP), 정보 부족(INSUFFICIENT)을 구분합니다.</span></li>
            <li><Info aria-hidden="true" /><span>동일 주차구역·시각에 상충 상태가 등록된 기록은 원본을 보존하되 확정 판정 근거에서 제외합니다. 중첩 미확인은 안전 또는 원활을 뜻하지 않습니다.</span></li>
          </ul>
        </section>

        <section className="surface data-section" aria-labelledby="limits-title">
          <div className="data-section-heading">
            <span className="data-section-number">04</span>
            <div>
              <h2 id="limits-title">확인할 수 없는 정보</h2>
              <p>자료에 없는 값은 0이나 정상 상태로 채우지 않습니다.</p>
            </div>
          </div>
          <div className="caveat-grid">
            {caveats.map(([title, description]) => <div className="caveat-item" key={title}><strong>{title}</strong><p>{description}</p></div>)}
          </div>
          {!isProcessed && (
            <p className="refresh-note" style={{ marginTop: 13 }}>
              <ShieldAlert aria-hidden="true" style={{ width: 14, height: 14, verticalAlign: 'middle', marginRight: 6 }} />
              미리보기에서 자료가 발견되지 않았다는 사실은 전체 원본에 해당 기록이 없다는 뜻이 아닙니다.
            </p>
          )}
        </section>

        <section className="surface data-section" aria-labelledby="refresh-title">
          <div className="data-section-heading">
            <span className="data-section-number">05</span>
            <div>
              <h2 id="refresh-title">자료 갱신 안내</h2>
              <p>이 서비스는 정적 검증 스냅샷 기반으로 동작하며 실시간 API 자동 갱신이나 예측을 수행하지 않습니다.</p>
            </div>
          </div>
          <div className="refresh-note">
            <RefreshCcw aria-hidden="true" style={{ width: 14, height: 14, verticalAlign: 'middle', marginRight: 6 }} />
            {isProcessed
              ? `데이터 버전 ${manifest.dataVersion} · 처리 시각 ${manifest.processedAt ?? '미기록'}. 최신 현장 상황은 아래 공식 안내를 확인해 주세요.`
              : '표시된 사례 정보는 PRD 기재 내용이며, 원본 파일 연결 후 전처리 시 버전과 처리 시각이 자동 기록됩니다.'}
          </div>
          <div className="official-links" style={{ marginTop: 14 }}>
            {officialLinks.map((link) => (
              <a className="official-link" key={link.url} href={link.url} target="_blank" rel="noreferrer" aria-label={`${link.label} (새 창에서 열림)`}>
                {link.label}<ArrowUpRight aria-hidden="true" />
              </a>
            ))}
          </div>
        </section>
        <p className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, padding: '0 4px' }}>
          <CircleHelp aria-hidden="true" style={{ width: 14, height: 14 }} /> 공공데이터의 수록 범위·갱신주기는 각 출처 페이지에서 확인해 주세요.
        </p>
      </main>
      <SiteFooter />
    </>
  )
}
