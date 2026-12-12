import { defineAuth } from '@aws-amplify/backend';

/**
 * Cognito User Pool with email sign-in and two role groups: Admin and Volunteer.
 * Self sign-up is disabled via CDK override in amplify/backend.ts.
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
  groups: ['Admin', 'Volunteer'],
});
