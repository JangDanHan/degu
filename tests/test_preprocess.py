import json
import tempfile
import unittest
from pathlib import Path

from scripts.preprocess import (
    parse_event_title,
    parse_weekdays,
    run_pipeline,
)


class PreprocessTests(unittest.TestCase):
    def test_parse_event_title_preserves_commas_and_handles_empty_or_invalid(self) -> None:
        name, aud, state = parse_event_title("공연명:가수A, 가수B 〈CONCERT〉\n,공연관람객수:8600")
        self.assertEqual(name, "가수A, 가수B 〈CONCERT〉")
        self.assertEqual(aud, 8600)
        self.assertEqual(state, "RECORDED_NAME")

        name2, aud2, state2 = parse_event_title("공연명: ,공연관람객수:")
        self.assertIsNone(name2)
        self.assertIsNone(aud2)
        self.assertEqual(state2, "EMPTY_NAME")

        # Parse failure on audience must yield None, never 0
        name3, aud3, state3 = parse_event_title("공연명:테스트공연,공연관람객수:미상")
        self.assertEqual(name3, "테스트공연")
        self.assertIsNone(aud3)
        self.assertEqual(state3, "RECORDED_NAME")

        _, _, state4 = parse_event_title("형식오류문자열")
        self.assertEqual(state4, "INVALID")

    def test_parse_weekdays_separates_conditional_days(self) -> None:
        confirmed, optional = parse_weekdays("월수금(토)")
        self.assertEqual(confirmed, [1, 3, 5])
        self.assertEqual(optional, [6])

        confirmed2, optional2 = parse_weekdays("일")
        self.assertEqual(confirmed2, [7])
        self.assertEqual(optional2, [])

    def test_pipeline_cp949_conflict_and_atomic_preservation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            out_dir = root / "processed"
            raw_dir.mkdir()

            # Synthetic event JSON (1 page)
            ev_payload = {
                "response": {
                    "header": {"resultCode": "0000"},
                    "body": {
                        "numOfRows": 1000,
                        "pageNo": 1,
                        "totalCount": 2,
                        "items": {
                            "item": [
                                {
                                    "LOCAL_ID": "L1",
                                    "ISSUED_DATE": "2025-05-25 16:00:00",
                                    "TITLE": "공연명:박재범, 멜로망스,공연관람객수:6113",
                                    "URL": "https://example.com/1",
                                },
                                {
                                    "LOCAL_ID": "L2",
                                    "ISSUED_DATE": "2025-05-25 17:00:00",
                                    "TITLE": "공연명:,공연관람객수:",
                                    "URL": "https://example.com/2",
                                },
                            ]
                        },
                    },
                }
            }
            (raw_dir / "ev1.json").write_text(json.dumps(ev_payload, ensure_ascii=False), encoding="utf-8")

            # Synthetic courses CSV in CP949
            courses_csv = (
                "일련번호,강좌일련번호,강좌서브일련번호,수강월,종목,강좌명,수강시간,정원,수강요일,수강대상,수강금액,수강시작일,수강종료일\n"
                "1,1013791,40,2025-05,농구,일요일 농구,16:30-18:00,50,일,성인,50000,2025-01-01,2025-12-31\n"
                "2,2000001,1,2025-05,수영,자유수영,06:00-21:00,100,월화수목금(토),전체,0,2025-01-01,9999-12-31\n"
            )
            (raw_dir / "courses.csv").write_bytes(courses_csv.encode("cp949"))

            # Synthetic parking CSV in CP949 with conflict
            parking_csv = (
                "일련번호,주차장아이디,주차구역,혼잡도,등록일,등록시간\n"
                "319,P5,P5,만차,2025-05-25,16:05:25\n"
                "320,P5,P5,혼잡,2025-05-25,16:10:00\n"
                "321,P5,P5,만차,2025-05-25,16:10:00\n"
            )
            (raw_dir / "parking.csv").write_bytes(parking_csv.encode("cp949"))

            # Synthetic detailed events JSON (with HTML that must never be emitted)
            det_payload = {
                "response": {
                    "header": {"resultCode": "0000"},
                    "body": {
                        "numOfRows": 1000,
                        "pageNo": 1,
                        "totalCount": 1,
                        "items": {
                            "item": [
                                {
                                    "title": "과거 공연",
                                    "regDate": "2025-01-01",
                                    "description": "<script>alert(1)</script><p>내용</p>",
                                }
                            ]
                        },
                    },
                }
            }
            (raw_dir / "det1.json").write_text(json.dumps(det_payload, ensure_ascii=False), encoding="utf-8")

            report = run_pipeline(
                raw_dir,
                out_dir,
                event_files=["ev1.json"],
                courses_file="courses.csv",
                parking_file="parking.csv",
                detailed_files=["det1.json"],
            )

            self.assertEqual(report["eventHours"]["recordedName"], 1)
            self.assertEqual(report["eventHours"]["emptyName"], 1)
            self.assertEqual(report["parking"]["conflictCombinations"], 1)
            self.assertEqual(report["courses"]["indefiniteEndCount"], 1)
            self.assertEqual(report["courses"]["openUseCount"], 1)
            self.assertEqual(report["courses"]["conditionalWeekdayCount"], 1)
            self.assertTrue((out_dir / "manifest.json").is_file())

            # Verify verified-events.json has no raw script/HTML
            verified_text = (out_dir / "verified-events.json").read_text(encoding="utf-8")
            self.assertNotIn("<script>", verified_text)

            # Verify failing run preserves previous valid snapshot
            (raw_dir / "parking.csv").unlink()
            with self.assertRaises(FileNotFoundError):
                run_pipeline(
                    raw_dir,
                    out_dir,
                    event_files=["ev1.json"],
                    courses_file="courses.csv",
                    parking_file="parking.csv",
                    detailed_files=["det1.json"],
                )
            self.assertTrue((out_dir / "manifest.json").is_file())


if __name__ == "__main__":
    unittest.main()
