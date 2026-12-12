import { useEffect } from 'react';

interface HelpDialogProps {
  firstVisit?: boolean;
  onClose: () => void;
}

export function HelpDialog({ firstVisit = false, onClose }: HelpDialogProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="dialog-panel dialog-structured"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-dialog-title"
      >
        <div className="dialog-header">
          <h2 id="help-dialog-title">
            {firstVisit ? 'Quick start' : 'How to check students in'}
          </h2>
          <button
            type="button"
            className="btn-quiet"
            aria-label="Close"
            onClick={onClose}
            style={{ minWidth: '44px', padding: '0 10px' }}
          >
            Close
          </button>
        </div>

        <div className="dialog-body">
          <p className="muted" style={{ marginTop: 0, marginBottom: '12px' }}>
            Three steps to check in attendees at the desk.
          </p>

          <ol className="guide-steps">
            <li className="guide-step">
              <span className="guide-num">1</span>
              <div>
                <strong>Search</strong>
                <p>
                  Type any part of the student&apos;s name or student number. If
                  they are not on the list, tap Add as walk-in.
                </p>
              </div>
            </li>
            <li className="guide-step">
              <span className="guide-num">2</span>
              <div>
                <strong>Check in</strong>
                <p>
                  Tap the green Check in button. The row turns green once saved
                  on the server, and other volunteers see it live.
                </p>
              </div>
            </li>
            <li className="guide-step">
              <span className="guide-num">3</span>
              <div>
                <strong>Undo</strong>
                <p>
                  Made a mistake? Tap Undo on the toast or row. Undoing another
                  volunteer&apos;s check-in asks you to confirm first.
                </p>
              </div>
            </li>
          </ol>

          <div className="install-box" style={{ marginBottom: 0 }}>
            <h3>Install on your phone</h3>
            <p>
              <strong>Android (Chrome):</strong> Tap the menu (three dots) in
              the top-right corner, then tap <strong>Install app</strong> or{' '}
              <strong>Add to Home screen</strong>.
            </p>
            <p>
              <strong>iPhone (Safari):</strong> Tap the <strong>Share</strong>{' '}
              button at the bottom, scroll down, and tap{' '}
              <strong>Add to Home Screen</strong>.
            </p>
          </div>
        </div>

        <div className="dialog-footer">
          {firstVisit && (
            <button type="button" className="btn-quiet" onClick={onClose}>
              Skip
            </button>
          )}
          <button type="button" className="btn-primary" onClick={onClose}>
            {firstVisit ? 'Start checking in' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}
