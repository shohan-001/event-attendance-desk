import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { manageVolunteers } from './functions/manage-volunteers/resource';
import { preSignUp } from './functions/pre-signup/resource';
import { postConfirmation } from './functions/post-confirmation/resource';
import { broadcastEmail } from './functions/broadcast-email/resource';

const backend = defineBackend({
  auth,
  data,
  manageVolunteers,
  preSignUp,
  postConfirmation,
  broadcastEmail,
});

// Public self-signup is enabled (protected by Turnstile PreSignUp + email verification).
const { cfnUserPool } = backend.auth.resources.cfnResources;
cfnUserPool.addPropertyOverride('AdminCreateUserConfig', {
  AllowAdminCreateUserOnly: false,
});

// Optional Amazon SES configuration if SES_IDENTITY_ARN is set in Amplify env vars.
const sesIdentityArn = process.env.SES_IDENTITY_ARN?.trim();
const sesFromEmail =
  process.env.SES_FROM_EMAIL?.trim() ||
  'DeskPass <noreply@mail.isharaka.tech>';

if (sesIdentityArn) {
  cfnUserPool.emailConfiguration = {
    emailSendingAccount: 'DEVELOPER',
    sourceArn: sesIdentityArn,
    from: sesFromEmail,
  };
}

// Least-privilege DynamoDB access & env vars for PostConfirmation and BroadcastEmail
const orgTable = backend.data.resources.tables['Organization'];
if (orgTable) {
  orgTable.grantWriteData(backend.postConfirmation.resources.lambda);
  orgTable.grantReadData(backend.broadcastEmail.resources.lambda);

  backend.postConfirmation.addEnvironment(
    'ORGANIZATION_TABLE_NAME',
    orgTable.tableName
  );
  backend.broadcastEmail.addEnvironment(
    'ORGANIZATION_TABLE_NAME',
    orgTable.tableName
  );
}

const resendApiKey = process.env.RESEND_API_KEY?.trim() ?? '';
const resendFrom =
  process.env.RESEND_FROM_EMAIL?.trim() ||
  'DeskPass <noreply@mail.isharaka.tech>';
const appUrl = process.env.APP_URL?.trim() || 'https://events.isharaka.tech';
const turnstileSecret = process.env.TURNSTILE_SECRET_KEY?.trim() ?? '';

backend.postConfirmation.addEnvironment('RESEND_API_KEY', resendApiKey);
backend.postConfirmation.addEnvironment('RESEND_FROM_EMAIL', resendFrom);
backend.postConfirmation.addEnvironment('APP_URL', appUrl);

backend.broadcastEmail.addEnvironment('RESEND_API_KEY', resendApiKey);
backend.broadcastEmail.addEnvironment('RESEND_FROM_EMAIL', resendFrom);
backend.broadcastEmail.addEnvironment('APP_URL', appUrl);

backend.preSignUp.addEnvironment('TURNSTILE_SECRET_KEY', turnstileSecret);
