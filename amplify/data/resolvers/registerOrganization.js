import { util } from '@aws-appsync/utils';

/**
 * Registers the Organization record for a newly signed-up Org Admin on first load.
 * Derives orgId, adminGroup, volunteerGroup, and ownerEmail strictly from verified JWT claims,
 * and hardcodes free-tier defaults (status: active, 3 events, 500 attendees, 10 accounts)
 * with condition attribute_not_exists(id) so quotas can never be forged by the client.
 */
export function request(ctx) {
  const claims = (ctx.identity && ctx.identity.claims) || {};
  const rawGroups =
    (ctx.identity && ctx.identity.groups) || claims['cognito:groups'] || [];
  const groups = Array.isArray(rawGroups) ? rawGroups : [];

  let orgId = null;
  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i];
    if (typeof g === 'string' && g.startsWith('org_') && g.endsWith('_admin')) {
      orgId = g.slice(4, g.length - 6);
      break;
    }
  }

  if (!orgId) {
    util.unauthorized();
  }

  const ownerEmail = String(claims.email || '').trim().toLowerCase() || 'unknown';
  const requestedName = (ctx.args.name || '').trim();
  const fallbackName = String(claims.name || ownerEmail.split('@')[0] || 'My') + "'s Workspace";
  const name = requestedName || fallbackName;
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
