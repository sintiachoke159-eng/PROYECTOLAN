import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStorageSummary, formatStorageBytes } from './storageQuota';

test('computeStorageSummary calculates ok, warning, and critical levels accurately', () => {
  const ok = computeStorageSummary({
    usageBytes: 120 * 1024 * 1024,
    quotaBytes: 1024 * 1024 * 1024,
    persisted: true,
    supported: true,
  });
  assert.equal(ok.level, 'ok');
  assert.equal(ok.persisted, true);
  assert.equal(ok.percentUsed, 11.7);
  assert.equal(ok.availableBytes, 1024 * 1024 * 1024 - 120 * 1024 * 1024);

  const warning = computeStorageSummary({
    usageBytes: 800,
    quotaBytes: 1000,
    persisted: false,
    supported: true,
  });
  assert.equal(warning.level, 'warning');
  assert.equal(warning.percentUsed, 80);

  const critical = computeStorageSummary({
    usageBytes: 950,
    quotaBytes: 1000,
    persisted: false,
    supported: true,
  });
  assert.equal(critical.level, 'critical');
  assert.equal(critical.percentUsed, 95);
});

test('computeStorageSummary clamps invalid or unsupported inputs safely', () => {
  const unsupported = computeStorageSummary({
    usageBytes: -50,
    quotaBytes: 0,
    persisted: false,
    supported: false,
  });
  assert.equal(unsupported.usageBytes, 0);
  assert.equal(unsupported.quotaBytes, 0);
  assert.equal(unsupported.availableBytes, 0);
  assert.equal(unsupported.percentUsed, 0);
  assert.equal(unsupported.level, 'ok');
  assert.equal(unsupported.supported, false);

  const overflow = computeStorageSummary({
    usageBytes: 1500,
    quotaBytes: 1000,
    persisted: true,
    supported: true,
  });
  assert.equal(overflow.availableBytes, 0);
  assert.equal(overflow.percentUsed, 100);
  assert.equal(overflow.level, 'critical');
});

test('formatStorageBytes formats B, KB, MB, and GB cleanly', () => {
  assert.equal(formatStorageBytes(0), '0 B');
  assert.equal(formatStorageBytes(-10), '0 B');
  assert.equal(formatStorageBytes(512), '512 B');
  assert.equal(formatStorageBytes(2048), '2.0 KB');
  assert.equal(formatStorageBytes(50 * 1024), '50 KB');
  assert.equal(formatStorageBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatStorageBytes(250 * 1024 * 1024), '250 MB');
  assert.equal(formatStorageBytes(2.5 * 1024 * 1024 * 1024), '2.50 GB');
  assert.equal(formatStorageBytes(128 * 1024 * 1024 * 1024), '128 GB');
});
