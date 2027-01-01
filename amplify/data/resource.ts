import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import { manageVolunteers } from '../functions/manage-volunteers/resource';
import { broadcastEmail } from '../functions/broadcast-email/resource';

const schema = a.schema({
  /**
   * Multi-tenant Organization (club/workspace) with free-tier quotas.
   * Only SuperAdmin (site owner) can list all orgs, edit quotas, or suspend an org.
   * Org members can read their own organization record to check active status/quotas.
   */
  Organization: a
    .model({
      name: a.string().required(),
      ownerEmail: a.string().required(),
      status: a.string().required().default('active'),
      maxEvents: a.integer().required().default(3),
      maxAttendeesPerEvent: a.integer().required().default(500),
      maxVolunteers: a.integer().required().default(10),
      adminGroup: a.string().required(),
      volunteerGroup: a.string().required(),
    })
    .authorization((allow) => [
      allow.group('SuperAdmin'),
      allow.group('Admin'),
      allow.groupDefinedIn('adminGroup').to(['read']),
      allow.groupDefinedIn('volunteerGroup').to(['read']),
    ]),

  Event: a
    .model({
      orgId: a.string(),
      adminGroup: a.string(),
      volunteerGroup: a.string(),
      name: a.string().required(),
      date: a.date().required(),
      archived: a.boolean().default(false),
      checkpoints: a.string().array(),
      walkInFields: a.string().array(),
      originalHeaders: a.string().array(),
      attendees: a.hasMany('Attendee', 'eventId'),
    })
    .authorization((allow) => [
      allow.group('SuperAdmin'),
      allow.group('Admin'),
      allow.group('Volunteer').to(['read']),
      allow.groupDefinedIn('adminGroup'),
      allow.groupDefinedIn('volunteerGroup').to(['read']),
    ]),

  Attendee: a
    .model({
      eventId: a.id().required(),
      studentNumber: a.string().required(),
      orgId: a.string(),
      adminGroup: a.string(),
      volunteerGroup: a.string(),
      name: a.string().required(),
      gender: a.string(),
      rsvp: a.string(),
      rsvpOriginal: a.string(),
      foodPreference: a.string(),
      present: a.boolean().required().default(false),
      checkedInAt: a.datetime(),
      checkedInBy: a.string(),
      walkIn: a.boolean().required().default(false),
      event: a.belongsTo('Event', 'eventId'),
    })
    .identifier(['eventId', 'studentNumber'])
    .authorization((allow) => [
      allow.group('SuperAdmin'),
      allow.group('Admin'),
      allow.group('Volunteer').to(['read']),
      allow.groupDefinedIn('adminGroup'),
      allow.groupDefinedIn('volunteerGroup').to(['read']),
    ]),

  /**
   * Admin-only personal contact info and raw imported row.
   * Keyed 1:1 with Attendee by (eventId, studentNumber).
   * Volunteers have zero access to this model.
   */
  AttendeeContact: a
    .model({
      eventId: a.id().required(),
      studentNumber: a.string().required(),
      orgId: a.string(),
      adminGroup: a.string(),
      email: a.string(),
      phone: a.string(),
      originalRow: a.json(),
    })
    .identifier(['eventId', 'studentNumber'])
    .authorization((allow) => [
      allow.group('SuperAdmin'),
      allow.group('Admin'),
      allow.groupDefinedIn('adminGroup'),
    ]),

  /**
   * Multi-session checkpoint marks (e.g. Lunch, Workshop A).
   * Keyed by (eventId, markKey) where markKey = "<checkpoint>#<studentNumber>".
   * Volunteers read via model and mutate only via conditional markCheckpoint/unmarkCheckpoint.
   */
  CheckpointMark: a
    .model({
      eventId: a.id().required(),
      markKey: a.string().required(),
      orgId: a.string(),
      adminGroup: a.string(),
      volunteerGroup: a.string(),
      checkpoint: a.string().required(),
      studentNumber: a.string().required(),
      marked: a.boolean().required().default(true),
      markedAt: a.datetime(),
      markedBy: a.string(),
    })
    .identifier(['eventId', 'markKey'])
    .authorization((allow) => [
      allow.group('SuperAdmin'),
      allow.group('Admin'),
      allow.group('Volunteer').to(['read']),
      allow.groupDefinedIn('adminGroup'),
      allow.groupDefinedIn('volunteerGroup').to(['read']),
    ]),

  /**
   * Atomic conditional check-in.
   * Requires attribute_exists(eventId) and present != true.
   */
  checkInAttendee: a
    .mutation()
    .arguments({
      eventId: a.id().required(),
      studentNumber: a.string().required(),
    })
    .returns(a.ref('Attendee'))
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        dataSource: a.ref('Attendee'),
        entry: './resolvers/checkInAttendee.js',
      })
    ),

  /**
   * Conditional undo check-in.
   * Resets only present, checkedInAt, and checkedInBy.
   */
  undoCheckIn: a
    .mutation()
    .arguments({
      eventId: a.id().required(),
      studentNumber: a.string().required(),
    })
    .returns(a.ref('Attendee'))
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        dataSource: a.ref('Attendee'),
        entry: './resolvers/undoCheckIn.js',
      })
    ),

  /**
   * Conditional walk-in creation.
   * Prevents overwriting existing attendees and writes model metadata.
   */
  addWalkIn: a
    .mutation()
    .arguments({
      eventId: a.id().required(),
      name: a.string().required(),
      studentNumber: a.string(),
      foodPreference: a.string(),
      gender: a.string(),
    })
    .returns(a.ref('Attendee'))
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        dataSource: a.ref('Attendee'),
        entry: './resolvers/addWalkIn.js',
      })
    ),

  /**
   * Write-only contact capture for newly created walk-ins.
   * Allows volunteers to submit email/phone without granting read or overwrite
   * access to the admin-only AttendeeContact table.
   */
  saveWalkInContact: a
    .mutation()
    .arguments({
      eventId: a.id().required(),
      studentNumber: a.string().required(),
      email: a.string(),
      phone: a.string(),
    })
    .returns(a.boolean())
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        dataSource: a.ref('AttendeeContact'),
        entry: './resolvers/saveWalkInContact.js',
      })
    ),

  /**
   * Real-time subscription for custom volunteer mutations, filtered server-side by eventId.
   */
  onAttendeeActivity: a
    .subscription()
    .for([a.ref('checkInAttendee'), a.ref('undoCheckIn'), a.ref('addWalkIn')])
    .arguments({
      eventId: a.id().required(),
    })
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        entry: './resolvers/onAttendeeActivity.js',
      })
    ),

  /**
   * Atomic conditional checkpoint mark (ID token claims only).
   */
  markCheckpoint: a
    .mutation()
    .arguments({
      eventId: a.id().required(),
      checkpoint: a.string().required(),
      studentNumber: a.string().required(),
    })
    .returns(a.ref('CheckpointMark'))
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        dataSource: a.ref('CheckpointMark'),
        entry: './resolvers/markCheckpoint.js',
      })
    ),

  unmarkCheckpoint: a
    .mutation()
    .arguments({
      eventId: a.id().required(),
      checkpoint: a.string().required(),
      studentNumber: a.string().required(),
    })
    .returns(a.ref('CheckpointMark'))
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        dataSource: a.ref('CheckpointMark'),
        entry: './resolvers/unmarkCheckpoint.js',
      })
    ),

  onCheckpointActivity: a
    .subscription()
    .for([a.ref('markCheckpoint'), a.ref('unmarkCheckpoint')])
    .arguments({
      eventId: a.id().required(),
    })
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        entry: './resolvers/onAttendeeActivity.js',
      })
    ),

  /**
   * Admin-only volunteer account management (backed by Cognito Lambda).
   */
  VolunteerAccount: a.customType({
    username: a.string().required(),
    email: a.string().required(),
    name: a.string(),
    role: a.string().required(),
    status: a.string().required(),
    enabled: a.boolean().required(),
    createdAt: a.string(),
  }),

  CreateVolunteerResult: a.customType({
    account: a.ref('VolunteerAccount').required(),
    temporaryPassword: a.string().required(),
  }),

  ResetVolunteerPasswordResult: a.customType({
    username: a.string().required(),
    mode: a.string().required(),
    temporaryPassword: a.string(),
  }),

  listVolunteers: a
    .query()
    .returns(a.ref('VolunteerAccount').array())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(manageVolunteers)),

  createVolunteer: a
    .mutation()
    .arguments({
      email: a.string().required(),
      name: a.string(),
      role: a.string(),
    })
    .returns(a.ref('CreateVolunteerResult'))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(manageVolunteers)),

  setVolunteerEnabled: a
    .mutation()
    .arguments({
      username: a.string().required(),
      enabled: a.boolean().required(),
    })
    .returns(a.ref('VolunteerAccount'))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(manageVolunteers)),

  resetVolunteerPassword: a
    .mutation()
    .arguments({
      username: a.string().required(),
    })
    .returns(a.ref('ResetVolunteerPasswordResult'))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(manageVolunteers)),

  BroadcastEmailResult: a.customType({
    sentCount: a.integer().required(),
    failedCount: a.integer().required(),
    totalRecipients: a.integer().required(),
    message: a.string().required(),
  }),

  broadcastEmail: a
    .mutation()
    .arguments({
      subject: a.string().required(),
      heading: a.string(),
      body: a.string().required(),
      ctaLabel: a.string(),
      ctaUrl: a.string(),
      testOnly: a.boolean(),
    })
    .returns(a.ref('BroadcastEmailResult'))
    .authorization((allow) => [allow.groups(['SuperAdmin', 'Admin'])])
    .handler(a.handler.function(broadcastEmail)),

  registerOrganization: a
    .mutation()
    .arguments({
      name: a.string(),
    })
    .returns(a.ref('Organization'))
    .authorization((allow) => [allow.authenticated()])
    .handler(
      a.handler.custom({
        dataSource: a.ref('Organization'),
        entry: './resolvers/registerOrganization.js',
      })
    ),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
