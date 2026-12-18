import fs from "fs";
import path from "path";

export const LOCAL_FIRESTORE_DB_PATH = path.join(process.cwd(), "local_firestore_db.json");

export const KNOWN_COLLECTIONS = [
  "access_rules",
  "employees",
  "partners",
  "hybrids",
  "lots",
  "dr_shipments",
  "opname_logs",
  "week_configs",
  "weekly_commitments",
  "weekly_partner_reports",
  "login_logs",
  "radar_bundles",
] as const;

export interface LocalFirestoreStore {
  _meta: {
    sourceProjectId?: string;
    sourceDatabaseId?: string;
    copiedAt?: string;
    opnameLogsNormalizedToStockOnly?: boolean;
    lastLocalWriteAt?: string;
  };
  collections: Record<string, Array<Record<string, any>>>;
}

export interface LocalDbMutationOp {
  type: "create" | "set" | "update" | "delete";
  colName: string;
  docId: string;
  data?: Record<string, any>;
  merge?: boolean;
  strictUpdate?: boolean;
}

let storeCache: LocalFirestoreStore | null = null;
let flushPromise: Promise<void> = Promise.resolve();

function createEmptyStore(): LocalFirestoreStore {
  const collections: Record<string, Array<Record<string, any>>> = {};
  for (const col of KNOWN_COLLECTIONS) {
    collections[col] = [];
  }
  return {
    _meta: {
      sourceProjectId: "local",
      sourceDatabaseId: "local",
      copiedAt: new Date().toISOString(),
    },
    collections,
  };
}

export function loadLocalFirestoreDb(): LocalFirestoreStore {
  if (storeCache) return storeCache;
  if (fs.existsSync(LOCAL_FIRESTORE_DB_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_FIRESTORE_DB_PATH, "utf8"));
      const collections: Record<string, Array<Record<string, any>>> = {};
      for (const col of KNOWN_COLLECTIONS) {
        collections[col] = Array.isArray(parsed?.collections?.[col])
          ? parsed.collections[col]
          : [];
      }
      if (parsed?.collections && typeof parsed.collections === "object") {
        for (const [k, v] of Object.entries(parsed.collections)) {
          if (!collections[k] && Array.isArray(v)) {
            collections[k] = v;
          }
        }
      }
      storeCache = {
        _meta: parsed?._meta || {},
        collections,
      };
      return storeCache;
    } catch (err) {
      console.error("Failed to read local_firestore_db.json:", err);
    }
  }
  storeCache = createEmptyStore();
  return storeCache;
}

function schedulePersistStore(): Promise<void> {
  if (!storeCache) return Promise.resolve();
  storeCache._meta.lastLocalWriteAt = new Date().toISOString();
  const snapshot = JSON.stringify(storeCache, null, 2);
  flushPromise = flushPromise
    .then(async () => {
      const tmpPath = `${LOCAL_FIRESTORE_DB_PATH}.tmp`;
      await fs.promises.writeFile(tmpPath, snapshot, "utf8");
      await fs.promises.rename(tmpPath, LOCAL_FIRESTORE_DB_PATH);
    })
    .catch((err) => {
      console.error("Failed to persist local_firestore_db.json:", err);
    });
  return flushPromise;
}

function resolveFieldMarkers(
  incomingVal: any,
  existingVal: any,
  nowMs: number,
): any {
  if (incomingVal === null || incomingVal === undefined) return incomingVal;
  if (typeof incomingVal === "object" && !Array.isArray(incomingVal)) {
    if (incomingVal.__localServerTs === true) {
      return { __radarFsTsMs: nowMs };
    }
    if (typeof incomingVal.__localIncrement === "number") {
      const baseNum = typeof existingVal === "number" && Number.isFinite(existingVal) ? existingVal : 0;
      return baseNum + incomingVal.__localIncrement;
    }
    if (typeof incomingVal.__radarFsTsMs === "number" && Object.keys(incomingVal).length === 1) {
      return { __radarFsTsMs: incomingVal.__radarFsTsMs };
    }
    const out: Record<string, any> = {};
    const prevObj =
      existingVal && typeof existingVal === "object" && !Array.isArray(existingVal)
        ? existingVal
        : {};
    for (const [k, v] of Object.entries(incomingVal)) {
      if (v !== undefined) {
        out[k] = resolveFieldMarkers(v, prevObj[k], nowMs);
      }
    }
    return out;
  }
  if (Array.isArray(incomingVal)) {
    return incomingVal.map((item) => resolveFieldMarkers(item, undefined, nowMs));
  }
  return incomingVal;
}

export function getAllLocalFirestoreCollections(): LocalFirestoreStore {
  return loadLocalFirestoreDb();
}

export function getLocalFirestoreCollection(colName: string): Array<Record<string, any>> {
  const store = loadLocalFirestoreDb();
  if (!Array.isArray(store.collections[colName])) {
    store.collections[colName] = [];
  }
  return store.collections[colName];
}

export function getLocalFirestoreDoc(colName: string, docId: string): Record<string, any> | null {
  const docs = getLocalFirestoreCollection(colName);
  const target = String(docId || "").trim();
  if (!target) return null;
  return docs.find((d) => String(d?.doc_id || "") === target) || null;
}

function isDeleteFieldMarker(val: any): boolean {
  return Boolean(val && typeof val === "object" && !Array.isArray(val) && val.__localDeleteField === true);
}

function applyServerDotPathPatch(
  target: Record<string, any>,
  rawKey: string,
  rawVal: any,
  nowMs: number,
): void {
  if (!rawKey) return;
  if (!rawKey.includes(".")) {
    if (isDeleteFieldMarker(rawVal)) {
      delete target[rawKey];
      return;
    }
    target[rawKey] = resolveFieldMarkers(rawVal, target[rawKey], nowMs);
    return;
  }
  const parts = rawKey.split(".").filter(Boolean);
  if (parts.length === 0) return;
  const deleting = isDeleteFieldMarker(rawVal);
  let cursor: Record<string, any> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
    const next = cursor[seg];
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      if (deleting) return;
      cursor[seg] = {};
    } else {
      cursor[seg] = { ...next };
    }
    cursor = cursor[seg];
  }
  const leaf = parts[parts.length - 1];
  if (deleting) {
    delete cursor[leaf];
  } else {
    cursor[leaf] = resolveFieldMarkers(rawVal, cursor[leaf], nowMs);
  }
}

export async function applyLocalFirestoreMutations(
  ops: LocalDbMutationOp[],
): Promise<{ applied: number }> {
  const store = loadLocalFirestoreDb();
  const nowMs = Date.now();
  let applied = 0;

  for (const op of ops) {
    const colName = String(op?.colName || "").trim();
    const docId = String(op?.docId || "").trim();
    if (!colName || !docId) continue;

    if (!Array.isArray(store.collections[colName])) {
      store.collections[colName] = [];
    }
    const list = store.collections[colName];
    const idx = list.findIndex((d) => String(d?.doc_id || "") === docId);

    if (op.type === "delete") {
      if (idx >= 0) {
        list.splice(idx, 1);
      }
      applied++;
      continue;
    }

    const rawData = op.data && typeof op.data === "object" ? op.data : {};

    if (op.type === "update") {
      if (idx < 0 && op.strictUpdate) {
        const err: any = new Error(`Document not found: ${colName}/${docId}`);
        err.code = "not-found";
        throw err;
      }
      const existing = idx >= 0 ? list[idx] : { doc_id: docId, createdAt: { __radarFsTsMs: nowMs } };
      const merged: Record<string, any> = { ...existing, doc_id: docId };
      for (const [k, v] of Object.entries(rawData)) {
        if (v !== undefined) {
          applyServerDotPathPatch(merged, k, v, nowMs);
        }
      }
      if (!merged.createdAt) merged.createdAt = { __radarFsTsMs: nowMs };
      if (!merged.updatedAt) merged.updatedAt = { __radarFsTsMs: nowMs };
      if (idx >= 0) list[idx] = merged;
      else list.push(merged);
      applied++;
      continue;
    }

    if (op.type === "set" && op.merge && idx >= 0) {
      const existing = list[idx];
      const merged: Record<string, any> = { ...existing, doc_id: docId };
      for (const [k, v] of Object.entries(rawData)) {
        if (v !== undefined) {
          applyServerDotPathPatch(merged, k, v, nowMs);
        }
      }
      if (!merged.createdAt) merged.createdAt = { __radarFsTsMs: nowMs };
      if (!merged.updatedAt) merged.updatedAt = { __radarFsTsMs: nowMs };
      list[idx] = merged;
      applied++;
      continue;
    }

    // "create" or "set" (replace)
    const resolved: Record<string, any> = { doc_id: docId };
    const existingForMarkers = idx >= 0 ? list[idx] : {};
    for (const [k, v] of Object.entries(rawData)) {
      if (v !== undefined) {
        resolved[k] = resolveFieldMarkers(v, existingForMarkers[k], nowMs);
      }
    }
    if (!resolved.createdAt) {
      resolved.createdAt = existingForMarkers?.createdAt || { __radarFsTsMs: nowMs };
    }
    if (!resolved.updatedAt) {
      resolved.updatedAt = { __radarFsTsMs: nowMs };
    }
    if (idx >= 0) list[idx] = resolved;
    else list.push(resolved);
    applied++;
  }

  if (applied > 0) {
    await schedulePersistStore();
  }
  return { applied };
}

export async function replaceAllLocalFirestoreCollections(
  collections: Record<string, Array<Record<string, any>>>,
): Promise<{ totalDocs: number }> {
  const store = loadLocalFirestoreDb();
  let totalDocs = 0;
  for (const [col, docs] of Object.entries(collections || {})) {
    if (Array.isArray(docs)) {
      store.collections[col] = docs.map((d) => ({ ...d }));
      totalDocs += docs.length;
    }
  }
  await schedulePersistStore();
  return { totalDocs };
}
