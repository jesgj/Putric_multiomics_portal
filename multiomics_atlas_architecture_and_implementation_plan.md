# Multi-omics Atlas: Architecture and Implementation Plan

**Project:** Public genome browser and gonodendron single-nucleus atlas  
**Selected stack:** GenomeSpy Core, Juicebox.js, ShinyCell2, GitHub Pages and Posit Connect Cloud  
**Document status:** Proposed technical design; not yet implemented or validated against project data  
**Date:** 27 November 2026

> **Implementation status note (11 December 2026):** This document is retained as
> the design rationale and release-gate plan; it is not a current status report.
> The portal, GenomeSpy browser, Juicebox.js Hi-C viewer, and ShinyCell2 viewer
> are now implemented, and the study accessions, track sources, and hosting
> details differ in places from the provisional values below. See
> [documentation/development-status.md](documentation/development-status.md) for
> the current state and [web/README.md](web/README.md) for build and deployment
> instructions. Do not treat the proposed accessions, placeholders, or unchecked
> release-gate boxes in this plan as evidence that a feature is still pending.

## 1. Executive summary

Develop a public, study-specific multi-omics portal providing interactive access to bulk RNA-seq, ATAC-seq, candidate proximal promoters, candidate distal enhancers and gonodendron single-nucleus expression data. The portal will respond directly to the reviewer’s request for a reusable, searchable scientific resource rather than merely a collection of downloadable sequencing files.

The portal will consist of three viewers linked from a common static website:

- **GenomeSpy Core:** a browser-side genome visualization application for aligned genomic tracks and genome-wide feature search.
- **Juicebox.js:** a browser-side contact-map viewer that reads the deposited gonodendron `.hic` file directly.
- **ShinyCell2:** a hosted R Shiny application for exploring the processed gonodendron single-nucleus dataset, including cellular identities, embeddings and gene expression.

GitHub Pages will host the landing page and the GenomeSpy and Juicebox.js frontends. Posit Connect Cloud will host the ShinyCell2 application and its R runtime. Existing ENA and ArrayExpress/BioStudies deposits will remain the authoritative archive for the study data. Processed tracks will be streamed directly from BioStudies if the actual file endpoints support browser-compatible cross-origin byte-range requests; otherwise, a separate public object-storage service will provide the visualization copies.

No public service, reverse proxy, VPN, inbound firewall rule or open port at the research centre is required. Preparation can take place on the existing compute infrastructure, with publication performed through approved outbound transfers or from an authorized workstation.

## 2. Scope and reviewer requirements

| Reviewer requirement | Proposed implementation | Evidence of completion |
| --- | --- | --- |
| RNA-seq tracks for each structure | Normalized BigWig coverage tracks in GenomeSpy | Every manuscript structure is represented, with documented normalization and sample provenance. |
| ATAC-seq tracks for each structure | BigWig accessibility signal and BigBed called peaks | Signal and peak intervals can be inspected separately for every structure. |
| Proximal promoters and distal enhancers | Indexed interval tracks with stable feature IDs and annotations | Both classes are displayed and individually retrievable through search. |
| Searchable genome browser | Independent genome-wide index of genes and regulatory features, plus coordinate navigation | Features outside the initial viewport can be located and displayed. |
| Gonodendron single-nuclei browser | ShinyCell2 with the finalized analysis object | Users can explore clusters, annotated populations and gene expression without downloading the object. |
| Broad public reuse | Public HTTPS URLs, data accessions, documentation, downloadable processed results | Both applications work without authentication after release. |

### 2.1 Minimum viable release

The first public release must include all manuscript structures, all relevant peak and regulatory-element sets, the published reference assembly and gene annotation, and the complete analyzed gonodendron nucleus population. It must provide search, zoom and pan, track selection, feature details, expression exploration, and direct links to archived data.

Optional later improvements include splice-junction visualization, replicate-level toggle groups beyond the minimum release, comparative expression summaries, cross-browser gene links, exports of views, and accessibility or performance enhancements. Replicate-level tracks should be provided where available and scientifically appropriate, ideally in the initial release or at least as downloadable files; structure-level tracks alone must not obscure the underlying replicate design.

### 2.2 Explicit non-goals

- Reprocessing raw sequencing reads solely to build a web application when validated processed files already exist.
- Replacing ENA or ArrayExpress as scientific archives.
- Building a general-purpose genome annotation or differential-expression analysis service.
- Hosting institutional data on a publicly reachable institutional server.
- Presenting inferred enhancer activity, target-gene links or peak-to-gene associations as experimentally validated unless supported by the study.

## 3. System architecture

```mermaid
flowchart TD
    U[Public researcher / reviewer] -->|HTTPS| P[GitHub Pages: Atlas landing page]
    P --> G[GenomeSpy Core: static browser frontend]
    P --> J[Juicebox.js: static Hi-C viewer]
    J -->|HTTPS byte-range requests| T
    P -->|Public application URL| S[Posit Connect Cloud: ShinyCell2]
    G --> I[Static genome-wide search index]
    G -->|HTTPS byte-range requests| T[Public indexed genomic track storage]
    S -->|Local file reads| H[ShinyCell2 HDF5 and metadata assets]
    P --> A[ENA and ArrayExpress / BioStudies accessions]
    T -. provenance / archived originals .-> A
    H -. provenance / archived originals .-> A
    R[Version-controlled build and validation scripts] --> G
    R --> I
    R --> T
    R --> H
```

The solid arrows represent runtime access or deployment outputs; dotted links represent provenance and archival relationships, not necessarily live dependencies. ShinyCell2 does not need to retrieve the raw single-nucleus dataset from ENA or stream its HDF5 matrix from BioStudies on every request.

| Layer | Technology | Hosting | Responsibility |
| --- | --- | --- | --- |
| Portal | Static HTML/CSS/JavaScript | GitHub Pages | Navigation, study context, data availability, citation and help |
| Genome viewer | `@genome-spy/core` | GitHub Pages | Genomic rendering, interaction and track composition |
| Hi-C contact map | Juicebox.js | GitHub Pages | Interactive navigation and zoom in the indexed gonodendron `.hic` matrix |
| Genome search | Static index and frontend search module | GitHub Pages or compatible asset host | Feature resolution and navigation to any genomic locus |
| Genomic assets | BigWig, BigBed, reference metadata, optional indexed FASTA | BioStudies if validated; otherwise public object storage | Efficient random access to processed genomic data |
| Single-nucleus viewer | ShinyCell2, R, Shiny | Posit Connect Cloud | Interactive visualization and expression retrieval |
| Single-nucleus runtime assets | Generated HDF5 and associated metadata | Local to hosted application runtime | Efficient disk-backed data access |
| Scientific archive | ENA, ArrayExpress/BioStudies | EMBL-EBI | Long-term study data and sample metadata |
| Code and release archive | GitHub, optionally Zenodo | External infrastructure | Versioned code, scripts, checksums and release DOI |

### 3.1 Design decisions

1. Keep GenomeSpy independent of Shiny. Genomic rendering runs in the user's browser, avoiding unnecessary R server utilization.
2. Link to ShinyCell2 using its public URL rather than embedding it in an iframe. This avoids dependence on iframe permissions, cross-origin session cookies and framing headers. A shared visual identity and a link back to the atlas provide continuity.
3. Keep the public site small. Do not treat GitHub Pages as a bulk genomics data store.
4. Store the service URLs and data versions in one configuration file. A hosting migration should require a configuration change rather than rewriting the portal.
5. Prefer an organization-owned repository and service accounts with at least two authorized maintainers over personal accounts.

## 4. Data inventory and provenance

Before implementation, collect the existing study accessions and build a machine-readable inventory. Deposited does not necessarily mean public: verify the release status of each accession and coordinate publication with the manuscript and institutional policy.

| Input | Preferred source | Required browser representation |
| --- | --- | --- |
| Assembly FASTA and assembly version | Published assembly or finalized project reference | `chrom.sizes`; optionally FASTA and `.fai` |
| Gene annotation | Final GFF3/GTF used in the paper | Gene/transcript tracks plus search index |
| Bulk RNA-seq alignments or coverage | Existing processed results | BigWig by structure; stranded tracks where appropriate |
| ATAC-seq alignments or coverage | Existing processed results | BigWig by structure |
| ATAC-seq peaks | Final peak calls / consensus intervals | BigBed per structure; optional pooled consensus track |
| Proximal promoters | Final regulatory-element classification | BigBed and searchable records |
| Distal enhancers | Final regulatory-element classification | BigBed and searchable records |
| Gonodendron Hi-C contact matrix | Deposited `.hic` result | Indexed `.hic` for Juicebox.js |
| Single-nucleus analysis object | Final Seurat or AnnData object | ShinyCell2-generated application assets |
| Sample metadata | ArrayExpress SDRF and study metadata | Structure, sample, replicate, assay and accession mapping |

Record the following for each asset: unique ID, relative path or public URL, assay, structure, replicate or aggregation method, assembly ID, annotation release, processing parameters, source accession, file size, SHA-256 checksum, release status and data version. Use stable IDs across releases whenever the underlying biological feature is unchanged.

Suggested manifest fields (values below are placeholders):

```tsv
asset_id	assay	structure	replicate	format	assembly_id	units	source_accession	url	sha256
rna_structure_01	RNA-seq	STRUCTURE_01	pooled	bigWig	ASSEMBLY_ID	NORMALIZATION_UNIT	E-MTAB-XXXX	PUBLIC_HTTPS_URL	SHA256
```

Keep the original processed BED/TSV tables downloadable, including columns not needed by the viewer. If derived browser files are absent from ArrayExpress, add them to the study record if feasible or archive them separately with a persistent link and provenance mapping. Do not silently substitute a different dataset or assembly.

## 5. GenomeSpy implementation

### 5.1 Reference assembly and coordinate conventions

GenomeSpy supports custom assemblies defined using chromosome/scaffold names and lengths. Use exactly the reference assembly and contig identifiers used by the manuscript pipeline. Generate the chromosome sizes from the reference FASTA, preserving contig order unless a documented alternative is required.

```bash
samtools faidx reference.fa
cut -f1,2 reference.fa.fai > chrom.sizes
```

Provide a scaffold selector and search-based navigation for fragmented assemblies. Define an initial locus on a representative, biologically informative region instead of automatically attempting to display an entire large or fragmented assembly.

Coordinate contract:

- BED, BigBed, BigWig and the internal feature index: zero-based, half-open intervals `[start, end)`.
- GFF3/GTF and conventional human-readable locus strings: one-based, inclusive coordinates, converted explicitly where needed.
- Display coordinate labels and copyable locus strings consistently; document the convention in the interface.
- Use a tested conversion adapter when handing coordinates to GenomeSpy. Avoid applying a second conversion to formats already handled by its native data loaders.

Validate that every interval has `0 <= start < end <= contig_length`, that contig names match the assembly exactly, and that gene features and coverage occupy the expected loci. Record assembly accession, version and FASTA checksum in the portal.

### 5.2 RNA-seq signal tracks

Prefer reusing existing normalized BigWigs if their units and processing history are available. Otherwise, generate coverage from the validated analysis BAMs using the same filtering and normalization strategy as appropriate for the study.

Illustrative conversion for a non-stranded BAM (CPM is an example, not a prescribed normalization):

```bash
bamCoverage \
  --bam sample.sorted.bam \
  --outFileName sample.rna.bw \
  --outFileFormat bigwig \
  --binSize 10 \
  --normalizeUsing CPM \
  --numberOfProcessors 4
```

Use the actual library strandedness and documented normalization. If the experiment is stranded, separate strand-specific coverage as required and validate the strand orientation against known genes. Define how multi-mapping, duplicates, supplementary alignments and other filters are handled. For structure-level aggregation, retain individual sample files and explicitly define whether the displayed track represents pooled coverage or an average of normalized replicates. Do not merge normalized tracks or apply scaling without recording the method.

Group tracks by assay and structure using consistent labels and colours. Within a comparable set, offer a shared/fixed y-axis and label any autoscaling mode clearly. Signal height should not imply a statistically significant expression difference.

### 5.3 ATAC-seq signal and peak tracks

Publish both continuous accessibility signal and discrete called peak intervals per structure. Retain the study's original fragment filtering, duplicate policy, mitochondrial exclusion (if used), Tn5 shift convention and peak-calling definitions.

ATAC-seq coverage can represent fragment coverage or insertion density; these are not interchangeable. Use the same representation as the study or label an alternative explicitly. Reuse final peak calls rather than rerunning a different peak caller for display purposes.

For a standard BED6 interval track, an example conversion is:

```bash
LC_ALL=C sort -k1,1 -k2,2n peaks.bed > peaks.sorted.bed
bedToBigBed -type=bed6 peaks.sorted.bed chrom.sizes peaks.bb
```

This command assumes a headerless BED6 file with valid BED scores and strands. For narrowPeak, use the appropriate `bed6+4` layout and matching autoSql schema; for custom records, use the corresponding `bedN+M` layout and schema. Preserve the full original peak table separately. Confirm feature counts and coordinates after conversion with `bigBedInfo` and representative `bigBedToBed` checks.

### 5.4 Gene annotation and regulatory elements

Display gene models and, where meaningful, transcript/exon structures using the final GFF3 annotation and a GenomeSpy-compatible representation. For very large annotation files, consider a region-indexed annotation source such as a suitable BigBed conversion, retaining transcript structure in the transformation or viewer design. Do not flatten all genes into rectangles if exon/transcript detail is needed for interpretation.

Create separate promoter and enhancer tracks, optionally grouped by structure if the underlying classification is structure-specific. Every element must have a stable, unique searchable ID and a detail panel. Include the following attributes where available:

| Field | Description |
| --- | --- |
| `element_id` | Stable, unique regulatory-element identifier |
| `feature_type` | Proximal promoter or distal enhancer |
| `chrom`, `start`, `end` | Reference coordinates, using the internal convention |
| `structure` | Structure(s) associated with the element under the study's definition |
| `associated_gene_id` | Gene identifier when a link is available |
| `association_method` | Nearest TSS, overlap, correlation, experimental evidence, etc. |
| `distance_to_tss` | Distance under a documented definition, when applicable |
| `score` / `evidence` | Study-defined evidence and classification attributes |
| `source_peak_id` | Original peak or interval identifier, if applicable |

Use the study's own promoter and enhancer definitions. Do not invent a TSS distance cutoff, infer target genes merely to populate a field, or label distal accessible regions as functionally confirmed enhancers when the evidence is predictive.

Custom BigBed files may be generated using an autoSql schema, a matching `-type` parameter and optionally `-extraIndex=name` when the BED name contains the stable feature ID. The extra index is useful for compatible tools, but it does not by itself implement global GenomeSpy search.

### 5.5 Genome-wide search (critical reviewer requirement)

GenomeSpy's optional search API operates on records currently loaded into the visualization. Lazy BigWig/BigBed/GFF3 sources may contain features that have not yet been loaded. Therefore, a separate complete search index is required to meet the reviewer's request reliably.

Build the search index directly from the final gene annotation and regulatory-element tables. Each record should contain feature ID, display name, aliases, type, coordinates, relevant structure and associated gene IDs where available. Use a composite key when IDs are not globally unique across feature types or assemblies.

Search interface:

- Exact gene ID, gene symbol and aliases, with prefix matching and result disambiguation.
- Exact promoter or enhancer ID and optional search by associated gene.
- Genomic coordinates, including scaffold names and validated intervals.
- Feature-type and structure filters; grouped results when identifiers have multiple matches.
- Selection of a result navigates to its locus, highlights the feature and exposes its metadata.
- Empty queries, unknown IDs, ambiguous aliases and invalid coordinates produce clear messages.

Example index record (synthetic data, not a biological result):

```json
{
  "feature_id": "ENH_000001",
  "feature_type": "distal_enhancer",
  "aliases": [],
  "chrom": "scaffold_001",
  "start": 120000,
  "end": 120450,
  "structure_ids": ["STRUCTURE_01"],
  "associated_gene_ids": [],
  "assembly_id": "ASSEMBLY_ID"
}
```

Start with a compact static JSON or compressed/sharded index depending on measured size. If needed, use a client-side search library and a Web Worker for larger indexes. Do not use a fixed-size subset of features that would exclude some regulatory elements. The index must contain the entire finalized searchable feature collection.

Implementation flow (pseudocode, not a GenomeSpy API contract):

```text
query -> resolve against global feature index or parse locus
      -> validate assembly and interval
      -> calculate padded display interval
      -> navigate using pinned GenomeSpy release's documented API
      -> render tracks and selected feature details
      -> update shareable URL state
```

Prototype the actual navigation API with one search result before building the full index. The frontend should own a small navigation adapter so that a future GenomeSpy API change does not require redesigning the search module. Use URL parameters for assembly, locus and feature ID to make selected loci shareable. Cross-links to ShinyCell2 by gene ID are optional and depend on implementing a supported application-side URL handler.

### 5.6 GenomeSpy frontend and visualization

Use the GenomeSpy Core embedding API, with a pinned npm version and the corresponding specification schema. Bundle the JavaScript with a lightweight build tool such as Vite and retain a lockfile. The selected release must pass a proof of concept for custom assemblies, aligned tracks, global navigation and remote indexed files before being adopted.

Suggested layout:

```text
+-------------------------------------------------------------------+
| Atlas | Genome browser | Single-nucleus atlas | Data | Help        |
+-------------------------------------------------------------------+
| Gene / element / locus search          Assembly: ASSEMBLY_ID      |
| Structure filters | Track selector | Reset view | Copy locus      |
+----------------------+--------------------------------------------+
| Genomic axis         | Coordinates                                |
| Gene models          | Genes, transcripts, exons                   |
| RNA-seq              | Structure A / B / ...                      |
| ATAC-seq coverage    | Structure A / B / ...                      |
| ATAC-seq peaks       | Structure A / B / ...                      |
| Proximal promoters   | Annotated intervals                        |
| Distal enhancers     | Annotated intervals                        |
+----------------------+--------------------------------------------+
| Selected feature: ID | coordinates | evidence | download         |
+-------------------------------------------------------------------+
```

Implement tracks with a shared genomic x-scale, independent assay-appropriate y-scales, zoom-dependent rendering and track visibility toggles. Use explicit loading and error indicators. Tooltips should report structure, sample/aggregation, signal units and feature identifiers as applicable. Avoid relying on colour alone for identification. For non-model organisms, include scaffold navigation and recognizable gene identifiers throughout.

A minimal embedding entry point is conceptually:

```javascript
import { embed } from '@genome-spy/core';

const container = document.getElementById('genome-view');
const api = await embed(container, './spec.json');
```

This illustrates the documented embedding pattern; the actual specification, asset base paths, event handlers and navigation adapter must be implemented and tested against the pinned release. Generate the track configuration from the manifest rather than maintaining many repetitive track definitions manually. Resolve asset URLs consistently and validate the production paths under the GitHub Pages repository subpath.

## 6. Genomic asset hosting and remote access

### 6.1 Preferred route: existing BioStudies deposits

Use ENA for accession-level links to raw sequencing data. For GenomeSpy, identify direct HTTPS endpoints for each processed indexed file in ArrayExpress/BioStudies. Download links alone are insufficient evidence of random-access compatibility.

Test a representative BigWig and BigBed, then all required remote assets before publication. Run a real GET request with a Range header, following redirects (replace placeholders):

```bash
ORIGIN='https://ORGANIZATION.github.io'
URL='https://REPLACE_WITH_ACTUAL_FILE_ENDPOINT'
curl --silent --show-error --location \
  --max-time 30 --max-filesize 1048576 \
  --range 0-1023 --header "Origin: ${ORIGIN}" \
  --dump-header range-headers.txt --output range.bin \
  --write-out 'HTTP %{http_code}; bytes %{size_download}\n' "$URL"
wc -c range.bin
```

Expected final response for a file larger than 1024 bytes:

- HTTP `206 Partial Content` with a correct `Content-Range` value and exactly 1024 bytes for the requested interval.
- Cross-origin permission via `Access-Control-Allow-Origin: *` or the actual portal origin, for anonymous requests.
- If required by the client, `Access-Control-Expose-Headers` covering `Content-Range` or other non-safelisted headers; support for preflight if the client issues one.
- Stable HTTPS URL, no authentication requirement, no expiring tokens, and no content transformation that breaks byte offsets.

Repeat with a nonzero offset and verify the actual browser fetch from the deployed GitHub Pages origin. A successful command-line download, a successful HEAD request or an `Accept-Ranges` header alone is not sufficient. Browser CORS behavior, redirects and any preflight must be tested separately.

### 6.2 Fallback: public object storage

If EMBL-EBI endpoints do not pass these tests, mirror only browser-ready processed assets to a public HTTPS bucket or equivalent service supporting byte-range requests. An S3-compatible service with configurable CORS is a suitable candidate. Select the provider only after estimating storage, request volume, egress, access policy and long-term funding. UCSC Hub Space can be evaluated as another option, but permission for third-party embedding and actual CORS/range behavior must be confirmed before treating it as a GenomeSpy asset host.

For object storage, configure public read access only to the intended release prefix, deny anonymous writes, use explicit CORS rules and immutable versioned object keys. Do not proxy large files through ShinyCell2, GitHub Actions or the institutional server. Keep source accessions and checksums visible so the mirrored assets remain traceable.

GitHub Pages is suitable for the static site and compact search assets. Its documented published-site limit is 1 GB and its soft monthly bandwidth limit is 100 GB; these are platform constraints, not target storage or traffic budgets. Avoid large BigWigs and HDF5 files in Git history, and verify any individual-file limits before committing generated assets.

## 7. ShinyCell2: gonodendron single-nucleus atlas

### 7.1 Source object and scientific integrity

Use the finalized, quality-controlled Seurat or AnnData object used for the manuscript. Preserve the original nucleus IDs, analyzed population, published UMAP, cluster labels, annotated cell types and relevant sample metadata. Do not recluster, rerun UMAP or change gene expression normalization merely to construct the app.

The deployment object should expose at least:

- Stable gene IDs, readable symbols where available, and a disambiguation policy for duplicated symbols.
- The RNA expression assay with the same normalized values used for biological visualization in the paper.
- Published UMAP coordinates, cluster assignments and cell-type labels.
- Sample/replicate, structure or other biological metadata where present and appropriate.
- Marker-gene tables and relevant QC summaries, if available.

If multiple assays are published, name and document each assay separately. Integrated expression, normalized RNA values and raw counts must not be presented as interchangeable. Include only metadata approved for public dissemination.

### 7.2 Build process

Use the original analysis environment or a compatible version-pinned environment to generate the ShinyCell2 application offline. Follow the selected ShinyCell2 revision's quick-start and configuration documentation; the package provides utilities for configuring the dataset, generating app assets and creating the application. Do not write a second analysis pipeline or load the full original Seurat object in each web session.

```text
Final Seurat/AnnData object
    -> validate metadata, expression and published embeddings
    -> configure ShinyCell2 display fields and labels
    -> generate HDF5-backed expression and metadata assets
    -> generate Shiny application files (ui.R/server.R or actual generated layout)
    -> local functional and memory tests
    -> package and deploy to Posit Connect Cloud
```

Retain the generated layout expected by ShinyCell2. If the hosting platform requires an `app.R` entry point, add a tested wrapper or use a supported UI/server layout rather than blindly renaming the generated files. Capture runtime R dependencies with `renv.lock` or the deployment manifest in the application directory, as required by the chosen deployment method. Pin ShinyCell2 to a tested tag or commit; separately document the offline build dependencies and analysis object version.

ShinyCell2 uses HDF5-backed expression retrieval, which reduces the need to keep the entire matrix in RAM during interactive use. Asset generation can nevertheless require substantial memory, and deployed process memory and concurrent-session costs must be measured using the actual dataset.

### 7.3 User-facing functions

| View | Intended use |
| --- | --- |
| UMAP / dimensional reduction | Explore nuclei, clusters, annotated populations and metadata |
| Gene expression overlay | Visualize a selected gene across the published embedding |
| Side-by-side comparison | Compare gene expression, cell identities or samples |
| Violin / box plots | Inspect expression distributions across groups |
| Bubble / heatmap views | Compare selected marker genes across populations |
| Proportion plots | Examine composition where sample metadata support the interpretation |

Provide a short help section explaining normalized expression units, cluster definitions, annotation methods and how to cite the data. Use the same nomenclature as the genome browser. Make statistical and grouping limitations clear; cell-level exploratory plots are not substitutes for replicate-aware inference.

### 7.4 Hosting on Posit Connect Cloud

Posit Connect Cloud is the proposed managed R runtime. The current provider documentation supports public Shiny deployments, including deployment from public GitHub repositories. Posit is transitioning shinyapps.io to Connect Cloud in 2027, so Connect Cloud is the primary target for new deployments. [7–9]

Deployment options:

- **Small generated asset bundle:** GitHub-based deployment when repository and file limits permit, with application and lockfile/manifest in the same deployment directory.
- **Larger generated assets:** a supported local deployment method that includes the required runtime files, without putting large HDF5 files into Git history. Alternatively, evaluate a verified external-asset staging mechanism supported by the host. A remote HDF5 URL is not assumed to be a drop-in replacement for the local files used by ShinyCell2.
- **If managed-host limits are exceeded:** choose a larger managed plan or an externally hosted Shiny Server/container with adequate persistent storage and RAM. This still avoids any inbound institutional connection.

Before selecting a paid or free plan, measure total application bundle size, largest individual file, cold-start time, peak process RSS, incremental memory per session, response time and concurrent session behavior. Confirm current provider quotas for bundle/storage size, memory, CPU, monthly usage, inactivity policies, and public access. No free-plan suitability or long-term availability guarantee is assumed.

Deploy under a stable public application URL and link back to the atlas. Do not expose credentials in the repository. Any service-side credential used for private asset staging must be stored through the platform's secret management facility; public datasets should generally not require authentication after release.

### 7.5 Hi-C contact map with Juicebox.js

Serve the Juicebox.js frontend from `hic-browser/` on GitHub Pages. Read the deposited gonodendron `.hic` matrix directly in the visitor’s browser. Configure its approved file URL through `hicMatrixUrl` in the shared atlas configuration. Keep the matrix on a data host that supports HTTPS byte-range requests and CORS from the deployed Pages origin.

Use the archived matrix for the first prototype. Check the embedded contig names and lengths against the reference assembly, then confirm that representative regions render at multiple resolutions. Keep the archive link and matrix provenance with the viewer. Once released, use an anonymous file endpoint for the public atlas and keep reviewer links out of frontend configuration. [Juicebox.js documentation](https://github.com/aidenlab/juicebox.js)

## 8. Repository design

Proposed monorepo, with the frontend and Shiny app deployed independently. Paths are illustrative; the actual generated ShinyCell2 file names and entry point are preserved.

```text
multiomics-atlas/
├── README.md
├── LICENSE                         # Code license; data rights separate
├── CITATION.cff
├── .gitignore
├── .github/workflows/
│   ├── validate.yml
│   └── deploy-pages.yml
├── web/
│   ├── package.json
│   ├── package-lock.json
│   ├── vite.config.js
│   ├── index.html
│   ├── genome-browser/index.html
│   ├── hic-browser/index.html
│   ├── src/
│   │   ├── portal.js
│   │   ├── genome-browser.js
│   │   ├── hic-browser.js
│   │   ├── feature-search.js
│   │   ├── genome-navigation.js
│   │   └── styles.css
│   └── public/
│       ├── config/atlas.json
│       ├── genome/spec.json
│       ├── genome/chrom.sizes
│       ├── search/manifest.json
│       ├── search/features.json
│       └── data/track-manifest.tsv
├── shinycell2/
│   ├── ui.R                        # Generated application layout
│   ├── server.R
│   ├── renv.lock
│   ├── README.md
│   └── runtime-assets/             # Actual generated paths; large files excluded from Git
├── scripts/
│   ├── prepare_reference.sh
│   ├── prepare_signal_tracks.sh
│   ├── prepare_interval_tracks.sh
│   ├── build_feature_index.py
│   ├── build_genomespy_spec.py
│   ├── build_shinycell2.R
│   ├── validate_assets.py
│   └── check_remote_ranges.sh
├── metadata/
│   ├── structures.tsv
│   ├── samples.tsv
│   ├── assets.tsv
│   └── checksums.sha256
├── tests/
│   ├── fixtures/
│   ├── test_coordinates.py
│   ├── test_feature_index.py
│   └── browser/
└── documentation/
    ├── deployment.md
    ├── data-dictionary.md
    ├── user-guide.md
    └── maintenance.md
```

Use GitHub Actions to build `web/dist/` and publish that artifact to GitHub Pages. Configure the correct project-site base path (for example, `/multiomics-atlas/`) and resolve static asset URLs against it. Do not assume that GitHub Pages can execute R, Python or a Node.js server at runtime.

Suggested centralized configuration (synthetic placeholders):

```json
{
  "release": "v1.0.0",
  "assemblyId": "ASSEMBLY_ID",
  "genomeSpec": "genome/spec.json",
  "featureIndex": "search/manifest.json",
  "trackManifest": "data/track-manifest.tsv",
  "hicMatrixUrl": null,
  "singleNucleusAppUrl": "REPLACE_WITH_DEPLOYED_SHINY_URL",
  "enaAccession": "PRJEBXXXX",
  "arrayExpressAccessions": ["E-MTAB-XXXX"],
  "releaseDoi": null
}
```

Validate configuration schema, accession placeholders and file existence before a public release. Keep generated output deterministic where possible. Retain raw data and large intermediates outside Git; reproducible scripts, asset manifests and checksums are the version-controlled interface to those files.

## 9. Portal interface and user documentation

The landing page should identify the organism, study title, reference assembly, available structures, gonodendron dataset and associated publication. Three clearly labeled entry points should open the Genome Browser, Hi-C Contact Map, and Single-Nucleus Atlas. Provide a common navigation bar, consistent typography and a data/download page.

The user guide should include worked examples using real study features after implementation:

1. Find a known gene and compare its RNA-seq and ATAC-seq tracks across structures.
2. Search a promoter or enhancer by identifier and inspect its coordinates and evidence.
3. Navigate to a genomic region directly using a locus string.
4. Open ShinyCell2, locate a marker gene and compare its expression across cell types.
5. Download the corresponding processed files and cite the source accession.

Include the species-specific gene naming conventions, coordinate convention, track units, methods for aggregation, regulatory-element definitions, cell annotations, contact details, software versions and data-use terms. A view-only portal should not be the sole way to obtain scientific results: expose the complete relevant tables and files as downloads or accession links.

## 10. Implementation roadmap

The phases below are dependency-ordered rather than fixed calendar commitments. Effort depends on file availability, size, data transfer policy and hosting compatibility.

| Phase | Main tasks | Deliverables / exit gate |
| --- | --- | --- |
| P0. Inventory and access | Collect accessions, check release status, list structures and files, measure sizes, check outgoing transfer permissions | Complete asset manifest; approved data release path |
| P1. Feasibility prototype | Test actual BioStudies Range/CORS; embed GenomeSpy with one RNA and one ATAC track; prove custom assembly and navigation; test the deposited Hi-C matrix in Juicebox.js; build a minimal ShinyCell2 app and test external deployment | All three viewers run from external infrastructure; hosting choices confirmed |
| P2. Genomic preparation | Generate or reuse BigWigs, convert interval tracks, validate gene models, build the full search index | Complete and validated genomic assets |
| P3. Genome browser | Implement track groups, search, coordinate navigation, details, downloads, error handling | GenomeSpy covers every manuscript structure and feature class |
| P4. Single-nucleus atlas | Build final HDF5 assets, configure views, benchmark memory, deploy | Public ShinyCell2 app reproduces the finalized dataset |
| P5. Portal integration | Build landing page, documentation, shared IDs and accession links; configure independent releases | One public entry point and three working viewers |
| P6. Scientific QA | Cross-check tracks and regulatory elements, compare single-nucleus expression and UMAP to source, run browser and load tests | Signed-off reviewer acceptance checklist |
| P7. Publication and maintenance | Release version, archive code and manifests, verify public access and prepare manuscript/reviewer response | Stable URLs, reproducibility record and designated maintainers |

P2/P3 and P4 can proceed in parallel once P1 confirms the architecture. Do not build every track before testing one real file through the intended production hosting path.

## 11. Validation and acceptance tests

### 11.1 Scientific validation

- Match assembly ID, contig names and sizes across all data sources.
- Compare sample-to-structure mapping against the manuscript and ArrayExpress metadata; account for every relevant structure and replicate.
- Compare source and converted peak/promoter/enhancer counts, stable IDs and interval coordinates.
- Check representative loci against existing figures or an independent viewer (for example IGV) using equivalent normalization and coordinates.
- Verify gene model orientation and exon positions for representative genes on both strands.
- Check that the search index includes all published gene and regulatory-element IDs, including features outside the initial viewport.
- Confirm nucleus count, unique IDs, cluster counts, cell-type assignments, UMAP coordinates and selected gene expression values against the final source object. Use documented numeric tolerances if a conversion changes precision.

### 11.2 Functional and infrastructure validation

| Test | Pass criterion |
| --- | --- |
| Public access | Landing page and all three viewers open over HTTPS without accounts or an institutional VPN after authorized release. |
| Global feature search | A known promoter, enhancer and gene on another scaffold each resolve to the expected location. All source IDs are indexed. |
| Coordinate search | Valid coordinates navigate correctly; invalid bounds and unknown contigs are rejected. |
| Coverage/peak comparison | Tracks for every structure load, remain aligned and identify units and sample provenance. |
| Regulatory element details | Feature ID, classification, coordinates and available evidence are correct; missing annotations are explicitly marked. |
| Hi-C contact map | The gonodendron matrix opens in Juicebox.js, displays the expected assembly and contigs, and supports navigation and zoom with partial requests. |
| Remote indexed assets | Every required lazy source supports byte-range retrieval in the production browser; no full-file download is necessary for routine locus viewing of indexed signal/interval files. |
| ShinyCell2 expression | Known marker genes display consistent expression and group labels relative to the source object. |
| Concurrent access | A defined representative test load runs without unacceptable failures or memory exhaustion. |
| Independent failure handling | GenomeSpy remains available if ShinyCell2 is unavailable; the portal displays meaningful links and errors. |
| Download and citation | Accession links, published files and code release are reachable and correctly identified. |
| Reproducible build | A clean checkout plus documented data inputs can rebuild the frontend and regenerate the application assets. |

Use browser automation (for example Playwright) for portal navigation, global search and asset-loading checks where practical. Test on current Chrome and Firefox, and Safari if feasible. Check the production URL from an external network, not only from the development machine. Define performance objectives during the prototype; suggested initial targets are a usable landing page within 3 seconds, a warm genomic locus change within 3 seconds and a warm single-gene expression view within 5 seconds on a representative connection. These are engineering targets, not measured results or contractual guarantees. Track cold starts separately.

### 11.3 Release gate

All of the following must be true before claiming the reviewer request is resolved:

- [ ] Every RNA-seq and ATAC-seq structure from the manuscript is represented.
- [ ] Continuous signal and discrete ATAC-seq peak tracks are visible.
- [ ] All finalized proximal promoters and distal enhancers are accessible and searchable globally.
- [ ] The gonodendron ShinyCell2 browser is publicly accessible and exposes the published nucleus populations and gene expression.
- [ ] Assembly, normalization, classification methods and provenance are documented.
- [ ] Public data downloads and accession links work; private reviewer links are handled separately if needed.
- [ ] Independent scientific and functional validation has passed.
- [ ] A release tag, asset manifest, checksums and maintenance ownership are in place.

## 12. Deployment, release and maintenance

### 12.1 Deployment workflow

1. Prepare and validate data assets on the approved analysis infrastructure. Transfer only authorized public-release assets via an approved outbound route.
2. Publish immutable, versioned genomic assets to the selected external host and check CORS/Range behavior.
3. Build the genome-wide feature index and GenomeSpy specification from the versioned manifests.
4. Push source/configuration changes to GitHub and run CI tests. Publish the static build artifact to GitHub Pages.
5. Build and deploy the ShinyCell2 application independently with its version-matched assets and pinned dependencies.
6. Update the portal configuration to the tested public Shiny URL and matching data release.
7. Run production smoke tests and finalize the release tag. Keep the prior tested release available for rollback where hosting permits.

Use staging deployments where feasible. If the manuscript is under embargo, keep unpublished assets and staging sites appropriately access-controlled; never commit private reviewer credentials or private accession tokens to a public GitHub repository. Coordinate release timing with the archive and publication process. Verify anonymous access only after authorization to publish.

### 12.2 Long-term maintenance

Use a release manifest linking the portal version, genome assembly, annotation version, track checksums, single-nucleus source version, software dependency locks and public URLs. Archive a tagged code release in Zenodo if suitable and record the DOI; large data should remain in the scientific archive or a separate suitable repository. A code DOI alone does not preserve external interactive services.

Assign a primary maintainer and backup. Review public links, application startup and one representative genomic search at regular intervals (for example monthly), plus after provider or dependency changes. Monitor hosting usage and renew any required subscriptions. Preserve local/rebuild instructions so future users can reproduce the browsers if hosted services change. Document the process for moving track assets or Shiny hosting without changing the main portal URL.

### 12.3 Cost model

| Component | Expected cost driver | Decision rule |
| --- | --- | --- |
| GitHub Pages | Static content and traffic | Use within published limits and terms. |
| BioStudies assets | Compatibility and release status | Reuse if actual endpoints work. |
| Object-storage fallback | Stored GB, requests and egress | Choose after benchmarking file sizes and expected range-request traffic. |
| Posit Connect Cloud | Application resources, usage and plan limits | Use the smallest plan that passes the actual dataset and concurrency tests. |
| Zenodo / scientific archive | Deposit eligibility, quotas and data policies | Archive code and appropriate data within repository rules. |

No monetary budget can be reliably calculated until asset sizes, deployment bundle size, workload and selected provider plans are known. Maintain an approved cost ceiling and a migration contingency before publication.

## 13. Risks and open decisions

| Risk / uncertainty | Mitigation or decision gate |
| --- | --- |
| Deposited files may be raw reads only or may not yet be public | Audit ENA and ArrayExpress accessions and prepare/submit missing browser-ready outputs. |
| BioStudies endpoints may not support browser CORS or byte ranges | Validate production fetches and mirror to compatible public storage if necessary. |
| GenomeSpy loaded-record search misses unloaded features | Maintain a complete independent static index and test off-screen loci. |
| Custom assembly or complex gene models expose renderer limitations | Prove reference/annotation support before full build; adapt representation without changing scientific coordinates. |
| ShinyCell2 HDF5 bundle or memory exceeds hosting limits | Benchmark offline build and hosted runtime; select appropriate plan or external Shiny hosting. |
| Publication embargo or transfer restrictions | Obtain approval; keep staging and data private until authorized; no firewall bypass. |
| Provider or package changes | Pin versions, archive reproducible assets, retain configuration-based host migration and maintain two owners. |
| Misinterpretation of inferred regulatory links or signal scales | Display evidence, classification methods and normalization; avoid overstated causal claims. |

### Information still required from the project team

- Organism, assembly accession/version and final annotation version.
- Actual ENA and ArrayExpress accession numbers and current release status.
- Full list of structures, biological replicates and the manuscript's coverage/peak processing methods.
- Inventory and sizes of existing BigWig, BED/BigBed, genome and annotation files.
- Exact regulatory-element schema, classification definitions and stable identifiers.
- Final gonodendron analysis object format, number of nuclei/genes, assays, metadata, generated HDF5 sizes and RAM measurements.
- Approved external publication accounts, data-transfer route, licensing and hosting budget.

The architecture is a proposal, not a confirmation that the current project data or hosting endpoints already meet these conditions. No actual application deployment, remote file compatibility test or project-specific scientific validation has been performed as part of this plan.

## 14. Manuscript and reviewer response

Once the release gate passes, update the Data Availability section with the public portal URL, all three viewer URLs, accession numbers, source-code repository and release DOI if available. Add a brief Methods subsection documenting visualization software versions, track generation/normalization, feature indexing and the single-nucleus source object. State that the browsers complement, rather than replace, the archived sequencing data.

Suggested response to the reviewer (draft for use **only after implementation and validation**):

> We thank the reviewer for highlighting the importance of making our multi-omics datasets readily accessible to the broader scientific community. We have developed a public web portal providing three interactive resources: a GenomeSpy-based genome browser, a Juicebox.js gonodendron Hi-C contact map, and a ShinyCell2-based gonodendron single-nucleus atlas. The genome browser includes RNA-seq and ATAC-seq coverage tracks and ATAC-seq peak tracks for each investigated structure, together with gene annotations and the identified proximal promoter and distal enhancer sets. An independent genome-wide search index allows users to locate genes and regulatory elements by identifier or genomic coordinates. The single-nucleus atlas enables exploration of the published cellular populations and their gene expression profiles. All three resources are accessible without authentication at [PORTAL URL], and the underlying datasets remain available through ENA and ArrayExpress under [ACCESSIONS]. We have updated the manuscript's Data Availability and Methods sections accordingly.

Replace placeholders and adjust the claims to match the verified release; do not state that features are implemented before they have passed the release gate.

## 15. Technical references

Official documentation consulted on 27 November 2026. Recheck service quotas and package interfaces during implementation.

1. GenomeSpy documentation: [Getting started](https://genomespy.app/docs/getting-started/) and [embedding API](https://genomespy.app/docs/api/embedding/).
2. GenomeSpy: [custom genome assemblies and coordinate handling](https://genomespy.app/docs/grammar/genomic-coordinates/).
3. GenomeSpy: [lazy genomic data sources](https://genomespy.app/docs/grammar/data/lazy/) and [searching loaded records](https://genomespy.app/docs/api/search/).
4. ShinyCell2: [official repository, installation, usage and HDF5 architecture](https://github.com/the-ouyang-lab/ShinyCell2).
5. EMBL-EBI: [ArrayExpress in BioStudies](https://www.ebi.ac.uk/biostudies/arrayexpress) and [retrieving data](https://www.ebi.ac.uk/training/online/courses/arrayexpress-in-biostudies/getting-data-from-the-arrayexpress-collection/).
6. GitHub: [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).
7. Posit: [Deploying a Shiny for R application to Connect Cloud](https://docs.posit.co/connect-cloud/how-to/r/shiny-r.html) and [known issues](https://docs.posit.co/connect-cloud/user/support/01-known-issues.html).
8. Posit: [Connect Cloud plans](https://connect.posit.cloud/plans).
9. Posit: [shinyapps.io migration to Connect Cloud](https://docs.posit.co/shinyapps.io/guide/migration/).
10. UCSC Genome Browser: [Track Hubs and hosting options](https://genome.ucsc.edu/goldenPath/help/hgTrackHubHelp).
11. deepTools: [bamCoverage documentation](https://deeptools.readthedocs.io/en/latest/content/tools/bamCoverage.html).
12. UCSC Genome Browser: [BigBed format](https://genome.ucsc.edu/goldenPath/help/bigBed.html) and [BigWig format](https://genome.ucsc.edu/goldenPath/help/bigWig.html).
