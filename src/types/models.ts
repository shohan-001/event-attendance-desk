export type UserRole = 'SuperAdmin' | 'Admin' | 'Volunteer';

export interface OrganizationRecord {
  id: string;
  name: string;
  ownerEmail: string;
  status: string;
  maxEvents: number;
  maxAttendeesPerEvent: number;
  maxVolunteers: number;
  adminGroup: string;
  volunteerGroup: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface UserProfile {
  username: string;
  email: string;
  displayName: string;
  groups: string[];
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isVolunteer: boolean;
  orgId: string | null;
  adminGroup: string | null;
  volunteerGroup: string | null;
}

export type WalkInFieldKey =
  | 'studentNumber'
  | 'foodPreference'
  | 'gender'
  | 'email'
  | 'phone';

export const DEFAULT_WALKIN_FIELDS: WalkInFieldKey[] = [
  'studentNumber',
  'foodPreference',
  'gender',
];

export interface EventRecord {
  id: string;
  orgId?: string | null;
  adminGroup?: string | null;
  volunteerGroup?: string | null;
  name: string;
  date: string;
  archived?: boolean | null;
  checkpoints?: (string | null)[] | null;
  walkInFields?: (string | null)[] | null;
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
