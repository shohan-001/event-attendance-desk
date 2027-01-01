import { useMemo, useState, type FormEvent } from 'react';
import { getDataClient } from '../lib/amplify';
import { ConfirmDialog } from './ConfirmDialog';
import type { AttendeeRecord } from '../types/models';

interface AdminAttendeesPanelProps {
  eventId: string;
  attendees: AttendeeRecord[];
  onRefetch: () => Promise<void>;
  onGoToImport: () => void;
  onStatus: (status: { type: 'ok' | 'warn' | 'error'; text: string }) => void;
}

const RSVP_OPTIONS = ['Yes', 'No', 'No reply', 'Other'] as const;

export function AdminAttendeesPanel({
  eventId,
  attendees,
  onRefetch,
  onGoToImport,
  onStatus,
}: AdminAttendeesPanelProps) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingContact, setLoadingContact] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingTarget, setDeletingTarget] = useState<AttendeeRecord | null>(
    null
  );
  const [deleting, setDeleting] = useState(false);

  // Inline edit fields
  const [editName, setEditName] = useState('');
  const [editFood, setEditFood] = useState('');
  const [editGender, setEditGender] = useState('');
  const [editRsvp, setEditRsvp] = useState('No reply');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [hadContactRecord, setHadContactRecord] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return attendees;
    return attendees.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.studentNumber.toLowerCase().includes(q)
    );
  }, [attendees, query]);

  async function startEditing(att: AttendeeRecord) {
    setEditingId(att.studentNumber);
    setEditName(att.name);
    setEditFood(att.foodPreference ?? '');
    setEditGender(att.gender ?? '');
    setEditRsvp(att.rsvp || 'No reply');
    setEditEmail('');
    setEditPhone('');
    setHadContactRecord(false);
    setLoadingContact(true);

    try {
      const client = getDataClient();
      const res = await client.models.AttendeeContact.get(
        { eventId, studentNumber: att.studentNumber },
        { authMode: 'userPool' }
      );
      if (res.data) {
        setHadContactRecord(true);
        setEditEmail(res.data.email ?? '');
        setEditPhone(res.data.phone ?? '');
      }
    } catch {
      // Non-fatal: attendee record can still be edited
    } finally {
      setLoadingContact(false);
    }
  }

  function cancelEditing() {
    setEditingId(null);
  }

  async function handleSave(e: FormEvent, att: AttendeeRecord) {
    e.preventDefault();
    const trimmedName = editName.trim();
    if (!trimmedName) return;

    setSaving(true);
    try {
      const client = getDataClient();
      const updateRes = await client.models.Attendee.update(
        {
          eventId,
          studentNumber: att.studentNumber,
          name: trimmedName,
          foodPreference: editFood.trim() || null,
          gender: editGender.trim() || null,
          rsvp: editRsvp,
        },
        { authMode: 'userPool' }
      );

      if (updateRes.errors && updateRes.errors.length > 0) {
        throw new Error(updateRes.errors[0].message);
      }

      const trimmedEmail = editEmail.trim();
      const trimmedPhone = editPhone.trim();
      if (hadContactRecord) {
        const contactRes = await client.models.AttendeeContact.update(
          {
            eventId,
            studentNumber: att.studentNumber,
            email: trimmedEmail || null,
            phone: trimmedPhone || null,
          },
          { authMode: 'userPool' }
        );
        if (contactRes.errors && contactRes.errors.length > 0) {
          throw new Error(contactRes.errors[0].message);
        }
      } else if (trimmedEmail || trimmedPhone) {
        const contactRes = await client.models.AttendeeContact.create(
          {
            eventId,
            studentNumber: att.studentNumber,
            email: trimmedEmail || null,
            phone: trimmedPhone || null,
          },
          { authMode: 'userPool' }
        );
        if (contactRes.errors && contactRes.errors.length > 0) {
          throw new Error(contactRes.errors[0].message);
        }
      }

      setEditingId(null);
      await onRefetch();
      onStatus({ type: 'ok', text: `Updated ${trimmedName}.` });
    } catch (err) {
      onStatus({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Failed to update attendee.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAttendee(att: AttendeeRecord) {
    setDeleting(true);
    try {
      const client = getDataClient();
      const delRes = await client.models.Attendee.delete(
        { eventId, studentNumber: att.studentNumber },
        { authMode: 'userPool' }
      );
      if (delRes.errors && delRes.errors.length > 0) {
        throw new Error(delRes.errors[0].message);
      }

      // Always remove matching admin-only AttendeeContact record as well
      try {
        await client.models.AttendeeContact.delete(
          { eventId, studentNumber: att.studentNumber },
          { authMode: 'userPool' }
        );
      } catch {
        // Ignore if contact record did not exist (e.g. walk-in)
      }

      if (editingId === att.studentNumber) {
        setEditingId(null);
      }
      setDeletingTarget(null);
      await onRefetch();
      onStatus({
        type: 'ok',
        text: `Deleted ${att.name} (${att.studentNumber}).`,
      });
    } catch (err) {
      onStatus({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Failed to delete attendee.',
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="section">
      <div className="row-between" style={{ marginBottom: '12px' }}>
        <h2 style={{ margin: 0 }}>Attendees ({attendees.length})</h2>
      </div>

      {attendees.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">No attendees yet</p>
          <p className="empty-state-body">
            Import a registration sheet first, then edit individual records here
            without re-importing.
          </p>
          <button type="button" className="btn-primary" onClick={onGoToImport}>
            Go to Import
          </button>
        </div>
      ) : (
        <div className="stack">
          <div className="search-wrap">
            <span className="search-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
                <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.5" />
                <path
                  d="M13.5 13.5L17.5 17.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <input
              type="search"
              className={query ? 'has-value' : undefined}
              aria-label="Filter attendees to edit"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by name or student no."
              autoComplete="off"
            />
            {query && (
              <button
                type="button"
                className="search-clear"
                onClick={() => setQuery('')}
              >
                Clear
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="empty-state">
              <p className="empty-state-title">
                No attendee matches &ldquo;{query.trim()}&rdquo;
              </p>
            </div>
          ) : (
            <div className="attendee-list">
              {filtered.map((att) => {
                const isEditing = editingId === att.studentNumber;

                return (
                  <div key={att.studentNumber} className="admin-edit-row">
                    <div className="admin-edit-summary">
                      <div className="attendee-main">
                        <div className="attendee-name">
                          <span>{att.name}</span>
                          {att.walkIn && (
                            <span className="attendee-tag">Walk-in</span>
                          )}
                        </div>
                        <div className="attendee-meta">
                          <span className="attendee-id">{att.studentNumber}</span>
                          {att.foodPreference && <span>{att.foodPreference}</span>}
                          {att.gender && <span>{att.gender}</span>}
                          <span>RSVP: {att.rsvp || 'No reply'}</span>
                        </div>
                      </div>

                      <div className="row">
                        <button
                          type="button"
                          className="btn-quiet"
                          style={{ minHeight: '38px', padding: '0 12px' }}
                          onClick={() =>
                            isEditing ? cancelEditing() : void startEditing(att)
                          }
                          aria-expanded={isEditing}
                        >
                          {isEditing ? 'Close' : 'Edit'}
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <form
                        className="inline-edit-form"
                        onSubmit={(e) => void handleSave(e, att)}
                      >
                        <div className="inline-edit-grid">
                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor={`edit-name-${att.studentNumber}`}>
                              Full name
                            </label>
                            <input
                              id={`edit-name-${att.studentNumber}`}
                              type="text"
                              required
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                            />
                          </div>

                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor={`edit-rsvp-${att.studentNumber}`}>
                              RSVP
                            </label>
                            <select
                              id={`edit-rsvp-${att.studentNumber}`}
                              value={editRsvp}
                              onChange={(e) => setEditRsvp(e.target.value)}
                            >
                              {RSVP_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor={`edit-food-${att.studentNumber}`}>
                              Food preference
                            </label>
                            <input
                              id={`edit-food-${att.studentNumber}`}
                              type="text"
                              value={editFood}
                              onChange={(e) => setEditFood(e.target.value)}
                              placeholder="Vegetarian, Non-Vegetarian, Vegan"
                            />
                          </div>

                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor={`edit-gender-${att.studentNumber}`}>
                              Gender
                            </label>
                            <input
                              id={`edit-gender-${att.studentNumber}`}
                              type="text"
                              value={editGender}
                              onChange={(e) => setEditGender(e.target.value)}
                            />
                          </div>

                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor={`edit-email-${att.studentNumber}`}>
                              Email (admin only)
                            </label>
                            <input
                              id={`edit-email-${att.studentNumber}`}
                              type="email"
                              disabled={loadingContact}
                              value={editEmail}
                              onChange={(e) => setEditEmail(e.target.value)}
                              placeholder={
                                loadingContact ? 'Loading...' : 'student@uni.edu'
                              }
                            />
                          </div>

                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor={`edit-phone-${att.studentNumber}`}>
                              Phone (admin only)
                            </label>
                            <input
                              id={`edit-phone-${att.studentNumber}`}
                              type="text"
                              disabled={loadingContact}
                              value={editPhone}
                              onChange={(e) => setEditPhone(e.target.value)}
                              placeholder={loadingContact ? 'Loading...' : ''}
                            />
                          </div>
                        </div>

                        <div className="row-between" style={{ marginTop: '12px' }}>
                          <button
                            type="button"
                            className="btn-danger-outline"
                            disabled={saving || deleting}
                            onClick={() => setDeletingTarget(att)}
                          >
                            Delete attendee
                          </button>

                          <div className="row">
                            <button
                              type="button"
                              className="btn-quiet"
                              disabled={saving}
                              onClick={cancelEditing}
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="btn-primary"
                              disabled={saving || !editName.trim()}
                            >
                              {saving ? 'Saving...' : 'Save changes'}
                            </button>
                          </div>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {deletingTarget && (
        <ConfirmDialog
          title={`Delete ${deletingTarget.name}?`}
          body={`This permanently removes ${deletingTarget.name} (${deletingTarget.studentNumber}) and their admin-only contact record from this event.`}
          confirmLabel="Delete attendee"
          cancelLabel="Cancel"
          destructive
          busy={deleting}
          onConfirm={() => void handleDeleteAttendee(deletingTarget)}
          onCancel={() => setDeletingTarget(null)}
        />
      )}
    </section>
  );
}
