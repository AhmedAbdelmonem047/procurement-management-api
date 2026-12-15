import { ConflictException } from "@nestjs/common";

/**
 * State transitions for purchase requisitions.
 * A submitted requisition can be decided by the approval workflow or cancelled
 * by its requester. Approved, rejected, and cancelled are terminal states.
 */
export const REQUISITION_STATUS_TRANSITIONS = {
  draft: ["submitted", "cancelled"],
  submitted: ["approved", "rejected", "cancelled"],
  approved: [],
  rejected: [],
  cancelled: [],
} as const;

/**
 * State transitions for purchase orders.
 * An order must pass approval before it can be issued. Once issued, receiving
 * can move it to partially_received or received; terminal states cannot move.
 */
export const PURCHASE_ORDER_STATUS_TRANSITIONS = {
  draft: ["pending_approval", "cancelled"],
  pending_approval: ["approved", "rejected", "cancelled"],
  approved: ["issued", "cancelled"],
  rejected: [],
  issued: ["partially_received", "received"],
  partially_received: ["received"],
  received: [],
  cancelled: [],
} as const;

type TransitionMap = Readonly<Record<string, readonly string[]>>;

export function isAllowedStatusTransition(
  transitions: TransitionMap,
  currentStatus: string,
  nextStatus: string,
): boolean {
  return transitions[currentStatus]?.includes(nextStatus) ?? false;
}

function assertAllowedTransition(
  entityName: string,
  transitions: TransitionMap,
  currentStatus: string,
  nextStatus: string,
): void {
  if (!isAllowedStatusTransition(transitions, currentStatus, nextStatus)) {
    throw new ConflictException(
      `Invalid ${entityName} status transition: '${currentStatus}' -> '${nextStatus}'`,
    );
  }
}

export function assertAllowedRequisitionStatusTransition(
  currentStatus: string,
  nextStatus: string,
): void {
  assertAllowedTransition(
    "purchase requisition",
    REQUISITION_STATUS_TRANSITIONS,
    currentStatus,
    nextStatus,
  );
}

export function assertAllowedPurchaseOrderStatusTransition(
  currentStatus: string,
  nextStatus: string,
): void {
  assertAllowedTransition(
    "purchase order",
    PURCHASE_ORDER_STATUS_TRANSITIONS,
    currentStatus,
    nextStatus,
  );
}
