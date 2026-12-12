import { extensions, util } from '@aws-appsync/utils';

export function request() {
  return { payload: null };
}

export function response(ctx) {
  const eventId = (ctx.args.eventId || '').trim();
  extensions.setSubscriptionFilter(
    util.transform.toSubscriptionFilter({
      eventId: { eq: eventId },
    })
  );
  return null;
}
