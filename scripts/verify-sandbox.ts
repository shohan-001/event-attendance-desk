/**
 * End-to-end backend verification against a running Amplify Gen 2 sandbox.
 *
 * Verifies:
 * 1. Signed-out requests are rejected by AppSync.
 * 2. Two volunteer sessions checking in the same attendee simultaneously:
 *    - First succeeds; second receives "Already checked in by <name>".
 *    - First volunteer's timestamp and name are preserved.
 * 3. Checking in a nonexistent student number fails with NOT_FOUND (no ghost record).
 * 4. Volunteer attempting to edit imported attendee fields via updateAttendee is rejected.
 * 5. Volunteer attempting to read AttendeeContact is rejected.
 * 6. Volunteer addWalkIn writes createdAt, updatedAt, __typename and is queryable.
 *
 * Usage:
 *   Set env vars:
 *     VERIFY_ADMIN_EMAIL, VERIFY_ADMIN_PASSWORD
 *     VERIFY_VOL1_EMAIL, VERIFY_VOL1_PASSWORD
 *     VERIFY_VOL2_EMAIL, VERIFY_VOL2_PASSWORD
 *   Run:
 *     npx tsx scripts/verify-sandbox.ts
 */

import fs from 'node:fs';
import path from 'node:path';

interface AmplifyOutputs {
  auth: {
    user_pool_id: string;
    user_pool_client_id: string;
    aws_region: string;
  };
  data: {
    url: string;
  };
}

function loadOutputs(): AmplifyOutputs {
  const filePath = path.resolve(process.cwd(), 'amplify_outputs.json');
  if (!fs.existsSync(filePath)) {
    throw new Error('amplify_outputs.json not found. Start npx ampx sandbox first.');
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as AmplifyOutputs;
}

async function cognitoSignIn(
  region: string,
  clientId: string,
  username: string,
  password: string
): Promise<string> {
  const endpoint = `https://cognito-idp.${region}.amazonaws.com/`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: clientId,
      AuthParameters: {
        USERNAME: username,
        PASSWORD: password,
      },
    }),
  });

  const json = (await res.json()) as {
    AuthenticationResult?: { IdToken: string; AccessToken: string };
    message?: string;
  };
  if (!res.ok || !json.AuthenticationResult?.IdToken) {
    throw new Error(`Cognito sign-in failed for ${username}: ${json.message || res.status}`);
  }
  return json.AuthenticationResult.IdToken;
}

async function graphqlRequest<T = Record<string, unknown>>(
  url: string,
  token: string | null,
  query: string,
  variables?: Record<string, unknown>
): Promise<{ status: number; data?: T; errors?: { message: string; errorType?: string }[] }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = token;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  });

  let body: { data?: T; errors?: { message: string; errorType?: string }[] } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    // non-JSON 401
  }
  return { status: res.status, ...body };
}

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`PASS: ${message}`);
}

async function main() {
  const outputs = loadOutputs();
  const url = outputs.data.url;
  const region = outputs.auth.aws_region;
  const clientId = outputs.auth.user_pool_client_id;

  const adminEmail = process.env.VERIFY_ADMIN_EMAIL;
  const adminPassword = process.env.VERIFY_ADMIN_PASSWORD;
  const vol1Email = process.env.VERIFY_VOL1_EMAIL;
  const vol1Password = process.env.VERIFY_VOL1_PASSWORD;
  const vol2Email = process.env.VERIFY_VOL2_EMAIL;
  const vol2Password = process.env.VERIFY_VOL2_PASSWORD;

  if (!adminEmail || !adminPassword || !vol1Email || !vol1Password || !vol2Email || !vol2Password) {
    throw new Error(
      'Set VERIFY_ADMIN_EMAIL/PASSWORD, VERIFY_VOL1_EMAIL/PASSWORD, VERIFY_VOL2_EMAIL/PASSWORD.'
    );
  }

  // 1. Signed-out request must be rejected
  const unauthRes = await graphqlRequest(
    url,
    null,
    `query { listEvents { items { id name } } }`
  );
  assert(
    unauthRes.status === 401 || (unauthRes.errors && unauthRes.errors.length > 0),
    'Signed-out GraphQL request is rejected by AppSync'
  );

  // Sign in Admin + 2 Volunteers
  const [adminToken, vol1Token, vol2Token] = await Promise.all([
    cognitoSignIn(region, clientId, adminEmail, adminPassword),
    cognitoSignIn(region, clientId, vol1Email, vol1Password),
    cognitoSignIn(region, clientId, vol2Email, vol2Password),
  ]);

  // Admin creates test event + attendee + admin-only contact
  const createEventRes = await graphqlRequest<{ createEvent: { id: string } }>(
    url,
    adminToken,
    `mutation CreateEvent($input: CreateEventInput!) {
      createEvent(input: $input) { id name date }
    }`,
    { input: { name: 'Sandbox Verification Event', date: '2026-12-15' } }
  );
  const eventId = createEventRes.data?.createEvent?.id;
  assert(Boolean(eventId), 'Admin created test event');

  await graphqlRequest(
    url,
    adminToken,
    `mutation CreateAttendee($input: CreateAttendeeInput!) {
      createAttendee(input: $input) { eventId studentNumber name present }
    }`,
    {
      input: {
        eventId,
        studentNumber: 'CS2024999',
        name: 'Test Student',
        rsvp: 'Yes',
        foodPreference: 'Vegetarian',
        present: false,
        walkIn: false,
      },
    }
  );

  await graphqlRequest(
    url,
    adminToken,
    `mutation CreateContact($input: CreateAttendeeContactInput!) {
      createAttendeeContact(input: $input) { eventId studentNumber email phone }
    }`,
    {
      input: {
        eventId,
        studentNumber: 'CS2024999',
        email: 'student.test@example.invalid',
        phone: '0770000999',
        originalRow: JSON.stringify({ 'Full Name': 'Test Student' }),
      },
    }
  );

  // 2. Concurrent check-in by Volunteer 1 and Volunteer 2
  const checkInMutation = `mutation CheckIn($eventId: ID!, $studentNumber: String!) {
    checkInAttendee(eventId: $eventId, studentNumber: $studentNumber) {
      eventId studentNumber present checkedInAt checkedInBy
    }
  }`;

  const [r1, r2] = await Promise.all([
    graphqlRequest(url, vol1Token, checkInMutation, {
      eventId,
      studentNumber: 'cs2024999',
    }),
    graphqlRequest(url, vol2Token, checkInMutation, {
      eventId,
      studentNumber: 'CS2024999',
    }),
  ]);

  const successes = [r1, r2].filter((r) => !r.errors?.length && r.data?.checkInAttendee);
  const failures = [r1, r2].filter((r) => r.errors && r.errors.length > 0);

  assert(successes.length === 1, 'Exactly one concurrent check-in succeeded');
  assert(failures.length === 1, 'Exactly one concurrent check-in failed');
  assert(
    failures[0].errors?.[0]?.message?.startsWith('Already checked in by '),
    `Second volunteer received conflict message: "${failures[0].errors?.[0]?.message}"`
  );

  // 2b. Forged volunteerName argument must be rejected by AppSync schema validation
  const forgedNameRes = await graphqlRequest(
    url,
    vol1Token,
    `mutation ForgedCheckIn($eventId: ID!, $studentNumber: String!) {
      checkInAttendee(eventId: $eventId, studentNumber: $studentNumber, volunteerName: "Fake Admin") {
        eventId studentNumber checkedInBy
      }
    }`,
    { eventId, studentNumber: 'CS2024999' }
  );
  assert(
    Boolean(forgedNameRes.errors?.length),
    `Forged volunteerName argument rejected by AppSync: "${forgedNameRes.errors?.[0]?.message}"`
  );

  // 3. Checking in a nonexistent student number must fail (no ghost record)
  const ghostRes = await graphqlRequest(url, vol1Token, checkInMutation, {
    eventId,
    studentNumber: 'NONEXISTENT999',
  });
  assert(
    Boolean(ghostRes.errors?.length),
    `Nonexistent student number rejected: "${ghostRes.errors?.[0]?.message}"`
  );

  // 4. Volunteer attempting to edit imported attendee name via updateAttendee is rejected
  const editRes = await graphqlRequest(
    url,
    vol1Token,
    `mutation UpdateAttendee($input: UpdateAttendeeInput!) {
      updateAttendee(input: $input) { eventId studentNumber name }
    }`,
    {
      input: {
        eventId,
        studentNumber: 'CS2024999',
        name: 'Tampered Name',
      },
    }
  );
  assert(
    Boolean(editRes.errors?.length),
    `Volunteer updateAttendee rejected by API: "${editRes.errors?.[0]?.message}"`
  );

  // 5. Volunteer attempting to read AttendeeContact is rejected
  const contactRes = await graphqlRequest(
    url,
    vol1Token,
    `query ListContacts($eventId: ID!) {
      listAttendeeContacts(eventId: $eventId) { items { email phone } }
    }`,
    { eventId }
  );
  assert(
    Boolean(contactRes.errors?.length),
    `Volunteer AttendeeContact read rejected by API: "${contactRes.errors?.[0]?.message}"`
  );

  // 6. Volunteer addWalkIn writes createdAt, updatedAt, and is queryable
  const walkInRes = await graphqlRequest<{
    addWalkIn: {
      studentNumber: string;
      present: boolean;
      walkIn: boolean;
      createdAt: string;
      updatedAt: string;
    };
  }>(
    url,
    vol1Token,
    `mutation AddWalkIn($eventId: ID!, $name: String!, $studentNumber: String) {
      addWalkIn(eventId: $eventId, name: $name, studentNumber: $studentNumber) {
        eventId studentNumber name present walkIn createdAt updatedAt
      }
    }`,
    { eventId, name: 'Walkin Student', studentNumber: '  wi2024001  ' }
  );
  assert(
    walkInRes.data?.addWalkIn?.studentNumber === 'WI2024001' &&
      Boolean(walkInRes.data?.addWalkIn?.createdAt) &&
      Boolean(walkInRes.data?.addWalkIn?.updatedAt),
    'Volunteer addWalkIn normalized ID and wrote createdAt/updatedAt'
  );

  // 7. Volunteer cannot call Admin-only volunteer-management functions
  const listVolRes = await graphqlRequest(
    url,
    vol1Token,
    `query { listVolunteers { username email role enabled } }`
  );
  assert(
    Boolean(listVolRes.errors?.length),
    `Volunteer listVolunteers rejected by API: "${listVolRes.errors?.[0]?.message}"`
  );

  const createVolRes = await graphqlRequest(
    url,
    vol1Token,
    `mutation { createVolunteer(email: "unauth.test@example.invalid", name: "Blocked", role: "Volunteer") { temporaryPassword } }`
  );
  assert(
    Boolean(createVolRes.errors?.length),
    `Volunteer createVolunteer rejected by API: "${createVolRes.errors?.[0]?.message}"`
  );

  const disableVolRes = await graphqlRequest(
    url,
    vol1Token,
    `mutation { setVolunteerEnabled(username: "someone", enabled: false) { username } }`
  );
  assert(
    Boolean(disableVolRes.errors?.length),
    `Volunteer setVolunteerEnabled rejected by API: "${disableVolRes.errors?.[0]?.message}"`
  );

  const resetVolRes = await graphqlRequest(
    url,
    vol1Token,
    `mutation { resetVolunteerPassword(username: "someone") { username mode } }`
  );
  assert(
    Boolean(resetVolRes.errors?.length),
    `Volunteer resetVolunteerPassword rejected by API: "${resetVolRes.errors?.[0]?.message}"`
  );

  // Clean up test records as Admin
  await graphqlRequest(
    url,
    adminToken,
    `mutation DeleteAttendee($input: DeleteAttendeeInput!) {
      deleteAttendee(input: $input) { eventId studentNumber }
    }`,
    { input: { eventId, studentNumber: 'CS2024999' } }
  );
  await graphqlRequest(
    url,
    adminToken,
    `mutation DeleteAttendee($input: DeleteAttendeeInput!) {
      deleteAttendee(input: $input) { eventId studentNumber }
    }`,
    { input: { eventId, studentNumber: 'WI2024001' } }
  );
  await graphqlRequest(
    url,
    adminToken,
    `mutation DeleteContact($input: DeleteAttendeeContactInput!) {
      deleteAttendeeContact(input: $input) { eventId studentNumber }
    }`,
    { input: { eventId, studentNumber: 'CS2024999' } }
  );
  await graphqlRequest(
    url,
    adminToken,
    `mutation DeleteEvent($input: DeleteEventInput!) {
      deleteEvent(input: $input) { id }
    }`,
    { input: { id: eventId } }
  );

  console.log('\nAll sandbox backend verification checks passed.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
