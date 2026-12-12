import { util } from '@aws-appsync/utils';

export function request(ctx) {
  const eventId = (ctx.args.eventId || '').trim();
  const studentNumber = (ctx.args.studentNumber || '').trim().toUpperCase();

  if (!eventId || !studentNumber) {
    util.error('eventId and studentNumber are required', 'VALIDATION_ERROR');
  }

  const claims = (ctx.identity && ctx.identity.claims) || {};
  const rawArgName = (ctx.args.volunteerName || '').trim();
  const safeArgName =
    rawArgName.length > 80 ? rawArgName.slice(0, 80) : rawArgName;
  const volunteer =
    claims.name ||
    claims.email ||
    safeArgName ||
    (ctx.identity && ctx.identity.username) ||
    'Volunteer';
  const now = util.time.nowISO8601();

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
      expression:
        'attribute_exists(#eventId) AND (attribute_not_exists(#present) OR #present = :false)',
      expressionNames: {
        '#eventId': 'eventId',
        '#present': 'present',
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
