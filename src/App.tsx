import { useCallback, useEffect, useState } from 'react';
import { signOut } from 'aws-amplify/auth';
import { isAmplifyConfigured, loadUserProfile } from './lib/amplify';
import { useEventAttendees } from './hooks/useEventAttendees';
import { SignInScreen } from './components/SignInScreen';
import { EventListScreen } from './components/EventListScreen';
import { CheckInScreen } from './components/CheckInScreen';
import { SummaryScreen } from './components/SummaryScreen';
import { AdminScreen } from './components/AdminScreen';
import type {
  ActiveDrilldownFilter,
  EventRecord,
  UserProfile,
} from './types/models';

type EventTab = 'checkin' | 'summary' | 'admin';

function EventWorkspace({
  event,
  profile,
  onBack,
  onEventUpdated,
}: {
  event: EventRecord;
  profile: UserProfile;
  onBack: () => void;
  onEventUpdated: (ev: EventRecord) => void;
}) {
  const [tab, setTab] = useState<EventTab>('checkin');
  const [drilldownFilter, setDrilldownFilter] =
    useState<ActiveDrilldownFilter | null>(null);

  const {
    attendees,
    loading,
    error,
    connectionStatus,
    refetch,
    applyServerRecord,
  } = useEventAttendees(event.id);

  function handleDrilldown(filter: ActiveDrilldownFilter) {
    setDrilldownFilter(filter);
    setTab('checkin');
  }

  return (
    <>
      {connectionStatus !== 'connected' && (
        <div className="connection-bar" role="status" aria-live="polite">
          <span>
            {connectionStatus === 'offline'
              ? 'Offline. Changes cannot be saved until you reconnect.'
              : 'Reconnecting to live updates...'}
          </span>
          <button type="button" onClick={() => void refetch()}>
            Retry
          </button>
        </div>
      )}

      <main className="main-container">
        <div className="row-between" style={{ marginBottom: '12px' }}>
          <div className="row">
            <button type="button" onClick={onBack}>
              All events
            </button>
            <div>
              <strong>{event.name}</strong>{' '}
              <span className="muted">({event.date})</span>
            </div>
          </div>
        </div>

        <nav className="tabs" role="tablist" aria-label="Event views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'checkin'}
            onClick={() => setTab('checkin')}
          >
            Check-in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'summary'}
            onClick={() => setTab('summary')}
          >
            Summary
          </button>
          {profile.isAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'admin'}
              onClick={() => setTab('admin')}
            >
              Admin
            </button>
          )}
        </nav>

        {tab === 'checkin' && (
          <CheckInScreen
            eventId={event.id}
            volunteerName={profile.displayName}
            attendees={attendees}
            loading={loading}
            error={error}
            drilldownFilter={drilldownFilter}
            onClearDrilldown={() => setDrilldownFilter(null)}
            onServerRecord={applyServerRecord}
            onRefetch={refetch}
          />
        )}

        {tab === 'summary' && (
          <SummaryScreen
            attendees={attendees}
            loading={loading}
            onDrilldown={handleDrilldown}
          />
        )}

        {tab === 'admin' && profile.isAdmin && (
          <AdminScreen
            event={event}
            attendees={attendees}
            onEventUpdated={onEventUpdated}
            onEventDeleted={onBack}
            onRefetch={refetch}
          />
        )}
      </main>
    </>
  );
}

export function App() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<EventRecord | null>(null);

  const refreshProfile = useCallback(async () => {
    setCheckingAuth(true);
    const loaded = await loadUserProfile();
    setProfile(loaded);
    setCheckingAuth(false);
  }, []);

  useEffect(() => {
    if (!isAmplifyConfigured) {
      setCheckingAuth(false);
      return;
    }
    void refreshProfile();
  }, [refreshProfile]);

  async function handleSignOut() {
    await signOut();
    setSelectedEvent(null);
    setProfile(null);
  }

  if (!isAmplifyConfigured) {
    return (
      <main className="auth-container">
        <h1>Backend not configured</h1>
        <p className="muted">
          Run <code>npx ampx sandbox</code> to generate{' '}
          <code>amplify_outputs.json</code>, then reload this page.
        </p>
      </main>
    );
  }

  if (checkingAuth) {
    return (
      <main className="main-container">
        <div className="empty-state">Checking session...</div>
      </main>
    );
  }

  if (!profile) {
    return <SignInScreen onSignedIn={refreshProfile} />;
  }

  if (!profile.isVolunteer && !profile.isAdmin) {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div className="topbar-title">
            <h1>Attendance Desk</h1>
          </div>
          <button type="button" onClick={() => void handleSignOut()}>
            Sign out
          </button>
        </header>
        <main className="main-container">
          <div className="banner banner-error">
            Your account is not assigned to the Volunteer or Admin group. Ask an
            administrator to add you to a group in Cognito.
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-title">
          <h1>Attendance Desk</h1>
          <span className="muted">
            {profile.displayName} ({profile.isAdmin ? 'Admin' : 'Volunteer'})
          </span>
        </div>
        <button type="button" onClick={() => void handleSignOut()}>
          Sign out
        </button>
      </header>

      {!selectedEvent ? (
        <main className="main-container">
          <EventListScreen
            profile={profile}
            onSelectEvent={(ev) => setSelectedEvent(ev)}
          />
        </main>
      ) : (
        <EventWorkspace
          event={selectedEvent}
          profile={profile}
          onBack={() => setSelectedEvent(null)}
          onEventUpdated={(updated) => setSelectedEvent(updated)}
        />
      )}
    </div>
  );
}

export default App;
