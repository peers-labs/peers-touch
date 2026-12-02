import { useEffect } from 'react';
import { useCommandMenuStore } from '../store/commandMenu';

/**
 * Cmd+Shift+K opens the separate command directory. Cmd+K belongs to Search.
 * Should be called once in the application root shell.
 */
export function useCommandMenuShortcut(): void {
  const toggle = useCommandMenuStore((s) => s.toggle);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent): void {
      if (e.defaultPrevented || e.isComposing) return;
      const isMeta = e.metaKey || e.ctrlKey;
      if (isMeta && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        toggle();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [toggle]);
}
