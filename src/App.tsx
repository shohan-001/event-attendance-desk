import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { signOut } from 'aws-amplify/auth';
import { isAmplifyConfigured, loadUserProfile } from './lib/amplify';
import { useEventAttendees } from './hooks/useEventAttendees';
import { SignInScreen } from './components/SignInScreen';
import { EventListScreen } from './components/EventListScreen';
import { CheckInScreen } from './components/CheckInScreen';
import { SummaryScreen } from './components/SummaryScreen';
import { HelpDialog } from './components/HelpDialog';
import { InviteDialog, type InviteCredential } from './components/InviteDialog';
import type {
  ActiveDrilldownFilter,
  EventRecord,
  UserProfile,
} from './types/models';

const AdminScreen = lazy(() =>
  import('./components/AdminScreen').then((m) => ({ default: m.AdminScreen }))
);

type EventTab = 'checkin' | 'summary' | 'admin';

const GUIDE_STORAGE_KEY = 'attendance_desk_guide_seen_v1';

function getFirstName(profile: UserProfile): string {
  const raw = (profile.displayName || profile.email || profile.username).trim();
  if (raw.includes('@')) {
    return raw.split('@')[0];
  }
  return raw.split(/\s+/)[0] || raw;
}

function TabIcon({ tab }: { tab: EventTab }) {
  if (tab === 'checkin') {
    return (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path
          d="M4 10.5L8 14.5L16 6"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (tab === 'summary') {
    return (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect x="3" y="10" width="3" height="7" stroke="currentColor" strokeWidth="1.6" />
        <rect x="8.5" y="6" width="3" height="11" stroke="currentColor" strokeWidth="1.6" />
        <rect x="14" y="3" width="3" height="14" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="3" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M10 3V5M10 15V17M3 10H5M15 10H17M5.1 5.1L6.5 6.5M13.5 13.5L14.9 14.9M14.9 5.1L13.5 6.5M6.5 13.5L5.1 14.9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AccountMenu({
  profile,
  onOpenHelp,
  onOpenInvite,
  onSignOut,
}: {
  profile: UserProfile;
  onOpenHelp: () => void;
  onOpenInvite: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="btn-quiet"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{getFirstName(profile)}</span>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M4 6L8 10L12 6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div className="menu-dropdown" role="menu">
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onOpenHelp();
            }}
          >
            Help &amp; install guide
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onOpenInvite();
            }}
          >
            Invite (QR &amp; link)
          </button>
          <div className="menu-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="menu-item menu-item-danger"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function EventWorkspace({
  event,
  profile,
  onBack,
  onEventUpdated,
  onOpenInvite,
}: {
  event: EventRecord;
  profile: UserProfile;
  onBack: () => void;
  onEventUpdated: (ev: EventRecord) => void;
  onOpenInvite: (credential?: InviteCredential) => void;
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

      <main className="main-container has-bottom-nav">
        <div className="event-header">
          <div className="event-header-left">
            <button
              type="button"
              className="btn-quiet"
              onClick={onBack}
              style={{ padding: '0 12px' }}
            >
              Events
            </button>
            <div style={{ minWidth: 0 }}>
              <h2 className="event-header-title">{event.name}</h2>
              <div className="event-header-date">{event.date}</div>
            </div>
          </div>
        </div>

        <nav className="desktop-tabs" role="tablist" aria-label="Event views">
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
            isAdmin={profile.isAdmin}
            attendees={attendees}
            loading={loading}
            error={error}
            drilldownFilter={drilldownFilter}
            onClearDrilldown={() => setDrilldownFilter(null)}
            onServerRecord={applyServerRecord}
            onRefetch={refetch}
            onGoToImport={profile.isAdmin ? () => setTab('admin') : undefined}
          />
        )}

        {tab === 'summary' && (
          <SummaryScreen
            attendees={attendees}
            loading={loading}
            isAdmin={profile.isAdmin}
            onDrilldown={handleDrilldown}
            onGoToCheckIn={() => setTab('checkin')}
            onGoToImport={profile.isAdmin ? () => setTab('admin') : undefined}
          />
        )}

        {tab === 'admin' && profile.isAdmin && (
          <Suspense
            fallback={
              <div className="empty-state">
                <p className="empty-state-title">Loading Admin tools...</p>
              </div>
            }
          >
            <AdminScreen
              event={event}
              profile={profile}
              attendees={attendees}
              onEventUpdated={onEventUpdated}
              onEventDeleted={onBack}
              onRefetch={refetch}
              onOpenInvite={onOpenInvite}
            />
          </Suspense>
        )}
      </main>

      <nav className="bottom-nav" role="tablist" aria-label="Event views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'checkin'}
          onClick={() => setTab('checkin')}
        >
          <TabIcon tab="checkin" />
          <span>Check-in</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'summary'}
          onClick={() => setTab('summary')}
        >
          <TabIcon tab="summary" />
          <span>Summary</span>
        </button>
        {profile.isAdmin && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'admin'}
            onClick={() => setTab('admin')}
          >
            <TabIcon tab="admin" />
            <span>Admin</span>
          </button>
        )}
      </nav>
    </>
  );
}

export function App() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<EventRecord | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [isFirstVisitGuide, setIsFirstVisitGuide] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteCredential, setInviteCredential] =
    useState<InviteCredential | null>(null);

  function openInviteDialog(credential?: InviteCredential) {
    setInviteCredential(credential ?? null);
    setShowInvite(true);
  }

  const refreshProfile = useCallback(async () => {
    setCheckingAuth(true);
    const loaded = await loadUserProfile();
    setProfile(loaded);
    setCheckingAuth(false);
    if (loaded) {
      try {
        if (window.localStorage.getItem(GUIDE_STORAGE_KEY) !== '1') {
          setIsFirstVisitGuide(true);
          setShowHelp(true);
        }
      } catch {
        // Ignore storage restrictions
      }
    }
  }, []);

  useEffect(() => {
    if (!isAmplifyConfigured) {
      setCheckingAuth(false);
      return;
    }
    void refreshProfile();
  }, [refreshProfile]);

  function handleCloseHelp() {
    setShowHelp(false);
    setIsFirstVisitGuide(false);
    try {
      window.localStorage.setItem(GUIDE_STORAGE_KEY, '1');
    } catch {
      // Ignore storage restrictions
    }
  }

  async function handleSignOut() {
    await signOut();
    setSelectedEvent(null);
    setProfile(null);
  }

  if (!isAmplifyConfigured) {
    return (
      <div className="auth-page">
        <main className="auth-card">
          <div className="auth-header">
            <h1>Backend not configured</h1>
            <p className="auth-subtitle">
              Run <code>npx ampx sandbox</code> to generate{' '}
              <code>amplify_outputs.json</code>, then reload this page.
            </p>
          </div>
        </main>
      </div>
    );
  }

  if (checkingAuth) {
    return (
      <main className="main-container">
        <div className="empty-state">
          <p className="empty-state-title">Checking session...</p>
        </div>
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
          <div className="topbar-actions">
            <button
              type="button"
              className="btn-quiet"
              onClick={() => void handleSignOut()}
            >
              Sign out
            </button>
          </div>
        </header>
        <main className="main-container">
          <div className="banner banner-error">
            Your account is not assigned to the Volunteer or Admin group. Ask an
            administrator to add you to a group.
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
        </div>
        <div className="topbar-actions">
          <AccountMenu
            profile={profile}
            onOpenHelp={() => {
              setIsFirstVisitGuide(false);
              setShowHelp(true);
            }}
            onOpenInvite={() => openInviteDialog()}
            onSignOut={() => void handleSignOut()}
          />
        </div>
      </header>

      {!selectedEvent ? (
        <main className="main-container">
          <EventListScreen
            profile={profile}
            autoEnterSingleActive
            onSelectEvent={(ev) => setSelectedEvent(ev)}
            onOpenInstallHelp={() => {
              setIsFirstVisitGuide(false);
              setShowHelp(true);
            }}
          />
        </main>
      ) : (
        <EventWorkspace
          event={selectedEvent}
          profile={profile}
          onBack={() => setSelectedEvent(null)}
          onEventUpdated={(updated) => setSelectedEvent(updated)}
          onOpenInvite={(cred) => openInviteDialog(cred)}
        />
      )}

      {showHelp && (
        <HelpDialog firstVisit={isFirstVisitGuide} onClose={handleCloseHelp} />
      )}

      {showInvite && (
        <InviteDialog
          credential={inviteCredential}
          onClose={() => {
            setShowInvite(false);
            setInviteCredential(null);
          }}
        />
      )}
    </div>
  );
}

export default App;
