import { defineAuth } from '@aws-amplify/backend';
import { manageVolunteers } from '../functions/manage-volunteers/resource';
import { preSignUp } from '../functions/pre-signup/resource';
import { postConfirmation } from '../functions/post-confirmation/resource';

/**
 * Cognito User Pool with email sign-in, self sign-up (verified email OTP),
 * Turnstile PreSignUp check, PostConfirmation org provisioning, and per-org groups.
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
  triggers: {
    preSignUp,
    postConfirmation,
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
    allow.resource(postConfirmation).to([
      'createGroup',
      'addUserToGroup',
    ]),
  ],
});
