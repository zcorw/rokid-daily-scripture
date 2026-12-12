#!/usr/bin/env python3
"""Structure Japanese or Simplified Chinese daily-text EPUBs without fetching content."""
from __future__ import annotations

import argparse
import calendar
import copy
import hashlib
import json
import posixpath
import re
import sys
import tempfile
import zipfile
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import unquote, urlsplit
import xml.etree.ElementTree as ET

XHTML = "http://www.w3.org/1999/xhtml"
OPF = "http://www.idpf.org/2007/opf"
DC = "http://purl.org/dc/elements/1.1/"
EPUB = "http://www.idpf.org/2007/ops"
ET.register_namespace("", XHTML)
ET.register_namespace("epub", EPUB)
DATE_RE = re.compile(r"(?<!\d)(\d{1,2})月(\d{1,2})日[，,、]\s*([月火水木金土日])曜日")
WEEKDAYS = "月火水木金土日"
CHINESE_DATE_RE = re.compile(r"(?<!\d)(\d{1,2})月(\d{1,2})日\s*星期([一二三四五六日天])")
CHINESE_WEEKDAYS = "一二三四五六日"


class ConversionError(ValueError):
    pass


def canonical_language(language):
    """Normalize supported routing tags while preserving the raw OPF tag in source metadata."""
    aliases = {"ja": "ja", "zh-cn": "zh-CN", "zh-hans": "zh-CN", "zh-hans-cn": "zh-CN"}
    try:
        return aliases[language.lower()]
    except (KeyError, AttributeError) as exc:
        raise ConversionError(f"Unsupported EPUB language: {language}; supported: ja, zh-CN, zh-Hans") from exc


def date_pattern(language):
    return DATE_RE if language == "ja" else CHINESE_DATE_RE


def local_name(element):
    return element.tag.rsplit("}", 1)[-1]


def has_class(element, name):
    return name in element.get("class", "").split()


def plain_text(element, replacements=None):
    """Keep base characters, punctuation and inner whitespace; omit ruby readings/UI."""
    replacements = replacements or {}
    if element in replacements:
        return replacements[element]
    if local_name(element) in {"rt", "rp", "script", "style"} or has_class(element, "pageNum"):
        return ""
    if local_name(element) == "br":
        return "\n"
    result = element.text or ""
    for child in element:
        result += plain_text(child, replacements) + (child.tail or "")
    return result


def text(element):
    return plain_text(element).strip()


def xhtml(element):
    clone = copy.deepcopy(element)
    clone.tail = None
    return ET.tostring(clone, encoding="unicode", short_empty_elements=True)


def parse_xml(data, name):
    # No entity definitions, external DTDs, network access or active content execution.
    try:
        if data.startswith((b"\xff\xfe\x00\x00", b"\x00\x00\xfe\xff")):
            raise ConversionError(f"UTF-32 XML is unsupported: {name}")
        if data.startswith((b"\xff\xfe", b"\xfe\xff")):
            decoded = data.decode("utf-16")
        elif data.startswith(b"<\x00?\x00"):
            decoded = data.decode("utf-16-le")
        elif data.startswith(b"\x00<\x00?"):
            decoded = data.decode("utf-16-be")
        else:
            decoded = data.decode("utf-8-sig")
    except UnicodeError as exc:
        raise ConversionError(f"XML must be UTF-8 or UTF-16: {name}") from exc
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", decoded, re.I):
        raise ConversionError(f"DTD/entity declarations are unsupported: {name}")
    try:
        return ET.fromstring(decoded)
    except ET.ParseError as exc:
        raise ConversionError(f"Invalid XML in {name}: {exc}") from exc


def archive_path(base, href):
    url = urlsplit(href)
    decoded_path = unquote(url.path)
    if url.scheme or url.netloc or url.query or decoded_path.startswith(("/", "\\")):
        raise ConversionError(f"Expected an EPUB-local path: {href}")
    path = posixpath.normpath(posixpath.join(posixpath.dirname(base), decoded_path))
    if path.startswith("../") or path == ".." or "\\" in path:
        raise ConversionError(f"Path escapes EPUB: {href}")
    return path


def parse_daily_document(root, year, document_path, language="ja"):
    language = canonical_language(language)
    pattern = date_pattern(language)
    themes = [e for e in root.iter() if has_class(e, "themeScrp")]
    if not themes:
        return None
    headings = [e for e in root.iter(f"{{{XHTML}}}h2") if pattern.search(text(e).replace("\u200b", ""))]
    bodies = [e for e in root.iter() if has_class(e, "bodyTxt")]
    if len(themes) != 1 or len(headings) != 1 or len(bodies) != 1:
        raise ConversionError(f"Ambiguous daily structure in {document_path}")
    heading, theme, body = headings[0], themes[0], bodies[0]
    matches = list(pattern.finditer(text(heading).replace("\u200b", "")))
    if len(matches) != 1:
        raise ConversionError(f"Ambiguous date in {document_path}")
    match = matches[0]
    try:
        day = date(year, int(match[1]), int(match[2]))
    except ValueError as exc:
        raise ConversionError(f"Invalid date in {document_path}") from exc
    weekdays = WEEKDAYS if language == "ja" else CHINESE_WEEKDAYS
    weekday = "日" if language == "zh-CN" and match[3] == "天" else match[3]
    if weekday != weekdays[day.weekday()]:
        raise ConversionError(f"Weekday disagrees with date {day}: {document_path}")
    title = root.find(f"{{{XHTML}}}head/{{{XHTML}}}title")
    title_match = pattern.search(text(title).replace("\u200b", "")) if title is not None else None
    if title_match is None or title_match.groups() != match.groups():
        raise ConversionError(f"Title/heading date disagreement: {document_path}")
    anchors = [e for e in theme.iter(f"{{{XHTML}}}a") if "noteref" in e.get(f"{{{EPUB}}}type", "").split()]
    if len(anchors) != 1 or not text(anchors[0]):
        raise ConversionError(f"Expected one daily scripture reference: {document_path}")
    anchor = anchors[0]
    marker = "\ufff0REFERENCE\ufff1"
    template = plain_text(theme, {anchor: marker}).strip()
    if language == "ja":
        verse, separator, reference_suffix = template.rpartition("（")
        if not separator or not reference_suffix.startswith(marker) or not reference_suffix.endswith("）"):
            raise ConversionError(f"Unknown scripture/reference boundary: {document_path}")
        note = reference_suffix[len(marker):-1]
    else:
        verse, separator, reference_suffix = template.rpartition("——")
        if not separator or not reference_suffix.startswith(marker):
            raise ConversionError(f"Unknown scripture/reference boundary: {document_path}")
        note = reference_suffix[len(marker):]
    if marker in verse or not verse.strip():
        raise ConversionError(f"Empty or ambiguous scripture: {document_path}")
    paragraphs = [{"id": e.get("id"), "text": text(e), "xhtml": xhtml(e)}
                  for e in body.iter(f"{{{XHTML}}}p") if text(e)]
    if not paragraphs:
        raise ConversionError(f"Missing commentary: {document_path}")
    sources = [{"text": text(e), "href": e.get("href")}
               for e in body.iter(f"{{{XHTML}}}a") if "#pcitation" in e.get("href", "")]
    if not sources:
        raise ConversionError(f"Missing commentary publication source: {document_path}")
    for source in sources:
        source["document_path"] = archive_path(document_path, source["href"])
    return {
        "schema_version": 1,
        "date": day.isoformat(),
        "date_label": text(heading),
        "scripture": {
            "text": verse, "reference": text(anchor), "reference_note": note,
            "reference_href": anchor.get("href"),
            "display_text": text(theme), "xhtml": xhtml(theme),
        },
        "commentary": {"paragraphs": paragraphs, "sources": sources},
        "source": {"document_path": document_path, "heading_id": heading.get("id"),
                   "scripture_id": theme.get("id")},
    }


def analyze_epub(path, expected_year=None):
    path = Path(path)
    with path.open("rb") as handle:
        digest = hashlib.file_digest(handle, "sha256").hexdigest()
    records, errors, skipped = [], [], []
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        names = [e.filename for e in entries]
        if len(names) != len(set(names)):
            raise ConversionError("Duplicate archive member names")
        if len(names) > 10000 or sum(e.file_size for e in entries) > 128 * 1024 * 1024:
            raise ConversionError("EPUB exceeds supported archive limits")

        def read_xml(name):
            try:
                entry = archive.getinfo(name)
                if entry.file_size > 32 * 1024 * 1024:
                    raise ConversionError(f"XML member too large: {name}")
                return parse_xml(archive.read(entry), name)
            except KeyError as exc:
                raise ConversionError(f"Missing archive member: {name}") from exc

        container = read_xml("META-INF/container.xml")
        rootfiles = container.findall("{urn:oasis:names:tc:opendocument:xmlns:container}rootfiles/{urn:oasis:names:tc:opendocument:xmlns:container}rootfile")
        if len(rootfiles) != 1:
            raise ConversionError("Expected exactly one EPUB package")
        opf_path = archive_path("", rootfiles[0].get("full-path", ""))
        package = read_xml(opf_path)
        metadata = package.find(f"{{{OPF}}}metadata")
        if metadata is None:
            raise ConversionError("Missing OPF metadata")

        def dc(name):
            return [text(e) for e in metadata.findall(f"{{{DC}}}{name}")]

        titles, languages = dc("title"), dc("language")
        years = sorted(set(re.findall(r"(?<!\d)(?:19|20)\d{2}(?!\d)", " ".join(titles))))
        if len(years) != 1:
            raise ConversionError("Cannot determine a unique content year from dc:title")
        year = int(years[0])
        if expected_year is not None and year != expected_year:
            raise ConversionError(f"Requested year {expected_year} disagrees with title year {year}")
        if len(languages) != 1:
            raise ConversionError(f"Expected exactly one EPUB language, got {languages}")
        language = canonical_language(languages[0])
        publication = {
            "titles": titles, "language": languages[0], "edition_year": year,
            "creators": dc("creator"), "publishers": dc("publisher"),
            "identifiers": dc("identifier"), "dc_dates": dc("date"),
            "modified": [text(e) for e in metadata.findall(f"{{{OPF}}}meta") if e.get("property") == "dcterms:modified"],
            "print_statements": [], "copyright_statements": [],
        }
        manifest = {}
        for item in package.findall(f"{{{OPF}}}manifest/{{{OPF}}}item"):
            if item.get("id") in manifest:
                raise ConversionError("Duplicate manifest id")
            manifest[item.get("id")] = item
        spine = package.findall(f"{{{OPF}}}spine/{{{OPF}}}itemref")
        if not spine:
            raise ConversionError("Empty package spine")
        ruby_count = 0
        for itemref in spine:
            item = manifest.get(itemref.get("idref"))
            if item is None:
                raise ConversionError("Unresolved spine item")
            if item.get("media-type") != "application/xhtml+xml":
                continue
            document_path = archive_path(opf_path, item.get("href", ""))
            root = read_xml(document_path)
            ruby_count += sum(1 for _ in root.iter(f"{{{XHTML}}}ruby"))
            # Collect only bibliographic lines, never interpret attachment text as instructions.
            for paragraph in root.iter(f"{{{XHTML}}}p"):
                value = text(paragraph)
                if re.fullmatch(r"\d{4}年\d{1,2}月印刷(?:版)?", value):
                    publication["print_statements"].append(value)
                if has_class(paragraph, "si") and value.startswith("©"):
                    publication["copyright_statements"].append(value)
            try:
                record = parse_daily_document(root, year, document_path, language)
                if record is None:
                    # A dated heading without its scripture is a broken daily entry, not front matter.
                    dated = any(date_pattern(language).search(text(e).replace("\u200b", "")) for e in root.iter(f"{{{XHTML}}}h2"))
                    if dated:
                        errors.append(f"Dated document lacks scripture: {document_path}")
                    skipped.append(document_path)
                    continue
                for source in record["commentary"]["sources"]:
                    if source["document_path"] not in names:
                        errors.append(f"Missing commentary source document: {source['document_path']}")
                record["language"] = language
                records.append(record)
            except ConversionError as exc:
                errors.append(str(exc))
        for key in ("print_statements", "copyright_statements"):
            publication[key] = list(dict.fromkeys(publication[key]))
        print_years = {int(s[:4]) for s in publication["print_statements"]}
        publication["publication_year"] = next(iter(print_years)) if len(print_years) == 1 else None
        if not publication["print_statements"]:
            errors.append("No recognized print-edition statement; publication metadata needs review")

    counts = Counter(r["date"] for r in records)
    duplicates = sorted(k for k, n in counts.items() if n > 1)
    first, end = date(year, 1, 1), date(year + 1, 1, 1)
    expected = [(first + timedelta(days=i)).isoformat() for i in range((end-first).days)]
    missing = sorted(set(expected) - set(counts))
    unexpected = sorted(set(counts) - set(expected))
    if duplicates:
        errors.append("Duplicate daily dates")
    if missing:
        errors.append("Missing daily dates")
    if unexpected:
        errors.append("Dates outside content year")
    if [r["date"] for r in records] != sorted(r["date"] for r in records):
        errors.append("Daily entries are out of chronological spine order")
    records.sort(key=lambda r: r["date"])
    for record in records:
        record["source"].update({"epub_name": path.name, "epub_sha256": digest,
                                  "opf_path": opf_path, "publication": publication})
    by_date = {r["date"]: r for r in records}
    boundaries = sorted({date(year, m, d).isoformat() for m in range(1, 13)
                         for d in (1, calendar.monthrange(year, m)[1])})
    checks = []
    for key in boundaries:
        record = by_date.get(key)
        if record is None:
            continue
        day = date.fromisoformat(key)
        checks.append({
            "date": key, "document_path": record["source"]["document_path"],
            "previous_date_present": day == first or (day-timedelta(days=1)).isoformat() in by_date,
            "next_date_present": day == end-timedelta(days=1) or (day+timedelta(days=1)).isoformat() in by_date,
            "paragraph_count": len(record["commentary"]["paragraphs"]),
            "scripture_sha256": hashlib.sha256(record["scripture"]["text"].encode()).hexdigest(),
            "commentary_sha256": hashlib.sha256("\n".join(p["text"] for p in record["commentary"]["paragraphs"]).encode()).hexdigest(),
        })
    report = {
        "status": "passed" if not errors else "failed", "bulk_written": False,
        "epub_name": path.name, "epub_sha256": digest, "publication": publication,
        "spine_items": len(spine), "excluded_documents": len(skipped),
        "ruby_elements_in_spine": ruby_count, "record_count": len(records),
        "expected_count": len(expected), "first_date": records[0]["date"] if records else None,
        "last_date": records[-1]["date"] if records else None,
        "monthly_counts": dict(sorted(Counter(r["date"][:7] for r in records).items())),
        "missing_dates": missing, "duplicate_dates": duplicates, "unexpected_dates": unexpected,
        "boundary_checks": checks, "errors": errors,
        "notes": ["Plain text omits ruby rt/rp and presentation page markers; XHTML preserves original markup.",
                  "Daily scripture is the theme quote; groupExt expanded cross-references are excluded.",
                  "Commentary text retains its original source citations; source links are also separate fields."],
    }
    return records, report


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        temporary.replace(path)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("epub", type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--year", type=int, help="Assert the content year; never overrides metadata")
    parser.add_argument("--force", action="store_true", help="Replace existing outputs after successful validation")
    args = parser.parse_args(argv)
    paths = [args.epub.resolve(), args.output.resolve(), args.report.resolve()]
    if len(set(paths)) != 3:
        parser.error("Input, bulk output and report must use different paths")
    if not args.force and any(p.exists() for p in paths[1:]):
        parser.error("Output exists; select new paths or explicitly use --force")
    try:
        records, report = analyze_epub(args.epub, args.year)
    except (ConversionError, OSError, zipfile.BadZipFile) as exc:
        report = {"status": "failed", "bulk_written": False, "errors": [str(exc)]}
        atomic_json(args.report, report)
        print(json.dumps(report, ensure_ascii=False), file=sys.stderr)
        return 1
    if report["errors"]:
        atomic_json(args.report, report)
        print("Validation failed; bulk was not written. Existing bulk, if any, is unchanged.", file=sys.stderr)
        return 1
    bulk = [{"key": r["date"], "value": json.dumps(r, ensure_ascii=False, separators=(",", ":")), "base64": False} for r in records]
    atomic_json(args.output, bulk)
    report["bulk_written"] = True
    report["bulk_bytes"] = args.output.stat().st_size
    atomic_json(args.report, report)
    print(json.dumps({k: report[k] for k in ("status", "record_count", "first_date", "last_date", "bulk_bytes")}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
