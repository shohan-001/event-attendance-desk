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

  let condition = {
    expression: 'attribute_exists(#eventId)',
    expressionNames: { '#eventId': 'eventId' },
  };

  if (!tenant.isGlobal && tenant.orgId) {
    condition = {
      expression: 'attribute_exists(#eventId) AND #orgId = :callerOrgId',
      expressionNames: {
        '#eventId': 'eventId',
        '#orgId': 'orgId',
      },
      expressionValues: util.dynamodb.toMapValues({
        ':callerOrgId': tenant.orgId,
      }),
    };
  }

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
