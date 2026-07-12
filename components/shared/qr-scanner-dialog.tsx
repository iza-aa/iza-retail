"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Camera, Keyboard, ScanLine } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Alert, AlertDescription } from "@/components/ui/alert";

interface QrScannerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  onScan: (rawValue: string) => void;
}

// docs/05-UI-FLOWS.md §6 & docs/05b-UI-SPEC.md §9 — shared across goods
// receipt confirm, put-away, picking, and write-off. Falls back to manual
// text entry when the camera is unavailable or the QR label is unreadable
// (freezer condensation, low light — see docs/03-ARCHITECTURE.md §1).
export function QrScannerDialog({
  open,
  onOpenChange,
  title = "Scan QR Batch",
  description = "Arahkan kamera ke QR code pada karton.",
  onScan,
}: QrScannerDialogProps) {
  const regionId = useId().replace(/:/g, "-");
  const scannerRef = useRef<import("html5-qrcode").Html5Qrcode | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualValue, setManualValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || manualMode) return;

    let cancelled = false;

    import("html5-qrcode").then(({ Html5Qrcode }) => {
      if (cancelled) return;
      const scanner = new Html5Qrcode(regionId, { verbose: false });
      scannerRef.current = scanner;

      scanner
        .start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 250, height: 250 } },
          (decodedText) => {
            onScan(decodedText);
            onOpenChange(false);
          },
          () => {
            // per-frame decode miss — expected while aiming, ignore
          },
        )
        .catch(() => {
          if (!cancelled) setError("Kamera tidak tersedia. Gunakan input manual.");
        });
    });

    return () => {
      cancelled = true;
      const scanner = scannerRef.current;
      if (scanner) {
        scanner
          .stop()
          .then(() => scanner.clear())
          .catch(() => {});
        scannerRef.current = null;
      }
    };
  }, [open, manualMode, regionId, onScan, onOpenChange]);

  useEffect(() => {
    if (!open) {
      setManualMode(false);
      setManualValue("");
      setError(null);
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="size-5" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {!manualMode ? (
          <div className="space-y-3">
            <AspectRatio ratio={1} className="overflow-hidden border bg-black">
              <div id={regionId} className="size-full [&_video]:size-full [&_video]:object-cover" />
            </AspectRatio>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setManualMode(true)}
            >
              <Keyboard className="size-4" />
              Input manual
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="manual-qr">Kode / ID batch</Label>
              <Input
                id="manual-qr"
                value={manualValue}
                onChange={(e) => setManualValue(e.target.value)}
                placeholder="Tempel atau ketik kode batch"
              />
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => setManualMode(false)}
              >
                <Camera className="size-4" />
                Pakai kamera
              </Button>
              <Button
                type="button"
                className="flex-1"
                disabled={!manualValue.trim()}
                onClick={() => {
                  onScan(manualValue.trim());
                  onOpenChange(false);
                }}
              >
                Konfirmasi
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
