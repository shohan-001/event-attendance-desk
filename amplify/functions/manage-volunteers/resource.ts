import { defineFunction } from '@aws-amplify/backend';

export const manageVolunteers = defineFunction({
  name: 'manage-volunteers',
  entry: './handler.ts',
});
