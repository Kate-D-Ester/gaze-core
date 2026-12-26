import { and, asc, desc, eq, getTableColumns, sql } from "drizzle-orm"
import { db, sceneRig, user } from "./index"

export type SceneRigRow = Omit<typeof sceneRig.$inferSelect, "userId">

export interface SceneRigStore {
  list(owner: string): Promise<SceneRigRow[]>
  get(owner: string, id: string): Promise<SceneRigRow | null>
  create(owner: string, name: string, hardware: unknown): Promise<SceneRigRow>
  activate(owner: string, id: string): Promise<SceneRigRow | null>
  saveWearer(
    owner: string,
    id: string,
    expectedRevision: number,
    wearer: unknown
  ): Promise<SceneRigRow | null>
  remove(owner: string, id: string): Promise<boolean>
}

const { userId, ...fields } = getTableColumns(sceneRig)
const nextRevision = sql<number>`${sceneRig.revision} + 1`

function ownedRig(owner: string, id: string) {
  return and(eq(userId, owner), eq(sceneRig.id, id))
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

// Serialize switches even when the account has no active rig to lock.
async function lockOwner(tx: Transaction, owner: string) {
  await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, owner))
    .for("no key update")
}

async function deactivate(tx: Transaction, owner: string) {
  await tx
    .update(sceneRig)
    .set({ active: false, revision: nextRevision })
    .where(and(eq(userId, owner), eq(sceneRig.active, true)))
}

export const sceneRigStore: SceneRigStore = {
  async list(owner) {
    return db
      .select(fields)
      .from(sceneRig)
      .where(eq(userId, owner))
      .orderBy(desc(sceneRig.active), asc(sceneRig.name), asc(sceneRig.id))
  },

  async get(owner, id) {
    const [rig] = await db
      .select(fields)
      .from(sceneRig)
      .where(ownedRig(owner, id))
    return rig ?? null
  },

  async create(owner, name, hardware) {
    return db.transaction(async (tx) => {
      await lockOwner(tx, owner)
      await deactivate(tx, owner)
      const [rig] = await tx
        .insert(sceneRig)
        .values({
          id: crypto.randomUUID(),
          userId: owner,
          name,
          hardware,
          active: true,
        })
        .returning(fields)
      return rig
    })
  },

  async activate(owner, id) {
    return db.transaction(async (tx) => {
      await lockOwner(tx, owner)
      const target = ownedRig(owner, id)
      const [rig] = await tx
        .select(fields)
        .from(sceneRig)
        .where(target)
        .for("update")
      if (!rig) return null
      if (rig.active) return rig

      await deactivate(tx, owner)
      const [activated] = await tx
        .update(sceneRig)
        .set({ active: true })
        .where(target)
        .returning(fields)
      return activated
    })
  },

  async saveWearer(owner, id, expectedRevision, wearer) {
    const [rig] = await db
      .update(sceneRig)
      .set({ wearer, revision: nextRevision })
      .where(
        and(
          ownedRig(owner, id),
          eq(sceneRig.active, true),
          eq(sceneRig.revision, expectedRevision)
        )
      )
      .returning(fields)
    return rig ?? null
  },

  async remove(owner, id) {
    const deleted = await db
      .delete(sceneRig)
      .where(ownedRig(owner, id))
      .returning({ id: sceneRig.id })
    return deleted.length === 1
  },
}
