import { defineFunction } from '@aws-amplify/backend';

export const postConfirmation = defineFunction({
  name: 'deskpass-post-confirmation',
  entry: './handler.ts',
  timeoutSeconds: 30,
  memoryMB: 256,
});
