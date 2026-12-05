import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { ProfileCoverSurface } from './ProfileCoverSurface';
import type { ProfileCoverSurfaceProps } from './ProfileCoverSurface';

let root: Root;
let container: HTMLDivElement;
let reduced = false;
const onUpload = vi.fn();
function render(props: Partial<ProfileCoverSurfaceProps> = {}) {
  act(() => root.render(<UIProvider><ProfileCoverSurface editLabel="Change cover"
    progressLabel="Upload progress 50%" onUpload={onUpload} {...props} /></UIProvider>));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: reduced, addEventListener() {}, removeEventListener() {},
  })));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  reduced = false;
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
describe('Profile cover state continuity', () => {
  it('keeps the same frame through empty, optimistic, commit and rollback', () => {
    const expectPassiveFrame = () => {
      const imageFrame = container.querySelector('.ptc-profile-cover-frame');
      expect(imageFrame).not.toBeNull();
      expect(imageFrame?.hasAttribute('role')).toBe(false);
      expect(imageFrame?.hasAttribute('tabindex')).toBe(false);
    };
    render();
    expectPassiveFrame();
    const frame = container.querySelector('.ptc-profile-cover-frame');
    expect(frame?.querySelector('[data-empty-profile-cover]')).not.toBeNull();
    render({ uploading: true, pendingUrl: '/local.png', progress: .5 });
    expectPassiveFrame();
    expect(container.querySelector('.ptc-profile-cover-frame')).toBe(frame);
    expect(frame?.querySelector('[data-empty-profile-cover]')).toBeNull();
    expect(frame?.querySelectorAll('img')).toHaveLength(2);
    expect(frame?.querySelector<HTMLImageElement>('img:last-of-type')?.style.clipPath).toBe('inset(50.00% 0 0 0)');
    render({ src: '/committed.png' });
    expectPassiveFrame();
    expect(container.querySelector('.ptc-profile-cover-frame')).toBe(frame);
    expect(frame?.querySelectorAll('img')).toHaveLength(1);
    render({ src: '/committed.png', uploading: true, pendingUrl: '/retry.png' });
    render({ src: '/committed.png' });
    expectPassiveFrame();
    expect(frame?.querySelector('img')?.getAttribute('src')).toBe('/committed.png');
    expect(container.querySelector('[role=status]')).toBeNull();
    render();
    expectPassiveFrame();
    expect(frame?.querySelector('[data-empty-profile-cover]')).not.toBeNull();
  });
  it('invokes the native upload intent once and suppresses editing during upload', () => {
    render();
    act(() => container.querySelector<HTMLButtonElement>('[data-pt-account-header-edit]')?.click());
    expect(onUpload).toHaveBeenCalledTimes(1);
    render({ uploading: true, pendingUrl: '/local.png' });
    expect(container.querySelector('[data-pt-account-header-edit]')).toBeNull();
    const status = container.querySelector('[role=status][aria-live=polite]');
    expect(status?.textContent).toBe('Upload progress 50%');
    expect(status?.closest('button')).toBeNull();
  });
  it('shows a crisp preview and determinate progress without animation', () => {
    reduced = true;
    render({ uploading: true, pendingUrl: '/local.png', progress: .5 });
    expect(container.querySelectorAll('.ptc-profile-cover-frame img')).toHaveLength(1);
    expect(container.querySelector<HTMLImageElement>('img')?.style.clipPath).toBe('');
    const progress = container.querySelector('[role=progressbar]');
    expect(progress?.getAttribute('aria-valuenow')).toBe('50');
    expect(progress?.closest('button')).toBeNull();
  });
});
