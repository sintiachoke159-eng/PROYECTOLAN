import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mapGisErrorToAuthCode,
  normalizeAuthorizedOrigin,
  normalizeGoogleOAuthClientId,
  validateIndependentClientSetup,
} from './googleIdentityClient.ts';

test('normalizeGoogleOAuthClientId accepts valid Google Web OAuth Client IDs and rejects invalid values', () => {
  assert.equal(
    normalizeGoogleOAuthClientId(' 1234567890-abc_def-123.apps.googleusercontent.com '),
    '1234567890-abc_def-123.apps.googleusercontent.com'
  );
  assert.equal(normalizeGoogleOAuthClientId(''), null);
  assert.equal(normalizeGoogleOAuthClientId(undefined), null);
  assert.equal(normalizeGoogleOAuthClientId('MY_CLIENT_ID'), null);
  assert.equal(normalizeGoogleOAuthClientId('not-a-valid-client.com'), null);
});

test('normalizeAuthorizedOrigin strips paths/trailing slashes and allows only https or localhost', () => {
  assert.equal(
    normalizeAuthorizedOrigin('https://ais-dev-example.us-east1.run.app/auth/callback/'),
    'https://ais-dev-example.us-east1.run.app'
  );
  assert.equal(normalizeAuthorizedOrigin('http://localhost:3000/'), 'http://localhost:3000');
  assert.equal(normalizeAuthorizedOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.equal(normalizeAuthorizedOrigin('http://example.com'), null);
  assert.equal(normalizeAuthorizedOrigin('not-a-url'), null);
});

test('validateIndependentClientSetup warns when client ID is set on non-HTTPS non-local origin', () => {
  const valid = validateIndependentClientSetup(
    '1234567890-abc_def.apps.googleusercontent.com',
    'https://ais-pre-example.us-east1.run.app/'
  );
  assert.equal(valid.configured, true);
  assert.equal(valid.isAllowedOriginScheme, true);
  assert.equal(valid.origin, 'https://ais-pre-example.us-east1.run.app');
  assert.equal(valid.warningEs, null);

  const insecure = validateIndependentClientSetup(
    '1234567890-abc_def.apps.googleusercontent.com',
    'http://insecure.example.com'
  );
  assert.equal(insecure.configured, true);
  assert.equal(insecure.isAllowedOriginScheme, false);
  assert.ok(insecure.warningEs);
});

test('mapGisErrorToAuthCode translates origin, client, and access errors clearly', () => {
  const originErr = mapGisErrorToAuthCode(
    'origin_mismatch',
    'https://ais-dev-example.us-east1.run.app/'
  );
  assert.equal(originErr.code, 'auth/unauthorized-domain');
  assert.match(originErr.message, /https:\/\/ais-dev-example\.us-east1\.run\.app/);

  assert.equal(
    mapGisErrorToAuthCode('redirect_uri_mismatch').code,
    'auth/unauthorized-domain'
  );
  assert.equal(mapGisErrorToAuthCode('invalid_client').code, 'auth/invalid-oauth-client');
  assert.equal(mapGisErrorToAuthCode('access_denied').code, 'auth/access-denied');
  assert.equal(mapGisErrorToAuthCode('popup_closed').code, 'auth/popup-closed-by-user');
  assert.equal(mapGisErrorToAuthCode('popup_failed_to_open').code, 'auth/popup-blocked');
  assert.equal(mapGisErrorToAuthCode('unexpected_error').code, 'auth/unknown');
});
