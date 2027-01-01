import { extensions, util } from '@aws-appsync/utils';

export function request() {
  return { payload: null };
}

export function response(ctx) {
  const eventId = (ctx.args.eventId || '').trim();
  const claims = (ctx.identity && ctx.identity.claims) || {};
  const rawGroups =
    (ctx.identity && ctx.identity.groups) || claims['cognito:groups'] || [];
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

  const filter =
    !isGlobal && orgId
      ? { eventId: { eq: eventId }, orgId: { eq: orgId } }
      : { eventId: { eq: eventId } };

  extensions.setSubscriptionFilter(util.transform.toSubscriptionFilter(filter));
  return null;
}
