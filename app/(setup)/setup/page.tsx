"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { LocationManager } from "@/components/setup/location-manager";
import { UserInviteForm } from "@/components/setup/user-invite-form";
import { ProductQuickForm } from "@/components/setup/product-quick-form";

const STEPS = ["Toko", "Gudang", "User", "Produk"] as const;

// docs/05-UI-FLOWS.md §1 — one-time wizard for a new owner. Also reachable
// later from Owner > "Kelola Toko & Gudang" (see app/owner/locations) since
// the owner can add locations any time, not just at first setup.
export default function SetupWizardPage() {
  const router = useRouter();
  const [step, setStep] = useState(0);

  const isLast = step === STEPS.length - 1;

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="mb-6 flex items-center gap-2">
        {STEPS.map((label, i) => (
          <div key={label} className="flex flex-1 items-center gap-2">
            <Badge variant={i <= step ? "default" : "outline"} className="font-mono">
              {i + 1}
            </Badge>
            <span className={i === step ? "text-sm font-medium" : "text-sm text-muted-foreground"}>
              {label}
            </span>
            {i < STEPS.length - 1 && <Separator className="flex-1" />}
          </div>
        ))}
      </div>

      <div className="space-y-4">
        {step === 0 && <LocationManager table="branches" entityLabel="Toko" />}
        {step === 1 && <LocationManager table="warehouses" entityLabel="Gudang" />}
        {step === 2 && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Opsional — bisa dilakukan belakangan dari menu Owner.
            </p>
            <UserInviteForm />
          </div>
        )}
        {step === 3 && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Opsional — bisa dilakukan belakangan dari menu Owner.
            </p>
            <ProductQuickForm />
          </div>
        )}
      </div>

      <div className="mt-6 flex justify-between">
        <Button
          type="button"
          variant="outline"
          disabled={step === 0}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          Kembali
        </Button>
        <Button
          type="button"
          onClick={() => {
            if (isLast) {
              router.push("/owner");
              router.refresh();
            } else {
              setStep((s) => Math.min(STEPS.length - 1, s + 1));
            }
          }}
        >
          {isLast ? "Selesai" : "Lanjut"}
        </Button>
      </div>
    </div>
  );
}
