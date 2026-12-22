import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSPACE_SCOPES,
  DRIVE_FILE_SCOPE,
  DRIVE_METADATA_READONLY_SCOPE,
  CHAT_CONFIG_CONSOLE_URL,
  WORKSPACE_PROJECT_ID,
  buildRawMimeEmail,
  decodeBase64Url,
  encodeBase64Url,
  extractGmailBodyText,
  extractGoogleDocText,
  classifyWorkspaceHttpError,
  getGmailHeader,
  resolvePickerOrigin,
  isWorkspaceTab,
} from './workspaceConfig.ts';

test('WORKSPACE_SCOPES contains exact 35 unique accepted user scopes and no rejected admin/bot scopes', () => {
  const unique = new Set(WORKSPACE_SCOPES);
  assert.equal(WORKSPACE_SCOPES.length, 35);
  assert.equal(unique.size, 35);
  assert.ok(unique.has(DRIVE_FILE_SCOPE));
  assert.ok(unique.has(DRIVE_METADATA_READONLY_SCOPE));

  for (const scope of WORKSPACE_SCOPES) {
    assert.ok(!scope.includes('chat.app.'), `Forbidden chat.app scope found: ${scope}`);
    assert.ok(!scope.includes('chat.admin.'), `Forbidden chat.admin scope found: ${scope}`);
    assert.ok(!scope.includes('chat.import'), `Forbidden chat.import scope found: ${scope}`);
    assert.ok(!scope.includes('gmail.addons.'), `Forbidden gmail.addons scope found: ${scope}`);
  }
});

test('MIME encoding/decoding handles UTF-8 text and prevents CRLF header injection', () => {
  const sample = 'Hola DJ — mezcla lista';
  assert.equal(decodeBase64Url(encodeBase64Url(sample)), sample);

  const raw = buildRawMimeEmail({
    to: 'cliente@example.com\r\nBcc:evil@example.com',
    subject: 'Cotización Evento',
    body: 'Detalles de la sesión y sonido.',
  });
  const decoded = decodeBase64Url(raw);
  assert.ok(decoded.includes('To: cliente@example.com Bcc:evil@example.com'));
  assert.ok(!decoded.includes('\r\nBcc:'));
  assert.ok(decoded.includes('Subject: =?UTF-8?B?'));
});

test('extractGmailBodyText extracts nested plain text and strips HTML fallback', () => {
  const plain = extractGmailBodyText({
    mimeType: 'multipart/mixed',
    parts: [
      {
        mimeType: 'multipart/alternative',
        parts: [
          {
            mimeType: 'text/plain',
            body: { data: encodeBase64Url('Confirmado para el sábado.') },
          },
        ],
      },
    ],
  });
  assert.equal(plain, 'Confirmado para el sábado.');

  const htmlFallback = extractGmailBodyText({
    mimeType: 'text/html',
    body: { data: encodeBase64Url('<p>Hola <b>mundo</b></p><script>alert(1)</script>') },
  });
  assert.equal(htmlFallback, 'Hola mundo');

  assert.equal(
    getGmailHeader([{ name: 'From', value: 'dj@example.com' }], 'from'),
    'dj@example.com',
  );
});

test('extractGoogleDocText reads paragraphs and table rows', () => {
  const text = extractGoogleDocText({
    body: {
      content: [
        {
          paragraph: {
            elements: [{ textRun: { content: 'Contrato de evento\n' } }],
          },
        },
        {
          table: {
            tableRows: [
              {
                tableCells: [
                  { content: [{ paragraph: { elements: [{ textRun: { content: 'Hora' } }] } }] },
                  { content: [{ paragraph: { elements: [{ textRun: { content: '22:00' } }] } }] },
                ],
              },
            ],
          },
        },
      ],
    },
  });
  assert.equal(text, 'Contrato de evento\nHora | 22:00');
});

test('classifyWorkspaceHttpError detects 401 reauth and Chat 404 setup prerequisite', () => {
  const unauth = classifyWorkspaceHttpError('gmail', 401, 'Invalid Credentials');
  assert.equal(unauth.kind, 'unauthorized');
  assert.equal(unauth.requiresReauth, true);

  const chat404 = classifyWorkspaceHttpError('chat', 404, 'Google Chat app not found.');
  assert.equal(chat404.kind, 'chat_app_not_configured');
  assert.equal(chat404.isChatSetupIssue, true);
  assert.equal(chat404.consoleUrl, CHAT_CONFIG_CONSOLE_URL);
  assert.ok(CHAT_CONFIG_CONSOLE_URL.includes(WORKSPACE_PROJECT_ID));

  const docs404 = classifyWorkspaceHttpError('docs', 404, 'File not found');
  assert.equal(docs404.kind, 'not_found');
  assert.equal(docs404.isChatSetupIssue, false);

  const scope403 = classifyWorkspaceHttpError('calendar', 403, 'Request had insufficient authentication scopes.');
  assert.equal(scope403.requiresReauth, true);
});

test('resolvePickerOrigin prefers top-level ancestor origin and validates tabs', () => {
  assert.equal(
    resolvePickerOrigin(['https://inner.example', 'https://top.example'], 'https://fallback.example'),
    'https://top.example',
  );
  assert.equal(resolvePickerOrigin([], 'https://fallback.example'), 'https://fallback.example');
  assert.equal(isWorkspaceTab('gmail'), true);
  assert.equal(isWorkspaceTab('unknown'), false);
});
