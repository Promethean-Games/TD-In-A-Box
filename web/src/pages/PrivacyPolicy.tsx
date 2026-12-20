import './Legal.css';

export default function PrivacyPolicy() {
  return (
    <div className="legal-page">
      <div className="legal-card">
        <p className="legal-kicker">Privacy Policy</p>
        <h1>TDTV Privacy Policy</h1>

        <p>
          TDTV is a tournament management and live broadcasting product designed to help tournament
          directors create events, manage players, and stream tournament activity. This privacy policy explains
          how we handle data in the current architecture and what users should expect from the service.
        </p>

        <h2>Information We Handle</h2>
        <p>
          We do not sell personal data or collect it beyond what is needed to provide, secure, support, and
          maintain TDTV. This may include account and sign-in information, subscription status when
          applicable, support requests, and service diagnostics. Tournament directors may enter event details,
          player names, brackets, results, payouts, and venue information; we process this information to
          provide the tournament and broadcast features they choose to use.
        </p>
        <p>
          While a live broadcast is playing, we record a temporary viewing session and its broadcast. If you
          are signed in, the session is associated with your account so platform administrators can see who
          is watching. Broadcast owners see the total viewer count, not viewer identities.
        </p>

        <h2>How We Use Data</h2>
        <p>
          Tournament and player data is used to generate brackets, manage entrants, track match results, calculate
          payouts, support broadcast workflows, and provide operational tools for tournament directors. Account
          information is used to authenticate users, manage access and subscriptions, protect the service, and
          respond to support requests. We do not use personal data for unrelated advertising.
        </p>

        <h2>Local Storage and Browser Data</h2>
        <p>
          Tournament data may be retained locally in the browser for offline use. New director tournaments also
          synchronize to the shared service when connected; older browser-local records are not automatically imported.
          Unsynchronized changes remain on the device and may be lost if its browser data is cleared. Users should
          manage backups as needed, especially before deleting or resetting data.
        </p>

        <h2>Third-Party Services</h2>
        <p>
          Service providers may process information on our behalf when needed to host the product, authenticate
          accounts, synchronize tournament data, process subscriptions, or deliver support. Those providers may
          handle information under their own privacy policies and service terms. We do not sell personal data.
        </p>

        <h2>Retention</h2>
        <p>
          We retain operational data as long as it is needed to support the active event lifecycle, account access,
          subscription management, or legal obligations. Users may archive or export tournament backups to preserve
          records outside the app.
        </p>
        <p>
          Viewing sessions expire from current counts after 90 seconds without an update. Stale session records
          are removed when later viewer activity is reported after they are one day old.
        </p>

        <h2>Security</h2>
        <p>
          We aim to store event and account data with reasonable safeguards, but no internet-connected service can
          guarantee absolute security. Users should protect their devices, browser sessions, and exported backup files.
        </p>

        <h2>Contact</h2>
        <p>
          For privacy questions, contact the product team through the official support channel associated with the
          TDTV deployment or product owner.
        </p>
      </div>
    </div>
  );
}
