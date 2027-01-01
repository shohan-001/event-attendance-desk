import { DynamoDBClient, ScanCommand } from '@aws-sdk/client-dynamodb';
import { renderBroadcastEmail } from '../shared/emailTemplates';
import { sendResendEmail } from '../shared/resend';

const dynamodb = new DynamoDBClient({});

interface AppSyncIdentity {
  username?: string;
  groups?: string[] | null;
  claims?: Record<string, unknown>;
}

interface AppSyncEvent {
  arguments: {
    subject?: string;
    heading?: string;
    body?: string;
    ctaLabel?: string;
    ctaUrl?: string;
    testOnly?: boolean;
  };
  identity?: AppSyncIdentity;
}

function assertSuperAdmin(identity?: AppSyncIdentity): { email: string } {
  const claimGroups = identity?.claims?.['cognito:groups'];
  const groups = Array.isArray(identity?.groups)
    ? identity.groups
    : Array.isArray(claimGroups)
      ? (claimGroups as string[])
      : [];

  if (!groups.includes('SuperAdmin') && !groups.includes('Admin')) {
    throw new Error('Unauthorized: SuperAdmin access required.');
  }

  const email = String(identity?.claims?.email ?? '').trim().toLowerCase();
  return { email };
}

async function listActiveOwnerEmails(tableName: string): Promise<string[]> {
  const emails = new Set<string>();
  let lastKey: Record<string, { S?: string }> | undefined;

  do {
    const res = await dynamodb.send(
      new ScanCommand({
        TableName: tableName,
        ProjectionExpression: 'ownerEmail, #st',
        ExpressionAttributeNames: { '#st': 'status' },
        ExclusiveStartKey: lastKey as never,
      })
    );

    for (const item of res.Items ?? []) {
      const status = item.status?.S ?? 'active';
      const email = (item.ownerEmail?.S ?? '').trim().toLowerCase();
      if (status !== 'suspended' && email && email.includes('@')) {
        emails.add(email);
      }
    }
    lastKey = res.LastEvaluatedKey as typeof lastKey;
  } while (lastKey);

  return Array.from(emails);
}

export const handler = async (event: AppSyncEvent) => {
  const caller = assertSuperAdmin(event.identity);

  if (!process.env.RESEND_API_KEY?.trim()) {
    throw new Error(
      'RESEND_API_KEY is not configured in Amplify Hosting environment variables.'
    );
  }

  const subject = String(event.arguments.subject ?? '').trim();
  const heading = String(event.arguments.heading ?? '').trim() || subject;
  const body = String(event.arguments.body ?? '').trim();
  const ctaLabel = String(event.arguments.ctaLabel ?? '').trim();
  const ctaUrl = String(event.arguments.ctaUrl ?? '').trim();
  const testOnly = Boolean(event.arguments.testOnly);

  if (!subject || !body) {
    throw new Error('Subject and message body are required.');
  }

  const appUrl = process.env.APP_URL?.trim() || 'https://events.isharaka.tech';
  const rendered = renderBroadcastEmail({
    subject,
    heading,
    body,
    ctaLabel: ctaLabel || undefined,
    ctaUrl: ctaUrl || undefined,
    appUrl,
  });

  let recipients: string[] = [];
  if (testOnly) {
    if (!caller.email) {
      throw new Error(
        'Your admin account does not have an email claim in the token. Send the ID token or use a verified email.'
      );
    }
    recipients = [caller.email];
  } else {
    const tableName = process.env.ORGANIZATION_TABLE_NAME?.trim();
    if (!tableName) {
      throw new Error('ORGANIZATION_TABLE_NAME is not configured.');
    }
    recipients = await listActiveOwnerEmails(tableName);
  }

  if (recipients.length === 0) {
    return {
      sentCount: 0,
      failedCount: 0,
      totalRecipients: 0,
      message: 'No active organization owner emails found.',
    };
  }

  let sentCount = 0;
  let failedCount = 0;

  for (const to of recipients) {
    const result = await sendResendEmail({
      to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
    if (result.sent) {
      sentCount += 1;
    } else {
      failedCount += 1;
    }
  }

  return {
    sentCount,
    failedCount,
    totalRecipients: recipients.length,
    message: testOnly
      ? `Sent test broadcast to ${recipients[0]}.`
      : `Sent to ${sentCount} of ${recipients.length} organization owners.`,
  };
};
