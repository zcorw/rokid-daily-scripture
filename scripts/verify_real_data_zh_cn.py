#!/usr/bin/env python3
"""Independently audit bulk KV data against the supplied es26-CHS EPUB.

This regression audit intentionally supports the supplied, SHA-256-identified
2026 Simplified Chinese edition only. It identifies dates from the original EPUB's month
chapter filenames and split ordinals, independently of the converter's heading
parser. The edition has one theme, one reference anchor and one commentary
paragraph per daily document, and no ruby. A changed source edition must be
reviewed before extending these assumptions. No converter code is imported.
Only counts, field names and dates are printed, never the source body text.
"""
from __future__ import annotations

import argparse
import calendar
import copy
import hashlib
import json
import posixpath
import re
import sys
import zipfile
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
import xml.etree.ElementTree as ET


EXPECTED_SHA256 = "28f960e2b11b69d36c9b4333a1c9f4677b873b077878b500b88e2a87adddac95"
YEAR = 2026
H = "{http://www.w3.org/1999/xhtml}"
O = "{http://www.idpf.org/2007/opf}"
D = "{http://purl.org/dc/elements/1.1/}"
DAILY_NAME = re.compile(r"OEBPS/11020262(0[0-9]|1[01])(?:-split(\d+))?\.xhtml")


def edition_text(element):
    """The audited edition has no ruby; preserve its explicit line breaks."""
    clone = copy.deepcopy(element)
    if list(clone.iter(H + "ruby")):
        raise ValueError("Source edition contains unexpected ruby; audit assumptions need review")
    for line_break in clone.iter(H + "br"):
        line_break.text = "\n"
    for span in clone.iter(H + "span"):
        if "pageNum" in span.get("class", "").split() and "".join(span.itertext()):
            raise ValueError("Unexpected nonempty page marker; audit assumptions need review")
    return "".join(clone.itertext()).strip()


def reference_parts(theme, anchor):
    """Split by structural anchor position, independently of converter text markers."""
    token = object()
    def pieces(element):
        if element is anchor:
            yield token
            return
        if element.text:
            yield element.text
        for child in element:
            yield from pieces(child)
            if child.tail:
                yield child.tail
    parts = list(pieces(theme))
    index = parts.index(token)
    before = "".join(parts[:index]).lstrip()
    after = "".join(parts[index + 1:]).rstrip()
    if not before.endswith("——"):
        raise ValueError("Unexpected source scripture separator")
    return before[:-2], after


def same_tree(original, saved):
    clone = copy.deepcopy(original)
    clone.tail = None
    return ET.tostring(clone) == ET.tostring(ET.fromstring(saved))


def verify(epub_path, bulk_path):
    with epub_path.open("rb") as handle:
        digest = hashlib.file_digest(handle, "sha256").hexdigest()
    if digest != EXPECTED_SHA256:
        raise ValueError("Unsupported EPUB SHA-256; this audit is for the supplied edition")

    bulk = json.loads(bulk_path.read_text(encoding="utf-8"))
    if not isinstance(bulk, list):
        raise ValueError("Bulk data must be an array")
    records = {}
    failures, checks = [], Counter()

    def check(ok, day, field):
        if ok:
            checks[field] += 1
        else:
            failures.append({"date": day, "field": field})

    for entry in bulk:
        key = entry["key"]
        check(key not in records, key, "unique_key")
        check(entry.get("base64") is False, key, "bulk_encoding")
        if not isinstance(entry["value"], str):
            raise ValueError("Each KV value must be a serialized JSON string")
        records[key] = json.loads(entry["value"])

    expected_dates = {(date(YEAR, 1, 1) + timedelta(days=i)).isoformat() for i in range(365)}
    check(set(records) == expected_dates, None, "date_coverage")
    check(len(bulk) == 365, None, "bulk_count")
    source_dates, source_by_date, edge_dates = set(), {}, []

    with zipfile.ZipFile(epub_path) as archive:
        package = ET.fromstring(archive.read("OEBPS/content.opf"))
        metadata = package.find(O + "metadata")
        dc = lambda name: [edition_text(e) for e in metadata.findall(D + name)]
        publication = {
            "titles": dc("title"), "language": dc("language")[0], "edition_year": YEAR,
            "creators": dc("creator"), "publishers": dc("publisher"),
            "identifiers": dc("identifier"), "dc_dates": dc("date"),
            "modified": [edition_text(e) for e in metadata.findall(O + "meta")
                         if e.get("property") == "dcterms:modified"],
            "print_statements": [], "copyright_statements": [], "publication_year": 2025,
        }
        title_page = ET.fromstring(archive.read("OEBPS/1102026212.xhtml"))
        for paragraph in title_page.iter(H + "p"):
            value = edition_text(paragraph)
            if re.fullmatch(r"\d{4}年\d{1,2}月印刷", value):
                publication["print_statements"].append(value)
            if "si" in paragraph.get("class", "").split() and value.startswith("©"):
                publication["copyright_statements"].append(value)

        for filename in archive.namelist():
            match = DAILY_NAME.fullmatch(filename)
            if not match:
                continue
            day = date(YEAR, int(match[1]) + 1, int(match[2] or "1"))
            key = day.isoformat()
            check(key not in source_dates, key, "unique_source_date")
            source_dates.add(key)
            source_by_date[key] = filename
            if key not in records:
                failures.append({"date": key, "field": "record_missing"})
                continue
            record = records[key]
            root = ET.fromstring(archive.read(filename))
            themes = [p for p in root.iter(H + "p") if p.get("class") == "themeScrp"]
            bodies = [d for d in root.iter(H + "div") if d.get("class") == "bodyTxt"]
            headings = list(root.iter(H + "h2"))
            if len(themes) != 1 or len(bodies) != 1 or len(headings) != 1:
                raise ValueError(f"Unexpected daily structure: {filename}")
            theme, body, heading = themes[0], bodies[0], headings[0]
            calendar_label = f"{day.month}月{day.day}日星期{'一二三四五六日'[day.weekday()]}"
            check(edition_text(heading).endswith(calendar_label), key, "source_heading_calendar")
            source_title = root.find(H + "head/" + H + "title")
            check(source_title is not None and
                  edition_text(source_title).replace("\u200b", "").endswith(calendar_label),
                  key, "source_title_calendar")
            anchors = list(theme.iter(H + "a"))
            paragraphs = [p for p in body.findall(H + "p") if edition_text(p)]
            if len(anchors) != 1 or len(paragraphs) != 1:
                raise ValueError(f"Unexpected reference/paragraph count: {filename}")
            anchor = anchors[0]
            reference, display = edition_text(anchor), edition_text(theme)
            verse, note = reference_parts(theme, anchor)
            expected_sources = []
            for link in body.iter(H + "a"):
                href = link.get("href", "")
                if "#pcitation" not in href:
                    continue
                target, fragment = href.split("#", 1)
                target_path = posixpath.normpath(posixpath.join(posixpath.dirname(filename), target))
                target_root = ET.fromstring(archive.read(target_path))
                check(any(e.get("id") == fragment for e in target_root.iter()), key,
                      "source_link_fragment")
                expected_sources.append({"text": edition_text(link), "href": href,
                                         "document_path": target_path})

            expected = {
                "date": key,
                "language": "zh-CN",
                "schema_version": 1,
                "date_label": edition_text(heading),
                "scripture_text": verse,
                "reference": reference,
                "reference_note": note,
                "reference_href": anchor.get("href"),
                "display_text": display,
                "commentary_text": [edition_text(p) for p in paragraphs],
                "commentary_ids": [p.get("id") for p in paragraphs],
                "sources": expected_sources,
                "source": {"document_path": filename, "heading_id": heading.get("id"),
                           "scripture_id": theme.get("id"), "epub_name": epub_path.name,
                           "epub_sha256": digest, "opf_path": "OEBPS/content.opf",
                           "publication": publication},
            }
            actual = {
                "date": record["date"], "language": record["language"],
                "schema_version": record["schema_version"], "date_label": record["date_label"],
                "scripture_text": record["scripture"]["text"],
                "reference": record["scripture"]["reference"],
                "reference_note": record["scripture"]["reference_note"],
                "reference_href": record["scripture"]["reference_href"],
                "display_text": record["scripture"]["display_text"],
                "commentary_text": [p["text"] for p in record["commentary"]["paragraphs"]],
                "commentary_ids": [p["id"] for p in record["commentary"]["paragraphs"]],
                "sources": record["commentary"]["sources"], "source": record["source"],
            }
            for field, value in expected.items():
                check(actual[field] == value, key, field)
            check(same_tree(theme, record["scripture"]["xhtml"]), key, "scripture_xhtml")
            for original, saved in zip(paragraphs, record["commentary"]["paragraphs"]):
                check(same_tree(original, saved["xhtml"]), key, "commentary_xhtml")
            if day.day in {1, calendar.monthrange(YEAR, day.month)[1]}:
                edge_dates.append(day)

    check(source_dates == expected_dates, None, "source_date_coverage")
    for edge in edge_dates:
        for neighbor in (edge - timedelta(days=1), edge + timedelta(days=1)):
            if neighbor.year == YEAR:
                check(neighbor.isoformat() in source_by_date and
                      source_by_date[neighbor.isoformat()] != source_by_date[edge.isoformat()],
                      edge.isoformat(), "month_edge_neighbor")

    return {
        "status": "passed" if not failures else "failed",
        "record_count": len(records), "source_daily_count": len(source_dates),
        "epub_sha256_matches": True, "epub_sha256": digest,
        "language": "zh-CN", "source_language": publication["language"],
        "edition_year": YEAR, "publication_year": publication["publication_year"],
        "monthly_counts": dict(sorted(Counter(d[:7] for d in source_dates).items())),
        "month_edges_checked": len(edge_dates), "field_check_counts": dict(checks),
        "mismatch_count": len(failures), "mismatches": failures[:30],
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--epub", required=True, type=Path)
    parser.add_argument("--bulk", required=True, type=Path)
    parser.add_argument("--report", type=Path, help="Save a summary without source body text")
    parser.add_argument("--force", action="store_true", help="Replace an existing summary report")
    args = parser.parse_args(argv)
    if args.report:
        if args.report.resolve() in {args.epub.resolve(), args.bulk.resolve()}:
            parser.error("Report must not replace the EPUB or bulk data")
        if args.report.exists() and not args.force:
            parser.error("Report already exists; select a new path or use --force")
    try:
        result = verify(args.epub, args.bulk)
    except (OSError, ValueError, KeyError, TypeError, IndexError, zipfile.BadZipFile,
            ET.ParseError) as exc:
        print(json.dumps({"status": "failed", "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
