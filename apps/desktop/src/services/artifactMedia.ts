export function isToolImageMime(mime: string | undefined): boolean {
  return mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp';
}

export function isArtifactMedia(mime: string | undefined): boolean {
  return isToolImageMime(mime) || mime === 'audio/wav';
}
