export type DataMode = 'processed' | 'preview'

export type SourceRef = {
  datasetId: string
  datasetName: string
  sourceFile?: string
  rowId?: string
  sourceUrl?: string
  verifiedAt?: string
}

export type EventHourState =
  | 'RECORDED_NAME'
  | 'EMPTY_NAME'
  | 'MISSING_SLOT'
  | 'INVALID'
  | 'PREVIEW_OMITTED'

export type EventHour = {
  sourceId: string
  /** YYYY-MM-DD in Asia/Seoul */
  date: string
  /** HH:mm or HH:mm:ss in Asia/Seoul */
  time: string
  /** ISO-8601 KST string, e.g. 2025-05-25T16:00:00+09:00 */
  recordedAt: string
  /** Original raw performance name text, never split arbitrarily by commas */
  eventNamesRaw: string | null
  /** True only when preview fixture carries PRD summary text instead of raw TITLE */
  isSummaryOnly?: boolean
  /** Original audience field value; null when unprovided or parse failed (never 0) */
  audienceValue: number | null
  state: EventHourState
  source: SourceRef
}

export type CourseScheduleKind = 'FIXED_CLASS' | 'OPEN_USE' | 'UNKNOWN'

export type Course = {
  sourceRowId: string
  courseId: string
  subId: string
  /** Stable selection key distinguishing courseId + subId + sourceRowId */
  versionKey: string
  sport: string
  title: string
  /** HH:mm */
  startTime: string
  /** HH:mm */
  endTime: string
  /** ISO weekdays: 1 (Mon) ~ 7 (Sun) */
  weekdays: number[]
  /** Conditional weekdays such as (토), (일) excluded from confirmed schedule */
  optionalWeekdays: number[]
  weekdaysRaw?: string
  capacity: number | null
  audience?: string | null
  /** YYYY-MM-DD */
  validFrom: string
  /** YYYY-MM-DD or null when original validTo is 9999-12-31 or missing */
  validTo: string | null
  /** True when original validTo was 9999-12-31 (indefinite / unverified end date) */
  isIndefiniteEnd: boolean
  referenceMonth: string
  scheduleKind: CourseScheduleKind
  /** True when multiple conflicting active versions exist for the same courseId/subId/date */
  hasVersionConflict?: boolean
  /** Preview-only restriction: when running in preview mode, only listed dates are eligible */
  previewDates?: string[]
  source: SourceRef
}

export type ParkingRawStatus = '원활' | '혼잡' | '만차' | 'UNKNOWN'
export type ParkingFilterStatus = '원활' | '혼잡' | '만차' | 'UNKNOWN' | '상충'

export type ParkingRecord = {
  sourceRowId: string
  serial: number | string
  parkingId: string
  /** Parking zone code such as P5, P1, etc. */
  zone: string
  /** YYYY-MM-DD in Asia/Seoul */
  date: string
  /** HH:mm:ss in Asia/Seoul */
  time: string
  /** ISO-8601 KST string */
  recordedAt: string
  status: ParkingRawStatus
  /** True when another record exists for the exact same zone + date + time with a different status */
  conflict: boolean
  source: SourceRef
}

export type VerifiedEvent = {
  id: string
  name: string
  venue: string
  /** ISO-8601 KST string */
  startAt: string
  /** ISO-8601 KST string or null if unverified */
  plannedEndAt: string | null
  durationMinutes: number | null
  source: SourceRef
}

export type DatasetManifestEntry = {
  datasetId: string
  name: string
  sourceUrl: string
  sourceFiles: string[]
  sha256: Record<string, string>
  rawCount: number
  processedCount: number
  dateRange: { start: string | null; end: string | null }
  excludedCount: number
  conflictCount: number
  missingCount: number
  licenseChecked: boolean
  note: string
}

export type DataManifest = {
  mode: DataMode
  dataVersion: string
  processedAt: string | null
  dateRange: { start: string; end: string }
  eventDataRange: { start: string | null; end: string | null }
  parkingDataRange: { start: string | null; end: string | null }
  datasets: DatasetManifestEntry[]
  missingRawFiles: string[]
}

export type QualityReport = {
  generatedAt: string | null
  totalRawRecords: number
  eventHours: {
    total: number
    recordedName: number
    emptyName: number
    invalid: number
    missingHours2025: number
    friSatSunRecordedName: number
    evening17to21RecordedName: number
  }
  courses: {
    total: number
    conditionalWeekdayCount: number
    indefiniteEndCount: number
    openUseCount: number
    versionConflictCount: number
  }
  parking: {
    total: number
    year2025: number
    year2026: number
    p5Total: number
    p5Full: number
    p5Crowded: number
    p5Clear: number
    conflictCombinations: number
  }
  detailedEvents: {
    total: number
    distinctRecords: number
    verifiedEventsCount: number
  }
  caseChecks: {
    caseA: boolean | null
    caseB1500: boolean | null
    caseB1630: boolean | null
  }
}

export type JudgementCode =
  | 'REVIEW_ACCESS'
  | 'PARKING_ONLY'
  | 'DURING_CLASS'
  | 'EVENT_OVERLAP'
  | 'NO_OBSERVED_OVERLAP'
  | 'INSUFFICIENT'

export const JUDGEMENT_LABELS: Record<JudgementCode, string> = {
  REVIEW_ACCESS: '접근 주의 기록 확인',
  PARKING_ONLY: '주차 혼잡 기록 확인',
  DURING_CLASS: '강좌 진행 중 혼잡 기록',
  EVENT_OVERLAP: '공연 기록/일정 중첩',
  NO_OBSERVED_OVERLAP: '확인 가능한 기록에서 중첩 미확인',
  INSUFFICIENT: '정보 부족',
}

export type DataQualityFlag =
  | 'CONFLICT_PARKING'
  | 'MISSING_EVENT_SLOT'
  | 'EMPTY_EVENT_NAME'
  | 'INVALID_EVENT_RECORD'
  | 'PREVIEW_EVENT_NAME_OMITTED'
  | 'NO_PARKING_RECORD'
  | 'PREVIOUS_DAY_DATA_MISSING'
  | 'INDEFINITE_COURSE_END'
  | 'CONDITIONAL_WEEKDAY'
  | 'OPEN_USE_COURSE'
  | 'COURSE_VERSION_CONFLICT'
  | 'OUT_OF_EVENT_DATA_RANGE'

export type OfficialLink = {
  label: string
  url: string
  category: 'parking' | 'event' | 'traffic' | 'other'
}

export type VisitDataset = {
  mode: DataMode
  courses: Course[]
  parkingRecords: ParkingRecord[]
  eventHours: EventHour[]
  verifiedEvents: VerifiedEvent[]
  manifest: DataManifest
  qualityReport: QualityReport | null
}
