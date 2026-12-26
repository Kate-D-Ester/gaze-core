import migration from "../../migrations/scene-rigs.sql" with { type: "text" }
import { db } from "./index"

// Serialize the first deployment across replicas and keep the DDL atomic.
export async function ensureSceneRigTable() {
  await db.$client.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('gazecore.scene_rig'))`
    const [row] = await tx`SELECT to_regclass('scene_rig') IS NOT NULL AS ready`
    if (!row.ready) await tx.unsafe(migration).simple()
  })
}
