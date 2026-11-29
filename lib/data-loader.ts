import fs from 'node:fs'
import path from 'node:path'
import { previewDataset } from './fixture-data'
import type {
  Course,
  DataManifest,
  EventHour,
  ParkingRecord,
  QualityReport,
  VerifiedEvent,
  VisitDataset,
} from './types'

const PROCESSED_DIR = path.join(process.cwd(), 'data', 'processed')

function readJsonFile<T>(filename: string): T | null {
  const fullPath = path.join(PROCESSED_DIR, filename)
  if (!fs.existsSync(fullPath)) return null
  const raw = fs.readFileSync(fullPath, 'utf-8')
  return JSON.parse(raw) as T
}

function isValidProcessedBundle(
  manifest: DataManifest | null,
  courses: Course[] | null,
  parkingRecords: ParkingRecord[] | null,
  eventHours: EventHour[] | null,
): boolean {
  if (!manifest || manifest.mode !== 'processed') return false
  if (!Array.isArray(courses) || !Array.isArray(parkingRecords) || !Array.isArray(eventHours)) {
    return false
  }
  return courses.length > 0 && parkingRecords.length > 0 && eventHours.length > 0
}

let cachedDataset: VisitDataset | null = null

/**
 * Server-side data loader:
 * - Loads validated processed JSON files from data/processed/ when present.
 * - Falls back cleanly to PRD preview fixture when raw data has not been placed/preprocessed yet.
 */
export function loadVisitDataset(options?: { bypassCache?: boolean }): VisitDataset {
  if (cachedDataset && !options?.bypassCache) {
    return cachedDataset
  }

  try {
    const manifest = readJsonFile<DataManifest>('manifest.json')
    const courses = readJsonFile<Course[]>('courses.json')
    const parkingRecords = readJsonFile<ParkingRecord[]>('parking-records.json')
    const eventHours = readJsonFile<EventHour[]>('event-hours.json')
    const verifiedEvents = readJsonFile<VerifiedEvent[]>('verified-events.json') ?? []
    const qualityReport = readJsonFile<QualityReport>('quality-report.json')

    if (isValidProcessedBundle(manifest, courses, parkingRecords, eventHours)) {
      cachedDataset = {
        mode: 'processed',
        courses: courses!,
        parkingRecords: parkingRecords!,
        eventHours: eventHours!,
        verifiedEvents,
        manifest: manifest!,
        qualityReport,
      }
      return cachedDataset
    }
  } catch {
    // Fall back to preview dataset if processed files are unreadable or corrupt
  }

  cachedDataset = previewDataset
  return cachedDataset
}
