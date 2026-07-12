"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// docs/05b-UI-SPEC.md §1 — small, non-intrusive, never blocking the workflow.
export function OfflineIndicator() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    setOnline(navigator.onLine);
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  if (online) return null;

  return (
    <Tooltip>
      <TooltipTrigger render={
        <Badge variant="outline" className="gap-1.5 text-muted-foreground">
          <WifiOff className="size-3.5" />
          Offline — akan sync
        </Badge>
      } />
      <TooltipContent>
        Data tersimpan lokal dan akan tersinkron otomatis saat koneksi kembali.
      </TooltipContent>
    </Tooltip>
  );
}
