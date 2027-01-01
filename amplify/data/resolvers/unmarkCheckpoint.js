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

  return { isGlobal, orgId };
}

export function request(ctx) {
  const tenant = resolveCallerTenant(ctx.identity);
  const eventId = (ctx.args.eventId || '').trim();
  const checkpoint = (ctx.args.checkpoint || '').trim();
  const studentNumber = (ctx.args.studentNumber || '').trim().toUpperCase();

  if (!eventId || !checkpoint || !studentNumber) {
    util.error(
      'eventId, checkpoint, and studentNumber are required',
      'VALIDATION_ERROR'
    );
  }

  const markKey = `${checkpoint}#${studentNumber}`;
  const now = util.time.nowISO8601();

  let conditionExpr = 'attribute_exists(#eventId)';
  const conditionNames = { '#eventId': 'eventId' };
  const conditionValues = {};

  if (!tenant.isGlobal && tenant.orgId) {
    conditionExpr = `${conditionExpr} AND #orgId = :callerOrgId`;
    conditionNames['#orgId'] = 'orgId';
    conditionValues[':callerOrgId'] = tenant.orgId;
  }

  const condition =
    Object.keys(conditionValues).length > 0
      ? {
          expression: conditionExpr,
          expressionNames: conditionNames,
          expressionValues: util.dynamodb.toMapValues(conditionValues),
        }
      : {
          expression: conditionExpr,
          expressionNames: conditionNames,
        };

  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ eventId, markKey }),
    update: {
      expression:
        'SET #marked = :false, #markedAt = :null, #markedBy = :null, #updatedAt = :now',
      expressionNames: {
        '#marked': 'marked',
        '#markedAt': 'markedAt',
        '#markedBy': 'markedBy',
        '#updatedAt': 'updatedAt',
      },
      expressionValues: util.dynamodb.toMapValues({
        ':false': false,
        ':null': null,
        ':now': now,
      }),
    },
    condition,
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      util.error('Checkpoint mark not found', 'NOT_FOUND');
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
