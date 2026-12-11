"""Tests for the offline ATAC/WGBS preflight CLI."""

from __future__ import annotations

import gzip
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPT = REPO_ROOT / "scripts" / "preflight_tracks.py"
FIXTURES = Path(__file__).with_name("fixtures") / "preflight"

spec = importlib.util.spec_from_file_location("preflight_tracks", SCRIPT)
assert spec is not None and spec.loader is not None
preflight_tracks = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = preflight_tracks
spec.loader.exec_module(preflight_tracks)

ATAC_VALID = FIXTURES / "atac_valid.narrowPeak"
ATAC_PROBLEMS = FIXTURES / "atac_problems.narrowPeak"
WGBS_VALID = FIXTURES / "wgbs_valid.bedGraph"
WGBS_PROBLEMS = FIXTURES / "wgbs_problems.bedGraph"
CHROM_SIZES = FIXTURES / "chrom.sizes"
CHROM_SIZES_TOO_SMALL = FIXTURES / "chrom.sizes.too_small"


class TempFileMixin(unittest.TestCase):
    def setUp(self) -> None:
        self._tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tempdir.cleanup)
        self.tempdir = Path(self._tempdir.name)

    def write_text(self, name: str, content: str) -> Path:
        path = self.tempdir / name
        path.write_text(content, encoding="utf-8", newline="")
        return path

    def write_bytes(self, name: str, content: bytes) -> Path:
        path = self.tempdir / name
        path.write_bytes(content)
        return path


class NarrowPeakTests(TempFileMixin):
    def test_valid_narrowpeak(self) -> None:
        report = preflight_tracks.preflight(ATAC_VALID, "atac-narrowpeak")

        self.assertEqual(report.kind, "atac-narrowpeak")
        self.assertEqual(report.data_lines, 3)
        self.assertEqual(report.records, 3)
        self.assertEqual(report.issues.error_count, 0)
        self.assertEqual(report.issues.warning_count, 0)
        self.assertEqual(report.observed_max_end, 400)
        self.assertEqual(report.observed_min_start, 0)
        self.assertEqual(list(report.contigs), ["chr1", "chr2"])
        self.assertEqual(report.contigs["chr1"].records, 2)
        self.assertEqual(report.contigs["chr1"].min_start, 100)
        self.assertEqual(report.contigs["chr1"].max_end, 400)
        self.assertEqual(report.contigs["chr2"].max_end, 50)
        self.assertEqual(report.status, "ok")
        self.assertIsNone(report.chrom_sizes)

    def test_narrowpeak_problems(self) -> None:
        report = preflight_tracks.preflight(ATAC_PROBLEMS, "atac")

        self.assertEqual(report.records, 4)
        self.assertEqual(report.data_lines, 5)
        self.assertEqual(report.observed_max_end, 500)
        self.assertEqual(report.contigs["chr1"].records, 3)
        self.assertEqual(report.contigs["chr2"].records, 1)
        self.assertEqual(report.status, "failed")

        self.assertEqual(report.issues.error_codes["invalid_interval"], 1)
        self.assertEqual(report.issues.error_codes["invalid_score"], 1)
        self.assertEqual(report.issues.error_codes["invalid_strand"], 1)
        self.assertEqual(report.issues.error_codes["invalid_p_value"], 1)
        self.assertEqual(report.issues.error_codes["invalid_peak_offset"], 1)
        self.assertEqual(
            report.issues.error_codes["contig_not_contiguous"], 1
        )
        self.assertEqual(report.issues.warning_codes["non_data_line"], 1)
        self.assertEqual(report.issues.warning_codes["atypical_score"], 1)
        self.assertEqual(
            report.issues.warning_codes["atypical_peak_offset"], 1
        )
        self.assertEqual(report.records_with_atypical_score, 1)
        self.assertEqual(report.observed_score_min, 0)
        self.assertEqual(report.observed_score_max, 1001)

        located = {(issue.code, issue.line) for issue in report.issues.issues}
        self.assertIn(("non_data_line", 1), located)
        self.assertIn(("invalid_interval", 3), located)
        self.assertIn(("invalid_score", 4), located)
        self.assertIn(("invalid_strand", 5), located)
        self.assertIn(("invalid_p_value", 5), located)
        self.assertIn(("invalid_peak_offset", 5), located)
        self.assertIn(("contig_not_contiguous", 6), located)

    def test_sorting_overlap_and_non_tab_delimiter(self) -> None:
        unsorted_file = self.write_text(
            "unsorted.narrowPeak",
            "chr1\t100\t200\tp1\t0\t.\t1\t1\t1\t-1\n"
            "chr1\t50\t80\tp2\t0\t.\t1\t1\t1\t-1\n"
            "chr1\t150\t250\tp3\t0\t.\t1\t1\t1\t-1\n",
        )
        report = preflight_tracks.preflight(unsorted_file, "narrowpeak")
        self.assertEqual(report.records, 3)
        self.assertEqual(report.issues.error_codes["not_sorted"], 1)
        self.assertEqual(report.overlap_records, 1)
        self.assertNotIn("overlap", report.issues.warning_codes)

        spaced_file = self.write_text(
            "spaced.narrowPeak",
            "chr1 100 200 p1 0 . 1 1 1 -1\n",
        )
        spaced = preflight_tracks.preflight(spaced_file, "atac")
        self.assertEqual(spaced.records, 0)
        self.assertEqual(spaced.issues.error_codes["bad_column_count"], 1)
        self.assertEqual(
            spaced.issues.error_codes["no_valid_intervals"], 1
        )
        self.assertIn("not tab-delimited", spaced.issues.issues[0].message)

    def test_empty_and_malformed_inputs(self) -> None:
        empty = self.write_text(
            "empty.narrowPeak", "\n# only comments\ntrack name=test\n"
        )
        empty_report = preflight_tracks.preflight(empty, "atac")
        self.assertEqual(empty_report.records, 0)
        self.assertEqual(empty_report.blank_lines, 1)
        self.assertEqual(empty_report.skipped_non_data_lines, 2)
        self.assertEqual(
            empty_report.issues.error_codes["empty_input"], 1
        )

        malformed = self.write_text(
            "malformed.narrowPeak", "chr1\t1\t2\tname\t0\t.\n"
        )
        malformed_report = preflight_tracks.preflight(malformed, "atac")
        self.assertEqual(malformed_report.data_lines, 1)
        self.assertEqual(
            malformed_report.issues.error_codes["bad_column_count"], 1
        )
        self.assertEqual(
            malformed_report.issues.error_codes["no_valid_intervals"], 1
        )

    def test_gzip_crlf_and_bom(self) -> None:
        path = self.write_bytes(
            "peaks.narrowPeak.gz",
            gzip.compress(
                b"\xef\xbb\xbfchr1\t0\t10\tp1\t0\t.\t1\t1\t1\t-1\r\n"
            ),
        )
        report = preflight_tracks.preflight(path, "atac")
        self.assertEqual(report.records, 1)
        self.assertEqual(report.issues.error_count, 0)
        self.assertEqual(
            report.issues.warning_codes["byte_order_mark"], 1
        )
        self.assertEqual(report.contigs["chr1"].max_end, 10)

    def test_issue_examples_are_bounded(self) -> None:
        lines = ["chr1\t0\t10\tp0\t0\t.\t1\t1\t1\t-1\n"]
        lines.extend(
            f"chr1\t{i}\t{i + 1}\n" for i in range(1, 6)
        )
        path = self.write_text("many-problems.narrowPeak", "".join(lines))

        report = preflight_tracks.preflight(
            path, "atac", max_issue_examples=2
        )
        self.assertEqual(report.records, 1)
        self.assertEqual(report.issues.error_count, 5)
        self.assertEqual(report.issues.error_codes["bad_column_count"], 5)
        self.assertEqual(len(report.issues.issues), 2)
        self.assertTrue(report.issues.truncated)
        self.assertGreater(report.issues.total, len(report.issues.issues))


class BedGraphTests(TempFileMixin):
    def test_valid_bedgraph_does_not_impose_wgbs_value_range(self) -> None:
        report = preflight_tracks.preflight(WGBS_VALID, "wgbs-bedgraph")

        self.assertEqual(report.kind, "wgbs-bedgraph")
        self.assertEqual(report.records, 4)
        self.assertEqual(report.observed_max_end, 13)
        self.assertEqual(report.observed_value_min, -1.5)
        self.assertEqual(report.observed_value_max, 42.5)
        self.assertEqual(report.issues.error_count, 0)
        self.assertEqual(report.issues.warning_count, 0)
        self.assertEqual(report.status, "ok")

    def test_bedgraph_problems(self) -> None:
        report = preflight_tracks.preflight(WGBS_PROBLEMS, "bedgraph")

        # Intervals with an invalid value still have a structurally valid
        # start/end and therefore contribute to the observed-end summary.
        self.assertEqual(report.records, 5)
        self.assertEqual(report.data_lines, 6)
        self.assertEqual(report.observed_max_end, 10)
        self.assertEqual(report.observed_value_min, 0.2)
        self.assertEqual(report.observed_value_max, 0.5)
        self.assertEqual(report.issues.error_codes["invalid_interval"], 1)
        self.assertEqual(report.issues.error_codes["invalid_value"], 3)
        self.assertEqual(report.issues.warning_codes["non_data_line"], 1)
        self.assertEqual(report.status, "failed")

    def test_bedgraph_extra_columns_are_reported_but_not_interpreted(
        self,
    ) -> None:
        path = self.write_text(
            "six-columns.bedGraph",
            "chr1\t0\t1\t0.5\t10\t20\n"
            "chr1\t1\t2\t0.75\t0\t0\n",
        )
        report = preflight_tracks.preflight(path, "wgbs")
        self.assertEqual(report.records, 2)
        self.assertEqual(report.observed_value_min, 0.5)
        self.assertEqual(report.observed_value_max, 0.75)
        self.assertEqual(report.column_counts[6], 2)
        self.assertEqual(report.issues.error_count, 0)
        self.assertEqual(report.issues.warning_codes["extra_columns"], 1)
        self.assertEqual(report.status, "warning")
        data = preflight_tracks.report_to_dict(report)
        self.assertEqual(data["observed_column_counts"], {"6": 2})

    def test_bedgraph_requires_at_least_four_columns(self) -> None:
        path = self.write_text(
            "three-columns.bedGraph",
            "chr1\t0\t1\n",
        )
        report = preflight_tracks.preflight(path, "wgbs")
        self.assertEqual(report.records, 0)
        self.assertEqual(report.issues.error_codes["bad_column_count"], 1)
        self.assertEqual(
            report.issues.error_codes["no_valid_intervals"], 1
        )

    def test_bedgraph_rejects_special_float_spellings(self) -> None:
        for spelling in ("nan", "inf", "-inf", "1_000", "0x10"):
            with self.subTest(spelling=spelling):
                path = self.write_text(
                    "value.bedGraph", f"chr1\t0\t1\t{spelling}\n"
                )
                report = preflight_tracks.preflight(path, "wgbs")
                self.assertEqual(
                    report.issues.error_codes["invalid_value"], 1
                )


class ChromSizesTests(TempFileMixin):
    def test_valid_chrom_sizes_and_unused_contigs(self) -> None:
        report = preflight_tracks.preflight(
            ATAC_VALID, "atac", chrom_sizes_path=CHROM_SIZES
        )

        self.assertEqual(report.issues.error_count, 0)
        self.assertEqual(report.issues.warning_count, 0)
        self.assertEqual(list(report.unused_chrom_sizes_contigs), ["chrM"])
        self.assertEqual(report.chrom_sizes["chr1"], 1000)
        self.assertEqual(report.observed_max_end, 400)
        data = preflight_tracks.report_to_dict(report)
        self.assertEqual(data["contigs"][0]["supplied_size"], 1000)
        self.assertEqual(data["chrom_sizes"]["unused_contigs"], ["chrM"])

    def test_interval_end_beyond_supplied_size(self) -> None:
        report = preflight_tracks.preflight(
            ATAC_VALID, "atac", chrom_sizes_path=CHROM_SIZES_TOO_SMALL
        )

        self.assertEqual(
            report.issues.error_codes["chrom_size_interval_end_exceeds"], 2
        )
        self.assertEqual(report.contigs["chr1"].oversize_records, 1)
        self.assertEqual(report.contigs["chr2"].oversize_records, 1)
        # The report still contains the observed end, not a truncated one.
        self.assertEqual(report.observed_max_end, 400)
        self.assertEqual(report.status, "failed")

    def test_contig_absent_from_supplied_sizes(self) -> None:
        path = self.write_text(
            "chrX.narrowPeak",
            "chrX\t0\t10\tp1\t0\t.\t1\t1\t1\t-1\n",
        )
        report = preflight_tracks.preflight(
            path, "atac", chrom_sizes_path=CHROM_SIZES
        )
        self.assertEqual(
            report.issues.error_codes["chrom_size_unknown_contig"], 1
        )
        self.assertEqual(list(report.contigs), ["chrX"])

    def test_chrom_sizes_parsing_accepts_comments_and_extra_columns(
        self,
    ) -> None:
        path = self.write_text(
            "custom.chrom.sizes",
            "# reference lengths\nchr1 1000 extra\nchr2\t500\n",
        )
        sizes = preflight_tracks.load_chrom_sizes(path)
        self.assertEqual(sizes, {"chr1": 1000, "chr2": 500})

    def test_end_equal_to_supplied_size_is_valid(self) -> None:
        peak = self.write_text(
            "boundary.narrowPeak",
            "chr1\t100\t200\tp1\t0\t.\t1\t1\t1\t-1\n",
        )
        exact = self.write_text(
            "exact.chrom.sizes", "chr1\t200\n"
        )
        report = preflight_tracks.preflight(
            peak, "atac", chrom_sizes_path=exact
        )
        self.assertEqual(report.issues.error_count, 0)
        self.assertEqual(report.observed_max_end, 200)

        short = self.write_text(
            "short.chrom.sizes", "chr1\t199\n"
        )
        short_report = preflight_tracks.preflight(
            peak, "atac", chrom_sizes_path=short
        )
        self.assertEqual(
            short_report.issues.error_codes[
                "chrom_size_interval_end_exceeds"
            ],
            1,
        )

    def test_chrom_sizes_errors_are_input_errors(self) -> None:
        duplicate = self.write_text(
            "duplicate.chrom.sizes", "chr1\t10\nchr1\t20\n"
        )
        with self.assertRaisesRegex(
            preflight_tracks.PreflightInputError, "duplicate contig"
        ):
            preflight_tracks.load_chrom_sizes(duplicate)

        bad_length = self.write_text(
            "bad-length.chrom.sizes", "chr1\tx\n"
        )
        with self.assertRaisesRegex(
            preflight_tracks.PreflightInputError, "not a non-negative integer"
        ):
            preflight_tracks.load_chrom_sizes(bad_length)

        empty = self.write_text("empty.chrom.sizes", "# nothing\n")
        with self.assertRaisesRegex(
            preflight_tracks.PreflightInputError, "no contigs"
        ):
            preflight_tracks.load_chrom_sizes(empty)


class CliTests(TempFileMixin):
    def run_cli(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(SCRIPT), *args],
            capture_output=True,
            text=True,
            check=False,
        )

    def test_json_output_and_success_exit(self) -> None:
        result = self.run_cli(
            "atac-narrowpeak", str(ATAC_VALID), "--json"
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["records"], 3)
        self.assertEqual(data["observed_max_end"], 400)
        self.assertEqual(data["contigs"][0]["name"], "chr1")
        self.assertNotIn("supplied_size", data["contigs"][0])

    def test_human_output(self) -> None:
        result = self.run_cli("wgbs-bedgraph", str(WGBS_VALID))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(
            "observed max end: 13 (observed only; not a chromosome size)",
            result.stdout,
        )
        self.assertIn("no WGBS convention assumed", result.stdout)
        self.assertIn("status: OK", result.stdout)
        self.assertIn("chr1", result.stdout)

    def test_human_output_limits_contig_table(self) -> None:
        result = self.run_cli(
            "atac-narrowpeak",
            str(ATAC_VALID),
            "--max-contigs",
            "1",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("1 additional contig(s) not shown", result.stdout)

        full = self.run_cli(
            "atac-narrowpeak",
            str(ATAC_VALID),
            "--max-contigs",
            "0",
        )
        self.assertEqual(full.returncode, 0, full.stderr)
        self.assertNotIn("additional contig(s) not shown", full.stdout)

    def test_validation_failure_exit(self) -> None:
        result = self.run_cli(
            "atac-narrowpeak", str(ATAC_PROBLEMS), "--json"
        )
        self.assertEqual(result.returncode, 1)
        data = json.loads(result.stdout)
        self.assertEqual(data["status"], "failed")
        self.assertEqual(data["error_count"], 6)
        self.assertEqual(data["warning_count"], 3)

    def test_strict_treats_warnings_as_failure(self) -> None:
        path = self.write_text(
            "comment-only-warning.narrowPeak",
            "# synthetic\nchr1\t0\t10\tp1\t0\t.\t1\t1\t1\t-1\n",
        )
        normal = self.run_cli("atac-narrowpeak", str(path), "--json")
        self.assertEqual(normal.returncode, 0)
        normal_data = json.loads(normal.stdout)
        self.assertEqual(normal_data["status"], "warning")
        self.assertEqual(normal_data["error_count"], 0)
        self.assertEqual(normal_data["warning_count"], 1)

        strict = self.run_cli(
            "atac-narrowpeak", str(path), "--json", "--strict"
        )
        self.assertEqual(strict.returncode, 1)
        strict_data = json.loads(strict.stdout)
        self.assertEqual(strict_data["status"], "failed")
        self.assertTrue(strict_data["strict"])

    def test_missing_input_exit_two(self) -> None:
        result = self.run_cli(
            "atac-narrowpeak", str(self.tempdir / "missing.narrowPeak")
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("cannot read", result.stderr)

    def test_truncated_gzip_exit_two(self) -> None:
        content = gzip.compress(b"chr1\t0\t1\t0.5\n")
        path = self.write_bytes("truncated.bedGraph.gz", content[:-4])
        result = self.run_cli("wgbs-bedgraph", str(path))
        self.assertEqual(result.returncode, 2)
        self.assertIn("cannot read", result.stderr)

    def test_bad_chrom_sizes_exit_two(self) -> None:
        sizes = self.write_text(
            "duplicate.chrom.sizes", "chr1\t10\nchr1\t20\n"
        )
        result = self.run_cli(
            "atac-narrowpeak",
            str(ATAC_VALID),
            "--chrom-sizes",
            str(sizes),
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("duplicate contig", result.stderr)


class InputBoundTests(TempFileMixin):
    """Preflight reads files supplied by data authors: bound the read."""

    def test_no_newline_gzip_bomb_is_rejected(self) -> None:
        # ~6 MB decompressed on one line: a no-newline gzip bomb must raise
        # before it is buffered whole.
        payload = b"chr1\t100\t200\t0.5" * 700_000
        path = self.write_bytes(
            "bomb.bedGraph.gz", gzip.compress(payload)
        )
        with self.assertRaises(preflight_tracks.PreflightInputError) as ctx:
            preflight_tracks.preflight(path, "wgbs-bedgraph")
        self.assertIn("line limit", str(ctx.exception))

    def test_oversized_plain_line_is_rejected(self) -> None:
        path = self.write_bytes(
            "long.bedGraph", b"chr1\t100\t200\t0.5" * 700_000 + b"\n"
        )
        with self.assertRaises(preflight_tracks.PreflightInputError) as ctx:
            preflight_tracks.preflight(path, "wgbs-bedgraph")
        self.assertIn("line limit", str(ctx.exception))

    def test_contig_flood_is_rejected(self) -> None:
        lines = [
            f"c{index}\t100\t200\t0.5" for index in range(100_001)
        ]
        path = self.write_text("flood.bedGraph", "\n".join(lines) + "\n")
        with self.assertRaises(preflight_tracks.PreflightInputError) as ctx:
            preflight_tracks.preflight(path, "wgbs-bedgraph")
        self.assertIn("distinct contigs", str(ctx.exception))

    def test_control_characters_are_escaped_in_text_report(self) -> None:
        path = self.write_text(
            "escape.bedGraph",
            "chr1\t100\t200\t0.5\n"
            "\x1b]0;title\x07chrX\t1\t2\t0.9\n",
        )
        report = preflight_tracks.preflight(path, "wgbs-bedgraph")
        text = preflight_tracks.format_report(report)
        self.assertNotIn("\x1b", text)
        self.assertNotIn("\x07", text)
        self.assertIn("\\x1b]0;title\\x07chrX", text)

    def test_safe_name_keeps_printable_names(self) -> None:
        self.assertEqual(preflight_tracks._safe_name("chr1"), "chr1")
        self.assertEqual(preflight_tracks._safe_name("KZ559549.1"), "KZ559549.1")
        self.assertEqual(
            preflight_tracks._safe_name("a\x1b]0;p\x07b"),
            "a\\x1b]0;p\\x07b",
        )
        self.assertEqual(
            preflight_tracks._safe_name("a\x7fb\x85c"),
            "a\\x7fb\\x85c",
        )


if __name__ == "__main__":
    unittest.main()
