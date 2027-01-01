import { defineFunction } from '@aws-amplify/backend';

export const broadcastEmail = defineFunction({
  name: 'deskpass-broadcast-email',
  entry: './handler.ts',
  timeoutSeconds: 60,
  memoryMB: 256,
});
