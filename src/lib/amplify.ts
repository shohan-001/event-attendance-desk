import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { fetchAuthSession, getCurrentUser } from 'aws-amplify/auth';
import type { Schema } from '../../amplify/data/resource';
import type { UserProfile } from '../types/models';

const outputModules = import.meta.glob('../../amplify_outputs.json', {
  eager: true,
}) as Record<string, { default?: Record<string, unknown> } & Record<string, unknown>>;

const outputsEntry = Object.values(outputModules)[0];
const amplifyOutputs = outputsEntry?.default ?? outputsEntry ?? null;

export const isAmplifyConfigured = Boolean(
  amplifyOutputs && Object.keys(amplifyOutputs).length > 0
);

if (isAmplifyConfigured && amplifyOutputs) {
  Amplify.configure(amplifyOutputs as Parameters<typeof Amplify.configure>[0]);
}

let cachedClient: ReturnType<typeof generateClient<Schema>> | null = null;

export function getDataClient() {
  if (!cachedClient) {
    cachedClient = generateClient<Schema>({ authMode: 'userPool' });
  }
  return cachedClient;
}

/**
 * Returns the signed Cognito ID token (which includes name and email claims)
 * for mutations whose AppSync resolvers derive checkedInBy strictly from token claims.
 */
export async function getIdToken(): Promise<string> {
  const session = await fetchAuthSession();
  const idToken = session.tokens?.idToken?.toString();
  if (!idToken) {
    throw new Error('Your session has expired. Sign in again.');
  }
  return idToken;
}

export async function loadUserProfile(): Promise<UserProfile | null> {
  try {
    const user = await getCurrentUser();
    const session = await fetchAuthSession();
    const idPayload = session.tokens?.idToken?.payload ?? {};
    const accessPayload = session.tokens?.accessToken?.payload ?? {};

    const rawGroups =
      (idPayload['cognito:groups'] as string[] | undefined) ??
      (accessPayload['cognito:groups'] as string[] | undefined) ??
      [];

    const groups = Array.isArray(rawGroups) ? rawGroups : [];
    const email = String(idPayload.email ?? user.signInDetails?.loginId ?? '');
    const displayName = String(idPayload.name ?? (email || user.username));

    const isSuperAdmin =
      groups.includes('SuperAdmin') || groups.includes('Admin');

    let orgId: string | null = null;
    let isOrgAdmin = false;
    let isOrgVolunteer = false;

    for (const g of groups) {
      if (typeof g === 'string' && g.startsWith('org_')) {
        if (g.endsWith('_admin')) {
          orgId = g.slice(4, g.length - 6);
          isOrgAdmin = true;
          break;
        }
        if (g.endsWith('_volunteer')) {
          orgId = g.slice(4, g.length - 10);
          isOrgVolunteer = true;
        }
      }
    }

    const isAdmin = isSuperAdmin || isOrgAdmin;
    const isVolunteer =
      isAdmin || groups.includes('Volunteer') || isOrgVolunteer;

    return {
      username: user.username,
      email,
      displayName,
      groups,
      isSuperAdmin,
      isAdmin,
      isVolunteer,
      orgId,
      adminGroup: orgId ? `org_${orgId}_admin` : null,
      volunteerGroup: orgId ? `org_${orgId}_volunteer` : null,
    };
  } catch {
    return null;
  }
}
