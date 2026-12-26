/**
 * Lifecycle authority for Tauri child-webview surfaces that back URL-SPA
 * applets (e.g. the Station dashboard).
 *
 * A child webview is an OS-level view layered above the main webview. It does
 * not inherit the keep-alive frame's CSS `display:none`, so its visibility
 * cannot be decided inside the leaf component from intersection or styles.
 * The active-page lifecycle bridge (`notifyActiveAppletPage`) is the single
 * driver of the keep-alive hide/show axis; it commands this registry, and each
 * registered surface applies the command to its native webview.
 *
 * The registry owns the COMPLETE inventory of live native surfaces. There may
 * be more than one surface for a page id during dev StrictMode remounts, alias
 * transitions, or effect re-creation; a key-to-one-slot map would overwrite the
 * earlier entry and silently lose ownership of its OS view, leaving an orphan
 * that no later hide command reaches. Every registered entry is therefore
 * reconciled on each active-page change and removed only by its own disposer.
 *
 * This is framework-level lifecycle ownership, not a fallback: it is the owner
 * of the visible/hidden invariant for native surfaces.
 */
export interface NativeSurface {
  /** Show or hide the native surface. Implementations own the OS call. */
  setVisible(visible: boolean): void | Promise<void>;
}

interface SurfaceEntry {
  readonly id: string;
  readonly surface: NativeSurface;
}

const entries = new Set<SurfaceEntry>();
let activeSurfaceId: string | null = null;

/**
 * Register a native surface under its canonical applet page id
 * (`applet:<appletId>`). The current lifecycle authority is applied immediately
 * so a webview created for an already-active or already-backgrounded page ends
 * in the correct state without a second signal.
 *
 * Multiple surfaces may be registered for the same id; each is tracked
 * independently and returned disposer removes exactly this registration.
 *
 * @returns Disposer that unregisters this surface.
 */
export function registerNativeSurface(pageId: string, surface: NativeSurface): () => void {
  const entry: SurfaceEntry = { id: pageId, surface };
  entries.add(entry);
  void surface.setVisible(pageId === activeSurfaceId);
  return () => {
    entries.delete(entry);
  };
}

/**
 * Set the active applet page and reconcile EVERY registered native surface:
 * surfaces owned by `pageId` are shown; all others are hidden. Pass `null` when
 * a non-applet module owns the shell. Idempotent for the same id.
 */
export function setActiveNativeSurface(pageId: string | null): void {
  if (activeSurfaceId === pageId) return;
  activeSurfaceId = pageId;
  for (const entry of entries) {
    void entry.surface.setVisible(entry.id === pageId);
  }
}

/** Current active surface id; used at creation to choose initial focus. */
export function getActiveNativeSurfaceId(): string | null {
  return activeSurfaceId;
}

/** Test-only reset of registry state. */
export function resetNativeSurfaceRegistry(): void {
  entries.clear();
  activeSurfaceId = null;
}
