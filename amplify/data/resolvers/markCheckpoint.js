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
    isGlobal,
    orgId,
    adminGroup: orgId ? `org_${orgId}_admin` : null,
    volunteerGroup: orgId ? `org_${orgId}_volunteer` : null,
  };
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
  const claims = (ctx.identity && ctx.identity.claims) || {};
  const volunteer =
    claims.name ||
    claims.email ||
    (ctx.identity && ctx.identity.username) ||
    'Volunteer';
  const now = util.time.nowISO8601();

  const values = {
    checkpoint,
    studentNumber,
    marked: true,
    markedAt: now,
    markedBy: volunteer,
    createdAt: now,
    updatedAt: now,
    __typename: 'CheckpointMark',
  };

  if (tenant.orgId) {
    values.orgId = tenant.orgId;
    values.adminGroup = tenant.adminGroup;
    values.volunteerGroup = tenant.volunteerGroup;
  }

  return {
    operation: 'PutItem',
    key: util.dynamodb.toMapValues({ eventId, markKey }),
    attributeValues: util.dynamodb.toMapValues(values),
    condition: {
      expression: 'attribute_not_exists(#eventId) OR #marked = :false',
      expressionNames: {
        '#eventId': 'eventId',
        '#marked': 'marked',
      },
      expressionValues: util.dynamodb.toMapValues({
        ':false': false,
      }),
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      const by = (ctx.result && ctx.result.markedBy) || 'another volunteer';
      util.error(`Already marked by ${by}`, 'ALREADY_MARKED', null, {
        markedBy: by,
        markedAt: (ctx.result && ctx.result.markedAt) || null,
        eventId: (ctx.result && ctx.result.eventId) || null,
        markKey: (ctx.result && ctx.result.markKey) || null,
      });
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
