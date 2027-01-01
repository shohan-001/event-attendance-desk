import { util } from '@aws-appsync/utils';

export function request(ctx) {
  const claims = (ctx.identity && ctx.identity.claims) || {};
  const groups =
    (ctx.identity && ctx.identity.groups) || claims['cognito:groups'] || [];

  let orgId = null;
  for (const g of groups) {
    if (!orgId && g && g.startsWith('org_') && g.endsWith('_admin')) {
      orgId = g.slice(4, g.length - 6);
    }
  }

  if (!orgId) {
    util.unauthorized();
  }

  const rawEmail = claims.email || '';
  const ownerEmail = rawEmail.trim().toLowerCase() || 'unknown';
  const requestedName = (ctx.args.name || '').trim();
  const baseLabel = claims.name || ownerEmail.split('@')[0] || 'My';
  const name = requestedName || `${baseLabel}'s Workspace`;
  const now = util.time.nowISO8601();

  return {
    operation: 'PutItem',
    key: util.dynamodb.toMapValues({ id: orgId }),
    attributeValues: util.dynamodb.toMapValues({
      name,
      ownerEmail,
      status: 'active',
      maxEvents: 3,
      maxAttendeesPerEvent: 500,
      maxVolunteers: 10,
      adminGroup: `org_${orgId}_admin`,
      volunteerGroup: `org_${orgId}_volunteer`,
      createdAt: now,
      updatedAt: now,
      __typename: 'Organization',
    }),
    condition: {
      expression: 'attribute_not_exists(#id)',
      expressionNames: {
        '#id': 'id',
      },
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      return ctx.result;
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
