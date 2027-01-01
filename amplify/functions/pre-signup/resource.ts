import { defineFunction } from '@aws-amplify/backend';

export const preSignUp = defineFunction({
  name: 'deskpass-pre-signup',
  entry: './handler.ts',
  resourceGroupName: 'auth',
  timeoutSeconds: 15,
  memoryMB: 256,
});
