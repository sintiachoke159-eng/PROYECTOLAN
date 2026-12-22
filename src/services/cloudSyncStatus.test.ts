import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BASE_RETRY_DELAY_MS,
  classifyGoogleAuthError,
  computeRetryDelayMs,
  deriveCloudSyncIndicator,
  isRetryableSyncError,
  MAX_AUTO_RETRIES,
  MAX_RETRY_DELAY_MS,
  shouldProactivelyRefreshDriveToken,
} from './cloudSyncStatus.ts';

test('classifyGoogleAuthError flags 403 access_denied without misleading new-tab fallback', () => {
  const err = new Error('Firebase: Error (auth/access-denied). access_denied 403');
  const classified = classifyGoogleAuthError(err);
  assert.equal(classified.kind, 'access_denied');
  assert.equal(classified.canOpenNewTab, false);
  assert.equal(classified.shouldOfferBasicSignInFallback, true);
  assert.match(classified.messageEs, /glowing-loader-vdrm3/);
  assert.match(classified.messageEn, /Testing mode/);
});

test('classifyGoogleAuthError classifies origin_mismatch and invalid_client without new-tab fallback', () => {
  const originErr = classifyGoogleAuthError(new Error('origin_mismatch: Origen no autorizado'));
  assert.equal(originErr.kind, 'unauthorized_domain');
  assert.equal(originErr.canOpenNewTab, false);
  assert.equal(originErr.shouldOfferBasicSignInFallback, true);

  const clientErr = classifyGoogleAuthError({ code: 'auth/invalid-oauth-client' });
  assert.equal(clientErr.kind, 'unauthorized_domain');
  assert.equal(clientErr.canOpenNewTab, false);
});

test('classifyGoogleAuthError enables new-tab fallback only for popup/iframe restrictions', () => {
  const popupBlocked = classifyGoogleAuthError({ code: 'auth/popup-blocked' });
  assert.equal(popupBlocked.kind, 'popup_blocked');
  assert.equal(popupBlocked.canOpenNewTab, true);
  assert.equal(popupBlocked.shouldOfferBasicSignInFallback, false);

  const iframeBlocked = classifyGoogleAuthError({ code: 'auth/web-storage-unsupported' });
  assert.equal(iframeBlocked.kind, 'iframe_storage');
  assert.equal(iframeBlocked.canOpenNewTab, true);
});

test('isRetryableSyncError skips auth/permission errors and retries transient failures', () => {
  assert.equal(isRetryableSyncError({ code: 'permission-denied', message: 'Missing permissions' }), false);
  assert.equal(isRetryableSyncError({ status: 403, message: 'Forbidden' }), false);
  assert.equal(isRetryableSyncError({ status: 401, message: 'Unauthenticated' }), false);
  assert.equal(isRetryableSyncError(new Error('access_denied')), false);

  assert.equal(isRetryableSyncError({ code: 'unavailable', message: 'Service unavailable' }), true);
  assert.equal(isRetryableSyncError({ status: 429, message: 'Too many requests' }), true);
  assert.equal(isRetryableSyncError({ status: 503, message: 'Backend down' }), true);
  assert.equal(isRetryableSyncError(new TypeError('Failed to fetch')), true);
});

test('computeRetryDelayMs applies bounded exponential backoff', () => {
  assert.equal(computeRetryDelayMs(0), BASE_RETRY_DELAY_MS);
  assert.equal(computeRetryDelayMs(1), BASE_RETRY_DELAY_MS * 2);
  assert.equal(computeRetryDelayMs(2), BASE_RETRY_DELAY_MS * 4);
  assert.equal(computeRetryDelayMs(10), MAX_RETRY_DELAY_MS);
  assert.equal(computeRetryDelayMs(-2), BASE_RETRY_DELAY_MS);
});

test('shouldProactivelyRefreshDriveToken detects expiring or missing timestamps', () => {
  const now = 1_000_000;
  assert.equal(shouldProactivelyRefreshDriveToken(0, now), true);
  assert.equal(shouldProactivelyRefreshDriveToken(now + 60_000, now, 120_000), true);
  assert.equal(shouldProactivelyRefreshDriveToken(now + 300_000, now, 120_000), false);
});

test('deriveCloudSyncIndicator prioritizes offline, busy, retrying, expired, error, and synced states', () => {
  assert.equal(
    deriveCloudSyncIndicator({
      isOnline: false,
      isConnecting: true,
      isSyncing: true,
      syncStatus: 'syncing',
      retryCount: 1,
      driveConnected: true,
      tokenExpired: false,
      hasError: false,
    }).tone,
    'offline'
  );

  const retrying = deriveCloudSyncIndicator({
    isOnline: true,
    isConnecting: false,
    isSyncing: false,
    syncStatus: 'retrying',
    retryCount: 2,
    driveConnected: false,
    tokenExpired: false,
    hasError: false,
  });
  assert.equal(retrying.tone, 'retrying');
  assert.equal(retrying.labelEs, `Reintentando (2/${MAX_AUTO_RETRIES})...`);
  assert.equal(retrying.isBusy, true);

  assert.equal(
    deriveCloudSyncIndicator({
      isOnline: true,
      isConnecting: false,
      isSyncing: false,
      syncStatus: 'synced',
      retryCount: 0,
      driveConnected: true,
      tokenExpired: true,
      hasError: false,
    }).tone,
    'expired'
  );

  assert.equal(
    deriveCloudSyncIndicator({
      isOnline: true,
      isConnecting: false,
      isSyncing: false,
      syncStatus: 'synced',
      retryCount: 0,
      driveConnected: true,
      tokenExpired: false,
      hasError: false,
    }).tone,
    'synced'
  );
});
