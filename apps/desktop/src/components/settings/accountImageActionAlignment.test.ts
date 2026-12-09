// Source contracts follow the shared owners. The current design philosophy
// supersedes touch-always-visible avatars; settings-general and ProfileCover
// supersede flush covers and repeated empty-links copy. Picker actions,
// identity row geometry, quiet saving feedback and media boundaries remain.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./AccountTab.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../ui/northstar.css', import.meta.url), 'utf8');
const sharedRoot = new URL('../../../../../packages/ui/', import.meta.url);
const avatarSource = readFileSync(new URL('web/src/identity.tsx', sharedRoot), 'utf8');
const avatarCss = readFileSync(new URL('web/src/styles.css', sharedRoot), 'utf8');
const coverSource = readFileSync(new URL('composite/src/profile/ProfileCoverSurface.tsx', sharedRoot), 'utf8');
const coverCss = readFileSync(new URL('composite/src/profile/profile-cover.css', sharedRoot), 'utf8');
const profileSource = readFileSync(new URL('composite/src/account/PublicProfileSurface.tsx', sharedRoot), 'utf8');
const profileLabels = readFileSync(new URL('./PublicProfilePresentation.tsx', import.meta.url), 'utf8');
const coverHost = readFileSync(new URL('./HeaderCoverPresentation.tsx', import.meta.url), 'utf8');

function rule(selector: string, stylesheet = css): string {
  const stripped = stylesheet.replace(/\/\*[\s\S]*?\*\//g, '');
  const blockRe = /(?:^|\})([^{}]*)\{([^}]*)\}/gm;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(stripped))) {
    const selectors = match[1].split(',').map((part) => part.trim());
    if (selectors.includes(selector)) return match[2];
  }
  return '';
}

const codeSource = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const coverCodeSource = coverSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('account identity image actions (north-star corner FilePicker parity)', () => {
  it('triggers uploads through peers IconButtons with stable action ids', () => {
    expect(source).toMatch(/<IconButton[\s\S]*?actionId="account\.avatar-change"[\s\S]*?iconId="edit"/);
    expect(coverSource).toMatch(/<IconButton[\s\S]*?actionId="account\.header-change"[\s\S]*?iconId="edit"/);
    expect(source).toContain('data-pt-account-avatar-edit');
    expect(coverSource).toContain('data-pt-account-header-edit');
    expect(source).toContain('<HeaderCoverPresentation');
    expect(source).toContain('onUpload={handleUploadHeader}');
    expect(coverHost).toContain('<ProfileCoverSurface');
    expect(coverHost).toContain('onUpload={onUpload}');
  });

  it('keeps the image surfaces non-interactive (no role=button, no tabIndex)', () => {
    expect(codeSource).not.toContain('role="button"');
    expect(codeSource).not.toMatch(/sc-account-(avatar|banner)__surface[\s\S]{0,200}tabIndex/);
    expect(coverCodeSource).not.toContain('role="button"');
    expect(coverCodeSource).not.toMatch(/ptc-profile-cover-frame[^>]*tabIndex/);
  });

  it('keeps card placement and the equal-inset cover boundary in their original owners', () => {
    // The identity block must outrank the generic
    // .sc-settings-card > *:not(...) margin-block: 8px rule (0,3,0); otherwise
    // an 8px white strip opens between the card top and the cover image.
    const identity = rule('.sc-settings .sc-settings-card > .sk-identity');
    expect(identity).toContain('margin: 0 -8px');
    const frame = rule('.ptc-profile-cover-frame', coverCss);
    expect(frame).toContain('position: absolute');
    expect(frame).toContain('inset: 12px');
    expect(frame).toContain('overflow: hidden');
    expect(frame).toContain('border-radius: var(--pt-radius-lg)');
    const image = rule('.ptc-profile-cover-image', coverCss);
    expect(image).toContain('inset: 0');
    expect(image).toContain('width: 100%');
    expect(image).toContain('height: 100%');
    expect(coverSource).toContain('<EmptyProfileCover');
    expect(coverSource).toContain('<OptimisticImageLayer');
  });

  it('uses shared avatar disclosure for hover, keyboard and touch, retaining cover soft-rise', () => {
    expect(source).toContain('<AvatarEdit');
    const avatar = rule('.pt-avatar-edit-action', avatarCss);
    expect(avatar).toContain('position:absolute');
    expect(avatar).toContain('right:var(--pt-avatar-edit-inset)');
    expect(avatar).toContain('bottom:var(--pt-avatar-edit-inset)');
    expect(avatar).toContain('opacity:0');
    expect(avatar).toContain('pointer-events:none');
    // The shared AvatarEdit primitive evolved from an opacity-only transition
    // to a tokenized soft-rise with reduced-motion fallback; wave F must keep
    // the tokenized .pt-avatar-edit-action block in packages/ui/web/styles.css.
    expect(avatar).toContain('transform:translateY(var(--pt-avatar-edit-rise))');
    expect(avatar).toContain('transition:opacity var(--pt-avatar-edit-duration)');
    expect(avatar).toContain('transform var(--pt-avatar-edit-duration) var(--pt-avatar-edit-easing)');
    expect(avatarCss).toContain('.pt-avatar-edit:focus-within>.pt-avatar-edit-action');
    expect(avatarCss).toContain('.pt-avatar-edit:active>.pt-avatar-edit-action');
    expect(avatarCss).toContain('.pt-avatar-edit[data-busy=true]>.pt-avatar-edit-action');
    expect(avatarCss).toContain('@media(hover:hover){.pt-avatar-edit:hover>.pt-avatar-edit-action');
    expect(avatarSource).toContain("event.currentTarget.focus({preventScroll:true})");
    expect(avatarSource).toContain("['Enter',' '].includes(event.key)");
    const banner = rule('.ptc-profile-cover-action', coverCss);
    // North-star ProfileCover grammar pins the corner FilePicker 12px from
    // the cover image edges (profile-cover.css merged owner agrees).
    expect(banner).toContain('right: 12px');
    expect(banner).toContain('bottom: 12px');
    expect(banner).toContain('transform: translateY(4px)');
    expect(banner).toContain('transition: opacity .24s');
    expect(coverCss).toContain('.ptc-profile-cover:focus-within .ptc-profile-cover-action');
    expect(coverCss).toMatch(/@media \(hover: none\)[\s\S]*\.ptc-profile-cover-action/);
  });
});

describe('account identity fields (north-star .sk-identity-field parity)', () => {
  it('renders label span, monospace code value and a 13px quiet copy IconButton in one row', () => {
    expect(source).toContain('className="sk-identity-field"');
    expect(source).toContain('data-pt-account-identity={identityKey}');
    expect(source).toMatch(/<span>\{label\}<\/span>/);
    expect(source).toMatch(/<code>[\s\S]*?\{value \|\| '—'\}[\s\S]*?<\/code>/);
    expect(source).toContain('iconSize={13}');
    expect(source).toContain('emphasis="quiet"');
    // The bespoke value tile and Text wrappers are gone.
    expect(source).not.toContain('sc-account-identity-field');
    expect(source).not.toContain('style={{ fontSize: 12 }}');
    expect(source).not.toContain('style={{ fontSize: 13');
  });

  it('uses the prototype 11.5px muted label, 12px code and 26px icon tile', () => {
    expect(rule('.sk-identity-field > span')).toContain('font-size: 11.5px');
    expect(rule('.sk-identity-field code')).toContain('font-size: 12px');
    const icon = rule('.sk-identity-field .pt-icon-button');
    expect(icon).toContain('width: 26px');
    expect(icon).toContain('height: 26px');
  });

  it('class-drives quiet saving feedback and avoids repeated empty-links copy in the shared form', () => {
    expect(source).toContain('className="sc-account__saving"');
    expect(source).not.toContain('textAlign: \'right\'');
    expect(rule('.sc-account__saving')).toContain('text-align: right');
    expect(rule('.sc-account__saving')).toContain('font-size: 11px');
    expect(profileSource).toContain('className="ptc-public-profile__links-heading"');
    expect(profileSource).toContain('actionId="account-add-link"');
    expect(profileSource).not.toContain('sk-field-hint');
    expect(profileSource).not.toContain('noLinks');
    expect(profileSource).toContain('description={labels.regionDescription}');
    expect(profileSource).toContain('description={labels.timezoneDescription}');
    expect(profileLabels).toContain("t('provider.account.profile.regionOptional')");
    expect(profileLabels).toContain("t('provider.account.profile.timezoneOptional')");
  });
});
