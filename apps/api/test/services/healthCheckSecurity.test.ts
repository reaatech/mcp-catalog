import { describe, expect, it } from 'vitest';
import { assertSafeUrl } from '../../src/services/healthCheck.js';

describe('health check URL security', () => {
  it.each([
    'http://127.0.0.1/health',
    'http://[::1]/health',
    'http://[::ffff:7f00:1]/health',
    'http://100.64.0.1/health',
    'http://169.254.169.254/latest/meta-data',
    'http://[fe90::1]/health',
    'http://[fd00::1]/health',
  ])('rejects non-public address %s', async (url) => {
    await expect(assertSafeUrl(url, false)).rejects.toThrow(/blocked address/);
  });

  it('accepts a public IP literal without a DNS lookup', async () => {
    await expect(assertSafeUrl('https://8.8.8.8/health', false)).resolves.toMatchObject({
      resolvedIp: '8.8.8.8',
      isIpLiteral: true,
      family: 4,
    });
  });

  it('rejects embedded credentials', async () => {
    await expect(assertSafeUrl('https://user:pass@8.8.8.8/health', false)).rejects.toThrow(
      /credentials/,
    );
  });
});
