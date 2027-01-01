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
