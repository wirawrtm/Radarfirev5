import { deleteField, Timestamp } from "firebase/firestore";
import { writeCachedCollection } from "../utils/firestoreLocalCache";
import { toValidDocId } from "../utils/firestoreNormalization";

export const RADAR_BUNDLES_COLLECTION = "radar_bundles";

export const BUNDLED_COLLECTIONS = [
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
] as const;

export type BundledCollectionName = (typeof BUNDLED_COLLECTIONS)[number];

const BUNDLED_COL_SET = new Set<string>(BUNDLED_COLLECTIONS);

export function isBundledCollectionName(colName: string): colName is BundledCollectionName {
  return BUNDLED_COL_SET.has(colName);
}

/**
 * Target items per bundle doc (well below Firestore's 150-entry rules cap and 1 MiB doc limit).
 * - dr_shipments (~280 B/row) * 140 ≈ 39 KB/bundle (~16 docs)
 * - partners (~310 B/row) * 140 ≈ 43 KB/bundle (~10 docs)
 * - lots (~260 B/row) * 25 ≈ 6.5 KB/bundle (~35 docs)
 * - opname_logs (~510 B/row) grouped by partner_id into 30 hash buckets (soft cap 40 -> ~20 KB/bundle)
 */
export const BUNDLE_CHUNK_SIZE: Record<BundledCollectionName, number> = {
  access_rules: 100,
  employees: 50,
  partners: 140,
  hybrids: 50,
  lots: 25,
  dr_shipments: 140,
  opname_logs: 40,
  week_configs: 50,
  weekly_commitments: 50,
  weekly_partner_reports: 40,
};

const PARTNER_BUCKET_COUNT: Partial<Record<BundledCollectionName, number>> = {
  opname_logs: 30,
  weekly_partner_reports: 16,
};

const MAX_ITEMS_PER_EXISTING_BUCKET = 145; // Safe margin under 150 rules limit
const SAFE_DOT_KEY_RE = /^[a-zA-Z0-9_-]+$/;

export interface RadarBundleDoc {
  doc_id: string;
  col: BundledCollectionName;
  items: Record<string, Record<string, any>>;
  ownerUid: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface BundleModeStats {
  active: boolean;
  bundleCount: number;
  totalItems: number;
  perCollection: Record<string, { bundles: number; items: number }>;
}

export interface StandardWriteOp {
  type: "create" | "update" | "delete";
  colName: string;
  docId: string;
  data?: Record<string, any>;
}

// =========================================================================
// IN-MEMORY BUNDLE INDEX (O(1) lookup by colName + docId)
// =========================================================================

let bundleModeActive = false;
const bundlesById = new Map<string, RadarBundleDoc>();
const itemToBundleId = new Map<string, string>();
const colBundleIds = new Map<BundledCollectionName, string[]>();

function makeItemKey(colName: string, docId: string): string {
  return `${colName}::${docId}`;
}

function fnv1aHash32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function inferPartnerBucketKey(
  colName: BundledCollectionName,
  docId: string,
  itemData?: Record<string, any>,
): string {
  const explicit = String(itemData?.partner_id || "").trim();
  if (explicit) return explicit;
  // opname_logs doc_ids follow LOG_<partnerId>__<lotNo> or similar; fallback safely
  if (colName === "opname_logs" && docId.startsWith("LOG_")) {
    const rest = docId.slice(4);
    const sepIdx = rest.indexOf("__");
    if (sepIdx > 0) return rest.slice(0, sepIdx);
  }
  if (colName === "weekly_partner_reports" && docId.startsWith("WPR_")) {
    const rest = docId.slice(4);
    const sepIdx = rest.indexOf("__");
    if (sepIdx > 0) return rest.slice(0, sepIdx);
  }
  return "NO_PRT";
}

function sanitizeBundleValue(val: any, nowTs: Timestamp): any {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (val instanceof Timestamp) return val;
  if (typeof val === "object") {
    const methodName = (val as any)?._methodName;
    if (methodName === "serverTimestamp") {
      return nowTs;
    }
    if (methodName === "deleteField") {
      return deleteField();
    }
    if (methodName === "increment") {
      const operand = Number((val as any)?._operand ?? 0);
      return Number.isFinite(operand) ? operand : 0;
    }
    if (typeof (val as any).toMillis === "function") {
      try {
        return Timestamp.fromMillis((val as any).toMillis());
      } catch {
        return nowTs;
      }
    }
    if (val instanceof Date) {
      return Timestamp.fromDate(val);
    }
    if (Array.isArray(val)) {
      return val
        .map((item) => sanitizeBundleValue(item, nowTs))
        .filter((item) => item !== undefined);
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined || typeof v === "function") continue;
      if (v && typeof v === "object" && (v as any)._methodName === "deleteField") continue;
      const clean = sanitizeBundleValue(v, nowTs);
      if (clean !== undefined) {
        out[k] = clean;
      }
    }
    return out;
  }
  return val;
}

export function sanitizeBundleItem(
  rawItem: Record<string, any>,
  docId: string,
  nowTs: Timestamp = Timestamp.now(),
  preserveCreatedAt?: any,
): Record<string, any> {
  const cleanId = toValidDocId(docId, "DOC");
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(rawItem || {})) {
    if (k === "_localOnly" || k === "_key" || v === undefined || typeof v === "function") continue;
    if (v && typeof v === "object" && (v as any)._methodName === "deleteField") continue;
    const clean = sanitizeBundleValue(v, nowTs);
    if (clean !== undefined) {
      out[k] = clean;
    }
  }
  out.doc_id = cleanId;
  if (!out.createdAt) {
    out.createdAt = preserveCreatedAt ? sanitizeBundleValue(preserveCreatedAt, nowTs) : nowTs;
  }
  out.updatedAt = nowTs;
  return out;
}

export function isBundleModeActive(): boolean {
  return bundleModeActive;
}

export function setBundleModeActive(active: boolean): void {
  bundleModeActive = Boolean(active);
}

export function hydrateBundleIndex(
  bundles: RadarBundleDoc[],
  options?: { activate?: boolean },
): void {
  bundlesById.clear();
  itemToBundleId.clear();
  colBundleIds.clear();

  for (const rawBundle of bundles || []) {
    const bundleId = toValidDocId(String(rawBundle?.doc_id || ""), "");
    const col = rawBundle?.col;
    if (!bundleId || !col || !isBundledCollectionName(col)) continue;

    const cleanItems: Record<string, Record<string, any>> = {};
    const rawItems =
      rawBundle?.items && typeof rawBundle.items === "object" && !Array.isArray(rawBundle.items)
        ? rawBundle.items
        : {};

    for (const [itemKey, itemVal] of Object.entries(rawItems)) {
      if (!itemVal || typeof itemVal !== "object" || Array.isArray(itemVal)) continue;
      const itemId = toValidDocId(String((itemVal as any)?.doc_id || itemKey), "");
      if (!itemId) continue;
      cleanItems[itemId] = { ...itemVal, doc_id: itemId };
      itemToBundleId.set(makeItemKey(col, itemId), bundleId);
    }

    const normalizedBundle: RadarBundleDoc = {
      doc_id: bundleId,
      col,
      items: cleanItems,
      ownerUid: String(rawBundle?.ownerUid || "public"),
      ...(rawBundle?.createdAt ? { createdAt: rawBundle.createdAt } : {}),
      ...(rawBundle?.updatedAt ? { updatedAt: rawBundle.updatedAt } : {}),
    };

    bundlesById.set(bundleId, normalizedBundle);
    const list = colBundleIds.get(col) || [];
    list.push(bundleId);
    colBundleIds.set(col, list);
  }

  for (const [, list] of colBundleIds.entries()) {
    list.sort();
  }

  if (options?.activate !== false) {
    bundleModeActive = bundlesById.size > 0;
  }
}

export function getAllIndexedBundles(): RadarBundleDoc[] {
  return Array.from(bundlesById.values());
}

export function getBundledItem(
  colName: string,
  docId: string,
): Record<string, any> | null {
  if (!isBundledCollectionName(colName)) return null;
  const cleanId = toValidDocId(docId, "");
  if (!cleanId) return null;
  const bundleId = itemToBundleId.get(makeItemKey(colName, cleanId));
  if (!bundleId) return null;
  const bundle = bundlesById.get(bundleId);
  const item = bundle?.items?.[cleanId];
  return item ? { ...item, doc_id: cleanId } : null;
}

export function getBundledDocIds(colName: string): Set<string> {
  const out = new Set<string>();
  if (!isBundledCollectionName(colName)) return out;
  const ids = colBundleIds.get(colName) || [];
  for (const bundleId of ids) {
    const bundle = bundlesById.get(bundleId);
    if (!bundle?.items) continue;
    for (const itemId of Object.keys(bundle.items)) {
      out.add(itemId);
    }
  }
  return out;
}

export function getBundleModeStats(): BundleModeStats {
  const perCollection: Record<string, { bundles: number; items: number }> = {};
  let totalItems = 0;

  for (const col of BUNDLED_COLLECTIONS) {
    const ids = colBundleIds.get(col) || [];
    let colItems = 0;
    for (const id of ids) {
      const b = bundlesById.get(id);
      if (b?.items) colItems += Object.keys(b.items).length;
    }
    totalItems += colItems;
    perCollection[col] = { bundles: ids.length, items: colItems };
  }

  return {
    active: bundleModeActive,
    bundleCount: bundlesById.size,
    totalItems,
    perCollection,
  };
}

export function unpackBundlesToCollections(
  bundles: RadarBundleDoc[],
): Record<BundledCollectionName, Array<Record<string, any>>> {
  const perColMaps = new Map<BundledCollectionName, Map<string, Record<string, any>>>();
  for (const col of BUNDLED_COLLECTIONS) {
    perColMaps.set(col, new Map());
  }

  const toMillisSafe = (val: any): number => {
    if (!val) return 0;
    if (typeof val.toMillis === "function") {
      try {
        return val.toMillis();
      } catch {
        return 0;
      }
    }
    if (typeof val === "object" && typeof val.__radarFsTsMs === "number") {
      return val.__radarFsTsMs;
    }
    return 0;
  };

  for (const bundle of bundles || []) {
    const col = bundle?.col;
    if (!col || !isBundledCollectionName(col)) continue;
    const targetMap = perColMaps.get(col)!;
    const items = bundle?.items;
    if (!items || typeof items !== "object" || Array.isArray(items)) continue;

    for (const [key, rawItem] of Object.entries(items)) {
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
      const itemId = toValidDocId(String((rawItem as any)?.doc_id || key), "");
      if (!itemId) continue;

      const existing = targetMap.get(itemId);
      if (!existing || toMillisSafe(rawItem.updatedAt) >= toMillisSafe(existing.updatedAt)) {
        targetMap.set(itemId, { ...rawItem, doc_id: itemId });
      }
    }
  }

  const out = {} as Record<BundledCollectionName, Array<Record<string, any>>>;
  for (const col of BUNDLED_COLLECTIONS) {
    out[col] = Array.from(perColMaps.get(col)!.values());
  }
  return out;
}

export function packCollectionsToBundles(
  collections: Partial<Record<BundledCollectionName, Array<Record<string, any>>>>,
  ownerUid = "public",
): RadarBundleDoc[] {
  const cleanOwnerUid = toValidDocId(ownerUid || "public", "public");
  const nowTs = Timestamp.now();
  const result: RadarBundleDoc[] = [];

  for (const col of BUNDLED_COLLECTIONS) {
    const rawList = Array.isArray(collections[col]) ? collections[col]! : [];
    if (rawList.length === 0) continue;

    // Deduplicate by doc_id and drop transient _localOnly items
    const dedupedMap = new Map<string, Record<string, any>>();
    for (const rawRow of rawList) {
      if (!rawRow || (rawRow as any)._localOnly) continue;
      const itemId = toValidDocId(String(rawRow.doc_id || ""), "");
      if (!itemId) continue;
      dedupedMap.set(itemId, sanitizeBundleItem(rawRow, itemId, nowTs, rawRow.createdAt));
    }

    const sortedEntries = Array.from(dedupedMap.entries()).sort((a, b) =>
      a[0].localeCompare(b[0]),
    );
    if (sortedEntries.length === 0) continue;

    const bucketCount = PARTNER_BUCKET_COUNT[col];
    if (bucketCount && bucketCount > 0) {
      const buckets = new Map<number, Array<[string, Record<string, any>]>>();
      for (const entry of sortedEntries) {
        const partnerKey = inferPartnerBucketKey(col, entry[0], entry[1]);
        const bucketIdx = fnv1aHash32(partnerKey) % bucketCount;
        const arr = buckets.get(bucketIdx) || [];
        arr.push(entry);
        buckets.set(bucketIdx, arr);
      }

      const maxPerBucket = BUNDLE_CHUNK_SIZE[col] || 40;
      const sortedBucketKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
      for (const bIdx of sortedBucketKeys) {
        const entries = buckets.get(bIdx)!;
        const paddedBucket = String(bIdx).padStart(2, "0");
        for (let offset = 0, part = 0; offset < entries.length; offset += maxPerBucket, part++) {
          const slice = entries.slice(offset, offset + maxPerBucket);
          const bundleId =
            part === 0
              ? `${col}__p${paddedBucket}`
              : `${col}__p${paddedBucket}__v${part}`;
          const itemsMap: Record<string, Record<string, any>> = {};
          for (const [itemId, itemObj] of slice) {
            itemsMap[itemId] = itemObj;
          }
          result.push({
            doc_id: bundleId,
            col,
            items: itemsMap,
            ownerUid: cleanOwnerUid,
          });
        }
      }
      continue;
    }

    const chunkSize = BUNDLE_CHUNK_SIZE[col] || 50;
    for (let offset = 0, idx = 0; offset < sortedEntries.length; offset += chunkSize, idx++) {
      const slice = sortedEntries.slice(offset, offset + chunkSize);
      const bundleId = `${col}__b${String(idx).padStart(4, "0")}`;
      const itemsMap: Record<string, Record<string, any>> = {};
      for (const [itemId, itemObj] of slice) {
        itemsMap[itemId] = itemObj;
      }
      result.push({
        doc_id: bundleId,
        col,
        items: itemsMap,
        ownerUid: cleanOwnerUid,
      });
    }
  }

  return result;
}

export interface PlannedBundleWrites {
  bundleOps: Array<{
    type: "create" | "update" | "delete";
    colName: typeof RADAR_BUNDLES_COLLECTION;
    docId: string;
    data?: Record<string, any>;
    _affectedItemOps: Array<{
      opType: "create" | "update" | "delete";
      colName: BundledCollectionName;
      itemId: string;
      nextItem?: Record<string, any> | null;
    }>;
  }>;
  passthroughOps: StandardWriteOp[];
}

/**
 * Translates row-level operations on bundled collections into coalesced `radar_bundles`
 * creates/updates using Firestore dot-path field updates & deleteField() sentinels.
 * Non-bundled collections (e.g., login_logs, admins, users) pass through unchanged.
 */
export function buildBundledWritePlan(
  ops: StandardWriteOp[],
  defaultOwnerUid = "public",
): PlannedBundleWrites {
  const cleanDefaultOwner = toValidDocId(defaultOwnerUid || "public", "public");
  const nowTs = Timestamp.now();

  const passthroughOps: StandardWriteOp[] = [];
  const bundledInputOps: Array<{
    type: "create" | "update" | "delete";
    colName: BundledCollectionName;
    docId: string;
    data?: Record<string, any>;
  }> = [];

  for (const op of ops) {
    if (!op) continue;
    if (isBundledCollectionName(op.colName)) {
      const cleanId = toValidDocId(op.docId, "");
      if (!cleanId) continue;
      bundledInputOps.push({
        type: op.type,
        colName: op.colName,
        docId: cleanId,
        data: op.data,
      });
    } else {
      passthroughOps.push(op);
    }
  }

  if (bundledInputOps.length === 0) {
    return { bundleOps: [], passthroughOps };
  }

  // Scratchpad tracking bundle sizes during this batch so bulk inserts auto-shard <= BUNDLE_CHUNK_SIZE
  const plannedBundles = new Map<
    string,
    {
      col: BundledCollectionName;
      existsOnServer: boolean;
      ownerUid: string;
      currentItemIds: Set<string>;
      workingItems: Record<string, Record<string, any>>;
      itemChanges: Map<
        string,
        {
          opType: "create" | "update" | "delete";
          data?: Record<string, any>;
          fullItem?: Record<string, any>;
          fieldPatches?: Record<string, any>;
        }
      >;
    }
  >();

  const plannedColBundles = new Map<BundledCollectionName, string[]>();
  const plannedItemToBundle = new Map<string, string>();

  for (const col of BUNDLED_COLLECTIONS) {
    plannedColBundles.set(col, [...(colBundleIds.get(col) || [])]);
  }
  for (const [k, bId] of itemToBundleId.entries()) {
    plannedItemToBundle.set(k, bId);
  }

  const getOrInitBundleState = (bundleId: string, col: BundledCollectionName) => {
    let state = plannedBundles.get(bundleId);
    if (state) return state;

    const existing = bundlesById.get(bundleId);
    const currentIds = new Set<string>(existing?.items ? Object.keys(existing.items) : []);
    const workingItems: Record<string, Record<string, any>> = {};
    if (existing?.items) {
      for (const [k, v] of Object.entries(existing.items)) {
        workingItems[k] = { ...v };
      }
    }
    state = {
      col,
      existsOnServer: Boolean(existing),
      ownerUid: String(existing?.ownerUid || cleanDefaultOwner),
      currentItemIds: currentIds,
      workingItems,
      itemChanges: new Map(),
    };
    plannedBundles.set(bundleId, state);
    const list = plannedColBundles.get(col) || [];
    if (!list.includes(bundleId)) {
      list.push(bundleId);
      plannedColBundles.set(col, list);
    }
    return state;
  };

  const getBundleCount = (bundleId: string): number => {
    const p = plannedBundles.get(bundleId);
    if (p) return p.currentItemIds.size;
    const b = bundlesById.get(bundleId);
    return b?.items ? Object.keys(b.items).length : 0;
  };

  const resolveBundleForItem = (
    col: BundledCollectionName,
    itemId: string,
    opType: "create" | "update" | "delete",
    data?: Record<string, any>,
  ): string | null => {
    const key = makeItemKey(col, itemId);
    const existingBundleId = plannedItemToBundle.get(key);
    if (existingBundleId) return existingBundleId;
    if (opType === "delete") return null;

    const bucketCount = PARTNER_BUCKET_COUNT[col];
    if (bucketCount && bucketCount > 0) {
      const partnerKey = inferPartnerBucketKey(col, itemId, data);
      const bucketIdx = fnv1aHash32(partnerKey) % bucketCount;
      const padded = String(bucketIdx).padStart(2, "0");
      for (let part = 0; part < 50; part++) {
        const candidateId =
          part === 0 ? `${col}__p${padded}` : `${col}__p${padded}__v${part}`;
        if (getBundleCount(candidateId) < MAX_ITEMS_PER_EXISTING_BUCKET) {
          plannedItemToBundle.set(key, candidateId);
          return candidateId;
        }
      }
    }

    const softTarget = BUNDLE_CHUNK_SIZE[col] || 50;
    const existingIds = plannedColBundles.get(col) || [];
    for (const id of existingIds) {
      if (getBundleCount(id) < softTarget) {
        plannedItemToBundle.set(key, id);
        return id;
      }
    }
    for (const id of existingIds) {
      if (getBundleCount(id) < MAX_ITEMS_PER_EXISTING_BUCKET) {
        plannedItemToBundle.set(key, id);
        return id;
      }
    }

    const existingSet = new Set(existingIds);
    let idx = existingIds.length;
    let candidateId = `${col}__b${String(idx).padStart(4, "0")}`;
    while (existingSet.has(candidateId) || bundlesById.has(candidateId) || plannedBundles.has(candidateId)) {
      idx++;
      candidateId = `${col}__b${String(idx).padStart(4, "0")}`;
    }
    plannedItemToBundle.set(key, candidateId);
    return candidateId;
  };

  for (const op of bundledInputOps) {
    const bundleId = resolveBundleForItem(op.colName, op.docId, op.type, op.data);
    if (!bundleId) continue;

    const bState = getOrInitBundleState(bundleId, op.colName);
    if (op.type === "delete") {
      bState.currentItemIds.delete(op.docId);
      delete bState.workingItems[op.docId];
      plannedItemToBundle.delete(makeItemKey(op.colName, op.docId));
      bState.itemChanges.set(op.docId, { opType: "delete" });
      continue;
    }

    const prevItem = bState.workingItems[op.docId];
    if (op.type === "create" || !prevItem) {
      const fullItem = sanitizeBundleItem(
        { ...(prevItem || {}), ...(op.data || {}) },
        op.docId,
        nowTs,
        prevItem?.createdAt || op.data?.createdAt,
      );
      bState.currentItemIds.add(op.docId);
      bState.workingItems[op.docId] = fullItem;
      bState.itemChanges.set(op.docId, {
        opType: "create",
        fullItem,
      });
      continue;
    }

    // Partial update on an existing item inside an existing (or planned) bundle
    const rawPatch = { ...(op.data || {}) };
    delete rawPatch.doc_id;
    delete rawPatch.ownerUid;
    delete rawPatch.createdAt;
    delete rawPatch.updatedAt;
    delete rawPatch._localOnly;

    const canDotFieldPatch =
      bState.existsOnServer &&
      SAFE_DOT_KEY_RE.test(op.docId) &&
      Object.keys(rawPatch).every((k) => SAFE_DOT_KEY_RE.test(k));

    const prevChange = bState.itemChanges.get(op.docId);
    const mergedWorking: Record<string, any> = { ...prevItem };
    const dotFields: Record<string, any> =
      prevChange?.opType === "update" && prevChange.fieldPatches
        ? { ...prevChange.fieldPatches }
        : {};

    for (const [k, v] of Object.entries(rawPatch)) {
      if (v === undefined || typeof v === "function") continue;
      if (v && typeof v === "object" && (v as any)._methodName === "deleteField") {
        delete mergedWorking[k];
        dotFields[k] = deleteField();
      } else {
        const cleanVal = sanitizeBundleValue(v, nowTs);
        if (cleanVal !== undefined) {
          mergedWorking[k] = cleanVal;
          dotFields[k] = cleanVal;
        }
      }
    }
    mergedWorking.doc_id = op.docId;
    mergedWorking.updatedAt = nowTs;
    dotFields.updatedAt = nowTs;

    bState.currentItemIds.add(op.docId);
    bState.workingItems[op.docId] = mergedWorking;

    if (!bState.existsOnServer || prevChange?.opType === "create" || !canDotFieldPatch) {
      bState.itemChanges.set(op.docId, {
        opType: "create",
        fullItem: mergedWorking,
      });
    } else {
      bState.itemChanges.set(op.docId, {
        opType: "update",
        fullItem: mergedWorking,
        fieldPatches: dotFields,
      });
    }
  }

  const bundleOps: PlannedBundleWrites["bundleOps"] = [];
  for (const [bundleId, bState] of plannedBundles.entries()) {
    if (bState.itemChanges.size === 0) continue;

    const affectedItemOps: PlannedBundleWrites["bundleOps"][number]["_affectedItemOps"] = [];

    if (!bState.existsOnServer) {
      const itemsPayload: Record<string, Record<string, any>> = {};
      for (const [itemId, change] of bState.itemChanges.entries()) {
        if (change.opType !== "delete" && change.fullItem) {
          itemsPayload[itemId] = change.fullItem;
          affectedItemOps.push({
            opType: "create",
            colName: bState.col,
            itemId,
            nextItem: change.fullItem,
          });
        }
      }
      if (Object.keys(itemsPayload).length === 0) continue;
      bundleOps.push({
        type: "create",
        colName: RADAR_BUNDLES_COLLECTION,
        docId: bundleId,
        data: {
          doc_id: bundleId,
          col: bState.col,
          items: itemsPayload,
          ownerUid: bState.ownerUid || cleanDefaultOwner,
        },
        _affectedItemOps: affectedItemOps,
      });
      continue;
    }

    const patchPayload: Record<string, any> = {};
    for (const [itemId, change] of bState.itemChanges.entries()) {
      if (change.opType === "delete") {
        patchPayload[`items.${itemId}`] = deleteField();
        affectedItemOps.push({
          opType: "delete",
          colName: bState.col,
          itemId,
          nextItem: null,
        });
      } else if (change.opType === "update" && change.fieldPatches) {
        for (const [fKey, fVal] of Object.entries(change.fieldPatches)) {
          patchPayload[`items.${itemId}.${fKey}`] = fVal;
        }
        affectedItemOps.push({
          opType: "update",
          colName: bState.col,
          itemId,
          nextItem: change.fullItem || bState.workingItems[itemId],
        });
      } else if (change.fullItem) {
        patchPayload[`items.${itemId}`] = change.fullItem;
        affectedItemOps.push({
          opType: change.opType,
          colName: bState.col,
          itemId,
          nextItem: change.fullItem,
        });
      }
    }

    bundleOps.push({
      type: "update",
      colName: RADAR_BUNDLES_COLLECTION,
      docId: bundleId,
      data: patchPayload,
      _affectedItemOps: affectedItemOps,
    });
  }

  return { bundleOps, passthroughOps };
}

export async function commitBundlePlanEffectsToIndexAndCache(
  executedBundleOps: PlannedBundleWrites["bundleOps"],
  options?: { skipIdbPersist?: boolean },
): Promise<void> {
  if (!executedBundleOps || executedBundleOps.length === 0) return;
  const nowTs = Timestamp.now();

  for (const bOp of executedBundleOps) {
    if (bOp.type === "delete") {
      const prev = bundlesById.get(bOp.docId);
      if (prev) {
        for (const itemId of Object.keys(prev.items || {})) {
          itemToBundleId.delete(makeItemKey(prev.col, itemId));
        }
        bundlesById.delete(bOp.docId);
        const list = colBundleIds.get(prev.col) || [];
        colBundleIds.set(
          prev.col,
          list.filter((id) => id !== bOp.docId),
        );
      }
      continue;
    }

    let bundle = bundlesById.get(bOp.docId);
    if (!bundle && bOp.data?.col && isBundledCollectionName(bOp.data.col)) {
      bundle = {
        doc_id: bOp.docId,
        col: bOp.data.col,
        items: {},
        ownerUid: String(bOp.data.ownerUid || "public"),
        createdAt: nowTs,
        updatedAt: nowTs,
      };
      bundlesById.set(bOp.docId, bundle);
      const list = colBundleIds.get(bundle.col) || [];
      if (!list.includes(bOp.docId)) {
        list.push(bOp.docId);
        list.sort();
        colBundleIds.set(bundle.col, list);
      }
    }
    if (!bundle) continue;

    bundle.updatedAt = nowTs;
    for (const itemOp of bOp._affectedItemOps) {
      if (itemOp.opType === "delete") {
        delete bundle.items[itemOp.itemId];
        itemToBundleId.delete(makeItemKey(itemOp.colName, itemOp.itemId));
      } else if (itemOp.nextItem) {
        bundle.items[itemOp.itemId] = { ...itemOp.nextItem, doc_id: itemOp.itemId };
        itemToBundleId.set(makeItemKey(itemOp.colName, itemOp.itemId), bOp.docId);
      }
    }
  }

  if (!options?.skipIdbPersist) {
    await writeCachedCollection(
      RADAR_BUNDLES_COLLECTION,
      getAllIndexedBundles() as Array<Record<string, any>>,
    );
  }
}
