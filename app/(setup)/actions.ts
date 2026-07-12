"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Role } from "@/lib/types";

export interface InviteUserInput {
  email: string;
  name: string;
  phone: string;
  role: Role;
  branchId: string | null;
  warehouseId: string | null;
}

// docs/05-UI-FLOWS.md §1 "Setup User" — owner invites staff by email; requires
// the service-role key (auth.admin.inviteUserByEmail), so this must run
// server-side, never in a client component.
export async function inviteUser(input: InviteUserInput) {
  const requester = await createClient();
  const {
    data: { user: requestingUser },
  } = await requester.auth.getUser();

  if (!requestingUser) return { error: "Unauthorized" };

  const { data: requesterProfile } = await requester
    .from("users")
    .select("role")
    .eq("id", requestingUser.id)
    .single();

  if (requesterProfile?.role !== "owner") {
    return { error: "Hanya owner yang bisa mengundang user." };
  }

  if (input.role !== "owner" && input.role !== "kepala_cabang" && input.role !== "kasir") {
    if (!input.warehouseId) return { error: "Role gudang wajib punya warehouse_id." };
  }
  if (input.role === "kepala_cabang" || input.role === "kasir") {
    if (!input.branchId) return { error: "Role cabang wajib punya branch_id." };
  }

  const admin = createAdminClient();

  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(
    input.email,
  );

  if (inviteError || !invited.user) {
    return { error: inviteError?.message ?? "Gagal mengundang user." };
  }

  const { error: profileError } = await admin.from("users").insert({
    id: invited.user.id,
    name: input.name,
    phone: input.phone || null,
    role: input.role,
    branch_id: input.role === "kepala_cabang" || input.role === "kasir" ? input.branchId : null,
    warehouse_id:
      input.role === "kepala_gudang" || input.role === "staf_gudang" ? input.warehouseId : null,
    is_active: true,
  });

  if (profileError) {
    return { error: profileError.message };
  }

  return { success: true };
}

export interface RegisterOwnerInput {
  email: string;
  password: string;
  name: string;
  phone: string;
}

export async function completeOwnerProfile(userId: string, input: RegisterOwnerInput) {
  const admin = createAdminClient();
  const { error } = await admin.from("users").upsert({
    id: userId,
    name: input.name,
    phone: input.phone || null,
    role: "owner",
    branch_id: null,
    warehouse_id: null,
    is_active: true,
  });
  return { error: error?.message };
}
