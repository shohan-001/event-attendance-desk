import { util } from '@aws-appsync/utils';

export function request(ctx) {
  const eventId = (ctx.args.eventId || '').trim();
  const name = (ctx.args.name || '').trim();

  if (!eventId || !name) {
    util.error('eventId and name are required', 'VALIDATION_ERROR');
  }

  const rawStudentNumber = (ctx.args.studentNumber || '').trim().toUpperCase();
  const studentNumber =
    rawStudentNumber || `WALKIN-${util.autoId().slice(0, 8).toUpperCase()}`;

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

  const item = {
    eventId,
    studentNumber,
    name,
    gender: (ctx.args.gender || '').trim(),
    rsvp: 'No reply',
    rsvpOriginal: '',
    foodPreference: (ctx.args.foodPreference || '').trim(),
    present: true,
    checkedInAt: now,
    checkedInBy: volunteer,
    walkIn: true,
    createdAt: now,
    updatedAt: now,
    __typename: 'Attendee',
  };

  return {
    operation: 'PutItem',
    key: util.dynamodb.toMapValues({ eventId, studentNumber }),
    attributeValues: util.dynamodb.toMapValues(item),
    condition: {
      expression:
        'attribute_not_exists(#eventId) AND attribute_not_exists(#studentNumber)',
      expressionNames: {
        '#eventId': 'eventId',
        '#studentNumber': 'studentNumber',
      },
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      util.error(
        'An attendee with that student number already exists for this event',
        'DUPLICATE_STUDENT_NUMBER'
      );
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
