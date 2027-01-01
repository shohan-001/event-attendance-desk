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
