/**
 * All date and time calculations are strictly anchored to Asia/Seoul (UTC+09:00),
 * independent of the runtime or browser's local timezone.
 */

const KST_OFFSET_MS = 9 * 60 * 60 * 1000
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/

export function isValidDateString(date: string): boolean {
  const match = DATE_RE.exec(date)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const d = new Date(Date.UTC(year, month - 1, day))
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  )
}

export function isValidTimeString(time: string): boolean {
  const match = TIME_RE.exec(time)
  if (!match) return false
  const h = Number(match[1])
  const m = Number(match[2])
  const s = match[3] ? Number(match[3]) : 0
  return h >= 0 && h <= 23 && m >= 0 && m <= 59 && s >= 0 && s <= 59
}

export function normalizeTimeHHMMSS(time: string): string {
  const match = TIME_RE.exec(time.trim())
  if (!match) return time
  const h = match[1]
  const m = match[2]
  const s = match[3] ?? '00'
  return `${h}:${m}:${s}`
}

/**
 * Convert YYYY-MM-DD and HH:mm(:ss) in KST to epoch milliseconds.
 */
export function kstToEpochMs(date: string, time: string): number {
  const dMatch = DATE_RE.exec(date)
  const tMatch = TIME_RE.exec(time)
  if (!dMatch || !tMatch) {
    throw new Error(`Invalid KST date/time: ${date} ${time}`)
  }
  const year = Number(dMatch[1])
  const month = Number(dMatch[2])
  const day = Number(dMatch[3])
  const hour = Number(tMatch[1])
  const minute = Number(tMatch[2])
  const second = tMatch[3] ? Number(tMatch[3]) : 0
  return Date.UTC(year, month - 1, day, hour, minute, second) - KST_OFFSET_MS
}

/**
 * Parse an ISO-8601 timestamp (e.g. 2025-05-25T16:00:00+09:00) to epoch ms.
 */
export function isoToEpochMs(iso: string): number {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid ISO timestamp: ${iso}`)
  }
  return ms
}

/**
 * Convert epoch ms back to KST date/time parts.
 */
export function epochMsToKstParts(epochMs: number): {
  date: string
  time: string
  timeHHMM: string
  hour: number
  minute: number
  second: number
  iso: string
} {
  const kst = new Date(epochMs + KST_OFFSET_MS)
  const year = kst.getUTCFullYear()
  const month = String(kst.getUTCMonth() + 1).padStart(2, '0')
  const day = String(kst.getUTCDate()).padStart(2, '0')
  const hour = kst.getUTCHours()
  const minute = kst.getUTCMinutes()
  const second = kst.getUTCSeconds()
  const date = `${year}-${month}-${day}`
  const timeHHMM = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  const time = `${timeHHMM}:${String(second).padStart(2, '0')}`
  return {
    date,
    time,
    timeHHMM,
    hour,
    minute,
    second,
    iso: `${date}T${time}+09:00`,
  }
}

export function buildKstIso(date: string, time: string): string {
  return `${date}T${normalizeTimeHHMMSS(time)}+09:00`
}

/**
 * Shift a YYYY-MM-DD date by deltaDays (can be negative, e.g. -1 for previous day).
 */
export function shiftDate(date: string, deltaDays: number): string {
  const match = DATE_RE.exec(date)
  if (!match) throw new Error(`Invalid date: ${date}`)
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays))
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * Return ISO weekday (1 = Monday ... 7 = Sunday) for a YYYY-MM-DD date in KST.
 */
export function getIsoWeekday(date: string): number {
  const match = DATE_RE.exec(date)
  if (!match) throw new Error(`Invalid date: ${date}`)
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  const jsDay = d.getUTCDay() // 0 = Sun, 1 = Mon, ... 6 = Sat
  return jsDay === 0 ? 7 : jsDay
}

export function formatKoreanDate(date: string): string {
  if (!isValidDateString(date)) return date
  const [year, month, day] = date.split('-').map(Number)
  const weekday = new Intl.DateTimeFormat('ko-KR', {
    weekday: 'long',
    timeZone: 'Asia/Seoul',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)))
  return `${year}년 ${month}월 ${day}일 ${weekday}`
}

export function timeToSeconds(value: string): number {
  const [hours, minutes, seconds = '0'] = value.split(':')
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

export function secondsToTime(value: number): string {
  const normalized = ((value % 86400) + 86400) % 86400
  const hour = Math.floor(normalized / 3600)
  const minute = Math.floor((normalized % 3600) / 60)
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/**
 * Format signed time difference (courseStartMs - recordMs) accurately.
 * - Positive (record before course start): "시작 24분 35초 전"
 * - Negative (record after course start):  "시작 8분 03초 후"
 * - Zero:                                  "강좌 시작 정각"
 */
export function formatTimeDifference(courseStartMs: number, recordMs: number): {
  diffSeconds: number
  absMinutes: number
  absSeconds: number
  relation: 'before' | 'after' | 'exact'
  label: string
  /** Mathematically accurate subtraction expression with positive result */
  formula: string
} {
  const diffSeconds = Math.round((courseStartMs - recordMs) / 1000)
  const abs = Math.abs(diffSeconds)
  const absMinutes = Math.floor(abs / 60)
  const absSeconds = abs % 60
  const startParts = epochMsToKstParts(courseStartMs)
  const recordParts = epochMsToKstParts(recordMs)
  const sameDate = startParts.date === recordParts.date
  const startLabel = sameDate ? startParts.time : `${startParts.date} ${startParts.time}`
  const recordLabel = sameDate ? recordParts.time : `${recordParts.date} ${recordParts.time}`
  const durationText = `${absMinutes}분 ${String(absSeconds).padStart(2, '0')}초`

  if (diffSeconds > 0) {
    return {
      diffSeconds,
      absMinutes,
      absSeconds,
      relation: 'before',
      label: `시작 ${durationText} 전`,
      formula: `${startLabel} − ${recordLabel} = ${durationText}`,
    }
  }
  if (diffSeconds < 0) {
    return {
      diffSeconds,
      absMinutes,
      absSeconds,
      relation: 'after',
      label: `시작 ${durationText} 후`,
      formula: `${recordLabel} − ${startLabel} = ${durationText}`,
    }
  }
  return {
    diffSeconds: 0,
    absMinutes: 0,
    absSeconds: 0,
    relation: 'exact',
    label: '강좌 시작 정각',
    formula: `${startLabel} − ${recordLabel} = 0분 00초`,
  }
}

/**
 * Interval overlap check per PRD 5.4:
 * [aStart, aEnd) overlaps [bStart, bEnd) iff aStart < bEnd && bStart < aEnd.
 * Intervals touching only at boundary do NOT overlap.
 */
export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd
}

/**
 * Point-in-interval check per PRD 5.4:
 * Point P is in [start, end) iff start <= P < end.
 */
export function pointInInterval(point: number, start: number, end: number): boolean {
  return point >= start && point < end
}
