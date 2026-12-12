import { useMemo, useState, type FormEvent } from 'react';
import { getDataClient } from '../lib/amplify';
import { normalizeStudentNumber } from '../lib/spreadsheet';
import type {
  ActiveDrilldownFilter,
  AttendeeRecord,
  PresenceFilter,
} from '../types/models';

interface CheckInScreenProps {
  eventId: string;
  volunteerName: string;
  attendees: AttendeeRecord[];
  loading: boolean;
  error: string | null;
  drilldownFilter: ActiveDrilldownFilter | null;
  onClearDrilldown: () => void;
  onServerRecord: (record: AttendeeRecord) => void;
  onRefetch: () => Promise<void>;
}

function formatCheckInTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function CheckInScreen({
  eventId,
  volunteerName,
  attendees,
  loading,
  error,
  drilldownFilter,
  onClearDrilldown,
  onServerRecord,
  onRefetch,
}: CheckInScreenProps) {
  const [query, setQuery] = useState('');
  const [presenceFilter, setPresenceFilter] = useState<PresenceFilter>('all');
  const [pendingKeys, setPendingKeys] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  // Walk-in form state
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [walkInName, setWalkInName] = useState('');
  const [walkInStudentNumber, setWalkInStudentNumber] = useState('');
  const [walkInFood, setWalkInFood] = useState('');
  const [walkInGender, setWalkInGender] = useState('');
  const [savingWalkIn, setSavingWalkIn] = useState(false);

  const counts = useMemo(() => {
    let present = 0;
    for (const a of attendees) {
      if (a.present) present += 1;
    }
    return {
      all: attendees.length,
      present,
      notArrived: attendees.length - present,
    };
  }, [attendees]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return attendees.filter((a) => {
      if (presenceFilter === 'present' && !a.present) return false;
      if (presenceFilter === 'not_arrived' && a.present) return false;
      if (drilldownFilter && !drilldownFilter.predicate(a)) return false;
      if (q) {
        const nameMatch = a.name.toLowerCase().includes(q);
        const idMatch = a.studentNumber.toLowerCase().includes(q);
        if (!nameMatch && !idMatch) return false;
      }
      return true;
    });
  }, [attendees, query, presenceFilter, drilldownFilter]);

  async function handleCheckIn(attendee: AttendeeRecord) {
    const key = attendee.studentNumber;
    setPendingKeys((p) => ({ ...p, [key]: true }));
    setNotice(null);

    try {
      const client = getDataClient();
      const res = await client.mutations.checkInAttendee(
        {
          eventId,
          studentNumber: attendee.studentNumber,
          volunteerName,
        },
        { authMode: 'userPool' }
      );

      if (res.errors && res.errors.length > 0) {
        const firstErr = res.errors[0];
        const msg = firstErr.message || 'Check-in failed.';
        if (msg.startsWith('Already checked in by')) {
          setNotice({ type: 'warn', text: msg });
          await onRefetch();
        } else {
          setNotice({ type: 'error', text: msg });
        }
        return;
      }

      if (res.data) {
        onServerRecord({
          eventId: res.data.eventId,
          studentNumber: res.data.studentNumber,
          name: res.data.name,
          gender: res.data.gender ?? '',
          rsvp: res.data.rsvp ?? 'No reply',
          rsvpOriginal: res.data.rsvpOriginal ?? '',
          foodPreference: res.data.foodPreference ?? '',
          present: Boolean(res.data.present),
          checkedInAt: res.data.checkedInAt ?? null,
          checkedInBy: res.data.checkedInBy ?? null,
          walkIn: Boolean(res.data.walkIn),
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Check-in failed.',
      });
    } finally {
      setPendingKeys((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  }

  async function handleUndo(attendee: AttendeeRecord) {
    const key = attendee.studentNumber;
    setPendingKeys((p) => ({ ...p, [key]: true }));
    setNotice(null);

    try {
      const client = getDataClient();
      const res = await client.mutations.undoCheckIn(
        {
          eventId,
          studentNumber: attendee.studentNumber,
        },
        { authMode: 'userPool' }
      );

      if (res.errors && res.errors.length > 0) {
        setNotice({
          type: 'error',
          text: res.errors[0].message || 'Undo failed.',
        });
        await onRefetch();
        return;
      }

      if (res.data) {
        onServerRecord({
          eventId: res.data.eventId,
          studentNumber: res.data.studentNumber,
          name: res.data.name,
          gender: res.data.gender ?? '',
          rsvp: res.data.rsvp ?? 'No reply',
          rsvpOriginal: res.data.rsvpOriginal ?? '',
          foodPreference: res.data.foodPreference ?? '',
          present: Boolean(res.data.present),
          checkedInAt: res.data.checkedInAt ?? null,
          checkedInBy: res.data.checkedInBy ?? null,
          walkIn: Boolean(res.data.walkIn),
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Undo failed.',
      });
    } finally {
      setPendingKeys((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  }

  async function handleAddWalkIn(e: FormEvent) {
    e.preventDefault();
    if (!walkInName.trim()) return;
    setSavingWalkIn(true);
    setNotice(null);

    try {
      const client = getDataClient();
      const normalizedId = normalizeStudentNumber(walkInStudentNumber);
      const res = await client.mutations.addWalkIn(
        {
          eventId,
          name: walkInName.trim(),
          studentNumber: normalizedId || undefined,
          foodPreference: walkInFood.trim() || undefined,
          gender: walkInGender.trim() || undefined,
          volunteerName,
        },
        { authMode: 'userPool' }
      );

      if (res.errors && res.errors.length > 0) {
        setNotice({
          type: 'error',
          text: res.errors[0].message || 'Could not add walk-in.',
        });
        return;
      }

      if (res.data) {
        onServerRecord({
          eventId: res.data.eventId,
          studentNumber: res.data.studentNumber,
          name: res.data.name,
          gender: res.data.gender ?? '',
          rsvp: res.data.rsvp ?? 'No reply',
          rsvpOriginal: res.data.rsvpOriginal ?? '',
          foodPreference: res.data.foodPreference ?? '',
          present: Boolean(res.data.present),
          checkedInAt: res.data.checkedInAt ?? null,
          checkedInBy: res.data.checkedInBy ?? null,
          walkIn: Boolean(res.data.walkIn),
        });
        setNotice({
          type: 'ok',
          text: `Walk-in added and checked in: ${res.data.name}`,
        });
        setWalkInName('');
        setWalkInStudentNumber('');
        setWalkInFood('');
        setWalkInGender('');
        setShowWalkIn(false);
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not add walk-in.',
      });
    } finally {
      setSavingWalkIn(false);
    }
  }

  return (
    <div>
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {notice && (
        <div
          className={`banner ${
            notice.type === 'ok'
              ? 'banner-ok'
              : notice.type === 'warn'
                ? 'banner-warn'
                : 'banner-error'
          }`}
          role="status"
        >
          {notice.text}
        </div>
      )}

      {drilldownFilter && (
        <div className="active-filter-bar">
          <span>
            Filter: <strong>{drilldownFilter.label}</strong>
          </span>
          <button type="button" onClick={onClearDrilldown}>
            Clear filter
          </button>
        </div>
      )}

      <div className="field">
        <label htmlFor="attendee-search">Search name or student number</label>
        <input
          id="attendee-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type name or student number"
          autoComplete="off"
        />
      </div>

      <div className="filter-bar" role="group" aria-label="Attendance filter">
        <button
          type="button"
          aria-pressed={presenceFilter === 'all'}
          onClick={() => setPresenceFilter('all')}
        >
          All ({counts.all})
        </button>
        <button
          type="button"
          aria-pressed={presenceFilter === 'present'}
          onClick={() => setPresenceFilter('present')}
        >
          Present ({counts.present})
        </button>
        <button
          type="button"
          aria-pressed={presenceFilter === 'not_arrived'}
          onClick={() => setPresenceFilter('not_arrived')}
        >
          Not arrived ({counts.notArrived})
        </button>
      </div>

      <div style={{ marginBottom: '16px' }}>
        <button
          type="button"
          onClick={() => setShowWalkIn((v) => !v)}
          aria-expanded={showWalkIn}
        >
          {showWalkIn ? 'Close walk-in form' : 'Add walk-in'}
        </button>
      </div>

      {showWalkIn && (
        <section className="section">
          <h2>Add walk-in</h2>
          <form onSubmit={handleAddWalkIn} className="stack">
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="walkin-name">Full name (required)</label>
              <input
                id="walkin-name"
                type="text"
                required
                value={walkInName}
                onChange={(e) => setWalkInName(e.target.value)}
              />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="walkin-id">Student number (optional)</label>
              <input
                id="walkin-id"
                type="text"
                value={walkInStudentNumber}
                onChange={(e) => setWalkInStudentNumber(e.target.value)}
                placeholder="Generated if blank"
              />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="walkin-food">Food preference (optional)</label>
              <input
                id="walkin-food"
                type="text"
                value={walkInFood}
                onChange={(e) => setWalkInFood(e.target.value)}
                placeholder="Vegetarian, Non-Vegetarian, Vegan..."
              />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="walkin-gender">Gender (optional)</label>
              <input
                id="walkin-gender"
                type="text"
                value={walkInGender}
                onChange={(e) => setWalkInGender(e.target.value)}
              />
            </div>

            <div className="row">
              <button
                type="submit"
                className="btn-primary"
                disabled={savingWalkIn || !walkInName.trim()}
              >
                {savingWalkIn ? 'Saving...' : 'Save and mark present'}
              </button>
              <button type="button" onClick={() => setShowWalkIn(false)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {loading ? (
        <div className="empty-state">Loading attendees...</div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          {attendees.length === 0
            ? 'No attendees imported for this event yet.'
            : 'No attendees match your search or filter.'}
        </div>
      ) : (
        <div role="list" aria-label="Attendees">
          {filtered.map((att) => {
            const isSaving = Boolean(pendingKeys[att.studentNumber]);
            return (
              <div
                key={att.studentNumber}
                role="listitem"
                className="attendee-row"
              >
                <div className="attendee-main">
                  <div className="attendee-name">
                    {att.name}
                    {att.walkIn ? ' (Walk-in)' : ''}
                  </div>
                  <div className="attendee-meta">
                    <span>{att.studentNumber}</span>
                    {att.foodPreference && <span>Food: {att.foodPreference}</span>}
                  </div>
                  {att.present && (
                    <div className="attendee-status">
                      Present
                      {att.checkedInAt ? ` at ${formatCheckInTime(att.checkedInAt)}` : ''}
                      {att.checkedInBy ? ` by ${att.checkedInBy}` : ''}
                    </div>
                  )}
                </div>

                <div className="attendee-actions">
                  {!att.present ? (
                    <button
                      type="button"
                      className="btn-primary btn-present"
                      disabled={isSaving}
                      onClick={() => void handleCheckIn(att)}
                    >
                      {isSaving ? 'Saving...' : 'Present'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleUndo(att)}
                    >
                      {isSaving ? 'Saving...' : 'Undo'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
