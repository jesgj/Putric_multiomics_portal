# Static portal and genome browser

`index.html` is the Vite entry point for the portal. From this directory, start the loopback-only development server:

```sh
npm ci
npm run dev
```

Run `npm run build` to build into `dist/`. For GitHub Pages under a repository subpath, use `npm run build -- --base=/REPOSITORY/`.

Open `/genome-browser/` to try GenomeSpy with synthetic genes, ATAC peaks, and WGBS signal. Try `chr2:100-300` in the locus box or `GENE_C` in feature search. The demo uses assets under `public/demo/genome/`.

Open `/hic/` and select **Load public test map** to try Juicebox.js with the [Straw test fixture](https://github.com/aidenlab/straw/blob/82fba9cf7f323a432bad4ac9a33d1ee65de00a47/R/inst/extdata/test.hic). You can also open a local `.hic` file directly in the browser. The public fixture is demo data; the gonodendron map is pending.

`public/config/atlas.json` holds the release metadata, archive accessions, and independent Shiny application URL. Null fields are pending study or hosting inputs. The configured relative asset paths are reserved for the generated GenomeSpy specification, genome-wide search manifest, and public track manifest. Resolve them against the site base. Keep the search index independent of the records loaded into GenomeSpy's viewport.
