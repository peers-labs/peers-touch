import { describe, expect, it } from 'vitest';

import { isAllowedWebSpaUrl, isTrustedIntranetHost, parseAllowedWebSpaUrl } from './webSpaUrl';

describe('web-spa URL security boundary', () => {
  it('allows arbitrary https URLs', () => {
    expect(isAllowedWebSpaUrl('https://station.example.com/dashboard/#/ai')).toBe(true);
    expect(parseAllowedWebSpaUrl('https://station.example.com')?.protocol).toBe('https:');
  });

  it('allows http only for loopback and private intranet hosts', () => {
    for (const url of [
      'http://127.0.0.1:18080/dashboard/',
      'http://localhost:18080/',
      'http://10.0.0.7/',
      'http://192.168.1.20:8080/',
      'http://172.16.4.5/',
      'http://172.31.255.255/',
      'http://169.254.1.1/',
      'http://[::1]/',
      'http://station.local/dashboard/',
      'http://station.internal/',
    ]) {
      expect(isAllowedWebSpaUrl(url), `expected allowed: ${url}`).toBe(true);
    }
  });

  it('rejects http on public hosts', () => {
    for (const url of [
      'http://station.example.com/',
      'http://8.8.8.8/',
      'http://172.32.0.1/',
      'http://172.15.0.1/',
      'http://192.169.0.1/',
    ]) {
      expect(isAllowedWebSpaUrl(url), `expected rejected: ${url}`).toBe(false);
    }
  });

  it('rejects dangerous schemes and malformed input', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'not a url',
      '',
      '   ',
    ]) {
      expect(isAllowedWebSpaUrl(url), `expected rejected: ${url}`).toBe(false);
    }
  });

  it('rejects URLs carrying credentials', () => {
    expect(isAllowedWebSpaUrl('https://user:pass@station.example.com/')).toBe(false);
    expect(isAllowedWebSpaUrl('http://user@192.168.1.1/')).toBe(false);
  });

  it('classifies intranet hosts correctly', () => {
    expect(isTrustedIntranetHost('127.0.0.1')).toBe(true);
    expect(isTrustedIntranetHost('10.255.255.255')).toBe(true);
    expect(isTrustedIntranetHost('192.168.0.1')).toBe(true);
    expect(isTrustedIntranetHost('172.20.0.1')).toBe(true);
    expect(isTrustedIntranetHost('8.8.8.8')).toBe(false);
    expect(isTrustedIntranetHost('example.com')).toBe(false);
    expect(isTrustedIntranetHost('station.local')).toBe(true);
  });
});
