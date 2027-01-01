import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { findAttendeeByScan, type ScanMatchResult } from '../lib/scanner';
import type { AttendeeRecord } from '../types/models';

export interface CheckInActionOutcome {
  status: 'checked_in' | 'already_checked_in' | 'error';
  message: string;
  attendee?: AttendeeRecord;
}

interface ScanDialogProps {
  attendees: AttendeeRecord[];
  onCheckIn: (attendee: AttendeeRecord) => Promise<CheckInActionOutcome>;
  onSearchWithQuery: (query: string) => void;
  onAddWalkIn: (studentNumber: string) => void;
  onClose: () => void;
}

const AUTO_CHECKIN_KEY = 'attendance_desk_scan_auto_checkin';
const DUPLICATE_COOLDOWN_MS = 1800;

const SUPPORTED_FORMATS = [
  BarcodeFormat.QR_CODE,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.CODABAR,
  BarcodeFormat.ITF,
  BarcodeFormat.DATA_MATRIX,
  BarcodeFormat.PDF_417,
];

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function readAutoCheckInPref(): boolean {
  try {
    return window.localStorage.getItem(AUTO_CHECKIN_KEY) === '1';
  } catch {
    return false;
  }
}

export function ScanDialog({
  attendees,
  onCheckIn,
  onSearchWithQuery,
  onAddWalkIn,
  onClose,
}: ScanDialogProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const attendeesRef = useRef(attendees);
  const lastScanRef = useRef<{ value: string; at: number }>({ value: '', at: 0 });
  const busyRef = useRef(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [autoCheckIn, setAutoCheckIn] = useState<boolean>(readAutoCheckInPref);
  const autoCheckInRef = useRef(autoCheckIn);

  const [scanResult, setScanResult] = useState<ScanMatchResult | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    attendeesRef.current = attendees;
    // Keep displayed matched attendee synced with live subscription updates
    setScanResult((prev) => {
      if (!prev?.match) return prev;
      const latest = attendees.find(
        (a) => a.studentNumber === prev.match?.studentNumber
      );
      return latest ? { ...prev, match: latest } : prev;
    });
  }, [attendees]);

  useEffect(() => {
    autoCheckInRef.current = autoCheckIn;
    try {
      window.localStorage.setItem(AUTO_CHECKIN_KEY, autoCheckIn ? '1' : '0');
    } catch {
      // Ignore storage restrictions
    }
  }, [autoCheckIn]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const runCheckIn = useCallback(
    async (att: AttendeeRecord) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setActionBusy(true);
      setFeedback(null);

      try {
        const outcome = await onCheckIn(att);
        if (outcome.status === 'checked_in') {
          setFeedback({ tone: 'ok', text: outcome.message });
          if (outcome.attendee) {
            setScanResult((prev) =>
              prev ? { ...prev, match: outcome.attendee! } : prev
            );
          }
        } else if (outcome.status === 'already_checked_in') {
          setFeedback({ tone: 'warn', text: outcome.message });
        } else {
          setFeedback({ tone: 'error', text: outcome.message });
        }
      } finally {
        busyRef.current = false;
        setActionBusy(false);
      }
    },
    [onCheckIn]
  );

  const handleDecodedText = useCallback(
    (rawText: string) => {
      const now = Date.now();
      const cleaned = rawText.trim();
      if (!cleaned) return;

      if (
        lastScanRef.current.value === cleaned &&
        now - lastScanRef.current.at < DUPLICATE_COOLDOWN_MS
      ) {
        return;
      }
      lastScanRef.current = { value: cleaned, at: now };

      const result = findAttendeeByScan(attendeesRef.current, cleaned);
      setScanResult(result);
      setFeedback(null);

      if (result.match && !result.match.present && autoCheckInRef.current) {
        void runCheckIn(result.match);
      }
    },
    [runCheckIn]
  );

  useEffect(() => {
    let cancelled = false;

    async function startScanner() {
      setCameraError(null);
      setCameraReady(false);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Camera access is not available in this browser. Make sure you are on HTTPS and allow camera permission.'
        );
        return;
      }

      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_FORMATS);
      hints.set(DecodeHintType.TRY_HARDER, true);

      const reader = new BrowserMultiFormatReader(hints, {
        delayBetweenScanAttempts: 180,
        delayBetweenScanSuccess: 600,
      });

      const videoEl = videoRef.current;
      if (!videoEl) return;

      try {
        const constraints: MediaStreamConstraints = selectedDeviceId
          ? { video: { deviceId: { exact: selectedDeviceId } } }
          : { video: { facingMode: { ideal: 'environment' } } };

        const controls = await reader.decodeFromConstraints(
          constraints,
          videoEl,
          (result) => {
            if (cancelled || !result) return;
            handleDecodedText(result.getText());
          }
        );

        if (cancelled) {
          controls.stop();
          return;
        }

        controlsRef.current = controls;
        setCameraReady(true);

        // Enumerate cameras after permission is granted so labels are populated
        try {
          const videoDevices = await BrowserMultiFormatReader.listVideoInputDevices();
          if (!cancelled) {
            setDevices(videoDevices);
          }
        } catch {
          // Non-fatal: camera is already streaming
        }
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error ? err.message : 'Could not access the camera.';
        if (/permission|denied|notallowed/i.test(msg)) {
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser settings and try again.'
          );
        } else if (/notfound|no device|requested device/i.test(msg)) {
          setCameraError('No camera was found on this device.');
        } else {
          setCameraError(msg);
        }
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      if (controlsRef.current) {
        controlsRef.current.stop();
        controlsRef.current = null;
      }
    };
  }, [selectedDeviceId, handleDecodedText]);

  const matched = scanResult?.match ?? null;
  const isImported = matched?.present && matched.checkedInBy === 'Imported';

  return (
    <div
      className="dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dialog-panel dialog-structured scan-dialog">
        <div className="dialog-header">
          <h2 id="scan-dialog-title">Scan student ID</h2>
          <button
            type="button"
            className="btn-quiet"
            style={{ minHeight: '36px', padding: '0 12px' }}
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="dialog-body">
          {cameraError ? (
            <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
              {cameraError}
            </div>
          ) : (
            <div className="scan-viewport">
              <video
                ref={videoRef}
                className="scan-video"
                playsInline
                muted
                aria-label="Camera viewfinder"
              />
              <div className="scan-reticle" aria-hidden="true">
                <span className="scan-corner tl" />
                <span className="scan-corner tr" />
                <span className="scan-corner bl" />
                <span className="scan-corner br" />
              </div>
              {!cameraReady && (
                <div className="scan-loading">Starting camera...</div>
              )}
            </div>
          )}

          <div className="scan-options-row">
            <label className="scan-toggle">
              <input
                type="checkbox"
                checked={autoCheckIn}
                onChange={(e) => setAutoCheckIn(e.target.checked)}
              />
              <span>Auto check-in on match</span>
            </label>

            {devices.length > 1 && (
              <select
                aria-label="Select camera"
                className="scan-camera-select"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
              >
                <option value="">Default rear camera</option>
                {devices.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${idx + 1}`}
                  </option>
                ))}
              </select>
            )}
          </div>

          {feedback && (
            <div
              className={`banner ${
                feedback.tone === 'ok'
                  ? 'banner-ok'
                  : feedback.tone === 'warn'
                    ? 'banner-warn'
                    : 'banner-error'
              }`}
              role="status"
              style={{ marginTop: '12px', marginBottom: 0 }}
            >
              {feedback.text}
            </div>
          )}

          <div className="scan-result-card" aria-live="polite">
            {!scanResult ? (
              <p className="scan-hint">
                Point the camera at a student ID barcode or QR code.
              </p>
            ) : matched ? (
              <div className="scan-match-row">
                <div className="attendee-main">
                  <div className="attendee-name">{matched.name}</div>
                  <div className="attendee-meta">
                    <span className="attendee-id">{matched.studentNumber}</span>
                    {matched.foodPreference && (
                      <span>{matched.foodPreference}</span>
                    )}
                  </div>
                  {matched.present && (
                    <div className="attendee-status">
                      {isImported
                        ? 'Marked in sheet'
                        : `Already checked in${
                            matched.checkedInAt
                              ? ` · ${formatTime(matched.checkedInAt)}`
                              : ''
                          }${matched.checkedInBy ? ` · ${matched.checkedInBy}` : ''}`}
                    </div>
                  )}
                </div>

                {!matched.present && (
                  <button
                    type="button"
                    className="btn-present"
                    disabled={actionBusy}
                    onClick={() => void runCheckIn(matched)}
                  >
                    {actionBusy ? 'Saving...' : 'Check in'}
                  </button>
                )}
              </div>
            ) : (
              <div className="stack" style={{ gap: '8px' }}>
                <div className="scan-nomatch-title">
                  {scanResult.ambiguous
                    ? `Multiple attendees match "${scanResult.normalized}"`
                    : `No attendee matches "${scanResult.normalized || scanResult.raw}"`}
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn-quiet"
                    onClick={() => {
                      onSearchWithQuery(scanResult.normalized || scanResult.candidate);
                      onClose();
                    }}
                  >
                    Search list
                  </button>
                  {!scanResult.ambiguous && (
                    <button
                      type="button"
                      className="btn-present"
                      onClick={() => {
                        onAddWalkIn(scanResult.normalized || scanResult.candidate);
                        onClose();
                      }}
                    >
                      Add as walk-in
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn-quiet" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
