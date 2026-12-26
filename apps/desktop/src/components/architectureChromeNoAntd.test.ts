// Source-contract: architecture chrome (shell frame, rail-adjacent columns,
// page roots, applet host chrome) is owned by peers-ui tokens and primitives.
// antd is allowed only inside feature panels awaiting migration; chrome files
// must not import antd or derive colors/geometry from antd theme tokens, which
// previously leaked a foreign material into the rail/column seam ("door frame").
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const desktopRoot = join(here, '..');

const chromeFiles = [
  'components/GlobalLayout.tsx',
  'components/AppSideNav.tsx',
  'components/PageHeader.tsx',
  'pages/ChatPage.tsx',
  'components/agent/workbench/AgentWorkbench.tsx',
  'components/agent/workbench/TopicRail.tsx',
  'applet/AppletContainerShell.tsx',
];

function shellFiles(): string[] {
  return readdirSync(join(desktopRoot, 'components/shell'))
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))
    .map((name) => `components/shell/${name}`);
}

function read(relativePath: string): string {
  return readFileSync(join(desktopRoot, relativePath), 'utf8');
}

describe('architecture chrome stays on peers-ui tokens', () => {
  const targets = [...chromeFiles, ...shellFiles()];

  it.each(targets)('%s does not import antd or read antd theme tokens', (relativePath) => {
    const source = read(relativePath);
    expect(source).not.toMatch(/from 'antd'/);
    expect(source).not.toMatch(/theme\.useToken/);
    expect(source).not.toMatch(/token\.color/);
  });

  it('paints the stage floor with the continuous L1 frame token', () => {
    const northstar = read('ui/northstar.css');
    const stageRule = northstar.match(/\.ds-stage\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(stageRule).toContain('background: var(--pt-frame)');
  });
});
