import { extensions, util } from '@aws-appsync/utils';

export function request() {
  return { payload: null };
}

export function response(ctx) {
  const eventId = (ctx.args.eventId || '').trim();
  const claims = (ctx.identity && ctx.identity.claims) || {};
  const groups =
    (ctx.identity && ctx.identity.groups) || claims['cognito:groups'] || [];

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

  const filter =
    !isGlobal && orgId
      ? { eventId: { eq: eventId }, orgId: { eq: orgId } }
      : { eventId: { eq: eventId } };

  extensions.setSubscriptionFilter(util.transform.toSubscriptionFilter(filter));
  return null;
}
