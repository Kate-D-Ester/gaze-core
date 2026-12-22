import migration from "../../migrations/device-code.sql" with { type: "text" }
import { db } from "./index"

// Older installations already have Better Auth accounts but no native grants.
// Serialize the first deployment across replicas and keep the DDL atomic.
export async function ensureDeviceCodeTable() {
  await db.$client.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('gazecore.device_code'))`
    const [row] = await tx`SELECT to_regclass('device_code') IS NOT NULL AS ready`
    if (!row.ready) await tx.unsafe(migration).simple()
  })
}
