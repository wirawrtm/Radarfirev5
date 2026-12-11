import { Timestamp } from "firebase/firestore";
import firebaseConfig from "../firebaseConfig";

const DB_NAME = "radar_advanta_fs_cache_v1";
const STORE_NAME = "collections";
const KEY_PREFIX = `${firebaseConfig.projectId}_${firebaseConfig.firestoreDatabaseId || "default"}_`;

const TS_MARKER_KEY = "__radarFsTsMs";

// In-memory mirror so repeated lookups within a session are instant (0 IndexedDB overhead)
const memoryMirror = new Map<string, Array<Record<string, any>>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function serializeValue(val: any): any {
  if (val === null || val === undefined) return val;
  if (val instanceof Timestamp) {
    return { [TS_MARKER_KEY]: val.toMillis() };
  }
  if (typeof val === "object") {
    if (typeof (val as any)._methodName === "string") {
      return undefined;
    }
    if (typeof val.toMillis === "function") {
      try {
        return { [TS_MARKER_KEY]: val.toMillis() };
      } catch {
        return null;
      }
    }
    if (val instanceof Date) {
      return val.toISOString();
    }
    if (Array.isArray(val)) {
      return val.map(serializeValue);
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined && typeof v !== "function") {
        const serialized = serializeValue(v);
        if (serialized !== undefined) {
          out[k] = serialized;
        }
      }
    }
    return out;
  }
  return val;
}

function deserializeValue(val: any): any {
  if (val === null || val === undefined || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return val.map(deserializeValue);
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
    out[k] = deserializeValue(v);
  }
  return out;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function makeKey(colName: string): string {
  return `${KEY_PREFIX}${colName}`;
}

export async function readCachedCollection<T = Record<string, any>>(
  colName: string,
): Promise<T[] | null> {
  const key = makeKey(colName);
  const inMem = memoryMirror.get(key);
  if (inMem) {
    return inMem.map((d) => ({ ...d })) as T[];
  }

  const db = await openCacheDb();
  if (!db) return null;

  return new Promise<T[] | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const raw = req.result;
        if (!Array.isArray(raw)) {
          resolve(null);
          return;
        }
        const docs = raw.map((item) => deserializeValue(item));
        memoryMirror.set(key, docs);
        resolve(docs.map((d) => ({ ...d })) as T[]);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writeCachedCollection(
  colName: string,
  docs: Array<Record<string, any>>,
): Promise<void> {
  const key = makeKey(colName);
  const cleanDocs = Array.isArray(docs) ? docs.map((d) => ({ ...d })) : [];
  memoryMirror.set(key, cleanDocs);

  const db = await openCacheDb();
  if (!db) return;

  const serialized = cleanDocs.map((d) => serializeValue(d));
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(serialized, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readCachedDoc<T = Record<string, any>>(
  colName: string,
  docId: string,
): Promise<T | null> {
  const targetId = String(docId || "").trim();
  if (!targetId) return null;
  const docs = await readCachedCollection<Record<string, any>>(colName);
  if (!docs) return null;
  const found = docs.find((d) => String(d?.doc_id || "") === targetId);
  return found ? ({ ...found } as T) : null;
}

export async function upsertCachedDoc(
  colName: string,
  docId: string,
  data: Record<string, any>,
): Promise<void> {
  const targetId = String(docId || "").trim();
  if (!targetId) return;
  const existing = (await readCachedCollection<Record<string, any>>(colName)) || [];
  const next = [...existing];
  const idx = next.findIndex((d) => String(d?.doc_id || "") === targetId);
  const mergedDoc = { ...(idx >= 0 ? next[idx] : {}), ...data, doc_id: targetId };
  if (idx >= 0) next[idx] = mergedDoc;
  else next.push(mergedDoc);
  await writeCachedCollection(colName, next);
}

export async function removeCachedDocs(
  colName: string,
  docIds: string[],
): Promise<void> {
  const idSet = new Set(docIds.map((id) => String(id || "").trim()).filter(Boolean));
  if (idSet.size === 0) return;
  const existing = await readCachedCollection<Record<string, any>>(colName);
  if (!existing) return;
  const filtered = existing.filter((d) => !idSet.has(String(d?.doc_id || "")));
  if (filtered.length !== existing.length) {
    await writeCachedCollection(colName, filtered);
  }
}
