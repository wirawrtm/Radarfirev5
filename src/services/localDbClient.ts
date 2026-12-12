import { Timestamp } from "firebase/firestore";

const TS_MARKER_KEY = "__radarFsTsMs";

export interface LocalDbMutationRequestOp {
  type: "create" | "set" | "update" | "delete";
  colName: string;
  docId: string;
  data?: Record<string, any>;
  merge?: boolean;
  strictUpdate?: boolean;
}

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

export async function fetchAllLocalDbCollections(): Promise<{
  collections: Record<string, Array<Record<string, any>>>;
  meta: Record<string, any>;
}> {
  const res = await fetch("/api/local-db/all", {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Local DB HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json?.status !== "success" || !json?.collections) {
    throw new Error(json?.message || "Gagal memuat database lokal.");
  }
  const collections: Record<string, Array<Record<string, any>>> = {};
  for (const [col, docs] of Object.entries(json.collections)) {
    collections[col] = Array.isArray(docs)
      ? docs.map((d) => deserializeFromLocalDb(d))
      : [];
  }
  return { collections, meta: json.meta || {} };
}

export async function fetchLocalDbCollection<T = Record<string, any>>(
  colName: string,
): Promise<T[]> {
  const res = await fetch(`/api/local-db/collection/${encodeURIComponent(colName)}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Local DB HTTP ${res.status} on ${colName}`);
  }
  const json = await res.json();
  const docs = Array.isArray(json?.docs) ? json.docs : [];
  return docs.map((d: any) => deserializeFromLocalDb(d)) as T[];
}

export async function fetchLocalDbDoc<T = Record<string, any>>(
  colName: string,
  docId: string,
): Promise<T | null> {
  const res = await fetch(
    `/api/local-db/doc/${encodeURIComponent(colName)}/${encodeURIComponent(docId)}`,
    { headers: { Accept: "application/json" } },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Local DB HTTP ${res.status} on ${colName}/${docId}`);
  }
  const json = await res.json();
  return json?.doc ? (deserializeFromLocalDb(json.doc) as T) : null;
}

export async function mutateLocalDb(ops: LocalDbMutationRequestOp[]): Promise<number> {
  if (!ops || ops.length === 0) return 0;
  const serializedOps = ops.map((op) => ({
    ...op,
    ...(op.data ? { data: serializeForLocalDb(op.data) } : {}),
  }));
  const res = await fetch("/api/local-db/mutate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ops: serializedOps }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.status === "error") {
    const err: any = new Error(json?.message || `Local DB mutate HTTP ${res.status}`);
    if (json?.code) err.code = json.code;
    throw err;
  }
  return Number(json?.applied || 0);
}
