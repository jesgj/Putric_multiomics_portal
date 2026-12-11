"""Standard-library tests for the RepeatMasker index builder."""

from __future__ import annotations

import hashlib
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = REPO_ROOT / "scripts"
SCRIPT = SCRIPTS / "index_repeatmasker.py"


def load_module():
    sys.path.insert(0, str(SCRIPTS))
    try:
        spec = importlib.util.spec_from_file_location(
            "index_repeatmasker", SCRIPT
        )
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(SCRIPTS))
    return module


index_repeatmasker = load_module()
SIZES = {"chr1": 1_000, "chr2": 500}


class IndexBedTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tempdir.cleanup)
        self.tempdir = Path(self._tempdir.name)
        self.path = self.tempdir / "repeats.bed"

    def index(self, data: bytes, sizes: dict[str, int] | None = None) -> dict:
        self.path.write_bytes(data)
        return index_repeatmasker.index_bed(
            self.path,
            sizes or SIZES,
            hashlib.md5(data).hexdigest(),
        )

    def test_index_bed_records_offsets_and_cumulative_ends(self) -> None:
        comment = b"# published RepeatMasker BED\n"
        track = b"track name=repeats\n"
        blank = b"\n"
        first = b"chr1\t10\t20\tA\t5.2\n"
        second = b"chr1\t15\t100\tB\t1\n"
        third = b"chr2\t0\t10\tC\t2\n"
        data = comment + track + blank + first + second + third

        index = self.index(data)

        self.assertEqual(index["version"], 1)
        self.assertEqual(index["size"], len(data))
        self.assertEqual(list(index["contigs"]), ["chr1", "chr2"])

        chr1_start = len(comment + track + blank)
        chr1_end = chr1_start + len(first) + len(second)
        # The block keeps the cumulative maximum end so nested repeats remain
        # discoverable even after later starts have moved past them.
        self.assertEqual(
            index["contigs"]["chr1"],
            [[10, 100, chr1_start, chr1_end]],
        )
        self.assertEqual(
            index["contigs"]["chr2"],
            [[0, 10, chr1_end, chr1_end + len(third)]],
        )

    def test_index_bed_splits_blocks_at_the_byte_limit(self) -> None:
        rows = [
            b"chr1\t0\t5\tA\t1\n",
            b"chr1\t10\t15\tB\t2\n",
            b"chr1\t20\t25\tC\t3\n",
        ]
        data = b"# header\n" + b"".join(rows)
        self.path.write_bytes(data)

        with mock.patch.object(index_repeatmasker, "BLOCK_SIZE", 10):
            index = index_repeatmasker.index_bed(
                self.path,
                SIZES,
                hashlib.md5(data).hexdigest(),
            )

        start = len(b"# header\n")
        expected = []
        for row in rows:
            fields = row.split(b"\t")
            expected.append(
                [
                    int(fields[1]),
                    int(fields[2]),
                    start,
                    start + len(row),
                ]
            )
            start += len(row)
        self.assertEqual(index["contigs"]["chr1"], expected)

    def test_index_bed_rejects_a_checksum_mismatch(self) -> None:
        self.path.write_bytes(b"chr1\t0\t10\tA\t1\n")
        with self.assertRaisesRegex(ValueError, "do not match"):
            index_repeatmasker.index_bed(
                self.path, SIZES, "0" * 32
            )

    def test_index_bed_rejects_unsorted_rows(self) -> None:
        data = (
            b"chr1\t10\t20\tA\t1\n"
            b"chr1\t5\t8\tB\t1\n"
        )
        with self.assertRaisesRegex(ValueError, "Unsorted"):
            self.index(data)

    def test_index_bed_rejects_invalid_intervals(self) -> None:
        for row in (
            b"chr1\t10\t10\tA\t1\n",
            b"chr1\t20\t10\tA\t1\n",
            b"chr1\t-1\t10\tA\t1\n",
            b"chr1\t990\t1001\tA\t1\n",
        ):
            with self.subTest(row=row):
                with self.assertRaisesRegex(
                    ValueError, "Invalid Dec23 BED interval"
                ):
                    self.index(row)

    def test_index_bed_rejects_unknown_contigs_and_malformed_rows(self) -> None:
        for row in (
            b"chrX\t0\t10\tA\t1\n",
            b"chr1\tnot-a-number\t10\tA\t1\n",
            b"chr1\t0\n",
        ):
            with self.subTest(row=row):
                with self.assertRaisesRegex(ValueError, "Invalid Dec23 BED row"):
                    self.index(row)

    def test_index_bed_rejects_non_contiguous_contigs(self) -> None:
        data = (
            b"chr1\t0\t10\tA\t1\n"
            b"chr2\t0\t10\tB\t1\n"
            b"chr1\t20\t30\tC\t1\n"
        )
        with self.assertRaisesRegex(ValueError, "not contiguous"):
            self.index(data)

    def test_index_bed_rejects_an_empty_file(self) -> None:
        with self.assertRaisesRegex(ValueError, "do not match"):
            self.index(b"")


if __name__ == "__main__":
    unittest.main()
