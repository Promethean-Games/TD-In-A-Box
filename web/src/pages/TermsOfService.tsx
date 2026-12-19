import { Link } from 'react-router-dom';
import './Legal.css';

export default function TermsOfService() {
  return (
    <div className="legal-page">
      <article className="legal-card">
        <p className="legal-kicker">Terms of Service</p>
        <h1>TD in a Box Terms of Service</h1>

        <p>
          These terms apply to TD in a Box, including its tournament management tools, director accounts,
          broadcast and public viewing features, and related services. By accessing or using TD in a Box, you
          agree to these terms. If you use the service for an organization or event, you confirm that you are
          authorized to accept these terms on its behalf.
        </p>

        <h2>1. The service</h2>
        <p>
          TD in a Box helps tournament directors set up events, manage player entries and brackets, assign
          matches and tables, record scores and results, track event standings and payouts, and publish
          tournament information for broadcasts and public viewing. Features may vary by plan, device,
          browser, or service availability. TD in a Box is an organizational tool; it does not run your event
          or make official decisions for you.
        </p>

        <h2>2. Accounts and access</h2>
        <p>
          Keep your account information accurate, protect your sign-in credentials, and promptly notify us
          through the service&apos;s support channel if you believe your account has been used without
          permission. You are responsible for activity performed through your account. Access to some
          director, broadcast, or subscription features may require an eligible account or plan.
        </p>

        <h2>3. Event information and responsibilities</h2>
        <p>
          You are responsible for information you and your staff enter, including event details, player
          names, brackets, match assignments, scores, results, standings, and payout information. Check
          entries and results before relying on or publishing them. Tournament directors remain responsible
          for event rules, eligibility, disputes, scheduling, prize or payout decisions, and compliance with
          applicable laws and venue requirements.
        </p>
        <p>
          Enter only information you are authorized to provide. If you submit information about players or
          other participants, you are responsible for giving any notices and obtaining any permissions
          required for the event and its publication.
        </p>

        <h2>4. Data and privacy</h2>
        <p>
          We do not sell personal data. We collect and use personal data only to the extent needed to provide,
          secure, support, and maintain the service. This may include account and sign-in information,
          subscription status when applicable, support requests, and service diagnostics. Tournament
          information you enter is used to operate event, standings, and broadcast features you choose to use.
        </p>
        <p>
          Some tournament information may be stored in your browser and some may synchronize with our
          service when connected. Information selected for a public broadcast or viewing page can be seen by
          viewers. See our <Link to="/privacy-policy">Privacy Policy</Link> for more detail about data handling.
        </p>

        <h2>5. Broadcasts and public content</h2>
        <p>
          You control whether to publish a broadcast and are responsible for the video, audio, overlays, names,
          and other material you provide. Public broadcasts and pages may be viewed, recorded, or shared by
          others. Do not publish private or sensitive information, or content you do not have permission to
          use. When using camera or microphone features, you are responsible for obtaining any permissions
          required from people being recorded and for following applicable recording and privacy laws.
        </p>
        <p>
          All broadcast content must be PG and appropriate for children. Prohibited content includes
          pornography or explicit sexual content, graphic violence, hate speech, harassment, threats, illegal
          activity, and promotion of self-harm or dangerous conduct. Do not use the service to infringe
          another person&apos;s rights or to mislead viewers about an event.
        </p>

        <h2>6. Acceptable use and enforcement</h2>
        <p>
          Do not use TD in a Box to break the law, interfere with the service, bypass access controls, access
          another person&apos;s account or data without permission, or distribute malicious or abusive
          material. We may investigate credible reports and restrict or suspend access to content or accounts
          when reasonably necessary to protect people, the service, or compliance with these terms or the law.
        </p>

        <h2>7. Subscriptions and payments</h2>
        <p>
          Paid features, prices, billing periods, and applicable payment terms are presented during purchase
          or in your account. Subscription access is subject to the plan shown there. Payment processing may
          be provided by a third-party payment provider under its own terms. Manage or cancel a subscription
          through the account or payment-provider controls made available to you.
        </p>

        <h2>8. Your content</h2>
        <p>
          You retain your rights to content and event information you provide. You give us permission to host,
          process, display, and transmit that material only as needed to provide the features you use, maintain
          the service, and enforce these terms. You confirm that you have the rights and permissions needed
          to provide that material and authorize this use.
        </p>

        <h2>9. Service availability and data backups</h2>
        <p>
          We may update features, perform maintenance, or temporarily limit access to protect or improve the
          service. We do not promise uninterrupted or error-free operation. Browser-local information may be
          lost if browser data or a device is cleared or fails, and synchronization may be delayed or
          unavailable. Keep independent copies of important event records and verify critical information
          before making event or payout decisions.
        </p>

        <h2>10. Third-party services</h2>
        <p>
          Some features rely on third-party services, such as hosting, authentication, payment, or streaming
          providers. Those services may be subject to their own terms and privacy policies. We are not
          responsible for services or content that we do not operate.
        </p>

        <h2>11. Intellectual property</h2>
        <p>
          TD in a Box and its software, branding, and service materials are owned by their respective rights
          holders and are protected by applicable laws. These terms give you permission to use the service
          for its intended purpose; they do not transfer ownership of the service or its materials to you.
        </p>

        <h2>12. Disclaimers and liability</h2>
        <p>
          To the extent permitted by law, TD in a Box is provided as available, without guarantees that it
          will meet every event requirement or that entered, calculated, synchronized, or broadcast information
          will always be accurate or uninterrupted. You are responsible for independently verifying important
          event, score, and payout information. Nothing in these terms excludes rights or remedies that
          cannot legally be excluded.
        </p>

        <h2>13. Changes and contact</h2>
        <p>
          We may revise these terms as the service changes. Updated terms will be posted on this page and
          apply from the time they are published, subject to any notice required by law. Questions about
          these terms can be sent through the official TD in a Box support channel.
        </p>
      </article>
    </div>
  );
}
