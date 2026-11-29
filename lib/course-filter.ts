import { getIsoWeekday, isValidDateString, timeToSeconds } from './date-time'
import type { Course, DataMode } from './types'

export type CourseEligibilityStatus =
  | 'CONFIRMED'
  | 'CONDITIONAL_WEEKDAY'
  | 'INDEFINITE_END'
  | 'VERSION_CONFLICT'
  | 'OPEN_USE'

export type CourseMatch = {
  course: Course
  status: CourseEligibilityStatus
  reasons: string[]
}

export type CoursesForDateResult = {
  confirmed: Course[]
  uncertain: CourseMatch[]
}

function isWithinDateRange(course: Course, date: string, mode: DataMode): boolean {
  if (mode === 'preview' && course.previewDates && !course.previewDates.includes(date)) {
    return false
  }
  if (date < course.validFrom) return false
  if (course.validTo && date > course.validTo) return false
  return true
}

function sortCourses(list: Course[]): Course[] {
  return [...list].sort((a, b) => {
    const byStart = timeToSeconds(a.startTime) - timeToSeconds(b.startTime)
    if (byStart !== 0) return byStart
    const bySport = a.sport.localeCompare(b.sport, 'ko-KR')
    if (bySport !== 0) return bySport
    const byTitle = a.title.localeCompare(b.title, 'ko-KR')
    if (byTitle !== 0) return byTitle
    return a.subId.localeCompare(b.subId, 'ko-KR')
  })
}

/**
 * Evaluate all courses for a given date D per PRD 4.4 and 5.3:
 * - validFrom <= D <= validTo (9999-12-31 is treated as indefinite/unverified end)
 * - D's ISO weekday must be in confirmed weekdays
 * - Conditional weekdays such as (토), (일) are separated into uncertain
 * - Duplicate conflicting active versions of the same (courseId, subId) on D
 *   are separated into uncertain instead of arbitrarily picking one
 * - OPEN_USE courses are separated or flagged so 30-min access rule is not applied
 */
export function evaluateCoursesForDate(
  courses: Course[],
  date: string,
  options?: { sport?: string; mode?: DataMode; snapshotMaxDate?: string | null },
): CoursesForDateResult {
  if (!isValidDateString(date)) {
    return { confirmed: [], uncertain: [] }
  }

  const sport = options?.sport ?? '전체'
  const mode = options?.mode ?? 'processed'
  const snapshotMaxDate = options?.snapshotMaxDate ?? null
  const weekday = getIsoWeekday(date)

  const candidates = courses.filter((course) => {
    if (sport !== '전체' && course.sport !== sport) return false
    if (!isWithinDateRange(course, date, mode)) return false
    const inConfirmed = course.weekdays.includes(weekday)
    const inOptional = course.optionalWeekdays.includes(weekday)
    return inConfirmed || inOptional
  })

  // Detect conflicting active versions for the same (courseId, subId) on date D
  // Two rows conflict if they share courseId+subId on the same date with different times, weekdays, or titles.
  const byCourseSub = new Map<string, Course[]>()
  for (const course of candidates) {
    if (!course.weekdays.includes(weekday)) continue
    const key = `${course.courseId}::${course.subId}`
    const group = byCourseSub.get(key)
    if (group) group.push(course)
    else byCourseSub.set(key, [course])
  }

  const conflictingKeys = new Set<string>()
  for (const [key, group] of byCourseSub.entries()) {
    if (group.length <= 1) continue
    const signatures = new Set(
      group.map((c) => `${c.startTime}-${c.endTime}|${c.title}|${c.scheduleKind}`),
    )
    if (signatures.size > 1) {
      conflictingKeys.add(key)
    }
  }

  const confirmed: Course[] = []
  const uncertain: CourseMatch[] = []
  const seenConfirmedKey = new Set<string>()

  for (const course of sortCourses(candidates)) {
    const key = `${course.courseId}::${course.subId}`
    const reasons: string[] = []
    const inConfirmedDay = course.weekdays.includes(weekday)
    const inOptionalDay = course.optionalWeekdays.includes(weekday)

    if (!inConfirmedDay && inOptionalDay) {
      reasons.push('조건부 요일((토)/(일) 등) 강좌로 기본 확정 목록에서 제외되었습니다.')
      uncertain.push({ course, status: 'CONDITIONAL_WEEKDAY', reasons })
      continue
    }

    if (course.hasVersionConflict || conflictingKeys.has(key)) {
      reasons.push('동일 강좌 ID·서브 ID에 상충하는 운영 버전이 존재하여 별도 검토 대상으로 분리되었습니다.')
      uncertain.push({ course, status: 'VERSION_CONFLICT', reasons })
      continue
    }

    if (course.isIndefiniteEnd || course.validTo === null) {
      const outsideSnapshot = snapshotMaxDate ? date > snapshotMaxDate : false
      reasons.push(
        outsideSnapshot
          ? '운영 종료일이 미정(9999-12-31)이며 스냅샷 범위 밖으로 최신 운영 여부가 미확인입니다.'
          : '운영 종료일이 미정(9999-12-31)으로 표기되어 최신 운영 여부가 미확인입니다.',
      )
      uncertain.push({ course, status: 'INDEFINITE_END', reasons })
      continue
    }

    if (course.scheduleKind === 'OPEN_USE') {
      reasons.push('자유이용형 강좌로 정규 강습 시작 전 30분 판정을 적용하지 않습니다.')
      uncertain.push({ course, status: 'OPEN_USE', reasons })
      continue
    }

    // Deduplicate identical rows of the same courseId+subId (e.g. different referenceMonth snapshots with identical schedule)
    const dedupKey = `${key}|${course.startTime}-${course.endTime}|${course.title}`
    if (seenConfirmedKey.has(dedupKey)) {
      continue
    }
    seenConfirmedKey.add(dedupKey)
    confirmed.push(course)
  }

  return { confirmed, uncertain }
}

/**
 * Resolve a specific course selection on date D using versionKey or (courseId, subId).
 * Never silently returns a different subId when subId is specified.
 */
export function resolveCourseForDate(
  courses: Course[],
  date: string,
  selector: { versionKey?: string; courseId?: string; subId?: string },
  options?: { mode?: DataMode; snapshotMaxDate?: string | null },
): { match: Course | null; uncertainMatch: CourseMatch | null } {
  const { confirmed, uncertain } = evaluateCoursesForDate(courses, date, {
    sport: '전체',
    mode: options?.mode,
    snapshotMaxDate: options?.snapshotMaxDate,
  })

  const matchesSelector = (course: Course): boolean => {
    if (selector.versionKey) {
      return course.versionKey === selector.versionKey
    }
    if (selector.courseId && selector.subId !== undefined) {
      return course.courseId === selector.courseId && course.subId === selector.subId
    }
    if (selector.courseId) {
      return course.courseId === selector.courseId
    }
    return false
  }

  const confirmedMatches = confirmed.filter(matchesSelector)
  if (confirmedMatches.length === 1) {
    return { match: confirmedMatches[0], uncertainMatch: null }
  }
  if (confirmedMatches.length > 1) {
    // Ambiguous selection without subId -> do not arbitrarily pick one
    return {
      match: null,
      uncertainMatch: {
        course: confirmedMatches[0],
        status: 'VERSION_CONFLICT',
        reasons: ['동일 강좌 ID에 여러 서브 ID가 존재합니다. 정확한 강좌 버전을 선택해 주세요.'],
      },
    }
  }

  const uncertainFound = uncertain.find((item) => matchesSelector(item.course)) ?? null
  return { match: null, uncertainMatch: uncertainFound }
}

export function getAvailableSports(courses: Course[], date?: string, mode: DataMode = 'processed'): string[] {
  const source = date
    ? evaluateCoursesForDate(courses, date, { sport: '전체', mode }).confirmed
    : courses
  const sports = [...new Set(source.map((c) => c.sport).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'ko-KR'),
  )
  return ['전체', ...sports]
}
