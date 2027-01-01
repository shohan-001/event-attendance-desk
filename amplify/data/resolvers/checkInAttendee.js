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

  const claims = (ctx.identity && ctx.identity.claims) || {};
  const volunteer =
    claims.name ||
    claims.email ||
    (ctx.identity && ctx.identity.username) ||
    'Volunteer';
  const now = util.time.nowISO8601();

  let conditionExpr =
    'attribute_exists(#eventId) AND (attribute_not_exists(#present) OR #present = :false)';
  const conditionNames = {
    '#eventId': 'eventId',
    '#present': 'present',
  };
  const conditionValues = {
    ':false': false,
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
        'SET #present = :true, #checkedInAt = :now, #checkedInBy = :volunteer, #updatedAt = :now',
      expressionNames: {
        '#present': 'present',
        '#checkedInAt': 'checkedInAt',
        '#checkedInBy': 'checkedInBy',
        '#updatedAt': 'updatedAt',
      },
      expressionValues: util.dynamodb.toMapValues({
        ':true': true,
        ':now': now,
        ':volunteer': volunteer,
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
      if (ctx.result && ctx.result.present === true) {
        const by = ctx.result.checkedInBy || 'another volunteer';
        util.error(`Already checked in by ${by}`, 'ALREADY_CHECKED_IN', null, {
          checkedInBy: by,
          checkedInAt: ctx.result.checkedInAt || null,
          eventId: ctx.result.eventId,
          studentNumber: ctx.result.studentNumber,
        });
      }
      util.error('Attendee not found', 'NOT_FOUND');
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
