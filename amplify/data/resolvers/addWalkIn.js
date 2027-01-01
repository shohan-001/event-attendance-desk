import { util } from '@aws-appsync/utils';

function resolveCallerTenant(identity) {
  const claims = (identity && identity.claims) || {};
  const rawGroups =
    (identity && identity.groups) || claims['cognito:groups'] || [];
  const groups = Array.isArray(rawGroups) ? rawGroups : [];

  const isGlobal = groups.includes('SuperAdmin') || groups.includes('Admin');
  const isLegacyVolunteer = groups.includes('Volunteer');

  let orgId = null;
  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i];
    if (typeof g === 'string' && g.startsWith('org_')) {
      if (g.endsWith('_admin')) {
        orgId = g.slice(4, g.length - 6);
        break;
      }
      if (g.endsWith('_volunteer')) {
        orgId = g.slice(4, g.length - 10);
        break;
      }
    }
  }

  if (!isGlobal && !isLegacyVolunteer && !orgId) {
    util.unauthorized();
  }

  return {
    isGlobal,
    orgId,
    adminGroup: orgId ? `org_${orgId}_admin` : null,
    volunteerGroup: orgId ? `org_${orgId}_volunteer` : null,
  };
}

export function request(ctx) {
  const tenant = resolveCallerTenant(ctx.identity);
  const eventId = (ctx.args.eventId || '').trim();
  const name = (ctx.args.name || '').trim();

  if (!eventId || !name) {
    util.error('eventId and name are required', 'VALIDATION_ERROR');
  }

  const rawStudentNumber = (ctx.args.studentNumber || '').trim().toUpperCase();
  const studentNumber =
    rawStudentNumber || `WALKIN-${util.autoId().slice(0, 8).toUpperCase()}`;

  const claims = (ctx.identity && ctx.identity.claims) || {};
  const volunteer =
    claims.name ||
    claims.email ||
    (ctx.identity && ctx.identity.username) ||
    'Volunteer';
  const now = util.time.nowISO8601();

  const item = {
    eventId,
    studentNumber,
    name,
    gender: (ctx.args.gender || '').trim(),
    rsvp: 'No reply',
    rsvpOriginal: '',
    foodPreference: (ctx.args.foodPreference || '').trim(),
    present: true,
    checkedInAt: now,
    checkedInBy: volunteer,
    walkIn: true,
    createdAt: now,
    updatedAt: now,
    __typename: 'Attendee',
  };

  if (tenant.orgId) {
    item.orgId = tenant.orgId;
    item.adminGroup = tenant.adminGroup;
    item.volunteerGroup = tenant.volunteerGroup;
  }

  return {
    operation: 'PutItem',
    key: util.dynamodb.toMapValues({ eventId, studentNumber }),
    attributeValues: util.dynamodb.toMapValues(item),
    condition: {
      expression:
        'attribute_not_exists(#eventId) AND attribute_not_exists(#studentNumber)',
      expressionNames: {
        '#eventId': 'eventId',
        '#studentNumber': 'studentNumber',
      },
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      util.error(
        'An attendee with that student number already exists for this event',
        'DUPLICATE_STUDENT_NUMBER'
      );
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
