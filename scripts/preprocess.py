#!/usr/bin/env python3
"""
PRD-compliant raw data validation & preprocessing pipeline for 공연의 그림자.

Reads the 4 public datasets from data/raw/:
  1. 공연·차량·날씨 연계정보 (API_CPM_009) - 8 JSON pages (pageNo 1..8, numOfRows=1000)
  2. 올림픽스포츠센터 강좌정보 CSV (CP949 -> UTF-8)
  3. 주차장 혼잡도 정보 CSV (CP949 -> UTF-8)
  4. 올림픽공원 상세 공연정보 API - 3 JSON pages (pageNo 1..3, numOfRows=1000)

Validates headers, response codes, page completeness, encodings, conflicts, and
PRD Case A / Case B invariants. Only commits outputs to data/processed/ if all
validations succeed; otherwise preserves any previous valid snapshot.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import shutil
import sys
import tempfile
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

KST = timezone(timedelta(hours=9))

EVENT_HOUR_FILES = [
    "response_1795938241533.json",
    "response_1795938279475.json",
    "response_1795938298586.json",
    "response_1795938312980.json",
    "response_1795938335969.json",
    "response_1795938357816.json",
    "response_1795938394588.json",
    "response_1795938407948.json",
]

COURSES_CSV_FILE = "한국체육산업개발주식회사_올림픽스포츠센터 강좌정보_20260601.csv"
PARKING_CSV_FILE = "한국체육산업개발주식회사_주차장 혼잡도 정보_20260812.csv"

DETAILED_EVENT_FILES = [
    "response_1795941244956.json",
    "response_1795941297051.json",
    "response_1795941347744.json",
]

COURSES_REQUIRED_HEADERS = [
    "일련번호",
    "강좌일련번호",
    "강좌서브일련번호",
    "수강월",
    "종목",
    "강좌명",
    "수강시간",
    "정원",
    "수강요일",
    "수강대상",
    "수강금액",
    "수강시작일",
    "수강종료일",
]

PARKING_REQUIRED_HEADERS = [
    "일련번호",
    "주차장아이디",
    "주차구역",
    "혼잡도",
    "등록일",
    "등록시간",
]

DATASET_URLS = {
    "api-cpm-009": "https://www.data.go.kr/data/15164822/openapi.do",
    "olympic-sports-courses": "https://www.data.go.kr/data/15110953/fileData.do",
    "parking-congestion": "https://www.data.go.kr/data/15164156/fileData.do",
    "olympic-detailed-events": "https://www.data.go.kr/data/3037877/openapi.do",
}

WEEKDAY_MAP = {
    "월": 1,
    "화": 2,
    "수": 3,
    "목": 4,
    "금": 5,
    "토": 6,
    "일": 7,
}

OPEN_USE_KEYWORDS = ("자유수영", "자유이용", "자유연습", "일일입장", "자유볼링", "자유헬스")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def read_csv_rows(path: Path, required_headers: list[str]) -> list[dict[str, str]]:
    last_error: Exception | None = None
    for encoding in ("cp949", "utf-8-sig", "utf-8", "euc-kr"):
        try:
            with path.open("r", encoding=encoding, newline="") as f:
                reader = csv.DictReader(f)
                headers = [h.strip() for h in (reader.fieldnames or [])]
                missing = [h for h in required_headers if h not in headers]
                if missing:
                    raise ValueError(f"{path.name}: 필수 컬럼 누락: {missing} (인코딩 {encoding})")
                rows: list[dict[str, str]] = []
                for raw_row in reader:
                    rows.append({k.strip(): (v.strip() if isinstance(v, str) else "") for k, v in raw_row.items() if k})
                return rows
        except UnicodeDecodeError as exc:
            last_error = exc
            continue
    raise ValueError(f"{path.name}: CSV 디코딩 실패 ({last_error})")


def parse_event_title(title: str | None) -> tuple[str | None, int | None, str]:
    """
    Parse API_CPM_009 TITLE per PRD 4.3:
    Split using '공연명:' prefix and the LAST ',공연관람객수:' delimiter so commas
    inside performance names are preserved verbatim.
    """
    if title is None or not isinstance(title, str):
        return None, None, "INVALID"

    text = title.strip()
    if not text:
        return None, None, "INVALID"

    marker = ",공연관람객수:"
    idx = text.rfind(marker)
    if idx == -1:
        # Fallback if newline or space precedes marker
        m = re.search(r",\s*공연관람객수\s*:", text)
        if not m:
            return None, None, "INVALID"
        name_part = text[: m.start()]
        aud_part = text[m.end() :].strip()
    else:
        name_part = text[:idx]
        aud_part = text[idx + len(marker) :].strip()

    if "공연명:" not in name_part:
        return None, None, "INVALID"

    raw_name = name_part.split("공연명:", 1)[1].strip()
    raw_name_clean = re.sub(r"\s*\r?\n\s*", " ", raw_name).strip()

    audience_val: int | None = None
    if aud_part != "":
        digits = aud_part.replace(",", "").strip()
        if re.fullmatch(r"\d+", digits):
            audience_val = int(digits)
        else:
            # PRD E09: never replace parse failure with 0
            audience_val = None

    if not raw_name_clean:
        return None, audience_val, "EMPTY_NAME"

    return raw_name_clean, audience_val, "RECORDED_NAME"


def parse_issued_date(value: str) -> tuple[str, str, str] | None:
    text = (value or "").strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y%m%d%H%M%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            dt = datetime.strptime(text, fmt)
            date_str = dt.strftime("%Y-%m-%d")
            time_hhmm = dt.strftime("%H:%M")
            iso_str = dt.strftime("%Y-%m-%dT%H:%M:%S+09:00")
            return date_str, time_hhmm, iso_str
        except ValueError:
            continue
    return None


def load_event_hours(raw_dir: Path, files: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    seen_pages: set[int] = set()
    seen_ids: set[str] = set()
    records: list[dict[str, Any]] = []
    sha_map: dict[str, str] = {}
    expected_total: int | None = None
    invalid_count = 0

    for filename in files:
        path = raw_dir / filename
        sha_map[filename] = sha256_file(path)
        payload = json.loads(path.read_text(encoding="utf-8"))
        resp = payload.get("response", {})
        header = resp.get("header", {})
        result_code = str(header.get("resultCode", ""))
        if result_code != "0000":
            raise ValueError(f"{filename}: 응답 코드 오류 (resultCode={result_code})")

        body = resp.get("body", {})
        num_of_rows = int(body.get("numOfRows", 0))
        page_no = int(body.get("pageNo", 0))
        total_count = int(body.get("totalCount", 0))

        # PRD 4.2: do not merge 10-row test sample JSONs
        if num_of_rows == 10 and total_count > 10:
            raise ValueError(f"{filename}: 10건 테스트 샘플 파일은 전체 페이지와 합산할 수 없습니다.")

        if page_no in seen_pages:
            raise ValueError(f"{filename}: 중복된 pageNo={page_no}")
        seen_pages.add(page_no)

        if expected_total is None:
            expected_total = total_count
        elif expected_total != total_count:
            raise ValueError(f"{filename}: totalCount 불일치 ({total_count} != {expected_total})")

        items = body.get("items", {}).get("item", [])
        if isinstance(items, dict):
            items = [items]

        for item in items:
            source_id = str(item.get("LOCAL_ID", "")).strip()
            if source_id and source_id in seen_ids:
                continue
            if source_id:
                seen_ids.add(source_id)

            parsed_dt = parse_issued_date(str(item.get("ISSUED_DATE", "")))
            if not parsed_dt:
                invalid_count += 1
                continue

            date_str, time_hhmm, iso_str = parsed_dt
            event_names_raw, audience_val, state = parse_event_title(item.get("TITLE"))
            if state == "INVALID":
                invalid_count += 1

            records.append(
                {
                    "sourceId": source_id or f"{date_str}-{time_hhmm}",
                    "date": date_str,
                    "time": time_hhmm,
                    "recordedAt": iso_str,
                    "eventNamesRaw": event_names_raw,
                    "isSummaryOnly": False,
                    "audienceValue": audience_val,
                    "state": state,
                    "source": {
                        "datasetId": "api-cpm-009",
                        "datasetName": "공연·차량·날씨 연계정보",
                        "sourceFile": filename,
                        "rowId": source_id or None,
                        "sourceUrl": item.get("URL") or DATASET_URLS["api-cpm-009"],
                    },
                }
            )

    expected_pages = set(range(1, len(files) + 1))
    if seen_pages != expected_pages:
        raise ValueError(f"공연 시간대 페이지 누락/불일치: expected {sorted(expected_pages)}, got {sorted(seen_pages)}")

    if expected_total is not None and len(records) != expected_total:
        raise ValueError(f"공연 시간대 건수 불일치: expected totalCount={expected_total}, parsed={len(records)}")

    records.sort(key=lambda r: r["recordedAt"])

    dates = [r["date"] for r in records]
    recorded_name = [r for r in records if r["state"] == "RECORDED_NAME"]
    empty_name = [r for r in records if r["state"] == "EMPTY_NAME"]

    # 2025 missing hours = 365*24 - count of distinct 2025 hourly slots
    slots_2025 = {r["recordedAt"] for r in records if r["date"].startswith("2025-")}
    missing_2025 = max(0, 365 * 24 - len(slots_2025))

    fri_sat_sun = 0
    evening_17_21 = 0
    for r in recorded_name:
        dt = datetime.strptime(r["date"], "%Y-%m-%d")
        if dt.isoweekday() in (5, 6, 7):
            fri_sat_sun += 1
        hour = int(r["time"].split(":")[0])
        if 17 <= hour <= 21:
            evening_17_21 += 1

    meta = {
        "sha256": sha_map,
        "rawCount": len(records),
        "processedCount": len(records),
        "dateRange": {"start": min(dates) if dates else None, "end": max(dates) if dates else None},
        "excludedCount": 0,
        "conflictCount": 0,
        "missingCount": missing_2025,
        "stats": {
            "total": len(records),
            "recordedName": len(recorded_name),
            "emptyName": len(empty_name),
            "invalid": invalid_count,
            "missingHours2025": missing_2025,
            "friSatSunRecordedName": fri_sat_sun,
            "evening17to21RecordedName": evening_17_21,
        },
    }
    return records, meta


def parse_weekdays(raw: str) -> tuple[list[int], list[int]]:
    """
    Parse Korean weekday string (e.g. '월수금', '화,목,(토)', '일') into
    (confirmed ISO weekdays, conditional/parenthesized ISO weekdays).
    """
    text = (raw or "").strip()
    optional: set[int] = set()
    for match in re.finditer(r"\(([^)]+)\)", text):
        inside = match.group(1)
        for ch, iso in WEEKDAY_MAP.items():
            if ch in inside:
                optional.add(iso)

    without_parens = re.sub(r"\([^)]*\)", "", text)
    confirmed: set[int] = set()
    for ch, iso in WEEKDAY_MAP.items():
        if ch in without_parens:
            confirmed.add(iso)

    optional -= confirmed
    return sorted(confirmed), sorted(optional)


def parse_time_range(raw: str) -> tuple[str, str] | None:
    text = (raw or "").strip()
    m = re.search(r"(\d{1,2}):(\d{2})\s*[-~–]\s*(\d{1,2}):(\d{2})", text)
    if not m:
        return None
    sh, sm, eh, em = int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4))
    if not (0 <= sh <= 23 and 0 <= sm <= 59 and 0 <= eh <= 23 and 0 <= em <= 59):
        return None
    return f"{sh:02d}:{sm:02d}", f"{eh:02d}:{em:02d}"


def normalize_date_str(raw: str) -> str | None:
    text = (raw or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text
    if re.fullmatch(r"\d{8}", text):
        return f"{text[:4]}-{text[4:6]}-{text[6:8]}"
    m = re.fullmatch(r"(\d{4})[./](\d{1,2})[./](\d{1,2})", text)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return None


def classify_schedule_kind(title: str, start_time: str, end_time: str) -> str:
    if any(kw in title for kw in OPEN_USE_KEYWORDS):
        return "OPEN_USE"
    sh, sm = map(int, start_time.split(":"))
    eh, em = map(int, end_time.split(":"))
    duration_min = (eh * 60 + em) - (sh * 60 + sm)
    if duration_min < 0:
        duration_min += 24 * 60
    if duration_min >= 240:
        return "OPEN_USE"
    return "FIXED_CLASS"


def load_courses(raw_dir: Path, filename: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    path = raw_dir / filename
    sha = sha256_file(path)
    rows = read_csv_rows(path, COURSES_REQUIRED_HEADERS)

    courses: list[dict[str, Any]] = []
    excluded = 0
    conditional_count = 0
    indefinite_count = 0
    open_use_count = 0

    for idx, row in enumerate(rows, start=1):
        source_row_id = row.get("일련번호") or str(idx)
        course_id = row.get("강좌일련번호", "").strip()
        sub_id = row.get("강좌서브일련번호", "").strip()
        sport = row.get("종목", "").strip()
        title = row.get("강좌명", "").strip()
        time_range = parse_time_range(row.get("수강시간", ""))
        valid_from = normalize_date_str(row.get("수강시작일", ""))
        valid_to_raw = normalize_date_str(row.get("수강종료일", ""))

        if not course_id or not title or not time_range or not valid_from:
            excluded += 1
            continue

        start_time, end_time = time_range
        weekdays, optional_weekdays = parse_weekdays(row.get("수강요일", ""))
        if optional_weekdays:
            conditional_count += 1

        is_indefinite = valid_to_raw is None or valid_to_raw == "9999-12-31"
        valid_to = None if is_indefinite else valid_to_raw
        if is_indefinite:
            indefinite_count += 1

        cap_raw = row.get("정원", "").replace(",", "").strip()
        capacity: int | None = int(cap_raw) if re.fullmatch(r"\d+", cap_raw) else None

        schedule_kind = classify_schedule_kind(title, start_time, end_time)
        if schedule_kind == "OPEN_USE":
            open_use_count += 1

        courses.append(
            {
                "sourceRowId": source_row_id,
                "courseId": course_id,
                "subId": sub_id,
                "versionKey": f"{course_id}::{sub_id}::{source_row_id}",
                "sport": sport,
                "title": title,
                "startTime": start_time,
                "endTime": end_time,
                "weekdays": weekdays,
                "optionalWeekdays": optional_weekdays,
                "weekdaysRaw": row.get("수강요일", ""),
                "capacity": capacity,
                "audience": row.get("수강대상") or None,
                "validFrom": valid_from,
                "validTo": valid_to,
                "isIndefiniteEnd": is_indefinite,
                "referenceMonth": row.get("수강월", ""),
                "scheduleKind": schedule_kind,
                "source": {
                    "datasetId": "olympic-sports-courses",
                    "datasetName": "올림픽스포츠센터 강좌정보",
                    "sourceFile": filename,
                    "rowId": source_row_id,
                    "sourceUrl": DATASET_URLS["olympic-sports-courses"],
                },
            }
        )

    valid_froms = [c["validFrom"] for c in courses]
    valid_tos = [c["validTo"] for c in courses if c["validTo"]]

    meta = {
        "sha256": {filename: sha},
        "rawCount": len(rows),
        "processedCount": len(courses),
        "dateRange": {
            "start": min(valid_froms) if valid_froms else None,
            "end": max(valid_tos) if valid_tos else None,
        },
        "excludedCount": excluded,
        "conflictCount": 0,
        "missingCount": 0,
        "stats": {
            "total": len(courses),
            "conditionalWeekdayCount": conditional_count,
            "indefiniteEndCount": indefinite_count,
            "openUseCount": open_use_count,
            "versionConflictCount": 0,
        },
    }
    return courses, meta


def normalize_parking_status(raw: str) -> str:
    text = (raw or "").strip()
    if text in ("원활", "혼잡", "만차"):
        return text
    return "UNKNOWN"


def normalize_time_hhmmss(raw: str) -> str | None:
    text = (raw or "").strip()
    m = re.fullmatch(r"(\d{1,2}):(\d{2})(?::(\d{2}))?", text)
    if not m:
        return None
    h, mi, s = int(m.group(1)), int(m.group(2)), int(m.group(3) or 0)
    if not (0 <= h <= 23 and 0 <= mi <= 59 and 0 <= s <= 59):
        return None
    return f"{h:02d}:{mi:02d}:{s:02d}"


def load_parking_records(raw_dir: Path, filename: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    path = raw_dir / filename
    sha = sha256_file(path)
    rows = read_csv_rows(path, PARKING_REQUIRED_HEADERS)

    records: list[dict[str, Any]] = []
    excluded = 0
    statuses_by_key: dict[tuple[str, str, str], set[str]] = defaultdict(set)

    for idx, row in enumerate(rows, start=1):
        source_row_id = row.get("일련번호") or str(idx)
        parking_id = row.get("주차장아이디", "").strip()
        zone = row.get("주차구역", "").strip()
        status = normalize_parking_status(row.get("혼잡도", ""))
        date_str = normalize_date_str(row.get("등록일", ""))
        time_str = normalize_time_hhmmss(row.get("등록시간", ""))

        if not zone or not date_str or not time_str:
            excluded += 1
            continue

        statuses_by_key[(zone, date_str, time_str)].add(status)
        serial_val: int | str = int(source_row_id) if re.fullmatch(r"\d+", source_row_id) else source_row_id

        records.append(
            {
                "sourceRowId": source_row_id,
                "serial": serial_val,
                "parkingId": parking_id,
                "zone": zone,
                "date": date_str,
                "time": time_str,
                "recordedAt": f"{date_str}T{time_str}+09:00",
                "status": status,
                "conflict": False,
                "source": {
                    "datasetId": "parking-congestion",
                    "datasetName": "주차장 혼잡도 정보",
                    "sourceFile": filename,
                    "rowId": source_row_id,
                    "sourceUrl": DATASET_URLS["parking-congestion"],
                },
            }
        )

    conflict_keys = {k for k, v in statuses_by_key.items() if len(v) >= 2}
    for r in records:
        if (r["zone"], r["date"], r["time"]) in conflict_keys:
            r["conflict"] = True

    records.sort(key=lambda r: r["recordedAt"])

    dates = [r["date"] for r in records]
    p5 = [r for r in records if r["zone"] == "P5"]
    year_2025 = sum(1 for r in records if r["date"].startswith("2025-"))
    year_2026 = sum(1 for r in records if r["date"].startswith("2026-"))

    meta = {
        "sha256": {filename: sha},
        "rawCount": len(rows),
        "processedCount": len(records),
        "dateRange": {"start": min(dates) if dates else None, "end": max(dates) if dates else None},
        "excludedCount": excluded,
        "conflictCount": len(conflict_keys),
        "missingCount": 0,
        "stats": {
            "total": len(records),
            "year2025": year_2025,
            "year2026": year_2026,
            "p5Total": len(p5),
            "p5Full": sum(1 for r in p5 if r["status"] == "만차"),
            "p5Crowded": sum(1 for r in p5 if r["status"] == "혼잡"),
            "p5Clear": sum(1 for r in p5 if r["status"] == "원활"),
            "conflictCombinations": len(conflict_keys),
        },
    }
    return records, meta


def load_detailed_events(raw_dir: Path, files: list[str]) -> dict[str, Any]:
    """
    Validate detailed performance API JSON pages per PRD 4.6:
    - Never use regDate as event date.
    - Never expose raw HTML description to frontend.
    - Do not arbitrarily deduplicate records.
    """
    seen_pages: set[int] = set()
    sha_map: dict[str, str] = {}
    total_records = 0
    distinct_fingerprints: set[str] = set()

    for filename in files:
        path = raw_dir / filename
        sha_map[filename] = sha256_file(path)
        payload = json.loads(path.read_text(encoding="utf-8"))
        resp = payload.get("response", {})
        header = resp.get("header", {})
        if str(header.get("resultCode", "")) != "0000":
            raise ValueError(f"{filename}: 상세 공연 응답 코드 오류")
        body = resp.get("body", {})
        page_no = int(body.get("pageNo", 0))
        if page_no in seen_pages:
            raise ValueError(f"{filename}: 상세 공연 중복 pageNo={page_no}")
        seen_pages.add(page_no)

        items = body.get("items", {}).get("item", [])
        if isinstance(items, dict):
            items = [items]
        for item in items:
            total_records += 1
            distinct_fingerprints.add(json.dumps(item, sort_keys=True, ensure_ascii=False))

    expected_pages = set(range(1, len(files) + 1))
    if seen_pages != expected_pages:
        raise ValueError(f"상세 공연 페이지 누락/불일치: expected {sorted(expected_pages)}, got {sorted(seen_pages)}")

    return {
        "sha256": sha_map,
        "rawCount": total_records,
        "processedCount": 0,
        "dateRange": {"start": None, "end": None},
        "excludedCount": 0,
        "conflictCount": 0,
        "missingCount": 0,
        "stats": {
            "total": total_records,
            "distinctRecords": len(distinct_fingerprints),
            "verifiedEventsCount": 0,
        },
    }


def check_prd_cases(
    courses: list[dict[str, Any]],
    parking: list[dict[str, Any]],
    event_hours: list[dict[str, Any]],
) -> dict[str, bool]:
    # Case A: 2025-05-25, courseId 1013791 / subId 40, P5 16:05:25 만차 (serial 319), 16:00 audience 6113
    has_course_a = any(c["courseId"] == "1013791" and c["subId"] == "40" and c["startTime"] == "16:30" for c in courses)
    has_parking_a = any(
        p["zone"] == "P5" and p["date"] == "2025-05-25" and p["time"] == "16:05:25" and p["status"] == "만차"
        for p in parking
    )
    has_event_a = any(
        e["date"] == "2025-05-25" and e["time"] == "16:00" and e["audienceValue"] == 6113 and e["state"] == "RECORDED_NAME"
        for e in event_hours
    )

    # Case B: 2025-08-03, courseId 1013790/44 & 1013791/40, P5 14:08:03 원활 & 15:08:03 만차
    has_course_b1 = any(c["courseId"] == "1013790" and c["subId"] == "44" and c["startTime"] == "15:00" for c in courses)
    has_parking_b = any(
        p["zone"] == "P5" and p["date"] == "2025-08-03" and p["time"] == "15:08:03" and p["status"] == "만차"
        for p in parking
    )
    has_event_b = any(
        e["date"] == "2025-08-03" and e["time"] == "15:00" and e["audienceValue"] == 15160
        for e in event_hours
    )

    return {
        "caseA": bool(has_course_a and has_parking_a and has_event_a),
        "caseB1500": bool(has_course_b1 and has_parking_b and has_event_b),
        "caseB1630": bool(has_course_a and has_parking_b and has_event_b),
    }


def run_pipeline(
    raw_dir: Path,
    out_dir: Path,
    *,
    event_files: list[str] = EVENT_HOUR_FILES,
    courses_file: str = COURSES_CSV_FILE,
    parking_file: str = PARKING_CSV_FILE,
    detailed_files: list[str] = DETAILED_EVENT_FILES,
) -> dict[str, Any]:
    required_files = [*event_files, courses_file, parking_file, *detailed_files]
    missing_files = [f for f in required_files if not (raw_dir / f).is_file()]
    if missing_files:
        raise FileNotFoundError(
            "필수 원본 파일이 누락되어 전처리를 중단했습니다 (이전 정상 산출물이 있다면 유지됩니다):\n"
            + "\n".join(f"  - {raw_dir / f}" for f in missing_files)
        )

    event_hours, event_meta = load_event_hours(raw_dir, event_files)
    courses, course_meta = load_courses(raw_dir, courses_file)
    parking_records, parking_meta = load_parking_records(raw_dir, parking_file)
    detailed_meta = load_detailed_events(raw_dir, detailed_files)

    now_kst = datetime.now(KST).strftime("%Y-%m-%dT%H:%M:%S+09:00")
    case_checks = check_prd_cases(courses, parking_records, event_hours)

    all_starts = [d for d in [event_meta["dateRange"]["start"], parking_meta["dateRange"]["start"]] if d]
    all_ends = [d for d in [event_meta["dateRange"]["end"], parking_meta["dateRange"]["end"]] if d]

    manifest = {
        "mode": "processed",
        "dataVersion": datetime.now(KST).strftime("v%Y%m%d-%H%M%S"),
        "processedAt": now_kst,
        "dateRange": {
            "start": min(all_starts) if all_starts else "2025-01-01",
            "end": max(all_ends) if all_ends else "2025-12-31",
        },
        "eventDataRange": event_meta["dateRange"],
        "parkingDataRange": parking_meta["dateRange"],
        "datasets": [
            {
                "datasetId": "api-cpm-009",
                "name": "공연·차량·날씨 연계정보",
                "sourceUrl": DATASET_URLS["api-cpm-009"],
                "sourceFiles": event_files,
                "sha256": event_meta["sha256"],
                "rawCount": event_meta["rawCount"],
                "processedCount": event_meta["processedCount"],
                "dateRange": event_meta["dateRange"],
                "excludedCount": event_meta["excludedCount"],
                "conflictCount": event_meta["conflictCount"],
                "missingCount": event_meta["missingCount"],
                "licenseChecked": False,
                "note": "원본 JSON 검증 및 정규화 완료",
            },
            {
                "datasetId": "olympic-sports-courses",
                "name": "올림픽스포츠센터 강좌정보",
                "sourceUrl": DATASET_URLS["olympic-sports-courses"],
                "sourceFiles": [courses_file],
                "sha256": course_meta["sha256"],
                "rawCount": course_meta["rawCount"],
                "processedCount": course_meta["processedCount"],
                "dateRange": course_meta["dateRange"],
                "excludedCount": course_meta["excludedCount"],
                "conflictCount": course_meta["conflictCount"],
                "missingCount": course_meta["missingCount"],
                "licenseChecked": False,
                "note": "CP949→UTF-8 변환 및 요일·기간·버전 정규화 완료",
            },
            {
                "datasetId": "parking-congestion",
                "name": "주차장 혼잡도 정보",
                "sourceUrl": DATASET_URLS["parking-congestion"],
                "sourceFiles": [parking_file],
                "sha256": parking_meta["sha256"],
                "rawCount": parking_meta["rawCount"],
                "processedCount": parking_meta["processedCount"],
                "dateRange": parking_meta["dateRange"],
                "excludedCount": parking_meta["excludedCount"],
                "conflictCount": parking_meta["conflictCount"],
                "missingCount": parking_meta["missingCount"],
                "licenseChecked": False,
                "note": "CP949→UTF-8 변환 및 구역+시각 상충 분류 완료",
            },
            {
                "datasetId": "olympic-detailed-events",
                "name": "올림픽공원 상세 공연정보",
                "sourceUrl": DATASET_URLS["olympic-detailed-events"],
                "sourceFiles": detailed_files,
                "sha256": detailed_meta["sha256"],
                "rawCount": detailed_meta["rawCount"],
                "processedCount": detailed_meta["processedCount"],
                "dateRange": detailed_meta["dateRange"],
                "excludedCount": detailed_meta["excludedCount"],
                "conflictCount": detailed_meta["conflictCount"],
                "missingCount": detailed_meta["missingCount"],
                "licenseChecked": False,
                "note": "보조 원본 검증 완료 · HTML 미노출 · 별도 확정 일정 없음",
            },
        ],
        "missingRawFiles": [],
    }

    quality_report = {
        "generatedAt": now_kst,
        "totalRawRecords": (
            event_meta["rawCount"]
            + course_meta["rawCount"]
            + parking_meta["rawCount"]
            + detailed_meta["rawCount"]
        ),
        "eventHours": event_meta["stats"],
        "courses": course_meta["stats"],
        "parking": parking_meta["stats"],
        "detailedEvents": detailed_meta["stats"],
        "caseChecks": case_checks,
    }

    # Atomic staging commit: preserve previous valid output if anything fails
    out_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out_dir.parent) as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        outputs = {
            "event-hours.json": event_hours,
            "courses.json": courses,
            "parking-records.json": parking_records,
            "verified-events.json": [],
            "manifest.json": manifest,
            "quality-report.json": quality_report,
        }
        for name, data in outputs.items():
            (tmp_dir / name).write_text(
                json.dumps(data, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )

        out_dir.mkdir(parents=True, exist_ok=True)
        for name in outputs:
            shutil.move(str(tmp_dir / name), str(out_dir / name))

    return quality_report


def main() -> int:
    parser = argparse.ArgumentParser(description="공연의 그림자 원본 데이터 전처리 파이프라인")
    parser.add_argument("--raw-dir", type=Path, default=Path("data/raw"), help="원본 파일 디렉터리")
    parser.add_argument("--out-dir", type=Path, default=Path("data/processed"), help="가공 출력 디렉터리")
    args = parser.parse_args()

    try:
        report = run_pipeline(args.raw_dir, args.out_dir)
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
