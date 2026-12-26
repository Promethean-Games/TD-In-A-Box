import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  canAccessEntitlement,
  getCurrentUser,
  getEffectiveTier,
  getUserRoleLabel,
  getUserTierLabel,
  hasInternalAccess,
  getAuthenticatedAppUser,
  signOutCurrentUser,
  updateCurrentUserProfile
} from '@/lib/auth';
import {
  formatChannelOptionLabel,
  getAllowedBroadcastChannelsForUser,
  getAvailableVenueChannelNumbers,
  getVenueChannelAnalytics,
  getVenueChannelChangeRequests,
  getVenueChannelSettingsForUser,
  submitVenueChannelChangeRequest,
  updateVenueChannelSettings
} from '@/lib/channel';
import { loadBillingPricing, openBilling, reconcileBilling, type BillingPricing } from '@/lib/billing';
import PlanComparison from '@/components/PlanComparison';
import TdLogoManager from '@/components/TdLogoManager';
import { trackConversion, type ConversionFeature, type ConversionPage } from '@/lib/conversionAnalytics';
import './AccountPage.css';

export default function AccountPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const user = getCurrentUser();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [billingBusy, setBillingBusy] = useState(false);
  const [pricing, setPricing] = useState<BillingPricing | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [, setRefreshKey] = useState(0);
  const [profileNameDraft, setProfileNameDraft] = useState(user.name);
  const [profileEmailDraft, setProfileEmailDraft] = useState(user.email);
  const isPlatformAdmin = user.role === 'PLATFORM_ADMIN';
  const isVenueAccount = canAccessEntitlement(user, 'venue.administration') || hasInternalAccess(user);
  const currentSection = searchParams.get('section') === 'billing' ? 'billing' : 'profile';
  const billingOffer = searchParams.get('offer');
  const showBroadcastOffer = currentSection === 'billing' && billingOffer === 'broadcast' && !isPlatformAdmin;
  const effectiveTier = getEffectiveTier(user);
  const originParam = searchParams.get('origin');
  const featureParam = searchParams.get('feature');
  const origin: ConversionPage = originParam === 'dashboard' || originParam === 'tournament' || originParam === 'navigation' ? originParam : 'account';
  const feature: ConversionFeature = featureParam === 'instant_replay' || featureParam === 'broadcast'
    || featureParam === 'branding' || featureParam === 'sponsors' || featureParam === 'multi_camera'
    || featureParam === 'templates' || featureParam === 'formats' ? featureParam : 'pricing';
  const primaryVenueId = user.venueIds[0] ?? null;
  const venueChannelOptions = getAllowedBroadcastChannelsForUser(user).filter((channel) => channel.type === 'VENUE');
  const venueChannelSettings = isVenueAccount ? getVenueChannelSettingsForUser(user) : null;
  const [selectedVenueChannelId, setSelectedVenueChannelId] = useState(venueChannelSettings?.channelId ?? '');
  const [channelNameDraft, setChannelNameDraft] = useState(venueChannelSettings?.channelName ?? '');
  const currentSelectedVenueChannel =
    venueChannelOptions.find((channel) => channel.id === selectedVenueChannelId) ?? venueChannelOptions[0] ?? null;
  const availableVenueNumbers = getAvailableVenueChannelNumbers(currentSelectedVenueChannel?.number ?? null);
  const [requestedVenueChannelNumber, setRequestedVenueChannelNumber] = useState<number>(
    currentSelectedVenueChannel?.number ?? availableVenueNumbers[0] ?? 1
  );
  const [requestedVenueChannelName, setRequestedVenueChannelName] = useState(venueChannelSettings?.channelName ?? '');
  const venueAnalytics = (() => {
    if (!primaryVenueId || !currentSelectedVenueChannel) return null;
    return getVenueChannelAnalytics(primaryVenueId, currentSelectedVenueChannel.number);
  })();
  const venueRequests = (() => {
    if (!primaryVenueId) return [];
    return getVenueChannelChangeRequests().filter((request) => request.venueId === primaryVenueId);
  })();

  useEffect(() => {
    setSelectedVenueChannelId(venueChannelSettings?.channelId ?? venueChannelOptions[0]?.id ?? '');
    setChannelNameDraft(venueChannelSettings?.channelName ?? venueChannelOptions[0]?.entityName ?? '');
    setRequestedVenueChannelName(venueChannelSettings?.channelName ?? venueChannelOptions[0]?.entityName ?? '');
  }, [venueChannelSettings?.channelId, venueChannelSettings?.channelName, venueChannelOptions]);

  useEffect(() => {
    setRequestedVenueChannelNumber(currentSelectedVenueChannel?.number ?? availableVenueNumbers[0] ?? 1);
  }, [currentSelectedVenueChannel?.number, availableVenueNumbers]);

  useEffect(() => {
    setProfileNameDraft(user.name);
    setProfileEmailDraft(user.email);
  }, [user.name, user.email]);

  useEffect(() => {
    if (currentSection !== 'billing' || isPlatformAdmin) return;
    trackConversion('pricing_page_viewed', origin, feature);
    let active = true;
    setPricing(null);
    setPricingError(null);
    void loadBillingPricing().then((result) => { if (active) setPricing(result); })
      .catch((loadError: unknown) => {
        if (active) setPricingError(loadError instanceof Error ? loadError.message : 'Verified pricing is unavailable.');
      });
    return () => { active = false; };
  }, [currentSection, isPlatformAdmin, origin, feature]);

  useEffect(() => {
    if (searchParams.get('checkout') !== 'success') return;
    let active = true;
    setBillingBusy(true);
    void reconcileBilling().then(() => getAuthenticatedAppUser()).then(() => {
      if (active) {
        setNotice('Billing status refreshed. Your plan reflects the verified subscription.');
        setRefreshKey((value) => value + 1);
      }
    }).catch((billingError: unknown) => {
      if (active) setError(billingError instanceof Error ? billingError.message : 'Unable to refresh billing status.');
    }).finally(() => { if (active) setBillingBusy(false); });
    return () => { active = false; };
  }, [searchParams]);

  const handleBilling = async (tier?: 'PRO_PLUS' | 'VENUE') => {
    setBillingBusy(true);
    setError(null);
    try {
      const offer = pricing?.offers.find((entry) => entry.tier === tier);
      if (tier && (!pricing?.checkoutEnabled || !offer)) throw new Error('Verified checkout pricing is unavailable.');
      if (tier) trackConversion('upgrade_button_clicked', origin, feature);
      await openBilling(tier ? 'create-checkout-session' : 'create-customer-portal-session', offer, { page: origin, feature });
    } catch (billingError) {
      setError(billingError instanceof Error ? billingError.message : 'Billing is unavailable.');
      setBillingBusy(false);
    }
  };

  const handleSignOut = async () => {
    setError(null);
    setNotice(null);

    try {
      await signOutCurrentUser();
      navigate('/login');
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'Unable to sign out.');
    }
  };

  const handleSaveVenueChannel = () => {
    if (!isVenueAccount) return;
    setError(null);
    setNotice(null);
    const updated = updateVenueChannelSettings(user, {
      channelId: selectedVenueChannelId,
      channelName: channelNameDraft
    });
    if (!updated) {
      setError('Unable to save venue channel settings.');
      return;
    }
    setNotice('Venue channel settings saved.');
    setRefreshKey((value) => value + 1);
  };

  const handleSubmitVenueChannelRequest = () => {
    if (!isVenueAccount) return;
    setError(null);
    setNotice(null);
    try {
      submitVenueChannelChangeRequest(user, requestedVenueChannelNumber, requestedVenueChannelName);
      setNotice('Channel change request sent to platform admin.');
      setRefreshKey((value) => value + 1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to submit request.');
    }
  };

  const handleSaveProfile = async () => {
    setError(null);
    setNotice(null);
    setSavingProfile(true);
    try {
      const updated = await updateCurrentUserProfile(profileNameDraft, profileEmailDraft);
      setProfileNameDraft(updated.name);
      setProfileEmailDraft(updated.email);
      setNotice(
        profileEmailDraft.trim() !== user.email.trim()
          ? 'Account profile saved. If your email changed, watch for a confirmation message from your auth provider.'
          : 'Account profile saved.'
      );
      setRefreshKey((value) => value + 1);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="account-page">
      <div className={`account-card ${showBroadcastOffer ? 'account-card--offer' : ''}`}>
        <header className="account-header">
          <h1>Account</h1>
          <span className={`account-badge ${isPlatformAdmin ? 'account-badge--admin' : ''}`}>{getUserTierLabel(user)}</span>
        </header>

        <div className="account-section-toggle" role="tablist" aria-label="Account sections">
          <button
            type="button"
            className={`account-section-tab ${currentSection === 'profile' ? 'active' : ''}`}
            onClick={() => setSearchParams({ section: 'profile' })}
          >
            Profile
          </button>
          <button
            type="button"
            className={`account-section-tab ${currentSection === 'billing' ? 'active' : ''}`}
            onClick={() => setSearchParams({ section: 'billing' })}
          >
            Plan & Billing
          </button>
        </div>

        {!showBroadcastOffer && (
          <div className="account-section">
            <div className="account-row">
              <div className="account-field">
                <label>Name</label>
                {currentSection === 'profile' ? (
                  <input
                    className="account-input"
                    type="text"
                    value={profileNameDraft}
                    onChange={(event) => setProfileNameDraft(event.target.value)}
                  />
                ) : (
                  <div className="value">{user.name}</div>
                )}
              </div>
              <div className="account-field">
                <label>Email</label>
                {currentSection === 'profile' ? (
                  <input
                    className="account-input"
                    type="email"
                    value={profileEmailDraft}
                    onChange={(event) => setProfileEmailDraft(event.target.value)}
                  />
                ) : (
                  <div className="value">{user.email}</div>
                )}
              </div>
            </div>

            {user.username && (
              <div className="account-row">
                <div className="account-field">
                  <label>TD username</label>
                  <div className="value">{user.username}</div>
                </div>
              </div>
            )}

            <div className="account-row">
              <div className="account-field">
                <label>Role</label>
                <div className="value">
                  {isPlatformAdmin ? (
                    <span className="admin-identity-pill" title="Platform Administrator — Full access to TDTV network management.">
                      <span aria-hidden="true">🔒</span>
                      PLATFORM ADMIN
                      <span aria-hidden="true">✓</span>
                    </span>
                  ) : (
                    getUserRoleLabel(user)
                  )}
                </div>
              </div>
              <div className="account-field">
                <label>Status</label>
                <div className="value">{user.status}</div>
              </div>
            </div>

            <div className="account-row">
              <div className="account-field">
                <label>Account ID</label>
                <div className="value">{user.id}</div>
              </div>
              <div className="account-field">
                <label>TDTV Channel</label>
                <div className="value">{user.tdChannelId ?? 'Not assigned'}</div>
              </div>
            </div>
          </div>
        )}

        {currentSection === 'profile' && (
          <div className="account-actions account-actions--inline account-actions--profile">
            <button type="button" className="primary-btn" onClick={handleSaveProfile} disabled={savingProfile}>
              {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        )}

        {currentSection === 'profile' && user.id !== 'guest-user' &&
          (user.role === 'TD' || (user.role === 'USER' && user.directorAccess) || user.role === 'VENUE_ADMIN' || isPlatformAdmin) && (
          <TdLogoManager ownerId={user.id} />
        )}

        {currentSection === 'billing' && (
          <div className="billing-section">
            {isPlatformAdmin ? (
              <div className="account-admin-entitlement">
                <h2>Platform Admin Access</h2>
                <p>
                  Platform Admin accounts carry universal entitlements across tournament, venue, channel, and broadcast workflows.
                </p>
                <div className="value">Effective feature tier: {effectiveTier === 'INTERNAL' ? 'INTERNAL' : effectiveTier.replace('_', '+')}</div>
              </div>
            ) : (
              <>
                <PlanComparison current={user.tier} busy={billingBusy} pricing={pricing} pricingError={pricingError}
                  onCheckout={(tier) => void handleBilling(tier)} onManage={() => void handleBilling()} />
              </>
            )}
          </div>
        )}

        {isVenueAccount && (
          <div className="venue-channel-section">
            <h2>Venue channel settings</h2>
            {venueChannelOptions.length === 0 ? (
              <p className="account-muted">No dedicated venue channels are assigned yet.</p>
            ) : (
              <>
                <div className="account-row">
                  <div className="account-field">
                    <label>Dedicated channel</label>
                    <select
                      className="account-select"
                      value={selectedVenueChannelId}
                      onChange={(event) => setSelectedVenueChannelId(event.target.value)}
                    >
                      {venueChannelOptions.map((channel) => (
                        <option key={channel.id} value={channel.id}>
                          {formatChannelOptionLabel(channel)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="account-field">
                    <label>Channel display name</label>
                    <input
                      className="account-input"
                      type="text"
                      value={channelNameDraft}
                      onChange={(event) => setChannelNameDraft(event.target.value)}
                    />
                  </div>
                </div>
                <div className="account-actions account-actions--inline">
                  <button type="button" className="primary-btn" onClick={handleSaveVenueChannel}>
                    Save channel settings
                  </button>
                </div>
              </>
            )}

            {venueAnalytics && (
              <div className="venue-metrics-grid">
                <article className="metric-chip">
                  <span>Current viewers</span>
                  <strong>{venueAnalytics.currentViewers}</strong>
                </article>
                <article className="metric-chip">
                  <span>Avg concurrent</span>
                  <strong>{venueAnalytics.avgConcurrentViewers}</strong>
                </article>
                <article className="metric-chip">
                  <span>Peak viewers</span>
                  <strong>{venueAnalytics.peakViewers}</strong>
                </article>
                <article className="metric-chip">
                  <span>30-day growth</span>
                  <strong>{venueAnalytics.growthLast30Days >= 0 ? '+' : ''}{venueAnalytics.growthLast30Days}%</strong>
                </article>
              </div>
            )}

            <div className="venue-request-panel">
              <h3>Request dedicated channel change</h3>
              <p className="account-muted">Requests are sent to platform admin for approval before routing changes are applied.</p>
              <div className="account-row">
                <div className="account-field">
                  <label>Requested venue channel (001-100)</label>
                  <select
                    className="account-select"
                    value={requestedVenueChannelNumber}
                    onChange={(event) => setRequestedVenueChannelNumber(Number(event.target.value))}
                  >
                    {availableVenueNumbers.map((number) => (
                      <option key={number} value={number}>
                        VENUE-{String(number).padStart(3, '0')}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="account-field">
                  <label>Requested channel name</label>
                  <input
                    className="account-input"
                    type="text"
                    value={requestedVenueChannelName}
                    onChange={(event) => setRequestedVenueChannelName(event.target.value)}
                  />
                </div>
              </div>
              <div className="account-actions account-actions--inline">
                <button type="button" className="secondary-btn" onClick={handleSubmitVenueChannelRequest}>
                  Submit request
                </button>
              </div>
              {venueRequests.length > 0 && (
                <div className="request-list">
                  {venueRequests.slice(0, 4).map((request) => (
                    <div className="request-row" key={request.id}>
                      <strong>VENUE-{String(request.requestedChannelNumber).padStart(3, '0')}</strong>
                      <span>{request.requestedChannelName}</span>
                      <em>{request.status}</em>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {notice && <p className="account-notice">{notice}</p>}
        {error && <p className="account-error">{error}</p>}

        <div className="account-actions">
          {isPlatformAdmin ? (
            <Link to="/admin" className="primary-btn account-link-button">
              Open Admin Console
            </Link>
          ) : (
            <button
              type="button"
              className="primary-btn"
              onClick={() => setSearchParams({ section: 'billing' })}
            >
              Manage Subscription
            </button>
          )}
          <button type="button" className="secondary-btn" onClick={handleSignOut}>
            Sign Out
          </button>
          <Link to="/" className="secondary-btn account-link-button">
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
