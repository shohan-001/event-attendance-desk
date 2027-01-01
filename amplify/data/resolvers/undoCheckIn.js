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

  return { isGlobal, isLegacyVolunteer, orgId };
}

export function request(ctx) {
  const tenant = resolveCallerTenant(ctx.identity);
  const eventId = (ctx.args.eventId || '').trim();
  const studentNumber = (ctx.args.studentNumber || '').trim().toUpperCase();

  if (!eventId || !studentNumber) {
    util.error('eventId and studentNumber are required', 'VALIDATION_ERROR');
  }

  const now = util.time.nowISO8601();
  let conditionExpr = 'attribute_exists(#eventId) AND #present = :true';
  const conditionNames = {
    '#eventId': 'eventId',
    '#present': 'present',
  };
  const conditionValues = {
    ':true': true,
  };

  if (!tenant.isGlobal && tenant.orgId) {
    conditionExpr = `${conditionExpr} AND #orgId = :callerOrgId`;
    conditionNames['#orgId'] = 'orgId';
    conditionValues[':callerOrgId'] = tenant.orgId;
  }

  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ eventId, studentNumber }),
    update: {
      expression:
        'SET #present = :false, #updatedAt = :now REMOVE #checkedInAt, #checkedInBy',
      expressionNames: {
        '#present': 'present',
        '#updatedAt': 'updatedAt',
        '#checkedInAt': 'checkedInAt',
        '#checkedInBy': 'checkedInBy',
      },
      expressionValues: util.dynamodb.toMapValues({
        ':false': false,
        ':now': now,
      }),
    },
    condition: {
      expression: conditionExpr,
      expressionNames: conditionNames,
      expressionValues: util.dynamodb.toMapValues(conditionValues),
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      util.error('Attendee is not currently checked in', 'NOT_CHECKED_IN');
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
