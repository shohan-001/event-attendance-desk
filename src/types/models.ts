export type UserRole = 'Admin' | 'Volunteer';

export interface UserProfile {
  username: string;
  email: string;
  displayName: string;
  groups: string[];
  isAdmin: boolean;
  isVolunteer: boolean;
}

export interface EventRecord {
  id: string;
  name: string;
  date: string;
  archived?: boolean | null;
  checkpoints?: (string | null)[] | null;
  originalHeaders?: (string | null)[] | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface CheckpointMarkRecord {
  eventId: string;
  markKey: string;
  checkpoint: string;
  studentNumber: string;
  marked: boolean;
  markedAt?: string | null;
  markedBy?: string | null;
}

export interface AttendeeRecord {
  eventId: string;
  studentNumber: string;
  name: string;
  gender?: string | null;
  rsvp?: string | null;
  rsvpOriginal?: string | null;
  foodPreference?: string | null;
  present: boolean;
  checkedInAt?: string | null;
  checkedInBy?: string | null;
  walkIn: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AttendeeContactRecord {
  eventId: string;
  studentNumber: string;
  email?: string | null;
  phone?: string | null;
  originalRow?: Record<string, string> | string | null;
}

export type PresenceFilter = 'all' | 'present' | 'not_arrived';

export interface ActiveDrilldownFilter {
  label: string;
  predicate: (attendee: AttendeeRecord) => boolean;
}

export type ConnectionStatus = 'connected' | 'reconnecting' | 'offline';
