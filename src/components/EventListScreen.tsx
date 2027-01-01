import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { getDataClient, getIdToken } from '../lib/amplify';
import type { EventRecord, UserProfile } from '../types/models';

interface EventListScreenProps {
  profile: UserProfile;
  autoEnterSingleActive?: boolean;
  onSelectEvent: (event: EventRecord) => void;
  onOpenInstallHelp?: () => void;
}

interface EventWithCounts extends EventRecord {
  presentCount: number;
  totalCount: number;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sortEventsTodayFirst(events: EventWithCounts[], today: string): EventWithCounts[] {
  return [...events].sort((a, b) => {
    const rank = (d: string) => (d === today ? 0 : d > today ? 1 : 2);
    const ra = rank(a.date);
    const rb = rank(b.date);
    if (ra !== rb) return ra - rb;
    if (ra === 1) return a.date.localeCompare(b.date); // soonest upcoming first
    return b.date.localeCompare(a.date); // most recent past first
  });
}

async function fetchCountsForEvent(
  eventId: string
): Promise<{ presentCount: number; totalCount: number }> {
  const client = getDataClient();
  let presentCount = 0;
  let totalCount = 0;
  let nextToken: string | null | undefined = undefined;

  do {
    const res = (await client.models.Attendee.list({
      eventId,
      limit: 500,
      nextToken: nextToken ?? undefined,
      authMode: 'userPool',
    })) as {
      data?: { present?: boolean | null }[];
      nextToken?: string | null;
    };

    for (const item of res.data ?? []) {
      totalCount += 1;
      if (item?.present) presentCount += 1;
    }
    nextToken = res.nextToken;
  } while (nextToken);

  return { presentCount, totalCount };
}

export function EventListScreen({
  profile,
  autoEnterSingleActive = false,
  onSelectEvent,
  onOpenInstallHelp,
}: EventListScreenProps) {
  const [events, setEvents] = useState<EventWithCounts[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDate, setNewDate] = useState(getTodayIso);
  const [creating, setCreating] = useState(false);

  const autoEnteredRef = useRef(false);
  const today = getTodayIso();

  const loadEvents = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const client = getDataClient();

      // Ensure newly signed-up Org Admin has their Organization record registered
      if (!profile.isSuperAdmin && profile.isAdmin && profile.orgId) {
        try {
          const existingOrg = await client.models.Organization.get(
            { id: profile.orgId },
            { authMode: 'userPool' }
          );
          if (!existingOrg.data) {
            let pendingName = '';
            try {
              pendingName =
                window.localStorage.getItem('deskpass_pending_org_name') ?? '';
              window.localStorage.removeItem('deskpass_pending_org_name');
            } catch {
              // Ignore
            }
            const idToken = await getIdToken();
            await client.mutations.registerOrganization(
              { name: pendingName || undefined },
              { authMode: 'userPool', authToken: idToken }
            );
          }
        } catch {
          // Non-fatal; retried on next load
        }
      }

      const res = await client.models.Event.list({ authMode: 'userPool' });
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      const baseList: EventRecord[] = (res.data ?? []).map((item) => ({
        id: item.id,
        orgId: item.orgId,
        adminGroup: item.adminGroup,
        volunteerGroup: item.volunteerGroup,
        name: item.name,
        date: item.date,
        archived: Boolean(item.archived),
        checkpoints: item.checkpoints,
        walkInFields: item.walkInFields,
        originalHeaders: item.originalHeaders,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      }));

      const withCounts: EventWithCounts[] = await Promise.all(
        baseList.map(async (ev) => {
          try {
            const counts = await fetchCountsForEvent(ev.id);
            return { ...ev, ...counts };
          } catch {
            return { ...ev, presentCount: 0, totalCount: 0 };
          }
        })
      );

      const sorted = sortEventsTodayFirst(withCounts, today);
      setEvents(sorted);

      // A volunteer with only one active (non-archived) event goes straight into it
      if (autoEnterSingleActive && !profile.isAdmin && !autoEnteredRef.current) {
        const nonArchived = sorted.filter((ev) => !ev.archived);
        const activeEvents = nonArchived.filter((ev) => ev.date >= today);
        if (activeEvents.length === 1) {
          autoEnteredRef.current = true;
          onSelectEvent(activeEvents[0]);
        } else if (activeEvents.length === 0 && nonArchived.length === 1) {
          autoEnteredRef.current = true;
          onSelectEvent(nonArchived[0]);
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load events. Check your connection and tap Refresh.'
      );
    } finally {
      setLoading(false);
    }
  }, [autoEnterSingleActive, onSelectEvent, profile.isAdmin, today]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  async function handleCreateEvent(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newDate) return;
    setCreating(true);
    setError(null);
    try {
      const client = getDataClient();

      // Enforce organization active status & active-event quota for non-SuperAdmin orgs
      if (!profile.isSuperAdmin && profile.orgId) {
        const orgRes = await client.models.Organization.get(
          { id: profile.orgId },
          { authMode: 'userPool' }
        );
        const org = orgRes.data;
        if (org?.status === 'suspended') {
          throw new Error(
            'Your organization is currently suspended. Contact the site administrator.'
          );
        }
        const limit = org?.maxEvents ?? 3;
        const currentActive = events.filter((ev) => !ev.archived).length;
        if (currentActive >= limit) {
          throw new Error(
            `Free-tier limit reached (${limit} active events). Archive a past event first.`
          );
        }
      }

      const res = await client.models.Event.create(
        {
          orgId: profile.orgId ?? undefined,
          adminGroup: profile.adminGroup ?? undefined,
          volunteerGroup: profile.volunteerGroup ?? undefined,
          name: newName.trim(),
          date: newDate,
          originalHeaders: [],
        },
        { authMode: 'userPool' }
      );
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      setNewName('');
      setShowCreate(false);
      await loadEvents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create event.');
    } finally {
      setCreating(false);
    }
  }

  const activeEvents = events.filter((ev) => !ev.archived);
  const archivedEvents = events.filter((ev) => Boolean(ev.archived));

  return (
    <div className="stack">
      <div className="row-between">
        <h2 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>Events</h2>
        <div className="row">
          {profile.isAdmin && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => setShowCreate((v) => !v)}
              aria-expanded={showCreate}
            >
              {showCreate ? 'Cancel' : 'New event'}
            </button>
          )}
          <button
            type="button"
            className="btn-quiet"
            onClick={() => void loadEvents()}
            disabled={loading}
          >
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {profile.isAdmin && showCreate && (
        <section className="section">
          <h2>Create event</h2>
          <form onSubmit={handleCreateEvent} className="stack">
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="event-name">Event name</label>
              <input
                id="event-name"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Annual Tech Meetup"
              />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="event-date">Date</label>
              <input
                id="event-date"
                type="date"
                required
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
              />
            </div>

            <div className="row">
              <button
                type="submit"
                className="btn-primary"
                disabled={creating || !newName.trim() || !newDate}
              >
                {creating ? 'Creating...' : 'Create event'}
              </button>
              <button type="button" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {loading ? (
        <div className="empty-state">
          <p className="empty-state-title">Loading events...</p>
        </div>
      ) : activeEvents.length === 0 && archivedEvents.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">No events yet</p>
          <p className="empty-state-body">
            {profile.isAdmin
              ? 'Create your first event to start importing attendees and checking students in.'
              : 'Ask your event admin to create an event, then tap Refresh.'}
          </p>
          {profile.isAdmin ? (
            <button
              type="button"
              className="btn-primary"
              onClick={() => setShowCreate(true)}
            >
              Create first event
            </button>
          ) : (
            <button type="button" onClick={() => void loadEvents()}>
              Refresh
            </button>
          )}
        </div>
      ) : (
        <div className="stack">
          {activeEvents.length === 0 ? (
            <div className="empty-state">
              <p className="empty-state-title">No active events</p>
              <p className="empty-state-body">
                {profile.isAdmin
                  ? 'Create a new event above, or view archived events below.'
                  : 'All events are currently archived.'}
              </p>
            </div>
          ) : (
            <ul className="list">
              {activeEvents.map((ev) => {
                const isToday = ev.date === today;
                const ratio =
                  ev.totalCount > 0 ? ev.presentCount / ev.totalCount : 0;
                return (
                  <li key={ev.id} className="list-item">
                    <button
                      type="button"
                      className="event-card-btn"
                      onClick={() => onSelectEvent(ev)}
                    >
                      <div className="event-card-top">
                        <span className="event-card-name">{ev.name}</span>
                        {isToday && (
                          <span className="event-card-today">Today</span>
                        )}
                      </div>
                      <div className="event-card-meta">
                        <span>{ev.date}</span>
                        <span className="event-card-count">
                          {ev.presentCount} / {ev.totalCount} present
                        </span>
                      </div>
                      <div
                        className="progress-track"
                        style={{ marginBottom: 0 }}
                        aria-hidden="true"
                      >
                        <div
                          className="progress-fill"
                          style={{ '--progress': ratio } as CSSProperties}
                        />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {archivedEvents.length > 0 && (
            <div className="stack" style={{ marginTop: '8px' }}>
              <div className="row-between">
                <span className="muted">
                  Archived events ({archivedEvents.length})
                </span>
                <button
                  type="button"
                  className="btn-quiet"
                  style={{ minHeight: '36px', padding: '0 12px' }}
                  onClick={() => setShowArchived((v) => !v)}
                  aria-expanded={showArchived}
                >
                  {showArchived ? 'Hide archived' : 'Show archived'}
                </button>
              </div>

              {showArchived && (
                <ul className="list">
                  {archivedEvents.map((ev) => {
                    const ratio =
                      ev.totalCount > 0 ? ev.presentCount / ev.totalCount : 0;
                    return (
                      <li key={ev.id} className="list-item">
                        <button
                          type="button"
                          className="event-card-btn is-archived"
                          onClick={() => onSelectEvent(ev)}
                        >
                          <div className="event-card-top">
                            <span className="event-card-name">{ev.name}</span>
                            <span className="attendee-tag">Archived</span>
                          </div>
                          <div className="event-card-meta">
                            <span>{ev.date}</span>
                            <span className="event-card-count">
                              {ev.presentCount} / {ev.totalCount} present
                            </span>
                          </div>
                          <div
                            className="progress-track"
                            style={{ marginBottom: 0 }}
                            aria-hidden="true"
                          >
                            <div
                              className="progress-fill"
                              style={{ '--progress': ratio } as CSSProperties}
                            />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {onOpenInstallHelp && (
        <div className="install-box" style={{ marginTop: '8px' }}>
          <div className="row-between">
            <div>
              <h3 style={{ marginBottom: '2px' }}>Install on your phone</h3>
              <p>Add DeskPass to your home screen for full-screen check-ins.</p>
            </div>
            <button
              type="button"
              className="btn-quiet"
              onClick={onOpenInstallHelp}
            >
              See steps
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
