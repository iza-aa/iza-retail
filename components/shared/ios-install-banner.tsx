"use client";

import { useEffect, useState } from "react";
import { X, Share } from "lucide-react";
import { Button } from "@/components/ui/button";

const DISMISS_KEY = "azza_ios_install_banner_dismissed";

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !("MSStream" in window);
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // @ts-expect-error -- iOS Safari only
    navigator.standalone === true
  );
}

// docs/03-ARCHITECTURE.md §5 & docs/05b-UI-SPEC.md §10 — Apple gives no
// auto-prompt for Add to Home Screen, and push notifications on iOS only
// work once installed to the home screen, so we surface our own banner.
export function IosInstallBanner() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (localStorage.getItem(DISMISS_KEY)) return;
    if (isIos() && !isStandalone()) setShow(true);
  }, []);

  function dismiss() {
    localStorage.setItem(DISMISS_KEY, "1");
    setShow(false);
  }

  if (!show) return null;

  return (
    <div className="flex items-center gap-3 border-b bg-secondary px-4 py-2 text-sm text-secondary-foreground">
      <Share className="size-4 shrink-0" />
      <p className="flex-1">
        Install aplikasi ini: tap <strong>Bagikan</strong> lalu{" "}
        <strong>Tambah ke Layar Utama</strong> untuk notifikasi & akses offline penuh.
      </p>
      <Button variant="ghost" size="icon" className="size-6" onClick={dismiss}>
        <X className="size-4" />
      </Button>
    </div>
  );
}
