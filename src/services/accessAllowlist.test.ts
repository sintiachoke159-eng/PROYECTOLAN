import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_EMAILS,
  ALLOWED_EMAILS,
  isAdminEmail,
  isAllowedEmail,
} from './accessAllowlist.ts';

test('allowlist contains all 15 unique authorized emails', () => {
  assert.equal(ALLOWED_EMAILS.length, 15);
  assert.equal(new Set(ALLOWED_EMAILS).size, 15);
  const expected = [
    'you222029@gmail.com',
    'rusoakino@gmail.com',
    'beivicruz159@gmail.com',
    'yanep721@gmail.com',
    'gugup4087@gmail.com',
    'psusu159@gmail.com',
    'sensigamer158@gmail.com',
    'yakelin15963@gmail.com',
    'yulisaaveizaga@gmail.com',
    'fonsifc258@gmail.com',
    'lilianafc258@gmail.com',
    'rrrayan369@gmail.com',
    'ruislino159@gmail.com',
    'sintiachoke159@gmail.com',
    'hanelinguzma147@gmail.com',
  ];
  for (const email of expected) {
    assert.equal(isAllowedEmail(email), true, `Expected ${email} to be allowed`);
    assert.equal(isAllowedEmail(`  ${email.toUpperCase()}  `), true, `Case-insensitive check failed for ${email}`);
  }
});

test('allowlist rejects unauthorized and empty emails', () => {
  assert.equal(isAllowedEmail(''), false);
  assert.equal(isAllowedEmail(null), false);
  assert.equal(isAllowedEmail(undefined), false);
  assert.equal(isAllowedEmail('intruso@gmail.com'), false);
  assert.equal(isAllowedEmail('yanep721@outlook.com'), false);
});

test('admin helper authorizes only configured admin accounts and both are in allowlist', () => {
  assert.equal(ADMIN_EMAILS.length, 2);
  for (const admin of ADMIN_EMAILS) {
    assert.equal(isAdminEmail(admin), true);
    assert.equal(isAllowedEmail(admin), true);
  }
  assert.equal(isAdminEmail('you222029@gmail.com'), false);
  assert.equal(isAdminEmail('intruso@gmail.com'), false);
});
