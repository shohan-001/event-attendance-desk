import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { manageVolunteers } from './functions/manage-volunteers/resource';

const backend = defineBackend({
  auth,
  data,
  manageVolunteers,
});

// Disable self sign-up until Stage 3 (multi-tenant self-signup + Turnstile).
const { cfnUserPool } = backend.auth.resources.cfnResources;
cfnUserPool.addPropertyOverride('AdminCreateUserConfig', {
  AllowAdminCreateUserOnly: true,
});

// Switch Cognito email delivery to Amazon SES once SES_IDENTITY_ARN is set
// in Amplify Hosting environment variables (ap-south-1).
const sesIdentityArn = process.env.SES_IDENTITY_ARN?.trim();
const sesFromEmail =
  process.env.SES_FROM_EMAIL?.trim() ||
  'Attendance Desk <noreply@events.isharaka.tech>';

if (sesIdentityArn) {
  cfnUserPool.emailConfiguration = {
    emailSendingAccount: 'DEVELOPER',
    sourceArn: sesIdentityArn,
    from: sesFromEmail,
  };
}
