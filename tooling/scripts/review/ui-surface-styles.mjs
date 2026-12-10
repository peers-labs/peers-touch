import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';
import { containedFile, filesUnder, readSource, reject } from './ui-surface-source.mjs';

const auditedStyles = new Map();
const styleLimit = 512;

export function verifySurfaceStyles(root, surfaces) {
  const prefixes = [...new Set(surfaces.flatMap(surface => surface.protectedClasses))];
  const protectedClasses = JSON.stringify(prefixes);
  for (const scanRoot of ['apps/desktop/src', 'apps/mobile/src', 'packages/prototypes']) {
    if (!fs.existsSync(path.join(root, scanRoot))) continue;
    for (const relative of filesUnder(root, scanRoot, { extension: '.css' })) {
      const full = containedFile(root, relative);
      const bytes = readSource(root, relative);
      const previous = auditedStyles.get(full);
      if (previous?.protectedClasses === protectedClasses && previous.bytes.equals(bytes)) {
        auditedStyles.delete(full);
        auditedStyles.set(full, previous);
        continue;
      }
      const css = postcss.parse(bytes.toString('utf8'), { from: relative });
      css.walkRules(rule => {
        if (rule.parent.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
        try {
          selectorParser(selectors => selectors.walk(node => {
            const values = node.type === 'class' ? [node.value]
              : node.type === 'attribute' && node.attribute.toLowerCase() === 'class'
                ? (node.value ?? '').split(/\s+/) : [];
            if (values.some(value => prefixes.some(prefix => value.includes(prefix)))) {
              reject('UI_SURFACE_LOCAL_STYLE', `${relative}: ${rule.selector}`);
            }
          // Inspect nonstandard != operators as = as well, including forgiving
          // :is() lists. Never discard a rule that has a valid protected branch.
          })).processSync(rule.selector.replace(/!=/g, '='));
        } catch (error) {
          if (error.code) throw error;
          reject('UI_SURFACE_CSS_INVALID', `${relative}: ${rule.selector}: ${error.message}`);
        }
      });
      // Cache only a successful parse/audit, never the overall admission verdict.
      auditedStyles.delete(full);
      auditedStyles.set(full, { bytes, protectedClasses });
      if (auditedStyles.size > styleLimit) auditedStyles.delete(auditedStyles.keys().next().value);
    }
  }
}
