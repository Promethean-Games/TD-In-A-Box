# TD in a Box - Web Application

A fully functional tournament director application that runs entirely in your browser. No backend required. Deploy to GitHub Pages in seconds.

## Key Features

✅ **Works without a backend** - Complete tournament engine runs in TypeScript  
✅ **GitHub Pages ready** - Automated Pages deployment included  
✅ **No database needed** - Data stored in browser localStorage  
✅ **Production tested** - Business logic ported from proven Kotlin codebase  
✅ **Fully responsive** - Works on desktop, tablet, mobile  
✅ **Offline first** - Works completely offline  

## Quick Start - 3 Steps

### 1. Install
```bash
npm install
```

### 2. Run Locally
```bash
npm run dev
```
Open http://localhost:5173 in your browser.

### 3. Deploy to GitHub Pages
```bash
npm run deploy
```

Your tournament director is now live at `https://username.github.io/repo-name/`

---

## What Can You Do?

- 🎱 Create tournaments in multiple formats
  - Single Elimination
  - Double Elimination
  - Modified Elimination
  - Chip Tournament
- 👥 Add and manage players
- 📊 Generate brackets (seeding, bye handling)
- 🏆 Record match results and track standings
- 💾 Auto-save to browser (works offline)
- 📱 Responsive on all devices

## How It Works

**No Backend Architecture:**
- Tournament engine lives in `src/lib/tournament.ts`
- All state managed by Zustand
- Data persisted to browser localStorage
- Zero API calls, zero server needed

**Deployment:**
- Build creates a single `dist/` folder
- Push to GitHub Pages in seconds
- Works offline, no setup required

## Project Structure

```
web/
├── src/
│   ├── lib/tournament.ts          ← Tournament engine (no backend!)
│   ├── store/tournamentStore.ts   ← State management
│   ├── pages/                     ← UI pages
│   ├── components/                ← Reusable components
│   └── App.tsx                    ← Main app
├── index.html                     ← Entry point
├── vite.config.ts                 ← Build config
├── package.json                   ← Dependencies
└── README.md                      ← This file
```

## Available Commands

```bash
npm run dev       # Local development (http://localhost:5173)
npm run build     # Production build
npm run preview   # Test production build
npm run deploy    # Build and deploy to GitHub Pages
npm run test      # Run tests
npm run lint      # Check code quality
```

## Deployment Instructions

**For GitHub Pages:**

1. Push this code to the `main` branch of the GitHub repository.
2. In GitHub, go to **Settings → Pages**.
3. Set **Source** to **GitHub Actions**.
4. The included workflow in `.github/workflows/deploy-pages.yml` will publish the `web/` app automatically on each push to `main`.
5. For a manual publish from your workstation, run:
   ```bash
   npm run deploy
   ```
6. Your site will be live at: `https://YOUR_USERNAME.github.io/YOUR_REPO/`

### GitHub Pages test scope

- **Works well on Pages today:** single-browser tournament setup, bracket management, local broadcast UI flows, TDTV viewer layout checks.
- **Needs Supabase configured for a real multi-device field test:** shared tournament data, auth, remote phone camera pairing across devices, and synchronized broadcast state.

The remote phone camera preview uses the host Broadcast Preview's crop and active overlays while the Broadcast tab is open. If another camera is selected, the phone still shows its own feed with those overlays and displays a notice. The overlay sync uses the paired WebRTC connection; the preview reports when host state is unavailable.

### Live TDTV comments

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for the web app and apply the Supabase migrations, including `20261220110000_tdtv_live_comments.sql`. Comments are scoped to the unique broadcast record, not its reusable channel, and are publicly readable only while that broadcast is live. Signed-in viewers post through a validating database function; row-level security prevents direct writes, and live delivery uses Postgres Changes. Do not put a service-role key in the web app.

Ending, cancelling, or taking a broadcast off air deletes its comments. If the heartbeat expires, comments immediately become inaccessible and are deleted when the broadcast resumes or changes state; a stopped server with no subsequent state change cannot run cleanup by itself. Completing a tournament also closes and clears its broadcast's comments. Applying the live-comments migration clears existing comment rooms because old channel-keyed comments cannot be reliably attributed to a tournament.

Director portal builds cache the application shell for offline reopening after the director has signed in and the shell has installed. New tournaments and edits are retained locally while offline and retried after reconnecting. The shared copy uses revision checks; if another device changed it, synchronization pauses for that tournament until the director chooses the device or shared copy. Keep browser data until pending changes are synchronized. Offline access uses a previously verified local session and cannot confirm account suspension or tier changes until reconnection; shared writes are always authorized by the server.

### TDTV lobby and completed tournaments

Apply migrations through `20261221030000_tdtv_completed_end_screen.sql` and deploy the admin and TDTV viewer builds together. Once a completed tournament synchronizes to Supabase, its broadcast ends and leaves the public guide. Viewers still on that channel see the stream-ended animation; an interrupted feed or an ended broadcast for an unfinished tournament does not show it. Offline completions take effect for public viewers after synchronization.

Channel 00 remains live in the guide. Platform administrators can edit, add, remove, and reorder its rotating messages under **Channel 00 Lobby** in the admin console. Changes are shared across viewers, who refresh the messages within 30 seconds; at least one slide is required. If the shared configuration cannot be loaded, the viewer reports the problem and uses its default lobby messages.

### Player dashboard

Apply migrations through `20261221040000_player_dashboard.sql` and deploy the player portal build. The player portal opens the dashboard after sign-in, with email and password settings, up to 50 recently watched streams, and tournaments whose player entries are linked to that verified account. Entries appear after the director's tournament and roster synchronize; anonymous or unlinked entries are not automatically matched. Stream history starts being recorded after the migration, while a signed-in user is actually watching live video, and can be cleared from the dashboard. Ended streams are listed but are not recordings or replays.

Browser sign-in sessions are separate on `players.watchtdtv.com` and `watchtdtv.com`. Watch using the player portal's **Watch TDTV** link, or sign in separately on the viewer site, to associate viewing with the same account. Email changes require completing Supabase's email confirmation flow; configure the player portal URL in the Supabase Auth redirect allowlist.

### Tournament of Champions

The director dashboard links to ToC seasons. An authenticated director can create seasons with start and end dates, required appearances, required podium finishes, a top-place cutoff, and either an AND or OR qualification rule. Season settings require an online Supabase connection and the `20261219120000_toc_seasons.sql` migration. Enroll a tournament when creating it and set its event date within the season.

Only completed, enrolled tournaments dated within the season count. Link entrants to their universal player IDs before generating their bracket; unlinked entrants are excluded from standings. Existing universal player profile lookup is stored in the browser, so creating or linking profiles on a different device requires that profile to be available there. After completion, confirm the ordered top placements on the ToC page, including any unlinked players. Until enough places are confirmed for the current cutoff, podium counts remain pending. Tournament enrollment and placements synchronize with the tournament snapshot; resolve any tournament synchronization conflicts before relying on cross-device results.

### Late entrants

On the roster, select an available opening-round BYE to add a late entrant after generating the bracket. BYEs are unavailable when an affected downstream match has started or completed. Existing results remain unchanged, normal entry and green fees are included in the recalculated prize pool, and the addition is rejected if the current payout cutoff becomes invalid. New single-elimination-style brackets are seeded into a power-of-two field so all opening BYEs can be used; previously generated brackets keep their existing structure. Legacy double-elimination brackets without dependency information cannot safely accept late entrants.

### TDTV broadcast handoff

Apply migrations through `20261219140000_tdtv_broadcast_handoff.sql` and deploy the director and TDTV viewer builds together. Going live replaces the signed-in director's existing broadcast on the channel; another director's broadcast remains protected. Viewer connections switch to the new relay session when the directory updates.

The handoff migration disables the older channel-only host RPCs so an old feed cannot control its replacement. Existing director and viewer browser tabs need to reload the updated app; older clients cannot host or view the new session.

Phone cameras retry unexpected connection losses while the camera session remains active. Keep the sender open, allow camera access, and keep the director's broadcast live; reconnecting may take time when signaling or the network is unavailable. Denied permissions, a closed app or browser tab, or an intentional stop require manual action. The relay retains its viewer connections during a temporary camera interruption and resumes the feed when the camera reconnects.

Apply `20261223010000_tdtv_live_camera_availability.sql` before deploying the updated TDTV viewer. The schedule lists the Lobby and live broadcasts with recently reported camera presence; scheduled, inactive, disconnected, and completed tournaments are hidden. Camera presence expires after 90 seconds, and directory refresh can take up to 45 seconds. A connected camera does not guarantee uninterrupted viewer playback.

### Pro+ test account setup

For a privileged feature-testing account, create the user in the configured Supabase project using the Supabase Dashboard or another trusted admin-only tool. Do not add its password or a service-role key to this repository or any `VITE_` environment variable.

Set the user's `app_metadata` to `role: "TD"`, `tier: "PRO_PLUS"`, `status: "ACTIVE"`, and `verified: true`. Set `user_metadata.force_password_reset: true` to require a password change immediately after sign-in. The app accepts the account email in the sign-in form and blocks app navigation until the user chooses a new password. The email address by itself does not grant platform-admin access; that role must also be explicitly set in trusted `app_metadata` and match `VITE_PLATFORM_ADMIN_EMAIL`.

The tier in `app_metadata` is authoritative across devices. If it is omitted, a tier chosen in Account is cached per authenticated user in that browser and survives sign-out, sessions, and page reloads; it does not replace setting the trusted Supabase tier for a new browser/device.

Sign out remains available from the Account page (and from the required password-change screen).

**For other hosting (Vercel, Netlify, etc):**

Just upload the `dist/` folder. No backend configuration needed.

## Technology Stack

- **React 18** - UI framework
- **TypeScript** - Type-safe development
- **Vite** - Fast build tool
- **Zustand** - State management
- **React Router** - Navigation

## Browser Support

- Chrome/Edge 90+
- Firefox 88+
- Safari 14+
- Mobile browsers (iOS Safari, Chrome Mobile)

## Data Storage

All tournaments are stored in browser localStorage under key `tdiab_tournaments`.

**Export your data:**
```javascript
// In browser console
copy(localStorage.getItem('tdiab_tournaments'))
```

**Clear all data:**
```javascript
localStorage.removeItem('tdiab_tournaments');
location.reload();
```

## Future Extensions

This foundation supports adding:
- Backend API integration
- Cloud synchronization
- User accounts
- Live broadcast overlays (TDTV)
- Real-time collaboration
- Advanced analytics

The core tournament engine is 100% portable to Node.js/Express when needed.

## Performance

- Initial load: <1 second
- Build time: ~3 seconds
- Handles 100+ player tournaments smoothly
- Works offline with instant updates

## License

MIT - Use freely, modify as needed.

## Questions?

The code is well-structured and commented. Start with:
- `src/lib/tournament.ts` - Tournament business logic
- `src/store/tournamentStore.ts` - State management
- `src/pages/Tournament.tsx` - Main UI page

---

**Drop this folder in a repo and deploy. That's it.** 🚀
