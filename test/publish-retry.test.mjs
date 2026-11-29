import test from 'node:test';
import assert from 'node:assert/strict';
import {DEPLOY_ATTEMPTS, isCloudflareRateLimit, rateLimitBackoffMs, redactSecrets} from '../publish.mjs';

test('10429 is the only rate-limit signal that backs off', () => {
  assert.equal(isCloudflareRateLimit('Error 10429: too many requests'), true);
  assert.equal(isCloudflareRateLimit('{"errors":[{"code":10429,"message":"Rate limited"}]}'), true);
  assert.equal(isCloudflareRateLimit('authentication failed'), false);
  assert.equal(isCloudflareRateLimit('code 104290'), false);
  assert.equal(isCloudflareRateLimit(''), false);
});

test('backoff grows and then stops', () => {
  assert.equal(rateLimitBackoffMs('rate limit 10429', 1), 20_000);
  assert.equal(rateLimitBackoffMs('10429', 2), 45_000);
  assert.equal(rateLimitBackoffMs('10429', 3), 90_000);
  assert.equal(rateLimitBackoffMs('10429', DEPLOY_ATTEMPTS), null);
  assert.equal(rateLimitBackoffMs('deploy failed', 1), null);
});

test('deploy errors do not keep credential text', () => {
  const raw = [
    'Authorization: Bearer super-secret-token',
    'CLOUDFLARE_API_TOKEN=super-secret-token',
    'api_token: super-secret-token',
    'normal deploy log',
  ].join('\n');
  const out = redactSecrets(raw);
  assert.equal(out.includes('super-secret-token'), false);
  assert.match(out, /normal deploy log/);
  assert.match(out, /\[redacted\]/);
});
