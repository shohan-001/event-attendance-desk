import { randomBytes } from 'node:crypto';
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminResetUserPasswordCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  type AttributeType,
} from '@aws-sdk/client-cognito-identity-provider';

const cognito = new CognitoIdentityProviderClient({});

interface AppSyncIdentity {
  sub?: string;
  username?: string;
  groups?: string[] | null;
  claims?: Record<string, unknown>;
}

interface AppSyncEvent {
  fieldName?: string;
  info?: {
    fieldName?: string;
  };
  arguments: Record<string, unknown>;
  identity?: AppSyncIdentity;
}

interface VolunteerAccount {
  username: string;
  email: string;
  name: string;
  role: string;
  status: string;
  enabled: boolean;
  createdAt: string;
}

function getUserPoolId(): string {
  const poolId = process.env.AMPLIFY_AUTH_USERPOOL_ID;
  if (!poolId) {
    throw new Error('User pool ID is not configured.');
  }
  return poolId;
}

function assertAdmin(identity?: AppSyncIdentity): { sub: string; username: string } {
  const claimGroups = identity?.claims?.['cognito:groups'];
  const groups = Array.isArray(identity?.groups)
    ? identity.groups
    : Array.isArray(claimGroups)
      ? (claimGroups as string[])
      : [];

  if (!groups.includes('Admin')) {
    throw new Error('Unauthorized: Admin access required.');
  }

  return {
    sub: String(identity?.sub ?? identity?.claims?.sub ?? ''),
    username: String(identity?.username ?? ''),
  };
}

function getAttr(attrs: AttributeType[] | undefined, name: string): string {
  return attrs?.find((a) => a.Name === name)?.Value ?? '';
}

function generateTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;

  const bytes = randomBytes(16);
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];

  for (let i = 4; i < 12; i += 1) {
    chars.push(all[bytes[i] % all.length]);
  }

  // Deterministic Fisher-Yates shuffle using remaining random bytes
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = bytes[(i + 4) % bytes.length] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

async function getRoleForUser(userPoolId: string, username: string): Promise<string> {
  const res = await cognito.send(
    new AdminListGroupsForUserCommand({
      UserPoolId: userPoolId,
      Username: username,
    })
  );
  const names = (res.Groups ?? []).map((g) => g.GroupName).filter(Boolean);
  if (names.includes('Admin')) return 'Admin';
  if (names.includes('Volunteer')) return 'Volunteer';
  return 'None';
}

async function buildAccount(
  userPoolId: string,
  username: string
): Promise<VolunteerAccount> {
  const user = await cognito.send(
    new AdminGetUserCommand({
      UserPoolId: userPoolId,
      Username: username,
    })
  );
  const role = await getRoleForUser(userPoolId, username);
  return {
    username: user.Username ?? username,
    email: getAttr(user.UserAttributes, 'email'),
    name: getAttr(user.UserAttributes, 'name'),
    role,
    status: user.UserStatus ?? 'UNKNOWN',
    enabled: Boolean(user.Enabled),
    createdAt: user.UserCreateDate ? user.UserCreateDate.toISOString() : '',
  };
}

async function handleListVolunteers(userPoolId: string): Promise<VolunteerAccount[]> {
  const accounts: VolunteerAccount[] = [];
  let paginationToken: string | undefined;

  do {
    const res = await cognito.send(
      new ListUsersCommand({
        UserPoolId: userPoolId,
        Limit: 60,
        PaginationToken: paginationToken,
      })
    );

    for (const user of res.Users ?? []) {
      const username = user.Username ?? '';
      if (!username) continue;
      const role = await getRoleForUser(userPoolId, username);
      accounts.push({
        username,
        email: getAttr(user.Attributes, 'email'),
        name: getAttr(user.Attributes, 'name'),
        role,
        status: user.UserStatus ?? 'UNKNOWN',
        enabled: Boolean(user.Enabled),
        createdAt: user.UserCreateDate ? user.UserCreateDate.toISOString() : '',
      });
    }

    paginationToken = res.PaginationToken;
  } while (paginationToken);

  accounts.sort((a, b) => {
    if (a.role !== b.role) return a.role === 'Admin' ? -1 : 1;
    return (a.name || a.email).localeCompare(b.name || b.email);
  });

  return accounts;
}

async function handleCreateVolunteer(
  userPoolId: string,
  args: Record<string, unknown>
) {
  const email = String(args.email ?? '').trim().toLowerCase();
  const name = String(args.name ?? '').trim();
  const role = String(args.role ?? 'Volunteer') === 'Admin' ? 'Admin' : 'Volunteer';

  if (!email || !email.includes('@')) {
    throw new Error('Enter a valid email address.');
  }

  const temporaryPassword = generateTemporaryPassword();

  const attributes: AttributeType[] = [
    { Name: 'email', Value: email },
    { Name: 'email_verified', Value: 'true' },
  ];
  if (name) {
    attributes.push({ Name: 'name', Value: name });
  }

  const created = await cognito.send(
    new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: email,
      TemporaryPassword: temporaryPassword,
      MessageAction: 'SUPPRESS',
      UserAttributes: attributes,
    })
  );

  const username = created.User?.Username ?? email;

  await cognito.send(
    new AdminAddUserToGroupCommand({
      UserPoolId: userPoolId,
      Username: username,
      GroupName: role,
    })
  );

  const account = await buildAccount(userPoolId, username);
  return {
    account,
    temporaryPassword,
  };
}

async function handleSetVolunteerEnabled(
  userPoolId: string,
  caller: { sub: string; username: string },
  args: Record<string, unknown>
) {
  const username = String(args.username ?? '').trim();
  const enabled = Boolean(args.enabled);

  if (!username) {
    throw new Error('Username is required.');
  }

  // Prevent an admin from disabling their own account
  const targetUser = await cognito.send(
    new AdminGetUserCommand({
      UserPoolId: userPoolId,
      Username: username,
    })
  );
  const targetSub = getAttr(targetUser.UserAttributes, 'sub');

  if (
    !enabled &&
    (username === caller.username ||
      (targetSub && caller.sub && targetSub === caller.sub))
  ) {
    throw new Error('You cannot disable your own admin account.');
  }

  if (enabled) {
    await cognito.send(
      new AdminEnableUserCommand({
        UserPoolId: userPoolId,
        Username: username,
      })
    );
  } else {
    await cognito.send(
      new AdminDisableUserCommand({
        UserPoolId: userPoolId,
        Username: username,
      })
    );
  }

  return buildAccount(userPoolId, username);
}

async function handleResetVolunteerPassword(
  userPoolId: string,
  args: Record<string, unknown>
) {
  const username = String(args.username ?? '').trim();
  if (!username) {
    throw new Error('Username is required.');
  }

  const user = await cognito.send(
    new AdminGetUserCommand({
      UserPoolId: userPoolId,
      Username: username,
    })
  );

  // If the user has never completed first login, issue a new temporary password.
  if (user.UserStatus === 'FORCE_CHANGE_PASSWORD') {
    const temporaryPassword = generateTemporaryPassword();
    await cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: userPoolId,
        Username: username,
        Password: temporaryPassword,
        Permanent: false,
      })
    );
    return {
      username,
      mode: 'TEMPORARY_PASSWORD',
      temporaryPassword,
    };
  }

  await cognito.send(
    new AdminResetUserPasswordCommand({
      UserPoolId: userPoolId,
      Username: username,
    })
  );

  return {
    username,
    mode: 'RESET_EMAIL_SENT',
    temporaryPassword: null,
  };
}

export const handler = async (event: AppSyncEvent) => {
  const caller = assertAdmin(event.identity);
  const userPoolId = getUserPoolId();
  const fieldName = event.fieldName ?? event.info?.fieldName ?? '';

  switch (fieldName) {
    case 'listVolunteers':
      return handleListVolunteers(userPoolId);
    case 'createVolunteer':
      return handleCreateVolunteer(userPoolId, event.arguments);
    case 'setVolunteerEnabled':
      return handleSetVolunteerEnabled(userPoolId, caller, event.arguments);
    case 'resetVolunteerPassword':
      return handleResetVolunteerPassword(userPoolId, event.arguments);
    default:
      throw new Error(`Unknown operation: ${fieldName}`);
  }
};
