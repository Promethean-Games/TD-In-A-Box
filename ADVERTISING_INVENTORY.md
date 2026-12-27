# TDTV responsive advertising placement audit

**Implementation update:** The local venue-advertising implementation adds
TDTV-03, TDTV-05 and TDTV-06 alongside TDTV-08. Each falls back independently
to the existing Par for the Course creative and Google Play link. Showing all
four placements is an implementation choice, not the ad-load recommendation
below. Venue eligibility and local migration details are in
[Venue advertising](docs/VENUE_ADVERTISING.md).

**Scope:** public TDTV viewer and integrated Guide, assessed 2026-12-26. No advertising code, tracking, live broadcast, or production changes were made. The commercial values below are relative judgments, not forecasts or measured viewability.

## Executive recommendation

Use **TDTV-03** below the player on desktop and tablet, or its mobile counterpart **TDTV-04**. On desktop, optionally add **TDTV-06** below the schedule when there is sufficient room. These placements keep the player at its current width and do not delay the first frame by inserting content above it. TDTV-06 can use space in the existing stretched rail when the schedule is short; a longer schedule pushes it down.

Recommended maximum **simultaneously visible** ads: **two on desktop** (one player-column banner and one rail rectangle), **one on tablet**, and **one on mobile**. On a long page, a second, separately spaced below-the-fold placement may be considered on tablet or mobile, but not simultaneously visible. Do not treat the maximum mockups as a recommended load: they deliberately show alternative placements together for comparison.

## Method and limitations

- The public `/`, `/channel/:channelId`, and `/tv-guide` routes use `TdtvViewer` ([App.tsx](web/src/App.tsx#L185-L193)). The public header is a branded viewer header, not a separate navigation bar. The viewer combines video, comments, bracket and schedule ([TdtvViewer.tsx](web/src/pages/TdtvViewer.tsx#L730-L872)).
- Measurements are **rendered CSS pixels**, not guesses: headless Chrome rendered an offline static fixture generated from the actual `TdtvViewer` React component, source styles and local assets, at device scale factor 1. Baseline measurements use the lobby and its empty schedule. The six mockups replace the empty schedule with three explicitly marked **sample** entries. There was no production connection, active video, authenticated user, actual ad creative, or live interaction. Hydration, browser chrome, scrollbar behavior, OS safe areas, font differences, content, zoom, network and dynamic schedule length can change positions. Fullscreen behavior and real-device interaction must be verified before implementation.
- Screenshot placeholders were injected only into the local fixture after rendering; no ad component or runtime changes were saved in the application. The dashed boxes contain an ID, creative size and type. Screenshots are **full-page captures**, not single-viewport captures; their height does not imply all placements are initially visible. They do not prove advertising viewability.
- The real viewer requests fullscreen on the player element ([TdtvViewer.tsx](web/src/pages/TdtvViewer.tsx#L657-L678)); every proposed slot is a **sibling or outside** that element, never a video overlay or descendant of the fullscreen element. Existing broadcast and sponsor overlays must remain untouched. Recheck all fullscreen variants in browsers before launch.
- `ScheduledEventDetails` replaces the player and comments when an unstarted Guide event is selected. Any player-ad slot must be conditional; do not insert an ad where the player is absent or change event data. Live public event links embed the same viewer inside a 1200px-max wrapper; pre-event pages have a separate layout ([PublicEventPage.tsx](web/src/pages/PublicEventPage.tsx#L26-L60), [PublicEventPage.css](web/src/pages/PublicEventPage.css#L1-L5)). Those pages were inspected but not measured or mocked; do not assume the dimensions below apply unchanged.

## Rendered baseline dimensions

The measured player column width is also the available width for a **new sibling** banner, not spare height that already exists. The rail width is its content width after padding; it is not guaranteed to be empty. Header width is the outer viewer header width. `Player bottom` and `schedule bottom` are document Y coordinates from the top in the empty-schedule fixture.

| Viewport | Header width | Player / banner width | Player height | Rail content width | Player bottom | Schedule bottom | Vertical page height |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1920 × 1080 | 1877 | 1255 | 706 | 552 | 864 | 486 | 1472 |
| 1536 × 864 | 1493 | 991 | 558 | 432 | 716 | 486 | 1324 |
| 1366 × 768 | 1323 | 875 | 492 | 378 | 650 | 508 | 1258 |
| 1280 × 720 | 1237 | 815 | 459 | 352 | 617 | 508 | 1225 |
| 1024 × 768 | 981 | 661 | 372 | 250 | 530 | 555 | 1138 |
| 768 × 1024 | 729 | 705 | 441 | 699 | 597 | 1536 | 1579 |
| 430 × 932 | 391 | 367 | 270 | 361 | 412 | 1406 | 1449 |
| 390 × 844 | 351 | 327 | 270 | 321 | 407 | 1424 | 1467 |
| 360 × 800 | 321 | 297 | 270 | 291 | 404 | 1446 | 1489 |

No horizontal overflow was measured in this fixture; the document `scrollWidth` was 15px less than the viewport in Chrome because of the vertical scrollbar. At 360px the player column is **297px**, so a fixed 300px or 320px creative does not fit there. Actual safe areas can reduce usable width further.

The viewer uses a fluid 2.2:1 player/rail grid, switches to a 280px rail at ≤1200px, stacks the rail below the entire main column at ≤900px, and applies additional mobile sizing at ≤560px ([TdtvViewer.css](web/src/pages/TdtvViewer.css#L472-L505), [breakpoints](web/src/pages/TdtvViewer.css#L985-L1049)). At ≤768px the shell has 12px horizontal padding; above it the viewer uses 14px ([App.css](web/src/App.css#L33-L70)). Desktop margins therefore are not independent fixed-width gutters.

## Placement comparison and permanent identifiers

Except for the implemented TDTV-08 placement noted above, proposed slots are **unoccupied or nonexistent**, not permanently reserved. Available widths below refer to the baseline table; available height for a new row is created by the proposed slot. `D/T/M` means desktop/tablet/mobile. Fold/scroll notes assume an initial top-of-page view without additional ads, use the empty-schedule fixture as a baseline, and are not guarantees.

| ID / placement | Page, component and exact proposed location | Available width / height and recommended creative; aspect ratio; standard formats | D / T / M; fold and scrolling | Complexity; UX impact; value; layout change |
|---|---|---|---|---|
| **TDTV-01 — Header leaderboard** | Viewer/Guide `TdtvViewer`, new row immediately after `.viewer-header` and before `.viewer-layout`. | Outer header 321–1877px measured; reserve 90px desktop or 50–60px narrow. Prefer **970×90** (97:9), then **728×90** (364:45), **468×60** (39:5), **320×50** (32:5) only when actual slot width fits; otherwise custom **290×50** (29:5). 970×250 fits wide screens but is not recommended here. | D/T/M: conditional / conditional / conditional. Usually above fold; no scroll for ad, but shifts player down by ad height plus gap. | Low; **high** interference with initial viewing especially mobile; **Premium**; new row required. Alternative to, not in addition to, TDTV-05. |
| **TDTV-02 — Above-schedule rectangle** | Viewer `.viewer-rail`, after `.rail-title` and before `.schedule-list`. | Rail content **250–552px** desktop, **699px** tablet, **291–361px** mobile. Reserve **300×250** (6:5) if ≥300px, else **250×250** (1:1); 336×280 (6:5) only at ≥336px. | D/T/M: yes / yes / yes. Desktop usually above fold; tablet/mobile rail follows all main content and requires scrolling. | Low; **medium/high** because schedule is delayed; **Premium** desktop, **Secondary** stacked; new rail row. Mutually exclusive with TDTV-06 for balanced use. |
| **TDTV-03 — Under-video banner** | Viewer `.viewer-main`, immediately after `.viewer-player`, before diagnostics/comments; never inside player. | Player column **661–1255px** desktop, **705px** tablet. Reserve **970×90** (97:9) at ≥970px; **728×90** (364:45) at ≥728px; **468×60** (39:5) at ≥468px. 320×50/100 can be fallbacks if appropriate. | D/T/M: yes / yes / use TDTV-04. In the baseline, the suggested size fits initially below the player at all five desktop and tablet sizes, but may be only partly visible after banners or other content are added; scrolling may be required. | Low; **low/medium**, moves comments down without reducing player size; **Premium**; new main-column row. |
| **TDTV-04 — Mobile under-video banner** | Same physical position as TDTV-03, alternative ID for ≤560px, before comments. | Measured **367 / 327 / 297px** at 430 / 390 / 360. Use **320×50** (32:5) at ≥320px, or custom **290×50** (29:5) at ≥290px; hide or select a smaller explicitly sized creative below 290px. **320×100** (16:5) fits width at 390/430 but adds more vertical displacement. | D/T/M: no / no / yes. Baseline slot starts around y=414–422 and fits above fold for the tested phones; no scroll initially. | Low; **low** at 50px, **medium** at 100px; **Premium**; new row. Never render simultaneously with TDTV-03. |
| **TDTV-05 — Above-video banner** | Viewer `.viewer-main`, immediately before `.viewer-player`. | Same widths and formats as TDTV-03/04; reserve 90px, 60px or 50px to match selected creative. | D/T/M: yes / yes / conditional. Usually above fold but pushes the player down; may hide player controls or lower part below fold, especially on short desktop and mobile viewports. | Low; **high** first-view impact; **Premium**; new row. Use only as an alternative to TDTV-01, not as the balanced default. |
| **TDTV-06 — Below-schedule rectangle** | Viewer `.viewer-rail`, after `.schedule-list`, outside schedule buttons. | Same rail widths as TDTV-02; **300×250** (6:5) if ≥300px, **250×250** (1:1) otherwise if ≥250px; 336×280 or 300×600 (1:2) only when width and vertical placement permit. | D/T/M: yes / conditional / conditional. Desktop may be visible without scroll if the schedule is short; longer schedules push it below fold. Tablet/mobile require scrolling in the baseline. | Low; **low** for short schedule, **medium** for long lists; **Standard** desktop, **Secondary** stacked; new rail row, often uses stretched empty rail height. |
| **TDTV-07 — Schedule in-feed** | Viewer `.schedule-list`, between distinct scheduled event cards, never inside a clickable event. | Rail content as TDTV-02; **300×250** (6:5) or **250×250** (1:1), or custom **250×100** (5:2) where a shorter unit is preferred. | D/T/M: conditional / conditional / conditional. Depends on event count and insertion point; rail is below main on tablet/mobile. Scrolling usually required beyond first few events. | Medium: insert after an adequate number of events and distinguish from editorial cards; **medium/high** discovery disruption; **Standard**; list rendering and reserved row required. Do not show in an empty/short list. |
| **TDTV-08 — Below-comments banner** | Viewer `.viewer-main`, immediately after `TdtvChat` and before bracket/info. Above comments is already TDTV-03/04; do not create a duplicate adjacent slot. | Player-column width; **970×90**, **728×90**, **468×60**, **320×50**, or **290×50** by measured available width. Respective ratios 97:9, 364:45, 39:5, 32:5, 29:5. | D/T/M: yes / yes / yes. Normally below fold; requires scrolling in all baseline sizes. | Low; **low/medium** but separates comments from bracket/info; **Secondary**; new row. |
| **TDTV-09 — Footer banner** | Viewer page after `.viewer-layout`; there is currently no public viewer footer. | Outer page content approximately header width; reserve 90/60/50px and use same responsive banner sizes and ratios as TDTV-01. | D/T/M: yes / yes / yes. Below all main and schedule content; scrolling required in baseline. | Low/medium; **low** but low exposure; **Secondary**; new footer/row required. |

At 1024px the rail is only **250px** wide internally; neither a 300×250 nor a 336×280 creative fits. At 390px mobile, the rail fits 300×250 but not 336×280; at 360px it fits 250×250 but not 300×250. The rail can be longer than the viewport and expands with schedule content; never sell below-schedule inventory as guaranteed above-the-fold.

### Other locations considered

- **Desktop page margins:** rejected. The public viewer shell uses essentially the full available width; baseline only has 12–14px outer padding. There is no dependable 160px gutter at 1920px. Creating gutters would shrink video or require a new maximum-width layout, so a separate skyscraper there is not recommended.
- **Beside comments or under the video inside the main column:** no reserved parallel column exists. A side-by-side rectangle would narrow comments or video, so prefer a full-width sibling row.
- **Public event pre-start card:** potentially a below-card banner, but it is a separate narrow max-width page with a different layout and has not been measured. Do not sell it as one of the viewer placements without a separate responsive audit.
- **Existing `TvGuide` rail:** `TvGuide.tsx` contains an older promotional rail, but the public TDTV `/tv-guide` route currently resolves to `TdtvViewer`; it is not the measured public Guide inventory. Do not count it twice.

## Standard format suitability

Fit means the **unscaled creative width** fits the measured container; it does not guarantee fold visibility, sufficient unused height, delivery or advertiser acceptance.

| Format | Dimensions / aspect ratio | Assessment |
|---|---|---|
| Billboard | 970×250 / 97:25 | Fits the player column only at 1536 and 1920; fits a full-width header row at 1024 and above in the measured fixture. Adds 250px height; not recommended above video. |
| Large leaderboard | 970×90 / 97:9 | Fits player column at 1536 and 1920; header row at 1024+ based on outer width, subject to slot padding. |
| Leaderboard | 728×90 / 364:45 | Fits player column at 1280+; 768 tablet player column is only 705px. Header outer width at 768 is 729px but the header's padded interior is 681px: do not place a 728px creative inside that padded header. |
| Full banner | 468×60 / 39:5 | Fits player column at 768 and wider tested widths. |
| Medium rectangle | 300×250 / 6:5 | Fits desktop rail at 1280+, stacked rail at 768/390/430, not 1024 or 360. |
| Large rectangle | 336×280 / 6:5 | Fits desktop rail at 1280+, stacked rail at 768/430, not 1024/390/360. |
| Half page | 300×600 / 1:2 | Same width fit as medium rectangle; tall unit disrupts schedule/scrolling, so consider only below a short desktop schedule. |
| Wide skyscraper | 160×600 / 4:15 | Fits rail width, but no independent margin exists; its height is rarely justified. Do not carve a new gutter out of the player. |
| Mobile banner | 320×50 / 32:5 | Fits player column at 390/430, not 360; use a separately supplied smaller creative, not a cropped or distorted 320px ad. |
| Large mobile banner | 320×100 / 16:5 | Same width fit as above; doubles displacement compared with 320×50. |
| Square | 250×250 / 1:1 | Fits all measured rail widths including 1024 and 360; still adds height and may be below fold. |

## Visual mockups

These are annotated full-page offline renderings of the actual TDTV component, not screenshots of a live production broadcast. All event names marked `SAMPLE` are synthetic. The player shows the local lobby placeholder; ad boxes are not real ad creatives. Maximum inventory combines alternatives to show locations, **not** a proposed simultaneous deployment.

| Layout | Desktop 1536×864 | Tablet 768×1024 | Mobile 390×844 |
|---|---|---|---|
| **A. Maximum candidates** | [Desktop](docs/advertising-audit/desktop-max.png) | [Tablet](docs/advertising-audit/tablet-max.png) | [Mobile](docs/advertising-audit/mobile-max.png) |
| **B. Balanced** | [Desktop](docs/advertising-audit/desktop-balanced.png) | [Tablet](docs/advertising-audit/tablet-balanced.png) | [Mobile](docs/advertising-audit/mobile-balanced.png) |

The balanced desktop shows TDTV-03 and TDTV-06; tablet shows TDTV-03; mobile shows TDTV-04. The sample schedule affects vertical positions. An extra mockup-identification line also shifts the images down slightly compared with baseline measurements.

## Guardrails for a future implementation

1. Render slots outside `.viewer-player` and its fullscreen subtree; do not cover the picture, scoreboard, sponsor marks, replay stinger or controls. Keep the existing video width and aspect behavior, and do not use fixed/sticky overlays over controls or content.
2. Select an **exact** creative size from actual content-box width, including safe-area insets and scrollbar. Never crop, stretch or squeeze a 320px creative into a narrower slot; reserve a custom smaller size or omit it. Confirm no horizontal scrolling at all breakpoints and zoom levels.
3. Reserve the exact selected slot dimensions **before** asynchronous loading to avoid cumulative layout shift. A slot switching creative size or disappearing on no-fill also needs stable reserved geometry; review the trade-off with empty space. Label ads visibly and semantically, preserve reading order, focus order, adequate contrast and touch targets, and respect reduced motion.
4. Keep schedule cards individually selectable and identifiable, use clear ad labeling between them, cap ad frequency, and do not put ads inside event buttons. Do not gate comments, channel selection, captions or playback.
5. Before any release, test real live and offline states, long and empty schedules, event-detail view, replay, actual sponsor overlays, desktop/tablet/phone browsers, safe areas, keyboard and screen reader access, fullscreen entry/exit, no-fill, rotation and measured layout shift. None of these mockups implements or validates ad delivery.
