import { util } from '@aws-appsync/utils';

export function request(ctx) {
  const eventId = (ctx.args.eventId || '').trim();
  const studentNumber = (ctx.args.studentNumber || '').trim().toUpperCase();

  if (!eventId || !studentNumber) {
    util.error('eventId and studentNumber are required', 'VALIDATION_ERROR');
  }

  const now = util.time.nowISO8601();

  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ eventId, studentNumber }),
    update: {
      expression:
        'SET #present = :false, #updatedAt = :now REMOVE #checkedInAt, #checkedInBy',
      expressionNames: {
        '#present': 'present',
        '#updatedAt': 'updatedAt',
        '#checkedInAt': 'checkedInAt',
        '#checkedInBy': 'checkedInBy',
      },
      expressionValues: util.dynamodb.toMapValues({
        ':false': false,
        ':now': now,
      }),
    },
    condition: {
      expression: 'attribute_exists(#eventId) AND #present = :true',
      expressionNames: {
        '#eventId': 'eventId',
        '#present': 'present',
      },
      expressionValues: util.dynamodb.toMapValues({
        ':true': true,
      }),
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      util.error('Attendee is not currently checked in', 'NOT_CHECKED_IN');
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
