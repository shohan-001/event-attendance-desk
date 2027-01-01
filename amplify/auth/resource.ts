import { defineAuth } from '@aws-amplify/backend';
import { manageVolunteers } from '../functions/manage-volunteers/resource';

/**
 * Cognito User Pool with email sign-in and two role groups: Admin and Volunteer.
 * Self sign-up is disabled via CDK override in amplify/backend.ts.
 * Least-privilege IAM access is granted to manageVolunteers for this User Pool only.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
  userAttributes: {
    fullname: {
      mutable: true,
      required: false,
    },
  },
  groups: ['SuperAdmin', 'Admin', 'Volunteer'],
  access: (allow) => [
    allow.resource(manageVolunteers).to([
      'listUsers',
      'listUsersInGroup',
      'getUser',
      'createUser',
      'createGroup',
      'addUserToGroup',
      'listGroupsForUser',
      'disableUser',
      'enableUser',
      'resetUserPassword',
      'setUserPassword',
    ]),
  ],
});
