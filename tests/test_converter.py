"""Converter contract tests using invented Japanese/Chinese text and temporary EPUBs."""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
import zipfile
from datetime import date, timedelta
from pathlib import Path
import xml.etree.ElementTree as ET

from scripts.convert_epub import (
    ConversionError, analyze_epub, archive_path, canonical_language, main, parse_daily_document,
    parse_xml, plain_text, text, xhtml,
)

XHTML = "http://www.w3.org/1999/xhtml"
EPUB = "http://www.idpf.org/2007/ops"
WEEKDAYS = "月火水木金土日"
SENTENCE = "これは自作のテスト文です。"
REFERENCE = "架空の書 1:1"
SOURCE = '<a href="sources.xhtml#pcitation1">自作資料 1ページ</a>'


def label(day):
    return f"{day.month}月{day.day}日，{WEEKDAYS[day.weekday()]}曜日"


def daily(day, *, heading=None, title=None, verse=SENTENCE, note="", body=None, theme=True):
    heading = label(day) if heading is None else heading
    title = label(day) if title is None else title
    scripture = (f'<p class="themeScrp" id="verse">{verse}（<span id="citationsource1" />'
                 f'<a epub:type="noteref" href="#citation1">{REFERENCE}</a>{note}）</p>') if theme else ""
    body = f'<p id="comment">自作の解説です。{SOURCE}</p>' if body is None else body
    return (f'<html xmlns="{XHTML}" xmlns:epub="{EPUB}" xml:lang="ja">'
            f'<head><title>{title}</title></head><body><header><h2 id="heading">{heading}</h2></header>'
            f'{scripture}<div class="bodyTxt">{body}</div>'
            '<div class="groupExt"><aside><p>本文に混ぜない自作の注釈。</p></aside></div>'
            '</body></html>')


def chinese_label(day):
    return f"{day.month}月{day.day}日星期{'一二三四五六日'[day.weekday()]}"


def chinese_daily(day, *, heading=None, title=None, note="", theme=True,
                  verse="<strong>窗边的小风车转得很慢。</strong>", separator="——"):
    """Invented text with nested emphasis matching the Chinese edition's structure."""
    heading = chinese_label(day) if heading is None else heading
    title = chinese_label(day) if title is None else title
    scripture = (f'<p class="themeScrp" id="verse">{verse}<strong>{separator}</strong>'
                 '<span id="citationsource1" /><strong><a epub:type="noteref" '
                 f'href="#citation1">虚构书 1:1</a>{note}</strong></p>') if theme else ""
    return (f'<html xmlns="{XHTML}" xmlns:epub="{EPUB}" xml:lang="zh-Hans">'
            f'<head><title>{title}</title></head><body><header><h2 id="heading">{heading}</h2></header>'
            f'{scripture}<div class="bodyTxt"><p id="comment">这段说明是自创测试文本。'
            '<a href="sources.xhtml#pcitation1">自创资料第1段</a></p></div>'
            '<div class="groupExt"><aside><p>这段自创附注不可混入说明。</p></aside></div>'
            '</body></html>')


def year_days(year):
    day, end = date(year, 1, 1), date(year + 1, 1, 1)
    while day < end:
        yield day
        day += timedelta(days=1)


def make_epub(path, *, year=2026, days=None, language="ja", mutations=None, href=None):
    """Build temporary source data without any publication text."""
    days = list(year_days(year) if days is None else days)
    mutations = mutations or {}
    is_chinese = language.lower() in {"zh-cn", "zh-hans", "zh-hans-cn"}
    make_daily = chinese_daily if is_chinese else daily
    print_suffix = "印刷" if is_chinese else "印刷版"
    documents = [(f"d{i}", f"day-{i}.xhtml", mutations.get(i, make_daily(day)))
                 for i, day in enumerate(days)]
    front = (f'<html xmlns="{XHTML}"><head><title>自作発行情報</title></head><body>'
             f'<p class="si">{year - 1}年6月{print_suffix}</p><p class="si">© {year - 1}</p></body></html>')
    manifest = '<item id="front" href="front.xhtml" media-type="application/xhtml+xml" />'
    manifest += ''.join(f'<item id="{item_id}" href="{href if href is not None and i == 0 else filename}" '
                        'media-type="application/xhtml+xml" />'
                        for i, (item_id, filename, _) in enumerate(documents))
    spine = '<itemref idref="front" />' + ''.join(f'<itemref idref="{item_id}" />' for item_id, _, _ in documents)
    opf = ('<package xmlns="http://www.idpf.org/2007/opf" version="3.0">'
           '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
           f'<dc:title>自作日付資料 {year}</dc:title><dc:language>{language}</dc:language>'
           '<dc:creator>自作著者</dc:creator><dc:publisher>自作発行者</dc:publisher>'
           '<dc:identifier>test-only</dc:identifier></metadata>'
           f'<manifest>{manifest}</manifest><spine>{spine}</spine></package>')
    container = ('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                 '<rootfiles><rootfile full-path="OPS/content.opf" /></rootfiles></container>')
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("mimetype", "application/epub+zip")
        archive.writestr("META-INF/container.xml", container)
        archive.writestr("OPS/content.opf", opf)
        archive.writestr("OPS/front.xhtml", front)
        archive.writestr("OPS/sources.xhtml", f'<html xmlns="{XHTML}"><body><p>自作資料</p></body></html>')
        for _, filename, document in documents:
            archive.writestr(f"OPS/{filename}", document)


class DailyDocumentTests(unittest.TestCase):
    def parse(self, document, year=2026):
        return parse_daily_document(ET.fromstring(document), year, "OPS/day.xhtml")

    def test_ruby_keeps_base_text_and_preserves_annotation_markup(self):
        root = ET.fromstring(f'<p xmlns="{XHTML}">前<ruby>漢<rp>（</rp><rt>かん</rt><rp>）</rp></ruby>後<br />次</p>')
        self.assertEqual(plain_text(root), "前漢後\n次")
        self.assertEqual(text(root), "前漢後\n次")
        preserved = ET.fromstring(xhtml(root))
        self.assertEqual(preserved.find(f"{{{XHTML}}}ruby/{{{XHTML}}}rt").text, "かん")
        self.assertEqual(len(preserved.findall(f"{{{XHTML}}}ruby/{{{XHTML}}}rp")), 2)
        record = self.parse(daily(date(2026, 1, 1), verse="<ruby>漢<rt>かん</rt></ruby>字です。"))
        self.assertEqual(record["scripture"]["text"], "漢字です。")
        self.assertIn("<rt>かん</rt>", record["scripture"]["xhtml"])

    def test_multiple_paragraphs_line_breaks_sources_and_reference_note(self):
        body = ('<p id="a">第一段落。<br />続き。<a href="sources.xhtml#pcitation1">自作資料1，</a>'
                '<a href="sources.xhtml#pcitation2">2節</a></p><p id="b">第二段落。</p>')
        record = self.parse(daily(date(2026, 1, 1), note="，脚注", body=body))
        self.assertEqual(record["scripture"]["text"], SENTENCE)
        self.assertEqual(record["scripture"]["reference"], REFERENCE)
        self.assertEqual(record["scripture"]["reference_note"], "，脚注")
        self.assertEqual(record["commentary"]["paragraphs"][0]["text"], "第一段落。\n続き。自作資料1，2節")
        self.assertEqual(record["commentary"]["paragraphs"][1]["text"], "第二段落。")
        self.assertEqual([s["text"] for s in record["commentary"]["sources"]], ["自作資料1，", "2節"])
        self.assertTrue(all(s["document_path"] == "OPS/sources.xhtml" for s in record["commentary"]["sources"]))
        self.assertNotIn("本文に混ぜない", json.dumps(record, ensure_ascii=False))

    def test_memorial_prefix_and_zero_width_title_date_are_supported(self):
        day = date(2026, 4, 2)
        heading = "記念式を行う日日没後" + label(day)
        title = label(day).replace("月", "\u200b月\u200b").replace("日，", "\u200b日，")
        record = self.parse(daily(day, heading=heading, title=title))
        self.assertEqual(record["date"], "2026-04-02")
        self.assertEqual(record["date_label"], heading)

    def test_title_heading_disagreement_is_rejected(self):
        with self.assertRaisesRegex(ConversionError, "Title/heading date disagreement"):
            self.parse(daily(date(2026, 1, 1), title=label(date(2026, 1, 2))))

    def test_wrong_weekday_is_rejected(self):
        with self.assertRaisesRegex(ConversionError, "Weekday disagrees"):
            self.parse(daily(date(2026, 1, 1), heading="1月1日，金曜日", title="1月1日，金曜日"))

    def test_missing_commentary_or_source_is_rejected(self):
        for body, message in [("", "Missing commentary"), ("<p>自作解説のみ。</p>", "Missing commentary publication source")]:
            with self.subTest(body=body), self.assertRaisesRegex(ConversionError, message):
                self.parse(daily(date(2026, 1, 1), body=body))

    def test_missing_scripture_is_not_parsed_as_a_daily_record(self):
        self.assertIsNone(self.parse(daily(date(2026, 1, 1), theme=False)))

    def test_page_markers_do_not_enter_plain_text(self):
        root = ET.fromstring(f'<p xmlns="{XHTML}">前<span class="pageNum">999</span>後</p>')
        self.assertEqual(text(root), "前後")
        self.assertIn("999", xhtml(root))


class ChineseDailyDocumentTests(unittest.TestCase):
    def parse(self, document, language="zh-CN"):
        return parse_daily_document(ET.fromstring(document), 2026, "OPS/day.xhtml", language)

    def test_nested_emphasis_reference_and_note_preserve_original_text(self):
        record = self.parse(chinese_daily(date(2026, 1, 1), note="及脚注"))
        self.assertEqual(record["schema_version"], 1)
        self.assertEqual(record["scripture"]["text"], "窗边的小风车转得很慢。")
        self.assertEqual(record["scripture"]["reference"], "虚构书 1:1")
        self.assertEqual(record["scripture"]["reference_note"], "及脚注")
        self.assertEqual(record["scripture"]["display_text"], "窗边的小风车转得很慢。——虚构书 1:1及脚注")
        self.assertIn("<strong>", record["scripture"]["xhtml"])
        self.assertEqual(record["commentary"]["paragraphs"][0]["text"], "这段说明是自创测试文本。自创资料第1段")
        self.assertNotIn("不可混入", json.dumps(record, ensure_ascii=False))

    def test_prefix_line_breaks_and_zero_width_title_date(self):
        day = date(2026, 4, 2)
        heading = "自创活动提示<br />太阳落下后<br />" + chinese_label(day)
        title = chinese_label(day).replace("月", "\u200b月\u200b").replace("日", "\u200b日\u200b")
        record = self.parse(chinese_daily(day, heading=heading, title=title), "zh-Hans")
        self.assertEqual(record["date"], "2026-04-02")
        self.assertEqual(record["date_label"], "自创活动提示\n太阳落下后\n4月2日星期四")

    def test_wrong_weekday_and_title_date_are_rejected(self):
        day = date(2026, 1, 1)
        with self.assertRaisesRegex(ConversionError, "Weekday disagrees"):
            self.parse(chinese_daily(day, heading="1月1日星期五", title="1月1日星期五"))
        with self.assertRaisesRegex(ConversionError, "Title/heading date disagreement"):
            self.parse(chinese_daily(day, title=chinese_label(date(2026, 1, 2))))

    def test_unknown_scripture_boundary_is_rejected(self):
        with self.assertRaisesRegex(ConversionError, "Unknown scripture/reference boundary"):
            self.parse(chinese_daily(date(2026, 1, 1), separator="："))

    def test_sunday_alias_is_supported_without_rewriting_display(self):
        day = date(2026, 1, 4)
        record = self.parse(chinese_daily(day, heading="1月4日星期天", title="1月4日星期天"))
        self.assertEqual(record["date_label"], "1月4日星期天")

    def test_language_aliases_are_explicit(self):
        for language in ("zh-cn", "zh-CN", "zh-Hans", "zh-Hans-CN"):
            with self.subTest(language=language):
                self.assertEqual(canonical_language(language), "zh-CN")
        self.assertEqual(canonical_language("ja"), "ja")
        for language in ("zh", "zh-Hant", "en"):
            with self.subTest(language=language), self.assertRaisesRegex(ConversionError, "Unsupported EPUB language"):
                canonical_language(language)


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name)
        self.epub = self.directory / "invented.epub"

    def test_complete_non_leap_year_coverage_and_boundary_checks(self):
        make_epub(self.epub)
        records, report = analyze_epub(self.epub, 2026)
        self.assertEqual(report["status"], "passed")
        self.assertEqual(report["record_count"], 365)
        self.assertEqual(report["expected_count"], 365)
        self.assertEqual(report["first_date"], "2026-01-01")
        self.assertEqual(report["last_date"], "2026-12-31")
        self.assertEqual(report["monthly_counts"]["2026-02"], 28)
        self.assertEqual(len(report["boundary_checks"]), 24)
        self.assertTrue(all(b["previous_date_present"] and b["next_date_present"] for b in report["boundary_checks"]))
        self.assertEqual(report["missing_dates"], [])
        self.assertEqual(report["duplicate_dates"], [])
        self.assertEqual(records[0]["source"]["publication"]["publication_year"], 2025)
        self.assertEqual(records[0]["language"], "ja")
        self.assertEqual(len(records[0]["source"]["epub_sha256"]), 64)

    def test_full_leap_year_includes_february_29(self):
        make_epub(self.epub, year=2024)
        records, report = analyze_epub(self.epub, 2024)
        self.assertEqual(report["status"], "passed")
        self.assertEqual(len(records), 366)
        self.assertEqual(report["monthly_counts"]["2024-02"], 29)
        self.assertIn("2024-02-29", [r["date"] for r in records])

    def test_chinese_full_year_aliases_keep_original_source_language(self):
        for language in ("zh-cn", "zh-CN", "zh-Hans"):
            with self.subTest(language=language):
                make_epub(self.epub, language=language)
                records, report = analyze_epub(self.epub, 2026)
                self.assertEqual(report["status"], "passed")
                self.assertEqual(len(records), 365)
                self.assertEqual(records[0]["language"], "zh-CN")
                self.assertEqual(report["publication"]["language"], language)
                self.assertEqual(records[0]["source"]["publication"]["language"], language)
                self.assertEqual(report["publication"]["publication_year"], 2025)
                self.assertEqual(report["publication"]["print_statements"], ["2025年6月印刷"])
                self.assertEqual(len(report["boundary_checks"]), 24)
                self.assertTrue(all(b["previous_date_present"] and b["next_date_present"] for b in report["boundary_checks"]))
                self.assertEqual(report["missing_dates"], [])
                self.assertEqual(report["duplicate_dates"], [])

    def test_chinese_missing_duplicate_and_missing_scripture_are_reported(self):
        days = list(year_days(2026))
        days[1] = days[0]
        make_epub(self.epub, language="zh-cn", days=days)
        _, report = analyze_epub(self.epub)
        self.assertEqual(report["status"], "failed")
        self.assertEqual(report["duplicate_dates"], ["2026-01-01"])
        self.assertEqual(report["missing_dates"], ["2026-01-02"])
        make_epub(self.epub, language="zh-Hans", days=[date(2026, 1, 1)],
                  mutations={0: chinese_daily(date(2026, 1, 1), theme=False)})
        _, report = analyze_epub(self.epub)
        self.assertTrue(any("Dated document lacks scripture" in error for error in report["errors"]))

    def test_missing_duplicate_and_order_anomalies_are_reported(self):
        days = list(year_days(2026))
        days[1] = days[0]
        make_epub(self.epub, days=days)
        records, report = analyze_epub(self.epub)
        self.assertEqual(len(records), 365)
        self.assertEqual(report["status"], "failed")
        self.assertEqual(report["duplicate_dates"], ["2026-01-01"])
        self.assertEqual(report["missing_dates"], ["2026-01-02"])
        make_epub(self.epub, days=list(reversed(list(year_days(2026)))))
        _, report = analyze_epub(self.epub)
        self.assertIn("Daily entries are out of chronological spine order", report["errors"])

    def test_missing_scripture_becomes_explicit_validation_failure(self):
        make_epub(self.epub, days=[date(2026, 1, 1)], mutations={0: daily(date(2026, 1, 1), theme=False)})
        _, report = analyze_epub(self.epub)
        self.assertEqual(report["status"], "failed")
        self.assertTrue(any("Dated document lacks scripture" in error for error in report["errors"]))

    def test_cli_failure_writes_report_but_no_bulk_and_preserves_existing_bulk(self):
        make_epub(self.epub, days=[date(2026, 1, 1)])
        bulk, report = self.directory / "bulk.json", self.directory / "report.json"
        arguments = [str(self.epub), "--output", str(bulk), "--report", str(report)]
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(main(arguments), 1)
        self.assertFalse(bulk.exists())
        self.assertFalse(json.loads(report.read_text(encoding="utf-8"))["bulk_written"])
        bulk.write_text("original-local-content", encoding="utf-8")
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(main(arguments + ["--force"]), 1)
        self.assertEqual(bulk.read_text(encoding="utf-8"), "original-local-content")

    def test_cli_success_writes_exact_iso_keys_and_json_string_values(self):
        make_epub(self.epub)
        bulk, report = self.directory / "bulk.json", self.directory / "report.json"
        arguments = [str(self.epub), "--output", str(bulk), "--report", str(report), "--year", "2026"]
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(main(arguments), 0)
        values = json.loads(bulk.read_text(encoding="utf-8"))
        self.assertEqual(len(values), 365)
        self.assertEqual(values[0]["key"], "2026-01-01")
        self.assertFalse(values[0]["base64"])
        self.assertIsInstance(values[0]["value"], str)
        self.assertEqual(json.loads(values[0]["value"])["date"], values[0]["key"])
        self.assertTrue(json.loads(report.read_text(encoding="utf-8"))["bulk_written"])
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            main(arguments)

    def test_wrong_expected_year_and_language_are_rejected(self):
        make_epub(self.epub, days=[date(2026, 1, 1)])
        with self.assertRaisesRegex(ConversionError, "disagrees with title year"):
            analyze_epub(self.epub, 2027)
        make_epub(self.epub, days=[date(2026, 1, 1)], language="en")
        with self.assertRaisesRegex(ConversionError, "Unsupported EPUB language"):
            analyze_epub(self.epub)

    def test_archive_traversal_and_remote_paths_are_rejected(self):
        for href in ["../../outside.xhtml", "%2e%2e/%2e%2e/outside.xhtml", "/outside.xhtml", "%2Foutside.xhtml", "%5Coutside.xhtml", "https://example.invalid/x.xhtml", "\\outside.xhtml"]:
            with self.subTest(href=href), self.assertRaises(ConversionError):
                archive_path("OPS/content.opf", href)
        make_epub(self.epub, days=[date(2026, 1, 1)], href="../../outside.xhtml")
        with self.assertRaisesRegex(ConversionError, "escapes EPUB"):
            analyze_epub(self.epub)

    def test_entity_and_dtd_declarations_are_rejected(self):
        for declaration in [b'<!DOCTYPE html SYSTEM "file:///secret">', b'<!DOCTYPE html [<!ENTITY text "anything">]>']:
            with self.subTest(declaration=declaration), self.assertRaisesRegex(ConversionError, "DTD/entity"):
                parse_xml(declaration + b'<html />', "untrusted.xhtml")
        make_epub(self.epub, days=[date(2026, 1, 1)], mutations={0: '<!DOCTYPE html SYSTEM "https://example.invalid/never-fetch">' + daily(date(2026, 1, 1))})
        with self.assertRaisesRegex(ConversionError, "DTD/entity"):
            analyze_epub(self.epub)

    def test_utf16_entity_and_dtd_declarations_are_rejected(self):
        document = ('<?xml version="1.0" encoding="utf-16"?>'
                    '<!DOCTYPE p [<!ENTITY x "self-created-test">]><p>&x;</p>')
        for encoding in ["utf-16", "utf-16-le", "utf-16-be"]:
            with self.subTest(encoding=encoding), self.assertRaisesRegex(ConversionError, "DTD/entity"):
                parse_xml(document.encode(encoding), "synthetic-utf16.xml")

    def test_ordinary_utf16_xml_without_dtd_remains_supported(self):
        document = '<?xml version="1.0" encoding="utf-16"?><p>自作の通常テキスト。</p>'
        for encoding in ["utf-16", "utf-16-le", "utf-16-be"]:
            with self.subTest(encoding=encoding):
                root = parse_xml(document.encode(encoding), "synthetic-utf16.xml")
                self.assertEqual(text(root), "自作の通常テキスト。")


if __name__ == "__main__":
    unittest.main()
