# Splice (GifCollage)

GIF collage, text, crop and compress tools. Live at https://aduseii.github.io/GifCollage/ (GitHub Pages, built by .github/workflows).

## Google Drive autosave

The collage autosaves in this browser on every change, and to Google Drive when connected.

- `src/lib/cloud-sync.ts` — shared with the other sites (Frame, GifCollage/Splice). Sign-in is borrowed from the Instagram Studio server at https://crop-rosy.vercel.app (`/api/drive/handoff` and `/api/drive/token`, in the aduseii/crop repo). No Google keys live in this repo.
- Saves are one packed file (JSON header + raw image bytes) with `appProperties.syncId` and `savedAt`. Newer copy wins.
- A new site must be added to `siteOrigins` in crop's `src/lib/server/drive-auth.ts` before it can sign in.
- `src/lib/collage-save.ts` and `src/components/collage-sync.tsx` — the Collage tool's local save (IndexedDB) and Drive copy (folder "Sitcom Crave Splice").
