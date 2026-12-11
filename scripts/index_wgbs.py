"""Index the original BioStudies WGBS bedGraphs by genomic interval and byte offset."""

import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import sleep
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
INPUT = ROOT / '.tools/reviewer/downloads/E-MTAB-17267'
CHROM_SIZES = ROOT / '.tools/genome-browser/chrom.sizes'
OUTPUT = ROOT / 'web/wgbs-index'
SOURCE = 'https://ftp.ebi.ac.uk/pub/databases/biostudies/E-MTAB-/267/E-MTAB-17267/Files/'
SOURCE_SIZES = {
    'DGZ': (689863242, 683836029),
    'DZ': (696040375, 675915676),
    'GD': (696895756, 694285564),
    'GZ': (679330984, 675709582),
    'PN': (708155636, 692007882),
}
BLOCK_BYTES = 128 * 1024
BIN_SIZE = 1_000_000
PROBE_BYTES = 128


def filename(sample):
    return f'WGBS_{sample}_CpG.bedGraph'


def add_bin(bins, start, score):
    index = start // BIN_SIZE
    if not bins or bins[-1][0] != index:
        bins.append([index, score, 1])
    else:
        bins[-1][1] += score
        bins[-1][2] += 1


def serialize_bins(bins, chrom_size, scale=1):
    return [[index * BIN_SIZE, min((index + 1) * BIN_SIZE, chrom_size),
             round(total / (count * scale), 8), count] for index, total, count in bins]


def index_calls(path, size, genome, contigs):
    if path.stat().st_size != size:
        raise ValueError(f'{path.name}: size differs from the original BioStudies file')
    with path.open('rb') as handle:
        header = handle.readline()
        if not header.startswith(b'track type="bedGraph"'):
            raise ValueError(f'{path.name}: expected a MethylDackel header')
        offset = len(header)
        last_chrom = None
        last_rank = -1
        for line in handle:
            byte_start = offset
            offset += len(line)
            fields = line.split(b'\t')
            if len(fields) < 6:
                raise ValueError(
                    f'{path.name}: expected at least 6 columns at byte '
                    f'{byte_start}, found {len(fields)}'
                )
            chrom, start, end, percent, methylated, unmethylated = fields[:6]
            if chrom == b'lambda':
                continue
            if chrom != last_chrom:
                name = chrom.decode('ascii')
                rank, chrom_size = genome[name]
                if rank <= last_rank:
                    raise ValueError(f'{path.name}: out-of-order contig {name}')
                last_chrom, last_rank = chrom, rank
                blocks, bins = [], []
                contigs[name] = {'blocks': blocks, 'bins': bins}
                previous_end = 0
            start, end, percent, methylated, unmethylated = map(int, (start, end, percent, methylated, unmethylated))
            if not (previous_end <= start < end <= chrom_size and 0 <= percent <= 100 and min(methylated, unmethylated) >= 0):
                raise ValueError(f'{path.name}: invalid CpG row at {name}:{start}-{end}')
            if not blocks or byte_start - blocks[-1][2] >= BLOCK_BYTES:
                blocks.append([start, end, byte_start, offset])
            else:
                blocks[-1][1] = end
                blocks[-1][3] = offset
            add_bin(bins, start, percent)
            previous_end = end
            yield (rank, start, end), methylated, methylated + unmethylated


def index_condition(condition, sizes, genome):
    samples = [f'{condition}_{n}' for n in (1, 2)]
    sources = [INPUT / filename(sample) for sample in samples]
    left_index, right_index = {}, {}
    with_left = index_calls(sources[0], sizes[0], genome, left_index)
    with_right = index_calls(sources[1], sizes[1], genome, right_index)
    names = list(genome)
    mean_bins = {}
    active_rank = -1
    left, right = next(with_left, None), next(with_right, None)
    while left is not None and right is not None:
        left_key, left_count, left_depth = left
        right_key, right_count, right_depth = right
        if left_key == right_key and left_depth and right_depth:
            rank, start, _ = left_key
            if rank != active_rank:
                active_rank = rank
                bins = mean_bins[names[rank]] = []
            add_bin(bins, start, (left_count / left_depth + right_count / right_depth) / 2)
        if left_key <= right_key:
            left = next(with_left, None)
        if right_key <= left_key:
            right = next(with_right, None)
    # The unpaired tail still belongs in its replicate index.
    for _ in with_left:
        pass
    for _ in with_right:
        pass

    result = {'version': 1, 'binSize': BIN_SIZE, 'samples': {}, 'mean': {}}
    for sample, size, source, contigs in zip(samples, sizes, sources, (left_index, right_index), strict=True):
        for name, entry in contigs.items():
            entry['bins'] = serialize_bins(entry['bins'], genome[name][1], scale=100)
        probe_start = next(iter(contigs.values()))['blocks'][0][2]
        with source.open('rb') as handle:
            handle.seek(probe_start)
            digest = sha256(handle.read(PROBE_BYTES)).hexdigest()
        result['samples'][sample] = {'size': size, 'probe': [probe_start, digest], 'contigs': contigs}

    result['mean'] = {name: serialize_bins(bins, genome[name][1]) for name, bins in mean_bins.items()}

    target = OUTPUT / f'{condition}.json'
    with NamedTemporaryFile(mode='w', dir=OUTPUT, delete=False) as handle:
        json.dump(result, handle, separators=(',', ':'))
        handle.write('\n')
    Path(handle.name).replace(target)
    print(f'{target.name}: {target.stat().st_size:,} bytes', flush=True)


def verify_sample(sample, entry, expected_size, origin):
    start, digest = entry['probe']
    end = start + PROBE_BYTES - 1
    for attempt in range(8):
        request = Request(SOURCE + filename(sample), headers={
            'Range': f'bytes={start}-{end}',
            'Origin': origin,
            'Accept-Encoding': 'identity',
            'User-Agent': 'multiomics-atlas-index-check/1.0',
        })
        try:
            with urlopen(request, timeout=20) as response:
                if (
                    response.status != 206
                    or response.headers.get('Content-Range') != f'bytes {start}-{end}/{expected_size}'
                    or response.headers.get('Access-Control-Allow-Origin') not in {'*', origin}
                    or entry['size'] != expected_size
                    or sha256(response.read(PROBE_BYTES + 1)).hexdigest() != digest
                ):
                    raise ValueError(f'{sample}: BioStudies range differs from the index or lacks CORS')
            print(f'{sample}: HTTP 206, CORS and SHA-256 verified', flush=True)
            return
        except OSError as error:
            if attempt == 7:
                raise RuntimeError(f'{sample}: could not reach BioStudies to verify its index') from error
            # EBI occasionally refuses bursts of short range requests. Back off
            # with a small bounded delay and retry the same probe.
            sleep(min(15, 1 + attempt * 2))


def index_is_current(condition, sizes):
    """Return True when an existing v1 index has the expected sample sizes."""

    path = OUTPUT / f'{condition}.json'
    if not path.is_file():
        return False
    try:
        index = json.loads(path.read_text())
    except (OSError, ValueError):
        return False
    if not isinstance(index, dict) or index.get('version') != 1:
        return False
    samples = index.get('samples')
    if not isinstance(samples, dict):
        return False
    for number, size in enumerate(sizes, 1):
        entry = samples.get(f'{condition}_{number}')
        if not isinstance(entry, dict) or entry.get('size') != size:
            return False
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check-remote', action='store_true', help='Verify tracked indexes against BioStudies')
    parser.add_argument('--origin', default='https://jesgj.github.io', help='Pages origin for the CORS check')
    parser.add_argument(
        '--force',
        action='store_true',
        help='Rebuild indexes even when the existing v1 indexes and sample sizes match.',
    )
    args = parser.parse_args()
    if args.check_remote:
        with ThreadPoolExecutor(max_workers=4) as pool:
            jobs = []
            for condition, sizes in SOURCE_SIZES.items():
                index = json.loads((OUTPUT / f'{condition}.json').read_text())
                if index['version'] != 1:
                    raise ValueError(f'{condition}: unsupported index version')
                for number, size in enumerate(sizes, 1):
                    sample = f'{condition}_{number}'
                    jobs.append(pool.submit(verify_sample, sample, index['samples'][sample], size, args.origin))
            for job in jobs:
                job.result()
        return

    if args.force:
        pending = list(SOURCE_SIZES)
    else:
        pending = []
        for condition, sizes in SOURCE_SIZES.items():
            if index_is_current(condition, sizes):
                print(
                    f'{condition}.json: current (version 1, sample sizes match); '
                    'skipping rebuild',
                    flush=True,
                )
            else:
                pending.append(condition)
    if not pending:
        print(
            f'index_wgbs: all {len(SOURCE_SIZES)} indexes are current; '
            'skipping rebuild (use --force to rebuild)',
            flush=True,
        )
        return

    genome = {name: (rank, int(size)) for rank, (name, size) in
              enumerate(map(str.split, CHROM_SIZES.read_text().splitlines()))}
    OUTPUT.mkdir(exist_ok=True)
    print(f'index_wgbs: building {len(pending)} of {len(SOURCE_SIZES)} indexes', flush=True)
    with ProcessPoolExecutor(max_workers=4) as pool:
        jobs = [
            pool.submit(index_condition, condition, SOURCE_SIZES[condition], genome)
            for condition in pending
        ]
        for job in jobs:
            job.result()


if __name__ == '__main__':
    main()
