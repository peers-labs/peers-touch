import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
describe('Desktop auth source authority', () => {
  it('consumes the same public presentation as the prototype without local rendering', () => {
    const source = read('./LoginPage.tsx');
    expect(source).toContain("from '@peers-touch/ui-composite/auth'");
    expect(source).toContain('return <AuthSurface');
    expect(source).not.toMatch(/<div|<Card|className=|style=/);
    expect(read('../../index.css')).not.toMatch(/\.pt-auth-/);
  });
  it('keeps native geometry and identity completion outside the presentation', () => {
    const controller = read('./useLoginController.ts');
    expect(controller).toContain('await onFreshPasswordAuthenticated()');
    expect(controller).toContain('await onLoginWithOAuthBridge()');
    expect(controller).toContain('api.accountAuthorizePinRecovery');
    expect(controller).toContain('api.accountRelinkPin');
    expect(read('./useLoginSurface.ts')).not.toContain('window.confirm');
    expect(read('./useStationRegistry.ts')).not.toContain('window.confirm');
  });
});
