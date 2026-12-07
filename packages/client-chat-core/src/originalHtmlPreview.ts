import DOMPurify from 'dompurify';
import { parseHTML } from 'linkedom';
import { generate, parse, walk, type CssNode } from 'css-tree';
import type { OriginalArtifactBundle, OriginalArtifactResourceBody } from './originalArtifact.js';

// Same isolated document boundary as Office preview. No original script runs,
// and neither a missing file nor an external URL can become a network request.
export const ORIGINAL_HTML_POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline' data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'";

function dataURL(bytes: Uint8Array, mime: string): string {
  let encoded = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    encoded += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return `data:${mime};base64,${btoa(encoded)}`;
}

/** Render only the already verified bundle; this function has no fetch or filesystem reader. */
export function originalHtmlPreview(
  body: string, bundle: OriginalArtifactBundle, resources: OriginalArtifactResourceBody[],
): string {
  const originals = new Map(resources.map(original => [original.resource!.path, original]));
  const cached = new Map<string, string>();
  const active = new Set<string>();
  let renderedBytes = 0;
  const resolve = (reference: string, from: string): string => {
    const url = new URL(reference, `https://artifact.invalid/${from}`);
    if (url.origin !== 'https://artifact.invalid') throw new Error('ARTIFACT_PREVIEW_EXTERNAL_RESOURCE');
    return decodeURIComponent(url.pathname.slice(1));
  };
  const referenceURL = (reference: string, from: string): string => {
    if (reference.startsWith('#') || reference.startsWith('data:')) return reference;
    const path = resolve(reference, from);
    const original = originals.get(path);
    if (!original?.resource) throw new Error(`ARTIFACT_PREVIEW_DEPENDENCY_UNAVAILABLE: ${path}`);
    let result = cached.get(path);
    if (!result) {
      if (active.has(path) || active.size >= 8) throw new Error('ARTIFACT_PREVIEW_RESOURCE_CYCLE');
      active.add(path);
      const { body: bytes, resource } = original;
      if (resource.mimeType === 'text/css') {
        result = dataURL(new TextEncoder().encode(rewriteCSS(new TextDecoder('utf-8', { fatal: true }).decode(bytes), path)), 'text/css');
      } else if (resource.mimeType === 'image/svg+xml') {
        result = dataURL(new TextEncoder().encode(rewriteHTML(new TextDecoder('utf-8', { fatal: true }).decode(bytes), path)), resource.mimeType);
      } else {
        result = dataURL(bytes, resource.mimeType);
      }
      active.delete(path);
      cached.set(path, result);
    }
    renderedBytes += result.length;
    if (renderedBytes > 32 * 1024 * 1024) throw new Error('ARTIFACT_PREVIEW_RESOURCE_LIMIT');
    const hash = new URL(reference, `https://artifact.invalid/${from}`).hash;
    return result + hash;
  };
  const rewriteCSS = (css: string, from: string, inline = false): string => {
    const ast = parse(css, {
      context: inline ? 'declarationList' : 'stylesheet',
      onParseError: () => { throw new Error('ARTIFACT_PREVIEW_CSS_INVALID'); },
    });
    walk(ast, (node: CssNode) => {
      if (node.type === 'Url') node.value = referenceURL(node.value, from);
      if (node.type === 'Atrule' && node.name.toLowerCase() === 'import' && node.prelude?.type === 'AtrulePrelude') {
        const first = node.prelude.children.first;
        if (first?.type === 'String') first.value = referenceURL(first.value, from);
      }
    });
    return generate(ast);
  };
  const rewriteHTML = (source: string, from: string): string => {
    // linkedom parses without browser resource loading.
    const { document } = parseHTML(source);
    document.querySelectorAll('script,iframe,object,embed,base,meta,form').forEach(node => node.remove());
    for (const node of document.querySelectorAll('*')) {
      if (node.localName === 'link') {
        if (node.getAttribute('rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) {
          const original = originals.get(resolve(node.getAttribute('href') ?? '', from));
          if (original?.resource?.mimeType !== 'text/css') throw new Error('ARTIFACT_PREVIEW_STYLESHEET_UNAVAILABLE');
          const style = document.createElement('style');
          style.textContent = rewriteCSS(new TextDecoder('utf-8', { fatal: true }).decode(original.body), original.resource.path);
          node.replaceWith(style);
        } else node.remove();
        continue;
      }
      if (node.localName === 'style') node.textContent = rewriteCSS(node.textContent ?? '', from);
      for (const attribute of Array.from(node.attributes)) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith('on') || ['srcdoc', 'action', 'formaction', 'integrity', 'crossorigin'].includes(name)) {
          node.removeAttribute(attribute.name);
        } else if (name === 'style') {
          node.setAttribute(attribute.name, rewriteCSS(attribute.value, from, true));
        } else if (['src', 'poster'].includes(name)
          || (['image', 'use'].includes(node.localName) && ['href', 'xlink:href'].includes(name))) {
          node.setAttribute(attribute.name, referenceURL(attribute.value, from));
        } else if (name === 'srcset') {
          node.setAttribute(attribute.name, attribute.value.split(',').map(candidate => {
            const [reference, ...descriptor] = candidate.trim().split(/\s+/);
            return `${referenceURL(reference, from)} ${descriptor.join(' ')}`.trim();
          }).join(', '));
        } else if (['href', 'xlink:href'].includes(name) && !attribute.value.startsWith('#')) {
          node.removeAttribute(attribute.name);
        }
      }
    }
    return DOMPurify.sanitize(document.toString(), {
      WHOLE_DOCUMENT: true, ADD_TAGS: ['style'], ADD_ATTR: ['srcset'],
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'base', 'meta'],
      FORBID_ATTR: ['action', 'formaction', 'srcdoc'],
    });
  };
  const rendered = rewriteHTML(body, bundle.entryPath);
  // The owning CSP is first in the frame, ahead of every captured style.
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${ORIGINAL_HTML_POLICY}">${rendered}`;
}
