"use client";

import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { useQuery, usePowerSync } from "@powersync/react";
import { Search, ScanLine, ShoppingCart, Plus, Minus, Trash2, Printer, Send } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { QrScannerDialog } from "@/components/shared/qr-scanner-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { formatIDR, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Product, PaymentMethod } from "@/lib/types";

interface CartLine {
  product: Product;
  quantity: number;
}

interface ReceiptData {
  saleId: string;
  createdAt: string;
  paymentMethod: PaymentMethod;
  lines: CartLine[];
  total: number;
  amountReceived: number | null;
  change: number | null;
}

const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: "Tunai",
  edc: "EDC",
  qris: "QRIS",
};

const CASH_DENOMINATIONS = [1000, 2000, 5000, 10000, 20000, 50000, 100000];

function formatDenomination(amount: number): string {
  return amount >= 1000 ? `${amount / 1000}rb` : String(amount);
}

export default function PosPage() {
  const { user } = useCurrentUser();
  const powersync = usePowerSync();
  // Reads the local PowerSync SQLite mirror (synced via the global_master
  // bucket, powersync-sync-rules.yaml) instead of a live Supabase REST call
  // — the catalog needs to be there even with zero connectivity, and
  // useQuery re-emits automatically whenever the local table changes.
  const { data: products, isLoading: loadingProducts } = useQuery<Product>(
    "SELECT * FROM products WHERE is_active = 1 ORDER BY name",
  );
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [amountReceived, setAmountReceived] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category).filter(Boolean));
    return Array.from(set).sort();
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCategory = category === "all" || p.category === category;
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode_manufacturer.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    });
  }, [products, search, category]);

  const addToCart = useCallback((product: Product) => {
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.product.id === product.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [...prev, { product, quantity: 1 }];
    });
    toast.success(`${product.name} ditambahkan ke keranjang`);
  }, []);

  const updateQuantity = useCallback((productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.product.id === productId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    );
  }, []);

  const removeLine = useCallback((productId: string) => {
    setCart((prev) => prev.filter((l) => l.product.id !== productId));
  }, []);

  const handleScan = useCallback(
    (rawValue: string) => {
      const barcode = rawValue.trim();
      const match = products.find((p) => p.barcode_manufacturer === barcode);
      if (!match) {
        toast.error("Produk tidak ditemukan");
        return;
      }
      addToCart(match);
    },
    [products, addToCart],
  );

  const total = useMemo(() => cart.reduce((sum, l) => sum + l.quantity * l.product.price, 0), [cart]);
  const itemCount = useMemo(() => cart.reduce((sum, l) => sum + l.quantity, 0), [cart]);

  const amountReceivedNum = Number(amountReceived) || 0;
  const change = paymentMethod === "cash" ? amountReceivedNum - total : 0;
  const canCheckout = cart.length > 0 && !submitting && (paymentMethod !== "cash" || amountReceivedNum >= total);

  const handleCheckout = useCallback(async () => {
    if (!user || cart.length === 0) return;
    setSubmitting(true);
    const saleId = crypto.randomUUID();
    const localId = crypto.randomUUID();
    const lines = cart;
    const saleTotal = total;
    const createdAt = new Date().toISOString();

    try {
      // Local-first write (lib/powersync/schema.ts) instead of a direct Supabase
      // insert — PowerSync queues this via its SQLite triggers and the backend
      // connector (lib/powersync/connector.ts) drains it through /sync-sale once
      // online (docs/09-POWERSYNC-CONFIG.md §3). Works fully offline; the sale is
      // captured locally even if this device never reconnects until later.
      await powersync.writeTransaction(async (tx) => {
        await tx.execute(
          `INSERT INTO sales (id, local_id, branch_id, cashier_id, payment_method, total_amount, created_at, synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [saleId, localId, user.branch_id, user.id, paymentMethod, saleTotal, createdAt, null],
        );
        for (const l of lines) {
          await tx.execute(
            `INSERT INTO sale_items (id, sale_id, product_id, quantity, unit_price, subtotal)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [crypto.randomUUID(), saleId, l.product.id, l.quantity, l.product.price, l.quantity * l.product.price],
          );
        }
      });

      toast.success(navigator.onLine ? "Transaksi tersimpan" : "Transaksi tersimpan lokal — akan sync saat online");
      setReceipt({
        saleId,
        createdAt,
        paymentMethod,
        lines,
        total: saleTotal,
        amountReceived: paymentMethod === "cash" ? amountReceivedNum : null,
        change: paymentMethod === "cash" ? change : null,
      });
      setCart([]);
      setAmountReceived("");
      setCartOpen(false);
    } catch {
      toast.error("Transaksi gagal disimpan", { description: "Coba lagi — keranjang masih tersimpan." });
    } finally {
      setSubmitting(false);
    }
  }, [user, cart, total, paymentMethod, amountReceivedNum, change, powersync]);

  return (
    <AppShell title="Kasir">
      <div className="flex flex-col gap-4 pb-28 lg:grid lg:grid-cols-[1fr_380px] lg:items-start lg:gap-6 lg:pb-0">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex gap-2">
            <InputGroup className="h-11 flex-1">
              <InputGroupAddon>
                <Search className="size-4" />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="Cari nama, SKU, atau barcode..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </InputGroup>
            <Button
              type="button"
              size="icon-lg"
              className="size-11 shrink-0"
              onClick={() => setScannerOpen(true)}
              aria-label="Scan barcode produk"
            >
              <ScanLine className="size-5" />
            </Button>
          </div>

          {categories.length > 0 && (
            <div className="overflow-x-auto">
              <ToggleGroup
                value={[category]}
                onValueChange={(v) => setCategory(v[0] ?? "all")}
                className="w-max"
              >
                <ToggleGroupItem value="all" className="h-9 px-3">
                  Semua
                </ToggleGroupItem>
                {categories.map((c) => (
                  <ToggleGroupItem key={c} value={c} className="h-9 px-3">
                    {c}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          )}

          {loadingProducts ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-24 w-full" />
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Search />
                </EmptyMedia>
                <EmptyTitle>Produk tidak ditemukan</EmptyTitle>
                <EmptyDescription>Coba kata kunci lain atau ganti kategori.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {filteredProducts.map((product) => (
                <ProductCard key={product.id} product={product} onAdd={addToCart} />
              ))}
            </div>
          )}
        </div>

        {/* Tablet/desktop: fixed cart panel alongside the product grid. */}
        <div className="hidden lg:sticky lg:top-4 lg:block">
          <CartPanel
            cart={cart}
            total={total}
            paymentMethod={paymentMethod}
            onPaymentMethodChange={setPaymentMethod}
            amountReceived={amountReceived}
            onAmountReceivedChange={setAmountReceived}
            change={change}
            onQtyChange={updateQuantity}
            onRemove={removeLine}
            onCheckout={handleCheckout}
            canCheckout={canCheckout}
            submitting={submitting}
          />
        </div>
      </div>

      {/* Mobile: floating trigger opens the cart as a bottom drawer. */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background p-3 lg:hidden">
        <Drawer open={cartOpen} onOpenChange={setCartOpen}>
          <DrawerTrigger
            disabled={cart.length === 0}
            className={cn(
              buttonVariants({ size: "lg" }),
              "h-12 w-full justify-between text-base disabled:pointer-events-none disabled:opacity-50",
            )}
          >
            <span className="flex items-center gap-2">
              <ShoppingCart className="size-5" />
              Keranjang
              {itemCount > 0 && <Badge variant="secondary">{itemCount}</Badge>}
            </span>
            <span className="font-mono">{formatIDR(total)}</span>
          </DrawerTrigger>
          <DrawerContent className="max-h-[92dvh]">
            <DrawerHeader>
              <DrawerTitle>Keranjang</DrawerTitle>
              <DrawerDescription>Periksa pesanan sebelum bayar.</DrawerDescription>
            </DrawerHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              <CartPanel
                cart={cart}
                total={total}
                paymentMethod={paymentMethod}
                onPaymentMethodChange={setPaymentMethod}
                amountReceived={amountReceived}
                onAmountReceivedChange={setAmountReceived}
                change={change}
                onQtyChange={updateQuantity}
                onRemove={removeLine}
                onCheckout={handleCheckout}
                canCheckout={canCheckout}
                submitting={submitting}
                bare
              />
            </div>
          </DrawerContent>
        </Drawer>
      </div>

      <QrScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Scan Barcode Produk"
        description="Arahkan kamera ke barcode manufaktur pada kemasan produk."
        onScan={handleScan}
      />

      <ReceiptDialog receipt={receipt} onClose={() => setReceipt(null)} />
    </AppShell>
  );
}

function ProductCard({ product, onAdd }: { product: Product; onAdd: (product: Product) => void }) {
  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={() => onAdd(product)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onAdd(product);
        }
      }}
      className="flex min-h-[88px] cursor-pointer justify-between gap-2 p-3 transition-colors hover:bg-muted/50 active:bg-muted"
    >
      <div className="min-w-0">
        <p className="line-clamp-2 text-sm font-medium">{product.name}</p>
        <p className="truncate text-xs text-muted-foreground">{product.category}</p>
      </div>
      <p className="font-mono text-sm font-semibold">{formatIDR(product.price)}</p>
    </Card>
  );
}

function CartPanel({
  cart,
  total,
  paymentMethod,
  onPaymentMethodChange,
  amountReceived,
  onAmountReceivedChange,
  change,
  onQtyChange,
  onRemove,
  onCheckout,
  canCheckout,
  submitting,
  bare = false,
}: {
  cart: CartLine[];
  total: number;
  paymentMethod: PaymentMethod;
  onPaymentMethodChange: (v: PaymentMethod) => void;
  amountReceived: string;
  onAmountReceivedChange: (v: string) => void;
  change: number;
  onQtyChange: (productId: string, delta: number) => void;
  onRemove: (productId: string) => void;
  onCheckout: () => void;
  canCheckout: boolean;
  submitting: boolean;
  bare?: boolean;
}) {
  const body = (
    <div className="flex flex-col gap-4">
      {cart.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          Keranjang masih kosong. Tap produk atau scan barcode untuk menambah.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {cart.map((line) => (
            <div key={line.product.id} className="flex items-center gap-2 border-b pb-2 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{line.product.name}</p>
                <p className="font-mono text-xs text-muted-foreground">{formatIDR(line.product.price)}</p>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  className="size-8"
                  onClick={() => onQtyChange(line.product.id, -1)}
                  aria-label="Kurangi jumlah"
                >
                  <Minus className="size-3.5" />
                </Button>
                <span className="w-6 text-center font-mono text-sm">{line.quantity}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  className="size-8"
                  onClick={() => onQtyChange(line.product.id, 1)}
                  aria-label="Tambah jumlah"
                >
                  <Plus className="size-3.5" />
                </Button>
              </div>
              <p className="w-20 shrink-0 text-right font-mono text-sm">
                {formatIDR(line.quantity * line.product.price)}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-8 text-destructive"
                onClick={() => onRemove(line.product.id)}
                aria-label="Hapus dari keranjang"
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between border-t pt-3">
        <span className="text-sm font-medium">Total</span>
        <span className="font-mono text-xl font-semibold">{formatIDR(total)}</span>
      </div>

      <div className="space-y-2">
        <Label>Metode Bayar</Label>
        <RadioGroup
          value={paymentMethod}
          onValueChange={(v) => onPaymentMethodChange(v as PaymentMethod)}
          className="grid grid-cols-2 gap-2"
        >
          {(["cash", "edc"] as PaymentMethod[]).map((method) => (
            <Label
              key={method}
              htmlFor={`payment-${method}`}
              className={cn(
                "flex h-11 cursor-pointer items-center justify-center border px-2 text-sm font-medium",
                paymentMethod === method ? "border-primary bg-primary text-primary-foreground" : "border-input",
              )}
            >
              <span className="sr-only">
                <RadioGroupItem value={method} id={`payment-${method}`} />
              </span>
              {PAYMENT_LABEL[method]}
            </Label>
          ))}
        </RadioGroup>
      </div>

      {paymentMethod === "cash" && (
        <div className="space-y-2">
          <Label htmlFor="amount-received">Uang Diterima</Label>
          <Input
            id="amount-received"
            type="number"
            inputMode="numeric"
            min={0}
            className="h-11 font-mono"
            value={amountReceived}
            onChange={(e) => onAmountReceivedChange(e.target.value)}
            placeholder="0"
          />

          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
            {CASH_DENOMINATIONS.map((amount) => (
              <Button
                key={amount}
                type="button"
                variant="outline"
                className="h-9 px-1 font-mono text-xs sm:text-sm"
                onClick={() =>
                  onAmountReceivedChange(String((Number(amountReceived) || 0) + amount))
                }
              >
                +{formatDenomination(amount)}
              </Button>
            ))}
            <Button
              type="button"
              variant="outline"
              className="h-9 px-1 text-xs sm:text-sm"
              onClick={() => onAmountReceivedChange(String(total))}
            >
              Uang Pas
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-9 px-1 text-xs text-muted-foreground sm:text-sm"
              onClick={() => onAmountReceivedChange("")}
            >
              Reset
            </Button>
          </div>

          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Kembalian</span>
            <span className={cn("font-mono font-medium", change < 0 && "text-destructive")}>
              {formatIDR(Math.max(change, 0))}
            </span>
          </div>
        </div>
      )}

      <Button type="button" className="h-12 w-full text-base" disabled={!canCheckout} onClick={onCheckout}>
        {submitting ? "Menyimpan..." : "Bayar"}
      </Button>
    </div>
  );

  if (bare) return body;

  return (
    <Card className="gap-3 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <ShoppingCart className="size-4" />
        Keranjang
      </h2>
      {body}
    </Card>
  );
}

function buildReceiptWaText(receipt: ReceiptData): string {
  const lines = [
    "*Struk Transaksi*",
    `${formatDateTime(receipt.createdAt)} · ${PAYMENT_LABEL[receipt.paymentMethod]}`,
    "",
    ...receipt.lines.map((l) => `${l.product.name} x${l.quantity}  ${formatIDR(l.quantity * l.product.price)}`),
    "",
    `Total: ${formatIDR(receipt.total)}`,
  ];
  if (receipt.amountReceived !== null) {
    lines.push(`Diterima: ${formatIDR(receipt.amountReceived)}`, `Kembalian: ${formatIDR(receipt.change ?? 0)}`);
  }
  return lines.join("\n");
}

function ReceiptDialog({ receipt, onClose }: { receipt: ReceiptData | null; onClose: () => void }) {
  return (
    <Dialog open={!!receipt} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Struk Transaksi</DialogTitle>
          <DialogDescription>
            {receipt ? `${formatDateTime(receipt.createdAt)} · ${PAYMENT_LABEL[receipt.paymentMethod]}` : ""}
          </DialogDescription>
        </DialogHeader>
        {receipt && (
          <div className="space-y-3 text-sm">
            <ScrollArea className="max-h-56">
              <div className="space-y-1.5 pr-2">
                {receipt.lines.map((l) => (
                  <div key={l.product.id} className="flex justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate">
                      {l.product.name} <span className="text-muted-foreground">x{l.quantity}</span>
                    </span>
                    <span className="font-mono">{formatIDR(l.quantity * l.product.price)}</span>
                  </div>
                ))}
              </div>
            </ScrollArea>
            <div className="space-y-1 border-t pt-2">
              <div className="flex justify-between font-medium">
                <span>Total</span>
                <span className="font-mono">{formatIDR(receipt.total)}</span>
              </div>
              {receipt.amountReceived !== null && (
                <>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Diterima</span>
                    <span className="font-mono">{formatIDR(receipt.amountReceived)}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Kembalian</span>
                    <span className="font-mono">{formatIDR(receipt.change ?? 0)}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
        <DialogFooter className="grid grid-cols-2 gap-2 sm:grid-cols-2 sm:justify-normal">
          <Button type="button" variant="outline" onClick={() => window.print()}>
            <Printer className="size-4" />
            Cetak
          </Button>
          <Button
            type="button"
            onClick={() => {
              if (!receipt) return;
              // wa.me with no phone number opens WhatsApp's own contact picker —
              // cashier/customer picks who receives it, no phone number capture
              // needed in the POS flow. User-initiated share, not an automated
              // business message, so it doesn't need Meta template approval.
              const url = `https://wa.me/?text=${encodeURIComponent(buildReceiptWaText(receipt))}`;
              window.open(url, "_blank", "noopener,noreferrer");
            }}
          >
            <Send className="size-4" />
            Kirim
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
