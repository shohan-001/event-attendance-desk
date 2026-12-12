import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface InviteDialogProps {
  onClose: () => void;
}

export function InviteDialog({ onClose }: InviteDialogProps) {
  const appUrl = window.location.origin;
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    QRCode.toString(appUrl, {
      type: 'svg',
      margin: 1,
      width: 200,
      color: { dark: '#111827', light: '#ffffff' },
    })
      .then((svg) => {
        if (active) setSvgMarkup(svg);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [appUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback ignored; URL input is selectable
    }
  }

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="dialog-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-dialog-title"
      >
        <h2 id="invite-dialog-title">Invite volunteers</h2>
        <p>
          Scan this QR code or share the link to open Attendance Desk. The QR
          code contains only the app link—no password.
        </p>

        <div
          className="qr-box"
          aria-label="QR code for Attendance Desk link"
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
        />

        <div className="field">
          <label htmlFor="invite-app-url">App link</label>
          <input
            id="invite-app-url"
            type="text"
            readOnly
            value={appUrl}
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>

        <div className="dialog-actions">
          <button type="button" onClick={() => void handleCopy()}>
            {copied ? 'Link copied' : 'Copy link'}
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
