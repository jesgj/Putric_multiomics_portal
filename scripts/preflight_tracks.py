#!/usr/bin/env python3
"""Offline preflight for ATAC narrowPeak and WGBS bedGraph interval files.

This script checks the file format and basic interval sanity without requiring a
reference FASTA, GTF, or any network access. It deliberately does not infer
chromosome sizes or WGBS value conventions from the data. Instead it reports the
contigs seen and the maximum end coordinate observed for each contig. If a
``chrom.sizes`` file is supplied, intervals are additionally checked against the
supplied contig names and lengths.

WGBS tables with more than four tab-separated columns are accepted with a
warning: the first four columns are validated as a bedGraph interval and value,
while extra columns are ignored rather than interpreted. ``--allow-header``
suppresses the warning for leading comment/track/browser lines, and
``--allow-extra-columns`` suppresses the extra-column warning (useful for the
six-column MethylDackel files used by this project). ``--ignore-contig NAME``
may be repeated to exclude control contigs such as ``lambda`` from chrom.sizes
checks and failure status while still counting their intervals. The text report
lists the first 25 contigs by default; ``--json`` always includes all contigs.

Usage:
    python scripts/preflight_tracks.py atac-narrowpeak peaks.narrowPeak
    python scripts/preflight_tracks.py wgbs-bedgraph cpg.bedGraph \
        --chrom-sizes genome/chrom.sizes
    python scripts/preflight_tracks.py wgbs-bedgraph cpg.bedGraph \
        --ignore-contig lambda --allow-header --allow-extra-columns
    python scripts/preflight_tracks.py narrowpeak peaks.narrowPeak --json

Exit status is 0 when no errors are found, 1 when validation errors are found
(or when ``--strict`` upgrades warnings to failures), and 2 for usage or input
errors such as an unreadable file or an invalid chrom.sizes file.
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Iterator

KIND_ATAC = "atac-narrowpeak"
KIND_WGBS = "wgbs-bedgraph"

FORMAT_INFO = {
    KIND_ATAC: {
        "label": "ATAC narrowPeak",
        "description": "narrowPeak (BED6+4, 10 tab-separated columns)",
        "fields": 10,
    },
    KIND_WGBS: {
        "label": "WGBS bedGraph",
        "description": "bedGraph (BED4, 4 tab-separated columns)",
        "fields": 4,
    },
}

KIND_ALIASES = {
    KIND_ATAC: KIND_ATAC,
    "narrowpeak": KIND_ATAC,
    "atac": KIND_ATAC,
    KIND_WGBS: KIND_WGBS,
    "bedgraph": KIND_WGBS,
    "wgbs": KIND_WGBS,
}

# ASCII-only numeric parsing avoids Python's acceptance of underscores, NaN,
# infinity, and other spellings that are not valid BED/narrowPeak/bedGraph
# numeric fields.
_NONNEG_INT_RE = re.compile(r"[0-9]+\Z")
_SIGNED_INT_RE = re.compile(r"-?[0-9]+\Z")
_DECIMAL_RE = re.compile(
    r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?\Z"
)

# Input size bounds. Preflight reads files supplied by data authors, so the
# read is bounded: a no-newline gzip bomb must not be buffered whole, a file
# must not carry millions of distinct contigs, and decompressed text must not
# expand without limit. A legitimate bedGraph line is far below the line limit,
# and a genome-scale track file is far below the total budget.
_MAX_LINE_CHARS = 4_000_000
_MAX_TOTAL_CHARS = 16_000_000_000
_MAX_CONTIGS = 100_000


class PreflightInputError(Exception):
    """An input file could not be read or parsed well enough to preflight."""


@dataclass
class ContigStats:
    """Observed records for one contig, in first-seen order."""

    name: str
    first_line: int
    records: int = 0
    min_start: int | None = None
    max_end: int | None = None
    oversize_records: int = 0
    first_oversize_line: int | None = None


@dataclass(frozen=True)
class Issue:
    severity: str
    code: str
    line: int | None
    message: str


class IssueRecorder:
    """Keep issue counts for all rows and examples for a bounded number."""

    def __init__(self, max_examples: int = 100) -> None:
        self.max_examples = max_examples
        self.issues: list[Issue] = []
        self.error_count = 0
        self.warning_count = 0
        self.error_codes: Counter[str] = Counter()
        self.warning_codes: Counter[str] = Counter()

    def add(
        self, severity: str, code: str, line: int | None, message: str
    ) -> None:
        if severity == "error":
            self.error_count += 1
            self.error_codes[code] += 1
        elif severity == "warning":
            self.warning_count += 1
            self.warning_codes[code] += 1
        else:
            raise ValueError(f"unknown issue severity: {severity}")

        if len(self.issues) < self.max_examples:
            self.issues.append(Issue(severity, code, line, message))

    @property
    def total(self) -> int:
        return self.error_count + self.warning_count

    @property
    def truncated(self) -> bool:
        return self.total > len(self.issues)


@dataclass
class PreflightReport:
    kind: str
    input_path: Path
    strict: bool = False
    allow_header: bool = False
    allow_extra_columns: bool = False
    records: int = 0
    data_lines: int = 0
    blank_lines: int = 0
    skipped_non_data_lines: int = 0
    contigs: dict[str, ContigStats] = field(default_factory=dict)
    observed_value_min: float | None = None
    observed_value_max: float | None = None
    observed_score_min: float | None = None
    observed_score_max: float | None = None
    records_with_atypical_score: int = 0
    first_atypical_score_line: int | None = None
    overlap_records: int = 0
    column_counts: Counter[int] = field(default_factory=Counter)
    first_column_count_line: dict[int, int] = field(default_factory=dict)
    chrom_sizes_path: Path | None = None
    chrom_sizes: dict[str, int] | None = None
    unused_chrom_sizes_contigs: list[str] = field(default_factory=list)
    ignored_contig_names: tuple[str, ...] = ()
    ignored_contigs: dict[str, ContigStats] = field(default_factory=dict)
    issues: IssueRecorder = field(default_factory=IssueRecorder)

    @property
    def label(self) -> str:
        return FORMAT_INFO[self.kind]["label"]

    @property
    def format_description(self) -> str:
        return FORMAT_INFO[self.kind]["description"]

    @property
    def observed_max_end(self) -> int | None:
        ends = [s.max_end for s in self.contigs.values() if s.max_end is not None]
        return max(ends) if ends else None

    @property
    def observed_min_start(self) -> int | None:
        starts = [
            s.min_start for s in self.contigs.values() if s.min_start is not None
        ]
        return min(starts) if starts else None

    @property
    def ignored_records(self) -> int:
        return sum(stats.records for stats in self.ignored_contigs.values())

    @property
    def failed(self) -> bool:
        return self.issues.error_count > 0 or (
            self.strict and self.issues.warning_count > 0
        )

    @property
    def status(self) -> str:
        if self.failed:
            return "failed"
        if self.issues.warning_count:
            return "warning"
        return "ok"


def _open_text(path: Path):
    """Open plain text or gzip-compressed input as UTF-8 text."""

    try:
        with path.open("rb") as probe:
            magic = probe.read(2)
    except OSError as exc:
        raise PreflightInputError(f"cannot read {path}: {exc}") from exc

    if magic == b"\x1f\x8b":
        return gzip.open(path, "rt", encoding="utf-8", newline="")
    return path.open("r", encoding="utf-8", newline="")


def _iter_raw_lines(path: Path) -> Iterator[tuple[int, str]]:
    """Yield (line_no, line) with bounded memory use.

    ``readline`` takes a size limit, so a line without newlines (a gzip bomb,
    for example) raises before it can be buffered whole.
    """

    try:
        with _open_text(path) as handle:
            total_chars = 0
            line_no = 0
            while True:
                line = handle.readline(_MAX_LINE_CHARS + 1)
                if not line:
                    break
                line_no += 1
                if len(line) > _MAX_LINE_CHARS:
                    raise PreflightInputError(
                        f"{path}: line {line_no} exceeds the "
                        f"{_MAX_LINE_CHARS} character line limit; "
                        "refusing to buffer it"
                    )
                total_chars += len(line)
                if total_chars > _MAX_TOTAL_CHARS:
                    raise PreflightInputError(
                        f"{path}: decompressed text exceeds the "
                        f"{_MAX_TOTAL_CHARS} character input budget; "
                        "refusing to continue"
                    )
                yield line_no, line
    except (OSError, EOFError) as exc:
        raise PreflightInputError(f"cannot read {path}: {exc}") from exc


def _strip_line_ending(line: str) -> str:
    if line.endswith("\n"):
        line = line[:-1]
    if line.endswith("\r"):
        line = line[:-1]
    return line


def _shorten(text: str, limit: int = 40) -> str:
    """Return a short, single-line preview without dumping a whole record."""

    text = text.replace("\t", "\\t")
    if len(text) > limit:
        return text[:limit] + "..."
    return text


def _safe_name(name: str) -> str:
    """Escape control characters before echoing a data-supplied name.

    Contig names come from the supplied files. The issue messages show them
    with repr(); the plain text tables must not echo an escape sequence raw.
    Printable ASCII and characters above the C1 range pass through unchanged.
    """

    return "".join(
        char
        if " " <= char <= "~" or char > "\x9f"
        else f"\\x{ord(char):02x}"
        for char in name
    )


def _parse_uint(
    text: str, field_name: str, code: str, line: int, issues: IssueRecorder
) -> int | None:
    if not _NONNEG_INT_RE.fullmatch(text):
        issues.add(
            "error",
            code,
            line,
            f"{field_name} is not a non-negative integer: {_shorten(text)!r}",
        )
        return None
    return int(text)


def _parse_decimal(text: str) -> float | None:
    if not _DECIMAL_RE.fullmatch(text):
        return None
    try:
        value = float(text)
    except ValueError:
        return None
    if not math.isfinite(value):
        return None
    return value


def _parse_decimal_field(
    text: str,
    field_name: str,
    code: str,
    line: int,
    issues: IssueRecorder,
) -> float | None:
    value = _parse_decimal(text)
    if value is None:
        issues.add(
            "error",
            code,
            line,
            f"{field_name} is not a finite decimal number: {_shorten(text)!r}",
        )
    return value


def _format_number(value: float) -> str:
    return format(value, ".12g")


def load_chrom_sizes(path: Path) -> dict[str, int]:
    """Read the first two columns of a chrom.sizes-like file.

    Comments, blank lines, and additional columns are ignored. Contig names are
    preserved exactly; lengths must be non-negative integers and contig names
    must be unique.
    """

    sizes: dict[str, int] = {}
    current_line = 0
    try:
        for line_no, raw_line in _iter_raw_lines(path):
            current_line = line_no
            text = _strip_line_ending(raw_line)
            if line_no == 1 and text.startswith("\ufeff"):
                text = text[1:]
            if not text.strip() or text.lstrip().startswith("#"):
                continue

            fields = text.split()
            if len(fields) < 2:
                raise PreflightInputError(
                    f"{path}:{line_no}: expected a contig name and length"
                )
            contig, length_text = fields[0], fields[1]
            if not _NONNEG_INT_RE.fullmatch(length_text):
                raise PreflightInputError(
                    f"{path}:{line_no}: contig length for {contig!r} is not a "
                    f"non-negative integer: {_shorten(length_text)!r}"
                )
            if contig in sizes:
                raise PreflightInputError(
                    f"{path}:{line_no}: duplicate contig {contig!r}"
                )
            sizes[contig] = int(length_text)
    except UnicodeDecodeError as exc:
        raise PreflightInputError(
            f"{path}:{current_line + 1}: file is not valid UTF-8"
        ) from exc

    if not sizes:
        raise PreflightInputError(f"{path}: no contigs found")
    return sizes


def _validate_interval(
    fields: list[str], line: int, issues: IssueRecorder
) -> tuple[str, int, int] | None:
    chrom = fields[0]
    ok = True
    if not chrom:
        issues.add("error", "empty_chrom", line, "chrom field is empty")
        ok = False
    elif any(char.isspace() for char in chrom):
        issues.add(
            "error",
            "whitespace_in_chrom",
            line,
            f"chrom contains whitespace: {_shorten(chrom)!r}",
        )
        ok = False

    start = _parse_uint(fields[1], "start", "invalid_start", line, issues)
    end = _parse_uint(fields[2], "end", "invalid_end", line, issues)
    if start is None or end is None:
        ok = False
    elif start >= end:
        issues.add(
            "error",
            "invalid_interval",
            line,
            f"start {start} is not less than end {end}",
        )
        ok = False

    if not ok or start is None or end is None:
        return None
    return chrom, start, end


def _process_narrowpeak(
    fields: list[str],
    line: int,
    issues: IssueRecorder,
    report: PreflightReport,
) -> tuple[str, int, int] | None:
    interval = _validate_interval(fields, line, issues)

    name = fields[3]
    if not name:
        issues.add("error", "invalid_name", line, "name field is empty")

    score = _parse_decimal_field(
        fields[4], "score", "invalid_score", line, issues
    )
    if score is not None:
        if (
            report.observed_score_min is None
            or score < report.observed_score_min
        ):
            report.observed_score_min = score
        if (
            report.observed_score_max is None
            or score > report.observed_score_max
        ):
            report.observed_score_max = score
        if not score.is_integer() or score < 0 or score > 1000:
            report.records_with_atypical_score += 1
            if report.first_atypical_score_line is None:
                report.first_atypical_score_line = line

    strand = fields[5]
    if strand not in {"+", "-", "."}:
        issues.add(
            "error",
            "invalid_strand",
            line,
            f"strand must be '+', '-', or '.' (found {_shorten(strand)!r})",
        )

    _parse_decimal_field(
        fields[6], "signalValue", "invalid_signal_value", line, issues
    )
    _parse_decimal_field(fields[7], "pValue", "invalid_p_value", line, issues)
    _parse_decimal_field(fields[8], "qValue", "invalid_q_value", line, issues)

    peak_text = fields[9]
    if not _SIGNED_INT_RE.fullmatch(peak_text):
        issues.add(
            "error",
            "invalid_peak_offset",
            line,
            "peak offset is not an integer: "
            f"{_shorten(peak_text)!r}",
        )
    else:
        peak = int(peak_text)
        if peak < -1:
            issues.add(
                "error",
                "invalid_peak_offset",
                line,
                f"peak offset must be -1 or non-negative (found {peak})",
            )
        elif interval is not None and peak >= 0:
            _, start, end = interval
            length = end - start
            if peak >= length:
                issues.add(
                    "warning",
                    "atypical_peak_offset",
                    line,
                    f"peak offset {peak} is outside interval length {length}",
                )

    return interval


def _process_bedgraph(
    fields: list[str],
    line: int,
    issues: IssueRecorder,
    report: PreflightReport,
) -> tuple[str, int, int] | None:
    interval = _validate_interval(fields, line, issues)

    value = _parse_decimal_field(
        fields[3], "value", "invalid_value", line, issues
    )
    if value is not None:
        # Report the observed range only. Do not assume a WGBS value is a
        # fraction, a percentage, a count, or bounded by any particular range.
        if report.observed_value_min is None or value < report.observed_value_min:
            report.observed_value_min = value
        if report.observed_value_max is None or value > report.observed_value_max:
            report.observed_value_max = value

    return interval


def _record_interval(
    report: PreflightReport,
    interval: tuple[str, int, int],
    line: int,
    *,
    ignored: bool = False,
) -> None:
    chrom, start, end = interval
    collection = report.ignored_contigs if ignored else report.contigs
    stats = collection.get(chrom)
    if stats is None:
        if len(collection) >= _MAX_CONTIGS:
            raise PreflightInputError(
                f"{report.input_path}: line {line}: more than {_MAX_CONTIGS} "
                "distinct contigs; refusing to track more"
            )
        stats = ContigStats(name=chrom, first_line=line)
        collection[chrom] = stats

    stats.records += 1
    if stats.min_start is None or start < stats.min_start:
        stats.min_start = start
    if stats.max_end is None or end > stats.max_end:
        stats.max_end = end

    if (
        not ignored
        and report.chrom_sizes is not None
        and chrom in report.chrom_sizes
    ):
        if end > report.chrom_sizes[chrom]:
            stats.oversize_records += 1
            if stats.first_oversize_line is None:
                stats.first_oversize_line = line

    report.records += 1


def _is_non_data_line(text: str) -> bool:
    stripped = text.lstrip()
    if stripped.startswith("#"):
        return True
    if stripped.startswith("track") and (
        len(stripped) == 5 or stripped[5].isspace()
    ):
        return True
    if stripped.startswith("browser") and (
        len(stripped) == 7 or stripped[7].isspace()
    ):
        return True
    return False


def _finalize_chrom_sizes(report: PreflightReport) -> None:
    sizes = report.chrom_sizes
    if sizes is None:
        return

    for stats in report.contigs.values():
        size = sizes.get(stats.name)
        if size is None:
            report.issues.add(
                "error",
                "chrom_size_unknown_contig",
                stats.first_line,
                f"contig {stats.name!r} is absent from the supplied "
                f"chrom.sizes ({stats.records} valid interval(s); observed "
                f"max end {stats.max_end})",
            )
        elif stats.oversize_records:
            report.issues.add(
                "error",
                "chrom_size_interval_end_exceeds",
                stats.first_oversize_line,
                f"{stats.oversize_records} interval(s) on contig "
                f"{stats.name!r} end beyond the supplied size {size} "
                f"(observed max end {stats.max_end})",
            )

    report.unused_chrom_sizes_contigs = [
        name
        for name in sizes
        if name not in report.contigs and name not in report.ignored_contigs
    ]


def _finalize_report(report: PreflightReport) -> None:
    """Add summary-level warnings and run optional chrom.sizes checks."""

    if report.kind == KIND_ATAC and report.records_with_atypical_score:
        assert report.observed_score_min is not None
        assert report.observed_score_max is not None
        report.issues.add(
            "warning",
            "atypical_score",
            report.first_atypical_score_line,
            f"{report.records_with_atypical_score} record(s) have scores "
            "outside the narrowPeak convention of an integer from 0 to 1000 "
            f"(observed score range {_format_number(report.observed_score_min)} "
            f".. {_format_number(report.observed_score_max)}); "
            "the intervals remain structurally valid",
        )

    if report.kind == KIND_WGBS and not report.allow_extra_columns:
        expected = FORMAT_INFO[KIND_WGBS]["fields"]
        for count in sorted(report.column_counts):
            if count <= expected:
                continue
            report.issues.add(
                "warning",
                "extra_columns",
                report.first_column_count_line.get(count),
                f"{report.column_counts[count]} data row(s) have {count} "
                f"tab-separated columns; standard bedGraph has {expected}. "
                f"The first {expected} columns were validated as the interval "
                "and value; additional columns were ignored, not interpreted",
            )

    _finalize_chrom_sizes(report)


def preflight(
    input_path: Path | str,
    kind: str,
    *,
    chrom_sizes_path: Path | str | None = None,
    max_issue_examples: int = 100,
    strict: bool = False,
    ignore_contigs: Iterable[str] = (),
    allow_header: bool = False,
    allow_extra_columns: bool = False,
) -> PreflightReport:
    """Validate one narrowPeak or bedGraph file and return a report.

    ``ignore_contigs`` names control contigs (for example ``lambda``) whose
    intervals are counted separately and excluded from the regular contig
    table and chrom.sizes checks. ``allow_header`` keeps skipping comment,
    track, and browser lines but does not warn about them. For bedGraph input,
    ``allow_extra_columns`` keeps parsing only the first four fields but does
    not warn about additional columns.
    """

    normalized_kind = KIND_ALIASES.get(kind)
    if normalized_kind is None:
        raise ValueError(f"unknown format kind: {kind}")
    if max_issue_examples < 0:
        raise ValueError("max_issue_examples must be non-negative")

    ignored_names = tuple(dict.fromkeys(ignore_contigs))
    ignored_set = frozenset(ignored_names)

    path = Path(input_path)
    sizes: dict[str, int] | None = None
    if chrom_sizes_path is not None:
        sizes = load_chrom_sizes(Path(chrom_sizes_path))

    report = PreflightReport(
        kind=normalized_kind,
        input_path=path,
        strict=strict,
        allow_header=allow_header,
        allow_extra_columns=allow_extra_columns,
        chrom_sizes_path=Path(chrom_sizes_path) if chrom_sizes_path else None,
        chrom_sizes=sizes,
        ignored_contig_names=ignored_names,
        issues=IssueRecorder(max_issue_examples),
    )

    expected_fields = FORMAT_INFO[normalized_kind]["fields"]
    processor = (
        _process_narrowpeak if normalized_kind == KIND_ATAC else _process_bedgraph
    )

    prev_chrom: str | None = None
    prev_start: int | None = None
    prev_end: int | None = None
    current_line = 0

    try:
        for line_no, raw_line in _iter_raw_lines(path):
            current_line = line_no
            text = _strip_line_ending(raw_line)
            if line_no == 1 and text.startswith("\ufeff"):
                report.issues.add(
                    "warning",
                    "byte_order_mark",
                    line_no,
                    "UTF-8 byte order mark stripped before parsing",
                )
                text = text[1:]

            if not text.strip():
                report.blank_lines += 1
                continue
            if _is_non_data_line(text):
                if not allow_header:
                    report.issues.add(
                        "warning",
                        "non_data_line",
                        line_no,
                        "comment, track, or browser line skipped; "
                        "conversion inputs should be headerless",
                    )
                report.skipped_non_data_lines += 1
                continue

            report.data_lines += 1
            if "\x00" in text:
                report.issues.add(
                    "error", "nul_byte", line_no, "NUL byte found in line"
                )
                continue

            fields = text.split("\t")
            column_count = len(fields)
            report.column_counts[column_count] += 1
            report.first_column_count_line.setdefault(column_count, line_no)

            too_few = column_count < expected_fields
            nonstandard_narrowpeak = (
                normalized_kind == KIND_ATAC
                and column_count != expected_fields
            )
            if too_few or nonstandard_narrowpeak:
                if column_count == 1 and any(
                    char.isspace() for char in text
                ):
                    detail = (
                        "not tab-delimited (found one whitespace-separated "
                        f"field; expected {expected_fields} tab-separated "
                        "fields)"
                    )
                else:
                    detail = (
                        f"expected {expected_fields} tab-separated fields, "
                        f"found {column_count}"
                    )
                report.issues.add(
                    "error", "bad_column_count", line_no, detail
                )
                continue

            # bedGraph with additional columns is reported once at the end.
            # Only the standard interval and value columns are validated;
            # extra columns are not interpreted.
            if column_count > expected_fields:
                fields = fields[:expected_fields]

            interval = processor(fields, line_no, report.issues, report)
            if interval is None:
                continue

            chrom, start, end = interval
            if chrom in ignored_set:
                # Ignored control contigs are counted for the report but do not
                # participate in contig/order/chrom.sizes validation or failure
                # status. Interspersed control records must not disturb the
                # ordering state of the real contigs either.
                _record_interval(report, interval, line_no, ignored=True)
                continue

            is_new_contig = chrom not in report.contigs
            _record_interval(report, interval, line_no)

            if is_new_contig:
                prev_chrom = chrom
                prev_start = start
                prev_end = end
            elif chrom != prev_chrom:
                report.issues.add(
                    "error",
                    "contig_not_contiguous",
                    line_no,
                    f"contig {chrom!r} reappears after contig "
                    f"{prev_chrom!r}; records for each contig must be "
                    "contiguous",
                )
                prev_chrom = chrom
                prev_start = start
                prev_end = end
            else:
                assert prev_start is not None and prev_end is not None
                if start < prev_start:
                    report.issues.add(
                        "error",
                        "not_sorted",
                        line_no,
                        f"start {start} is less than the previous start "
                        f"{prev_start} on contig {chrom!r}",
                    )
                elif start < prev_end:
                    # Overlaps are allowed in narrowPeak/BigBed and some
                    # bedGraph producers. Count them for the report without
                    # declaring the interval structure invalid.
                    report.overlap_records += 1
                prev_start = start
                if end > prev_end:
                    prev_end = end
    except UnicodeDecodeError as exc:
        report.issues.add(
            "error",
            "decode_error",
            current_line + 1,
            "input is not valid UTF-8",
        )

    if report.data_lines == 0:
        report.issues.add(
            "error",
            "empty_input",
            None,
            "no data lines found (blank, comment, and track lines are ignored)",
        )
    elif report.records == 0:
        report.issues.add(
            "error",
            "no_valid_intervals",
            None,
            "no structurally valid intervals found",
        )

    _finalize_report(report)
    return report


def _status_label(report: PreflightReport) -> str:
    if report.status == "failed":
        return "FAILED"
    if report.status == "warning":
        return "WARNINGS"
    return "OK"


def report_to_dict(report: PreflightReport) -> dict:
    """Convert a report to JSON-serializable data."""

    sizes = report.chrom_sizes
    contigs = []
    for stats in report.contigs.values():
        item = {
            "name": stats.name,
            "records": stats.records,
            "observed_min_start": stats.min_start,
            "observed_max_end": stats.max_end,
        }
        if sizes is not None:
            item["supplied_size"] = sizes.get(stats.name)
            item["records_ending_beyond_supplied_size"] = stats.oversize_records
        contigs.append(item)

    data = {
        "format": report.kind,
        "format_description": report.format_description,
        "input": str(report.input_path),
        "data_lines": report.data_lines,
        "records": report.records,
        "blank_lines": report.blank_lines,
        "skipped_non_data_lines": report.skipped_non_data_lines,
        "contig_count": len(contigs),
        "contigs": contigs,
        "ignored_contig_names": list(report.ignored_contig_names),
        "ignored_contigs": [
            {
                "name": stats.name,
                "first_line": stats.first_line,
                "records": stats.records,
                "observed_min_start": stats.min_start,
                "observed_max_end": stats.max_end,
            }
            for stats in report.ignored_contigs.values()
        ],
        "ignored_records": report.ignored_records,
        "observed_min_start": report.observed_min_start,
        "observed_max_end": report.observed_max_end,
        "overlapping_intervals": report.overlap_records,
        "observed_column_counts": {
            str(count): report.column_counts[count]
            for count in sorted(report.column_counts)
        },
        "status": report.status,
        "strict": report.strict,
        "allow_header": report.allow_header,
        "allow_extra_columns": report.allow_extra_columns,
        "error_count": report.issues.error_count,
        "warning_count": report.issues.warning_count,
        "issue_counts": {
            "error": dict(sorted(report.issues.error_codes.items())),
            "warning": dict(sorted(report.issues.warning_codes.items())),
        },
        "issues": [
            {
                "severity": issue.severity,
                "code": issue.code,
                "line": issue.line,
                "message": issue.message,
            }
            for issue in report.issues.issues
        ],
        "issues_truncated": report.issues.truncated,
    }
    if report.kind == KIND_WGBS:
        data["observed_value_min"] = report.observed_value_min
        data["observed_value_max"] = report.observed_value_max
    if report.kind == KIND_ATAC:
        data["observed_score_min"] = report.observed_score_min
        data["observed_score_max"] = report.observed_score_max
        data["records_with_atypical_score"] = (
            report.records_with_atypical_score
        )
    if sizes is not None:
        data["chrom_sizes"] = {
            "path": str(report.chrom_sizes_path),
            "contig_count": len(sizes),
            "unused_contigs": list(report.unused_chrom_sizes_contigs),
        }
    return data


def format_report(report: PreflightReport, max_contigs: int = 25) -> str:
    """Render a human-readable text report.

    ``max_contigs`` limits only the text contig table; JSON always includes all
    contigs. Use 0 to list every contig in the text report.
    """

    lines = [
        f"{report.label} preflight",
        f"input: {report.input_path}",
        f"format: {report.format_description}",
    ]
    if report.chrom_sizes_path is not None:
        lines.append(
            f"chrom.sizes: {report.chrom_sizes_path} "
            f"({len(report.chrom_sizes or {})} contigs)"
        )
    lines.append("")
    lines.append(f"data lines: {report.data_lines}")
    lines.append(f"structurally valid intervals: {report.records}")
    lines.append(f"contigs: {len(report.contigs)}")
    if report.ignored_contigs:
        lines.append(
            f"ignored contigs: {len(report.ignored_contigs)} "
            f"({report.ignored_records} interval(s); excluded from checks)"
        )
    max_end = report.observed_max_end
    lines.append(
        "observed max end: "
        + (str(max_end) if max_end is not None else "none")
        + " (observed only; not a chromosome size)"
    )
    if report.kind == KIND_WGBS:
        if report.observed_value_min is None:
            lines.append("observed value range: none")
        else:
            lines.append(
                "observed value range: "
                f"{_format_number(report.observed_value_min)} .. "
                f"{_format_number(report.observed_value_max)} "
                "(as provided; no WGBS convention assumed)"
            )
    if (
        report.kind == KIND_ATAC
        and report.records_with_atypical_score
        and report.observed_score_min is not None
    ):
        assert report.observed_score_max is not None
        lines.append(
            "observed score range: "
            f"{_format_number(report.observed_score_min)} .. "
            f"{_format_number(report.observed_score_max)} "
            f"({report.records_with_atypical_score} record(s) outside "
            "integer 0-1000)"
        )
    if report.overlap_records:
        lines.append(
            f"overlapping intervals: {report.overlap_records} "
            "(informational; overlap is not a format error)"
        )
    expected_fields = FORMAT_INFO[report.kind]["fields"]
    if report.column_counts and (
        len(report.column_counts) > 1
        or any(count != expected_fields for count in report.column_counts)
    ):
        counts = ", ".join(
            f"{count}: {report.column_counts[count]}"
            for count in sorted(report.column_counts)
        )
        lines.append(
            f"observed column counts: {counts} "
            f"(standard width is {expected_fields} columns)"
        )
    if report.blank_lines or report.skipped_non_data_lines:
        lines.append(
            "ignored lines: "
            f"{report.blank_lines} blank, "
            f"{report.skipped_non_data_lines} comment/track/browser"
        )
    lines.append("")
    lines.append(
        f"status: {_status_label(report)} "
        f"({report.issues.error_count} errors, "
        f"{report.issues.warning_count} warnings"
        + (", strict" if report.strict else "")
        + ")"
    )

    if report.issues.total:
        lines.append("issue counts:")
        for severity, codes in (
            ("error", report.issues.error_codes),
            ("warning", report.issues.warning_codes),
        ):
            for code in sorted(codes):
                lines.append(f"  {severity} {code}: {codes[code]}")

    if report.issues.issues:
        lines.append("")
        lines.append("issues:")
        ordered_issues = sorted(
            report.issues.issues,
            key=lambda issue: (
                issue.line is None,
                issue.line if issue.line is not None else 0,
            ),
        )
        for issue in ordered_issues:
            location = (
                f"line {issue.line}" if issue.line is not None else "input"
            )
            lines.append(
                f"  {location}: {issue.severity} [{issue.code}]: "
                f"{issue.message}"
            )
        if report.issues.truncated:
            hidden = report.issues.total - len(report.issues.issues)
            lines.append(
                f"  ... {hidden} additional issue(s) not shown; "
                "increase --max-issues to display more"
            )

    if report.contigs:
        lines.append("")
        lines.append("contigs (first-seen order):")
        all_stats = list(report.contigs.values())
        shown = all_stats if max_contigs <= 0 else all_stats[:max_contigs]
        display_names = [_safe_name(stats.name) for stats in shown]
        name_width = max(
            len("contig"), *(len(name) for name in display_names)
        )
        has_sizes = report.chrom_sizes is not None
        header = (
            f"  {'contig':<{name_width}}  {'records':>8}  "
            f"{'min start':>10}  {'max end':>12}"
        )
        if has_sizes:
            header += f"  {'supplied size':>14}"
        lines.append(header)
        for stats, display_name in zip(shown, display_names):
            min_start = stats.min_start if stats.min_start is not None else "-"
            max_end = stats.max_end if stats.max_end is not None else "-"
            row = (
                f"  {display_name:<{name_width}}  {stats.records:>8}  "
                f"{str(min_start):>10}  {str(max_end):>12}"
            )
            if has_sizes:
                supplied = (report.chrom_sizes or {}).get(stats.name)
                row += f"  {str(supplied if supplied is not None else '-'):>14}"
            lines.append(row)
        hidden_contigs = len(all_stats) - len(shown)
        if hidden_contigs:
            lines.append(
                f"  ... {hidden_contigs} additional contig(s) not shown; "
                "use --json or --max-contigs 0 for all"
            )

    if report.ignored_contigs:
        lines.append("")
        lines.append("ignored contigs (excluded from failure status):")
        for stats in report.ignored_contigs.values():
            lines.append(
                f"  {_safe_name(stats.name)}: {stats.records} interval(s), "
                f"observed {stats.min_start}-{stats.max_end}"
            )

    if report.unused_chrom_sizes_contigs:
        names = report.unused_chrom_sizes_contigs
        preview = ", ".join(_safe_name(name) for name in names[:10])
        if len(names) > 10:
            preview += f", ... ({len(names)} total)"
        lines.append("")
        lines.append(
            f"supplied chrom.sizes contigs with no records: {preview}"
        )

    return "\n".join(lines)


def _nonnegative_int(text: str) -> int:
    try:
        value = int(text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("expected an integer") from exc
    if value < 0:
        raise argparse.ArgumentTypeError("expected a non-negative integer")
    return value


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Offline format and interval preflight for ATAC narrowPeak and "
            "WGBS bedGraph files. No reference FASTA/GTF or network access "
            "is required."
        ),
        epilog=(
            "Observed maximum ends are reported as supplied; chromosome sizes "
            "are never inferred. Supplying --chrom-sizes additionally checks "
            "contig names and end <= supplied length. WGBS values are checked "
            "for finite numeric format only; no methylation-range convention "
            "is assumed."
        ),
    )
    subparsers = parser.add_subparsers(dest="kind", required=True)

    def add_common(p: argparse.ArgumentParser) -> None:
        p.add_argument("input", type=Path, help="input file (plain or gzip)")
        p.add_argument(
            "--chrom-sizes",
            type=Path,
            metavar="PATH",
            help=(
                "optional chrom.sizes file; uses the first two columns "
                "(contig, length)"
            ),
        )
        p.add_argument(
            "--json",
            action="store_true",
            help="emit a machine-readable JSON report",
        )
        p.add_argument(
            "--max-issues",
            type=_nonnegative_int,
            default=100,
            metavar="N",
            help="maximum number of individual issues to display (default: 100)",
        )
        p.add_argument(
            "--max-contigs",
            type=_nonnegative_int,
            default=25,
            metavar="N",
            help=(
                "maximum number of contigs to list in the text report; "
                "0 lists all (default: 25; JSON always lists all)"
            ),
        )
        p.add_argument(
            "--strict",
            action="store_true",
            help="treat warnings as validation failures",
        )
        p.add_argument(
            "--ignore-contig",
            action="append",
            default=[],
            dest="ignore_contigs",
            metavar="NAME",
            help=(
                "exclude a contig from chrom.sizes checks and failure status "
                "(repeatable; for example --ignore-contig lambda)"
            ),
        )
        p.add_argument(
            "--allow-header",
            action="store_true",
            help=(
                "skip comment/track/browser header lines without the "
                "non_data_line warning"
            ),
        )
        p.add_argument(
            "--allow-extra-columns",
            action="store_true",
            help=(
                "for WGBS bedGraph, validate the first four columns and "
                "ignore extra columns without the extra_columns warning"
            ),
        )

    atac = subparsers.add_parser(
        "atac-narrowpeak",
        aliases=["narrowpeak", "atac"],
        help="preflight an ATAC narrowPeak (BED6+4) file",
        description="Preflight an ATAC narrowPeak (BED6+4) file.",
    )
    add_common(atac)

    wgbs = subparsers.add_parser(
        "wgbs-bedgraph",
        aliases=["bedgraph", "wgbs"],
        help="preflight a WGBS bedGraph (BED4) file",
        description=(
            "Preflight a WGBS bedGraph (BED4) file. Additional columns are "
            "reported as a warning and ignored, not interpreted."
        ),
    )
    add_common(wgbs)

    return parser


def main(argv: Iterable[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)

    kind = KIND_ALIASES.get(args.kind)
    if kind is None:
        parser.error(f"unknown format: {args.kind}")

    try:
        report = preflight(
            args.input,
            kind,
            chrom_sizes_path=args.chrom_sizes,
            max_issue_examples=args.max_issues,
            strict=args.strict,
            ignore_contigs=args.ignore_contigs,
            allow_header=args.allow_header,
            allow_extra_columns=args.allow_extra_columns,
        )
    except PreflightInputError as exc:
        print(f"preflight_tracks: error: {exc}", file=sys.stderr)
        return 2

    if args.json:
        print(json.dumps(report_to_dict(report), indent=2, sort_keys=False))
    else:
        print(format_report(report, max_contigs=args.max_contigs))
    return 1 if report.failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
