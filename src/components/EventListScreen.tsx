import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getDataClient } from '../lib/amplify';
import type { EventRecord, UserProfile } from '../types/models';

interface EventListScreenProps {
  profile: UserProfile;
  onSelectEvent: (event: EventRecord) => void;
}

export function EventListScreen({
  profile,
  onSelectEvent,
}: EventListScreenProps) {
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newDate, setNewDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [creating, setCreating] = useState(false);

  const loadEvents = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const client = getDataClient();
      const res = await client.models.Event.list({ authMode: 'userPool' });
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      const list: EventRecord[] = (res.data ?? []).map((item) => ({
        id: item.id,
        name: item.name,
        date: item.date,
        originalHeaders: item.originalHeaders,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      }));
      list.sort((a, b) => b.date.localeCompare(a.date));
      setEvents(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load events.');
    } finally {
      setLoading(false);
    }
  }, []);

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
      const res = await client.models.Event.create(
        {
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
      await loadEvents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create event.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <h2 style={{ margin: 0 }}>Events</h2>
        <button type="button" onClick={() => void loadEvents()} disabled={loading}>
          Refresh
        </button>
      </div>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {profile.isAdmin && (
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

            <div>
              <button
                type="submit"
                className="btn-primary"
                disabled={creating || !newName.trim() || !newDate}
              >
                {creating ? 'Creating...' : 'Create event'}
              </button>
            </div>
          </form>
        </section>
      )}

      {loading ? (
        <div className="empty-state">Loading events...</div>
      ) : events.length === 0 ? (
        <div className="empty-state">
          No events yet.
          {profile.isAdmin
            ? ' Create an event above to start importing attendees.'
            : ' Ask an admin to create an event.'}
        </div>
      ) : (
        <ul className="list">
          {events.map((ev) => (
            <li key={ev.id} className="list-item">
              <button
                type="button"
                className="event-open-btn"
                onClick={() => onSelectEvent(ev)}
              >
                <span>
                  <strong>{ev.name}</strong>
                </span>
                <span className="muted">{ev.date}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
