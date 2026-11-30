# Validation

Place small synthetic fixtures in `fixtures/` and browser tests in `browser/`. Cover coordinate conversion at contig boundaries, unknown contigs, and lookup of genes and regulatory features outside the initial viewport. Browser checks should exercise the deployed site base path and actual cross-origin indexed track endpoints. Use the architecture plan's acceptance criteria for release validation with study data.

`fixtures/preflight/synthetic.fa` and `synthetic.gtf` form a toy assembly with
annotations on both strands and features at contig boundaries. They match the
synthetic `atac_valid.narrowPeak` and `wgbs_valid.bedGraph` tracks in the same
directory. To derive sizes and check the tracks without writing indices into
the repository, run from the repository root:

```sh
fixture=tests/fixtures/preflight
scratch=$(mktemp -d)
pixi run samtools faidx --fai-idx "$scratch/synthetic.fa.fai" "$fixture/synthetic.fa"
cut -f1,2 "$scratch/synthetic.fa.fai" > "$scratch/chrom.sizes"
pixi run python scripts/preflight_tracks.py atac-narrowpeak "$fixture/atac_valid.narrowPeak" --chrom-sizes "$scratch/chrom.sizes"
pixi run python scripts/preflight_tracks.py wgbs-bedgraph "$fixture/wgbs_valid.bedGraph" --chrom-sizes "$scratch/chrom.sizes"
```
