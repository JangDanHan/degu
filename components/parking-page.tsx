'use client'

import { useMemo, useState } from 'react'
import { ArrowUpDown, ExternalLink, FileSearch, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { AppHeader, SiteFooter } from '@/components/app-header'
import { normalizeParkingConflicts } from '@/lib/analysis'
import { DATASET_URLS } from '@/lib/fixture-data'
import type { DataManifest, DataMode, ParkingFilterStatus, ParkingRecord } from '@/lib/types'

type Filters = {
  zone: string
  from: string
  to: string
  status: string
  order: 'oldest' | 'newest'
}

function StatusLabel({ record }: { record: ParkingRecord }) {
  const className = record.conflict
    ? ''
    : record.status === '만차'
      ? 'full'
      : record.status === '혼잡'
        ? 'crowded'
        : ''
  return (
    <span className="record-status">
      <i className={`record-status-dot ${className}`} />
      {record.conflict ? `상충 · ${record.status}` : record.status}
    </span>
  )
}

export function ParkingPage({
  parkingRecords,
  manifest,
  mode,
}: {
  parkingRecords: ParkingRecord[]
  manifest: DataManifest
  mode: DataMode
}) {
  // Normalize conflict flags once against the entire dataset so filtering never strips conflict status
  const normalizedRecords = useMemo(
    () => normalizeParkingConflicts(parkingRecords),
    [parkingRecords],
  )

  const zoneOptions = useMemo(
    () => [...new Set(normalizedRecords.map((record) => record.zone))].sort((a, b) => a.localeCompare(b, 'ko-KR')),
    [normalizedRecords],
  )

  const defaultZone = zoneOptions.includes('P5') ? 'P5' : (zoneOptions[0] ?? '')

  const statusOptions = useMemo(() => {
    const base = [...new Set(normalizedRecords.map((record) => record.status))]
    return [...base, '상충'] as ParkingFilterStatus[]
  }, [normalizedRecords])

  const initialFilters: Filters = {
    zone: defaultZone,
    from: '',
    to: '',
    status: '전체',
    order: 'newest',
  }

  const [draft, setDraft] = useState<Filters>(initialFilters)
  const [applied, setApplied] = useState<Filters>(initialFilters)
  const [rangeError, setRangeError] = useState<string | null>(null)

  const dateMin = manifest.parkingDataRange.start ?? manifest.dateRange.start
  const dateMax = manifest.parkingDataRange.end ?? manifest.dateRange.end
  const parkingSourceUrl = DATASET_URLS.parking

  const filteredRecords = useMemo(() => {
    const selected = normalizedRecords.filter(
      (record) =>
        (!applied.zone || applied.zone === '전체' || record.zone === applied.zone) &&
        (!applied.from || record.date >= applied.from) &&
        (!applied.to || record.date <= applied.to) &&
        (applied.status === '전체' ||
          (applied.status === '상충' ? record.conflict : record.status === applied.status)),
    )
    return selected.sort((a, b) => {
      const byDate = `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`)
      return applied.order === 'newest' ? -byDate : byDate
    })
  }, [applied, normalizedRecords])

  const zoneSummary = useMemo(() => {
    const zoneSet =
      !applied.zone || applied.zone === '전체'
        ? normalizedRecords
        : normalizedRecords.filter((r) => r.zone === applied.zone)
    const full = zoneSet.filter((r) => r.status === '만차').length
    const crowded = zoneSet.filter((r) => r.status === '혼잡').length
    const clear = zoneSet.filter((r) => r.status === '원활').length
    const conflicted = zoneSet.filter((r) => r.conflict).length
    return { total: zoneSet.length, full, crowded, clear, conflicted }
  }, [applied.zone, normalizedRecords])

  function update<K extends keyof Filters>(key: K, value: Filters[K]) {
    setDraft((current) => ({ ...current, [key]: value }))
    if (key === 'from' || key === 'to') {
      setRangeError(null)
    }
  }

  function applyFilters() {
    if (draft.from && draft.to && draft.from > draft.to) {
      setRangeError('시작 날짜는 종료 날짜보다 늦을 수 없습니다. 날짜 범위를 다시 확인해 주세요.')
      return
    }
    setRangeError(null)
    setApplied(draft)
  }

  function handleSortChange(order: Filters['order']) {
    setDraft((current) => ({ ...current, order }))
    setApplied((current) => ({ ...current, order }))
  }

  function resetFilters() {
    setRangeError(null)
    setDraft(initialFilters)
    setApplied(initialFilters)
  }

  return (
    <>
      <AppHeader />
      <main className="page-shell secondary-page">
        <section className="secondary-intro" aria-labelledby="parking-title">
          <p className="eyebrow"><span className="eyebrow-line" /> 기록별 조회</p>
          <h1 id="parking-title">주차 등록 기록</h1>
          <p>특정 시각에 등록된 과거 상태입니다. 현재 상태나 상태의 지속시간을 의미하지 않습니다.</p>
        </section>
        <section className="surface filter-card" aria-labelledby="filter-title">
          <h2 className="filter-heading" id="filter-title">
            <SlidersHorizontal aria-hidden="true" style={{ width: 16, height: 16, verticalAlign: 'middle', marginRight: 7 }} />
            조회 조건
          </h2>
          <div className="filter-grid">
            <div className="form-field">
              <label className="field-label" htmlFor="parking-zone">주차구역</label>
              <select
                id="parking-zone"
                className="field-control"
                value={draft.zone}
                onChange={(event) => update('zone', event.target.value)}
              >
                {zoneOptions.length > 1 && <option value="전체">전체 구역</option>}
                {zoneOptions.map((zone) => (
                  <option key={zone} value={zone}>{zone}</option>
                ))}
              </select>
              <p className="field-help">{mode === 'processed' ? '원본 CSV 고유값' : '사례 데이터 고유값'}</p>
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="parking-from">날짜 범위</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                <input
                  className="field-control tabular"
                  id="parking-from"
                  type="date"
                  min={dateMin}
                  max={dateMax}
                  value={draft.from}
                  aria-label="시작 날짜"
                  aria-invalid={Boolean(rangeError)}
                  onChange={(event) => update('from', event.target.value)}
                />
                <input
                  className="field-control tabular"
                  type="date"
                  min={dateMin}
                  max={dateMax}
                  value={draft.to}
                  aria-label="종료 날짜"
                  aria-invalid={Boolean(rangeError)}
                  onChange={(event) => update('to', event.target.value)}
                />
              </div>
              {rangeError ? (
                <p className="field-error" role="alert">{rangeError}</p>
              ) : (
                <p className="field-help">비워두면 전체 조회 가능 날짜 ({dateMin}~{dateMax})</p>
              )}
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="parking-status">상태</label>
              <select
                id="parking-status"
                className="field-control"
                value={draft.status}
                onChange={(event) => update('status', event.target.value)}
              >
                <option value="전체">전체 상태</option>
                {statusOptions.map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </div>
            <div className="filter-actions">
              <button type="button" className="analyze-button" onClick={applyFilters}>적용하기</button>
              <button type="button" className="small-action filter-reset" onClick={resetFilters}>
                <RotateCcw aria-hidden="true" style={{ width: 14, height: 14, verticalAlign: 'middle', marginRight: 5 }} />
                초기화
              </button>
            </div>
          </div>
        </section>

        <div className="record-count-row">
          <p>
            {mode === 'processed' ? '검증된 데이터에서' : '사례 미리보기에서'}{' '}
            <strong>{filteredRecords.length.toLocaleString('ko-KR')}건</strong> 확인
            {zoneSummary.total > 0 && (
              <span className="muted" style={{ marginLeft: 8, fontSize: 11 }}>
                ({applied.zone || '전체'} 전체 원본 {zoneSummary.total}건 중 만차 {zoneSummary.full} · 혼잡 {zoneSummary.crowded} · 원활 {zoneSummary.clear}
                {zoneSummary.conflicted > 0 ? ` · 상충 포함 ${zoneSummary.conflicted}건` : ''})
              </span>
            )}
          </p>
          <label className="sr-only" htmlFor="parking-sort">정렬 순서</label>
          <select
            id="parking-sort"
            className="sort-select"
            value={applied.order}
            onChange={(event) => handleSortChange(event.target.value as Filters['order'])}
          >
            <option value="newest">최근순</option>
            <option value="oldest">시간순</option>
          </select>
        </div>
        <section className="surface" aria-label="주차 등록 기록 목록" aria-live="polite">
          {filteredRecords.length === 0 ? (
            <div className="empty-records">
              <FileSearch aria-hidden="true" />
              <strong>선택한 조건의 등록 기록이 없습니다.</strong>
              <p>기록이 없다는 것은 실제 주차장이 원활했다는 뜻이 아닙니다. 조건을 바꾸거나 초기화해 보세요.</p>
            </div>
          ) : (
            <>
              <div className="record-table-wrap">
                <table className="record-table">
                  <thead>
                    <tr>
                      <th scope="col">등록 날짜와 시각</th>
                      <th scope="col">주차구역</th>
                      <th scope="col">등록 상태</th>
                      <th scope="col">근거 확인</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecords.map((record) => (
                      <tr key={`${record.zone}-${record.date}-${record.time}-${record.sourceRowId}`}>
                        <td className="record-date"><strong>{record.date}</strong><span>{record.time}</span></td>
                        <td>{record.zone}</td>
                        <td><StatusLabel record={record} /></td>
                        <td>
                          <a
                            className="text-link"
                            href={record.source.sourceUrl ?? parkingSourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`주차 기록 ${record.serial} 원본 데이터셋 출처 (새 창에서 열림)`}
                          >
                            일련번호 {record.serial} <ExternalLink aria-hidden="true" />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mobile-record-list">
                {filteredRecords.map((record) => (
                  <article className="surface record-card" key={`${record.zone}-${record.date}-${record.time}-${record.sourceRowId}`}>
                    <div className="record-card-top">
                      <time>{record.date}<span>{record.time}</span></time>
                      <StatusLabel record={record} />
                    </div>
                    <div className="record-card-top" style={{ marginTop: 11 }}>
                      <span className="muted" style={{ fontSize: 11 }}>주차구역 <strong>{record.zone}</strong></span>
                      <a
                        className="text-link"
                        href={record.source.sourceUrl ?? parkingSourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`주차 기록 ${record.serial} 원본 데이터셋 출처 (새 창에서 열림)`}
                      >
                        출처 · {record.serial} <ExternalLink aria-hidden="true" />
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </section>
        <div className="data-quality" style={{ marginTop: 13 }}>
          <ArrowUpDown aria-hidden="true" />
          <span>
            {mode === 'processed'
              ? '표시된 건수는 원본 등록 기록 분포이며 전체 운영시간의 혼잡률을 나타내지 않습니다. 상충 기록은 원본 보존을 위해 함께 조회되며 확정 판정 근거에서는 제외됩니다.'
              : '표시 건수는 현재 포함된 PRD 사례 미리보기에 한정됩니다. 전체 자료의 건수나 시간 기준 혼잡률을 나타내지 않습니다. 상태는 각각 기록된 점이며 다음 기록까지 지속된 것으로 확장하지 않습니다.'}
          </span>
        </div>
      </main>
      <SiteFooter />
    </>
  )
}
