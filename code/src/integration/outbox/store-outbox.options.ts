import { MessagingOptions } from '@sellgar/outbox';

export const STORE_OUTBOX_OPTIONS: MessagingOptions = {
  producer: 'store_srv',
  eventClientToken: 'STORE_EVENT_SERVICE',
};
