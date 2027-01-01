import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getDataClient } from '../lib/amplify';
import { useAnimatedNumber } from '../hooks/useAnimatedNumber';
import type { EventRecord, OrganizationRecord } from '../types/models';

interface SuperAdminScreenProps {
  onBack: () => void;
}

export function SuperAdminScreen({ onBack }: SuperAdminScreenProps) {
  const [orgs, setOrgs] = useState<OrganizationRecord[]>([]);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Inline quota editor
  const [editingOrgId, setEditingOrgId] = useState<string | null>(null);
  const [editMaxEvents, setEditMaxEvents] = useState('3');
  const [editMaxAttendees, setEditMaxAttendees] = useState('500');
  const [editMaxVolunteers, setEditMaxVolunteers] = useState('10');

  const loadPlatformData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const client = getDataClient();
      const [orgRes, evRes] = await Promise.all([
        client.models.Organization.list({ authMode: 'userPool' }),
        client.models.Event.list({ authMode: 'userPool' }),
      ]);

      if (orgRes.errors && orgRes.errors.length > 0) {
        throw new Error(orgRes.errors[0].message);
      }

      const orgList: OrganizationRecord[] = (orgRes.data ?? []).map((o) => ({
        id: o.id,
        name: o.name,
        ownerEmail: o.ownerEmail,
        status: o.status || 'active',
        maxEvents: o.maxEvents ?? 3,
        maxAttendeesPerEvent: o.maxAttendeesPerEvent ?? 500,
        maxVolunteers: o.maxVolunteers ?? 10,
        adminGroup: o.adminGroup,
        volunteerGroup: o.volunteerGroup,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
      }));
      orgList.sort((a, b) =>
        (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
      );
      setOrgs(orgList);

      const evList: EventRecord[] = (evRes.data ?? []).map((e) => ({
        id: e.id,
        orgId: e.orgId,
        name: e.name,
        date: e.date,
        archived: Boolean(e.archived),
      }));
      setEvents(evList);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not load platform overview.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlatformData();
  }, [loadPlatformData]);

  const stats = useMemo(() => {
    const active = orgs.filter((o) => o.status !== 'suspended').length;
    const suspended = orgs.length - active;
    const eventCountByOrg = new Map<string, number>();
    for (const ev of events) {
      if (ev.orgId) {
        eventCountByOrg.set(ev.orgId, (eventCountByOrg.get(ev.orgId) ?? 0) + 1);
      }
    }
    return {
      totalOrgs: orgs.length,
      activeOrgs: active,
      suspendedOrgs: suspended,
      totalEvents: events.length,
      eventCountByOrg,
    };
  }, [orgs, events]);

  const animOrgs = useAnimatedNumber(stats.totalOrgs);
  const animActive = useAnimatedNumber(stats.activeOrgs);
  const animEvents = useAnimatedNumber(stats.totalEvents);
  const animSuspended = useAnimatedNumber(stats.suspendedOrgs);

  function startEditQuotas(org: OrganizationRecord) {
    setEditingOrgId(org.id);
    setEditMaxEvents(String(org.maxEvents));
    setEditMaxAttendees(String(org.maxAttendeesPerEvent));
    setEditMaxVolunteers(String(org.maxVolunteers));
    setNotice(null);
  }

  async function handleSaveQuotas(e: FormEvent, org: OrganizationRecord) {
    e.preventDefault();
    setBusyId(org.id);
    setNotice(null);
    try {
      const maxEvents = Math.max(1, Number.parseInt(editMaxEvents, 10) || 3);
      const maxAttendeesPerEvent = Math.max(
        10,
        Number.parseInt(editMaxAttendees, 10) || 500
      );
      const maxVolunteers = Math.max(
        1,
        Number.parseInt(editMaxVolunteers, 10) || 10
      );

      const client = getDataClient();
      const res = await client.models.Organization.update(
        {
          id: org.id,
          maxEvents,
          maxAttendeesPerEvent,
          maxVolunteers,
        },
        { authMode: 'userPool' }
      );
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      setEditingOrgId(null);
      setNotice({ type: 'ok', text: `Updated quotas for ${org.name}.` });
      await loadPlatformData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not update quotas.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleSuspend(org: OrganizationRecord) {
    const nextStatus = org.status === 'suspended' ? 'active' : 'suspended';
    setBusyId(org.id);
    setNotice(null);
    try {
      const client = getDataClient();
      const res = await client.models.Organization.update(
        { id: org.id, status: nextStatus },
        { authMode: 'userPool' }
      );
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      setNotice({
        type: 'ok',
        text:
          nextStatus === 'suspended'
            ? `Suspended "${org.name}".`
            : `Restored "${org.name}" to active.`,
      });
      await loadPlatformData();
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not update organization status.',
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <div className="row">
          <button
            type="button"
            className="btn-quiet"
            style={{ minHeight: '36px', padding: '0 12px' }}
            onClick={onBack}
          >
            Events
          </button>
          <h2 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>
            Platform monitor
          </h2>
        </div>
        <button
          type="button"
          className="btn-quiet"
          disabled={loading}
          onClick={() => void loadPlatformData()}
        >
          Refresh
        </button>
      </div>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {notice && (
        <div
          className={`banner ${notice.type === 'ok' ? 'banner-ok' : 'banner-error'}`}
          role="status"
        >
          {notice.text}
        </div>
      )}

      <div className="stat-strip" role="group" aria-label="Platform totals">
        <div className="stat-cell">
          <span className="stat-cell-label">Organizations</span>
          <span className="stat-cell-value">{animOrgs}</span>
          <span className="stat-cell-sub">Registered clubs</span>
        </div>
        <div className="stat-cell">
          <span className="stat-cell-label">Active</span>
          <span className="stat-cell-value is-present">{animActive}</span>
          <span className="stat-cell-sub">In good standing</span>
        </div>
        <div className="stat-cell">
          <span className="stat-cell-label">Total events</span>
          <span className="stat-cell-value">{animEvents}</span>
          <span className="stat-cell-sub">Across all clubs</span>
        </div>
        <div className="stat-cell">
          <span className="stat-cell-label">Suspended</span>
          <span className="stat-cell-value">{animSuspended}</span>
          <span className="stat-cell-sub">Blocked from writes</span>
        </div>
      </div>

      <section className="section">
        <h2>Organizations ({orgs.length})</h2>
        {loading ? (
          <div className="empty-state">
            <p className="empty-state-title">Loading organizations...</p>
          </div>
        ) : orgs.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state-title">No external organizations yet</p>
            <p className="empty-state-body">
              Once public self-signup is enabled in Stage 3, every new club
              workspace will appear here with live event counts and quota
              controls.
            </p>
          </div>
        ) : (
          <div className="attendee-list">
            {orgs.map((org) => {
              const isSuspended = org.status === 'suspended';
              const isEditing = editingOrgId === org.id;
              const isBusy = busyId === org.id;
              const evCount = stats.eventCountByOrg.get(org.id) ?? 0;

              return (
                <div key={org.id} className="admin-edit-row">
                  <div className="admin-edit-summary">
                    <div className="attendee-main">
                      <div className="attendee-name">
                        <span>{org.name}</span>
                        {isSuspended && (
                          <span className="attendee-tag">Suspended</span>
                        )}
                      </div>
                      <div className="attendee-meta">
                        <span>{org.ownerEmail}</span>
                        <span className="attendee-id">
                          {evCount} / {org.maxEvents} events
                        </span>
                        <span>
                          Limits: {org.maxAttendeesPerEvent} attendees ·{' '}
                          {org.maxVolunteers} accounts
                        </span>
                      </div>
                    </div>

                    <div className="row">
                      <button
                        type="button"
                        className="btn-quiet"
                        style={{ minHeight: '36px', padding: '0 12px' }}
                        disabled={isBusy}
                        onClick={() =>
                          isEditing
                            ? setEditingOrgId(null)
                            : startEditQuotas(org)
                        }
                      >
                        {isEditing ? 'Close' : 'Quotas'}
                      </button>
                      <button
                        type="button"
                        className={
                          isSuspended ? 'btn-quiet' : 'btn-danger-outline'
                        }
                        style={{ minHeight: '36px', padding: '0 12px' }}
                        disabled={isBusy}
                        onClick={() => void handleToggleSuspend(org)}
                      >
                        {isSuspended ? 'Restore' : 'Suspend'}
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <form
                      className="inline-edit-form"
                      onSubmit={(e) => void handleSaveQuotas(e, org)}
                    >
                      <div className="inline-edit-grid">
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label htmlFor={`max-ev-${org.id}`}>
                            Max active events
                          </label>
                          <input
                            id={`max-ev-${org.id}`}
                            type="text"
                            inputMode="numeric"
                            value={editMaxEvents}
                            onChange={(e) => setEditMaxEvents(e.target.value)}
                          />
                        </div>
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label htmlFor={`max-att-${org.id}`}>
                            Max attendees per event
                          </label>
                          <input
                            id={`max-att-${org.id}`}
                            type="text"
                            inputMode="numeric"
                            value={editMaxAttendees}
                            onChange={(e) =>
                              setEditMaxAttendees(e.target.value)
                            }
                          />
                        </div>
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label htmlFor={`max-vol-${org.id}`}>
                            Max accounts per org
                          </label>
                          <input
                            id={`max-vol-${org.id}`}
                            type="text"
                            inputMode="numeric"
                            value={editMaxVolunteers}
                            onChange={(e) =>
                              setEditMaxVolunteers(e.target.value)
                            }
                          />
                        </div>
                      </div>
                      <div className="row" style={{ marginTop: '12px' }}>
                        <button
                          type="submit"
                          className="btn-primary"
                          disabled={isBusy}
                        >
                          {isBusy ? 'Saving...' : 'Save quotas'}
                        </button>
                        <button
                          type="button"
                          className="btn-quiet"
                          onClick={() => setEditingOrgId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
