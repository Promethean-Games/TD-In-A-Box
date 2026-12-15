# Mobile Optimization Report

## Initial audit

The repository is a multi-target project, not a single native app:

- **Android:** Kotlin/Jetpack Compose UI in `androidApp`; tournament, player, and featured-scoring rules are in the shared Kotlin Multiplatform module.
- **Web:** React 18/TypeScript with Vite, React Router hash routes, Zustand, Supabase, WebRTC, Vitest, and ESLint.
- **iOS:** a small SwiftUI scaffold; its native shell does not currently contain the tournament workspace.

The Android director workspace exposes Setup, Roster, Bracket/Match Graph, and Matches/Featured Table Scoring, plus a separate phone camera sender. Before this change, the main workspace always reserved 220 dp for a decorative sidebar, its four workflow tabs occupied one horizontal row, multiple workflow screens forced side-by-side cards, the main activity was portrait-locked, and the keyboard had no explicit resize policy.

The web SPA contains sign-in/password reset, dashboard, account/admin, tournament list/setup/detail, remote camera, broadcast, TDTV/TV guide, legal pages, and advertising/chat surfaces. It already had several responsive page styles, but global navigation only wrapped its links at narrow widths; links had small hit areas and no collapsed-menu control. The web bracket intentionally uses a horizontally scrollable bracket area.

No Android UI test suite or Playwright/Puppeteer dependency is configured. Phase 2 found the Android SDK and a `Medium_Phone_API_36` AVD, but the emulator remained offline and then crashed during startup. Installed Chrome 159 was driven through its DevTools Protocol for web screenshots and route checks.

## Existing feature inventory

| Surface | Existing capabilities found in the repository |
|---|---|
| Android workspace | Tournament shell setup, player search/identity selection and roster registration, bracket generation/status/match graph, match selection/table assignment/start/completion/correction, featured-table rack scoring, local workspace persistence |
| Android camera sender | Phone camera permission/capture, remote pairing/preview and diagnostics |
| Web director | Authentication and password reset, dashboard, tournament management/history, player and match operations, account and administrative controls |
| Web broadcast/spectator | Multi-camera pairing and selection, broadcast preview/overlay, TDTV guide/video/schedule/chat, sponsor/advertising placements |
| Shared Kotlin domain | Tournament state/rules, roster and player identity workflows, featured-table scoring |
| iOS | SwiftUI application scaffold; no native tournament workspace was identified |

This work did not add or remove any business capabilities, routes, permissions, API contracts, database schemas, ads, or tournament rules.

## Implemented improvements

- Made the Compose workspace choose its navigation and panel layout from available width. The existing sidebar stays on wider windows; compact windows use full-width content and a two-row Setup/Roster/Bracket/Matches selector.
- Reflowed Setup, Roster, Bracket, Match Control, and Featured Table Scoring panels according to their available width. Narrow layouts stack cards and consequential actions instead of compressing them into small columns.
- Stacked player search results and roster details on narrow cards; table assignment controls wrap into width-appropriate rows. Match and bracket lists display player names instead of raw player IDs when the player record is available.
- Set key Compose actions to at least 48 dp, exposed selected workflow tabs through accessibility semantics, set numeric keyboards for capacity/table/race-length fields, and enabled resize behavior when the software keyboard appears.
- Removed the forced portrait orientation from the director workspace activity. Form/navigation state and featured scoring state are saveable across activity recreation; tournament data continues to use the existing workspace store. The dedicated camera sender remains portrait-oriented.
- Added an accessible, collapsible web navigation menu at mobile widths. Existing role/permission-gated links, routes, and desktop navigation remain in place; links close the menu after route changes and use larger touch areas.
- Added web viewport-fit and safe-area-aware page padding, dynamic viewport-height fallbacks, and visible keyboard focus styling for the navigation.
- Added a server-rendered navigation test covering the collapsed-menu accessibility attributes and route links. This does not replace an interactive browser test.

## Modified files

- `androidApp/src/main/AndroidManifest.xml`
- `androidApp/src/main/java/com/promethean/tdiab/MainActivity.kt`
- `web/index.html`
- `web/src/App.css`
- `web/src/components/Navigation.css`
- `web/src/components/Navigation.tsx`
- `web/src/components/Navigation.test.tsx` (new)
- `MOBILE_OPTIMIZATION_REPORT.md` (this report)

## Responsive design decisions

- Android uses available Compose width rather than device detection. The decorative sidebar is retained at widths of 900 dp and above; content panels derive their columns from a 320 dp minimum panel width. Inner forms and action groups stack below their own usable-width thresholds.
- The web global header collapses its route links at 768 CSS px and expands them using an explicit menu button. Desktop links and navigation order remain unchanged.
- Web app padding respects safe-area insets with `viewport-fit=cover`; `100dvh` is used with a `100vh` fallback.
- Existing bracket behavior was not replaced: the web bracket remains a horizontally scrollable visual bracket, while the Android bracket surface presents the existing match graph as a vertical list. A pinch-zoom/fit-to-screen bracket control was not implemented in this pass.
- No new runtime dependencies or separate mobile codebase were introduced.

## Verification results

| Verification | Status | Evidence / limitation |
|---|---|---|
| Android Kotlin compilation | **PASS** | `:androidApp:assembleDebug` completed successfully |
| Android debug APK packaging | **PASS** | `:androidApp:assembleDebug` completed successfully |
| Android static analysis | **PASS** | `:androidApp:lintDebug` completed successfully |
| Shared tournament/domain JVM tests | **PASS** | `:shared:jvmTest` completed successfully |
| Web production build | **PASS** | `npm run build`; Vite completed successfully |
| Web automated tests | **PASS** | `npm test -- --run`; 10 files and 37 tests passed |
| Lint for changed web navigation files | **PASS** | ESLint on `Navigation.tsx` and `Navigation.test.tsx` |
| Full web lint | **PASS** | Phase 2 resolved the existing lint errors. `npm run lint` exits successfully with 21 remaining React hook dependency warnings in `Tournament.tsx` and `Tournaments.tsx`; none are in responsive navigation or layout rules |
| Whitespace / patch check | **PASS** | `git diff --check` |
| Browser viewport automation availability | **PASS** | Chrome 159 headless DevTools Protocol captured screenshots and viewport/overflow measurements; Playwright/Puppeteer are not installed |
| Android device/emulator visual test | **UNVERIFIED** | SDK ADB listed `emulator-5554` as offline; the AVD process then exited with code `-1073741819` |
| Performance improvement | **UNVERIFIED** | No runtime profiling or before/after baseline was collected. Current build artifacts are 750.11 kB minified JS (209.12 kB gzip) and 166.55 kB CSS (30.49 kB gzip); these are bundle sizes, not performance measurements. |

## Viewport and orientation matrix

Dashboard screenshots and root horizontal-overflow measurements were executed at every listed viewport. The create, tournaments, and TDTV routes were additionally inspected at 390 × 844 and 1366 × 768. These are browser visual checks, not a substitute for testing the remaining authenticated and data-backed screens on real devices.

| Viewport | Status |
|---|---|
| 320 × 568 | **PASS** — dashboard screenshot; no page-level horizontal overflow |
| 360 × 800 | **PASS** — dashboard screenshot; no page-level horizontal overflow |
| 390 × 844 | **PASS** — dashboard, tournaments, create, and TDTV screenshots; no page-level horizontal overflow |
| 412 × 915 | **PASS** — dashboard screenshot; no page-level horizontal overflow |
| 768 × 1024 | **PASS** — dashboard screenshot; no page-level horizontal overflow |
| 1024 × 768 | **PASS** — dashboard screenshot; stacked content grid; no page-level horizontal overflow |
| 1366 × 768 | **PASS** — dashboard, tournaments, create, and TDTV screenshots; desktop navigation/sidebar retained |
| 1440 × 900 | **PASS** — dashboard screenshot; no page-level horizontal overflow |
| 1920 × 1080 | **PASS** — dashboard screenshot; no page-level horizontal overflow |
| Portrait/landscape rotation and split-screen resize | **UNVERIFIED** — main activity is no longer locked to portrait, but runtime state retention and layout were not exercised on a device |

## Feature parity and workflow checklist

| Workflow / requirement | Status | Notes |
|---|---|---|
| Authentication, password reset, and account permissions | **UNVERIFIED** | Existing web auth code and role-filtered links were not changed; no sign-in flow was run |
| Dashboard and route navigation | **PASS** | Visual/navigation smoke only: mobile menu opened, navigated to Tournaments, and closed after route change in Chrome; full role variants remain unverified |
| Tournament creation/configuration | **UNVERIFIED** | Existing Android and web forms remain; UI workflow and validation were not exercised |
| Player search, registration, and duplicate protection | **UNVERIFIED** | Existing selection/business logic was not changed; no Android interaction test exists |
| Bracket generation and tournament calculations | **PASS** | Isolated shared-domain simulations completed 25 tournaments across single, modified, chip, and power-of-two double elimination; no visual bracket UI test was run |
| Match selection, table assignment, and scoring | **PASS** | Each simulated match was assigned a table, started, and scored using shared-domain commands; UI operation is unverified |
| Tournament completion | **PASS** | Simulations reached completed state and produced standings |
| Tournament history and durable persistence | **UNVERIFIED** | Storage persistence and history UI were not tested |
| Broadcast, camera pairing, and spectator viewing | **UNVERIFIED** | No cross-device/network test was possible |
| Account and administrative permissions | **UNVERIFIED** | No role-specific browser session was exercised |
| Advertising placements and functionality | **UNVERIFIED** | No ad code or placement was changed; visual obstruction was not inspected |
| Reduced motion, screen reader, increased font size, and keyboard navigation | **UNVERIFIED** | Focus styles and selected-tab semantics were added; assistive technology and large-text testing was unavailable |
| iOS native layout | **N/A** | The existing iOS target is a scaffold without the tournament workspace |

## Accessibility findings

The new web menu is a labeled navigation region with an expanded-state control, route links expose `aria-current`, and the links/button have visible focus treatment and 48 px mobile hit areas. Chrome confirmed the focused tournament-setup tooltip remains within the viewport. Android workflow tabs announce selection and key controls have 48 dp minimum height. Numeric fields request the numeric keyboard.

WCAG 2.2 AA contrast, TalkBack/VoiceOver behavior, browser zoom, enlarged system text, logical focus after menu dismissal, and all other existing controls have **not** been audited with assistive technology. Do not treat this implementation as a completed accessibility certification.

## Remaining issues and required manual testing

- Run the Android application on a working emulator or physical device; validate landscape, split-screen, large text, keyboard-open, state retention, and real touch target dimensions. The installed AVD was unusable during this run.
- Complete the tournament workflow on a phone: create/configure, register and search players (including long names), generate a large bracket, assign/start/score/correct matches, complete the tournament, then verify saved state after rotation/background/resume.
- Test permissions and every admin/account route with representative roles; test spectator video, multi-camera switching, live chat, ads, and network interruptions on actual devices/networks.
- The web bracket still requires intentional horizontal navigation and has no dedicated pinch-zoom/fit/reset control.
- The native Android app does not currently include the web app's authentication, account/admin, tournament-history, advertising, or spectator/TV Guide surfaces. This initiative preserves the existing platform split; it does not create missing native features or achieve full native/web feature parity.
- The older reported blank tournament-page regression and remote TURN credential/service configuration were not investigated by this responsive-layout change and remain **UNVERIFIED**.
- Web lint now has no errors, but 21 pre-existing hook-dependency warnings remain in `Tournament.tsx` and `Tournaments.tsx`.

## Phase 2 — Visual validation, regression testing, and usability refinement

### Test environment

| Capability | Status | Result |
|---|---|---|
| Android SDK / ADB | **PASS** | SDK found at `C:\Users\alana\AppData\Local\Android\Sdk`; used the SDK-matched ADB |
| Android emulator | **FAIL** | `Medium_Phone_API_36` was installed, but ADB reported `emulator-5554` offline and the emulator process later exited with code `-1073741819` |
| Physical Android device | **UNVERIFIED** | No connected device was available |
| Browser | **PASS** | Installed Chrome 159 drove the production build through DevTools Protocol; no browser automation dependency was added |
| Playwright / Puppeteer | **UNVERIFIED** | Neither was installed; Chrome DevTools Protocol was sufficient for viewport capture and basic route interaction |
| Production-data isolation | **PASS** | Browser checks used the local static build and did not submit forms or create/edit remote records |

### Visual findings and corrections

| Severity | Before | Change and after result |
|---|---|---|
| **P1** | Double-elimination generation accepted non-power-of-two fields but left an unplayable bracket graph that could stall progression. | Generation now rejects unsupported field sizes with an explicit configuration error instead of creating a bracket that can hard-lock. Power-of-two double-elimination fields remain supported and simulated. |
| **P2** | Four tournament summary cards compressed to narrow columns on mobile, wrapping labels one character at a time. | The mobile summary now uses two columns; labels and values were readable at 390 × 844. |
| **P2** | The dashboard topbar squeezed its search field and plan badge into a narrow row on compact screens. | The topbar stacks its search and metadata controls below 720 px; inspected at 320 × 568. |
| **P2** | At tablet widths, the dashboard's “Quick Access” panel retained a desktop grid-column start and forced the neighboring panel into a narrow implicit column. | The panels now span one column at widths up to 1150 px; the 1024 × 768 capture shows both panels at full width. |
| **P2** | Tournament-setup help tooltips could extend beyond the right edge of a phone viewport. | Tooltips now anchor to the right edge of their field and are viewport-bounded; focus testing at 390 px measured a 343 px right edge with no page overflow. |
| **P2** | The TDTV lobby overlay could share space with the absolute player controls in standby, including on desktop. | The overlay now sits above controls in standby and live states; measured vertical overlap is 0 px at both 390 × 844 and 1366 × 768. |
| **P2** | The Overview navigation link matched every route because `/` was treated as a prefix for all paths. | Root route matching is now exact; the Overview link is inactive on `/tournaments`. |
| **P2** | Admin permission denial returned before later hooks, changing hook order across permission states. | The denial view now renders after all hooks. This resolves the hook-order lint error without changing the permission check or denied UI. |

### Screenshots and viewport checks

The local screenshot set is in [`qa/mobile-phase2`](qa/mobile-phase2). Dashboard captures cover all nine requested sizes; the Tournaments, Create Tournament, and TDTV routes were captured at mobile and desktop sizes. The dashboard greeting was anonymized in the captures.

| Capture | View |
|---|---|
| [Dashboard — 320 × 568](qa/mobile-phase2/overview-320x568.png) | Compact mobile |
| [Dashboard — 390 × 844](qa/mobile-phase2/overview-390x844.png) | Standard mobile |
| [Dashboard — 768 × 1024](qa/mobile-phase2/overview-768x1024.png) | Tablet portrait |
| [Dashboard — 1024 × 768](qa/mobile-phase2/overview-1024x768.png) | Tablet landscape |
| [Dashboard — 1366 × 768](qa/mobile-phase2/overview-1366x768.png) | Desktop |
| [Tournaments — mobile](qa/mobile-phase2/tournaments-390x844.png) / [desktop](qa/mobile-phase2/tournaments-1366x768.png) | Summary, filters, and list layout |
| [Create — mobile](qa/mobile-phase2/create-390x844.png) / [desktop](qa/mobile-phase2/create-1366x768.png) | Setup form |
| [TDTV — mobile](qa/mobile-phase2/tv-guide-390x844.png) / [desktop](qa/mobile-phase2/tv-guide-1366x768.png) | Spectator player and schedule |

Chrome measured `document.documentElement.scrollWidth === clientWidth` at every requested dashboard viewport and on the six additional route/viewport combinations. Mobile navigation was opened, followed to Tournaments, and observed closing after route change. These measurements do not certify every authenticated screen or every control.

### Tournament simulation and feature parity

`TournamentSimulationTest` uses isolated in-memory state. It registers players, generates brackets, checks byes for supported formats, assigns a table, starts and scores each playable match, and verifies completed status and standings. **25 complete simulations passed**: single elimination, modified elimination, and chip tournament at 4, 5, 8, 13, 16, 31, and 32 players; double elimination at 4, 8, 16, and 32 players. Three non-power-of-two double-elimination fields (5, 13, 31) were verified to fail clearly before bracket generation.

| Feature | Status | Scope |
|---|---|---|
| Tournament registration and bracket generation | **PASS** | Shared Kotlin domain simulation, not the web or Android form UI |
| Byes in single, modified, and chip formats | **PASS** | Non-power-of-two fields 5, 13, and 31 included |
| Power-of-two double elimination and reset-final logic | **PASS** | 4/8/16/32 simulation plus existing reset-final unit tests |
| Non-power-of-two double elimination | **UNVERIFIED** | It is now explicitly rejected; support for those field sizes is not implemented |
| Table assignment, starting matches, scoring, winner advancement, completion, standings | **PASS** | Shared state-engine commands exercised across all 25 completed simulations |
| Result correction and duplicate score submission through the UI | **UNVERIFIED** | Existing domain tests cover same-winner correction; no end-to-end UI scenario was available |
| Durable storage and tournament history | **UNVERIFIED** | The new simulations are in-memory and did not test persistence or history views |
| Equivalent web and Android outcomes for identical inputs | **UNVERIFIED** | UI-level cross-platform simulation was not available; the shared Kotlin engine is covered independently |
| Authentication, permissions, participant UI, bracket UI, broadcast pairing/live video, chat, advertising, account/admin, and history workflows | **UNVERIFIED** | Requires isolated authenticated test data, a working Android device, or live multi-device/network testing |

### Desktop regression and technical debt

- Chrome captures at 1366 × 768, 1440 × 900, and 1920 × 1080 retain the desktop global navigation and dashboard sidebar. Mobile-specific changes are scoped to responsive breakpoints. A historical pixel-for-pixel screenshot comparison could not be made because no pre-Phase-1 baseline captures were available.
- The Phase 1 report listed six web lint errors and 22 warnings. At the start of Phase 2, the installed lint run showed four errors and 21 warnings: the conditional Admin hook order and unused values/handlers in `TdtvViewer.tsx` and `Tournament.tsx`. Those errors were corrected or removed as dead code; the phone-camera QR generation path for connected sessions remains unchanged.
- Final `npm run lint` exits successfully with **0 errors and 21 existing hook-dependency warnings**, limited to `Tournament.tsx` and `Tournaments.tsx`. No broad hook refactor was attempted because it could alter camera/tournament lifecycle behavior.
- Final web build: **PASS**; Vite reports 749.87 kB minified JavaScript (209.06 kB gzip) and 167.55 kB CSS (30.67 kB gzip), and retains its existing >500 kB chunk warning. These are bundle sizes, not runtime performance measurements.

### Final verification and readiness

| Verification | Status | Evidence |
|---|---|---|
| Web production build | **PASS** | Final `npm run build` |
| Web automated tests | **PASS** | 10 files, 37 tests |
| Full web lint | **PASS** | 0 errors; 21 pre-existing warnings remain |
| Shared tournament simulations and existing domain tests | **PASS** | `:shared:jvmTest`, including the 25 isolated simulations |
| Android compilation, APK packaging, and lint | **PASS** | `:androidApp:assembleDebug` and `:androidApp:lintDebug` |
| Browser screenshots and root overflow checks | **PASS** | Captures linked above; no page-level horizontal overflow at tested sizes |
| Android runtime, accessibility tools, and full authenticated workflows | **UNVERIFIED** | Emulator crash/offline ADB and no physical device |

**Production readiness: NOT YET VERIFIED.** The inspected web layouts are improved and have no observed root horizontal overflow at the requested viewport widths. No unresolved P0 failure was found in the executed checks, and the invalid double-elimination bracket stall is guarded. However, non-power-of-two double elimination remains unsupported, and Android runtime behavior, authenticated workflows, persistence/history, complete tournament UI flows, live broadcasting, assistive-technology behavior, and network interruptions still require manual testing before production sign-off.

### Phase 2 files changed

- `androidApp/src/main/java/com/promethean/tdiab/MainActivity.kt`
- `shared/src/commonMain/kotlin/com/promethean/tdiab/tournament/TournamentFormatEngines.kt`
- `shared/src/commonTest/kotlin/com/promethean/tdiab/TournamentSimulationTest.kt`
- `web/src/components/Navigation.tsx`
- `web/src/components/Navigation.test.tsx`
- `web/src/components/Navigation.css`
- `web/src/pages/AdminConsole.tsx`
- `web/src/pages/Dashboard.css`
- `web/src/pages/TdtvViewer.css`
- `web/src/pages/TdtvViewer.tsx`
- `web/src/pages/Tournament.tsx`
- `web/src/pages/TournamentSetup.css`
- `web/src/pages/Tournaments.css`
- `qa/mobile-phase2/*.png`
- `MOBILE_OPTIMIZATION_REPORT.md`
