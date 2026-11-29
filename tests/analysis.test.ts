import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  analyzeVisitWithData,
  getCourseMatchesForDate,
  normalizeParkingConflicts,
} from '../lib/analysis'
import {
  formatTimeDifference,
  intervalsOverlap,
  isoToEpochMs,
  pointInInterval,
} from '../lib/date-time'
import { previewDataset } from '../lib/fixture-data'
import type { Course, EventHour, ParkingRecord, VisitDataset } from '../lib/types'

function makeSyntheticDataset(overrides: Partial<VisitDataset>): VisitDataset {
  return {
    mode: 'processed',
    courses: [],
    parkingRecords: [],
    eventHours: [],
    verifiedEvents: [],
    manifest: {
      ...previewDataset.manifest,
      mode: 'processed',
      dateRange: { start: '2025-01-01', end: '2026-12-31' },
      eventDataRange: { start: '2025-01-01', end: '2025-12-31' },
      parkingDataRange: { start: '2025-01-01', end: '2026-12-31' },
      missingRawFiles: [],
    },
    qualityReport: null,
    ...overrides,
  }
}

function makeCourse(partial: Partial<Course>): Course {
  return {
    sourceRowId: 'syn-1',
    courseId: 'C100',
    subId: '1',
    versionKey: 'C100::1::syn-1',
    sport: '농구',
    title: '테스트 농구',
    startTime: '16:30',
    endTime: '18:00',
    weekdays: [7],
    optionalWeekdays: [],
    capacity: 30,
    validFrom: '2025-01-01',
    validTo: '2025-12-31',
    isIndefiniteEnd: false,
    referenceMonth: '2025-05',
    scheduleKind: 'FIXED_CLASS',
    source: { datasetId: 'test', datasetName: '테스트 강좌' },
    ...partial,
  }
}

function makeParking(partial: Partial<ParkingRecord>): ParkingRecord {
  const date = partial.date ?? '2025-05-25'
  const time = partial.time ?? '16:05:25'
  return {
    sourceRowId: 'p-1',
    serial: 1,
    parkingId: 'P5',
    zone: 'P5',
    date,
    time,
    recordedAt: `${date}T${time}+09:00`,
    status: '만차',
    conflict: false,
    source: { datasetId: 'test', datasetName: '테스트 주차' },
    ...partial,
  }
}

function makeEventHour(partial: Partial<EventHour>): EventHour {
  const date = partial.date ?? '2025-05-25'
  const time = partial.time ?? '16:00'
  return {
    sourceId: 'e-1',
    date,
    time,
    recordedAt: `${date}T${time}:00+09:00`,
    eventNamesRaw: '테스트 공연',
    audienceValue: 5000,
    state: 'RECORDED_NAME',
    source: { datasetId: 'test', datasetName: '테스트 공연' },
    ...partial,
  }
}

describe('PRD Case A & Case B verification', () => {
  it('T01 / AC05: Case A (2025-05-25, 1013791/40) reproduces REVIEW_ACCESS, 24m35s diff, and 16:00 event overlap', () => {
    const result = analyzeVisitWithData(
      previewDataset,
      '2025-05-25',
      { courseId: '1013791', subId: '40' },
      { zone: 'P5' },
    )
    assert.ok(result)
    assert.equal(result.primaryJudgement, 'REVIEW_ACCESS')
    assert.deepEqual(result.judgementCodes, ['REVIEW_ACCESS'])
    assert.equal(result.approachParking.length, 1)
    assert.equal(result.approachParking[0].serial, 319)
    assert.equal(result.approachParking[0].status, '만차')

    const diff = formatTimeDifference(result.courseStartMs, isoToEpochMs(result.approachParking[0].recordedAt))
    assert.equal(diff.diffSeconds, 1475)
    assert.equal(diff.relation, 'before')
    assert.equal(diff.formula, '16:30:00 − 16:05:25 = 24분 35초')

    // Review B: 16:00 event [16:00, 17:00) overlaps both approach [16:00, 16:30) and class [16:30, 18:00)
    assert.equal(result.approachPerformances.length, 1)
    assert.equal(result.classPerformances.length, 1)
    assert.equal(result.approachPerformances[0].audienceValue, 6113)
  })

  it('T02 / AC06: Case B 15:00 (2025-08-03, 1013790/44) classifies 15:08:03 full as DURING_CLASS with accurate formula', () => {
    const result = analyzeVisitWithData(
      previewDataset,
      '2025-08-03',
      { courseId: '1013790', subId: '44' },
      { zone: 'P5' },
    )
    assert.ok(result)
    assert.equal(result.hasAccessConcern, false)
    assert.equal(result.hasDuringClassConcern, true)
    assert.ok(result.judgementCodes.includes('DURING_CLASS'))
    assert.equal(result.approachParking.length, 0)
    assert.equal(result.classParking.length, 1)
    assert.equal(result.classParking[0].serial, 429)

    // Review H: formula must show 15:08:03 - 15:00:00 = 8분 03초 (after start)
    const diff = formatTimeDifference(result.courseStartMs, isoToEpochMs(result.classParking[0].recordedAt))
    assert.equal(diff.diffSeconds, -483)
    assert.equal(diff.relation, 'after')
    assert.equal(diff.formula, '15:08:03 − 15:00:00 = 8분 03초')
  })

  it('T03 / AC06: Case B 16:30 (2025-08-03, 1013791/40) excludes 15:08:03 full from approach window', () => {
    const result = analyzeVisitWithData(
      previewDataset,
      '2025-08-03',
      { courseId: '1013791', subId: '40' },
      { zone: 'P5' },
    )
    assert.ok(result)
    assert.equal(result.approachParking.length, 0)
    assert.equal(result.classParking.length, 0)
    assert.equal(result.otherParking.length, 2)
    assert.equal(result.hasAccessConcern, false)
    assert.equal(result.primaryJudgement, 'EVENT_OVERLAP')
    // T11: audience values remain per-hour, never summed to 105,592
    assert.ok(result.overlappingPerformances.every((e) => e.audienceValue === 26398))
  })
})

describe('Interval & boundary conditions (PRD 5.4, 10.2 & Review Report)', () => {
  it('T04: adjacent intervals [16:00, 16:30) and [16:30, 18:00) do not overlap', () => {
    const aStart = isoToEpochMs('2025-05-25T16:00:00+09:00')
    const aEnd = isoToEpochMs('2025-05-25T16:30:00+09:00')
    const cEnd = isoToEpochMs('2025-05-25T18:00:00+09:00')
    assert.equal(intervalsOverlap(aStart, aEnd, aEnd, cEnd), false)
  })

  it('T05: point 16:00 is in [16:00, 16:30) and 16:30 is in [16:30, 18:00)', () => {
    const aStart = isoToEpochMs('2025-05-25T16:00:00+09:00')
    const aEnd = isoToEpochMs('2025-05-25T16:30:00+09:00')
    const cEnd = isoToEpochMs('2025-05-25T18:00:00+09:00')
    assert.equal(pointInInterval(aStart, aStart, aEnd), true)
    assert.equal(pointInInterval(aEnd, aStart, aEnd), false)
    assert.equal(pointInInterval(aEnd, aEnd, cEnd), true)
  })

  it('Review C: full parking in approach without event evidence yields PARKING_ONLY (not REVIEW_ACCESS)', () => {
    const ds = makeSyntheticDataset({
      courses: [makeCourse({})],
      parkingRecords: [makeParking({ status: '만차', time: '16:10:00' })],
      eventHours: [],
    })
    const res = analyzeVisitWithData(ds, '2025-05-25', { courseId: 'C100', subId: '1' })
    assert.ok(res)
    assert.equal(res.primaryJudgement, 'PARKING_ONLY')
    assert.deepEqual(res.judgementCodes, ['PARKING_ONLY'])
    assert.ok(res.qualityFlags.includes('MISSING_EVENT_SLOT'))
  })

  it('Review C & T10: EMPTY_NAME event hour does not trigger EVENT_OVERLAP', () => {
    const ds = makeSyntheticDataset({
      courses: [makeCourse({})],
      parkingRecords: [],
      eventHours: [
        makeEventHour({ time: '16:00', eventNamesRaw: null, state: 'EMPTY_NAME', audienceValue: null }),
        makeEventHour({ sourceId: 'e-2', time: '17:00', eventNamesRaw: null, state: 'EMPTY_NAME', audienceValue: null }),
      ],
    })
    const res = analyzeVisitWithData(ds, '2025-05-25', { courseId: 'C100', subId: '1' })
    assert.ok(res)
    assert.equal(res.hasConfirmedEventOverlap, false)
    assert.equal(res.primaryJudgement, 'NO_OBSERVED_OVERLAP')
    assert.ok(res.qualityFlags.includes('EMPTY_EVENT_NAME'))
    assert.ok(res.qualityFlags.includes('NO_PARKING_RECORD'))
  })

  it('Review D & T09: conflicting parking records are excluded from confirmed judgement and conflict-only yields INSUFFICIENT', () => {
    const ds = makeSyntheticDataset({
      courses: [makeCourse({})],
      parkingRecords: [
        makeParking({ sourceRowId: 'p1', serial: 1, time: '16:10:00', status: '혼잡' }),
        makeParking({ sourceRowId: 'p2', serial: 2, time: '16:10:00', status: '만차' }),
      ],
      eventHours: [],
    })
    const res = analyzeVisitWithData(ds, '2025-05-25', { courseId: 'C100', subId: '1' })
    assert.ok(res)
    assert.equal(res.hasConflict, true)
    assert.equal(res.hasAccessConcern, false)
    assert.equal(res.approachParking.length, 2)
    assert.equal(res.validApproachParking.length, 0)
    assert.equal(res.primaryJudgement, 'INSUFFICIENT')
    assert.ok(res.qualityFlags.includes('CONFLICT_PARKING'))

    // Verify conflict flag survives filtering when normalized beforehand
    const normalized = normalizeParkingConflicts(ds.parkingRecords)
    const onlyFull = normalized.filter((r) => r.status === '만차')
    assert.equal(onlyFull.length, 1)
    assert.equal(onlyFull[0].conflict, true)
  })

  it('Review E: P1 parking record is excluded when analyzing P5', () => {
    const ds = makeSyntheticDataset({
      courses: [makeCourse({})],
      parkingRecords: [makeParking({ zone: 'P1', parkingId: 'P1', time: '16:10:00', status: '만차' })],
      eventHours: [],
    })
    const res = analyzeVisitWithData(ds, '2025-05-25', { courseId: 'C100', subId: '1' }, { zone: 'P5' })
    assert.ok(res)
    assert.equal(res.approachParking.length, 0)
    assert.equal(res.hasAccessConcern, false)
    assert.equal(res.primaryJudgement, 'INSUFFICIENT')
  })

  it('Review G: midnight-crossing course (00:15) includes previous day 23:55 parking in approach window', () => {
    const ds = makeSyntheticDataset({
      courses: [
        makeCourse({
          startTime: '00:15',
          endTime: '01:15',
          weekdays: [7],
        }),
      ],
      parkingRecords: [
        makeParking({
          date: '2025-05-24',
          time: '23:55:00',
          status: '만차',
        }),
      ],
      eventHours: [
        makeEventHour({
          date: '2025-05-24',
          time: '23:00',
          eventNamesRaw: '심야 공연',
        }),
      ],
    })
    const res = analyzeVisitWithData(ds, '2025-05-25', { courseId: 'C100', subId: '1' })
    assert.ok(res)
    assert.equal(res.crossesPreviousDay, true)
    assert.equal(res.accessStartDate, '2025-05-24')
    assert.equal(res.accessStart, '23:45')
    assert.equal(res.approachParking.length, 1)
    assert.equal(res.primaryJudgement, 'REVIEW_ACCESS')
  })

  it('Review F & T06/T07/T08: subId disambiguation, weekday filter, conditional weekday, 9999-12-31, OPEN_USE', () => {
    const ds = makeSyntheticDataset({
      courses: [
        makeCourse({ sourceRowId: 'r1', courseId: '1013791', subId: '40', versionKey: '1013791::40::r1', startTime: '16:30', endTime: '18:00', weekdays: [7] }),
        makeCourse({ sourceRowId: 'r2', courseId: '1013791', subId: '99', versionKey: '1013791::99::r2', startTime: '10:00', endTime: '11:30', weekdays: [7] }),
        makeCourse({ sourceRowId: 'r3', courseId: 'MON1', subId: '1', versionKey: 'MON1::1::r3', weekdays: [1] }),
        makeCourse({ sourceRowId: 'r4', courseId: 'COND1', subId: '1', versionKey: 'COND1::1::r4', weekdays: [1], optionalWeekdays: [7] }),
        makeCourse({ sourceRowId: 'r5', courseId: 'INDEF1', subId: '1', versionKey: 'INDEF1::1::r5', weekdays: [7], validTo: null, isIndefiniteEnd: true }),
        makeCourse({ sourceRowId: 'r6', courseId: 'OPEN1', subId: '1', versionKey: 'OPEN1::1::r6', weekdays: [7], scheduleKind: 'OPEN_USE' }),
      ],
    })

    // 2025-05-25 is Sunday (ISO 7)
    const matches = getCourseMatchesForDate('2025-05-25', '전체', ds)
    assert.deepEqual(
      matches.confirmed.map((c) => `${c.courseId}/${c.subId}`),
      ['1013791/99', '1013791/40'],
    )
    assert.equal(matches.uncertain.length, 3)
    assert.ok(matches.uncertain.some((u) => u.course.courseId === 'COND1' && u.status === 'CONDITIONAL_WEEKDAY'))
    assert.ok(matches.uncertain.some((u) => u.course.courseId === 'INDEF1' && u.status === 'INDEFINITE_END'))
    assert.ok(matches.uncertain.some((u) => u.course.courseId === 'OPEN1' && u.status === 'OPEN_USE'))

    // Selecting subId=99 returns subId=99 (not subId=40)
    const res99 = analyzeVisitWithData(ds, '2025-05-25', { courseId: '1013791', subId: '99' })
    assert.ok(res99)
    assert.equal(res99.course.subId, '99')
    assert.equal(res99.course.startTime, '10:00')

    // T06: Monday course queried on Sunday returns null
    const resMon = analyzeVisitWithData(ds, '2025-05-25', { courseId: 'MON1', subId: '1' })
    assert.equal(resMon, null)

    // OPEN_USE does not apply 30-min access rule -> INSUFFICIENT
    const resOpen = analyzeVisitWithData(ds, '2025-05-25', { courseId: 'OPEN1', subId: '1' })
    assert.ok(resOpen)
    assert.equal(resOpen.primaryJudgement, 'INSUFFICIENT')
    assert.ok(resOpen.qualityFlags.includes('OPEN_USE_COURSE'))
  })

  it('T14: verified event without plannedEndAt is not treated as overlapping interval', () => {
    const ds = makeSyntheticDataset({
      courses: [makeCourse({})],
      verifiedEvents: [
        {
          id: 've-1',
          name: '종료 미상 공연',
          venue: 'KSPO DOME',
          startAt: '2025-05-25T16:00:00+09:00',
          plannedEndAt: null,
          durationMinutes: null,
          source: { datasetId: 'test', datasetName: '공식 일정' },
        },
      ],
    })
    const res = analyzeVisitWithData(ds, '2025-05-25', { courseId: 'C100', subId: '1' })
    assert.ok(res)
    assert.equal(res.overlappingVerifiedEvents.length, 0)
    assert.equal(res.unboundedVerifiedEvents.length, 1)
    assert.equal(res.hasConfirmedEventOverlap, false)
  })
})
