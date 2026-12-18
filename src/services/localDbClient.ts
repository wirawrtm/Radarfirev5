import { Timestamp } from "firebase/firestore";

const TS_MARKER_KEY = "__radarFsTsMs";

const STATIC_DB_IDB_NAME = "radar_advanta_static_local_db_v1";
const STATIC_DB_IDB_STORE = "store";
const STATIC_DB_IDB_KEY = "snapshot_v1";

export interface LocalDbMutationRequestOp {
  type: "create" | "set" | "update" | "delete";
  colName: string;
  docId: string;
  data?: Record<string, any>;
  merge?: boolean;
  strictUpdate?: boolean;
}

interface RawLocalStoreSnapshot {
  _meta: Record<string, any>;
  collections: Record<string, Array<Record<string, any>>>;
  seededVersion?: string;
  lastClientWriteMs?: number;
}

let resolvedBackendMode: "unknown" | "express" | "static-client" = "unknown";
let staticStoreMemory: RawLocalStoreSnapshot | null = null;
let staticStoreInitPromise: Promise<RawLocalStoreSnapshot> | null = null;
let staticPersistChain: Promise<void> = Promise.resolve();
let staticIdbPromise: Promise<IDBDatabase | null> | null = null;

export function serializeForLocalDb(val: any): any {
  if (val === null || val === undefined) return val;
  if (val instanceof Timestamp) {
    return { [TS_MARKER_KEY]: val.toMillis() };
  }
  if (typeof val === "object") {
    const methodName = (val as any)?._methodName;
    if (methodName === "serverTimestamp") {
      return { __localServerTs: true };
    }
    if (methodName === "deleteField") {
      return { __localDeleteField: true };
    }
    if (methodName === "increment") {
      const op = Number((val as any)?._operand ?? 1);
      return { __localIncrement: Number.isFinite(op) ? op : 1 };
    }
    if (typeof val.toMillis === "function") {
      try {
        return { [TS_MARKER_KEY]: val.toMillis() };
      } catch {
        return null;
      }
    }
    if (val instanceof Date) {
      return { [TS_MARKER_KEY]: val.getTime() };
    }
    if (Array.isArray(val)) {
      return val.map(serializeForLocalDb);
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined && typeof v !== "function") {
        const serialized = serializeForLocalDb(v);
        if (serialized !== undefined) {
          out[k] = serialized;
        }
      }
    }
    return out;
  }
  return val;
}

export function deserializeFromLocalDb(val: any): any {
  if (val === null || val === undefined || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return val.map(deserializeFromLocalDb);
  }
  if (
    TS_MARKER_KEY in val &&
    typeof val[TS_MARKER_KEY] === "number" &&
    Object.keys(val).length === 1
  ) {
    return Timestamp.fromMillis(val[TS_MARKER_KEY]);
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = deserializeFromLocalDb(v);
  }
  return out;
}

function openStaticLocalDbIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (staticIdbPromise) return staticIdbPromise;

  staticIdbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(STATIC_DB_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STATIC_DB_IDB_STORE)) {
          db.createObjectStore(STATIC_DB_IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          staticIdbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        staticIdbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        staticIdbPromise = null;
        resolve(null);
      };
    } catch {
      staticIdbPromise = null;
      resolve(null);
    }
  });

  return staticIdbPromise;
}

async function readStaticSnapshotFromIdb(): Promise<RawLocalStoreSnapshot | null> {
  const idb = await openStaticLocalDbIdb();
  if (!idb) return null;
  return new Promise<RawLocalStoreSnapshot | null>((resolve) => {
    try {
      const tx = idb.transaction(STATIC_DB_IDB_STORE, "readonly");
      const req = tx.objectStore(STATIC_DB_IDB_STORE).get(STATIC_DB_IDB_KEY);
      req.onsuccess = () => {
        const res = req.result;
        if (res && typeof res === "object" && res.collections && typeof res.collections === "object") {
          resolve(res as RawLocalStoreSnapshot);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeStaticSnapshotToIdb(snapshot: RawLocalStoreSnapshot): Promise<void> {
  staticPersistChain = staticPersistChain
    .then(async () => {
      const idb = await openStaticLocalDbIdb();
      if (!idb) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = idb.transaction(STATIC_DB_IDB_STORE, "readwrite");
          tx.objectStore(STATIC_DB_IDB_STORE).put(snapshot, STATIC_DB_IDB_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    })
    .catch(() => {});
  return staticPersistChain;
}

function getStoreSeedVersion(meta: Record<string, any> | undefined): string {
  return String(meta?.lastLocalWriteAt || meta?.copiedAt || "");
}

function parseMetaTimestampMs(versionStr: string): number {
  if (!versionStr) return 0;
  const parsed = Date.parse(versionStr);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function fetchBundledStaticJson(): Promise<RawLocalStoreSnapshot | null> {
  try {
    const res = await fetch("/local_firestore_db.json", {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const contentType = String(res.headers.get("content-type") || "").toLowerCase();
    const text = await res.text();
    if (!text || text.trim().startsWith("<")) return null;
    if (contentType && !contentType.includes("json") && !text.trim().startsWith("{")) {
      return null;
    }
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || !parsed.collections) return null;
    const meta = parsed._meta || {};
    return {
      _meta: { ...meta, mode: "cloudflare-static" },
      collections: parsed.collections,
      seededVersion: getStoreSeedVersion(meta),
      lastClientWriteMs: 0,
    };
  } catch {
    return null;
  }
}

async function ensureStaticStore(): Promise<RawLocalStoreSnapshot> {
  if (staticStoreMemory) return staticStoreMemory;
  if (staticStoreInitPromise) return staticStoreInitPromise;

  staticStoreInitPromise = (async () => {
    const [idbSnapshot, bundledSnapshot] = await Promise.all([
      readStaticSnapshotFromIdb(),
      fetchBundledStaticJson(),
    ]);

    let chosen: RawLocalStoreSnapshot;
    if (idbSnapshot && bundledSnapshot) {
      const idbSeed = String(idbSnapshot.seededVersion || "");
      const bundledSeed = String(bundledSnapshot.seededVersion || "");
      const bundledMs = parseMetaTimestampMs(bundledSeed);
      const lastWriteMs = Number(idbSnapshot.lastClientWriteMs || 0);
      if (bundledSeed && bundledSeed !== idbSeed && (lastWriteMs === 0 || bundledMs > lastWriteMs)) {
        chosen = bundledSnapshot;
        void writeStaticSnapshotToIdb(chosen);
      } else {
        chosen = idbSnapshot;
      }
    } else if (idbSnapshot) {
      chosen = idbSnapshot;
    } else if (bundledSnapshot) {
      chosen = bundledSnapshot;
      void writeStaticSnapshotToIdb(chosen);
    } else {
      chosen = {
        _meta: { mode: "cloudflare-static" },
        collections: {},
        seededVersion: "",
        lastClientWriteMs: 0,
      };
    }

    staticStoreMemory = chosen;
    return chosen;
  })();

  try {
    return await staticStoreInitPromise;
  } finally {
    staticStoreInitPromise = null;
  }
}

function resolveStaticFieldMarkers(
  incomingVal: any,
  existingVal: any,
  nowMs: number,
): any {
  if (incomingVal === null || incomingVal === undefined) return incomingVal;
  if (typeof incomingVal === "object" && !Array.isArray(incomingVal)) {
    if (incomingVal.__localServerTs === true) {
      return { [TS_MARKER_KEY]: nowMs };
    }
    if (typeof incomingVal.__localIncrement === "number") {
      const baseNum =
        typeof existingVal === "number" && Number.isFinite(existingVal) ? existingVal : 0;
      return baseNum + incomingVal.__localIncrement;
    }
    if (typeof incomingVal[TS_MARKER_KEY] === "number" && Object.keys(incomingVal).length === 1) {
      return { [TS_MARKER_KEY]: incomingVal[TS_MARKER_KEY] };
    }
    const out: Record<string, any> = {};
    const prevObj =
      existingVal && typeof existingVal === "object" && !Array.isArray(existingVal)
        ? existingVal
        : {};
    for (const [k, v] of Object.entries(incomingVal)) {
      if (v !== undefined) {
        out[k] = resolveStaticFieldMarkers(v, prevObj[k], nowMs);
      }
    }
    return out;
  }
  if (Array.isArray(incomingVal)) {
    return incomingVal.map((item) => resolveStaticFieldMarkers(item, undefined, nowMs));
  }
  return incomingVal;
}

function isDeleteFieldMarker(val: any): boolean {
  return Boolean(val && typeof val === "object" && !Array.isArray(val) && val.__localDeleteField === true);
}

function applyStaticDotPathPatch(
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
    target[rawKey] = resolveStaticFieldMarkers(rawVal, target[rawKey], nowMs);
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
    cursor[leaf] = resolveStaticFieldMarkers(rawVal, cursor[leaf], nowMs);
  }
}

async function applyMutationsToStaticStore(ops: LocalDbMutationRequestOp[]): Promise<number> {
  const store = await ensureStaticStore();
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
      if (idx >= 0) list.splice(idx, 1);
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
      const existing = idx >= 0 ? list[idx] : { doc_id: docId, createdAt: { [TS_MARKER_KEY]: nowMs } };
      const merged: Record<string, any> = { ...existing, doc_id: docId };
      for (const [k, v] of Object.entries(rawData)) {
        if (v !== undefined) {
          applyStaticDotPathPatch(merged, k, v, nowMs);
        }
      }
      if (!merged.createdAt) merged.createdAt = { [TS_MARKER_KEY]: nowMs };
      if (!merged.updatedAt) merged.updatedAt = { [TS_MARKER_KEY]: nowMs };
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
          applyStaticDotPathPatch(merged, k, v, nowMs);
        }
      }
      if (!merged.createdAt) merged.createdAt = { [TS_MARKER_KEY]: nowMs };
      if (!merged.updatedAt) merged.updatedAt = { [TS_MARKER_KEY]: nowMs };
      list[idx] = merged;
      applied++;
      continue;
    }

    const resolved: Record<string, any> = { doc_id: docId };
    const existingForMarkers = idx >= 0 ? list[idx] : {};
    for (const [k, v] of Object.entries(rawData)) {
      if (v !== undefined) {
        resolved[k] = resolveStaticFieldMarkers(v, existingForMarkers[k], nowMs);
      }
    }
    if (!resolved.createdAt) {
      resolved.createdAt = existingForMarkers?.createdAt || { [TS_MARKER_KEY]: nowMs };
    }
    if (!resolved.updatedAt) {
      resolved.updatedAt = { [TS_MARKER_KEY]: nowMs };
    }
    if (idx >= 0) list[idx] = resolved;
    else list.push(resolved);
    applied++;
  }

  if (applied > 0) {
    store._meta = {
      ...(store._meta || {}),
      lastLocalWriteAt: new Date(nowMs).toISOString(),
    };
    store.lastClientWriteMs = nowMs;
    await writeStaticSnapshotToIdb(store);
  }

  return applied;
}

function hydrateCollectionsMap(
  rawCollections: Record<string, Array<Record<string, any>>>,
): Record<string, Array<Record<string, any>>> {
  const collections: Record<string, Array<Record<string, any>>> = {};
  for (const [col, docs] of Object.entries(rawCollections || {})) {
    collections[col] = Array.isArray(docs) ? docs.map((d) => deserializeFromLocalDb(d)) : [];
  }
  return collections;
}

export async function fetchAllLocalDbCollections(): Promise<{
  collections: Record<string, Array<Record<string, any>>>;
  meta: Record<string, any>;
}> {
  if (resolvedBackendMode !== "static-client") {
    try {
      const res = await fetch("/api/local-db/all", {
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const text = await res.text();
        if (text && !text.trim().startsWith("<")) {
          const json = JSON.parse(text);
          if (json?.status === "success" && json?.collections) {
            resolvedBackendMode = "express";
            return {
              collections: hydrateCollectionsMap(json.collections),
              meta: json.meta || {},
            };
          }
        }
      }
    } catch {
      // Fallback cleanly to static client local DB (e.g., Cloudflare Pages)
    }
    resolvedBackendMode = "static-client";
  }

  const staticStore = await ensureStaticStore();
  return {
    collections: hydrateCollectionsMap(staticStore.collections),
    meta: staticStore._meta || {},
  };
}

export async function fetchLocalDbCollection<T = Record<string, any>>(
  colName: string,
): Promise<T[]> {
  if (resolvedBackendMode !== "static-client") {
    try {
      const res = await fetch(`/api/local-db/collection/${encodeURIComponent(colName)}`, {
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const text = await res.text();
        if (text && !text.trim().startsWith("<")) {
          const json = JSON.parse(text);
          if (json?.status === "success" && Array.isArray(json?.docs)) {
            resolvedBackendMode = "express";
            return json.docs.map((d: any) => deserializeFromLocalDb(d)) as T[];
          }
        }
      }
    } catch {
      // Fallback to static store
    }
    resolvedBackendMode = "static-client";
  }

  const staticStore = await ensureStaticStore();
  const docs = Array.isArray(staticStore.collections[colName])
    ? staticStore.collections[colName]
    : [];
  return docs.map((d) => deserializeFromLocalDb(d)) as T[];
}

export async function fetchLocalDbDoc<T = Record<string, any>>(
  colName: string,
  docId: string,
): Promise<T | null> {
  if (resolvedBackendMode !== "static-client") {
    try {
      const res = await fetch(
        `/api/local-db/doc/${encodeURIComponent(colName)}/${encodeURIComponent(docId)}`,
        { headers: { Accept: "application/json" } },
      );
      if (res.status === 404) {
        const ct = String(res.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("json")) {
          resolvedBackendMode = "express";
          return null;
        }
      } else if (res.ok) {
        const text = await res.text();
        if (text && !text.trim().startsWith("<")) {
          const json = JSON.parse(text);
          if (json?.status === "success") {
            resolvedBackendMode = "express";
            return json?.doc ? (deserializeFromLocalDb(json.doc) as T) : null;
          }
        }
      }
    } catch {
      // Fallback to static store
    }
    resolvedBackendMode = "static-client";
  }

  const staticStore = await ensureStaticStore();
  const docs = Array.isArray(staticStore.collections[colName])
    ? staticStore.collections[colName]
    : [];
  const target = String(docId || "").trim();
  const found = docs.find((d) => String(d?.doc_id || "") === target);
  return found ? (deserializeFromLocalDb(found) as T) : null;
}

export async function mutateLocalDb(ops: LocalDbMutationRequestOp[]): Promise<number> {
  if (!ops || ops.length === 0) return 0;
  const serializedOps = ops.map((op) => ({
    ...op,
    ...(op.data ? { data: serializeForLocalDb(op.data) } : {}),
  }));

  if (resolvedBackendMode !== "static-client") {
    try {
      const res = await fetch("/api/local-db/mutate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ops: serializedOps }),
      });
      const text = await res.text();
      if (text && !text.trim().startsWith("<")) {
        const json = JSON.parse(text);
        if (json?.status === "success") {
          resolvedBackendMode = "express";
          return Number(json?.applied || 0);
        }
        if (json?.status === "error") {
          const err: any = new Error(json?.message || `Local DB mutate HTTP ${res.status}`);
          if (json?.code) err.code = json.code;
          throw err;
        }
      }
    } catch (err: any) {
      if (err?.code === "not-found") {
        throw err;
      }
      // Fall through to static client DB if Express endpoint isn't available
    }
    resolvedBackendMode = "static-client";
  }

  return applyMutationsToStaticStore(serializedOps);
}
