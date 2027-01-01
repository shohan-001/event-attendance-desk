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
  const claims = (ctx.identity && ctx.identity.claims) || {};
  const volunteer =
    claims.name ||
    claims.email ||
    (ctx.identity && ctx.identity.username) ||
    'Volunteer';
  const now = util.time.nowISO8601();

  return {
    operation: 'PutItem',
    key: util.dynamodb.toMapValues({ eventId, markKey }),
    attributeValues: util.dynamodb.toMapValues({
      checkpoint,
      studentNumber,
      marked: true,
      markedAt: now,
      markedBy: volunteer,
      createdAt: now,
      updatedAt: now,
      __typename: 'CheckpointMark',
    }),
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
