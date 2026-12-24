import { useEffect, useRef, useState } from 'react';
import { useViewerStore } from '../state/store';

/**
 * In-app replacement for ArrowAnnotateTool's default window.prompt()-based label entry.
 * window.prompt() doesn't work in Electron (the renderer doesn't implement it -- it returns
 * immediately with no dialog ever shown, so the Windows desktop app silently never captured a
 * label) and can be suppressed by a browser's own dialog/popup blocking. This renders instead.
 */
export default function ArrowLabelPrompt() {
  const request = useViewerStore((s) => s.arrowLabelRequest);
  const resolveArrowLabel = useViewerStore((s) => s.resolveArrowLabel);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!request) return;
    setValue(request.initialValue);
  }, [request]);

  useEffect(() => {
    if (request) inputRef.current?.focus();
  }, [request]);

  if (!request) return null;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    resolveArrowLabel(value);
  }

  function handleCancel() {
    resolveArrowLabel(null);
  }

  return (
    <div className="arrow-label-prompt-backdrop" onClick={handleCancel}>
      <form
        className="arrow-label-prompt"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <label htmlFor="arrow-label-input">Annotation text</label>
        <input
          id="arrow-label-input"
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') handleCancel();
          }}
        />
        <div className="arrow-label-prompt-actions">
          <button type="button" onClick={handleCancel}>
            Cancel
          </button>
          <button type="submit">Save</button>
        </div>
      </form>
    </div>
  );
}
