import type { Operation } from "./connector";

export type OutboxItem = {
  operation: Operation;
  deliverAt?: number;
  createdAt: number;
};

export function enqueueOutbox(list: OutboxItem[], operation: Operation, deliverAt?: number, now = Date.now()): OutboxItem[] {
  if (list.some((item) => item.operation.id === operation.id)) return list;
  return [...list, { operation, deliverAt, createdAt: now }];
}

export function dueOutboxItems(list: readonly OutboxItem[], now = Date.now()): OutboxItem[] {
  return list.filter((item) => !item.deliverAt || item.deliverAt <= now);
}
