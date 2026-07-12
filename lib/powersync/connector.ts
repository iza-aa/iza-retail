// PowerSync backend connector for Azza Frozen Food.
//
// Implements docs/09-POWERSYNC-CONFIG.md §3's uploadData routing logic against
// the real @powersync/web 1.39.0 API surface (see report / code comments below
// for where the installed SDK's shape differs from the doc's pseudocode).

import type {
  AbstractPowerSyncDatabase,
  CrudEntry,
  PowerSyncBackendConnector,
  PowerSyncCredentials,
} from "@powersync/web";
import { UpdateType } from "@powersync/web";
import { createClient } from "@/lib/supabase/client";

// Tables whose Postgres primary key is NOT `id` (see lib/powersync/schema.ts
// header comment / final report gap note). PowerSync's client-side Table
// always has an implicit `id` column; for these two tables the sync rules
// need to alias the real PK (account_code / key) AS id for round-tripping
// to work at all. When applying ops back to Supabase we must target the
// *real* Postgres PK, not the literal string "id".
const NATURAL_PRIMARY_KEY: Record<string, string> = {
  chart_of_accounts: "account_code",
  app_settings: "key",
};

function primaryKeyFor(table: string): string {
  return NATURAL_PRIMARY_KEY[table] ?? "id";
}

export class SupabaseConnector implements PowerSyncBackendConnector {
  readonly supabase = createClient();

  async fetchCredentials(): Promise<PowerSyncCredentials | null> {
    const {
      data: { session },
      error,
    } = await this.supabase.auth.getSession();

    if (error) {
      throw error;
    }
    if (!session) {
      // Not signed in — PowerSync will stay disconnected until connect() is
      // called again after auth succeeds.
      return null;
    }

    const endpoint = process.env.NEXT_PUBLIC_POWERSYNC_URL;
    if (!endpoint) {
      throw new Error(
        "NEXT_PUBLIC_POWERSYNC_URL is not set — cannot connect to the PowerSync instance.",
      );
    }

    return {
      endpoint,
      token: session.access_token,
      expiresAt: session.expires_at
        ? new Date(session.expires_at * 1000)
        : undefined,
    };
  }

  /**
   * Called by the PowerSync SDK whenever there is local (SQLite) data queued
   * to push to Supabase. The SDK calls this repeatedly (retrying on thrown
   * errors, per PowerSyncBackendConnector's contract) until the queue is
   * drained, so we only need to drain a single transaction per call.
   */
  async uploadData(database: AbstractPowerSyncDatabase): Promise<void> {
    const transaction = await database.getNextCrudTransaction();
    if (!transaction) {
      return;
    }

    try {
      for (const op of transaction.crud) {
        await this.applyOp(op, database);
      }
      await transaction.complete();
    } catch (error) {
      // Leave the transaction in the local queue — PowerSync retries
      // uploadData after the configured backoff (default 5s).
      console.error("[PowerSync] uploadData failed, will retry", error);
      throw error;
    }
  }

  private async applyOp(
    op: CrudEntry,
    database: AbstractPowerSyncDatabase,
  ): Promise<void> {
    switch (op.table) {
      case "sales":
        return this.syncSale(op, database);

      case "sale_items":
        // Bundled with the parent 'sales' op above (via /sync-sale) — skip.
        return;

      case "batches":
        // Goods receipt is offline-first & already complete on the client
        // (id/batch_code/qr_payload generated locally). Apply directly, then
        // let the server correct batch_code conflicts + generate the journal.
        await this.applyToSupabase(op);
        await this.invokeEdgeFunction("sync-batch-receipt", op.opData);
        return;

      case "stock_movements":
        return this.handleStockMovement(op);

      case "transfers":
        return this.handleTransfer(op);

      case "write_offs":
        return this.handleWriteOff(op);

      default:
        // Master data (products / branches / warehouses / app_settings)
        // edited by the owner — last-write-wins, apply directly.
        await this.applyToSupabase(op);
        return;
    }
  }

  private async syncSale(
    op: CrudEntry,
    database: AbstractPowerSyncDatabase,
  ): Promise<void> {
    if (op.op === UpdateType.DELETE) {
      // Sales are never deleted from the client — defensive log & drop.
      console.error("[PowerSync] unexpected DELETE on sales, dropping", op.id);
      return;
    }

    // sale_items live in a separate local table; pull the current rows for
    // this sale straight out of SQLite (already committed locally) rather
    // than trying to correlate crud-queue entries across tables.
    const items = await database.getAll<Record<string, unknown>>(
      "SELECT * FROM sale_items WHERE sale_id = ?",
      [op.id],
    );

    const { error } = await this.supabase.functions.invoke("sync-sale", {
      body: { sale: op.opData, items },
    });
    if (error) throw error;
  }

  private async handleStockMovement(op: CrudEntry): Promise<void> {
    if (op.op === UpdateType.DELETE) {
      console.error(
        "[PowerSync] unexpected DELETE on stock_movements, dropping",
        op.id,
      );
      return;
    }

    const type = op.opData?.type;

    if (type === "receipt") {
      // Additive only (new stock in) — no read-then-write of existing stock,
      // so no cross-device race condition. Safe to apply directly & is
      // idempotent by id (retry-safe).
      await this.applyToSupabase(op);
      return;
    }

    if (type === "sale" || type === "transfer" || type === "write_off") {
      // docs/09-POWERSYNC-CONFIG.md §3: client must NEVER write these types
      // locally — they require FEFO allocation against live server-side
      // stock and are only ever created by /sync-sale or /respond-approval.
      // The doc's pseudocode says RAISE; we deliberately don't rethrow here
      // (that would crash the whole upload batch / retry loop forever on an
      // op that can never succeed) — log loudly and drop instead.
      console.error(
        `[PowerSync] BUG: stock_movements type='${type}' was written from the client ` +
          `(id=${op.id}). This must never happen — client is only allowed to write ` +
          `'receipt' movements. Dropping this op instead of raising to avoid jamming ` +
          `the upload queue.`,
        op.opData,
      );
      return;
    }

    console.error(
      `[PowerSync] stock_movements with unrecognized type='${type}', dropping op id=${op.id}`,
      op.opData,
    );
  }

  private async handleTransfer(op: CrudEntry): Promise<void> {
    if (op.op === UpdateType.DELETE) {
      console.error(
        "[PowerSync] unexpected DELETE on transfers, dropping",
        op.id,
      );
      return;
    }

    const { error: submitError } = await this.supabase.functions.invoke(
      "submit-transfer",
      { body: op.opData },
    );
    if (submitError) throw submitError;

    const { error: approvalError } = await this.supabase.functions.invoke(
      "request-approval",
      {
        body: {
          type: "transfer",
          entity_id: op.opData?.id ?? op.id,
          requested_by: op.opData?.requested_by,
        },
      },
    );
    if (approvalError) throw approvalError;
  }

  private async handleWriteOff(op: CrudEntry): Promise<void> {
    if (op.op === UpdateType.DELETE) {
      console.error(
        "[PowerSync] unexpected DELETE on write_offs, dropping",
        op.id,
      );
      return;
    }

    await this.applyToSupabase(op);

    const { error } = await this.supabase.functions.invoke(
      "request-approval",
      {
        body: {
          type: "write_off",
          entity_id: op.opData?.id ?? op.id,
          requested_by: op.opData?.reported_by,
        },
      },
    );
    if (error) throw error;
  }

  private async invokeEdgeFunction(
    name: string,
    body: Record<string, unknown> | undefined,
  ): Promise<void> {
    const { error } = await this.supabase.functions.invoke(name, { body });
    if (error) throw error;
  }

  /** Apply a single CRUD op directly to Supabase via REST (last-write-wins). */
  private async applyToSupabase(op: CrudEntry): Promise<void> {
    const table = op.table;
    const pk = primaryKeyFor(table);

    // Strip the (implicit, PowerSync-only) `id` field for tables whose real
    // Postgres PK is something else — see NATURAL_PRIMARY_KEY above.
    const data: Record<string, unknown> = { ...op.opData };
    if (pk !== "id") {
      delete data.id;
    } else {
      data.id = op.id;
    }

    switch (op.op) {
      case UpdateType.PUT: {
        const { error } = await this.supabase
          .from(table)
          .upsert(data, { onConflict: pk });
        if (error) throw error;
        return;
      }
      case UpdateType.PATCH: {
        const { error } = await this.supabase
          .from(table)
          .update(data)
          .eq(pk, op.id);
        if (error) throw error;
        return;
      }
      case UpdateType.DELETE: {
        const { error } = await this.supabase
          .from(table)
          .delete()
          .eq(pk, op.id);
        if (error) throw error;
        return;
      }
    }
  }
}
