# Tools

Fast, privacy-first file tools. Static Astro site (Netlify) plus one small Cloud Run service used only by background removal.

| Category | Tool | Runs |
| --- | --- | --- |
| Images | Remove background | Cloud (EU) |
| Images | Editor (aspect ratio × pixel size, crop with overflow preview, compress, convert, optional EXIF keep), Convert & compress, Resize | Browser |
| PDF | Merge, Split, Reorder/rotate/delete, Images to PDF, Optimize, lossy and black & white export | Browser |
| Audio | Convert & trim: waveform, keep/remove selection, fades → MP3/WAV/OGG | Browser |
| Audio | Export to M4A (AAC)/FLAC/Opus/MP3 with tags and cover art (ffmpeg) | Cloud (EU), optional |
| Files | Explorer for files and folders, bulk rename, ZIP/7z/gzip create and extract | Browser |
| Workflows | Chain tools from every module, starting with a category or a specific file format. Save workflows locally or transfer them as JSON. Steps can process each file, combine a batch or produce several files. | Browser; cloud steps ask before each upload |
| Text | Editor with tabs and split view, JSON format/minify, JavaScript minify, compare, Markdown preview | Browser |
| GPX | Merge, trim, cut, split, clean up (pauses, spikes, privacy zones, simplify) and edit tracks point by point; keeps watch data (heart rate, cadence) | Browser |
| Colors | Theme creator: light and dark side by side (previews, split swatches, contrast table with a column per mode); each color has its own picker in one resizable right sidebar that collapses to swatches; the picker is shaded by contrast zones (below 3:1, large text only, lines at 3/4.5/7:1) against a chosen color, with live WCAG 2.2 values for both modes (AA, AA large, AAA, AAA large, non-text 3:1); values in HEX, RGB or HSL with one field per channel, screen eyedropper; the app view itself is drawn in the theme being edited; editable CSS field (applied only on "Apply CSS"); import a CSS file's color custom properties (`light-dark()`, dark selectors, `prefers-color-scheme: dark`); export as CSS | Browser |

The home page keeps the main headline with floating Outputs and Settings controls, without a header bar. It opens each app full screen from its badge or card; inside an app, its name in the toolbar switches to another app, and Outputs and Settings sit at the top right. Further down, the start screen lists every tool in one card per app. Wherever a tool offers a finished file, one shared save bar (`src/lib/save.ts`) shows a file name field with a file type dropdown, and below it Copy (image or text to the clipboard) to the left of Download. Downloads also keep a copy in the shared Outputs panel (memory only, until the page is left).

Switching apps or entry modes keeps working documents in memory; dropped files are delivered once. Reloading or leaving the hub discards those documents. PDF Standard and Optimized exports retain document-level features; Lossy and Black & white exports flatten pages.

Images, PDF, Files, Text, GPX, Colors and Workflows use 320 px desktop sidebars with shared section spacing. Drag an edge or use its arrow keys to resize (240–480 px, constrained by available space); Home/End reach the limits and double-click resets. Widths are remembered per sidebar. At 860 px and below, sidebars stack or open as drawers without changing the saved desktop width. Audio keeps its console layout.

Standalone file tools cancel active processing when their inputs change or are cleared. Cancelled work is not added to Outputs.

The privacy page uses a plain “Back to home” link instead of the logo.

Brand assets: [`public/logo.svg`](public/logo.svg) is the vector wordmark; [`public/favicon.svg`](public/favicon.svg) is the matching eyes-only icon with the wordmark’s comic eyes. The inline wordmark inherits the site’s text color in both themes. The headline eyes wander, blink occasionally and follow file drags. The drop zone breathes, opens and leans toward dragged files, with large gloves reaching above the cursor preview. Its controls disappear during file drags and return afterward; the handwritten drop-anywhere instruction stays outside. All movement respects reduced motion.

The start screen has a faint field of extensions read by the image, PDF, audio, archive, GPX and text tools. Labels drift within randomly offset, spaced slots to prevent overlaps, pause outside the start screen and stay static with reduced motion enabled.

## Develop

```sh
npm install
cp .env.example .env   # PUBLIC_API_URL for the cloud tool
npm run dev            # http://localhost:4321/tools/
npm run build          # static output in dist/
```

Backend: see [backend/README.md](backend/README.md).

## Configuration

| Variable | Where | Purpose |
| --- | --- | --- |
| `SITE` | build | Production origin for canonical URLs, e.g. `https://tools.example.com` |
| `BASE` | build | Path prefix, default `/tools` |
| `PUBLIC_API_URL` | build | Cloud Run origin. Unset → cloud tool is disabled with a notice |
| `ALLOWED_ORIGINS` | Cloud Run | Exact frontend origin(s) for CORS |

`netlify.toml` sets a strict CSP. Narrow `connect-src` from `https://*.run.app` to the exact Cloud Run origin when it is known.

## Principles

- Local tools never upload. Heavy libraries load only on the page that uses them.
- Cloud tools ask before every upload; consent is never remembered.
- Preferences and explicitly saved workflows are stored locally. Input files and batch results are not persisted.
- Inputs are validated by content (magic bytes), not by extension.

## Open decisions

1. **Domain and base path.** Is the existing domain hosted on Netlify? If not, serving `/tools/` needs a proxy on the main host; a dedicated subdomain avoids that. Set `SITE`/`BASE` accordingly.
3. **Background-removal model.** Default `isnet-general-use` (Apache-2.0). Validate quality/speed/memory on Cloud Run before launch.
4. **Public endpoint protection.** Pilot uses the direct Cloud Run URL with max 2 instances and concurrency 1. Decide whether to add Load Balancer + Cloud Armor before public launch.
5. **Split → “Extract into one PDF”.** Pages currently follow the typed order and keep duplicates (`5, 1-2`). Alternative: sort and de-duplicate.
6. **JS minify output target.** Terser default (ES5-compatible output). Targeting modern JS gives smaller output.
7. **Editor upscaling.** Pixel-size presets are applied exactly, so small images are enlarged; the editor warns when that happens.

## Known limitations

- Heavy work (PDF edits, Terser, audio encoding) runs on the main thread in chunks, not in workers; very large inputs can briefly freeze the page.
- Local audio export does not copy tags or cover art (use the cloud export for that). MP3 output uses the nearest encoder-supported sample rate (8–48 kHz).
- “Remove selection” joins the parts without a crossfade; preview playback doesn't apply fades.
- The 24-megapixel background-removal limit is enforced server-side only.
