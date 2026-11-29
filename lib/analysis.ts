import {
  evaluateCoursesForDate,
  resolveCourseForDate,
  type CourseEligibilityStatus,
} from './course-filter'
import {
  epochMsToKstParts,
  formatKoreanDate,
  formatTimeDifference,
  intervalsOverlap,
  isoToEpochMs,
  isValidDateString,
  kstToEpochMs,
  pointInInterval,
  secondsToTime,
  shiftDate,
  timeToSeconds,
} from './date-time'
import { previewDataset } from './fixture-data'
import {
  JUDGEMENT_LABELS,
  type Course,
  type DataMode,
  type DataQualityFlag,
  type EventHour,
  type JudgementCode,
  type ParkingRecord,
  type VerifiedEvent,
  type VisitDataset,
} from './types'

export {
  formatKoreanDate,
  formatTimeDifference,
  secondsToTime,
  timeToSeconds,
}

export type CourseSelector =
  | string
  | {
      versionKey?: string
      courseId?: string
      subId?: string
    }

export type AnalysisResult = {
  mode: DataMode
  date: string
  zone: string
  course: Course
  courseEligibility: CourseEligibilityStatus
  courseEligibilityReasons: string[]
  /** KST epoch ms of [accessStartMs, courseStartMs) and [courseStartMs, courseEndMs) */
  accessStartMs: number
  courseStartMs: number
  courseEndMs: number
  accessStartDate: string
  accessStart: string
  accessEnd: string
  courseEndDate: string
  crossesPreviousDay: boolean
  crossesNextDay: boolean
  /** All parking records for selected zone on relevant date(s) */
  parking: ParkingRecord[]
  /** All event hour records on relevant date(s) */
  performances: EventHour[]
  /** Parking records in [courseStart - 30m, courseStart) for selected zone (includes conflicted for transparency) */
  approachParking: ParkingRecord[]
  /** Parking records in [courseStart, courseEnd) for selected zone (includes conflicted for transparency) */
  classParking: ParkingRecord[]
  /** Non-conflicting parking records in approach window */
  validApproachParking: ParkingRecord[]
  /** Non-conflicting parking records in class window */
  validClassParking: ParkingRecord[]
  /** Parking records for selected zone outside [accessStart, courseEnd) on relevant date(s) */
  otherParking: ParkingRecord[]
  /** EventHour records whose 1-hour slot [H, H+1h) overlaps approach window A */
  approachPerformances: EventHour[]
  /** EventHour records whose 1-hour slot [H, H+1h) overlaps class window C */
  classPerformances: EventHour[]
  /** Deduplicated union of EventHour records overlapping A or C */
  overlappingPerformances: EventHour[]
  /** Verified scheduled events overlapping A or C (only when plannedEndAt is verified) */
  overlappingVerifiedEvents: VerifiedEvent[]
  /** Verified scheduled events on date without verified end time (display only, no overlap calculation) */
  unboundedVerifiedEvents: VerifiedEvent[]
  /** KST hour labels (YYYY-MM-DD HH:00) covering A/C that have no EventHour record */
  missingEventHours: string[]
  /** Structured judgement codes per PRD 5.5 */
  judgementCodes: JudgementCode[]
  /** Human-readable labels mapped from judgementCodes */
  judgements: string[]
  /** Primary judgement code for summary headline */
  primaryJudgement: JudgementCode
  /** Data quality flags (always surfaced, never hidden) */
  qualityFlags: DataQualityFlag[]
  hasConflict: boolean
  hasAccessConcern: boolean
  hasDuringClassConcern: boolean
  hasConfirmedEventOverlap: boolean
}

/**
 * Mark parking conflict status by (zone, date, time) across the full parking array
 * so filtering by status or window never loses conflict information.
 */
export function normalizeParkingConflicts(records: ParkingRecord[]): ParkingRecord[] {
  const statusMap = new Map<string, Set<string>>()
  for (const r of records) {
    const key = `${r.zone}|${r.date}|${r.time}`
    let set = statusMap.get(key)
    if (!set) {
      set = new Set<string>()
      statusMap.set(key, set)
    }
    set.add(r.status)
  }

  return records.map((r) => {
    const key = `${r.zone}|${r.date}|${r.time}`
    const detectedConflict = (statusMap.get(key)?.size ?? 0) > 1
    if (r.conflict === detectedConflict) return r
    return { ...r, conflict: r.conflict || detectedConflict }
  })
}

export function getCoursesForDate(
  date: string,
  sport = '전체',
  dataset: VisitDataset = previewDataset,
): Course[] {
  return evaluateCoursesForDate(dataset.courses, date, {
    sport,
    mode: dataset.mode,
    snapshotMaxDate: dataset.manifest.dateRange.end,
  }).confirmed
}

export function getCourseMatchesForDate(
  date: string,
  sport = '전체',
  dataset: VisitDataset = previewDataset,
) {
  return evaluateCoursesForDate(dataset.courses, date, {
    sport,
    mode: dataset.mode,
    snapshotMaxDate: dataset.manifest.dateRange.end,
  })
}

function getHourSlotsOverlapping(startMs: number, endMs: number): Array<{ epochMs: number; label: string }> {
  const kstOffset = 9 * 60 * 60 * 1000
  const hourMs = 60 * 60 * 1000
  // Floor startMs to KST top-of-hour
  const startKst = startMs + kstOffset
  const firstHourKst = Math.floor(startKst / hourMs) * hourMs
  const slots: Array<{ epochMs: number; label: string }> = []

  for (let hKst = firstHourKst; hKst - kstOffset < endMs; hKst += hourMs) {
    const hEpoch = hKst - kstOffset
    if (intervalsOverlap(hEpoch, hEpoch + hourMs, startMs, endMs)) {
      const parts = epochMsToKstParts(hEpoch)
      slots.push({
        epochMs: hEpoch,
        label: `${parts.date} ${parts.timeHHMM}`,
      })
    }
  }
  return slots
}

function normalizeSelector(selector: CourseSelector): {
  versionKey?: string
  courseId?: string
  subId?: string
} {
  if (typeof selector === 'string') {
    if (selector.includes('::')) {
      return { versionKey: selector }
    }
    return { courseId: selector }
  }
  return selector
}

export function analyzeVisitWithData(
  dataset: VisitDataset,
  date: string,
  selector: CourseSelector,
  options?: { zone?: string },
): AnalysisResult | null {
  if (!isValidDateString(date)) return null
  const zone = options?.zone ?? 'P5'
  const normalizedSelector = normalizeSelector(selector)

  const { match, uncertainMatch } = resolveCourseForDate(
    dataset.courses,
    date,
    normalizedSelector,
    {
      mode: dataset.mode,
      snapshotMaxDate: dataset.manifest.dateRange.end,
    },
  )

  const course = match ?? uncertainMatch?.course ?? null
  if (!course) return null

  const courseEligibility: CourseEligibilityStatus = match
    ? 'CONFIRMED'
    : (uncertainMatch?.status ?? 'VERSION_CONFLICT')
  const courseEligibilityReasons = uncertainMatch?.reasons ?? []

  // Compute KST intervals (handling midnight boundaries in both directions)
  const courseStartMs = kstToEpochMs(date, course.startTime)
  const endWrapsNextDay = timeToSeconds(course.endTime) <= timeToSeconds(course.startTime)
  const courseEndDate = endWrapsNextDay ? shiftDate(date, 1) : date
  const courseEndMs = kstToEpochMs(courseEndDate, course.endTime)
  const accessStartMs = courseStartMs - 30 * 60 * 1000
  const accessStartParts = epochMsToKstParts(accessStartMs)

  const crossesPreviousDay = accessStartParts.date !== date
  const crossesNextDay = courseEndDate !== date

  const relevantDates = new Set<string>([date])
  if (crossesPreviousDay) relevantDates.add(accessStartParts.date)
  if (crossesNextDay) relevantDates.add(courseEndDate)

  // Normalize parking conflicts across the dataset and filter strictly by selected zone
  const normalizedParking = normalizeParkingConflicts(dataset.parkingRecords)
  const zoneParkingOnDates = normalizedParking
    .filter((item) => item.zone === zone && relevantDates.has(item.date))
    .sort((a, b) => isoToEpochMs(a.recordedAt) - isoToEpochMs(b.recordedAt))

  const approachParking = zoneParkingOnDates.filter((item) =>
    pointInInterval(isoToEpochMs(item.recordedAt), accessStartMs, courseStartMs),
  )
  const classParking = zoneParkingOnDates.filter((item) =>
    pointInInterval(isoToEpochMs(item.recordedAt), courseStartMs, courseEndMs),
  )
  const otherParking = zoneParkingOnDates.filter((item) => {
    const ms = isoToEpochMs(item.recordedAt)
    return !pointInInterval(ms, accessStartMs, courseStartMs) && !pointInInterval(ms, courseStartMs, courseEndMs)
  })

  // Exclude conflicted records from confirmed judgement evidence
  const validApproachParking = approachParking.filter((item) => !item.conflict)
  const validClassParking = classParking.filter((item) => !item.conflict)

  // EventHour records on relevant dates, bound via 1-hour interval H = [recordedAt, recordedAt + 1h)
  const eventHoursOnDates = dataset.eventHours
    .filter((item) => relevantDates.has(item.date))
    .sort((a, b) => isoToEpochMs(a.recordedAt) - isoToEpochMs(b.recordedAt))

  const hourMs = 60 * 60 * 1000
  const approachPerformances = eventHoursOnDates.filter((item) => {
    const ms = isoToEpochMs(item.recordedAt)
    return intervalsOverlap(ms, ms + hourMs, accessStartMs, courseStartMs)
  })
  const classPerformances = eventHoursOnDates.filter((item) => {
    const ms = isoToEpochMs(item.recordedAt)
    return intervalsOverlap(ms, ms + hourMs, courseStartMs, courseEndMs)
  })

  const overlappingMap = new Map<string, EventHour>()
  for (const item of [...approachPerformances, ...classPerformances]) {
    overlappingMap.set(`${item.sourceId}|${item.recordedAt}`, item)
  }
  const overlappingPerformances = [...overlappingMap.values()].sort(
    (a, b) => isoToEpochMs(a.recordedAt) - isoToEpochMs(b.recordedAt),
  )

  // Verified scheduled events (PRD 4.6 & 5.4)
  const overlappingVerifiedEvents: VerifiedEvent[] = []
  const unboundedVerifiedEvents: VerifiedEvent[] = []
  for (const ev of dataset.verifiedEvents) {
    const startMs = isoToEpochMs(ev.startAt)
    const startDate = epochMsToKstParts(startMs).date
    if (!ev.plannedEndAt) {
      if (relevantDates.has(startDate)) {
        unboundedVerifiedEvents.push(ev)
      }
      continue
    }
    const endMs = isoToEpochMs(ev.plannedEndAt)
    if (
      intervalsOverlap(startMs, endMs, accessStartMs, courseStartMs) ||
      intervalsOverlap(startMs, endMs, courseStartMs, courseEndMs)
    ) {
      overlappingVerifiedEvents.push(ev)
    }
  }

  // Quality flags
  const qualityFlagsSet = new Set<DataQualityFlag>()
  const relevantParking = [...approachParking, ...classParking]
  const hasConflict = relevantParking.some((item) => item.conflict)
  if (hasConflict) qualityFlagsSet.add('CONFLICT_PARKING')
  if (zoneParkingOnDates.length === 0) qualityFlagsSet.add('NO_PARKING_RECORD')

  if (crossesPreviousDay) {
    const prevDate = accessStartParts.date
    const hasPrevParking = normalizedParking.some((r) => r.zone === zone && r.date === prevDate)
    const hasPrevEvents = dataset.eventHours.some((e) => e.date === prevDate)
    if (!hasPrevParking && !hasPrevEvents) {
      qualityFlagsSet.add('PREVIOUS_DAY_DATA_MISSING')
    }
  }

  const eventRange = dataset.manifest.eventDataRange
  if (
    (eventRange.start && date < eventRange.start) ||
    (eventRange.end && date > eventRange.end)
  ) {
    qualityFlagsSet.add('OUT_OF_EVENT_DATA_RANGE')
  }

  // Detect missing hourly slots covering [accessStartMs, courseEndMs)
  const expectedSlots = getHourSlotsOverlapping(accessStartMs, courseEndMs)
  const presentSlotMs = new Set(
    eventHoursOnDates.map((item) => isoToEpochMs(item.recordedAt)),
  )
  const missingEventHours: string[] = []
  for (const slot of expectedSlots) {
    if (!presentSlotMs.has(slot.epochMs)) {
      missingEventHours.push(slot.label)
    }
  }
  if (missingEventHours.length > 0) {
    qualityFlagsSet.add('MISSING_EVENT_SLOT')
  }

  for (const item of overlappingPerformances) {
    if (item.state === 'EMPTY_NAME') qualityFlagsSet.add('EMPTY_EVENT_NAME')
    if (item.state === 'INVALID') qualityFlagsSet.add('INVALID_EVENT_RECORD')
    if (item.state === 'PREVIEW_OMITTED') qualityFlagsSet.add('PREVIEW_EVENT_NAME_OMITTED')
  }

  if (courseEligibility === 'INDEFINITE_END') qualityFlagsSet.add('INDEFINITE_COURSE_END')
  if (courseEligibility === 'CONDITIONAL_WEEKDAY') qualityFlagsSet.add('CONDITIONAL_WEEKDAY')
  if (courseEligibility === 'OPEN_USE') qualityFlagsSet.add('OPEN_USE_COURSE')
  if (courseEligibility === 'VERSION_CONFLICT') qualityFlagsSet.add('COURSE_VERSION_CONFLICT')

  // Confirmed event overlap requires RECORDED_NAME (with non-empty text) or verified scheduled event with end time
  const hasConfirmedEventOverlap =
    overlappingPerformances.some(
      (item) => item.state === 'RECORDED_NAME' && Boolean(item.eventNamesRaw?.trim()),
    ) || overlappingVerifiedEvents.length > 0

  const isConfirmedRegularCourse = courseEligibility === 'CONFIRMED'

  const hasAccessConcern =
    isConfirmedRegularCourse &&
    validApproachParking.some((item) => item.status === '혼잡' || item.status === '만차')

  const hasDuringClassConcern =
    isConfirmedRegularCourse &&
    validClassParking.some((item) => item.status === '혼잡' || item.status === '만차')

  const judgementCodes: JudgementCode[] = []

  if (!isConfirmedRegularCourse) {
    judgementCodes.push('INSUFFICIENT')
  } else {
    if (hasAccessConcern && hasConfirmedEventOverlap) {
      judgementCodes.push('REVIEW_ACCESS')
    } else if (hasAccessConcern && !hasConfirmedEventOverlap) {
      judgementCodes.push('PARKING_ONLY')
    }

    if (hasDuringClassConcern) {
      judgementCodes.push('DURING_CLASS')
    }

    if (hasConfirmedEventOverlap && !hasAccessConcern) {
      judgementCodes.push('EVENT_OVERLAP')
    }

    if (judgementCodes.length === 0) {
      const hasValidNonUnknownParking =
        validApproachParking.some((r) => r.status !== 'UNKNOWN') ||
        validClassParking.some((r) => r.status !== 'UNKNOWN')
      const allRelevantParkingConflicted =
        relevantParking.length > 0 &&
        validApproachParking.length === 0 &&
        validClassParking.length === 0
      const hasAnyObservedEventSlot = overlappingPerformances.some(
        (e) => e.state === 'RECORDED_NAME' || e.state === 'EMPTY_NAME',
      )

      if (
        allRelevantParkingConflicted ||
        (!hasValidNonUnknownParking && !hasAnyObservedEventSlot && overlappingVerifiedEvents.length === 0)
      ) {
        judgementCodes.push('INSUFFICIENT')
      } else {
        judgementCodes.push('NO_OBSERVED_OVERLAP')
      }
    }
  }

  const primaryJudgement = judgementCodes[0] ?? 'INSUFFICIENT'
  const judgements = judgementCodes.map((code) => JUDGEMENT_LABELS[code])

  return {
    mode: dataset.mode,
    date,
    zone,
    course,
    courseEligibility,
    courseEligibilityReasons,
    accessStartMs,
    courseStartMs,
    courseEndMs,
    accessStartDate: accessStartParts.date,
    accessStart: accessStartParts.timeHHMM,
    accessEnd: course.startTime,
    courseEndDate,
    crossesPreviousDay,
    crossesNextDay,
    parking: zoneParkingOnDates,
    performances: eventHoursOnDates,
    approachParking,
    classParking,
    validApproachParking,
    validClassParking,
    otherParking,
    approachPerformances,
    classPerformances,
    overlappingPerformances,
    overlappingVerifiedEvents,
    unboundedVerifiedEvents,
    missingEventHours,
    judgementCodes,
    judgements,
    primaryJudgement,
    qualityFlags: [...qualityFlagsSet],
    hasConflict,
    hasAccessConcern,
    hasDuringClassConcern,
    hasConfirmedEventOverlap,
  }
}

export function analyzeVisit(
  date: string,
  selector: CourseSelector,
  options?: { zone?: string; dataset?: VisitDataset },
): AnalysisResult | null {
  return analyzeVisitWithData(options?.dataset ?? previewDataset, date, selector, {
    zone: options?.zone,
  })
}
