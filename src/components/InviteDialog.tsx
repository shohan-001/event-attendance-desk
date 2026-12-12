import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';

export interface InviteCredential {
  email: string;
  password: string;
}

interface InviteDialogProps {
  credential?: InviteCredential | null;
  onClose: () => void;
}

function encodeInviteHash(cred: InviteCredential): string {
  const json = JSON.stringify({ e: cred.email, p: cred.password });
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function InviteDialog({ credential, onClose }: InviteDialogProps) {
  const baseUrl = window.location.origin;

  const shareUrl = useMemo(() => {
    if (!credential) return baseUrl;
    return `${baseUrl}/#invite=${encodeInviteHash(credential)}`;
  }, [baseUrl, credential]);

  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [copiedType, setCopiedType] = useState<null | 'link' | 'message'>(null);

  useEffect(() => {
    let active = true;
    QRCode.toString(shareUrl, {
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
  }, [shareUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function copyText(text: string, type: 'link' | 'message') {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      window.setTimeout(() => setCopiedType(null), 2500);
    } catch {
      // Fallback ignored; input is selectable
    }
  }

  const inviteMessage = credential
    ? [
        'Attendance Desk sign-in:',
        shareUrl,
        `Email: ${credential.email}`,
        `Temporary password: ${credential.password}`,
        '(Tap the link to pre-fill and set your own password.)',
      ].join('\n')
    : `Open Attendance Desk:\n${baseUrl}`;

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
        aria-labelledby="invite-dialog-title"
      >
        <div className="dialog-header">
          <h2 id="invite-dialog-title">
            {credential ? 'One-time invite' : 'Invite volunteers'}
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
            {credential
              ? `Scan this one-time QR or send the link for ${credential.email}. It pre-fills their sign-in and stops working once they set their own password.`
              : 'Scan this QR code or share the link to open Attendance Desk. This general link contains no password.'}
          </p>

          <div
            className="qr-box"
            aria-label="QR code for Attendance Desk invite link"
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />

          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="invite-app-url">
              {credential ? 'One-time setup link' : 'App link'}
            </label>
            <input
              id="invite-app-url"
              type="text"
              readOnly
              value={shareUrl}
              onFocus={(e) => e.currentTarget.select()}
            />
          </div>
        </div>

        <div className="dialog-footer">
          <button
            type="button"
            onClick={() => void copyText(shareUrl, 'link')}
          >
            {copiedType === 'link' ? 'Link copied' : 'Copy link'}
          </button>
          {credential && (
            <button
              type="button"
              onClick={() => void copyText(inviteMessage, 'message')}
            >
              {copiedType === 'message' ? 'Message copied' : 'Copy message'}
            </button>
          )}
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
