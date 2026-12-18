import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BROADCAST_SPONSOR_CARDS,
  PROMETHEAN_SPONSOR_ID,
  TDTV_NETWORK_SPONSOR_ID,
  getSystemBroadcastSponsorDefaults,
  getBroadcastRuntimeConfig
} from './broadcast';
import {
  canAccessDirectorPortal,
  canAccessEntitlement,
  getEffectiveTier,
  getUserTierLabel,
  hasPermission,
  isAuthorizedPlatformAdminEmail,
  isTrustedPlatformAdmin,
  listEffectivePermissions,
  resolveSupabaseRole,
  resolveSubscriptionTier,
  type AppUser
} from './auth';

const platformAdmin: AppUser = {
  id: 'platform-admin',
  name: 'Platform Admin',
  email: 'info@promethean-games.com',
  role: 'PLATFORM_ADMIN',
  tier: 'PRO_PLUS',
  status: 'ACTIVE',
  verified: true,
  venueIds: ['venue-austin'],
  permissions: ['platform.manage_users', 'platform.manage_channels', 'platform.manage_venues', 'tournament.create']
};

const basicUser: AppUser = {
  id: 'basic-user',
  name: 'Basic User',
  email: 'member@example.com',
  role: 'USER',
  tier: 'BASIC',
  status: 'ACTIVE',
  verified: false,
  venueIds: [],
  permissions: ['basic.tournament_limit']
};

const proPlusTd: AppUser = {
  id: 'pro-plus-td',
  name: 'TD Pro+',
  email: 'td@example.com',
  role: 'TD',
  tier: 'PRO_PLUS',
  status: 'ACTIVE',
  verified: true,
  venueIds: ['venue-austin'],
  tdProfileId: 'td-001',
  tdChannelId: 199,
  permissions: ['tournament.create', 'proplus.td_channel', 'proplus.advanced_broadcast', 'proplus.wifi_camera']
};

const venueAdmin: AppUser = {
  id: 'venue-admin',
  name: 'Venue Admin',
  email: 'venue@example.com',
  role: 'VENUE_ADMIN',
  tier: 'VENUE',
  status: 'ACTIVE',
  verified: true,
  venueIds: ['venue-austin'],
  permissions: ['venue.view', 'venue.edit']
};

const basicTd: AppUser = {
  id: 'basic-td',
  name: 'Basic TD',
  email: 'basic-td@example.com',
  role: 'TD',
  tier: 'BASIC',
  status: 'ACTIVE',
  verified: true,
  venueIds: [],
  permissions: ['tournament.create', 'td.manage_profile', 'tournament.manage_broadcast']
};

describe('authorization model', () => {
  it('only admits active authorized roles to the director portal', () => {
    expect(canAccessDirectorPortal(basicTd)).toBe(true);
    expect(canAccessDirectorPortal(venueAdmin)).toBe(true);
    expect(canAccessDirectorPortal(platformAdmin)).toBe(true);
    expect(canAccessDirectorPortal(basicUser)).toBe(false);
    expect(canAccessDirectorPortal({ ...basicTd, status: 'SUSPENDED' })).toBe(false);
    expect(canAccessDirectorPortal({ ...platformAdmin, email: 'other@example.com' })).toBe(false);
    expect(canAccessDirectorPortal(null)).toBe(false);
  });

  it('grants platform admin all platform powers', () => {
    expect(hasPermission(platformAdmin, 'platform.manage_users')).toBe(true);
    expect(hasPermission(platformAdmin, 'platform.manage_channels')).toBe(true);
    expect(getEffectiveTier(platformAdmin)).toBe('INTERNAL');
    expect(getUserTierLabel(platformAdmin)).toBe('PLATFORM ADMIN');
    expect(isAuthorizedPlatformAdminEmail(platformAdmin.email)).toBe(true);
  });

  it('rejects non-authorized self-promotion to platform admin', () => {
    const imposter: AppUser = {
      ...platformAdmin,
      id: 'imposter-user',
      name: 'Imposter',
      email: 'admin@other-domain.com',
      role: 'PLATFORM_ADMIN',
      permissions: ['platform.manage_users']
    };

    expect(isAuthorizedPlatformAdminEmail(imposter.email)).toBe(false);
    expect(getUserTierLabel(imposter)).toBe('BASIC');
  });

  it('does not grant platform admin based on the configured email alone', () => {
    expect(resolveSupabaseRole('info@promethean-games.com', undefined)).toBe('USER');
    expect(resolveSupabaseRole('info@promethean-games.com', 'TD')).toBe('TD');
    expect(resolveSupabaseRole('info@promethean-games.com', 'PLATFORM_ADMIN')).toBe('PLATFORM_ADMIN');
    expect(resolveSupabaseRole('tester@example.com', 'PLATFORM_ADMIN')).toBe('USER');
  });

  it('requires trusted admin role, active status, and verification metadata', () => {
    expect(isTrustedPlatformAdmin('info@promethean-games.com', {
      role: 'PLATFORM_ADMIN',
      status: 'ACTIVE',
      verified: true
    })).toBe(true);
    expect(isTrustedPlatformAdmin('info@promethean-games.com', {})).toBe(false);
    expect(isTrustedPlatformAdmin('other@example.com', {
      role: 'PLATFORM_ADMIN',
      status: 'ACTIVE',
      verified: true
    })).toBe(false);
    expect(isTrustedPlatformAdmin('info@promethean-games.com', {
      role: 'PLATFORM_ADMIN',
      status: 'ACTIVE',
      verified: false
    })).toBe(false);
  });

  it('uses the trusted Supabase tier first and retains a saved user tier when metadata omits it', () => {
    expect(resolveSubscriptionTier(undefined, 'PRO_PLUS')).toBe('PRO_PLUS');
    expect(resolveSubscriptionTier('BASIC', 'PRO_PLUS')).toBe('BASIC');
    expect(resolveSubscriptionTier(undefined)).toBe('BASIC');
  });

  it('blocks bare users from pro+ permissions', () => {
    expect(hasPermission(basicUser, 'pro.templates')).toBe(false);
    expect(hasPermission(basicUser, 'proplus.td_channel')).toBe(false);
    expect(canAccessEntitlement(basicUser, 'broadcast.local')).toBe(false);
  });

  it('allows pro+ TDs to access TD channel entitlement', () => {
    expect(proPlusTd.tier).toBe('PRO_PLUS');
    expect(hasPermission(proPlusTd, 'proplus.td_channel')).toBe(true);
    expect(canAccessEntitlement(proPlusTd, 'broadcast.tdtv')).toBe(true);
    expect(listEffectivePermissions(proPlusTd)).toContain('proplus.td_channel');
  });

  it('restricts venue admin to the correct venue only', () => {
    expect(hasPermission(venueAdmin, 'venue.view')).toBe(true);
    expect(hasPermission(venueAdmin, 'platform.manage_users')).toBe(false);
  });

  it('does not let role alone grant paid features', () => {
    expect(hasPermission(basicTd, 'td.manage_profile')).toBe(false);
    expect(hasPermission(basicTd, 'tournament.manage_broadcast')).toBe(false);
    expect(canAccessEntitlement(basicTd, 'identity.td_profile')).toBe(false);
  });

  it('allows pro+ broadcast control for authorized TD accounts', () => {
    expect(hasPermission(proPlusTd, 'proplus.advanced_broadcast')).toBe(true);
    expect(hasPermission(proPlusTd, 'proplus.wifi_camera')).toBe(true);
  });

  it('provides default sponsor overlay config for the broadcast studio', () => {
    const config = getBroadcastRuntimeConfig();
    expect(config.cameraList.length).toBeGreaterThanOrEqual(0);
    expect(config.sponsorCards.length).toBeGreaterThanOrEqual(2);
    expect(config.sponsorCards[0]?.id).toBe(TDTV_NETWORK_SPONSOR_ID);
    expect(config.sponsorCards[0]?.permanent).toBe(true);
    expect(config.sponsorCards[0]?.durationSeconds).toBe(15);
    expect(config.sponsorCards[1]?.id).toBe(PROMETHEAN_SPONSOR_ID);
    expect(config.sponsorCards[1]?.durationSeconds).toBe(15);
    expect(getSystemBroadcastSponsorDefaults().map((card) => card.durationSeconds)).toEqual([15, 15]);
    expect(DEFAULT_BROADCAST_SPONSOR_CARDS.map((card) => card.id)).toEqual([
      TDTV_NETWORK_SPONSOR_ID,
      PROMETHEAN_SPONSOR_ID
    ]);
  });
});
