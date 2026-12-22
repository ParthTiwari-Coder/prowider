import type { ServiceId } from "./types";

// Display copy of ALLOCATION_RULES in backend/distribution.py. Keep the two in step.
export const ALLOCATION_RULES: {
  serviceId: ServiceId;
  mandatory: number[];
  pool: number[];
  fromPool: number;
}[] = [
  { serviceId: 1, mandatory: [1], pool: [2, 3, 4], fromPool: 2 },
  { serviceId: 2, mandatory: [5], pool: [6, 7, 8], fromPool: 2 },
  { serviceId: 3, mandatory: [1, 4], pool: [2, 3, 5, 6, 7, 8], fromPool: 1 },
];

export function allocationRole(providerId: number): string {
  return ALLOCATION_RULES.flatMap((rule) => {
    if (rule.mandatory.includes(providerId)) return [`Service ${rule.serviceId}: always`];
    if (rule.pool.includes(providerId)) return [`Service ${rule.serviceId}: rotation`];
    return [];
  }).join(" · ");
}
