import type { Role } from "@/lib/types";

// docs/06-ROLES-PERMISSIONS.md — mirrors the matrix; RLS in Postgres is the
// real enforcement boundary, this is for UI gating only (menu visibility,
// route guards for a better UX, not a security control).

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner",
  kepala_gudang: "Kepala Gudang",
  staf_gudang: "Staf Gudang",
  kepala_cabang: "Kepala Cabang",
  kasir: "Kasir",
};

export const ROLE_HOME: Record<Role, string> = {
  owner: "/owner",
  kepala_gudang: "/warehouse",
  staf_gudang: "/warehouse",
  kepala_cabang: "/branch",
  kasir: "/pos",
};

export function canApprove(role: Role): boolean {
  return role === "owner" || role === "kepala_gudang" || role === "kepala_cabang";
}

export function canManageMasterData(role: Role): boolean {
  return role === "owner";
}

export function canViewFinancials(role: Role): boolean {
  return role === "owner";
}

export function canSubmitWriteOff(role: Role): boolean {
  return role !== "owner";
}

export function isWarehouseRole(role: Role): boolean {
  return role === "kepala_gudang" || role === "staf_gudang";
}

export function isBranchRole(role: Role): boolean {
  return role === "kepala_cabang" || role === "kasir";
}
