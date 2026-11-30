# Multi-omics Atlas

This monorepo houses a static study portal and GenomeSpy browser for GitHub Pages, plus a separately built ShinyCell2 application for Posit Connect Cloud.

| Path | Responsibility |
| --- | --- |
| `web/` | Portal, genome browser, and small public configuration and index files |
| `shinycell2/` | Generated ShinyCell2 application and its deployment dependencies |
| `scripts/` | Offline asset preparation, browser configuration generation, and validation |
| `metadata/` | Source manifests for structures, samples, and assets |
| `tests/` | Coordinate, index, and browser validation |
| `documentation/` | Deployment, data dictionary, user guide, and maintenance documentation |

Start with the [architecture and implementation plan](multiomics_atlas_architecture_and_implementation_plan.md), particularly the P0 inventory and P1 feasibility gates. Populate the study manifests before building application assets. Deployment workflows, the R dependency lock, license, and citation metadata are pending.

The [atlas configuration](web/public/config/atlas.json) is the frontend entry point for release metadata and service URLs. The [metadata guide](metadata/README.md) defines how source manifests feed the public build.

## Local development environment

On Linux x86-64, run `pixi install --locked` to recreate the offline
track-preparation environment from `pixi.lock`. If Pixi was bootstrapped locally
in this checkout, use `.tools/bin/pixi` in place of `pixi`.

Use `pixi run` to invoke Python, SAMtools, deepTools, and the UCSC BigBed
utilities. See the [web guide](web/README.md) to run the local portal with Node.js and npm. The Python preparation scripts
can start with the standard library, so there is no separate uv environment yet.
The ShinyCell2 deployment will have its own R dependency lock in `shinycell2/`.
