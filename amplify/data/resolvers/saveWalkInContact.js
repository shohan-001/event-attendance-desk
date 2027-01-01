import { util } from '@aws-appsync/utils';

function resolveCallerTenant(identity) {
  const claims = (identity && identity.claims) || {};
  const groups =
    (identity && identity.groups) || claims['cognito:groups'] || [];

  let isGlobal = false;
  let isLegacyVolunteer = false;
  let orgId = null;

  for (const g of groups) {
    if (g === 'SuperAdmin' || g === 'Admin') {
      isGlobal = true;
    } else if (g === 'Volunteer') {
      isLegacyVolunteer = true;
    } else if (!orgId && g && g.startsWith('org_')) {
      if (g.endsWith('_admin')) {
        orgId = g.slice(4, g.length - 6);
      } else if (g.endsWith('_volunteer')) {
        orgId = g.slice(4, g.length - 10);
      }
    }
  }

  if (!isGlobal && !isLegacyVolunteer && !orgId) {
    util.unauthorized();
  }

  return {
    orgId,
    adminGroup: orgId ? `org_${orgId}_admin` : null,
  };
}

export function request(ctx) {
  const tenant = resolveCallerTenant(ctx.identity);
  const eventId = (ctx.args.eventId || '').trim();
  const studentNumber = (ctx.args.studentNumber || '').trim().toUpperCase();
  const email = (ctx.args.email || '').trim();
  const phone = (ctx.args.phone || '').trim();

  if (!eventId || !studentNumber) {
    util.error('eventId and studentNumber are required', 'VALIDATION_ERROR');
  }

  const now = util.time.nowISO8601();
  const item = {
    email,
    phone,
    createdAt: now,
    updatedAt: now,
    __typename: 'AttendeeContact',
  };

  if (tenant.orgId) {
    item.orgId = tenant.orgId;
    item.adminGroup = tenant.adminGroup;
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
      return false;
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return true;
}
