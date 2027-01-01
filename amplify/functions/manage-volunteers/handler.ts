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
  ListUsersInGroupCommand,
  type AttributeType,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';

const cognito = new CognitoIdentityProviderClient({});
const DEFAULT_MAX_ORG_ACCOUNTS = 10;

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

interface CallerContext {
  sub: string;
  username: string;
  isSuperAdmin: boolean;
  orgId: string | null;
  adminGroup: string | null;
  volunteerGroup: string | null;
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

function assertAdmin(identity?: AppSyncIdentity): CallerContext {
  const claimGroups = identity?.claims?.['cognito:groups'];
  const groups = Array.isArray(identity?.groups)
    ? identity.groups
    : Array.isArray(claimGroups)
      ? (claimGroups as string[])
      : [];

  const isSuperAdmin =
    groups.includes('SuperAdmin') || groups.includes('Admin');

  let orgId: string | null = null;
  for (const g of groups) {
    if (typeof g === 'string' && g.startsWith('org_') && g.endsWith('_admin')) {
      orgId = g.slice(4, g.length - 6);
      break;
    }
  }

  if (!isSuperAdmin && !orgId) {
    throw new Error('Unauthorized: Admin access required.');
  }

  return {
    sub: String(identity?.sub ?? identity?.claims?.sub ?? ''),
    username: String(identity?.username ?? ''),
    isSuperAdmin,
    orgId,
    adminGroup: orgId ? `org_${orgId}_admin` : null,
    volunteerGroup: orgId ? `org_${orgId}_volunteer` : null,
  };
}

function getAttr(attrs: AttributeType[] | undefined, name: string): string {
  return attrs?.find((a) => a.Name === name)?.Value ?? '';
}

function generateTemporaryPassword(): string {
  const words = [
    'Blue', 'Mint', 'Pine', 'Gold', 'Ruby', 'Jade', 'Sage', 'Wave',
    'Peak', 'Star', 'Lake', 'Leaf', 'Wind', 'Rain', 'Moon', 'Dawn',
    'Desk', 'Hall', 'Gate', 'Lamp', 'Book', 'Bell', 'Card', 'Note',
  ];
  const symbols = '!@#$';
  const bytes = randomBytes(6);
  const w1 = words[bytes[0] % words.length];
  const w2 = words[bytes[1] % words.length];
  const num = String(10 + ((bytes[2] * 256 + bytes[3]) % 90));
  const sym = symbols[bytes[4] % symbols.length];
  return `${w1}${num}${sym}${w2}`;
}

async function getUserGroupNames(
  userPoolId: string,
  username: string
): Promise<string[]> {
  const res = await cognito.send(
    new AdminListGroupsForUserCommand({
      UserPoolId: userPoolId,
      Username: username,
    })
  );
  return (res.Groups ?? [])
    .map((g) => g.GroupName)
    .filter((g): g is string => Boolean(g));
}

function mapGroupsToRole(names: string[], caller: CallerContext): string {
  if (!caller.isSuperAdmin && caller.adminGroup && caller.volunteerGroup) {
    if (names.includes(caller.adminGroup)) return 'Admin';
    if (names.includes(caller.volunteerGroup)) return 'Volunteer';
    return 'None';
  }
  if (names.includes('SuperAdmin')) return 'SuperAdmin';
  if (names.includes('Admin')) return 'Admin';
  if (names.includes('Volunteer')) return 'Volunteer';
  if (names.some((n) => n.startsWith('org_') && n.endsWith('_admin'))) {
    return 'Admin';
  }
  if (names.some((n) => n.startsWith('org_') && n.endsWith('_volunteer'))) {
    return 'Volunteer';
  }
  return 'None';
}

async function assertTargetInCallerOrg(
  userPoolId: string,
  caller: CallerContext,
  targetUsername: string
): Promise<void> {
  if (caller.isSuperAdmin) return;
  const groups = await getUserGroupNames(userPoolId, targetUsername);
  const inOrg =
    (caller.adminGroup && groups.includes(caller.adminGroup)) ||
    (caller.volunteerGroup && groups.includes(caller.volunteerGroup));
  if (!inOrg) {
    throw new Error('Unauthorized: User does not belong to your organization.');
  }
}

async function listUsersInGroup(
  userPoolId: string,
  groupName: string
): Promise<UserType[]> {
  const collected: UserType[] = [];
  let nextToken: string | undefined;
  do {
    try {
      const res = await cognito.send(
        new ListUsersInGroupCommand({
          UserPoolId: userPoolId,
          GroupName: groupName,
          Limit: 60,
          NextToken: nextToken,
        })
      );
      collected.push(...(res.Users ?? []));
      nextToken = res.NextToken;
    } catch {
      break;
    }
  } while (nextToken);
  return collected;
}

async function buildAccount(
  userPoolId: string,
  username: string,
  caller: CallerContext
): Promise<VolunteerAccount> {
  const user = await cognito.send(
    new AdminGetUserCommand({
      UserPoolId: userPoolId,
      Username: username,
    })
  );
  const groups = await getUserGroupNames(userPoolId, username);
  const role = mapGroupsToRole(groups, caller);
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

async function handleListVolunteers(
  userPoolId: string,
  caller: CallerContext
): Promise<VolunteerAccount[]> {
  const accounts: VolunteerAccount[] = [];

  if (!caller.isSuperAdmin && caller.adminGroup && caller.volunteerGroup) {
    const [admins, volunteers] = await Promise.all([
      listUsersInGroup(userPoolId, caller.adminGroup),
      listUsersInGroup(userPoolId, caller.volunteerGroup),
    ]);

    const byUsername = new Map<string, { user: UserType; role: string }>();
    for (const u of volunteers) {
      if (u.Username) byUsername.set(u.Username, { user: u, role: 'Volunteer' });
    }
    for (const u of admins) {
      if (u.Username) byUsername.set(u.Username, { user: u, role: 'Admin' });
    }

    for (const [username, { user, role }] of byUsername.entries()) {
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
  } else {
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
        const groups = await getUserGroupNames(userPoolId, username);
        const role = mapGroupsToRole(groups, caller);
        accounts.push({
          username,
          email: getAttr(user.Attributes, 'email'),
          name: getAttr(user.Attributes, 'name'),
          role,
          status: user.UserStatus ?? 'UNKNOWN',
          enabled: Boolean(user.Enabled),
          createdAt: user.UserCreateDate
            ? user.UserCreateDate.toISOString()
            : '',
        });
      }

      paginationToken = res.PaginationToken;
    } while (paginationToken);
  }

  accounts.sort((a, b) => {
    if (a.role !== b.role) {
      return a.role === 'SuperAdmin' || a.role === 'Admin' ? -1 : 1;
    }
    return (a.name || a.email).localeCompare(b.name || b.email);
  });

  return accounts;
}

async function handleCreateVolunteer(
  userPoolId: string,
  caller: CallerContext,
  args: Record<string, unknown>
) {
  const email = String(args.email ?? '').trim().toLowerCase();
  const name = String(args.name ?? '').trim();
  const requestedRole =
    String(args.role ?? 'Volunteer') === 'Admin' ? 'Admin' : 'Volunteer';

  if (!email || !email.includes('@')) {
    throw new Error('Enter a valid email address.');
  }

  // Enforce free-tier account cap for organization admins
  if (!caller.isSuperAdmin && caller.adminGroup && caller.volunteerGroup) {
    const existing = await handleListVolunteers(userPoolId, caller);
    if (existing.length >= DEFAULT_MAX_ORG_ACCOUNTS) {
      throw new Error(
        `Account limit reached (${DEFAULT_MAX_ORG_ACCOUNTS} accounts per organization on the free tier).`
      );
    }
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

  const targetGroup =
    !caller.isSuperAdmin && caller.adminGroup && caller.volunteerGroup
      ? requestedRole === 'Admin'
        ? caller.adminGroup
        : caller.volunteerGroup
      : requestedRole;

  await cognito.send(
    new AdminAddUserToGroupCommand({
      UserPoolId: userPoolId,
      Username: username,
      GroupName: targetGroup,
    })
  );

  const account = await buildAccount(userPoolId, username, caller);
  return {
    account,
    temporaryPassword,
  };
}

async function handleSetVolunteerEnabled(
  userPoolId: string,
  caller: CallerContext,
  args: Record<string, unknown>
) {
  const username = String(args.username ?? '').trim();
  const enabled = Boolean(args.enabled);

  if (!username) {
    throw new Error('Username is required.');
  }

  await assertTargetInCallerOrg(userPoolId, caller, username);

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

  return buildAccount(userPoolId, username, caller);
}

async function handleResetVolunteerPassword(
  userPoolId: string,
  caller: CallerContext,
  args: Record<string, unknown>
) {
  const username = String(args.username ?? '').trim();
  if (!username) {
    throw new Error('Username is required.');
  }

  await assertTargetInCallerOrg(userPoolId, caller, username);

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
      return handleListVolunteers(userPoolId, caller);
    case 'createVolunteer':
      return handleCreateVolunteer(userPoolId, caller, event.arguments);
    case 'setVolunteerEnabled':
      return handleSetVolunteerEnabled(userPoolId, caller, event.arguments);
    case 'resetVolunteerPassword':
      return handleResetVolunteerPassword(userPoolId, caller, event.arguments);
    default:
      throw new Error(`Unknown operation: ${fieldName}`);
  }
};
