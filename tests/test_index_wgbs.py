"""Standard-library tests for the WGBS index helpers (no downloads)."""

from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPT = REPO_ROOT / "scripts" / "index_wgbs.py"

spec = importlib.util.spec_from_file_location("index_wgbs", SCRIPT)
assert spec is not None and spec.loader is not None
index_wgbs = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = index_wgbs
spec.loader.exec_module(index_wgbs)

HEADER = b'track type="bedGraph" description="synthetic"\n'


class AddBinTests(unittest.TestCase):
    def test_add_bin_accumulates_within_a_bin_and_starts_new_bins(self) -> None:
        bins: list[list[float]] = []
        index_wgbs.add_bin(bins, 0, 10)
        index_wgbs.add_bin(bins, 999_999, 20)
        index_wgbs.add_bin(bins, 1_000_000, 5)
        index_wgbs.add_bin(bins, 2_500_000, 7)
        index_wgbs.add_bin(bins, 2_900_000, 3)

        self.assertEqual(
            bins,
            [
                [0, 30, 2],
                [1, 5, 1],
                [2, 10, 2],
            ],
        )

    def test_add_bin_does_not_merge_non_adjacent_bins(self) -> None:
        bins: list[list[float]] = []
        index_wgbs.add_bin(bins, 0, 1)
        index_wgbs.add_bin(bins, 2_000_000, 2)
        index_wgbs.add_bin(bins, 0, 3)

        self.assertEqual(bins, [[0, 1, 1], [2, 2, 1], [0, 3, 1]])


class SerializeBinTests(unittest.TestCase):
    def test_serialize_bins_scales_scores_and_clips_to_contig_size(self) -> None:
        bins = [[0, 30, 2], [1, 5, 1], [3, 15, 2]]
        self.assertEqual(
            index_wgbs.serialize_bins(bins, 3_500_000, scale=100),
            [
                [0, 1_000_000, 0.15, 2],
                [1_000_000, 2_000_000, 0.05, 1],
                [3_000_000, 3_500_000, 0.075, 2],
            ],
        )

    def test_serialize_bins_default_scale_is_one_and_rounds(self) -> None:
        bins = [[0, 1, 3], [10, 15, 1]]
        self.assertEqual(
            index_wgbs.serialize_bins(bins, 10_500_000),
            [
                [0, 1_000_000, 0.33333333, 3],
                [10_000_000, 10_500_000, 15.0, 1],
            ],
        )

    def test_serialize_bins_keeps_empty_bin_list(self) -> None:
        self.assertEqual(index_wgbs.serialize_bins([], 1_000), [])


class IndexCallsTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tempdir.cleanup)
        self.tempdir = Path(self._tempdir.name)
        self.path = self.tempdir / "WGBS_TEST_1_CpG.bedGraph"

    def write(self, data: bytes) -> None:
        self.path.write_bytes(data)

    def test_index_calls_reads_blocks_bins_and_calls(self) -> None:
        lambda_line = b"lambda\t0\t5\t50\t1\t1\n"
        first = b"chr1\t0\t5\t50\t1\t1\textra\n"
        second = b"chr1\t6\t9\t0\t0\t2\textra\n"
        third = b"chr2\t0\t3\t100\t3\t0\textra\n"
        self.write(HEADER + lambda_line + first + second + third)

        contigs: dict[str, dict] = {}
        genome = {"chr1": (0, 100), "chr2": (1, 200)}
        calls = list(
            index_wgbs.index_calls(
                self.path,
                self.path.stat().st_size,
                genome,
                contigs,
            )
        )

        self.assertEqual(
            calls,
            [
                ((0, 0, 5), 1, 2),
                ((0, 6, 9), 0, 2),
                ((1, 0, 3), 3, 3),
            ],
        )
        self.assertEqual(list(contigs), ["chr1", "chr2"])

        chr1_start = len(HEADER) + len(lambda_line)
        chr1_end = chr1_start + len(first) + len(second)
        self.assertEqual(
            contigs["chr1"]["blocks"],
            [[0, 9, chr1_start, chr1_end]],
        )
        self.assertEqual(contigs["chr1"]["bins"], [[0, 50, 2]])
        self.assertEqual(
            contigs["chr2"]["blocks"],
            [[0, 3, chr1_end, chr1_end + len(third)]],
        )
        self.assertEqual(contigs["chr2"]["bins"], [[0, 100, 1]])

    def test_index_calls_starts_a_block_when_the_byte_limit_is_reached(self) -> None:
        rows = [
            b"chr1\t0\t5\t50\t1\t1\n",
            b"chr1\t6\t9\t0\t0\t2\n",
            b"chr1\t10\t15\t100\t3\t0\n",
        ]
        self.write(HEADER + b"".join(rows))
        contigs: dict[str, dict] = {}

        with mock.patch.object(index_wgbs, "BLOCK_BYTES", 10):
            list(
                index_wgbs.index_calls(
                    self.path,
                    self.path.stat().st_size,
                    {"chr1": (0, 100)},
                    contigs,
                )
            )

        start = len(HEADER)
        expected = []
        for row in rows:
            expected.append([int(row.split(b"\t")[1]), int(row.split(b"\t")[2]), start, start + len(row)])
            start += len(row)
        self.assertEqual(contigs["chr1"]["blocks"], expected)

    def test_index_calls_rejects_a_size_mismatch(self) -> None:
        self.write(HEADER + b"chr1\t0\t5\t50\t1\t1\n")
        with self.assertRaisesRegex(ValueError, "size differs"):
            list(
                index_wgbs.index_calls(
                    self.path,
                    self.path.stat().st_size + 1,
                    {"chr1": (0, 100)},
                    {},
                )
            )

    def test_index_calls_requires_the_methyldackel_header(self) -> None:
        self.write(b"chr1\t0\t5\t50\t1\t1\n")
        with self.assertRaisesRegex(ValueError, "MethylDackel header"):
            list(
                index_wgbs.index_calls(
                    self.path,
                    self.path.stat().st_size,
                    {"chr1": (0, 100)},
                    {},
                )
            )

    def test_index_calls_rejects_invalid_intervals_and_percentages(self) -> None:
        for row in (
            b"chr1\t5\t5\t50\t1\t1\n",
            b"chr1\t6\t5\t50\t1\t1\n",
            b"chr1\t0\t5\t101\t1\t1\n",
            b"chr1\t0\t5\t50\t-1\t1\n",
            b"chr1\t0\t101\t50\t1\t1\n",
        ):
            with self.subTest(row=row):
                self.write(HEADER + row)
                with self.assertRaisesRegex(ValueError, "invalid CpG row"):
                    list(
                        index_wgbs.index_calls(
                            self.path,
                            self.path.stat().st_size,
                            {"chr1": (0, 100)},
                            {},
                        )
                    )

    def test_index_calls_rejects_out_of_order_contigs(self) -> None:
        self.write(
            HEADER
            + b"chr2\t0\t5\t50\t1\t1\n"
            + b"chr1\t0\t5\t50\t1\t1\n"
        )
        with self.assertRaisesRegex(ValueError, "out-of-order contig chr1"):
            list(
                index_wgbs.index_calls(
                    self.path,
                    self.path.stat().st_size,
                    {"chr1": (0, 100), "chr2": (1, 200)},
                    {},
                )
            )


if __name__ == "__main__":
    unittest.main()
