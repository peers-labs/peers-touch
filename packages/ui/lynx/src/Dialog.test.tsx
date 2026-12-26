import { describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog';

function findHandlers(node: unknown, key: 'bindtap' | 'onClick', acc: Array<() => void> = []): Array<() => void> {
  if (!node || typeof node !== 'object') return acc;
  const record = node as { props?: Record<string, unknown> };
  if (record.props && typeof record.props[key] === 'function') {
    acc.push(record.props[key] as () => void);
  }
  const children = record.props?.children;
  if (Array.isArray(children)) {
    children.forEach((child) => findHandlers(child, key, acc));
  } else if (children) {
    findHandlers(children, key, acc);
  }
  return acc;
}

function collectNodes(node: unknown, acc: Array<{ type: unknown; text: string }> = []): Array<{ type: unknown; text: string }> {
  if (!node || typeof node !== 'object') return acc;
  const record = node as { type?: unknown; props?: { children?: unknown } };
  if (typeof record.type === 'string') {
    let text = '';
    const walkText = (value: unknown) => {
      if (typeof value === 'string') text += value;
      if (Array.isArray(value)) value.forEach(walkText);
    };
    walkText(record.props?.children);
    acc.push({ type: record.type, text });
  }
  const children = record.props?.children;
  if (Array.isArray(children)) {
    children.forEach((child) => collectNodes(child, acc));
  } else if (children && typeof children === 'object') {
    collectNodes(children, acc);
  }
  return acc;
}

describe('lynx Dialog', () => {
  it('renders nothing while closed', () => {
    expect(Dialog({ open: false, onClose: () => {}, title: 'T', children: null })).toBeNull();
  });

  it('renders title/subtitle when open and closes via backdrop or header button', () => {
    const onClose = vi.fn();
    const element = Dialog({ open: true, onClose, title: 'Configure', subtitle: 'Ollama', children: null });
    const serialized = JSON.stringify(element);
    expect(serialized).toContain('Configure');
    expect(serialized).toContain('Ollama');

    const taps = findHandlers(element, 'bindtap');
    const clicks = findHandlers(element, 'onClick');
    expect(taps.length).toBeGreaterThanOrEqual(1);
    expect(clicks.length).toBeGreaterThanOrEqual(1);
    taps.forEach((handler) => handler());
    clicks.forEach((handler) => handler());
    expect(onClose).toHaveBeenCalled();
  });

  it('applies a fixed panel height while keeping the 90vh cap', () => {
    const element = Dialog({ open: true, onClose: () => {}, title: 'T', height: '680px', children: null });
    const serialized = JSON.stringify(element);
    expect(serialized).toContain('680px');
    expect(serialized).toContain('90vh');
  });

  it('keeps headerExtra above the scrolling body and footer below it', () => {
    const element = Dialog({
      open: true,
      onClose: () => {},
      title: 'T',
      height: '680px',
      headerExtra: 'Tabs',
      footer: 'Save',
      children: 'Body',
    });
    const nodes = collectNodes(element);
    const scrollIndex = nodes.findIndex((node) => node.type === 'scroll-view');
    const tabIndex = nodes.findIndex((node) => node.text.includes('Tabs'));
    const bodyIndex = nodes.findIndex((node) => node.text.includes('Body'));
    const footerIndex = nodes.findIndex((node) => node.text.includes('Save'));
    expect(scrollIndex).toBeGreaterThanOrEqual(0);
    expect(tabIndex).toBeLessThan(scrollIndex);
    expect(bodyIndex).toBeGreaterThan(scrollIndex);
    expect(footerIndex).toBeGreaterThan(scrollIndex);
  });

  it('leaves height unset by default so content-sized dialogs keep their old behavior', () => {
    const element = Dialog({ open: true, onClose: () => {}, title: 'T', children: null });
    const styleMatch = JSON.stringify(element).match(/"height":"([^"]+)"/);
    expect(styleMatch).toBeNull();
  });
});
