'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarDays, Check, ChevronDown, CircleAlert, Clock3, ExternalLink, Info, MapPin, Search, Ticket, Timer, TriangleAlert } from 'lucide-react'
import {
  analyzeVisitWithData,
  formatKoreanDate,
  formatTimeDifference,
  getCourseMatchesForDate,
  type AnalysisResult,
} from '@/lib/analysis'
import { getAvailableSports } from '@/lib/course-filter'
import { isoToEpochMs } from '@/lib/date-time'
import { DATASET_URLS, officialLinks } from '@/lib/fixture-data'
import {
  JUDGEMENT_LABELS,
  type Course,
  type DataQualityFlag,
  type EventHour,
  type VisitDataset,
} from '@/lib/types'
import { EvidenceTimeline } from '@/components/evidence-timeline'

const examples = [
  { date: '2025-05-25', courseId: '1013791', subId: '40', label: '사례 A · 시작 전 만차 기록' },
  { date: '2025-08-03', courseId: '1013790', subId: '44', label: '사례 B · 강좌 진행 중 만차 기록' },
]

const QUALITY_FLAG_LABELS: Record<DataQualityFlag, string> = {
  CONFLICT_PARKING: '동일 시각 주차 상태 상충(확정 근거 제외)',
  MISSING_EVENT_SLOT: '일부 공연 시간대 레코드 누락',
  EMPTY_EVENT_NAME: '공연명 미기록(원본 공란)',
  INVALID_EVENT_RECORD: '공연 레코드 파싱 실패',
  PREVIEW_EVENT_NAME_OMITTED: '미리보기 공연명 미수록',
  NO_PARKING_RECORD: '해당 날짜 주차 등록 기록 없음',
  PREVIOUS_DAY_DATA_MISSING: '자정 이전 날짜 기록 미확인',
  INDEFINITE_COURSE_END: '강좌 종료일 미정(9999-12-31)',
  CONDITIONAL_WEEKDAY: '조건부 요일 강좌',
  OPEN_USE_COURSE: '자유이용형 강좌(30분 판정 미적용)',
  COURSE_VERSION_CONFLICT: '강좌 운영 버전 상충',
  OUT_OF_EVENT_DATA_RANGE: '공연 시간대 자료 수록 범위 밖',
}

function courseLabel(course: Course) {
  return `${course.title} · ${course.startTime}–${course.endTime}`
}

function formatCoursePeriod(course: Course) {
  if (course.isIndefiniteEnd || !course.validTo) {
    return `${course.validFrom}~종료일 미정`
  }
  return `${course.validFrom}~${course.validTo}`
}

function formatEventName(record: EventHour): string {
  if (record.state === 'RECORDED_NAME' && record.eventNamesRaw) {
    return record.isSummaryOnly ? `${record.eventNamesRaw} (PRD 기재 요약)` : record.eventNamesRaw
  }
  if (record.state === 'EMPTY_NAME') return '공연명 미기록'
  if (record.state === 'PREVIEW_OMITTED') return '공연명 미수록 (미리보기)'
  if (record.state === 'INVALID') return '공연명 파싱 실패'
  return '해당 시간대 자료 없음'
}

function VisitForm({
  dataset,
  date,
  onDateChange,
  selectedCourse,
  onCourseChange,
  onRun,
  onExample,
  isLoading,
}: {
  dataset: VisitDataset
  date: string
  onDateChange: (date: string) => void
  selectedCourse: Course | null
  onCourseChange: (course: Course | null) => void
  onRun: () => void
  onExample: (date: string, courseId: string, subId: string) => void
  isLoading: boolean
}) {
  const [sport, setSport] = useState('전체')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)

  const { dateRange } = dataset.manifest
  const dateInRange = Boolean(date) && date >= dateRange.start && date <= dateRange.end

  const availableSports = useMemo(
    () => getAvailableSports(dataset.courses, date, dataset.mode),
    [dataset.courses, date, dataset.mode],
  )

  const effectiveSport = availableSports.includes(sport) ? sport : '전체'

  const allMatchesOnDate = useMemo(
    () => getCourseMatchesForDate(date, '전체', dataset),
    [date, dataset],
  )
  const matches = useMemo(
    () => getCourseMatchesForDate(date, effectiveSport, dataset),
    [date, effectiveSport, dataset],
  )

  const options = matches.confirmed
  const filtered = options.filter((course) =>
    `${courseLabel(course)} ${course.sport} ${course.startTime} ${course.endTime} ${course.courseId} ${course.subId}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )

  const exactDateHasCourses = allMatchesOnDate.confirmed.length > 0
  const noOptionsReason = !dateInRange
    ? dataset.mode === 'processed'
      ? `자료 수록 범위(${dateRange.start}~${dateRange.end}) 밖의 날짜입니다.`
      : '미리보기에서 제공하지 않는 날짜입니다. 사례 날짜를 선택해 주세요.'
    : !exactDateHasCourses
      ? '이 날짜에는 확인 가능한 예정 강좌가 없습니다.'
      : '선택한 종목의 강좌가 없습니다. 다른 종목을 선택해 주세요.'

  const canRun = Boolean(date && dateInRange && selectedCourse && !isLoading)

  function handleDateChange(value: string) {
    setSport('전체')
    onDateChange(value)
    onCourseChange(null)
    setQuery('')
    setOpen(false)
  }

  function chooseCourse(course: Course) {
    onCourseChange(course)
    setQuery(courseLabel(course))
    setActiveIndex(-1)
    setOpen(false)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      setActiveIndex((index) => (index < 0 ? 0 : Math.min(index + 1, Math.max(filtered.length - 1, 0))))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      setActiveIndex((index) => (index < 0 ? Math.max(filtered.length - 1, 0) : Math.max(index - 1, 0)))
    } else if (event.key === 'Enter' && open && filtered[activeIndex]) {
      event.preventDefault()
      chooseCourse(filtered[activeIndex])
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <section className="surface visit-form-card" aria-labelledby="form-title">
      <div className="form-heading">
        <span className="form-heading-icon"><CalendarDays aria-hidden="true" /></span>
        <div>
          <h2 id="form-title">조회할 강좌 선택</h2>
          <p>조건을 정한 뒤 기록을 분석합니다.</p>
        </div>
      </div>
      <div className="form-fields">
        <div className="form-field">
          <div className="field-label-row">
            <label className="field-label" htmlFor="visit-date"><span className="field-step">1</span> 날짜</label>
          </div>
          <input
            className="field-control tabular"
            id="visit-date"
            type="date"
            min={dateRange.start}
            max={dateRange.end}
            value={date}
            aria-describedby={date && (!dateInRange || !exactDateHasCourses) ? 'date-help date-error' : 'date-help'}
            onChange={(event) => handleDateChange(event.target.value)}
          />
          <p className="field-help" id="date-help">
            {date && <><time dateTime={date}>{formatKoreanDate(date)}</time><br /></>}
            자료 범위 {dateRange.start.replaceAll('-', '.')}–{dateRange.end.replaceAll('-', '.')} ·{' '}
            {dataset.mode === 'processed' ? '운영기간·요일 일치 강좌 표시' : '사례가 있는 날짜만 조회 가능'}
          </p>
          {date && (!dateInRange || !exactDateHasCourses) && (
            <p className="field-error" id="date-error" role="status">{noOptionsReason}</p>
          )}
        </div>
        <div className="form-field">
          <div className="field-label-row">
            <label className="field-label" htmlFor={availableSports.length > 6 ? 'sport-select' : undefined}>
              <span className="field-step">2</span> 종목
            </label>
          </div>
          {availableSports.length > 6 ? (
            <select
              id="sport-select"
              className="field-control"
              value={effectiveSport}
              onChange={(event) => {
                setSport(event.target.value)
                onCourseChange(null)
                setQuery('')
                setOpen(false)
              }}
            >
              {availableSports.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          ) : (
            <div className="sport-switch" role="group" aria-label="종목 선택">
              {availableSports.map((item) => (
                <button
                  type="button"
                  key={item}
                  aria-pressed={effectiveSport === item}
                  onClick={() => {
                    setSport(item)
                    onCourseChange(null)
                    setQuery('')
                    setOpen(false)
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="form-field">
          <div className="field-label-row">
            <label className="field-label" htmlFor="course-search"><span className="field-step">3</span> 강좌</label>
          </div>
          <div className="course-combobox">
            <input
              ref={inputRef}
              className="field-control"
              id="course-search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls="course-options"
              aria-activedescendant={open && filtered[activeIndex] ? `course-option-${filtered[activeIndex].versionKey}` : undefined}
              placeholder={options.length ? '강좌명 또는 시간 검색' : '날짜를 먼저 선택해 주세요'}
              value={query}
              disabled={!dateInRange || options.length === 0}
              autoComplete="off"
              onFocus={() => setOpen(true)}
              onChange={(event) => {
                setQuery(event.target.value)
                onCourseChange(null)
                setActiveIndex(-1)
                setOpen(true)
              }}
              onKeyDown={handleKeyDown}
              onBlur={() => window.setTimeout(() => setOpen(false), 120)}
            />
            <ChevronDown className="combobox-chevron" aria-hidden="true" />
            {open && options.length > 0 && (
              <div className="course-options" id="course-options" role="listbox" aria-label="날짜의 강좌 목록">
                {filtered.length > 0 ? filtered.map((course, index) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedCourse?.versionKey === course.versionKey}
                    id={`course-option-${course.versionKey}`}
                    className={`course-option${activeIndex === index ? ' is-highlighted' : ''}`}
                    key={course.versionKey}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => chooseCourse(course)}
                  >
                    <strong>{course.title}</strong>
                    <span>
                      {course.startTime}–{course.endTime} · {course.sport}
                      {course.capacity !== null ? ` · 정원 ${course.capacity}명` : ''}
                    </span>
                  </button>
                )) : (
                  <div className="course-empty" role="status">검색 결과가 없습니다. 강좌명이나 시간을 바꿔보세요.</div>
                )}
              </div>
            )}
          </div>
          {selectedCourse && (
            <div className="course-summary" aria-live="polite">
              <strong>
                {selectedCourse.startTime}–{selectedCourse.endTime}
                {selectedCourse.capacity !== null ? ` · 정원 ${selectedCourse.capacity}명` : ''}
              </strong>{' '}
              · 운영기간 {formatCoursePeriod(selectedCourse)}<br />
              공개 강좌정보 기준 예정 일정 · 실제 운영 여부 미확인
            </div>
          )}
          {!selectedCourse && options.length > 0 && (
            <p className="field-help">강좌명, 시간, 종목으로 검색할 수 있습니다.</p>
          )}
          {matches.uncertain.length > 0 && (
            <p className="field-help">
              조건부 요일·종료일 미정·자유이용형·버전 상충 강좌 {matches.uncertain.length}건은 확정 목록에서 별도 분리했습니다.
            </p>
          )}
        </div>
        <div className="form-field">
          <div className="field-label-row"><span className="field-label"><span className="field-step">4</span> 분석</span></div>
          <button type="button" className="analyze-button" onClick={onRun} disabled={!canRun}>
            {isLoading ? <><span className="button-spinner" aria-hidden="true" /> 기록 분석 중</> : <>분석하기 <ArrowRight aria-hidden="true" /></>}
          </button>
          {!selectedCourse && <p className="button-reason">날짜와 강좌를 선택하면 분석할 수 있습니다.</p>}
        </div>
        <div className="example-group">
          <p className="example-title">검증 사례 바로가기 · 조건만 채웁니다</p>
          <div className="example-buttons">
            {examples.map((example) => (
              <button
                type="button"
                className="example-button"
                key={example.label}
                onClick={() => {
                  const exampleMatches = getCourseMatchesForDate(example.date, '전체', dataset).confirmed
                  const exampleCourse = exampleMatches.find(
                    (course) => course.courseId === example.courseId && course.subId === example.subId,
                  )
                  setSport('전체')
                  if (exampleCourse) setQuery(courseLabel(exampleCourse))
                  setActiveIndex(-1)
                  setOpen(false)
                  onExample(example.date, example.courseId, example.subId)
                }}
              >
                {example.label}<ArrowRight aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

function InitialState() {
  return (
    <section className="surface initial-state" aria-labelledby="initial-title">
      <div className="initial-icon"><Search aria-hidden="true" /></div>
      <p className="section-kicker">시간과 기록을 나란히</p>
      <h2 id="initial-title">강좌를 선택하고 기록을 확인해보세요.</h2>
      <p>선택한 강좌 시간에 해당하는 과거 등록 기록을 시간순으로 살펴볼 수 있습니다.</p>
      <div className="initial-points">
        <div className="initial-point"><Timer aria-hidden="true" /><strong>강좌 시작 전 30분</strong><span>주차 등록 기록을 확인합니다.</span></div>
        <div className="initial-point"><Ticket aria-hidden="true" /><strong>같은 시간대 공연 기록</strong><span>공연명 원문 및 시간별 원본 필드</span></div>
        <div className="initial-point"><Info aria-hidden="true" /><strong>출처와 확인 한계</strong><span>알 수 없는 정보도 구분해 표시합니다.</span></div>
      </div>
      <div className="mini-axis" aria-hidden="true">
        <div className="mini-axis-line"><i /><span /><i /><span /><i /></div>
        <div className="mini-axis-labels"><span>기록을 고르면</span><span>시간의 맥락이 보입니다</span></div>
      </div>
    </section>
  )
}

function ScheduleSummary({ result }: { result: AnalysisResult }) {
  return (
    <section className="surface schedule-card" aria-label="선택 일정 요약">
      <div className="schedule-top">
        <div>
          <span className="section-kicker">선택 일정</span>
          <h3 className="schedule-title">{result.course.title}</h3>
          <p className="schedule-date">{formatKoreanDate(result.date)}</p>
        </div>
        <div className="schedule-tags">
          <span className="soft-badge"><Info aria-hidden="true" /> 공개 강좌정보 기준 예정 일정</span>
          <span className="soft-badge">운영 여부 미확인</span>
        </div>
      </div>
      <div className="schedule-info">
        <Clock3 aria-hidden="true" /> {result.course.startTime}–{result.course.endTime}
        {result.course.capacity !== null && (
          <>
            <span aria-hidden="true">·</span>정원 {result.course.capacity}명
          </>
        )}
        <span aria-hidden="true">·</span>조회 주차구역 {result.zone}
      </div>
    </section>
  )
}

function AnalysisSummary({ result }: { result: AnalysisResult }) {
  const primaryApproach = result.validApproachParking.find(
    (item) => item.status === '만차' || item.status === '혼잡',
  )
  const primaryClass = result.validClassParking.find(
    (item) => item.status === '만차' || item.status === '혼잡',
  )
  const primaryParking = primaryApproach ?? primaryClass
  const primaryDiff = primaryParking
    ? formatTimeDifference(result.courseStartMs, isoToEpochMs(primaryParking.recordedAt))
    : null

  const headline = JUDGEMENT_LABELS[result.primaryJudgement]

  let detail = ''
  switch (result.primaryJudgement) {
    case 'REVIEW_ACCESS':
      detail = primaryParking && primaryDiff
        ? `선택한 강좌의 ${primaryDiff.label}에 ${primaryParking.zone} 주차장 ${primaryParking.status} 기록이 등록되었습니다. 같은 시간대에 공연명 기록이 있습니다.`
        : '접근 검토 구간에 상충 없는 혼잡·만차 주차 기록과 관련 공연 기록이 함께 확인되었습니다.'
      break
    case 'PARKING_ONLY':
      detail = primaryParking && primaryDiff
        ? `선택한 강좌의 ${primaryDiff.label}에 ${primaryParking.zone} 주차장 ${primaryParking.status} 기록이 등록되었습니다. 다만 관련 공연명 근거는 확인되지 않았습니다.`
        : '접근 검토 구간에 주차 혼잡·만차 기록이 있으나 관련 공연 근거는 미확인입니다.'
      break
    case 'DURING_CLASS':
      detail = primaryParking && primaryDiff
        ? `선택한 강좌의 ${primaryDiff.label}에 ${primaryParking.zone} 주차장 ${primaryParking.status} 기록이 등록되었습니다. 강좌 시작 전이 아닌 진행 구간 기록입니다.`
        : '강좌 진행 중 주차 혼잡·만차 기록이 확인되었습니다.'
      break
    case 'EVENT_OVERLAP':
      detail = '접근 검토 구간 또는 강좌 예정 시간과 겹치는 시간대에 공연명 기록이 있습니다. 접근 구간의 확정 주차 혼잡·만차 기록은 확인되지 않았습니다.'
      break
    case 'NO_OBSERVED_OVERLAP':
      detail = '확인 가능한 기록에서 선택한 구간의 주차 혼잡·만차 또는 공연 중첩 근거를 확인하지 못했습니다. 안전이나 원활을 보장하지 않습니다.'
      break
    case 'INSUFFICIENT':
    default:
      detail = result.courseEligibilityReasons.length > 0
        ? result.courseEligibilityReasons.join(' ')
        : result.hasConflict
          ? '같은 주차구역과 시각에 서로 다른 상태가 등록되어 확정 근거로 사용할 수 없습니다. 아래 원본 등록 기록을 함께 확인해 주세요.'
          : '선택한 구간을 판단할 수 있는 확정 기록이 부족합니다.'
      break
  }

  const isWarning = result.hasAccessConcern || result.hasDuringClassConcern
  const isConflictCard = result.primaryJudgement === 'INSUFFICIENT' && result.hasConflict

  return (
    <section
      className={`summary-card${isConflictCard ? ' summary-conflict' : !isWarning ? ' summary-clear' : ''}`}
      aria-labelledby="analysis-summary-title"
    >
      <div className="summary-topline">
        {result.hasConflict ? (
          <TriangleAlert aria-hidden="true" />
        ) : isWarning ? (
          <CircleAlert aria-hidden="true" />
        ) : (
          <Info aria-hidden="true" />
        )}
        {result.mode === 'processed' ? '공공데이터 기록에서 확인한 결과' : '사례 데이터에서 확인한 결과'}
      </div>
      <h3 id="analysis-summary-title">{headline}</h3>
      <p>{detail}</p>
      {(result.hasConflict || isWarning || result.hasConfirmedEventOverlap) && (
        <p className="summary-caveat">실제 피해 및 인과관계는 확인할 수 없습니다.</p>
      )}
      {primaryParking && primaryDiff && isWarning && (
        <div className="key-fact">
          <strong>{primaryDiff.label.replace('시작 ', '')}</strong>
          <span>
            강좌 시작 시각과의 차이 · {primaryParking.zone} {primaryParking.status} {primaryParking.time}
          </span>
        </div>
      )}
      {!isWarning && result.primaryJudgement === 'NO_OBSERVED_OVERLAP' && (
        <div className="key-fact">
          <strong>{result.parking.length}건</strong>
          <span>조회 날짜의 {result.zone} 주차 기록 · 안전이나 원활을 뜻하지 않습니다</span>
        </div>
      )}
      <div className="judgement-list" aria-label="판정 항목">
        {result.judgements.map((item) => (
          <span className="judgement-chip" key={item}><Check aria-hidden="true" />{item}</span>
        ))}
        {result.qualityFlags.map((flag) => (
          <span className="judgement-chip" key={flag}>
            <TriangleAlert aria-hidden="true" />
            {QUALITY_FLAG_LABELS[flag]}
          </span>
        ))}
      </div>
    </section>
  )
}

function EvidencePanels({ result }: { result: AnalysisResult }) {
  const performances = result.overlappingPerformances
  const parking = [...result.approachParking, ...result.classParking]
  return (
    <section className="surface result-section" aria-labelledby="records-title">
      <div className="result-section-heading">
        <div>
          <h3 id="records-title">공연 기록과 {result.zone} 주차 기록</h3>
          <p>
            {result.mode === 'processed'
              ? '접근 검토 구간 및 강좌 예정 시간과 결합된 원본 기록만 표시합니다.'
              : '같은 날짜의 확인 가능한 사례 필드만 표시합니다.'}
          </p>
        </div>
        <span className="soft-badge">기록 시각 기준</span>
      </div>
      <div className="evidence-columns">
        <div className="evidence-panel">
          <h4 className="evidence-panel-title"><Ticket aria-hidden="true" /> 공연 시간대 기록</h4>
          {performances.length > 0 ? performances.map((record, index) => (
            <div className="evidence-item" key={`${record.sourceId}-${record.recordedAt}-${index}`}>
              <strong>{formatEventName(record)}</strong>
              <p>
                {record.date !== result.date ? `${record.date} ` : ''}
                {record.time} 기록 (결합 구간 {record.time}~+1시간) · {record.source.datasetName}
              </p>
              <p>
                {record.audienceValue !== null
                  ? `관람객 수 원본 필드 ${record.audienceValue.toLocaleString('ko-KR')}명 (반복 합산 금지)`
                  : '관람객 수 미제공'}
              </p>
              <p>공연 실제 시작 시각을 의미하지 않습니다.</p>
              <a
                className="record-source"
                href={record.source.sourceUrl ?? DATASET_URLS.eventHours}
                target="_blank"
                rel="noreferrer"
                aria-label={`${record.source.datasetName} 공공데이터 출처 (새 창에서 열림)`}
              >
                출처 확인 <ExternalLink aria-hidden="true" />
              </a>
            </div>
          )) : (
            <div className="evidence-item">
              <strong className="missing-copy">해당 시간대 자료 없음</strong>
              <p>접근·강좌 구간과 겹치는 공연 시간대 레코드가 없습니다. 비공연 확정을 의미하지 않습니다.</p>
            </div>
          )}
          {result.missingEventHours.length > 0 && (
            <div className="evidence-item">
              <strong className="missing-copy">누락 시간대: {result.missingEventHours.join(', ')}</strong>
              <p>원본 데이터에 해당 정시 레코드가 없어 미확인으로 처리했습니다.</p>
            </div>
          )}
        </div>
        <div className="evidence-panel">
          <h4 className="evidence-panel-title"><MapPin aria-hidden="true" /> {result.zone} 주차 등록 기록</h4>
          {parking.length > 0 ? parking.map((record) => {
            const recordMs = isoToEpochMs(record.recordedAt)
            const isApproach = recordMs >= result.accessStartMs && recordMs < result.courseStartMs
            const diffInfo = formatTimeDifference(result.courseStartMs, recordMs)
            return (
              <div className="evidence-item" key={`${record.sourceRowId}-${record.recordedAt}`}>
                <strong>
                  {record.zone} · {record.date !== result.date ? `${record.date} ` : ''}{record.time}
                </strong>
                <p>원본 일련번호 {record.serial} · {isApproach ? '강좌 시작 전 접근 구간' : '강좌 진행 구간'}</p>
                <span
                  className={`status-pill ${
                    record.conflict
                      ? 'status-crowded'
                      : record.status === '만차'
                        ? 'status-full'
                        : record.status === '혼잡'
                          ? 'status-crowded'
                          : 'status-clear'
                  }`}
                >
                  <span className="record-status-dot" />
                  {record.conflict ? `상충 · ${record.status}` : record.status}
                </span>
                <span className="time-difference">{diffInfo.label}</span>
                <a
                  className="record-source"
                  href={record.source.sourceUrl ?? DATASET_URLS.parking}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`주차 기록 ${record.serial} · ${record.source.datasetName} 출처 (새 창에서 열림)`}
                >
                  출처 확인 <ExternalLink aria-hidden="true" />
                </a>
              </div>
            )
          }) : (
            <div className="evidence-item">
              <strong className="missing-copy">
                {result.otherParking.length > 0 ? '선택 구간에 주차 등록 기록이 없습니다.' : '등록 기록 없음'}
              </strong>
              <p>
                {result.otherParking.length > 0
                  ? '같은 날짜의 다른 시간대 기록은 아래 참고 항목으로 구분했습니다.'
                  : `조회한 날짜의 ${result.zone} 주차 등록 기록이 없습니다. 원활을 의미하지 않습니다.`}
              </p>
            </div>
          )}
        </div>
      </div>
      {result.otherParking.length > 0 && (
        <p className="reference-note">
          <strong>다른 시간대 참고 기록:</strong>{' '}
          {result.otherParking
            .map((record) => `${record.date !== result.date ? `${record.date} ` : ''}${record.time} ${record.zone} ${record.conflict ? `상충·${record.status}` : record.status} (일련번호 ${record.serial})`)
            .join(' · ')}{' '}
          · 접근 구간과 강좌 예정 시간에 포함하지 않았습니다.
        </p>
      )}
      {result.hasConflict && (
        <p className="reference-note">
          동일한 주차구역·시각에 서로 다른 상태가 등록되어 있어 해당 상충 기록은 확정 혼잡 판정 근거에서 제외하고 원본만 함께 표시했습니다.
        </p>
      )}
    </section>
  )
}

function EvidenceDetails({ result }: { result: AnalysisResult }) {
  const parkingSerials =
    [...result.approachParking, ...result.classParking].map((record) => record.serial).join(', ') ||
    '해당 구간 기록 없음'
  const diffRecord =
    result.validApproachParking.find((record) => record.status === '만차' || record.status === '혼잡') ??
    result.validClassParking.find((record) => record.status === '만차' || record.status === '혼잡')
  const diffInfo = diffRecord
    ? formatTimeDifference(result.courseStartMs, isoToEpochMs(diffRecord.recordedAt))
    : null

  const accessWindowLabel = result.crossesPreviousDay
    ? `[${result.accessStartDate} ${result.accessStart}, ${result.date} ${result.course.startTime})`
    : `[${result.accessStart}, ${result.course.startTime})`

  return (
    <details className="surface evidence-details" id="evidence-details">
      <summary>
        근거 자세히 보기 <span className="muted" style={{ fontSize: 11, fontWeight: 400 }}>데이터 행과 시간 계산</span>
      </summary>
      <div className="details-body">
        <div className="details-grid">
          <div className="detail-cell">
            <span>사용한 데이터</span>
            <strong>올림픽스포츠센터 강좌정보 · 주차장 혼잡도 정보 · 공연·차량·날씨 연계정보</strong>
          </div>
          <div className="detail-cell">
            <span>주차 원본 일련번호 ({result.zone})</span>
            <strong>{parkingSerials}</strong>
          </div>
          <div className="detail-cell">
            <span>강좌 정보</span>
            <strong>
              courseId {result.course.courseId} · subId {result.course.subId}
              {result.course.capacity !== null ? ` · 정원 ${result.course.capacity}명` : ''}
            </strong>
          </div>
          <div className="detail-cell">
            <span>접근 검토 구간</span>
            <strong>{accessWindowLabel} · 시작 전 30분</strong>
          </div>
          <div className="detail-cell">
            <span>자료 범위 상태</span>
            <strong>
              {result.mode === 'processed'
                ? '전처리 검증을 통과한 공공데이터 스냅샷 기준입니다.'
                : 'PRD 기재 사례 기반 미리보기입니다. 원본 파일 배치 후 전처리하면 전체 데이터로 전환됩니다.'}
            </strong>
          </div>
          <div className="detail-cell">
            <span>운영 여부</span>
            <strong>공개 강좌정보 기준 예정 일정이며 실제 강좌 운영 여부는 확인할 수 없습니다.</strong>
          </div>
        </div>
        {diffRecord && diffInfo && (
          <div className="detail-calculation">
            시간 차이 계산: <strong>{diffInfo.formula}</strong> ({diffInfo.relation === 'before' ? '강좌 시작 전 접근 검토 구간 기록' : diffInfo.relation === 'after' ? '강좌 시작 후 진행 구간 기록' : '강좌 시작 정각 진행 구간 기록'}).
          </div>
        )}
      </div>
    </details>
  )
}

function OfficialLinks() {
  return (
    <section className="surface result-section" aria-labelledby="official-links-heading">
      <div className="result-section-heading">
        <div>
          <h3 id="official-links-heading">공식 주차·공연 안내</h3>
          <p>기록과 별도로 최신 안내는 운영 기관에서 확인해 주세요.</p>
        </div>
      </div>
      <div className="official-links">
        {officialLinks.map((link) => (
          <a
            className="official-link"
            key={link.url}
            href={link.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`${link.label} (새 창에서 열림)`}
          >
            {link.label}<ExternalLink aria-hidden="true" />
          </a>
        ))}
      </div>
    </section>
  )
}

function AnalysisResultView({ result }: { result: AnalysisResult }) {
  const approachRangeText = result.crossesPreviousDay
    ? `${result.accessStartDate} ${result.accessStart}–${result.date} ${result.course.startTime}`
    : `${result.accessStart}–${result.course.startTime}`

  return (
    <div className="result-stack" aria-live="polite">
      <h2 className="result-heading" tabIndex={-1}>분석 결과</h2>
      <ScheduleSummary result={result} />
      <AnalysisSummary result={result} />
      <div className="data-quality">
        <Info aria-hidden="true" />
        <span>
          <strong>{result.mode === 'processed' ? '공공데이터 과거 기록 분석' : 'PRD 기재 사례 기반 미리보기'}</strong> ·
          제공된 시간대 기록만 비교했습니다. 관람객 수는 원본 필드이며 실제 방문·강좌 출석 인원을 뜻하지 않습니다.
        </span>
      </div>
      <section className="surface result-section" aria-labelledby="approach-title">
        <div className="result-section-heading">
          <div>
            <h3 id="approach-title">접근 검토 구간</h3>
            <p>강좌 시작 전 기록을 살펴보기 위한 구간입니다.</p>
          </div>
        </div>
        <div className="approach-window">
          <span className="approach-icon"><Timer aria-hidden="true" /></span>
          <div>
            <strong>시작 전 30분 · {approachRangeText}</strong>
            <span>실제 대기시간이나 권장 도착시간을 의미하지 않습니다.</span>
          </div>
        </div>
      </section>
      <EvidencePanels result={result} />
      <EvidenceTimeline result={result} />
      <EvidenceDetails result={result} />
      <OfficialLinks />
    </div>
  )
}

export function VisitAnalysis({ dataset }: { dataset: VisitDataset }) {
  const [date, setDate] = useState('2025-05-25')
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null)
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [changed, setChanged] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState(false)
  const resultHeadingRef = useRef<HTMLHeadingElement>(null)
  const analysisTimerRef = useRef<number | null>(null)
  const analysisRunIdRef = useRef(0)

  useEffect(
    () => () => {
      if (analysisTimerRef.current !== null) window.clearTimeout(analysisTimerRef.current)
    },
    [],
  )

  function cancelAnalysis() {
    analysisRunIdRef.current += 1
    if (analysisTimerRef.current !== null) {
      window.clearTimeout(analysisTimerRef.current)
      analysisTimerRef.current = null
    }
    setIsLoading(false)
  }

  function updateDate(value: string) {
    if (result || isLoading) setChanged(true)
    cancelAnalysis()
    setDate(value)
    setSelectedCourse(null)
    setResult(null)
    setError(false)
  }

  function updateCourse(course: Course | null) {
    if (result || isLoading) setChanged(true)
    cancelAnalysis()
    setSelectedCourse(course)
    setResult(null)
    setError(false)
  }

  function setExample(exampleDate: string, courseId: string, subId: string) {
    cancelAnalysis()
    const matches = getCourseMatchesForDate(exampleDate, '전체', dataset).confirmed
    const course =
      matches.find((item) => item.courseId === courseId && item.subId === subId) ?? null
    setDate(exampleDate)
    setSelectedCourse(course)
    setResult(null)
    setChanged(false)
    setError(false)
  }

  function runAnalysis() {
    if (!selectedCourse || isLoading) return
    const runId = ++analysisRunIdRef.current
    const selectedDate = date
    const selector = {
      versionKey: selectedCourse.versionKey,
      courseId: selectedCourse.courseId,
      subId: selectedCourse.subId,
    }
    setIsLoading(true)
    setResult(null)
    setError(false)
    analysisTimerRef.current = window.setTimeout(() => {
      if (runId !== analysisRunIdRef.current) return
      analysisTimerRef.current = null
      try {
        const nextResult = analyzeVisitWithData(dataset, selectedDate, selector, { zone: 'P5' })
        if (!nextResult) throw new Error('선택한 날짜와 강좌를 다시 확인해 주세요.')
        setResult(nextResult)
        setChanged(false)
        window.setTimeout(() => {
          if (window.innerWidth < 900) {
            resultHeadingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        }, 0)
      } catch {
        setError(true)
      } finally {
        setIsLoading(false)
      }
    }, 240)
  }

  return (
    <div className="analysis-layout">
      <VisitForm
        dataset={dataset}
        date={date}
        onDateChange={updateDate}
        selectedCourse={selectedCourse}
        onCourseChange={updateCourse}
        onRun={runAnalysis}
        onExample={setExample}
        isLoading={isLoading}
      />
      <div className="analysis-content" id="analysis-results">
        {changed && (
          <div className="changed-notice" role="status">
            <Info aria-hidden="true" />
            <span>조회 조건이 바뀌었습니다. 새 조건으로 결과를 확인하려면 <strong>분석하기</strong>를 눌러주세요.</span>
          </div>
        )}
        {isLoading && (
          <section className="surface loading-card" aria-label="분석 결과를 불러오는 중" aria-live="polite">
            <span className="section-kicker">기록 비교 중</span>
            <div className="loading-skeleton large" />
            <div className="loading-skeleton medium" />
            <div className="loading-skeleton short" />
            <div className="loading-block" />
          </section>
        )}
        {!isLoading && error && (
          <section className="error-card" role="alert">
            <CircleAlert aria-hidden="true" />
            <h2>분석을 완료하지 못했습니다.</h2>
            <p>선택한 조건은 유지했습니다. 다시 시도해 주세요.</p>
            <button type="button" className="small-action" onClick={runAnalysis}>다시 시도</button>
          </section>
        )}
        {!isLoading && !error && result && (
          <div ref={resultHeadingRef}>
            <AnalysisResultView result={result} />
          </div>
        )}
        {!isLoading && !error && !result && <InitialState />}
      </div>
    </div>
  )
}
