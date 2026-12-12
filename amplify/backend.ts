import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { manageVolunteers } from './functions/manage-volunteers/resource';

const backend = defineBackend({
  auth,
  data,
  manageVolunteers,
});

// Disable self sign-up: accounts are created by the admin only.
const { cfnUserPool } = backend.auth.resources.cfnResources;
cfnUserPool.addPropertyOverride('AdminCreateUserConfig', {
  AllowAdminCreateUserOnly: true,
});
