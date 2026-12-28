import { useEffect } from 'react';
import { useViewerStore } from '../state/store';
import { isElectron } from '../platform/platform';
import { SHORTCUT_SECTIONS } from '../cornerstone/shortcutsList';

/** Read-only list of the app's existing keyboard and mouse shortcuts (see shortcutsList.ts).
 *  Opened from the "?" button next to the version label, or by pressing "?". */
export default function ShortcutsOverlay() {
  const open = useViewerStore((s) => s.shortcutsOpen);
  const setOpen = useViewerStore((s) => s.setShortcutsOpen);
  const onDesktop = isElectron();

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div className="shortcuts-overlay-backdrop" onClick={() => setOpen(false)}>
      <div
        className="shortcuts-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard and mouse shortcuts"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-overlay-header">
          <h2>Shortcuts</h2>
          <button type="button" className="shortcuts-overlay-close" onClick={() => setOpen(false)} aria-label="Close">
            {'\u2715'}
          </button>
        </div>
        {SHORTCUT_SECTIONS.map((section) => (
          <div className="shortcuts-overlay-section" key={section.title}>
            <h3>{section.title}</h3>
            <table>
              <tbody>
                {section.entries
                  .filter((entry) => !entry.desktopOnly || onDesktop)
                  .map((entry) => (
                    <tr key={entry.keys}>
                      <td className="shortcuts-overlay-keys">
                        {entry.keys}
                        {entry.desktopOnly && <span className="shortcuts-overlay-tag">Desktop app</span>}
                      </td>
                      <td>{entry.description}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}
