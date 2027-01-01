import { util } from '@aws-appsync/utils';

export function request(ctx) {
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
    condition: {
      expression: 'attribute_exists(#eventId)',
      expressionNames: {
        '#eventId': 'eventId',
      },
    },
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
