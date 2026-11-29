'use client'

import { useMemo, useState } from 'react'
import { type AnalysisResult } from '@/lib/analysis'
import { epochMsToKstParts, isoToEpochMs } from '@/lib/date-time'
import type { EventHour, ParkingRecord } from '@/lib/types'

const HALF_HOUR_MS = 30 * 60 * 1000

function roundDownHalfHourMs(epochMs: number) {
  return Math.floor(epochMs / HALF_HOUR_MS) * HALF_HOUR_MS
}

function roundUpHalfHourMs(epochMs: number) {
  return Math.ceil(epochMs / HALF_HOUR_MS) * HALF_HOUR_MS
}

function formatAxisTick(epochMs: number, baseDate: string) {
  const parts = epochMsToKstParts(epochMs)
  if (parts.date !== baseDate) {
    return `${parts.date.slice(5)} ${parts.timeHHMM}`
  }
  return parts.timeHHMM
}

function describeEventState(record: EventHour): string {
  if (record.state === 'RECORDED_NAME' && record.eventNamesRaw) {
    return record.isSummaryOnly ? `${record.eventNamesRaw} (PRD 기재 요약)` : record.eventNamesRaw
  }
  if (record.state === 'EMPTY_NAME') return '공연명 미기록(원본 공란)'
  if (record.state === 'PREVIEW_OMITTED') return '공연명 미수록(미리보기)'
  if (record.state === 'INVALID') return '공연명 파싱 실패'
  return '해당 시간대 자료 없음'
}

type Marker = {
  id: string
  epochMs: number
  displayTime: string
  type: 'parking' | 'event'
  label: string
  detail: string
  parking?: ParkingRecord
  performance?: EventHour
}

export function EvidenceTimeline({ result }: { result: AnalysisResult }) {
  const allEpochs = [
    result.accessStartMs,
    result.courseEndMs,
    ...result.parking.map((record) => isoToEpochMs(record.recordedAt)),
    ...result.performances.map((record) => isoToEpochMs(record.recordedAt)),
  ]
  const axisStart = roundDownHalfHourMs(Math.min(...allEpochs))
  const axisEnd = roundUpHalfHourMs(Math.max(...allEpochs))
  const duration = Math.max(axisEnd - axisStart, HALF_HOUR_MS)

  const ticks = useMemo(() => {
    const values: number[] = []
    for (let current = axisStart; current <= axisEnd; current += HALF_HOUR_MS) {
      values.push(current)
    }
    return values
  }, [axisStart, axisEnd])

  const markers: Marker[] = [
    ...result.performances.map((record, index) => {
      const epochMs = isoToEpochMs(record.recordedAt)
      const timeLabel = record.date !== result.date ? `${record.date} ${record.time}` : record.time
      const nameText = describeEventState(record)
      return {
        id: `event-${record.sourceId}-${index}`,
        epochMs,
        displayTime: timeLabel,
        type: 'event' as const,
        label: `공연 기록 · ${timeLabel}`,
        detail: `${nameText} · 관람객 수 원본 필드 ${record.audienceValue !== null ? `${record.audienceValue.toLocaleString('ko-KR')}명` : '미제공'}. 공연 시작 시각이 아닌 시간대 결합용 기록 시각입니다.`,
        performance: record,
      }
    }),
    ...result.parking.map((record) => {
      const epochMs = isoToEpochMs(record.recordedAt)
      const timeLabel = record.date !== result.date ? `${record.date} ${record.time}` : record.time
      const statusText = record.conflict ? `상충 · ${record.status}` : record.status
      return {
        id: `parking-${record.sourceRowId}-${record.time}`,
        epochMs,
        displayTime: timeLabel,
        type: 'parking' as const,
        label: `${record.zone} ${statusText} · ${timeLabel}`,
        detail: `주차 등록 일련번호 ${record.serial}. ${record.conflict ? '동일 주차구역·시각에 상충 상태가 등록되어 확정 근거에서 제외했습니다.' : `${record.status}는 이 시각에 등록된 상태이며 지속시간을 의미하지 않습니다.`}`,
        parking: record,
      }
    }),
  ].filter((marker) => marker.epochMs >= axisStart && marker.epochMs <= axisEnd)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = markers.find((marker) => marker.id === selectedId)

  const approachLeft = ((result.accessStartMs - axisStart) / duration) * 100
  const approachWidth = ((result.courseStartMs - result.accessStartMs) / duration) * 100
  const courseLeft = ((result.courseStartMs - axisStart) / duration) * 100
  const courseWidth = ((result.courseEndMs - result.courseStartMs) / duration) * 100
  const rowMarkers = (type: Marker['type']) => markers.filter((marker) => marker.type === type)
  const placeMarker = (marker: Marker) => ((marker.epochMs - axisStart) / duration) * 100
  const sortedMarkers = [...markers].sort((a, b) => a.epochMs - b.epochMs)

  return (
    <section className="surface result-section" aria-labelledby="timeline-title">
      <div className="result-section-heading">
        <div>
          <h3 id="timeline-title">시간축으로 기록 확인</h3>
          <p>조회 구간과 관련 날짜의 기록을 표시합니다. 음영·막대는 선택 구간, 구간 밖의 점은 시간 참고용입니다.</p>
          <p>점은 등록 시각이며 다음 기록까지 상태가 이어진다는 뜻이 아닙니다.</p>
        </div>
      </div>
      <div className="timeline-scroll" aria-label="시간축. 모바일에서는 좌우로 스크롤할 수 있습니다.">
        <div className="timeline-canvas">
          <div className="timeline-axis">
            <span />
            <div className="axis-track">
              {ticks.map((tick) => (
                <span className="axis-tick" key={tick} style={{ left: `${((tick - axisStart) / duration) * 100}%` }}>
                  {formatAxisTick(tick, result.date)}
                </span>
              ))}
            </div>
          </div>
          <div className="timeline-row">
            <div className="timeline-label">접근 검토 구간</div>
            <div className="timeline-track" style={{ backgroundSize: `${(HALF_HOUR_MS / duration) * 100}% 100%` }}>
              <span className="timeline-access-band" style={{ left: `${approachLeft}%`, width: `${approachWidth}%` }} />
            </div>
          </div>
          <div className="timeline-row">
            <div className="timeline-label">강좌 예정 시간</div>
            <div className="timeline-track" style={{ backgroundSize: `${(HALF_HOUR_MS / duration) * 100}% 100%` }}>
              <span className="timeline-course-bar" style={{ left: `${courseLeft}%`, width: `${courseWidth}%` }} />
            </div>
          </div>
          <div className="timeline-row">
            <div className="timeline-label">공연 시간대 기록</div>
            <div className="timeline-track" style={{ backgroundSize: `${(HALF_HOUR_MS / duration) * 100}% 100%` }}>
              {rowMarkers('event').map((marker) => (
                <button
                  type="button"
                  key={marker.id}
                  className={`timeline-event-dot${selectedId === marker.id ? ' timeline-marker-selected' : ''}`}
                  style={{ left: `${placeMarker(marker)}%` }}
                  aria-label={`${marker.label}. ${marker.detail}`}
                  aria-pressed={selectedId === marker.id}
                  onClick={() => setSelectedId(marker.id)}
                  title={marker.detail}
                />
              ))}
              {rowMarkers('event').length === 0 && (
                <span className="muted" style={{ position: 'absolute', left: 5, top: 5, fontSize: 10 }}>
                  해당 시간대 자료 없음
                </span>
              )}
            </div>
          </div>
          <div className="timeline-row">
            <div className="timeline-label">{result.zone} 주차 등록 기록</div>
            <div className="timeline-track" style={{ backgroundSize: `${(HALF_HOUR_MS / duration) * 100}% 100%` }}>
              {rowMarkers('parking').map((marker) => (
                <button
                  type="button"
                  key={marker.id}
                  className={`timeline-parking-dot${marker.parking?.status === '만차' && !marker.parking?.conflict ? ' is-full' : ''}${selectedId === marker.id ? ' timeline-marker-selected' : ''}`}
                  style={{ left: `${placeMarker(marker)}%` }}
                  aria-label={`${marker.label}. ${marker.detail}`}
                  aria-pressed={selectedId === marker.id}
                  onClick={() => setSelectedId(marker.id)}
                  title={marker.detail}
                />
              ))}
              {rowMarkers('parking').length === 0 && (
                <span className="muted" style={{ position: 'absolute', left: 5, top: 5, fontSize: 10 }}>
                  주차 등록 기록 없음
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="timeline-legend" aria-label="시간축 범례">
        <span className="legend-item"><i className="legend-swatch" /> 접근 검토 구간</span>
        <span className="legend-item"><i className="legend-swatch course" /> 강좌 예정 시간</span>
        <span className="legend-item"><i className="legend-dot" /> 공연 기록 시각(정시 결합)</span>
        <span className="legend-item"><i className="legend-dot parking" /> {result.zone} 주차 기록 시각</span>
      </div>
      {selected && (
        <div className="timeline-selected" role="status">
          <strong>{selected.label}</strong> · {selected.detail}
        </div>
      )}
      {result.unboundedVerifiedEvents.length > 0 && (
        <p className="reference-note">
          종료 시각이 미확인된 예정 공연({result.unboundedVerifiedEvents.map((e) => `${e.name} ${e.startAt}`).join(', ')})은 구간 중첩을 산출하지 않고 목록으로만 안내합니다.
        </p>
      )}
      <ul className="record-list" aria-label="시간순 기록 목록">
        {sortedMarkers.map((marker) => (
          <li key={marker.id}>
            <time>{marker.displayTime}</time>
            <strong>
              {marker.type === 'parking'
                ? `${marker.parking?.zone} ${marker.parking?.conflict ? `상충 · ${marker.parking.status}` : marker.parking?.status}`
                : marker.performance
                  ? describeEventState(marker.performance)
                  : '공연명 미기록'}
            </strong>
            <span>
              {marker.type === 'parking'
                ? `주차 등록 · 일련번호 ${marker.parking?.serial}`
                : `공연 시간대 기록 · 관람객 원본 필드 ${marker.performance?.audienceValue !== null && marker.performance?.audienceValue !== undefined ? marker.performance.audienceValue.toLocaleString('ko-KR') : '미제공'}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
