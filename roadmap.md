# LaTeX AI Studio

- [x] Build resizable German workspace, editor and academic preview.
- [x] Add streaming BYOK chat, reviewable changes and privacy settings.
- [x] Add citations, literature search, ZIP portability and layout checks.
- [x] Verify scientific rules, desktop/mobile interactions and downloads.
- [x] Faster Gemini streaming, live preview, local saving across reloads and project reset.
- [x] Overleaf-grade compiler, editor toolbar and autocomplete, preview zoom, log and sync, image uploads.
- [x] Sign-in (email + password) with header menu; guest mode stays; offer to move the local project to the cloud after sign-in.
- [x] Profiles with display name and profile picture.
- [x] Cloud projects: auto-save (1500 ms), status badge, project switcher (new, rename, delete).
- [x] Keep the Gemini key saved in this browser only (never in the cloud).
- [x] Tests for sign-in messages, cloud sync decisions and the browser-only Gemini key.
- [ ] Import existing accounts and cloud projects from the previous app (waits on an export from the user).

## Boundaries

- Gemini needs a visitor-provided key. Provider behavior was checked using controlled streaming responses, not a paid live Gemini request.
- "Forgot password" is not built. New accounts confirm their email before they are signed in.
- Existing accounts and cloud projects from the previous app (molatex1.lovable.app) are not imported; waiting on an export.
- Compilation is a browser approximation; full TeX Live and collaboration are not connected.
- Crossref DOI reachability was checked live. Search and insertion were exercised with controlled results.
- The starter paper, authors, study sample and example proposed change are demonstration content.
