import { randomBytes } from 'node:crypto';
import {
  AdminAddUserToGroupCommand,
  CognitoIdentityProviderClient,
  CreateGroupCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { renderWelcomeEmail } from '../shared/emailTemplates';
import { sendResendEmail } from '../shared/resend';

const cognito = new CognitoIdentityProviderClient({});
const dynamodb = new DynamoDBClient({});

const DEFAULT_MAX_EVENTS = 3;
const DEFAULT_MAX_ATTENDEES = 500;
const DEFAULT_MAX_VOLUNTEERS = 10;

interface PostConfirmationEvent {
  triggerSource: string;
  userPoolId: string;
  userName: string;
  request: {
    userAttributes?: Record<string, string>;
    clientMetadata?: Record<string, string>;
  };
}

async function ensureGroup(
  userPoolId: string,
  groupName: string,
  description: string
) {
  try {
    await cognito.send(
      new CreateGroupCommand({
        UserPoolId: userPoolId,
        GroupName: groupName,
        Description: description,
      })
    );
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name !== 'GroupExistsException') {
      throw err;
    }
  }
}

export const handler = async (event: PostConfirmationEvent) => {
  if (event.triggerSource !== 'PostConfirmation_ConfirmSignUp') {
    return event;
  }

  const attrs = event.request.userAttributes ?? {};
  const email = (attrs.email || '').trim().toLowerCase();
  const organizerName = (attrs.name || '').trim() || email.split('@')[0] || 'Organizer';
  const clubName =
    (event.request.clientMetadata?.clubName || '').trim() ||
    `${organizerName}'s Workspace`;

  const orgId = randomBytes(6).toString('hex');
  const adminGroup = `org_${orgId}_admin`;
  const volunteerGroup = `org_${orgId}_volunteer`;

  await ensureGroup(
    event.userPoolId,
    adminGroup,
    `Admins for organization ${orgId}`
  );
  await ensureGroup(
    event.userPoolId,
    volunteerGroup,
    `Volunteers for organization ${orgId}`
  );

  await cognito.send(
    new AdminAddUserToGroupCommand({
      UserPoolId: event.userPoolId,
      Username: event.userName,
      GroupName: adminGroup,
    })
  );

  const tableName = process.env.ORGANIZATION_TABLE_NAME?.trim();
  if (tableName) {
    const now = new Date().toISOString();
    await dynamodb.send(
      new PutItemCommand({
        TableName: tableName,
        Item: {
          id: { S: orgId },
          name: { S: clubName },
          ownerEmail: { S: email },
          status: { S: 'active' },
          maxEvents: { N: String(DEFAULT_MAX_EVENTS) },
          maxAttendeesPerEvent: { N: String(DEFAULT_MAX_ATTENDEES) },
          maxVolunteers: { N: String(DEFAULT_MAX_VOLUNTEERS) },
          adminGroup: { S: adminGroup },
          volunteerGroup: { S: volunteerGroup },
          createdAt: { S: now },
          updatedAt: { S: now },
          __typename: { S: 'Organization' },
        },
      })
    );
  }

  if (email) {
    const appUrl =
      process.env.APP_URL?.trim() || 'https://events.isharaka.tech';
    const welcome = renderWelcomeEmail({
      organizerName,
      clubName,
      appUrl,
      maxEvents: DEFAULT_MAX_EVENTS,
      maxAttendees: DEFAULT_MAX_ATTENDEES,
      maxVolunteers: DEFAULT_MAX_VOLUNTEERS,
    });
    await sendResendEmail({
      to: email,
      subject: welcome.subject,
      html: welcome.html,
      text: welcome.text,
    });
  }

  return event;
};
