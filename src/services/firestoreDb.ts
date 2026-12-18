import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import {
  clearFirestoreQuotaCooldown,
  db,
  handleFirestoreError,
  isBootstrappedAdminEmail,
  isFirestoreQuotaCooldownActive,
  isFirestoreQuotaError,
  markFirestoreQuotaExceeded,
  notifyFirestoreRulesAlert,
  OperationType,
} from "../firebase";
import firebaseConfig from "../firebaseConfig";
import {
  readCachedCollection,
  readCachedDoc,
  removeCachedDocs,
  upsertCachedDoc,
  writeCachedCollection,
} from "../utils/firestoreLocalCache";
import {
  buildWeeklyPartnerReportDocId,
  clampStr,
  computeCellEndingStock,
  computePartnerHybridOpeningStock,
  computePartnerHybridReconciliation,
  computeWeeklyPartnerReportMonthTotals,
  FISCAL_MONTH_COLS,
  formatToDDMMYYYY,
  normalizeMonthKey,
  normalizeOpnameUpdatedBy,
  normalizeWeekConfigDoc,
  normalizeWeeklyCommitmentDoc,
  normalizeWeeklyPartnerReportDoc,
  parseDDMMYYYYToIso,
  recalculateWeeksIdle,
  rollupMonthCellFromWeeks,
  sanitizeMonthCell,
  sanitizeWeeklyPartnerReportMonth,
  sanitizeWeeksMap,
  toIsoDateStr,
  toStrictDivision,
  toValidDocId,
  WEEK_KEYS,
  type DivisionStrict,
  type DrShipmentFsDoc,
  type EmployeeFsDoc,
  type FiscalMonthKey,
  type HybridFsDoc,
  type LotFsDoc,
  type MonthlyOpnameCell,
  type NormalizedDataset,
  type OpnameLogFsDoc,
  type OpnameUpdatedBy,
  type PartnerFsDoc,
  type PartnerHybridReconciliationResult,
  type WeekConfigFsDoc,
  type WeeklyCommitmentFsDoc,
  type WeeklyOpnameCell,
  type WeeklyPartnerReportFsDoc,
  type WeeklyPartnerReportMonth,
  type WeeklyPartnerReportWeekCell,
  type WeekKey,
} from "../utils/firestoreNormalization";
import { cleanForMatch, extractExpFromLot, getValidCategory } from "../utils/formatters";
import { isLikelyNetworkError } from "../utils/offlineQueue";
import {
  isLocalDbOnlyMode,
} from "../localMode";
import {
  buildBundledWritePlan,
  BUNDLED_COLLECTIONS,
  commitBundlePlanEffectsToIndexAndCache,
  getAllIndexedBundles,
  getBundledDocIds,
  getBundledItem,
  getBundleModeStats,
  hydrateBundleIndex,
  isBundledCollectionName,
  isBundleModeActive,
  packCollectionsToBundles,
  RADAR_BUNDLES_COLLECTION,
  setBundleModeActive,
  unpackBundlesToCollections,
  type BundleModeStats,
  type BundledCollectionName,
  type RadarBundleDoc,
} from "./firestoreBundles";
import {
  fetchAllLocalDbCollections,
  fetchLocalDbCollection,
  fetchLocalDbDoc,
  mutateLocalDb,
  type LocalDbMutationRequestOp,
} from "./localDbClient";

export { getBundleModeStats, isBundleModeActive, type BundleModeStats };

async function fsDocExistsAndData(
  colName: string,
  docId: string,
): Promise<{ exists: () => boolean; id: string; data: () => Record<string, any> | undefined }> {
  if (isBundleModeActive() && isBundledCollectionName(colName)) {
    const item = getBundledItem(colName, docId);
    return {
      exists: () => Boolean(item),
      id: docId,
      data: () => item || undefined,
    };
  }
  if (isLocalDbOnlyMode()) {
    const docData = await fetchLocalDbDoc<Record<string, any>>(colName, docId);
    return {
      exists: () => Boolean(docData),
      id: docId,
      data: () => docData || undefined,
    };
  }
  const snap = await getDoc(doc(db, colName, docId));
  return {
    exists: () => snap.exists(),
    id: snap.id,
    data: () => snap.data() as Record<string, any> | undefined,
  };
}

async function fsSetDoc(colName: string, docId: string, data: Record<string, any>): Promise<void> {
  if (isBundleModeActive() && isBundledCollectionName(colName)) {
    await commitInChunks([{ type: "create", colName, docId, data }], 5);
    return;
  }
  if (isLocalDbOnlyMode()) {
    await mutateLocalDb([{ type: "set", colName, docId, data }]);
    return;
  }
  await setDoc(doc(db, colName, docId), data);
}

async function fsUpdateDoc(
  colName: string,
  docId: string,
  data: Record<string, any>,
  opts?: { strictUpdate?: boolean },
): Promise<void> {
  if (isBundleModeActive() && isBundledCollectionName(colName)) {
    if (opts?.strictUpdate && !getBundledItem(colName, docId)) {
      const err: any = new Error(`Document not found: ${colName}/${docId}`);
      err.code = "not-found";
      throw err;
    }
    await commitInChunks([{ type: "update", colName, docId, data }], 5);
    return;
  }
  if (isLocalDbOnlyMode()) {
    await mutateLocalDb([{ type: "update", colName, docId, data, strictUpdate: opts?.strictUpdate }]);
    return;
  }
  await updateDoc(doc(db, colName, docId), data);
}

async function fsDeleteDoc(colName: string, docId: string): Promise<void> {
  if (isBundleModeActive() && isBundledCollectionName(colName)) {
    await commitInChunks([{ type: "delete", colName, docId }], 5);
    return;
  }
  if (isLocalDbOnlyMode()) {
    await mutateLocalDb([{ type: "delete", colName, docId }]);
    return;
  }
  await deleteDoc(doc(db, colName, docId));
}

export interface FirestoreAllData {
  dataset: NormalizedDataset;
  accessRules: Record<string, Record<string, boolean>>;
  syncMode?: "full" | "delta" | "cache";
  quotaExceeded?: boolean;
}

export const LAST_SYNC_STORAGE_KEY = `radar_fs_last_sync_v1_${firebaseConfig.projectId}_${firebaseConfig.firestoreDatabaseId || "default"}`;

/**
 * Generates collision-free Firestore document IDs safe for 200+ concurrent users
 * without hot-counter bottlenecks or sequential length+1 overwrites.
 * Strictly conforms to firestore.rules isValidId: ^[a-zA-Z0-9_\-]+$ (max 128 chars).
 */
export function generateUniqueFsId(prefix: string): string {
  const cleanPrefix = toValidDocId(prefix, "ID").slice(0, 16);
  const ts = Date.now().toString(36).toUpperCase();
  let rand = "";
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    rand = Array.from(bytes, (b) => b.toString(36).toUpperCase().padStart(2, "0"))
      .join("")
      .slice(0, 6);
  } else {
    rand = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "0");
  }
  return toValidDocId(`${cleanPrefix}-${ts}-${rand}`);
}

const getScopedQuery = (colName: string, _user?: User | null) => {
  return collection(db, colName);
};

const bootstrapInFlight = new Map<string, Promise<void>>();

export async function ensureUserBootstrap(user: User): Promise<void> {
  if (isLocalDbOnlyMode()) return;
  if (!user?.uid || !user.email) return;
  if (isFirestoreQuotaCooldownActive()) return;

  const existingPromise = bootstrapInFlight.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async () => {
    const isAdm = isBootstrappedAdminEmail(user.email);

    // 1. Ensure /admins/{uid} if bootstrapped admin
    if (isAdm) {
      const adminPath = `admins/${user.uid}`;
      try {
        const adminRef = doc(db, "admins", user.uid);
        const snap = await raceTimeout(
          getDoc(adminRef),
          8000,
          "Timeout saat memeriksa profil admin Firestore.",
        );
        if (!snap.exists()) {
          await raceTimeout(
            setDoc(adminRef, {
              uid: user.uid,
              email: clampStr(user.email, 120),
              role: "admin",
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
            8000,
            "Timeout saat menyimpan profil admin Firestore.",
          );
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, adminPath);
      }
    }

    // 2. Ensure /users/{uid} profile doc
    const userPath = `users/${user.uid}`;
    try {
      const userRef = doc(db, "users", user.uid);
      const snap = await raceTimeout(
        getDoc(userRef),
        8000,
        "Timeout saat memeriksa profil pengguna Firestore.",
      );
      if (!snap.exists()) {
        await raceTimeout(
          setDoc(userRef, {
            uid: user.uid,
            email: clampStr(user.email, 120),
            displayName: clampStr(user.displayName || user.email.split("@")[0], 120, "User"),
            divisionGroup: "All",
            roleLevel: isAdm ? 5 : 1,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
          8000,
          "Timeout saat menyimpan profil pengguna Firestore.",
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, userPath);
    }
  })();

  bootstrapInFlight.set(user.uid, run);
  try {
    await run;
  } finally {
    bootstrapInFlight.delete(user.uid);
  }
}

export function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as any)?.code || "").toLowerCase();
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return (
    code.includes("permission-denied") ||
    msg.includes("permission") ||
    msg.includes("insufficient")
  );
}

export function isQuotaExceededError(err: unknown): boolean {
  if (isFirestoreQuotaError(err)) return true;
  const code = String((err as any)?.code || "").toLowerCase();
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return (
    code.includes("resource-exhausted") ||
    msg.includes("quota exceeded") ||
    msg.includes("resource_exhausted") ||
    msg.includes("resource-exhausted") ||
    msg.includes("http 429")
  );
}

const SKU_DELIM = "__SKU__";

export function packHybridNameWithSku(hybridName: string, sku?: string | null): string {
  const baseName = String(hybridName || "")
    .split(SKU_DELIM)[0]
    .trim()
    .toUpperCase();
  const cleanSku = clampStr(String(sku || "").trim().toUpperCase(), 35);
  if (!cleanSku) {
    return clampStr(baseName, 100, "-");
  }
  const clampedBase = clampStr(baseName, 55, "-");
  return `${clampedBase}${SKU_DELIM}${cleanSku}`;
}

export function unpackHybridDoc(raw: any): HybridFsDoc {
  const rawName = String(raw?.hybrid_name || "");
  if (rawName.includes(SKU_DELIM)) {
    const [namePart, skuPart] = rawName.split(SKU_DELIM);
    const cleanSku = String(raw?.sku || skuPart || "").trim();
    return {
      ...raw,
      doc_id: raw.doc_id,
      hybrid_name: namePart.trim(),
      ...(cleanSku ? { sku: cleanSku } : {}),
      crop_type: toStrictDivision(raw?.crop_type),
    };
  }
  const fallbackSku = String(raw?.sku || skuMetaStore.hybrids.get(raw?.doc_id) || "").trim();
  return {
    ...raw,
    doc_id: raw.doc_id,
    hybrid_name: rawName.trim(),
    ...(fallbackSku ? { sku: fallbackSku } : {}),
    crop_type: toStrictDivision(raw?.crop_type),
  };
}

const knownSkuMetaDocIds = new Set<string>();
const skuMetaStore: {
  hybrids: Map<string, string>;
  lots: Map<string, string>;
  dr_shipments: Map<string, string>;
  opname_logs: Map<string, string>;
} = {
  hybrids: new Map(),
  lots: new Map(),
  dr_shipments: new Map(),
  opname_logs: new Map(),
};

function getSkuMetaDocId(prefix: "LOT" | "DR" | "LOG" | "HYB", targetId: string): string {
  return toValidDocId(`SKU_${prefix}_${targetId}`).slice(0, 120);
}

function buildSkuMetaOp(
  _ownerUid: string,
  prefix: "LOT" | "DR" | "LOG" | "HYB",
  targetId: string,
  skuVal: string,
): {
  type: "delete";
  colName: string;
  docId: string;
} | null {
  if (!targetId) return null;
  const metaDocId = getSkuMetaDocId(prefix, targetId);
  const targetMap =
    prefix === "LOT"
      ? skuMetaStore.lots
      : prefix === "DR"
        ? skuMetaStore.dr_shipments
        : prefix === "LOG"
          ? skuMetaStore.opname_logs
          : skuMetaStore.hybrids;

  const cleanSku = clampStr(String(skuVal || "").trim().toUpperCase(), 80);
  if (cleanSku) {
    // Store SKU directly on the entity document; stop creating SKU_* bloat in access_rules.
    targetMap.set(targetId, cleanSku);
  } else {
    targetMap.delete(targetId);
  }

  // Clean up any legacy SKU_* document in access_rules if one exists
  if (knownSkuMetaDocIds.has(metaDocId) && !cleanSku) {
    knownSkuMetaDocIds.delete(metaDocId);
    return {
      type: "delete",
      colName: "access_rules",
      docId: metaDocId,
    };
  }
  return null;
}

function parseAccessAndSkuMetaDocs(accessDocs: any[]): Record<string, Record<string, boolean>> {
  const accessRules: Record<string, Record<string, boolean>> = {};
  knownSkuMetaDocIds.clear();
  skuMetaStore.hybrids.clear();
  skuMetaStore.lots.clear();
  skuMetaStore.dr_shipments.clear();
  skuMetaStore.opname_logs.clear();

  accessDocs.forEach((docItem) => {
    const id = String(docItem?.doc_id || "");
    const posVal = String(docItem?.position || "").trim();
    if (id.startsWith("SKU_LOT_")) {
      knownSkuMetaDocIds.add(id);
      const targetId = id.slice("SKU_LOT_".length);
      if (targetId && posVal) skuMetaStore.lots.set(targetId, posVal);
      return;
    }
    if (id.startsWith("SKU_DR_")) {
      knownSkuMetaDocIds.add(id);
      const targetId = id.slice("SKU_DR_".length);
      if (targetId && posVal) skuMetaStore.dr_shipments.set(targetId, posVal);
      return;
    }
    if (id.startsWith("SKU_LOG_")) {
      knownSkuMetaDocIds.add(id);
      const targetId = id.slice("SKU_LOG_".length);
      if (targetId && posVal) skuMetaStore.opname_logs.set(targetId, posVal);
      return;
    }
    if (id.startsWith("SKU_HYB_")) {
      knownSkuMetaDocIds.add(id);
      const targetId = id.slice("SKU_HYB_".length);
      if (targetId && posVal) skuMetaStore.hybrids.set(targetId, posVal);
      return;
    }
    if (posVal) {
      accessRules[posVal] = {
        home: !!docItem.home,
        partner: !!docItem.partner,
        stock: !!docItem.stock,
        pog: !!docItem.pog,
        overview: !!docItem.overview,
        analyze: docItem.analyze !== undefined ? !!docItem.analyze : true,
        temp: !!docItem.temp,
        access: !!docItem.access,
      };
    }
  });

  return accessRules;
}

function enrichLotsWithSku(rawLots: LotFsDoc[]): LotFsDoc[] {
  return rawLots.map((l) => {
    const sku = String(l.sku || skuMetaStore.lots.get(l.doc_id) || "").trim();
    return sku ? { ...l, sku } : l;
  });
}

function enrichDrWithSku(rawDrs: DrShipmentFsDoc[]): DrShipmentFsDoc[] {
  return rawDrs.map((d) => {
    const sku = String(
      d.sku || skuMetaStore.dr_shipments.get(d.doc_id) || skuMetaStore.lots.get(d.lot_no) || "",
    ).trim();
    return sku ? { ...d, sku } : d;
  });
}

function enrichLogsWithSku(rawLogs: OpnameLogFsDoc[]): OpnameLogFsDoc[] {
  return rawLogs.map((l) => {
    const sku = String(
      l.sku || skuMetaStore.opname_logs.get(l.doc_id) || skuMetaStore.lots.get(l.lot_no) || "",
    ).trim();
    const normalizedMonths: Record<string, MonthlyOpnameCell | null> = {};
    let runningStock = 0;
    FISCAL_MONTH_COLS.forEach(({ key }) => {
      const rawCell = (l as any)[key];
      const cleanCell = rawCell ? sanitizeMonthCell(rawCell, runningStock) : null;
      normalizedMonths[key] = cleanCell;
      if (cleanCell) {
        runningStock = cleanCell.stock;
      }
    });
    return {
      ...l,
      ...normalizedMonths,
      ...(sku ? { sku } : {}),
      _key: l.doc_id,
    } as OpnameLogFsDoc;
  });
}

function readLastSyncMs(): number {
  try {
    if (typeof localStorage === "undefined") return 0;
    const raw = Number(localStorage.getItem(LAST_SYNC_STORAGE_KEY) || "0");
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

export function getLastSyncTimestampMs(): number | null {
  const ms = readLastSyncMs();
  return ms > 0 ? ms : null;
}

function writeLastSyncMs(ms: number): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LAST_SYNC_STORAGE_KEY, String(ms));
    }
  } catch {
    // ignore storage quota
  }
}

const COL_SYNC_STORAGE_PREFIX = "radar_advanta_col_sync_";
const STATIC_COLLECTION_SYNC_TTL_MS: Record<string, number> = {
  dr_shipments: 6 * 60 * 60 * 1000, // Admin-only edits: 6h TTL in non-bundle delta mode
  partners: 6 * 60 * 60 * 1000, // Rare edits (1 employee = 1 kiosk): 6h TTL
  employees: 2 * 60 * 60 * 1000,
  hybrids: 2 * 60 * 60 * 1000,
  lots: 2 * 60 * 60 * 1000,
  access_rules: 2 * 60 * 60 * 1000,
  week_configs: 2 * 60 * 60 * 1000,
};

function readColSyncMs(colName: string): number {
  try {
    if (typeof localStorage === "undefined") return 0;
    const raw = Number(localStorage.getItem(`${COL_SYNC_STORAGE_PREFIX}${colName}`) || "0");
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

function writeColSyncMs(colName: string, ms: number): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`${COL_SYNC_STORAGE_PREFIX}${colName}`, String(ms));
    }
  } catch {
    // ignore storage quota
  }
}

async function raceTimeout<T>(promise: Promise<T>, ms: number, msg: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(msg)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function processUnpackedCollectionsToDataset(rawCollections: {
  access_rules: any[];
  employees: any[];
  partners: any[];
  hybrids: any[];
  lots: any[];
  dr_shipments: any[];
  opname_logs: any[];
  week_configs: any[];
  weekly_commitments: any[];
  weekly_partner_reports: any[];
}): { dataset: NormalizedDataset; accessRules: Record<string, Record<string, boolean>> } {
  const accessRules = parseAccessAndSkuMetaDocs(rawCollections.access_rules || []);
  const hybrids = (rawCollections.hybrids || []).map(unpackHybridDoc);
  const lots = enrichLotsWithSku((rawCollections.lots || []) as LotFsDoc[]);
  const dr_shipments = enrichDrWithSku((rawCollections.dr_shipments || []) as DrShipmentFsDoc[]);
  const opname_logs = enrichLogsWithSku((rawCollections.opname_logs || []) as OpnameLogFsDoc[]);
  const week_configs = (rawCollections.week_configs || []).map((wc) => normalizeWeekConfigDoc(wc));
  const weekly_commitments = (rawCollections.weekly_commitments || []).map((c) =>
    normalizeWeeklyCommitmentDoc(c),
  );
  const weekly_partner_reports = (rawCollections.weekly_partner_reports || []).map((r) =>
    normalizeWeeklyPartnerReportDoc(r),
  );

  return {
    dataset: {
      employees: (rawCollections.employees || []) as EmployeeFsDoc[],
      partners: (rawCollections.partners || []) as PartnerFsDoc[],
      hybrids,
      lots,
      dr_shipments,
      opname_logs,
      week_configs,
      weekly_commitments,
      weekly_partner_reports,
    },
    accessRules,
  };
}

/**
 * Quota-safe check for newer updates on the server (1 read per check).
 * Should only be called sparingly (e.g., tab focus with >= 5 min cooldown).
 */
export async function checkHasRemoteUpdates(sinceMs: number): Promise<boolean> {
  if (isLocalDbOnlyMode()) return false;
  if (!sinceMs || sinceMs <= 0) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  if (isFirestoreQuotaCooldownActive()) return false;

  try {
    const sinceTs = Timestamp.fromMillis(sinceMs + 2000);
    const targetCol = isBundleModeActive() ? RADAR_BUNDLES_COLLECTION : "opname_logs";
    const snap = await raceTimeout(
      getDocs(query(collection(db, targetCol), where("updatedAt", ">", sinceTs), limit(1))),
      6000,
      "Timeout checking remote updates",
    );
    return !snap.empty;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markFirestoreQuotaExceeded();
    }
    return false;
  }
}

async function readColFromLocalCache<T>(colName: string, user: User | null): Promise<T[] | null> {
  if (isLocalDbOnlyMode()) {
    try {
      return await fetchLocalDbCollection<T>(colName);
    } catch {
      return null;
    }
  }
  const idbDocs = await readCachedCollection<T>(colName);
  if (idbDocs !== null) {
    return idbDocs;
  }
  try {
    const snap = await getDocsFromCache(getScopedQuery(colName, user));
    if (!snap.empty) {
      const docs = snap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) })) as T[];
      void writeCachedCollection(colName, docs as Array<Record<string, any>>);
      return docs;
    }
  } catch {
    // memory cache miss is expected on cold reload
  }
  return null;
}

export async function fetchAllFromCacheOnly(
  user: User | null,
): Promise<FirestoreAllData | null> {
  if (isLocalDbOnlyMode()) {
    try {
      return await fetchAllFirestoreData(null);
    } catch {
      return null;
    }
  }

  // Prefer bundled cache if present
  const cachedBundles = await readCachedCollection<RadarBundleDoc>(RADAR_BUNDLES_COLLECTION);
  if (cachedBundles && cachedBundles.length > 0) {
    hydrateBundleIndex(cachedBundles, { activate: true });
    const unpacked = unpackBundlesToCollections(cachedBundles);
    const processed = processUnpackedCollectionsToDataset(unpacked);
    return {
      ...processed,
      syncMode: "cache",
    };
  }

  const readCacheCol = async <T,>(colName: string): Promise<T[]> => {
    const cached = await readColFromLocalCache<T>(colName, user);
    return cached || [];
  };

  const [employees, partners, rawHybrids, rawLots, rawDrShipments, rawOpnameLogs, accessDocs, rawWeekConfigs, rawWeeklyCommitments, rawWeeklyPartnerReports] =
    await Promise.all([
      readCacheCol<EmployeeFsDoc>("employees"),
      readCacheCol<PartnerFsDoc>("partners"),
      readCacheCol<HybridFsDoc>("hybrids"),
      readCacheCol<LotFsDoc>("lots"),
      readCacheCol<DrShipmentFsDoc>("dr_shipments"),
      readCacheCol<OpnameLogFsDoc>("opname_logs"),
      readCacheCol<any>("access_rules"),
      readCacheCol<WeekConfigFsDoc>("week_configs"),
      readCacheCol<WeeklyCommitmentFsDoc>("weekly_commitments"),
      readCacheCol<WeeklyPartnerReportFsDoc>("weekly_partner_reports"),
    ]);

  const hasAny =
    employees.length > 0 ||
    partners.length > 0 ||
    rawHybrids.length > 0 ||
    rawLots.length > 0 ||
    rawDrShipments.length > 0 ||
    rawOpnameLogs.length > 0 ||
    rawWeeklyCommitments.length > 0 ||
    rawWeeklyPartnerReports.length > 0;

  if (!hasAny) return null;

  const accessRules = parseAccessAndSkuMetaDocs(accessDocs);
  const hybrids = rawHybrids.map(unpackHybridDoc);
  const lots = enrichLotsWithSku(rawLots);
  const dr_shipments = enrichDrWithSku(rawDrShipments);
  const opname_logs = enrichLogsWithSku(rawOpnameLogs);
  const week_configs = rawWeekConfigs.map((wc) => normalizeWeekConfigDoc(wc));
  const weekly_commitments = rawWeeklyCommitments.map((c) => normalizeWeeklyCommitmentDoc(c));
  const weekly_partner_reports = rawWeeklyPartnerReports.map((r) => normalizeWeeklyPartnerReportDoc(r));

  return {
    dataset: {
      employees,
      partners,
      hybrids,
      lots,
      dr_shipments,
      opname_logs,
      week_configs,
      weekly_commitments,
      weekly_partner_reports,
    },
    accessRules,
    syncMode: "cache",
  };
}

function decodeFirestoreRestValue(val: any): any {
  if (!val || typeof val !== "object") return null;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("stringValue" in val) return String(val.stringValue);
  if ("timestampValue" in val) {
    const d = new Date(val.timestampValue);
    return Number.isNaN(d.getTime()) ? val.timestampValue : Timestamp.fromDate(d);
  }
  if ("arrayValue" in val) {
    const arr = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return arr.map(decodeFirestoreRestValue);
  }
  if ("mapValue" in val) {
    const fields = val.mapValue?.fields || {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreRestValue(v);
    }
    return out;
  }
  return null;
}

async function fetchCollectionViaRest<T>(colName: string, user?: User | null): Promise<T[]> {
  const dbId = firebaseConfig.firestoreDatabaseId || "(default)";
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/${encodeURIComponent(colName)}`;
  const headers: Record<string, string> = {};
  if (user) {
    try {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // proceed without bearer token when public read rules apply
    }
  }

  const docs: T[] = [];
  let pageToken = "";
  do {
    const url = `${baseUrl}?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), 15000);
    let res: Response;
    try {
      res = await fetch(url, {
        headers,
        signal: controller?.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      const err: any = new Error(
        res.status === 403
          ? `Missing or insufficient permissions (REST HTTP 403 on ${colName}). ${errBody}`
          : res.status === 429
            ? `Quota exceeded (REST HTTP 429 on ${colName}). ${errBody}`
            : `Firestore REST HTTP ${res.status} on ${colName}: ${errBody}`,
      );
      if (res.status === 403) err.code = "permission-denied";
      if (res.status === 429) {
        err.code = "resource-exhausted";
        markFirestoreQuotaExceeded();
      }
      throw err;
    }
    const json: any = await res.json();
    const items = Array.isArray(json?.documents) ? json.documents : [];
    for (const d of items) {
      const id = String(d?.name || "").split("/").pop() || "";
      const decoded: Record<string, any> = { doc_id: id };
      const fields = d?.fields && typeof d.fields === "object" ? d.fields : {};
      for (const [k, v] of Object.entries(fields)) {
        decoded[k] = decodeFirestoreRestValue(v);
      }
      docs.push(decoded as T);
    }
    pageToken = typeof json?.nextPageToken === "string" ? json.nextPageToken : "";
  } while (pageToken);

  return docs;
}

/**
 * Lightweight single-collection fetch for employee login verification so a mistyped
 * password never triggers a full 10-collection Firestore download.
 * Uses sharded employee bundles (~4 reads instead of 190 reads) when migrated.
 */
export async function fetchEmployeesOnlyFirestore(
  user: User | null,
): Promise<EmployeeFsDoc[]> {
  if (isLocalDbOnlyMode()) {
    const localBundles = await fetchLocalDbCollection<RadarBundleDoc>(RADAR_BUNDLES_COLLECTION);
    if (localBundles.length > 0) {
      const empBundles = localBundles.filter((b) => b.col === "employees");
      if (empBundles.length > 0) {
        return unpackBundlesToCollections(empBundles).employees as EmployeeFsDoc[];
      }
    }
    const docs = await fetchLocalDbCollection<EmployeeFsDoc>("employees");
    void writeCachedCollection("employees", docs as Array<Record<string, any>>);
    return docs;
  }

  const readEmployeesFromCache = async (): Promise<EmployeeFsDoc[] | null> => {
    const cachedBundles = await readCachedCollection<RadarBundleDoc>(RADAR_BUNDLES_COLLECTION);
    if (cachedBundles && cachedBundles.length > 0) {
      const empBundles = cachedBundles.filter((b) => b.col === "employees");
      if (empBundles.length > 0) {
        return unpackBundlesToCollections(empBundles).employees as EmployeeFsDoc[];
      }
    }
    return readColFromLocalCache<EmployeeFsDoc>("employees", user);
  };

  if (isFirestoreQuotaCooldownActive()) {
    const cached = await readEmployeesFromCache();
    if (cached && cached.length > 0) return cached;
    const err: any = new Error("Quota exceeded (Firestore daily read limit reached).");
    err.code = "resource-exhausted";
    throw err;
  }

  try {
    // Check bundled employees first (~4 reads vs 190 reads)
    try {
      const bundleSnap = await raceTimeout(
        getDocs(query(collection(db, RADAR_BUNDLES_COLLECTION), where("col", "==", "employees"))),
        8000,
        "Koneksi lambat / timeout saat memuat bundel employees.",
      );
      if (!bundleSnap.empty) {
        const empBundles = bundleSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) })) as RadarBundleDoc[];
        const unpacked = unpackBundlesToCollections(empBundles).employees as EmployeeFsDoc[];
        if (unpacked.length > 0) {
          void writeCachedCollection("employees", unpacked as Array<Record<string, any>>);
          return unpacked;
        }
      }
    } catch (bundleErr) {
      if (isQuotaExceededError(bundleErr)) throw bundleErr;
      // Ignore permission-denied on radar_bundles if rules aren't published yet; fallback cleanly below
    }

    const snap = await raceTimeout(
      getDocs(getScopedQuery("employees", user)),
      10000,
      "Koneksi lambat / timeout saat memuat employees.",
    );
    const docs = snap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) })) as EmployeeFsDoc[];
    void writeCachedCollection("employees", docs as Array<Record<string, any>>);
    return docs;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markFirestoreQuotaExceeded();
      const cached = await readEmployeesFromCache();
      if (cached && cached.length > 0) return cached;
      throw err;
    }
    const cached = await readEmployeesFromCache();
    if (cached && cached.length > 0) return cached;
    throw err;
  }
}

export async function fetchAllFirestoreData(
  user: User | null,
  options?: { forceFull?: boolean; skipNetworkIfFreshMs?: number },
): Promise<FirestoreAllData> {
  if (isLocalDbOnlyMode()) {
    const { collections } = await fetchAllLocalDbCollections();
    const localBundles = (collections.radar_bundles || []) as RadarBundleDoc[];
    if (localBundles.length > 0) {
      hydrateBundleIndex(localBundles, { activate: true });
      const unpacked = unpackBundlesToCollections(localBundles);
      const processed = processUnpackedCollectionsToDataset(unpacked);
      writeLastSyncMs(Date.now());
      return {
        ...processed,
        syncMode: "full",
        quotaExceeded: false,
      };
    }

    setBundleModeActive(false);
    const accessDocs = collections.access_rules || [];
    const employees = (collections.employees || []) as EmployeeFsDoc[];
    const partners = (collections.partners || []) as PartnerFsDoc[];
    const rawHybrids = (collections.hybrids || []) as HybridFsDoc[];
    const rawLots = (collections.lots || []) as LotFsDoc[];
    const rawDrShipments = (collections.dr_shipments || []) as DrShipmentFsDoc[];
    const rawOpnameLogs = (collections.opname_logs || []) as OpnameLogFsDoc[];
    const rawWeekConfigs = (collections.week_configs || []) as WeekConfigFsDoc[];
    const rawWeeklyCommitments = (collections.weekly_commitments || []) as WeeklyCommitmentFsDoc[];
    const rawWeeklyPartnerReports = (collections.weekly_partner_reports || []) as WeeklyPartnerReportFsDoc[];

    const accessRules = parseAccessAndSkuMetaDocs(accessDocs);
    const hybrids = rawHybrids.map(unpackHybridDoc);
    const lots = enrichLotsWithSku(rawLots);
    const dr_shipments = enrichDrWithSku(rawDrShipments);
    const opname_logs = enrichLogsWithSku(rawOpnameLogs);
    const week_configs = rawWeekConfigs.map((wc) => normalizeWeekConfigDoc(wc));
    const weekly_commitments = rawWeeklyCommitments.map((c) => normalizeWeeklyCommitmentDoc(c));
    const weekly_partner_reports = rawWeeklyPartnerReports.map((r) => normalizeWeeklyPartnerReportDoc(r));

    writeLastSyncMs(Date.now());
    return {
      dataset: {
        employees,
        partners,
        hybrids,
        lots,
        dr_shipments,
        opname_logs,
        week_configs,
        weekly_commitments,
        weekly_partner_reports,
      },
      accessRules,
      syncMode: "full",
      quotaExceeded: false,
    };
  }

  const isBrowserOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (isBrowserOffline) {
    if (options?.forceFull) {
      throw new Error(
        "Perangkat sedang offline / tanpa sinyal. Gunakan Muat Ulang Penuh setelah sinyal kembali.",
      );
    }
    const cachedOnly = await fetchAllFromCacheOnly(user);
    if (cachedOnly) return cachedOnly;
  }

  if (options?.forceFull) {
    clearFirestoreQuotaCooldown();
  } else if (isFirestoreQuotaCooldownActive()) {
    const cachedOnly = await fetchAllFromCacheOnly(user);
    if (cachedOnly) {
      return { ...cachedOnly, quotaExceeded: true };
    }
    const err: any = new Error("Quota exceeded (Firestore daily read limit reached).");
    err.code = "resource-exhausted";
    throw err;
  }

  let quotaExceededInCycle = false;
  let firstQuotaError: unknown = null;

  const recordQuotaError = (err: unknown) => {
    quotaExceededInCycle = true;
    if (!firstQuotaError) firstQuotaError = err;
    markFirestoreQuotaExceeded();
  };

  const fetchColFull = async <T,>(
    colName: string,
    colOpts?: { optional?: boolean },
  ): Promise<T[]> => {
    if (quotaExceededInCycle) {
      if (colOpts?.optional) return [];
      throw firstQuotaError || Object.assign(new Error("Quota exceeded."), { code: "resource-exhausted" });
    }

    const attemptSdkFetch = async () => {
      const snap = await raceTimeout(
        getDocs(getScopedQuery(colName, user)),
        12000,
        `Koneksi lambat / timeout saat memuat ${colName}.`,
      );
      return snap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) })) as T[];
    };

    try {
      const docs = await attemptSdkFetch();
      void writeCachedCollection(colName, docs as Array<Record<string, any>>);
      writeColSyncMs(colName, Date.now());
      return docs;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        recordQuotaError(err);
        if (colOpts?.optional) return [];
        throw err;
      }

      const msg = String((err as any)?.message || err || "").toLowerCase();
      const code = String((err as any)?.code || "").toLowerCase();
      const canUseOnlineFallback =
        !isPermissionDeniedError(err) &&
        !isQuotaExceededError(err) &&
        !quotaExceededInCycle &&
        (typeof navigator === "undefined" || navigator.onLine !== false) &&
        (code.includes("unavailable") ||
          msg.includes("unavailable") ||
          msg.includes("offline") ||
          msg.includes("network") ||
          msg.includes("timeout") ||
          msg.includes("lambat") ||
          msg.includes("abort"));

      if (canUseOnlineFallback) {
        try {
          const restDocs = await fetchCollectionViaRest<T>(colName, user);
          void writeCachedCollection(colName, restDocs as Array<Record<string, any>>);
          return restDocs;
        } catch (restErr) {
          if (isQuotaExceededError(restErr)) {
            recordQuotaError(restErr);
            if (colOpts?.optional) return [];
            throw restErr;
          }
          err = restErr;
        }
      }

      if (isPermissionDeniedError(err)) {
        if (!user || colOpts?.optional) {
          notifyFirestoreRulesAlert({
            operationType: OperationType.LIST,
            path: colName,
            message: err instanceof Error ? err.message : String(err),
          });
        }
        if (colOpts?.optional) {
          return [];
        }
        if (!user) {
          throw err;
        }
      } else if (colOpts?.optional) {
        return [];
      }

      handleFirestoreError(err, OperationType.LIST, colName);
    }
  };

  let usedCacheFallback = false;

  const fetchColCachePlusDelta = async <T extends { doc_id: string }>(
    colName: string,
    sinceTs: Timestamp,
    colOpts?: { optional?: boolean; ttlMs?: number },
  ): Promise<T[] | null> => {
    try {
      const cachedDocs = await readColFromLocalCache<T>(colName, user);
      if ((!cachedDocs || cachedDocs.length === 0) && !colOpts?.optional) {
        return null;
      }
      const merged = new Map<string, T>();
      (cachedDocs || []).forEach((d) => {
        if (d?.doc_id) merged.set(d.doc_id, d);
      });

      if (colOpts?.ttlMs && merged.size > 0) {
        const lastColSyncMs = readColSyncMs(colName);
        if (lastColSyncMs > 0 && nowMs - lastColSyncMs < colOpts.ttlMs) {
          return Array.from(merged.values());
        }
      }

      if (quotaExceededInCycle) {
        usedCacheFallback = true;
        return Array.from(merged.values());
      }

      try {
        const colRef = getScopedQuery(colName, user);
        const deltaSnap = await raceTimeout(
          getDocs(query(colRef, where("updatedAt", ">", sinceTs))),
          10000,
          `Delta query timeout (${colName})`,
        );
        deltaSnap.docs.forEach((d) => {
          merged.set(d.id, { doc_id: d.id, ...(d.data() as any) } as T);
        });
        const mergedArr = Array.from(merged.values());
        if (!deltaSnap.empty) {
          void writeCachedCollection(colName, mergedArr as Array<Record<string, any>>);
        }
        writeColSyncMs(colName, nowMs);
        return mergedArr;
      } catch (deltaErr) {
        if (isQuotaExceededError(deltaErr)) {
          recordQuotaError(deltaErr);
        }
        if (!user && isPermissionDeniedError(deltaErr)) {
          throw deltaErr;
        }
        // Weak signal / quota / offline fallback: keep local IndexedDB cache if available!
        if (merged.size > 0 || cachedDocs !== null || colOpts?.optional) {
          usedCacheFallback = true;
          return Array.from(merged.values());
        }
        return null;
      }
    } catch (err) {
      if (!user && isPermissionDeniedError(err)) {
        throw err;
      }
      return null;
    }
  };

  const tryFetchBundlesFull = async (): Promise<FirestoreAllData | null> => {
    try {
      const bundles = await fetchColFull<RadarBundleDoc>(RADAR_BUNDLES_COLLECTION, {
        optional: true,
      });
      if (!bundles || bundles.length === 0) {
        return null;
      }
      hydrateBundleIndex(bundles, { activate: true });
      const unpacked = unpackBundlesToCollections(bundles);
      const processed = processUnpackedCollectionsToDataset(unpacked);
      writeLastSyncMs(nowMs);
      return {
        ...processed,
        syncMode: "full",
        quotaExceeded: false,
      };
    } catch (bundleErr) {
      if (isQuotaExceededError(bundleErr)) throw bundleErr;
      // Permission-denied before updated rules are published falls back cleanly to legacy collections
      return null;
    }
  };

  const nowMs = Date.now();
  const lastSyncMs = !options?.forceFull ? readLastSyncMs() : 0;

  if (
    !options?.forceFull &&
    options?.skipNetworkIfFreshMs &&
    options.skipNetworkIfFreshMs > 0 &&
    lastSyncMs > 0 &&
    nowMs - lastSyncMs < options.skipNetworkIfFreshMs
  ) {
    const freshCached = await fetchAllFromCacheOnly(user);
    if (
      freshCached &&
      (freshCached.dataset.employees.length > 0 ||
        freshCached.dataset.partners.length > 0 ||
        freshCached.dataset.dr_shipments.length > 0)
    ) {
      return {
        ...freshCached,
        syncMode: "delta",
        quotaExceeded: false,
      };
    }
  }

  if (lastSyncMs > 0) {
    const sinceTs = Timestamp.fromMillis(Math.max(0, lastSyncMs - 5000));

    // Bundle-aware Delta Sync (1 query across all collections instead of 10!)
    const cachedBundles = await readCachedCollection<RadarBundleDoc>(RADAR_BUNDLES_COLLECTION);
    if (cachedBundles && cachedBundles.length > 0) {
      hydrateBundleIndex(cachedBundles, { activate: true });
      const merged = new Map<string, RadarBundleDoc>();
      cachedBundles.forEach((b) => {
        if (b?.doc_id) merged.set(b.doc_id, b);
      });

      let bundleUsedCacheFallback = false;
      if (quotaExceededInCycle) {
        bundleUsedCacheFallback = true;
      } else {
        try {
          const deltaSnap = await raceTimeout(
            getDocs(query(collection(db, RADAR_BUNDLES_COLLECTION), where("updatedAt", ">", sinceTs))),
            10000,
            "Delta query timeout (radar_bundles)",
          );
          deltaSnap.docs.forEach((d) => {
            merged.set(d.id, { doc_id: d.id, ...(d.data() as any) } as RadarBundleDoc);
          });
          if (!deltaSnap.empty) {
            const mergedArr = Array.from(merged.values());
            hydrateBundleIndex(mergedArr, { activate: true });
            void writeCachedCollection(
              RADAR_BUNDLES_COLLECTION,
              mergedArr as Array<Record<string, any>>,
            );
          }
        } catch (deltaErr) {
          if (isQuotaExceededError(deltaErr)) {
            recordQuotaError(deltaErr);
          }
          bundleUsedCacheFallback = true;
        }
      }

      if (!bundleUsedCacheFallback && !quotaExceededInCycle) {
        writeLastSyncMs(nowMs);
      }
      const finalBundles = Array.from(merged.values());
      const unpacked = unpackBundlesToCollections(finalBundles);
      const processed = processUnpackedCollectionsToDataset(unpacked);
      return {
        ...processed,
        syncMode: bundleUsedCacheFallback || quotaExceededInCycle ? "cache" : "delta",
        quotaExceeded: quotaExceededInCycle,
      };
    }

    // Legacy client auto-upgrade probe (1 read): if Admin migrated server to radar_bundles, switch seamlessly!
    if (!quotaExceededInCycle) {
      try {
        const probe = await raceTimeout(
          getDocs(query(collection(db, RADAR_BUNDLES_COLLECTION), limit(1))),
          6000,
          "Probe timeout (radar_bundles)",
        );
        if (!probe.empty) {
          const upgraded = await tryFetchBundlesFull();
          if (upgraded) return upgraded;
        }
      } catch (probeErr) {
        if (isQuotaExceededError(probeErr)) {
          recordQuotaError(probeErr);
        }
        // Fallback to legacy delta sync cleanly
      }
    }

    const [
      deltaEmployees,
      deltaPartners,
      deltaHybrids,
      deltaLots,
      deltaDrShipments,
      deltaOpnameLogs,
      deltaAccessDocs,
      deltaWeekConfigs,
      deltaWeeklyCommitments,
      deltaWeeklyPartnerReports,
    ] = await Promise.all([
      fetchColCachePlusDelta<EmployeeFsDoc>("employees", sinceTs, {
        ttlMs: STATIC_COLLECTION_SYNC_TTL_MS.employees,
      }),
      fetchColCachePlusDelta<PartnerFsDoc>("partners", sinceTs, {
        ttlMs: STATIC_COLLECTION_SYNC_TTL_MS.partners,
      }),
      fetchColCachePlusDelta<HybridFsDoc>("hybrids", sinceTs, {
        ttlMs: STATIC_COLLECTION_SYNC_TTL_MS.hybrids,
      }),
      fetchColCachePlusDelta<LotFsDoc>("lots", sinceTs, {
        ttlMs: STATIC_COLLECTION_SYNC_TTL_MS.lots,
      }),
      fetchColCachePlusDelta<DrShipmentFsDoc>("dr_shipments", sinceTs, {
        ttlMs: STATIC_COLLECTION_SYNC_TTL_MS.dr_shipments,
      }),
      fetchColCachePlusDelta<OpnameLogFsDoc>("opname_logs", sinceTs),
      fetchColCachePlusDelta<any>("access_rules", sinceTs, {
        ttlMs: STATIC_COLLECTION_SYNC_TTL_MS.access_rules,
      }),
      fetchColCachePlusDelta<WeekConfigFsDoc>("week_configs", sinceTs, {
        optional: true,
        ttlMs: STATIC_COLLECTION_SYNC_TTL_MS.week_configs,
      }),
      fetchColCachePlusDelta<WeeklyCommitmentFsDoc>("weekly_commitments", sinceTs, { optional: true }),
      fetchColCachePlusDelta<WeeklyPartnerReportFsDoc>("weekly_partner_reports", sinceTs, { optional: true }),
    ]);

    // Per-collection fallback: only fetch full for specific collections missing from local cache
    // instead of forcing all 10 collections (~5,000+ reads) to re-download!
    const resolveCol = async <T,>(
      deltaRes: T[] | null,
      colName: string,
      colOpts?: { optional?: boolean },
    ): Promise<T[]> => {
      if (deltaRes !== null) return deltaRes;
      return fetchColFull<T>(colName, colOpts);
    };

    try {
      const [
        finalEmployees,
        finalPartners,
        finalHybrids,
        finalLots,
        finalDrShipments,
        finalOpnameLogs,
        finalAccessDocs,
        finalWeekConfigs,
        finalWeeklyCommitments,
        finalWeeklyPartnerReports,
      ] = await Promise.all([
        resolveCol(deltaEmployees, "employees"),
        resolveCol(deltaPartners, "partners"),
        resolveCol(deltaHybrids, "hybrids"),
        resolveCol(deltaLots, "lots"),
        resolveCol(deltaDrShipments, "dr_shipments"),
        resolveCol(deltaOpnameLogs, "opname_logs"),
        resolveCol(deltaAccessDocs, "access_rules"),
        resolveCol(deltaWeekConfigs, "week_configs", { optional: true }),
        resolveCol(deltaWeeklyCommitments, "weekly_commitments", { optional: true }),
        resolveCol(deltaWeeklyPartnerReports, "weekly_partner_reports", { optional: true }),
      ]);

      if (!usedCacheFallback && !quotaExceededInCycle) {
        writeLastSyncMs(nowMs);
      }
      setBundleModeActive(false);
      const accessRules = parseAccessAndSkuMetaDocs(finalAccessDocs);
      const hybrids = finalHybrids.map(unpackHybridDoc);
      const lots = enrichLotsWithSku(finalLots);
      const dr_shipments = enrichDrWithSku(finalDrShipments);
      const opname_logs = enrichLogsWithSku(finalOpnameLogs);
      const week_configs = finalWeekConfigs.map((wc) => normalizeWeekConfigDoc(wc));
      const weekly_commitments = finalWeeklyCommitments.map((c) => normalizeWeeklyCommitmentDoc(c));
      const weekly_partner_reports = finalWeeklyPartnerReports.map((r) => normalizeWeeklyPartnerReportDoc(r));

      return {
        dataset: {
          employees: finalEmployees,
          partners: finalPartners,
          hybrids,
          lots,
          dr_shipments,
          opname_logs,
          week_configs,
          weekly_commitments,
          weekly_partner_reports,
        },
        accessRules,
        syncMode: usedCacheFallback || quotaExceededInCycle ? "cache" : "delta",
        quotaExceeded: quotaExceededInCycle,
      };
    } catch (deltaFallbackErr) {
      if (!options?.forceFull) {
        const cachedOnly = await fetchAllFromCacheOnly(user);
        if (cachedOnly) {
          return {
            ...cachedOnly,
            quotaExceeded: quotaExceededInCycle || isQuotaExceededError(deltaFallbackErr),
          };
        }
      }
      throw deltaFallbackErr;
    }
  }

  try {
    // Prefer sharded radar_bundles (~120 reads instead of 5,170+ reads!)
    const bundledResult = await tryFetchBundlesFull();
    if (bundledResult) {
      return bundledResult;
    }

    setBundleModeActive(false);

    // Preflight a single collection so unpublished rules or exhausted quota fail cleanly in 1 request
    const accessDocs = await fetchColFull<any>("access_rules");

    // Stage 1: small metadata/config collections
    const [employees, rawHybrids, rawWeekConfigs, rawWeeklyCommitments, rawWeeklyPartnerReports] = await Promise.all([
      fetchColFull<EmployeeFsDoc>("employees"),
      fetchColFull<HybridFsDoc>("hybrids"),
      fetchColFull<WeekConfigFsDoc>("week_configs", { optional: true }),
      fetchColFull<WeeklyCommitmentFsDoc>("weekly_commitments", { optional: true }),
      fetchColFull<WeeklyPartnerReportFsDoc>("weekly_partner_reports", { optional: true }),
    ]);

    // Stage 2: medium collections (sequential if quota is sensitive, short-circuited on 429)
    const partners = await fetchColFull<PartnerFsDoc>("partners");
    const rawLots = await fetchColFull<LotFsDoc>("lots");

    // Stage 3: large operational collections
    const rawOpnameLogs = await fetchColFull<OpnameLogFsDoc>("opname_logs");
    const rawDrShipments = await fetchColFull<DrShipmentFsDoc>("dr_shipments");

    writeLastSyncMs(nowMs);

    const accessRules = parseAccessAndSkuMetaDocs(accessDocs);
    const hybrids = rawHybrids.map(unpackHybridDoc);
    const lots = enrichLotsWithSku(rawLots);
    const dr_shipments = enrichDrWithSku(rawDrShipments);
    const opname_logs = enrichLogsWithSku(rawOpnameLogs);
    const week_configs = rawWeekConfigs.map((wc) => normalizeWeekConfigDoc(wc));
    const weekly_commitments = rawWeeklyCommitments.map((c) => normalizeWeeklyCommitmentDoc(c));
    const weekly_partner_reports = rawWeeklyPartnerReports.map((r) => normalizeWeeklyPartnerReportDoc(r));

    return {
      dataset: {
        employees,
        partners,
        hybrids,
        lots,
        dr_shipments,
        opname_logs,
        week_configs,
        weekly_commitments,
        weekly_partner_reports,
      },
      accessRules,
      syncMode: "full",
      quotaExceeded: false,
    };
  } catch (err) {
    if (!options?.forceFull) {
      const cachedOnly = await fetchAllFromCacheOnly(user);
      if (cachedOnly) {
        return {
          ...cachedOnly,
          quotaExceeded: quotaExceededInCycle || isQuotaExceededError(err),
        };
      }
    }
    throw err;
  }
}

export function subscribeToFirestoreCollections(
  user: User | null,
  onUpdate: (partial: Partial<FirestoreAllData>) => void,
  onError?: (error: unknown, colName: string) => void,
): Unsubscribe {
  if (isLocalDbOnlyMode()) {
    return () => {};
  }
  const unsubs: Unsubscribe[] = [];
  let cachedHybrids: any[] | null = null;
  let cachedLots: LotFsDoc[] | null = null;
  let cachedDrs: DrShipmentFsDoc[] | null = null;
  let cachedLogs: OpnameLogFsDoc[] | null = null;

  let pendingDatasetPatch: Partial<NormalizedDataset> = {};
  let pendingAccessRules: Record<string, Record<string, boolean>> | undefined;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleFlush = (
    patchDataset?: Partial<NormalizedDataset>,
    accessRules?: Record<string, Record<string, boolean>>,
  ) => {
    if (patchDataset) {
      pendingDatasetPatch = { ...pendingDatasetPatch, ...patchDataset };
    }
    if (accessRules) {
      pendingAccessRules = accessRules;
    }
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const ds = pendingDatasetPatch;
      const ar = pendingAccessRules;
      pendingDatasetPatch = {};
      pendingAccessRules = undefined;
      onUpdate({
        ...(Object.keys(ds).length > 0 ? { dataset: ds as NormalizedDataset } : {}),
        ...(ar ? { accessRules: ar } : {}),
      });
    }, 60);
  };

  const listen = (colName: string, apply: (docs: any[]) => void) => {
    const q = getScopedQuery(colName, user);
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
        apply(docs);
      },
      (error) => {
        if (onError) {
          onError(error, colName);
        } else {
          handleFirestoreError(error, OperationType.LIST, colName);
        }
      },
    );
    unsubs.push(unsub);
  };

  listen("employees", (docs) => scheduleFlush({ employees: docs }));
  listen("partners", (docs) => scheduleFlush({ partners: docs }));
  listen("hybrids", (docs) => {
    cachedHybrids = docs;
    scheduleFlush({ hybrids: docs.map(unpackHybridDoc) });
  });
  listen("lots", (docs) => {
    cachedLots = docs;
    scheduleFlush({
      lots: enrichLotsWithSku(docs),
      ...(cachedDrs ? { dr_shipments: enrichDrWithSku(cachedDrs) } : {}),
      ...(cachedLogs ? { opname_logs: enrichLogsWithSku(cachedLogs) } : {}),
    });
  });
  listen("dr_shipments", (docs) => {
    cachedDrs = docs;
    scheduleFlush({ dr_shipments: enrichDrWithSku(docs) });
  });
  listen("opname_logs", (docs) => {
    cachedLogs = docs;
    scheduleFlush({ opname_logs: enrichLogsWithSku(docs) });
  });
  listen("week_configs", (docs) => {
    scheduleFlush({ week_configs: docs.map((d) => normalizeWeekConfigDoc(d)) });
  });
  listen("weekly_commitments", (docs) => {
    scheduleFlush({ weekly_commitments: docs.map((d) => normalizeWeeklyCommitmentDoc(d)) });
  });
  listen("weekly_partner_reports", (docs) => {
    scheduleFlush({ weekly_partner_reports: docs.map((d) => normalizeWeeklyPartnerReportDoc(d)) });
  });
  listen("access_rules", (docs) => {
    const accessRules = parseAccessAndSkuMetaDocs(docs);
    scheduleFlush(
      {
        ...(cachedHybrids ? { hybrids: cachedHybrids.map(unpackHybridDoc) } : {}),
        ...(cachedLots ? { lots: enrichLotsWithSku(cachedLots) } : {}),
        ...(cachedDrs ? { dr_shipments: enrichDrWithSku(cachedDrs) } : {}),
        ...(cachedLogs ? { opname_logs: enrichLogsWithSku(cachedLogs) } : {}),
      },
      accessRules,
    );
  });

  return () => {
    if (flushTimer) clearTimeout(flushTimer);
    unsubs.forEach((u) => u());
  };
}

/**
 * Commit array of write operations in rule-safe batches.
 * Note: Firestore allows at most 20 get()/exists()/existsAfter() evaluations across a single batch/transaction.
 * Keep chunkSize <= 6 when documents trigger up to 3 existsAfter() lookups (e.g. opname_logs),
 * and <= 8 when documents trigger up to 2 existsAfter() lookups (e.g. dr_shipments).
 */
function applyBatchWriteOp(
  batch: ReturnType<typeof writeBatch>,
  op: {
    type: "create" | "update" | "delete";
    colName: string;
    docId: string;
    data?: Record<string, any>;
  },
) {
  const ref = doc(db, op.colName, op.docId);
  if (op.type === "delete") {
    batch.delete(ref);
  } else if (op.type === "create") {
    batch.set(ref, {
      ...(op.data || {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    const updatePayload = { ...(op.data || {}) };
    delete updatePayload.doc_id;
    delete updatePayload.ownerUid;
    delete updatePayload.createdAt;
    batch.update(ref, {
      ...updatePayload,
      updatedAt: serverTimestamp(),
    });
  }
}

function getOpOperationType(op?: { type: "create" | "update" | "delete" }): OperationType {
  if (op?.type === "delete") return OperationType.DELETE;
  if (op?.type === "update") return OperationType.UPDATE;
  return OperationType.WRITE;
}

async function commitInChunks(
  ops: Array<{
    type: "create" | "update" | "delete";
    colName: string;
    docId: string;
    data?: Record<string, any>;
  }>,
  chunkSize = 6,
  getDiagnosticContext?: (op: {
    type: "create" | "update" | "delete";
    colName: string;
    docId: string;
    data?: Record<string, any>;
  }) => string | undefined,
  options?: { suppressPermissionLog?: boolean },
) {
  if (ops.length === 0) return;

  // When Bundle Mode is active, coalesce bundled-collection operations into radar_bundles
  // using dot-path updates and deleteField() while passing non-bundled collections through.
  if (isBundleModeActive()) {
    const inferredOwnerUid =
      ops.find((o) => o?.data?.ownerUid)?.data?.ownerUid || "public";
    const plan = buildBundledWritePlan(ops, String(inferredOwnerUid));

    if (plan.bundleOps.length > 0) {
      await commitRawOpsInChunks(
        plan.bundleOps,
        5,
        getDiagnosticContext,
        {
          ...options,
          skipLocalCacheForCol: RADAR_BUNDLES_COLLECTION,
        },
      );
      await commitBundlePlanEffectsToIndexAndCache(plan.bundleOps, {
        skipIdbPersist: isLocalDbOnlyMode(),
      });
    }

    if (plan.passthroughOps.length > 0) {
      await commitRawOpsInChunks(
        plan.passthroughOps,
        chunkSize,
        getDiagnosticContext,
        options,
      );
    }
    return;
  }

  await commitRawOpsInChunks(ops, chunkSize, getDiagnosticContext, options);
}

async function commitRawOpsInChunks(
  ops: Array<{
    type: "create" | "update" | "delete";
    colName: string;
    docId: string;
    data?: Record<string, any>;
  }>,
  chunkSize = 6,
  getDiagnosticContext?: (op: {
    type: "create" | "update" | "delete";
    colName: string;
    docId: string;
    data?: Record<string, any>;
  }) => string | undefined,
  options?: { suppressPermissionLog?: boolean; skipLocalCacheForCol?: string },
) {
  if (ops.length === 0) return;

  const chunks: Array<typeof ops> = [];
  for (let i = 0; i < ops.length; i += chunkSize) {
    chunks.push(ops.slice(i, i + chunkSize));
  }

  const wrapWithDiag = (
    err: unknown,
    op?: {
      type: "create" | "update" | "delete";
      colName: string;
      docId: string;
      data?: Record<string, any>;
    },
  ) => {
    if (op && getDiagnosticContext && isPermissionDeniedError(err)) {
      const diag = getDiagnosticContext(op);
      if (diag) {
        const baseMsg = err instanceof Error ? err.message : String(err);
        const wrapped = new Error(`${baseMsg} [diag: ${diag}]`);
        (wrapped as any).code = (err as any)?.code;
        return wrapped;
      }
    }
    return err;
  };

  const emitOrThrow = (
    err: unknown,
    op?: {
      type: "create" | "update" | "delete";
      colName: string;
      docId: string;
      data?: Record<string, any>;
    },
    fallbackPath = "batch",
  ): never => {
    const wrapped = wrapWithDiag(err, op);
    if (options?.suppressPermissionLog && isPermissionDeniedError(err)) {
      throw wrapped;
    }
    handleFirestoreError(
      wrapped,
      getOpOperationType(op),
      op ? `${op.colName}/${op.docId}` : fallbackPath,
    );
  };

  const syncLocalCacheAfterSlice = async (slice: typeof ops) => {
    const deletesByCol = new Map<string, string[]>();
    for (const op of slice) {
      if (options?.skipLocalCacheForCol && op.colName === options.skipLocalCacheForCol) {
        continue;
      }
      if (op.type === "delete") {
        const list = deletesByCol.get(op.colName) || [];
        list.push(op.docId);
        deletesByCol.set(op.colName, list);
      } else if (op.data) {
        await upsertCachedDoc(op.colName, op.docId, {
          ...op.data,
          doc_id: op.docId,
          updatedAt: Timestamp.now(),
        });
      }
    }
    for (const [colName, ids] of deletesByCol.entries()) {
      await removeCachedDocs(colName, ids);
    }
  };

  if (isLocalDbOnlyMode()) {
    const localOps: LocalDbMutationRequestOp[] = ops.map((op) => {
      if (op.type === "delete") {
        return { type: "delete", colName: op.colName, docId: op.docId };
      }
      if (op.type === "create") {
        return {
          type: "set",
          colName: op.colName,
          docId: op.docId,
          data: {
            ...(op.data || {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        };
      }
      const updatePayload = { ...(op.data || {}) };
      delete updatePayload.doc_id;
      delete updatePayload.ownerUid;
      delete updatePayload.createdAt;
      return {
        type: "update",
        colName: op.colName,
        docId: op.docId,
        data: {
          ...updatePayload,
          updatedAt: serverTimestamp(),
        },
      };
    });
    const LOCAL_BATCH = 250;
    for (let i = 0; i < localOps.length; i += LOCAL_BATCH) {
      await mutateLocalDb(localOps.slice(i, i + LOCAL_BATCH));
    }
    return;
  }

  const CONCURRENCY = 5;
  for (let w = 0; w < chunks.length; w += CONCURRENCY) {
    const wave = chunks.slice(w, w + CONCURRENCY);
    await Promise.all(
      wave.map(async (slice) => {
        const batch = writeBatch(db);
        slice.forEach((op) => applyBatchWriteOp(batch, op));
        try {
          await raceTimeout(
            batch.commit(),
            15000,
            "Koneksi lambat / timeout saat menyimpan data ke Firestore.",
          );
          void syncLocalCacheAfterSlice(slice);
        } catch (err) {
          if (slice.length > 1 && !isLikelyNetworkError(err) && !isQuotaExceededError(err)) {
            for (const op of slice) {
              const singleBatch = writeBatch(db);
              applyBatchWriteOp(singleBatch, op);
              try {
                await raceTimeout(
                  singleBatch.commit(),
                  15000,
                  "Koneksi lambat / timeout saat menyimpan data ke Firestore.",
                );
                void syncLocalCacheAfterSlice([op]);
              } catch (singleErr) {
                emitOrThrow(singleErr, op);
              }
            }
            return;
          }
          const sampleOp = slice[0];
          const samplePath = sampleOp ? `${sampleOp.colName}/${sampleOp.docId}` : "batch";
          emitOrThrow(err, sampleOp, samplePath);
        }
      }),
    );
  }
}

function stripLocalOnlyDocs<T>(docs: T[] | undefined | null): T[] {
  return (docs || []).filter((d: any) => !d?._localOnly);
}

/**
 * Checks whether specific doc IDs already exist on Firestore (used when in-memory cache says missing)
 * so stale caches never issue CREATE on an already-existing document -> PERMISSION_DENIED.
 */
async function resolveServerExistingDocIds(
  colName: string,
  candidateIds: string[],
): Promise<Set<string>> {
  const uniqueIds = Array.from(
    new Set(candidateIds.map((id) => toValidDocId(id, "")).filter(Boolean)),
  );
  const existing = new Set<string>();
  if (uniqueIds.length === 0) return existing;

  if (isBundleModeActive() && isBundledCollectionName(colName)) {
    const bundledIds = getBundledDocIds(colName);
    uniqueIds.forEach((id) => {
      if (bundledIds.has(id)) existing.add(id);
    });
    return existing;
  }

  if (isLocalDbOnlyMode()) {
    const docs = await fetchLocalDbCollection<{ doc_id?: string }>(colName);
    const idSet = new Set(docs.map((d) => toValidDocId(String(d?.doc_id || ""), "")).filter(Boolean));
    uniqueIds.forEach((id) => {
      if (idSet.has(id)) existing.add(id);
    });
    return existing;
  }

  // Check local IndexedDB cache first (0 server reads for docs already cached locally)
  const uncachedIds: string[] = [];
  await Promise.all(
    uniqueIds.map(async (id) => {
      try {
        const localDoc = await readCachedDoc(colName, id);
        if (localDoc) {
          existing.add(id);
          return;
        }
        const cached = await getDocFromCache(doc(db, colName, id));
        if (cached.exists()) {
          existing.add(id);
          return;
        }
      } catch {
        // cache miss — check server below
      }
      uncachedIds.push(id);
    }),
  );

  if (isFirestoreQuotaCooldownActive()) {
    return existing;
  }

  const WAVE = 15;
  for (let i = 0; i < uncachedIds.length; i += WAVE) {
    const slice = uncachedIds.slice(i, i + WAVE);
    const snaps = await Promise.all(
      slice.map((id) =>
        raceTimeout(getDoc(doc(db, colName, id)), 5000, `Timeout cek ${colName}/${id}`).catch(
          (err) => {
            if (isQuotaExceededError(err)) markFirestoreQuotaExceeded();
            return null;
          },
        ),
      ),
    );
    snaps.forEach((snap, idx) => {
      if (snap?.exists()) {
        existing.add(slice[idx]);
      }
    });
  }
  return existing;
}

async function getExistingDocIds(colName: string, user?: User | null): Promise<Set<string>> {
  if (isBundleModeActive() && isBundledCollectionName(colName)) {
    return getBundledDocIds(colName);
  }
  if (isLocalDbOnlyMode()) {
    const docs = await fetchLocalDbCollection<{ doc_id?: string }>(colName);
    return new Set(docs.map((d) => String(d?.doc_id || "")).filter(Boolean));
  }
  try {
    const snap = await raceTimeout(
      getDocs(getScopedQuery(colName, user)),
      12000,
      `Koneksi lambat / timeout saat memuat daftar ID ${colName}.`,
    );
    return new Set(snap.docs.map((d) => d.id));
  } catch (err) {
    const msg = String((err as any)?.message || err || "").toLowerCase();
    const code = String((err as any)?.code || "").toLowerCase();
    const canUseRest =
      !isPermissionDeniedError(err) &&
      (typeof navigator === "undefined" || navigator.onLine !== false) &&
      (code.includes("unavailable") ||
        msg.includes("unavailable") ||
        msg.includes("offline") ||
        msg.includes("network") ||
        msg.includes("timeout") ||
        msg.includes("lambat") ||
        msg.includes("abort"));
    if (canUseRest) {
      try {
        const restDocs = await fetchCollectionViaRest<{ doc_id: string }>(colName, user);
        return new Set(restDocs.map((d) => d.doc_id).filter(Boolean));
      } catch (restErr) {
        err = restErr;
      }
    }
    handleFirestoreError(err, OperationType.LIST, colName);
  }
}

/**
 * Practical & Efficient Full Migration into the 6 normalized collections + access_rules.
 * Executes in 3 referentially safe stages (existsAfter constraints satisfied at every step).
 */
export async function migrateNormalizedDatasetToFirestore(
  user: User | null | undefined,
  dataset: NormalizedDataset,
  accessRules: Record<string, Record<string, boolean>>,
  onStage?: (msg: string) => void,
  options?: { replaceStale?: boolean },
): Promise<{ totalDocs: number; deletedStale?: number }> {
  if (user?.uid && user?.email) {
    await ensureUserBootstrap(user);
  }
  const ownerUid = user?.uid || "public";
  const replaceStale = Boolean(options?.replaceStale);

  onStage?.("Memeriksa dokumen existing di Firestore...");
  const [
    existingEmp,
    existingPartner,
    existingHybrid,
    existingLot,
    existingDr,
    existingLogs,
    existingAccess,
  ] = await Promise.all([
    getExistingDocIds("employees", user),
    getExistingDocIds("partners", user),
    getExistingDocIds("hybrids", user),
    getExistingDocIds("lots", user),
    getExistingDocIds("dr_shipments", user),
    getExistingDocIds("opname_logs", user),
    getExistingDocIds("access_rules", user),
  ]);

  const newEmpIds = new Set(dataset.employees.map((e) => toValidDocId(e.doc_id)));
  const newPartnerIds = new Set(dataset.partners.map((p) => toValidDocId(p.doc_id)));
  const newHybridIds = new Set(dataset.hybrids.map((h) => toValidDocId(h.doc_id)));
  const newLotIds = new Set(dataset.lots.map((l) => toValidDocId(l.doc_id)));
  const newDrIds = new Set(dataset.dr_shipments.map((d) => toValidDocId(d.doc_id)));
  const newLogIds = new Set(dataset.opname_logs.map((l) => toValidDocId(l.doc_id)));
  const newAccessIds = new Set(
    Object.keys(accessRules || {}).map((position) => toValidDocId(position, "ROLE")),
  );

  let deletedStale = 0;
  if (replaceStale) {
    const staleChildOps: Array<{ type: "delete"; colName: string; docId: string }> = [];
    existingLogs.forEach((id) => {
      if (!newLogIds.has(id)) {
        staleChildOps.push({ type: "delete", colName: "opname_logs", docId: id });
      }
    });
    existingDr.forEach((id) => {
      if (!newDrIds.has(id)) {
        staleChildOps.push({ type: "delete", colName: "dr_shipments", docId: id });
      }
    });
    if (staleChildOps.length > 0) {
      onStage?.(`Membersihkan ${staleChildOps.length} dokumen log lama di Firestore...`);
      await commitInChunks(staleChildOps, 50);
      deletedStale += staleChildOps.length;
    }
  }

  let totalDocs = 0;

  // STAGE 1: hybrids, employees, access_rules
  onStage?.("Tahap 1/3: Migrasi hybrids, employees & access_rules...");
  const stage1: Array<{
    type: "create" | "update";
    colName: string;
    docId: string;
    data: Record<string, any>;
  }> = [];

  dataset.hybrids.forEach((h) => {
    const docId = toValidDocId(h.doc_id);
    const skuVal = clampStr(h.sku, 80);
    stage1.push({
      type: existingHybrid.has(docId) ? "update" : "create",
      colName: "hybrids",
      docId,
      data: {
        doc_id: docId,
        hybrid_name: clampStr(String(h.hybrid_name || "").split(SKU_DELIM)[0].trim().toUpperCase(), 100, docId),
        sku: skuVal || null,
        crop_type: toStrictDivision(h.crop_type),
        ownerUid,
      },
    });
  });

  dataset.employees.forEach((e) => {
    const docId = toValidDocId(e.doc_id);
    stage1.push({
      type: existingEmp.has(docId) ? "update" : "create",
      colName: "employees",
      docId,
      data: {
        doc_id: docId,
        username: clampStr(e.username, 80),
        full_name: clampStr(e.full_name, 120, docId),
        position: clampStr(e.position, 100, "Business Solution"),
        role_level: Math.min(5, Math.max(1, Math.round(Number(e.role_level) || 1))),
        upline_id: e.upline_id ? toValidDocId(e.upline_id) : null,
        subordinate_ids: (e.subordinate_ids || []).map((id) => toValidDocId(id)).slice(0, 200),
        access_scope_ids: (e.access_scope_ids || []).map((id) => toValidDocId(id)).slice(0, 200),
        division_group: e.division_group === "All" ? "All" : toStrictDivision(e.division_group),
        province: clampStr(e.province, 80, "-"),
        area: clampStr(e.area, 80, "-"),
        status: e.status === "Nonaktif" ? "Nonaktif" : "Aktif",
        password: clampStr((e as any).password || e._password || "", 80),
        ownerUid,
      },
    });
  });

  Object.entries(accessRules || {}).forEach(([position, perms]) => {
    const docId = toValidDocId(position, "ROLE");
    stage1.push({
      type: existingAccess.has(docId) ? "update" : "create",
      colName: "access_rules",
      docId,
      data: {
        doc_id: docId,
        position: clampStr(position, 100, docId),
        home: !!perms.home,
        partner: !!perms.partner,
        stock: !!perms.stock,
        pog: !!perms.pog,
        overview: !!perms.overview,
        analyze: perms.analyze !== undefined ? !!perms.analyze : true,
        temp: !!perms.temp,
        access: !!perms.access,
        ownerUid,
      },
    });
  });

  await commitInChunks(stage1, 15);
  totalDocs += stage1.length;

  // STAGE 2: partners & lots (up to 1 existsAfter per doc -> max 15 <= 20)
  onStage?.("Tahap 2/3: Migrasi partners & lots...");
  const stage2: typeof stage1 = [];

  dataset.partners.forEach((p) => {
    const docId = toValidDocId(p.doc_id);
    stage2.push({
      type: existingPartner.has(docId) ? "update" : "create",
      colName: "partners",
      docId,
      data: {
        doc_id: docId,
        partner_name: clampStr(p.partner_name, 160, docId),
        category: clampStr(p.category, 40),
        pic_employee_id: p.pic_employee_id ? toValidDocId(p.pic_employee_id) : null,
        pic_name: clampStr(p.pic_name, 120),
        division_group: toStrictDivision(p.division_group),
        province: clampStr(p.province, 80, "-"),
        area: clampStr(p.area, 80, "-"),
        ownerUid,
      },
    });
  });

  dataset.lots.forEach((l) => {
    const docId = toValidDocId(l.doc_id);
    const numDr = Number(l.initial_dr_kg);
    stage2.push({
      type: existingLot.has(docId) ? "update" : "create",
      colName: "lots",
      docId,
      data: {
        doc_id: docId,
        hybrid_id: l.hybrid_id ? toValidDocId(l.hybrid_id) : null,
        shipping_date: clampStr(l.shipping_date, 20),
        exp_date: clampStr(l.exp_date, 20),
        initial_dr_kg: Number.isFinite(numDr) && numDr > 0 ? numDr : 0,
        ownerUid,
      },
    });
  });

  await commitInChunks(stage2, 15);
  totalDocs += stage2.length;

  // STAGE 3: dr_shipments & opname_logs (up to 3 existsAfter per doc -> max 6 per batch <= 20)
  onStage?.("Tahap 3/3: Migrasi dr_shipments & opname_logs...");
  const stage3: typeof stage1 = [];

  dataset.dr_shipments.forEach((dr) => {
    const docId = toValidDocId(dr.doc_id);
    const numQty = Number(dr.shipped_qty_kg);
    stage3.push({
      type: existingDr.has(docId) ? "update" : "create",
      colName: "dr_shipments",
      docId,
      data: {
        doc_id: docId,
        shipping_date: clampStr(dr.shipping_date, 20, "-"),
        partner_id: dr.partner_id ? toValidDocId(dr.partner_id) : null,
        lot_no: toValidDocId(dr.lot_no),
        exp_date: clampStr(dr.exp_date, 20),
        shipped_qty_kg: Number.isFinite(numQty) && numQty > 0 ? numQty : 0,
        ownerUid,
      },
    });
  });

  dataset.opname_logs.forEach((log) => {
    const docId = toValidDocId(log.doc_id);
    const payload: Record<string, any> = {
      doc_id: docId,
      partner_id: log.partner_id ? toValidDocId(log.partner_id) : null,
      lot_no: toValidDocId(log.lot_no),
      checker_id: log.checker_id ? toValidDocId(log.checker_id) : null,
      crop_year: clampStr(log.crop_year, 12, "FY2026"),
      ownerUid,
    };
    let runStock = 0;
    FISCAL_MONTH_COLS.forEach(({ key }) => {
      const c = log[key];
      const cleanCell = c ? sanitizeMonthCell(c, runStock) : null;
      payload[key] = cleanCell;
      if (cleanCell) runStock = cleanCell.stock;
    });

    stage3.push({
      type: existingLogs.has(docId) ? "update" : "create",
      colName: "opname_logs",
      docId,
      data: payload,
    });
  });

  await commitInChunks(stage3, 6);
  totalDocs += stage3.length;

  if (replaceStale) {
    const staleParentOps: Array<{ type: "delete"; colName: string; docId: string }> = [];
    existingLot.forEach((id) => {
      if (!newLotIds.has(id)) staleParentOps.push({ type: "delete", colName: "lots", docId: id });
    });
    existingPartner.forEach((id) => {
      if (!newPartnerIds.has(id)) {
        staleParentOps.push({ type: "delete", colName: "partners", docId: id });
      }
    });
    existingHybrid.forEach((id) => {
      if (!newHybridIds.has(id)) {
        staleParentOps.push({ type: "delete", colName: "hybrids", docId: id });
      }
    });
    existingEmp.forEach((id) => {
      if (!newEmpIds.has(id)) {
        staleParentOps.push({ type: "delete", colName: "employees", docId: id });
      }
    });
    existingAccess.forEach((id) => {
      if (!id.startsWith("SKU_") && !newAccessIds.has(id)) {
        staleParentOps.push({ type: "delete", colName: "access_rules", docId: id });
      }
    });
    if (staleParentOps.length > 0) {
      onStage?.(`Membersihkan ${staleParentOps.length} dokumen master usang di Firestore...`);
      await commitInChunks(staleParentOps, 50);
      deletedStale += staleParentOps.length;
    }
  }

  return { totalDocs, deletedStale };
}

// ============================================================================
// DIRECT FIRESTORE CRUD HELPERS (OPEN ACCESS: WORKS WITH OR WITHOUT SIGN-IN)
// ============================================================================

export async function saveAccessRulesFirestore(
  user: User | null | undefined,
  rules: Record<string, Record<string, boolean>>,
): Promise<void> {
  const ownerUid = user?.uid || "public";
  let existing = new Set<string>();
  try {
    const localAccess = await readColFromLocalCache<{ doc_id: string }>("access_rules", user || null);
    if (localAccess && localAccess.length > 0) {
      existing = new Set(localAccess.map((d) => d.doc_id).filter(Boolean));
    }
  } catch {
    // fallback to server ID list below
  }
  if (existing.size === 0) {
    existing = await getExistingDocIds("access_rules", user);
  }
  const targetDocIds = new Set<string>();
  const ops: Array<{
    type: "create" | "update" | "delete";
    colName: string;
    docId: string;
    data?: Record<string, any>;
  }> = Object.entries(rules).map(([position, perms]) => {
    const docId = toValidDocId(position, "ROLE");
    targetDocIds.add(docId);
    return {
      type: existing.has(docId) ? ("update" as const) : ("create" as const),
      colName: "access_rules",
      docId,
      data: {
        doc_id: docId,
        position: clampStr(position, 100, docId),
        home: !!perms.home,
        partner: !!perms.partner,
        stock: !!perms.stock,
        pog: !!perms.pog,
        overview: !!perms.overview,
        analyze: perms.analyze !== undefined ? !!perms.analyze : true,
        temp: !!perms.temp,
        access: !!perms.access,
        ownerUid,
      },
    };
  });

  existing.forEach((existingDocId) => {
    if (!existingDocId.startsWith("SKU_") && !targetDocIds.has(existingDocId)) {
      ops.push({
        type: "delete",
        colName: "access_rules",
        docId: existingDocId,
      });
    }
  });

  try {
    await commitInChunks(ops, 15, undefined, { suppressPermissionLog: true });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      const deleteOps = ops
        .filter((o) => o.type === "update" || o.type === "delete")
        .map((o) => ({
          type: "delete" as const,
          colName: o.colName,
          docId: o.docId,
        }));
      const createOps = ops
        .filter((o) => o.type === "update" || o.type === "create")
        .map((o) => ({
          type: "create" as const,
          colName: o.colName,
          docId: o.docId,
          data: o.data,
        }));
      if (deleteOps.length > 0) {
        await commitInChunks(deleteOps, 15);
      }
      if (createOps.length > 0) {
        await commitInChunks(createOps, 15);
      }
      return;
    }
    throw err;
  }
}

export async function upsertPartnerFirestore(
  user: User | null | undefined,
  partner: {
    doc_id: string;
    partner_name: string;
    category: string;
    pic_employee_id: string | null;
    pic_name: string;
    division_group: DivisionStrict;
    province: string;
    area: string;
  },
  isCreate: boolean,
): Promise<void> {
  const ownerUid = user?.uid || "public";
  const docId = toValidDocId(partner.doc_id);
  const path = `partners/${docId}`;
  let actualCreate = isCreate;
  try {
    const existingSnap = await raceTimeout(
      fsDocExistsAndData("partners", docId),
      8000,
      "Koneksi lambat / timeout saat memeriksa data partner.",
    );
    actualCreate = !existingSnap.exists();
    if (actualCreate) {
      await raceTimeout(
        fsSetDoc("partners", docId, {
          doc_id: docId,
          partner_name: clampStr(partner.partner_name, 160, docId),
          category: clampStr(partner.category, 40),
          pic_employee_id: partner.pic_employee_id ? toValidDocId(partner.pic_employee_id) : null,
          pic_name: clampStr(partner.pic_name, 120),
          division_group: toStrictDivision(partner.division_group),
          province: clampStr(partner.province, 80, "-"),
          area: clampStr(partner.area, 80, "-"),
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        12000,
        "Koneksi lambat / timeout saat menyimpan data partner.",
      );
    } else {
      await raceTimeout(
        fsUpdateDoc("partners", docId, {
          partner_name: clampStr(partner.partner_name, 160, docId),
          category: clampStr(partner.category, 40),
          pic_employee_id: partner.pic_employee_id ? toValidDocId(partner.pic_employee_id) : null,
          pic_name: clampStr(partner.pic_name, 120),
          division_group: toStrictDivision(partner.division_group),
          province: clampStr(partner.province, 80, "-"),
          area: clampStr(partner.area, 80, "-"),
          updatedAt: serverTimestamp(),
        }),
        12000,
        "Koneksi lambat / timeout saat memperbarui data partner.",
      );
    }
  } catch (err) {
    handleFirestoreError(err, actualCreate ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deletePartnerFirestore(docId: string): Promise<void> {
  const cleanId = toValidDocId(docId);
  const path = `partners/${cleanId}`;
  try {
    await raceTimeout(
      fsDeleteDoc("partners", cleanId),
      12000,
      "Koneksi lambat / timeout saat menghapus data partner.",
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertEmployeeFirestore(
  user: User | null | undefined,
  emp: EmployeeFsDoc,
  isCreate: boolean,
): Promise<void> {
  const ownerUid = user?.uid || "public";
  const docId = toValidDocId(emp.doc_id);
  const path = `employees/${docId}`;
  const baseFields = {
    username: clampStr(emp.username, 80),
    full_name: clampStr(emp.full_name, 120, docId),
    position: clampStr(emp.position, 100, "Business Solution"),
    role_level: Math.min(5, Math.max(1, Math.round(Number(emp.role_level) || 1))),
    upline_id: emp.upline_id ? toValidDocId(emp.upline_id) : null,
    subordinate_ids: (emp.subordinate_ids || []).map((id) => toValidDocId(id)).slice(0, 200),
    access_scope_ids: (emp.access_scope_ids || []).map((id) => toValidDocId(id)).slice(0, 200),
    division_group: emp.division_group === "All" ? "All" : toStrictDivision(emp.division_group),
    province: clampStr(emp.province, 80, "-"),
    area: clampStr(emp.area, 80, "-"),
    status: emp.status === "Nonaktif" ? "Nonaktif" : "Aktif",
    ...(emp.password !== undefined || emp._password !== undefined
      ? { password: clampStr(emp.password || emp._password || "", 80) }
      : {}),
  };

  let actualCreate = isCreate;
  try {
    const existingSnap = await raceTimeout(
      fsDocExistsAndData("employees", docId),
      8000,
      "Koneksi lambat / timeout saat memeriksa data karyawan.",
    );
    actualCreate = !existingSnap.exists();
    if (actualCreate) {
      await raceTimeout(
        fsSetDoc("employees", docId, {
          doc_id: docId,
          ...baseFields,
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        12000,
        "Koneksi lambat / timeout saat menyimpan data karyawan.",
      );
    } else {
      await raceTimeout(
        fsUpdateDoc("employees", docId, {
          ...baseFields,
          updatedAt: serverTimestamp(),
        }),
        12000,
        "Koneksi lambat / timeout saat memperbarui data karyawan.",
      );
    }
  } catch (err) {
    handleFirestoreError(err, actualCreate ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteEmployeeFirestore(docId: string): Promise<void> {
  const cleanId = toValidDocId(docId);
  const path = `employees/${cleanId}`;
  try {
    await raceTimeout(
      fsDeleteDoc("employees", cleanId),
      12000,
      "Koneksi lambat / timeout saat menghapus data karyawan.",
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Save DR Spreadsheet upload directly to Firestore (hybrids -> partners & lots -> dr_shipments).
 */
export async function saveUploadedDrToFirestore(
  user: User | null | undefined,
  parsedRows: Array<{
    channel: string;
    lot: string;
    sku?: string;
    qty: number;
    drDate: string;
    expired: string;
    hybrid: string;
    crops: DivisionStrict;
  }>,
  currentDataset: NormalizedDataset,
): Promise<{ uploadedCount: number; createdPartners: number }> {
  const ownerUid = user?.uid || "public";
  const existingPartnersByClean = new Map<string, PartnerFsDoc>();
  const existingPartnerIds = new Set<string>();
  stripLocalOnlyDocs(currentDataset.partners).forEach((p) => {
    existingPartnersByClean.set(cleanForMatch(p.partner_name), p);
    existingPartnerIds.add(toValidDocId(p.doc_id));
  });

  const existingHybridsByClean = new Map<string, HybridFsDoc>();
  const existingHybridIds = new Set<string>();
  stripLocalOnlyDocs(currentDataset.hybrids).forEach((h) => {
    existingHybridsByClean.set(cleanForMatch(h.hybrid_name), h);
    existingHybridIds.add(toValidDocId(h.doc_id));
  });

  const existingLotsById = new Map<string, LotFsDoc>();
  const existingLotsByClean = new Map<string, LotFsDoc>();
  stripLocalOnlyDocs(currentDataset.lots).forEach((l) => {
    const id = toValidDocId(l.doc_id);
    existingLotsById.set(id, l);
    const cl = cleanForMatch(id);
    if (cl) existingLotsByClean.set(cl, l);
  });

  const existingDrIds = new Set(
    stripLocalOnlyDocs(currentDataset.dr_shipments).map((d) => toValidDocId(d.doc_id)),
  );

  let createdPartners = 0;

  const hybridOps: any[] = [];
  const partnerOps: any[] = [];
  const lotOps: any[] = [];
  const drOps: any[] = [];

  const createdHybridKeys = new Set<string>();
  const createdPartnerKeys = new Set<string>();
  const lotDelta = new Map<
    string,
    {
      exists: boolean;
      addKg: number;
      hybridId: string | null;
      shippingDate: string;
      expDate: string;
      sku: string;
    }
  >();

  for (const row of parsedRows) {
    const rawLotNo = toValidDocId(String(row.lot || "").toUpperCase(), "");
    if (!rawLotNo) continue;
    const rowSku = clampStr(row.sku, 80);

    // 1. Ensure Hybrid
    const hybName = clampStr(String(row.hybrid || "UNKNOWN").toUpperCase(), 100, "UNKNOWN");
    const hybKey = cleanForMatch(hybName);
    let hybDoc = existingHybridsByClean.get(hybKey);
    if (!hybDoc && !createdHybridKeys.has(hybKey)) {
      let hybId = generateUniqueFsId("HYB");
      while (existingHybridIds.has(hybId)) {
        hybId = generateUniqueFsId("HYB");
      }
      existingHybridIds.add(hybId);
      hybDoc = {
        doc_id: hybId,
        hybrid_name: hybName,
        ...(rowSku ? { sku: rowSku } : {}),
        crop_type: toStrictDivision(row.crops),
      };
      existingHybridsByClean.set(hybKey, hybDoc);
      createdHybridKeys.add(hybKey);
      hybridOps.push({
        type: "create",
        colName: "hybrids",
        docId: hybId,
        data: {
          doc_id: hybId,
          hybrid_name: hybName,
          sku: rowSku || null,
          crop_type: hybDoc.crop_type,
          ownerUid,
        },
      });
    }

    // 2. Ensure Partner
    const pName = clampStr(row.channel, 160);
    const pKey = cleanForMatch(pName);
    let pDoc = existingPartnersByClean.get(pKey);
    if (!pDoc && pKey && !createdPartnerKeys.has(pKey)) {
      let prtId = generateUniqueFsId("PRT");
      while (existingPartnerIds.has(prtId)) {
        prtId = generateUniqueFsId("PRT");
      }
      existingPartnerIds.add(prtId);
      pDoc = {
        doc_id: prtId,
        partner_name: pName,
        category: getValidCategory("Distributor", undefined, pName),
        pic_employee_id: null,
        pic_name: "",
        division_group: toStrictDivision(row.crops),
        province: "-",
        area: "-",
      };
      existingPartnersByClean.set(pKey, pDoc);
      createdPartnerKeys.add(pKey);
      createdPartners++;
      partnerOps.push({
        type: "create",
        colName: "partners",
        docId: prtId,
        data: {
          doc_id: prtId,
          partner_name: pDoc.partner_name,
          category: pDoc.category,
          pic_employee_id: null,
          pic_name: "",
          division_group: pDoc.division_group,
          province: "-",
          area: "-",
          ownerUid,
        },
      });
    }

    // 3. Aggregate Lot delta atomically per lotNo
    const shippingDate = clampStr(toIsoDateStr(row.drDate), 20, "-");
    const expDate = clampStr(toIsoDateStr(row.expired || extractExpFromLot(row.lot)), 20);
    const rawQty = Number(row.qty);
    const qtyKg = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 0;

    const cleanLotKey = cleanForMatch(rawLotNo);
    const existingLot = existingLotsById.get(rawLotNo) || existingLotsByClean.get(cleanLotKey);
    const lotNo = existingLot ? toValidDocId(existingLot.doc_id) : rawLotNo;
    const effectiveSku = rowSku || existingLot?.sku || hybDoc?.sku || "";

    const prevLotPending = lotDelta.get(lotNo);
    if (prevLotPending) {
      prevLotPending.addKg += qtyKg;
      if (!prevLotPending.sku && effectiveSku) prevLotPending.sku = effectiveSku;
    } else {
      lotDelta.set(lotNo, {
        exists: Boolean(existingLot),
        addKg: qtyKg,
        hybridId: existingLot?.hybrid_id || (hybDoc ? hybDoc.doc_id : null),
        shippingDate: existingLot?.shipping_date || shippingDate,
        expDate: existingLot?.exp_date || expDate,
        sku: clampStr(effectiveSku, 80),
      });
    }

    // 4. Create DR Shipment
    let drId = generateUniqueFsId("DR");
    while (existingDrIds.has(drId)) {
      drId = generateUniqueFsId("DR");
    }
    existingDrIds.add(drId);
    drOps.push({
      type: "create",
      colName: "dr_shipments",
      docId: drId,
      data: {
        doc_id: drId,
        shipping_date: shippingDate,
        partner_id: pDoc ? pDoc.doc_id : null,
        lot_no: lotNo,
        sku: effectiveSku || null,
        exp_date: expDate,
        shipped_qty_kg: qtyKg,
        ownerUid,
      },
    });
  }

  const missingLotIds: string[] = [];
  lotDelta.forEach((info, lotNo) => {
    if (!info.exists) missingLotIds.push(lotNo);
  });
  const serverExistingLotIds = await resolveServerExistingDocIds("lots", missingLotIds);

  lotDelta.forEach((info, lotNo) => {
    const actuallyExists = info.exists || serverExistingLotIds.has(lotNo);
    if (!actuallyExists) {
      lotOps.push({
        type: "create",
        colName: "lots",
        docId: lotNo,
        data: {
          doc_id: lotNo,
          hybrid_id: info.hybridId,
          sku: info.sku || null,
          shipping_date: info.shippingDate,
          exp_date: info.expDate,
          initial_dr_kg: info.addKg,
          ownerUid,
        },
      });
    } else {
      lotOps.push({
        type: "update",
        colName: "lots",
        docId: lotNo,
        data: {
          ...(info.hybridId ? { hybrid_id: info.hybridId } : {}),
          ...(info.sku ? { sku: info.sku } : {}),
          ...(info.shippingDate ? { shipping_date: info.shippingDate } : {}),
          ...(info.expDate ? { exp_date: info.expDate } : {}),
          initial_dr_kg: increment(info.addKg),
        },
      });
    }
  });

  if (hybridOps.length > 0) await commitInChunks(hybridOps, 15);
  if (partnerOps.length > 0 || lotOps.length > 0) await commitInChunks([...partnerOps, ...lotOps], 15);
  if (drOps.length > 0) await commitInChunks(drOps, 8);

  return { uploadedCount: drOps.length, createdPartners };
}

/**
 * Persist HomeTab batch opname submission into Firestore (hybrids/lots if new + opname_logs).
 */
export async function saveBatchActivityToFirestore(
  user: User | null | undefined,
  params: {
    kioskName: string;
    checkerName: string;
    items: any[];
    currentDataset: NormalizedDataset;
  },
): Promise<void> {
  const { kioskName, checkerName, items, currentDataset } = params;
  const ownerUid = user?.uid || "public";

  const checker = currentDataset.employees.find(
    (e) =>
      cleanForMatch(e.full_name) === cleanForMatch(checkerName) ||
      cleanForMatch(e.username) === cleanForMatch(checkerName),
  );
  const cleanKiosk = cleanForMatch(kioskName);
  const rawKioskLower = String(kioskName || "").trim().toLowerCase();
  const explicitPartnerId = items
    .map((it) => (it?.partner_id ? String(it.partner_id) : ""))
    .find(Boolean);
  const partner =
    (explicitPartnerId
      ? currentDataset.partners.find((p) => p.doc_id === explicitPartnerId)
      : undefined) ||
    currentDataset.partners.find(
      (p) =>
        String(p.partner_name || "").trim().toLowerCase() === rawKioskLower &&
        (!checker || p.pic_employee_id === checker.doc_id),
    ) ||
    (checker
      ? currentDataset.partners.find(
          (p) =>
            cleanForMatch(p.partner_name) === cleanKiosk &&
            p.pic_employee_id === checker.doc_id,
        )
      : undefined) ||
    currentDataset.partners.find(
      (p) =>
        cleanForMatch(p.partner_name) === cleanKiosk &&
        cleanForMatch(p.pic_name) === cleanForMatch(checkerName),
    ) ||
    currentDataset.partners.find((p) => cleanForMatch(p.partner_name) === cleanKiosk);

  const realHybrids = currentDataset.hybrids.filter((h: any) => !h?._localOnly);
  const realLots = currentDataset.lots.filter((l: any) => !l?._localOnly);
  const realLogs = currentDataset.opname_logs.filter((l: any) => !l?._localOnly);

  const existingHybrids = new Map(
    realHybrids.map((h) => [cleanForMatch(h.hybrid_name), h]),
  );
  const existingHybridIds = new Set(realHybrids.map((h) => toValidDocId(h.doc_id)));
  const existingLots = new Set(realLots.map((l) => toValidDocId(l.doc_id)));
  const existingLogsMap = new Map(
    realLogs.map((l) => [toValidDocId(l.doc_id), l]),
  );
  const existingLogByTuple = new Map<string, OpnameLogFsDoc>();
  realLogs.forEach((l) => {
    const tKey = `${l.partner_id ? toValidDocId(l.partner_id) : "NO_PRT"}__${toValidDocId(l.lot_no)}__${clampStr(l.crop_year || "FY2026", 12, "FY2026")}`;
    if (!existingLogByTuple.has(tKey)) {
      existingLogByTuple.set(tKey, l);
    }
  });

  // Verify existence using local IndexedDB cache first to avoid wasting daily read quota
  let detectedQuotaExceeded = false;
  const checkLiveDoc = async (colName: string, docId: string) => {
    if (isBundleModeActive() && isBundledCollectionName(colName)) {
      const bundledItem = getBundledItem(colName, docId);
      return bundledItem
        ? { exists: () => true, data: () => bundledItem }
        : { exists: () => false, data: () => undefined };
    }
    if (isLocalDbOnlyMode()) {
      const localDoc = await fetchLocalDbDoc<Record<string, any>>(colName, docId);
      return localDoc
        ? { exists: () => true, data: () => localDoc }
        : { exists: () => false, data: () => undefined };
    }
    const localDoc = await readCachedDoc(colName, docId);
    if (localDoc) {
      return { exists: () => true, data: () => localDoc };
    }
    const ref = doc(db, colName, docId);
    try {
      return await getDocFromCache(ref);
    } catch {
      if (isFirestoreQuotaCooldownActive()) {
        detectedQuotaExceeded = true;
        return null;
      }
      try {
        return await raceTimeout(getDoc(ref), 4500, `Timeout live doc check (${colName}/${docId})`);
      } catch (err) {
        if (isQuotaExceededError(err)) {
          detectedQuotaExceeded = true;
          markFirestoreQuotaExceeded();
        }
        return null;
      }
    }
  };

  let verifiedPartnerId: string | null = partner ? toValidDocId(partner.doc_id, "") || null : null;
  let verifiedCheckerId: string | null = checker ? toValidDocId(checker.doc_id, "") || null : null;

  const [partnerSnap, checkerSnap] = await Promise.all([
    verifiedPartnerId ? checkLiveDoc("partners", verifiedPartnerId) : Promise.resolve(null),
    verifiedCheckerId ? checkLiveDoc("employees", verifiedCheckerId) : Promise.resolve(null),
  ]);
  if (verifiedPartnerId && partnerSnap && !partnerSnap.exists()) {
    verifiedPartnerId = null;
  }
  if (verifiedCheckerId && checkerSnap && !checkerSnap.exists()) {
    verifiedCheckerId = null;
  }

  const prtPart = verifiedPartnerId || toValidDocId(kioskName, "NO_PRT");
  const chkPart = verifiedCheckerId || toValidDocId(checkerName, "NO_CHK");

  const distinctLots = Array.from(
    new Set(
      items
        .map((it) => toValidDocId(String(it?.lot || "").toUpperCase(), ""))
        .filter(Boolean),
    ),
  );
  const explicitItemDocIds = items
    .map((it) => (it?.doc_id ? toValidDocId(String(it.doc_id), "") : ""))
    .filter(Boolean);
  const tupleMatchedLogIds = distinctLots
    .map((lotNo) =>
      existingLogByTuple.get(`${verifiedPartnerId || "NO_PRT"}__${lotNo}__FY2026`)?.doc_id || "",
    )
    .map((id) => toValidDocId(id, ""))
    .filter(Boolean);
  const candidateLogIds = Array.from(
    new Set([
      ...distinctLots.flatMap((lotNo) => [
        toValidDocId(`${prtPart}_${lotNo}_${chkPart}_FY2026`),
        toValidDocId(`${prtPart}_${lotNo}_FY2026`),
      ]),
      ...explicitItemDocIds,
      ...tupleMatchedLogIds,
    ]),
  );

  const [lotSnaps, logSnaps] = await Promise.all([
    Promise.all(distinctLots.map(async (lotNo) => [lotNo, await checkLiveDoc("lots", lotNo)] as const)),
    Promise.all(candidateLogIds.map(async (id) => [id, await checkLiveDoc("opname_logs", id)] as const)),
  ]);

  const rawExistingLogsMap = new Map<string, Record<string, any>>();
  const deletedLogIds = new Set<string>();
  lotSnaps.forEach(([lotNo, snap]) => {
    if (snap) {
      if (snap.exists()) existingLots.add(lotNo);
      else existingLots.delete(lotNo);
    }
  });
  logSnaps.forEach(([id, snap]) => {
    if (snap) {
      if (snap.exists()) {
        const rawData = (snap.data() as Record<string, any>) || {};
        rawExistingLogsMap.set(id, rawData);
        existingLogsMap.set(id, { doc_id: id, ...rawData } as OpnameLogFsDoc);
        deletedLogIds.delete(id);
      } else {
        rawExistingLogsMap.delete(id);
        existingLogsMap.delete(id);
        deletedLogIds.add(id);
      }
    }
  });

  const stage1Hybrids: any[] = [];
  const stage2Lots: any[] = [];
  const stage3Logs: any[] = [];
  const verifiedHybridIds = new Set<string>();

  for (const item of items) {
    const lotNo = toValidDocId(String(item.lot || "").toUpperCase(), "");
    if (!lotNo) continue;

    // Ensure Hybrid (infer MADU 59 / Fresh Corn for PL52B/PJ52B lots if blank)
    const lotUpper = String(item.lot || "").trim().toUpperCase();
    const rawHybrid = String(item.hybrid || "").trim();
    const inferredHybrid =
      rawHybrid && rawHybrid.toLowerCase() !== "unknown"
        ? rawHybrid
        : lotUpper.startsWith("PL52B") || lotUpper.startsWith("PJ52B")
          ? "MADU 59"
          : "UNKNOWN";
    const hybName = clampStr(inferredHybrid.toUpperCase(), 100, "UNKNOWN");
    const hybClean = cleanForMatch(hybName);
    let hyb = existingHybrids.get(hybClean);
    if (hyb && !verifiedHybridIds.has(hyb.doc_id)) {
      const hybSnap = await checkLiveDoc("hybrids", toValidDocId(hyb.doc_id));
      if (hybSnap && !hybSnap.exists()) {
        hyb = undefined;
      } else if (hybSnap?.exists()) {
        verifiedHybridIds.add(hyb.doc_id);
      }
    }
    if (!hyb) {
      let hybId = generateUniqueFsId("HYB");
      while (existingHybridIds.has(hybId)) {
        hybId = generateUniqueFsId("HYB");
      }
      existingHybridIds.add(hybId);
      verifiedHybridIds.add(hybId);
      const itemSkuForHyb = clampStr(item.sku, 80);
      hyb = {
        doc_id: hybId,
        hybrid_name: hybName,
        ...(itemSkuForHyb ? { sku: itemSkuForHyb } : {}),
        crop_type: toStrictDivision(item.crops),
      };
      existingHybrids.set(hybClean, hyb);
      stage1Hybrids.push({
        type: "create",
        colName: "hybrids",
        docId: hybId,
        data: { ...hyb, sku: itemSkuForHyb || null, ownerUid },
      });
    }

    // Ensure Lot
    if (!existingLots.has(lotNo)) {
      existingLots.add(lotNo);
      stage2Lots.push({
        type: "create",
        colName: "lots",
        docId: lotNo,
        data: {
          doc_id: lotNo,
          hybrid_id: hyb.doc_id,
          shipping_date: clampStr(toIsoDateStr(item.drDate), 20),
          exp_date: clampStr(toIsoDateStr(item.expired || extractExpFromLot(item.lot)), 20),
          initial_dr_kg: 0,
          ownerUid,
        },
      });
    }

    // Compute Fiscal Apr->Mar monthly cells from item month values
    const explicitItemDocId = item?.doc_id ? toValidDocId(String(item.doc_id), "") : "";
    const preferredLogId = toValidDocId(`${prtPart}_${lotNo}_${chkPart}_FY2026`);
    const legacyLogId = toValidDocId(`${prtPart}_${lotNo}_FY2026`);
    const tupleLogRaw = existingLogByTuple.get(`${verifiedPartnerId || "NO_PRT"}__${lotNo}__FY2026`);
    const tupleLog =
      tupleLogRaw && !deletedLogIds.has(toValidDocId(tupleLogRaw.doc_id)) ? tupleLogRaw : undefined;
    const matchedLog =
      (explicitItemDocId ? existingLogsMap.get(explicitItemDocId) : undefined) ||
      existingLogsMap.get(preferredLogId) ||
      existingLogsMap.get(legacyLogId) ||
      (tupleLog ? existingLogsMap.get(toValidDocId(tupleLog.doc_id)) || tupleLog : undefined);
    const logId = matchedLog ? toValidDocId(matchedLog.doc_id) : preferredLogId;
    const existingLog = matchedLog;

    const monthPayload: Record<string, MonthlyOpnameCell | null> = {};
    let prev: number | null = null;
    FISCAL_MONTH_COLS.forEach(({ key }) => {
      const isEditedMonth = Boolean(item[`edited_${key}`]);
      const rawVal = Number(item[key]);
      const val = Number.isFinite(rawVal) ? rawVal : 0;
      const prevCell = existingLog?.[key];
      const hasVal =
        item[key] !== undefined &&
        item[key] !== null &&
        String(item[key]).trim() !== "" &&
        (val > 0 || isEditedMonth);

      if (hasVal || prevCell) {
        const updSource =
          item[`upd_${key}`] !== undefined && String(item[`upd_${key}`]).trim() !== ""
            ? item[`upd_${key}`]
            : prevCell?.updated_by;

        const prevStockNum = prev ?? 0;

        if (!isEditedMonth && prevCell) {
          const preservedCell = sanitizeMonthCell(prevCell, prevStockNum) || {
            stock: 0,
            updated_by: normalizeOpnameUpdatedBy(updSource),
          };
          monthPayload[key] = preservedCell;
          prev = preservedCell.stock;
          return;
        }

        const prevCellEnding = prevCell ? computeCellEndingStock(prevCell, prevStockNum) : 0;
        const qty = hasVal ? Math.max(0, val) : Math.max(0, prevCellEnding);
        const clampedQty = Number(Math.max(0, Math.min(100000000, qty)).toFixed(4));
        const nextCell: MonthlyOpnameCell = {
          stock: clampedQty,
          updated_by: normalizeOpnameUpdatedBy(updSource),
        };
        monthPayload[key] = nextCell;
        prev = nextCell.stock;
      } else if (!existingLog || (key in existingLog && (existingLog as any)[key] !== null)) {
        monthPayload[key] = null;
      }
    });

    const rawExisting = rawExistingLogsMap.get(logId);
    const needsSkuFix =
      rawExisting &&
      "sku" in rawExisting &&
      rawExisting.sku !== null &&
      (typeof rawExisting.sku !== "string" || rawExisting.sku.length > 80);
    const finalPartnerId =
      verifiedPartnerId ||
      (existingLog?.partner_id ? toValidDocId(existingLog.partner_id, "") || null : null);
    const finalCheckerId =
      existingLog?.checker_id
        ? toValidDocId(existingLog.checker_id, "") || null
        : verifiedCheckerId;

    const resolvedSkuVal = needsSkuFix
      ? clampStr(String(rawExisting?.sku ?? ""), 80) || null
      : clampStr(String(existingLog?.sku ?? rawExisting?.sku ?? ""), 80) || null;

    const fullCleanData: Record<string, any> = {
      doc_id: logId,
      partner_id: finalPartnerId,
      lot_no: lotNo,
      sku: resolvedSkuVal,
      checker_id: finalCheckerId,
      crop_year: "FY2026",
      ownerUid,
    };
    FISCAL_MONTH_COLS.forEach(({ key }) => {
      fullCleanData[key] = monthPayload[key] ?? null;
    });

    if (existingLog) {
      const updateData: Record<string, any> = {
        partner_id: finalPartnerId,
        lot_no: lotNo,
        sku: resolvedSkuVal,
        checker_id: finalCheckerId,
        crop_year: "FY2026",
      };
      FISCAL_MONTH_COLS.forEach(({ key }) => {
        const val = monthPayload[key] ?? null;
        if (rawExisting && key in rawExisting) {
          const prevStr = JSON.stringify(rawExisting[key] ?? null);
          const nextStr = JSON.stringify(val);
          if (prevStr === nextStr) {
            return;
          }
        }
        if (val !== null || !rawExisting || key in rawExisting) {
          updateData[key] = val;
        }
      });
      stage3Logs.push({
        type: "update",
        colName: "opname_logs",
        docId: logId,
        data: updateData,
        fullCleanData,
      });
    } else {
      stage3Logs.push({
        type: "create",
        colName: "opname_logs",
        docId: logId,
        data: fullCleanData,
        fullCleanData,
      });
    }
  }

  const attachStagePermDiag = (
    err: any,
    stageOps: Array<{ type: string; colName: string; docId: string; data?: Record<string, any> }>,
    stageLabel: string,
  ) => {
    if (!isPermissionDeniedError(err) || !err || typeof err !== "object") return;
    const msg = String(err?.message || "");
    const failingOp = stageOps.find((o) => msg.includes(o.docId)) || stageOps[0];
    const targetPath = failingOp ? `${failingOp.colName}/${failingOp.docId}` : stageLabel;
    const opType = failingOp?.type || "write";
    err.diagnosticMessage = `Operasi ${opType.toUpperCase()} ${targetPath} ditolak oleh Rules di Firebase Console (${firebaseConfig.projectId}). Klik Lihat Rules / Copy Rules → Buka Console Rules → Paste & Publish Rules terbaru di sana.`;
    err.diagnosticDetail = `path=${targetPath}; op=${opType}; auth=${user?.uid || "none"}; project=${firebaseConfig.projectId}`;
  };

  if (stage1Hybrids.length > 0) {
    try {
      await commitInChunks(stage1Hybrids, 15, (op) => `op=${op.type}; auth=${user?.uid || "none"}`);
    } catch (err: any) {
      attachStagePermDiag(err, stage1Hybrids, "hybrids");
      throw err;
    }
  }
  if (stage2Lots.length > 0) {
    try {
      await commitInChunks(stage2Lots, 15, (op) => `op=${op.type}; auth=${user?.uid || "none"}`);
    } catch (err: any) {
      attachStagePermDiag(err, stage2Lots, "lots");
      throw err;
    }
  }
  if (stage3Logs.length > 0) {
    const ALLOWED_KEYS = new Set([
      "doc_id",
      "partner_id",
      "lot_no",
      "sku",
      "checker_id",
      "crop_year",
      "ownerUid",
      "createdAt",
      "updatedAt",
      ...FISCAL_MONTH_COLS.map((c) => c.key),
    ]);
    const REQUIRED_KEYS = ["doc_id", "lot_no", "crop_year", "ownerUid", "createdAt", "updatedAt"];

    const inspectRawDoc = (docId: string, rawDoc?: Record<string, any>) => {
      if (!rawDoc) return null;
      const missing = REQUIRED_KEYS.filter((k) => !(k in rawDoc));
      const extra = Object.keys(rawDoc).filter((k) => !ALLOWED_KEYS.has(k));
      const validCreatedAt =
        rawDoc.createdAt instanceof Timestamp ||
        (typeof rawDoc.createdAt?.seconds === "number" &&
          typeof rawDoc.createdAt?.nanoseconds === "number");
      const validOwner =
        typeof rawDoc.ownerUid === "string" && /^[a-zA-Z0-9_\-]{1,128}$/.test(rawDoc.ownerUid);
      const validDocIdField = typeof rawDoc.doc_id === "string" && rawDoc.doc_id === docId;
      const hasDefect =
        missing.length > 0 || extra.length > 0 || !validCreatedAt || !validOwner || !validDocIdField;
      return { missing, extra, validCreatedAt, validOwner, validDocIdField, hasDefect };
    };

    const sanitizeCellStrictLegacy = (cell: any, prevStock = 0): MonthlyOpnameCell | null => {
      return sanitizeMonthCell(cell, prevStock);
    };

    const buildLegacyCompatData = (
      baseData: Record<string, any>,
      includeNullMonths: boolean,
      rawDoc?: Record<string, any>,
    ): Record<string, any> => {
      const out: Record<string, any> = {
        doc_id: baseData.doc_id,
        partner_id: baseData.partner_id ?? null,
        lot_no: baseData.lot_no,
        sku: baseData.sku ?? null,
        checker_id: baseData.checker_id ?? null,
        crop_year: baseData.crop_year || "FY2026",
        ownerUid: baseData.ownerUid || ownerUid,
      };
      let runStock = 0;
      FISCAL_MONTH_COLS.forEach(({ key }) => {
        const cleanCell = sanitizeCellStrictLegacy(baseData[key], runStock);
        if (cleanCell !== null) {
          out[key] = cleanCell;
          runStock = cleanCell.stock;
        } else if (includeNullMonths || (rawDoc && key in rawDoc)) {
          out[key] = null;
        }
      });
      return out;
    };

    const recreateOpnameDocCleanly = async (op: (typeof stage3Logs)[number]) => {
      const baseFull = op.fullCleanData || op.data || {};
      if (isBundleModeActive()) {
        await commitInChunks(
          [{ type: "create", colName: "opname_logs", docId: op.docId, data: baseFull }],
          5,
        );
        return;
      }
      const fullPayload: Record<string, any> = {
        ...baseFull,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (isLocalDbOnlyMode()) {
        await mutateLocalDb([
          { type: "delete", colName: "opname_logs", docId: op.docId },
          { type: "set", colName: "opname_logs", docId: op.docId, data: fullPayload },
        ]);
        return;
      }
      const docRef = doc(db, "opname_logs", op.docId);
      await raceTimeout(deleteDoc(docRef), 12000, "Timeout saat menghapus dokumen opname lama.");
      try {
        await raceTimeout(setDoc(docRef, fullPayload), 12000, "Timeout saat membuat ulang dokumen opname.");
      } catch (firstErr) {
        const strictAllMonths = {
          ...buildLegacyCompatData(baseFull, true),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        try {
          await raceTimeout(setDoc(docRef, strictAllMonths), 12000, "Timeout saat membuat ulang dokumen opname.");
        } catch {
          const strictNonNullOnly = {
            ...buildLegacyCompatData(baseFull, false),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await raceTimeout(
            setDoc(docRef, strictNonNullOnly),
            12000,
            "Timeout saat membuat ulang dokumen opname.",
          ).catch(() => {
            throw firstErr;
          });
        }
      }
    };

    const remainingStage3Logs: typeof stage3Logs = [];
    for (const op of stage3Logs) {
      const rawDoc = op.type === "update" ? rawExistingLogsMap.get(op.docId) : undefined;
      const inspection = rawDoc ? inspectRawDoc(op.docId, rawDoc) : null;
      if (op.type === "update" && rawDoc && inspection?.hasDefect) {
        try {
          await recreateOpnameDocCleanly(op);
          continue;
        } catch (repairErr: any) {
          try {
            handleFirestoreError(
              repairErr,
              OperationType.UPDATE,
              `opname_logs/${op.docId}`,
            );
          } catch (wrappedErr: any) {
            if (isPermissionDeniedError(wrappedErr) && wrappedErr && typeof wrappedErr === "object") {
              wrappedErr.diagnosticMessage = `Perbaikan dokumen opname_logs/${op.docId} ditolak oleh Rules di Firebase Console (${firebaseConfig.projectId}). Klik Lihat Rules / Copy Rules → Buka Console Rules → Paste & Publish Rules terbaru di sana.`;
              wrappedErr.diagnosticDetail = `path=opname_logs/${op.docId}; op=repair-recreate; auth=${user?.uid || "none"}; docOwner=${String(rawDoc?.ownerUid ?? "unknown")}`;
            }
            throw wrappedErr;
          }
        }
      }
      remainingStage3Logs.push(op);
    }

    if (remainingStage3Logs.length > 0) {
      const buildDiagContext = (op: (typeof stage3Logs)[number]) => {
        const rawDoc = rawExistingLogsMap.get(op.docId);
        const changedKeys = Object.keys(op.data || {}).join(",");
        const stocks = FISCAL_MONTH_COLS
          .map(({ key }) => op.data?.[key]?.stock)
          .filter((v): v is number => typeof v === "number");
        const minStock = stocks.length > 0 ? Math.min(...stocks) : "none";
        if (!rawDoc) {
          return `op=${op.type}; changed=[${changedKeys}]; minStock=${minStock}; rawDoc=none`;
        }
        const rawHasLegacyFields = FISCAL_MONTH_COLS.some(
          ({ key }) =>
            rawDoc?.[key] &&
            typeof rawDoc[key] === "object" &&
            ("in" in rawDoc[key] || "idle" in rawDoc[key] || "pog" in rawDoc[key] || "weeks" in rawDoc[key]),
        );
        const insp = inspectRawDoc(op.docId, rawDoc);
        return `op=${op.type}; docOwner=${String(rawDoc.ownerUid)}; auth=${user?.uid || "none"}; createdAtOk=${insp?.validCreatedAt}; docIdOk=${insp?.validDocIdField}; extra=${insp?.extra.join(",") || "none"}; rawHasLegacy=${rawHasLegacyFields}; changed=[${changedKeys}]; minStock=${minStock}`;
      };

      try {
        await commitInChunks(remainingStage3Logs, 6, buildDiagContext, {
          suppressPermissionLog: true,
        });
      } catch (err: any) {
        if (isPermissionDeniedError(err)) {
          // Recovery Step 1: Strict legacy-compatible update (strip weeks & clamp idle>=0 on active/existing months)
          try {
            const compatNonNullOps = remainingStage3Logs.map((op) => ({
              ...op,
              data: buildLegacyCompatData(
                op.fullCleanData || op.data || {},
                false,
                rawExistingLogsMap.get(op.docId),
              ),
            }));
            await commitInChunks(compatNonNullOps, 6, buildDiagContext, {
              suppressPermissionLog: true,
            });
            return;
          } catch (step1Err: any) {
            err = step1Err;
          }

          // Recovery Step 2: Strict legacy-compatible update with all 12 months populated (apr..mar)
          try {
            const compatAllMonthsOps = remainingStage3Logs.map((op) => ({
              ...op,
              data: buildLegacyCompatData(op.fullCleanData || op.data || {}, true),
            }));
            await commitInChunks(compatAllMonthsOps, 6, buildDiagContext, {
              suppressPermissionLog: true,
            });
            return;
          } catch (step2Err: any) {
            err = step2Err;
          }

          // Recovery Step 3: Recreate via deleteDoc + setDoc if update is rejected
          if (remainingStage3Logs.every((op) => op.type === "update")) {
            try {
              for (const op of remainingStage3Logs) {
                await recreateOpnameDocCleanly(op);
              }
              return;
            } catch {
              // preserve err from update and proceed to quota probe / diagnostic reporting
            }
          }

          // Check whether permission-denied was triggered by Firestore daily read quota exhaustion
          let isServerQuotaExhausted = detectedQuotaExceeded || isQuotaExceededError(err);
          if (!isServerQuotaExhausted && !isLocalDbOnlyMode()) {
            try {
              await raceTimeout(
                getDocFromServer(doc(db, "access_rules", "Admin")),
                4500,
                "Timeout quota probe",
              );
            } catch (probeErr) {
              if (isQuotaExceededError(probeErr)) {
                isServerQuotaExhausted = true;
              }
            }
          }

          const errMsgStr = String(err?.message || "");
          const failingOp =
            remainingStage3Logs.find((op) => errMsgStr.includes(op.docId)) ||
            remainingStage3Logs[0];
          const rawDoc = failingOp ? rawExistingLogsMap.get(failingOp.docId) : undefined;
          let diagnosticMessage = "";
          let diagnosticDetail = "";
          if (failingOp) {
            const insp = rawDoc ? inspectRawDoc(failingOp.docId, rawDoc) : null;
            const changedFields = Object.keys(failingOp.data || {}).join(", ") || "cell";
            const diagMatch = errMsgStr.match(/\[diag:\s*([^\]]+)\]/);
            const baseDiag = diagMatch?.[1]
              ? `path=opname_logs/${failingOp.docId}; ${diagMatch[1]}`
              : `path=opname_logs/${failingOp.docId}; ${buildDiagContext(failingOp)}`;
            diagnosticDetail = `${baseDiag}; quotaExhausted=${isServerQuotaExhausted}`;

            if (isServerQuotaExhausted) {
              const dbSlug =
                !firebaseConfig.firestoreDatabaseId || firebaseConfig.firestoreDatabaseId === "(default)"
                  ? "-default-"
                  : firebaseConfig.firestoreDatabaseId;
              const upgradeUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${dbSlug}/data?openUpgradeDialog=true`;
              diagnosticMessage = `Kuota harian Firestore gratis (Free Tier 50.000 read/hari) pada project ${firebaseConfig.projectId} telah habis hari ini ("Quota exceeded."), sehingga evaluasi Security Rules pada operasi update opname_logs/${failingOp.docId} otomatis ditolak server Firebase. Kuota akan reset otomatis pukul 00:00 Pacific Time (14:00 WIB), atau upgrade paket di: ${upgradeUrl}`;
            } else if (insp?.hasDefect && rawDoc) {
              const parts: string[] = [];
              if (insp.missing.length > 0)
                parts.push(`field wajib hilang (${insp.missing.join(", ")})`);
              if (insp.extra.length > 0)
                parts.push(`field tambahan tidak dikenal (${insp.extra.join(", ")})`);
              if (!insp.validCreatedAt) parts.push("createdAt bukan timestamp");
              if (!insp.validOwner) parts.push("ownerUid tidak valid");
              if (!insp.validDocIdField)
                parts.push(`doc_id dokumen (${String(rawDoc.doc_id)}) != ${failingOp.docId}`);
              diagnosticMessage = `Dokumen opname_logs/${failingOp.docId} di database gagal validasi update: ${parts.join("; ")}.`;
            } else if (!user && rawDoc && rawDoc.ownerUid !== "public") {
              diagnosticMessage = `Dokumen opname_logs/${failingOp.docId} dimiliki oleh "${rawDoc.ownerUid}" (sesi tanpa login Admin Google). Klik Lihat Rules / Copy Rules → Buka Console Rules → Paste & Publish di Firebase Console (${firebaseConfig.projectId}), atau Login Admin Google.`;
            } else if (!user) {
              diagnosticMessage = `Rules aktif di Firebase Console (${firebaseConfig.projectId}) masih versi lama sehingga menolak ${failingOp.type} opname_logs/${failingOp.docId} ([${changedFields}]). Pastikan Anda meng-copy dari tombol Lihat Rules / Copy Rules lalu Publish di project ${firebaseConfig.projectId} (database (default)), lalu coba upload lagi.`;
            } else {
              diagnosticMessage = `Rules aktif di Firebase Console (${firebaseConfig.projectId}) masih versi lama sehingga menolak ${failingOp.type} opname_logs/${failingOp.docId}. Pastikan Anda menempel Rules terbaru ke project ${firebaseConfig.projectId} (database (default)) lalu Publish.`;
            }
          }
          if (err && typeof err === "object") {
            if (diagnosticMessage) err.diagnosticMessage = diagnosticMessage;
            if (diagnosticDetail) err.diagnosticDetail = diagnosticDetail;
            if (isServerQuotaExhausted) err.isQuotaExceeded = true;
          }
          console.error("Firestore Error:", err?.message || err);
        }
        throw err;
      }
    }
  }
}

/**
 * Add a single Hybrid document directly to Firestore (/hybrids/{doc_id}).
 */
export async function addHybridFirestore(
  user: User | null | undefined,
  params: {
    hybrid_name: string;
    sku?: string | null;
    crop_type: DivisionStrict;
    existingHybrids: HybridFsDoc[];
  },
): Promise<HybridFsDoc> {
  const ownerUid = user?.uid || "public";
  const rawUpper = clampStr(params.hybrid_name.toUpperCase(), 100);
  const cleanName = clampStr((rawUpper.split(SKU_DELIM)[0] || rawUpper).trim(), 100);
  if (!cleanName) throw new Error("Nama hybrid tidak boleh kosong.");
  const skuVal = clampStr(params.sku, 80);

  const existingIds = new Set(stripLocalOnlyDocs(params.existingHybrids).map((h) => toValidDocId(h.doc_id)));
  let docId = generateUniqueFsId("HYB");
  while (existingIds.has(docId)) {
    docId = generateUniqueFsId("HYB");
  }

  const crop = toStrictDivision(params.crop_type);
  const newDoc: HybridFsDoc = {
    doc_id: docId,
    hybrid_name: cleanName,
    ...(skuVal ? { sku: skuVal } : {}),
    crop_type: crop,
  };

  try {
    await raceTimeout(
      fsSetDoc("hybrids", docId, {
        doc_id: docId,
        hybrid_name: cleanName,
        sku: skuVal || null,
        crop_type: crop,
        ownerUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      12000,
      "Koneksi lambat / timeout saat menambah hybrid.",
    );
    return newDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `hybrids/${docId}`);
  }
}

/**
 * Add a single Lot document directly to Firestore (/lots/{lot_no}).
 * Automatically creates a new hybrid atomically in the same batch if hybrid_name is supplied.
 */
export async function addLotFirestore(
  user: User | null | undefined,
  params: {
    lot_no: string;
    hybrid_id: string | null;
    sku?: string | null;
    new_hybrid_name?: string;
    crop_type?: DivisionStrict;
    shipping_date: string;
    exp_date: string;
    initial_dr_kg: number;
    existingHybrids: HybridFsDoc[];
    existingLots?: LotFsDoc[];
  },
): Promise<LotFsDoc> {
  const ownerUid = user?.uid || "public";
  const lotNo = toValidDocId(String(params.lot_no || "").toUpperCase(), "");
  if (!lotNo) throw new Error("Nomor Lot tidak boleh kosong.");
  const skuVal = clampStr(params.sku, 80);

  const ops: any[] = [];
  let finalHybridId = params.hybrid_id ? toValidDocId(params.hybrid_id) : null;

  if (!finalHybridId && params.new_hybrid_name?.trim()) {
    const hybName = clampStr(params.new_hybrid_name.toUpperCase(), 100);
    const existing = params.existingHybrids.find(
      (h) => cleanForMatch(h.hybrid_name) === cleanForMatch(hybName),
    );
    if (existing) {
      finalHybridId = existing.doc_id;
    } else {
      const existingIds = new Set(params.existingHybrids.map((h) => toValidDocId(h.doc_id)));
      let hybId = generateUniqueFsId("HYB");
      while (existingIds.has(hybId)) {
        hybId = generateUniqueFsId("HYB");
      }
      finalHybridId = hybId;
      ops.push({
        type: "create" as const,
        colName: "hybrids",
        docId: hybId,
        data: {
          doc_id: hybId,
          hybrid_name: hybName.split(SKU_DELIM)[0].trim(),
          sku: skuVal || null,
          crop_type: toStrictDivision(params.crop_type),
          ownerUid,
        },
      });
    }
  }

  const numDr = Number(params.initial_dr_kg);
  const newLot: LotFsDoc = {
    doc_id: lotNo,
    hybrid_id: finalHybridId,
    ...(skuVal ? { sku: skuVal } : {}),
    shipping_date: clampStr(toIsoDateStr(params.shipping_date), 20),
    exp_date: clampStr(toIsoDateStr(params.exp_date || extractExpFromLot(lotNo)), 20),
    initial_dr_kg: Number.isFinite(numDr) && numDr >= 0 ? numDr : 0,
  };

  const lotSnap = await raceTimeout(
    fsDocExistsAndData("lots", lotNo),
    5000,
    "Timeout memeriksa Lot",
  ).catch(() => null);
  const existingLotInMemory = stripLocalOnlyDocs(params.existingLots).find(
    (l) => toValidDocId(l.doc_id) === lotNo,
  );
  const lotExistsOnServer = lotSnap ? lotSnap.exists() : Boolean(existingLotInMemory);
  ops.push({
    type: (lotExistsOnServer ? "update" : "create") as "create" | "update",
    colName: "lots",
    docId: lotNo,
    data: {
      doc_id: lotNo,
      hybrid_id: newLot.hybrid_id,
      sku: skuVal || null,
      shipping_date: newLot.shipping_date,
      exp_date: newLot.exp_date,
      initial_dr_kg: newLot.initial_dr_kg,
      ownerUid,
    },
  });
  const lotSkuOp = buildSkuMetaOp(ownerUid, "LOT", lotNo, skuVal);
  if (lotSkuOp) ops.push(lotSkuOp);

  await commitInChunks(ops, 15);
  return newLot;
}

export async function resolvePartnerIdByName(
  user: User | null | undefined,
  partnerNameInput: string,
  existingPartners: PartnerFsDoc[],
): Promise<string | null> {
  const nameStr = String(partnerNameInput || "").trim();
  if (!nameStr) return null;
  const cleanInput = cleanForMatch(nameStr);
  if (!cleanInput) return null;

  const found = existingPartners.find(
    (p) => cleanForMatch(p.partner_name) === cleanInput || cleanForMatch(p.doc_id) === cleanInput,
  );
  if (found) return found.doc_id;

  const newName = clampStr(nameStr.toUpperCase(), 160);
  const existingIds = new Set(existingPartners.map((p) => p.doc_id));
  let finalId = generateUniqueFsId("PRT");
  while (existingIds.has(finalId)) {
    finalId = generateUniqueFsId("PRT");
  }

  const newPartner: PartnerFsDoc = {
    doc_id: finalId,
    partner_name: newName,
    category: "R1",
    pic_employee_id: null,
    pic_name: "-",
    division_group: "Field Corn",
    province: "-",
    area: "-",
  };

  const partnerSnap = await raceTimeout(
    fsDocExistsAndData("partners", finalId),
    4500,
    "Timeout cek partner baru",
  ).catch(() => null);
  try {
    if (!partnerSnap || !partnerSnap.exists()) {
      await raceTimeout(
        fsSetDoc("partners", finalId, {
          doc_id: finalId,
          partner_name: newName,
          category: "R1",
          pic_employee_id: null,
          pic_name: "-",
          division_group: "Field Corn",
          province: "-",
          area: "-",
          ownerUid: user?.uid || "public",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        12000,
        "Koneksi lambat / timeout saat menambah partner.",
      );
    }
    existingPartners.push(newPartner);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `partners/${finalId}`);
  }

  return finalId;
}

/**
 * Add a single DR Shipment document directly to Firestore (/dr_shipments/{doc_id}).
 * Atomically ensures referenced /lots/{lot_no} exists so existsAfter() succeeds.
 */
export async function addDrShipmentFirestore(
  user: User | null | undefined,
  params: {
    shipping_date: string;
    partner_name?: string | null;
    partner_id: string | null;
    lot_no: string;
    sku?: string | null;
    exp_date: string;
    shipped_qty_kg: number;
    hybrid_id?: string | null;
    existingLots: LotFsDoc[];
    existingDrShipments: DrShipmentFsDoc[];
    existingPartners: PartnerFsDoc[];
  },
): Promise<DrShipmentFsDoc> {
  const ownerUid = user?.uid || "public";
  const lotNo = toValidDocId(String(params.lot_no || "").toUpperCase(), "");
  if (!lotNo) throw new Error("Nomor Lot wajib diisi.");
  const skuVal = clampStr(params.sku, 80);

  const shippingDate = clampStr(parseDDMMYYYYToIso(params.shipping_date), 20, "-");
  const resolvedPartnerId = params.partner_id
    ? toValidDocId(params.partner_id)
    : await resolvePartnerIdByName(user, params.partner_name || "", params.existingPartners);
  const expDate = clampStr(toIsoDateStr(params.exp_date || extractExpFromLot(lotNo)), 20);
  const numQty = Number(params.shipped_qty_kg);
  const qtyKg = Number.isFinite(numQty) && numQty >= 0 ? numQty : 0;

  const existingLot = stripLocalOnlyDocs(params.existingLots).find(
    (l) => toValidDocId(l.doc_id) === lotNo,
  );
  const lotSnap = await raceTimeout(
    fsDocExistsAndData("lots", lotNo),
    5000,
    "Timeout memeriksa Lot DR",
  ).catch(() => null);
  const lotExistsOnServer = lotSnap ? lotSnap.exists() : Boolean(existingLot);
  const existingDrIds = new Set(
    stripLocalOnlyDocs(params.existingDrShipments).map((d) => toValidDocId(d.doc_id)),
  );
  let drId = generateUniqueFsId("DR");
  while (existingDrIds.has(drId)) {
    drId = generateUniqueFsId("DR");
  }

  const ops: any[] = [];
  if (!lotExistsOnServer) {
    ops.push({
      type: "create" as const,
      colName: "lots",
      docId: lotNo,
      data: {
        doc_id: lotNo,
        hybrid_id: params.hybrid_id ? toValidDocId(params.hybrid_id) : null,
        sku: skuVal || null,
        shipping_date: shippingDate,
        exp_date: expDate,
        initial_dr_kg: qtyKg,
        ownerUid,
      },
    });
  } else {
    ops.push({
      type: "update" as const,
      colName: "lots",
      docId: lotNo,
      data: {
        ...(skuVal ? { sku: skuVal } : {}),
        initial_dr_kg: increment(qtyKg),
      },
    });
  }
  if (skuVal) {
    const lotSkuOp = buildSkuMetaOp(ownerUid, "LOT", lotNo, skuVal);
    if (lotSkuOp) ops.push(lotSkuOp);
  }

  const newDr: DrShipmentFsDoc = {
    doc_id: drId,
    shipping_date: shippingDate,
    partner_id: resolvedPartnerId,
    lot_no: lotNo,
    ...(skuVal ? { sku: skuVal } : {}),
    exp_date: expDate,
    shipped_qty_kg: qtyKg,
  };

  ops.push({
    type: "create" as const,
    colName: "dr_shipments",
    docId: drId,
    data: {
      doc_id: drId,
      shipping_date: shippingDate,
      partner_id: newDr.partner_id,
      lot_no: lotNo,
      sku: skuVal || null,
      exp_date: expDate,
      shipped_qty_kg: qtyKg,
      ownerUid,
    },
  });
  if (skuVal) {
    const drSkuOp = buildSkuMetaOp(ownerUid, "DR", drId, skuVal);
    if (drSkuOp) ops.push(drSkuOp);
  }

  await commitInChunks(ops, 10);
  return newDr;
}

/**
 * Add or update a single Opname Log document in Firestore (/opname_logs/{doc_id}).
 */
export async function addOpnameLogFirestore(
  user: User | null | undefined,
  params: {
    partner_id: string | null;
    lot_no: string;
    sku?: string | null;
    checker_id: string | null;
    crop_year: string;
    monthKey: (typeof FISCAL_MONTH_COLS)[number]["key"];
    stockKg: number;
    updatedBy?: OpnameUpdatedBy;
    existingLots: LotFsDoc[];
    existingLogs: OpnameLogFsDoc[];
  },
): Promise<void> {
  const ownerUid = user?.uid || "public";
  const lotNo = toValidDocId(String(params.lot_no || "").toUpperCase(), "");
  if (!lotNo) throw new Error("Nomor Lot wajib diisi.");
  const skuVal = clampStr(params.sku, 80);

  const partnerId = params.partner_id ? toValidDocId(params.partner_id) : null;
  const checkerId = params.checker_id ? toValidDocId(params.checker_id) : null;
  const cropYear = clampStr(params.crop_year || "FY2026", 12, "FY2026");
  const preferredLogId = toValidDocId(
    `${partnerId || "NO_PRT"}_${lotNo}_${checkerId || "NO_CHK"}_${cropYear}`,
  );
  const legacyLogId = toValidDocId(`${partnerId || "NO_PRT"}_${lotNo}_${cropYear}`);
  const existingLog =
    params.existingLogs.find((l) => toValidDocId(l.doc_id) === preferredLogId) ||
    params.existingLogs.find((l) => toValidDocId(l.doc_id) === legacyLogId) ||
    params.existingLogs.find(
      (l) =>
        (l.partner_id ? toValidDocId(l.partner_id) : null) === partnerId &&
        toValidDocId(l.lot_no) === lotNo &&
        clampStr(l.crop_year || "FY2026", 12, "FY2026") === cropYear,
    );
  const logId = existingLog ? toValidDocId(existingLog.doc_id) : preferredLogId;

  const clampedStock = Number(
    Math.max(0, Math.min(100000000, Number(params.stockKg) || 0)).toFixed(4),
  );
  const cell: MonthlyOpnameCell = {
    stock: clampedStock,
    updated_by: normalizeOpnameUpdatedBy(params.updatedBy),
  };

  let existingLot = params.existingLots.find((l) => toValidDocId(l.doc_id) === lotNo);
  if (!existingLot) {
    const lotSnap = await raceTimeout(
      fsDocExistsAndData("lots", lotNo),
      4500,
      "Timeout cek lot",
    ).catch(() => null);
    if (lotSnap?.exists()) {
      existingLot = { doc_id: lotNo, ...(lotSnap.data() as any) } as LotFsDoc;
    }
  }

  let resolvedExistingLog = existingLog;
  let resolvedLogId = logId;
  if (!resolvedExistingLog) {
    const prefSnap = await raceTimeout(
      fsDocExistsAndData("opname_logs", preferredLogId),
      4500,
      "Timeout cek log opname",
    ).catch(() => null);
    if (prefSnap?.exists()) {
      resolvedExistingLog = { doc_id: preferredLogId, ...(prefSnap.data() as any) } as OpnameLogFsDoc;
      resolvedLogId = preferredLogId;
    } else {
      const legSnap = await raceTimeout(
        fsDocExistsAndData("opname_logs", legacyLogId),
        4500,
        "Timeout cek legacy opname",
      ).catch(() => null);
      if (legSnap?.exists()) {
        resolvedExistingLog = { doc_id: legacyLogId, ...(legSnap.data() as any) } as OpnameLogFsDoc;
        resolvedLogId = legacyLogId;
      }
    }
  }

  const ops: any[] = [];
  if (!existingLot) {
    ops.push({
      type: "create" as const,
      colName: "lots",
      docId: lotNo,
      data: {
        doc_id: lotNo,
        hybrid_id: null,
        sku: skuVal || null,
        shipping_date: "",
        exp_date: clampStr(toIsoDateStr(extractExpFromLot(lotNo)), 20),
        initial_dr_kg: 0,
        ownerUid,
      },
    });
  }
  if (skuVal) {
    const lotSkuOp = buildSkuMetaOp(ownerUid, "LOT", lotNo, skuVal);
    if (lotSkuOp) ops.push(lotSkuOp);
  }

  if (resolvedExistingLog) {
    const updatePayload: Record<string, any> = {
      partner_id: partnerId,
      lot_no: lotNo,
      sku: skuVal || clampStr(resolvedExistingLog.sku, 80) || null,
      checker_id: checkerId ?? resolvedExistingLog.checker_id ?? null,
      crop_year: cropYear,
    };
    let runStock = 0;
    FISCAL_MONTH_COLS.forEach(({ key }) => {
      if (key === params.monthKey) {
        updatePayload[key] = cell;
        runStock = cell.stock;
      } else {
        const sanitized = resolvedExistingLog[key]
          ? sanitizeMonthCell(resolvedExistingLog[key], runStock)
          : null;
        updatePayload[key] = sanitized;
        if (sanitized) runStock = sanitized.stock;
      }
    });
    ops.push({
      type: "update" as const,
      colName: "opname_logs",
      docId: resolvedLogId,
      data: updatePayload,
    });
  } else {
    const payload: Record<string, any> = {
      doc_id: resolvedLogId,
      partner_id: partnerId,
      lot_no: lotNo,
      sku: skuVal || null,
      checker_id: checkerId,
      crop_year: cropYear,
      ownerUid,
    };
    FISCAL_MONTH_COLS.forEach(({ key }) => {
      payload[key] = key === params.monthKey ? cell : null;
    });
    ops.push({
      type: "create" as const,
      colName: "opname_logs",
      docId: resolvedLogId,
      data: payload,
    });
  }
  if (skuVal) {
    const logSkuOp = buildSkuMetaOp(ownerUid, "LOG", resolvedLogId, skuVal);
    if (logSkuOp) ops.push(logSkuOp);
  }

  await commitInChunks(ops, 8);
}

/**
 * Ensure Super User employee `adityahead` (Business Analyst, Lv.5) exists in Firestore /employees.
 */
export async function ensureSuperUserAdityaFirestore(
  user: User | null | undefined,
  existingEmployees: EmployeeFsDoc[],
): Promise<boolean> {
  const alreadyExists = existingEmployees.some(
    (e) =>
      cleanForMatch(e.username) === "adityahead" ||
      e.doc_id === "EMP-ADITYAHEAD",
  );
  if (alreadyExists) return false;

  const existingIds = new Set(existingEmployees.map((e) => e.doc_id));
  let docId = "EMP-001";
  if (existingIds.has(docId)) {
    docId = "EMP-ADITYAHEAD";
  }

  const subIds = existingEmployees
    .filter((e) => e.doc_id !== docId)
    .map((e) => toValidDocId(e.doc_id))
    .slice(0, 200);

  await upsertEmployeeFirestore(
    user,
    {
      doc_id: docId,
      username: "adityahead",
      full_name: "Aditya Wiratama",
      position: "Business Analyst",
      role_level: 5,
      upline_id: null,
      subordinate_ids: subIds,
      access_scope_ids: [docId, ...subIds].slice(0, 200),
      division_group: "All",
      province: "Head Office",
      area: "Head Office",
      status: "Aktif",
      password: "123",
    },
    true,
  );
  return true;
}

/**
 * Bulk add multiple Hybrid rows into Firestore /hybrids.
 */
export async function bulkAddHybridsFirestore(
  user: User | null | undefined,
  rows: Array<{ hybrid_name: string; sku?: string | null; crop_type: DivisionStrict }>,
  existingHybrids: HybridFsDoc[],
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const existingIds = new Set(existingHybrids.map((h) => toValidDocId(h.doc_id)));
  const existingByPair = new Map(
    existingHybrids.map((h) => [
      `${cleanForMatch(h.hybrid_name)}__${cleanForMatch(h.sku || "")}`,
      h,
    ]),
  );

  const opsMap = new Map<string, any>();

  for (const r of rows) {
    const cleanName = clampStr(String(r.hybrid_name || "").split(SKU_DELIM)[0].trim().toUpperCase(), 100);
    if (!cleanName) continue;
    const skuVal = clampStr(r.sku, 80);
    const pairKey = `${cleanForMatch(cleanName)}__${cleanForMatch(skuVal)}`;
    const crop = toStrictDivision(r.crop_type);

    const existingExact = existingByPair.get(pairKey);
    if (existingExact) {
      opsMap.set(existingExact.doc_id, {
        type: "update" as const,
        colName: "hybrids",
        docId: existingExact.doc_id,
        data: {
          hybrid_name: cleanName,
          sku: skuVal || null,
          crop_type: crop,
        },
      });
      continue;
    }

    let docId = generateUniqueFsId("HYB");
    while (existingIds.has(docId)) {
      docId = generateUniqueFsId("HYB");
    }
    existingIds.add(docId);

    const newHybrid: HybridFsDoc = {
      doc_id: docId,
      hybrid_name: cleanName,
      ...(skuVal ? { sku: skuVal } : {}),
      crop_type: crop,
    };
    existingByPair.set(pairKey, newHybrid);

    opsMap.set(docId, {
      type: "create" as const,
      colName: "hybrids",
      docId,
      data: {
        doc_id: docId,
        hybrid_name: cleanName,
        sku: skuVal || null,
        crop_type: crop,
        ownerUid,
      },
    });
  }

  const ops = Array.from(opsMap.values());
  if (ops.length === 0) throw new Error("Isi minimal 1 nama hybrid yang valid.");
  await commitInChunks(ops, 15);
  return ops.length;
}

/**
 * Bulk add or update multiple Lot rows into Firestore /lots.
 */
export async function bulkAddLotsFirestore(
  user: User | null | undefined,
  rows: Array<{
    lot_no: string;
    hybrid_id: string | null;
    sku?: string | null;
    shipping_date: string;
    exp_date: string;
    initial_dr_kg: number;
  }>,
  existingLots: LotFsDoc[],
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const realLots = stripLocalOnlyDocs(existingLots);
  const existingLotMap = new Map(realLots.map((l) => [toValidDocId(l.doc_id), l]));
  const candidateMissingLotIds = rows
    .map((r) => toValidDocId(String(r.lot_no || "").toUpperCase(), ""))
    .filter((id) => id && !existingLotMap.has(id));
  const serverExistingLotIds = await resolveServerExistingDocIds("lots", candidateMissingLotIds);

  const opsMap = new Map<string, any>();
  const skuOpsMap = new Map<string, any>();

  for (const r of rows) {
    const lotNo = toValidDocId(String(r.lot_no || "").toUpperCase(), "");
    if (!lotNo) continue;
    const numDr = Number(r.initial_dr_kg);
    const existingLot = existingLotMap.get(lotNo);
    const isUpdate = Boolean(existingLot) || serverExistingLotIds.has(lotNo);
    const skuVal = clampStr(r.sku, 80);
    opsMap.set(lotNo, {
      type: (isUpdate ? "update" : "create") as "create" | "update",
      colName: "lots",
      docId: lotNo,
      data: {
        doc_id: lotNo,
        hybrid_id: r.hybrid_id ? toValidDocId(r.hybrid_id) : null,
        sku: skuVal || null,
        shipping_date: clampStr(toIsoDateStr(r.shipping_date), 20),
        exp_date: clampStr(toIsoDateStr(r.exp_date || extractExpFromLot(lotNo)), 20),
        initial_dr_kg: Number.isFinite(numDr) && numDr >= 0 ? numDr : 0,
        ownerUid,
      },
    });
    const skuOp = buildSkuMetaOp(ownerUid, "LOT", lotNo, skuVal);
    if (skuOp) skuOpsMap.set(skuOp.docId, skuOp);
  }

  const ops = [...Array.from(opsMap.values()), ...Array.from(skuOpsMap.values())];
  if (opsMap.size === 0) throw new Error("Isi minimal 1 nomor Lot yang valid.");
  await commitInChunks(ops, 15);
  return opsMap.size;
}

/**
 * Bulk add multiple DR Shipment rows into Firestore /dr_shipments.
 * Stage 1 ensures all referenced /lots/{lot_no} exist/updated atomically, Stage 2 writes DR rows.
 */
export async function bulkAddDrShipmentsFirestore(
  user: User | null | undefined,
  rows: Array<{
    shipping_date: string;
    partner_name?: string | null;
    partner_id: string | null;
    lot_no: string;
    sku?: string | null;
    exp_date: string;
    shipped_qty_kg: number;
  }>,
  existingLots: LotFsDoc[],
  existingDrShipments: DrShipmentFsDoc[],
  existingPartners: PartnerFsDoc[],
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const existingLotMap = new Map(
    stripLocalOnlyDocs(existingLots).map((l) => [toValidDocId(l.doc_id), l]),
  );
  const existingDrIds = new Set(
    stripLocalOnlyDocs(existingDrShipments).map((d) => toValidDocId(d.doc_id)),
  );
  const candidateMissingLots = rows
    .map((r) => toValidDocId(String(r.lot_no || "").toUpperCase(), ""))
    .filter((id) => id && !existingLotMap.has(id));
  const serverExistingLotIds = await resolveServerExistingDocIds("lots", candidateMissingLots);

  const lotDelta = new Map<
    string,
    {
      exists: boolean;
      hasCachedLot: boolean;
      addKg: number;
      shippingDate: string;
      expDate: string;
      hybridId: string | null;
      sku: string;
    }
  >();
  const drOps: any[] = [];
  const skuOpsMap = new Map<string, any>();

  for (const r of rows) {
    const lotNo = toValidDocId(String(r.lot_no || "").toUpperCase(), "");
    if (!lotNo) continue;

    const shippingDate = clampStr(parseDDMMYYYYToIso(r.shipping_date), 20, "-");
    const resolvedPartnerId = r.partner_id
      ? toValidDocId(r.partner_id)
      : await resolvePartnerIdByName(user, r.partner_name || "", existingPartners);
    const rawExpInput = String(r.exp_date || "").trim();
    const expDate = clampStr(
      rawExpInput ? parseDDMMYYYYToIso(rawExpInput) : toIsoDateStr(extractExpFromLot(lotNo)),
      20,
    );
    const numQty = Number(r.shipped_qty_kg);
    const qtyKg = Number.isFinite(numQty) && numQty >= 0 ? numQty : 0;
    const skuVal = clampStr(r.sku, 80);

    const existingLot = existingLotMap.get(lotNo);
    const existsOnServer = Boolean(existingLot) || serverExistingLotIds.has(lotNo);
    const prevPending = lotDelta.get(lotNo);
    if (prevPending) {
      prevPending.addKg += qtyKg;
      if (!prevPending.sku && skuVal) prevPending.sku = skuVal;
    } else {
      lotDelta.set(lotNo, {
        exists: existsOnServer,
        hasCachedLot: Boolean(existingLot),
        addKg: qtyKg,
        shippingDate: existingLot?.shipping_date || shippingDate,
        expDate: existingLot?.exp_date || expDate,
        hybridId: existingLot?.hybrid_id || null,
        sku: clampStr(existingLot?.sku || skuVal, 80),
      });
    }

    let drId = generateUniqueFsId("DR");
    while (existingDrIds.has(drId)) {
      drId = generateUniqueFsId("DR");
    }
    existingDrIds.add(drId);

    drOps.push({
      type: "create" as const,
      colName: "dr_shipments",
      docId: drId,
      data: {
        doc_id: drId,
        shipping_date: shippingDate,
        partner_id: resolvedPartnerId,
        lot_no: lotNo,
        sku: skuVal || null,
        exp_date: expDate,
        shipped_qty_kg: qtyKg,
        ownerUid,
      },
    });
    if (skuVal) {
      const drSkuOp = buildSkuMetaOp(ownerUid, "DR", drId, skuVal);
      if (drSkuOp) skuOpsMap.set(drSkuOp.docId, drSkuOp);
    }
  }

  if (drOps.length === 0) throw new Error("Isi minimal 1 baris DR Shipment dengan Nomor Lot.");

  const lotOps: any[] = [];
  lotDelta.forEach((info, lotNo) => {
    if (info.exists) {
      lotOps.push({
        type: "update" as const,
        colName: "lots",
        docId: lotNo,
        data: {
          ...(info.hasCachedLot ? { hybrid_id: info.hybridId, shipping_date: info.shippingDate, exp_date: info.expDate } : {}),
          ...(info.sku ? { sku: info.sku } : {}),
          initial_dr_kg: increment(info.addKg),
        },
      });
    } else {
      lotOps.push({
        type: "create" as const,
        colName: "lots",
        docId: lotNo,
        data: {
          doc_id: lotNo,
          hybrid_id: info.hybridId,
          sku: info.sku || null,
          shipping_date: info.shippingDate,
          exp_date: info.expDate,
          initial_dr_kg: info.addKg,
          ownerUid,
        },
      });
    }
    if (info.sku) {
      const lotSkuOp = buildSkuMetaOp(ownerUid, "LOT", lotNo, info.sku);
      if (lotSkuOp) skuOpsMap.set(lotSkuOp.docId, lotSkuOp);
    }
  });

  if (lotOps.length > 0) await commitInChunks(lotOps, 15);
  await commitInChunks(drOps, 8);
  if (skuOpsMap.size > 0) await commitInChunks(Array.from(skuOpsMap.values()), 15);
  return drOps.length;
}

/**
 * Bulk add or update multiple Opname Log rows (supports multiple monthly columns per row) in Firestore.
 */
export async function bulkAddOpnameLogsFirestore(
  user: User | null | undefined,
  rows: Array<{
    partner_id: string | null;
    lot_no: string;
    sku?: string | null;
    checker_id: string | null;
    crop_year: string;
    months: Partial<Record<(typeof FISCAL_MONTH_COLS)[number]["key"], MonthlyOpnameCell | null>>;
  }>,
  existingLots: LotFsDoc[],
  existingLogs: OpnameLogFsDoc[],
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const existingLotIds = new Set(
    stripLocalOnlyDocs(existingLots).map((l) => toValidDocId(l.doc_id)),
  );
  const realLogs = stripLocalOnlyDocs(existingLogs);
  const existingLogsMap = new Map(realLogs.map((l) => [toValidDocId(l.doc_id), l]));
  const existingLogByTuple = new Map<string, OpnameLogFsDoc>();
  realLogs.forEach((l) => {
    const tKey = `${l.partner_id ? toValidDocId(l.partner_id) : "NO_PRT"}__${toValidDocId(l.lot_no)}__${clampStr(l.crop_year || "FY2026", 12, "FY2026")}`;
    if (!existingLogByTuple.has(tKey)) existingLogByTuple.set(tKey, l);
  });

  const candidateMissingLots: string[] = [];
  const candidateMissingLogIds: string[] = [];
  rows.forEach((r) => {
    const lotNo = toValidDocId(String(r.lot_no || "").toUpperCase(), "");
    if (!lotNo) return;
    if (!existingLotIds.has(lotNo)) candidateMissingLots.push(lotNo);
    const partnerId = r.partner_id ? toValidDocId(r.partner_id) : null;
    const checkerId = r.checker_id ? toValidDocId(r.checker_id) : null;
    const rawCy = clampStr(r.crop_year || "FY2026", 12, "FY2026");
    const cropYear = rawCy.length >= 4 ? rawCy : "FY2026";
    const prefId = toValidDocId(`${partnerId || "NO_PRT"}_${lotNo}_${checkerId || "NO_CHK"}_${cropYear}`);
    const legId = toValidDocId(`${partnerId || "NO_PRT"}_${lotNo}_${cropYear}`);
    if (!existingLogsMap.has(prefId)) candidateMissingLogIds.push(prefId);
    if (!existingLogsMap.has(legId)) candidateMissingLogIds.push(legId);
  });

  const [serverExistingLots, serverExistingLogIds] = await Promise.all([
    resolveServerExistingDocIds("lots", candidateMissingLots),
    resolveServerExistingDocIds("opname_logs", candidateMissingLogIds),
  ]);
  serverExistingLots.forEach((id) => existingLotIds.add(id));

  const newLotOpsMap = new Map<string, any>();
  const logOpsMap = new Map<string, any>();
  const skuOpsMap = new Map<string, any>();

  for (const r of rows) {
    const lotNo = toValidDocId(String(r.lot_no || "").toUpperCase(), "");
    if (!lotNo) continue;
    const skuVal = clampStr(r.sku, 80);

    if (!existingLotIds.has(lotNo) && !newLotOpsMap.has(lotNo)) {
      newLotOpsMap.set(lotNo, {
        type: "create" as const,
        colName: "lots",
        docId: lotNo,
        data: {
          doc_id: lotNo,
          hybrid_id: null,
          sku: skuVal || null,
          shipping_date: "",
          exp_date: clampStr(toIsoDateStr(extractExpFromLot(lotNo)), 20),
          initial_dr_kg: 0,
          ownerUid,
        },
      });
    }
    if (skuVal) {
      const lotSkuOp = buildSkuMetaOp(ownerUid, "LOT", lotNo, skuVal);
      if (lotSkuOp) skuOpsMap.set(lotSkuOp.docId, lotSkuOp);
    }

    const partnerId = r.partner_id ? toValidDocId(r.partner_id) : null;
    const checkerId = r.checker_id ? toValidDocId(r.checker_id) : null;
    const rawCy = clampStr(r.crop_year || "FY2026", 12, "FY2026");
    const cropYear = rawCy.length >= 4 ? rawCy : "FY2026";
    const preferredLogId = toValidDocId(
      `${partnerId || "NO_PRT"}_${lotNo}_${checkerId || "NO_CHK"}_${cropYear}`,
    );
    const legacyLogId = toValidDocId(`${partnerId || "NO_PRT"}_${lotNo}_${cropYear}`);
    const tupleKey = `${partnerId || "NO_PRT"}__${lotNo}__${cropYear}`;
    const existingLog =
      existingLogsMap.get(preferredLogId) ||
      existingLogsMap.get(legacyLogId) ||
      existingLogByTuple.get(tupleKey);
    const existsOnServerOnly =
      !existingLog &&
      (serverExistingLogIds.has(preferredLogId) || serverExistingLogIds.has(legacyLogId));
    const logId = existingLog
      ? toValidDocId(existingLog.doc_id)
      : serverExistingLogIds.has(preferredLogId)
        ? preferredLogId
        : serverExistingLogIds.has(legacyLogId)
          ? legacyLogId
          : preferredLogId;

    if (existingLog || existsOnServerOnly) {
      const updateData: Record<string, any> = {
        partner_id: partnerId,
        lot_no: lotNo,
        ...(skuVal ? { sku: skuVal } : {}),
        ...(checkerId ?? existingLog?.checker_id ? { checker_id: checkerId ?? existingLog?.checker_id } : {}),
        crop_year: cropYear,
      };
      let runStock = 0;
      FISCAL_MONTH_COLS.forEach(({ key }) => {
        const cell = r.months[key];
        if (cell) {
          const sanitized = sanitizeMonthCell(cell, runStock);
          if (sanitized) {
            updateData[key] = sanitized;
            runStock = sanitized.stock;
          }
        }
      });
      logOpsMap.set(logId, {
        type: "update" as const,
        colName: "opname_logs",
        docId: logId,
        data: updateData,
      });
    } else {
      const createData: Record<string, any> = {
        doc_id: logId,
        partner_id: partnerId,
        lot_no: lotNo,
        sku: skuVal || null,
        checker_id: checkerId,
        crop_year: cropYear,
        ownerUid,
      };
      let runStock = 0;
      FISCAL_MONTH_COLS.forEach(({ key }) => {
        const cell = r.months[key];
        const sanitized = cell ? sanitizeMonthCell(cell, runStock) : null;
        createData[key] = sanitized;
        if (sanitized) runStock = sanitized.stock;
      });
      logOpsMap.set(logId, {
        type: "create" as const,
        colName: "opname_logs",
        docId: logId,
        data: createData,
      });
    }
    if (skuVal) {
      const logSkuOp = buildSkuMetaOp(ownerUid, "LOG", logId, skuVal);
      if (logSkuOp) skuOpsMap.set(logSkuOp.docId, logSkuOp);
    }
  }

  const lotOps = Array.from(newLotOpsMap.values());
  const logOps = Array.from(logOpsMap.values());
  if (logOps.length === 0) throw new Error("Isi minimal 1 baris Opname Log dengan Nomor Lot.");

  if (lotOps.length > 0) await commitInChunks(lotOps, 15);
  await commitInChunks(logOps, 6);
  if (skuOpsMap.size > 0) await commitInChunks(Array.from(skuOpsMap.values()), 15);
  return logOps.length;
}

/**
 * Bulk add multiple Partner rows directly into Firestore /partners.
 */
export async function bulkAddPartnersFirestore(
  user: User | null | undefined,
  rows: Array<{
    partner_name: string;
    category: string;
    pic_employee_id: string | null;
    pic_name?: string | null;
    division_group: DivisionStrict;
    province: string;
    area: string;
  }>,
  existingPartners: PartnerFsDoc[],
  existingEmployees: EmployeeFsDoc[],
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const existingIds = new Set(existingPartners.map((p) => toValidDocId(p.doc_id)));
  const empById = new Map(existingEmployees.map((e) => [toValidDocId(e.doc_id), e]));
  const ops: any[] = [];

  for (const r of rows) {
    const partnerName = clampStr(r.partner_name, 160);
    if (!partnerName) continue;

    let docId = generateUniqueFsId("PRT");
    while (existingIds.has(docId)) {
      docId = generateUniqueFsId("PRT");
    }
    existingIds.add(docId);

    const picId = r.pic_employee_id ? toValidDocId(r.pic_employee_id) : null;
    const picEmp = picId ? empById.get(picId) : undefined;
    ops.push({
      type: "create" as const,
      colName: "partners",
      docId,
      data: {
        doc_id: docId,
        partner_name: partnerName,
        category: clampStr(r.category || "R1", 40),
        pic_employee_id: picId,
        pic_name: clampStr(picEmp?.full_name || r.pic_name || "", 120),
        division_group: toStrictDivision(r.division_group),
        province: clampStr(r.province, 80, "-"),
        area: clampStr(r.area || r.province, 80, "-"),
        ownerUid,
      },
    });
  }

  if (ops.length === 0) throw new Error("Isi minimal 1 Nama Partner.");
  await commitInChunks(ops, 15);
  return ops.length;
}

/**
 * Bulk add multiple Employee rows directly into Firestore /employees.
 */
export async function bulkAddEmployeesFirestore(
  user: User | null | undefined,
  rows: Array<{
    username: string;
    full_name: string;
    position: string;
    role_level: number;
    upline_id: string | null;
    division_group: DivisionStrict | "All";
    province: string;
    area: string;
    password?: string;
  }>,
  existingEmployees: EmployeeFsDoc[],
): Promise<Array<{ doc_id: string; username: string; password: string }>> {
  const ownerUid = user?.uid || "public";
  const existingIds = new Set(existingEmployees.map((e) => toValidDocId(e.doc_id)));
  const ops: any[] = [];
  const createdCreds: Array<{ doc_id: string; username: string; password: string }> = [];

  for (const r of rows) {
    const fullName = clampStr(r.full_name, 120);
    if (!fullName) continue;

    let docId = generateUniqueFsId("EMP");
    while (existingIds.has(docId)) {
      docId = generateUniqueFsId("EMP");
    }
    existingIds.add(docId);

    const username = clampStr(
      (r.username || fullName.replace(/\s+/g, "").toLowerCase()).toLowerCase(),
      80,
    );
    const divGroup = r.division_group === "All" ? "All" : toStrictDivision(r.division_group);
    const roleLevel = Math.min(5, Math.max(1, Math.round(Number(r.role_level) || 1)));

    ops.push({
      type: "create" as const,
      colName: "employees",
      docId,
      data: {
        doc_id: docId,
        username,
        full_name: fullName,
        position: clampStr(r.position || "Business Solution", 100, "Business Solution"),
        role_level: roleLevel,
        upline_id: r.upline_id ? toValidDocId(r.upline_id) : null,
        subordinate_ids: [],
        access_scope_ids: [docId],
        division_group: divGroup,
        province: clampStr(r.province, 80, "-"),
        area: clampStr(r.area || r.province, 80, "-"),
        status: "Aktif",
        password: clampStr(r.password || "", 80),
        ownerUid,
      },
    });
    createdCreds.push({
      doc_id: docId,
      username,
      password: String(r.password || ""),
    });
  }

  if (ops.length === 0) throw new Error("Isi minimal 1 Nama Lengkap Employee.");
  await commitInChunks(ops, 15);
  return createdCreds;
}

/**
 * Bulk delete documents from any of the 6 operational collections in Firestore.
 */
export async function bulkDeleteCollectionDocsFirestore(
  colName: "opname_logs" | "dr_shipments" | "lots" | "hybrids" | "partners" | "employees" | "weekly_commitments" | "weekly_partner_reports",
  docIds: string[],
  user?: User | null,
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const uniqueIds = Array.from(
    new Set(docIds.map((id) => toValidDocId(id, "")).filter(Boolean)),
  );
  if (uniqueIds.length === 0) throw new Error("Tidak ada dokumen valid untuk dihapus.");

  const ops: any[] = uniqueIds.map((docId) => ({
    type: "delete" as const,
    colName,
    docId,
  }));

  if (colName === "lots" || colName === "dr_shipments" || colName === "opname_logs") {
    const prefix = colName === "lots" ? "LOT" : colName === "dr_shipments" ? "DR" : "LOG";
    uniqueIds.forEach((docId) => {
      const skuOp = buildSkuMetaOp(ownerUid, prefix, docId, "");
      if (skuOp) ops.push(skuOp);
    });
  }

  await commitInChunks(ops, 15);
  return uniqueIds.length;
}

/**
 * Bulk update existing Hybrid documents in Firestore /hybrids.
 */
export async function bulkUpdateHybridsFirestore(
  rows: Array<{ doc_id: string; hybrid_name: string; sku?: string | null; hadSku?: boolean; crop_type: DivisionStrict }>,
  _user?: User | null,
): Promise<number> {
  const ops = rows
    .map((r) => {
      const docId = toValidDocId(r.doc_id, "");
      const rawUpper = String(r.hybrid_name || "").trim().toUpperCase();
      const cleanName = clampStr((rawUpper.split(SKU_DELIM)[0] || rawUpper).trim(), 100);
      if (!docId || !cleanName) return null;
      const skuVal = clampStr(r.sku, 80);
      return {
        type: "update" as const,
        colName: "hybrids",
        docId,
        data: {
          hybrid_name: cleanName,
          sku: skuVal || null,
          crop_type: toStrictDivision(r.crop_type),
        },
      };
    })
    .filter((op): op is NonNullable<typeof op> => Boolean(op));

  if (ops.length === 0) throw new Error("Isi nama hybrid yang valid untuk disimpan.");
  await commitInChunks(ops, 15);
  return ops.length;
}

/**
 * Bulk update existing Lot documents in Firestore /lots.
 */
export async function bulkUpdateLotsFirestore(
  rows: Array<{
    doc_id: string;
    hybrid_id: string | null;
    sku?: string | null;
    hadSku?: boolean;
    shipping_date: string;
    exp_date: string;
    initial_dr_kg: number;
  }>,
  user?: User | null,
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const ops: any[] = [];
  const skuOps: any[] = [];

  rows
    .filter((r) => toValidDocId(r.doc_id, ""))
    .forEach((r) => {
      const lotId = toValidDocId(r.doc_id);
      const numDr = Number(r.initial_dr_kg);
      const skuVal = clampStr(r.sku, 80);
      ops.push({
        type: "update" as const,
        colName: "lots",
        docId: lotId,
        data: {
          hybrid_id: r.hybrid_id ? toValidDocId(r.hybrid_id) : null,
          sku: skuVal || null,
          shipping_date: clampStr(toIsoDateStr(r.shipping_date), 20),
          exp_date: clampStr(toIsoDateStr(r.exp_date || extractExpFromLot(lotId)), 20),
          initial_dr_kg: Number.isFinite(numDr) && numDr >= 0 ? numDr : 0,
        },
      });
      const skuOp = buildSkuMetaOp(ownerUid, "LOT", lotId, skuVal);
      if (skuOp) skuOps.push(skuOp);
    });

  if (ops.length === 0) throw new Error("Tidak ada data Lot valid untuk diperbarui.");
  await commitInChunks([...ops, ...skuOps], 15);
  return ops.length;
}

/**
 * Bulk update existing DR Shipment documents in Firestore /dr_shipments.
 */
export async function bulkUpdateDrShipmentsFirestore(
  user: User | null | undefined,
  rows: Array<{
    doc_id: string;
    shipping_date: string;
    partner_name?: string | null;
    partner_id: string | null;
    lot_no: string;
    sku?: string | null;
    hadSku?: boolean;
    exp_date: string;
    shipped_qty_kg: number;
  }>,
  existingLots: LotFsDoc[],
  existingPartners: PartnerFsDoc[],
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const existingLotIds = new Set(
    stripLocalOnlyDocs(existingLots).map((l) => toValidDocId(l.doc_id)),
  );
  const candidateMissingLots = rows
    .map((r) => toValidDocId(String(r.lot_no || "").toUpperCase(), ""))
    .filter((id) => id && !existingLotIds.has(id));
  const serverExistingLots = await resolveServerExistingDocIds("lots", candidateMissingLots);
  serverExistingLots.forEach((id) => existingLotIds.add(id));

  const newLotOps = new Map<string, any>();
  const drOps: any[] = [];
  const skuOpsMap = new Map<string, any>();

  for (const r of rows) {
    const docId = toValidDocId(r.doc_id, "");
    const lotNo = toValidDocId(String(r.lot_no || "").toUpperCase(), "");
    if (!docId || !lotNo) continue;

    const shippingDate = clampStr(parseDDMMYYYYToIso(r.shipping_date), 20, "-");
    const resolvedPartnerId = r.partner_id
      ? toValidDocId(r.partner_id)
      : await resolvePartnerIdByName(user, r.partner_name || "", existingPartners);
    const rawExpInput = String(r.exp_date || "").trim();
    const expDate = clampStr(
      rawExpInput ? parseDDMMYYYYToIso(rawExpInput) : toIsoDateStr(extractExpFromLot(lotNo)),
      20,
    );
    const numQty = Number(r.shipped_qty_kg);
    const qtyKg = Number.isFinite(numQty) && numQty >= 0 ? numQty : 0;
    const skuVal = clampStr(r.sku, 80);

    if (!existingLotIds.has(lotNo) && !newLotOps.has(lotNo)) {
      newLotOps.set(lotNo, {
        type: "create" as const,
        colName: "lots",
        docId: lotNo,
        data: {
          doc_id: lotNo,
          hybrid_id: null,
          sku: skuVal || null,
          shipping_date: shippingDate,
          exp_date: expDate,
          initial_dr_kg: qtyKg,
          ownerUid,
        },
      });
    }

    drOps.push({
      type: "update" as const,
      colName: "dr_shipments",
      docId,
      data: {
        shipping_date: shippingDate,
        partner_id: resolvedPartnerId,
        lot_no: lotNo,
        sku: skuVal || null,
        exp_date: expDate,
        shipped_qty_kg: qtyKg,
      },
    });
    const drSkuOp = buildSkuMetaOp(ownerUid, "DR", docId, skuVal);
    if (drSkuOp) skuOpsMap.set(drSkuOp.docId, drSkuOp);
  }

  if (drOps.length === 0) throw new Error("Nomor Lot wajib diisi pada DR Shipment yang diedit.");
  if (newLotOps.size > 0) await commitInChunks(Array.from(newLotOps.values()), 15);
  await commitInChunks(drOps, 15);
  if (skuOpsMap.size > 0) await commitInChunks(Array.from(skuOpsMap.values()), 15);
  return drOps.length;
}

/**
 * Bulk update existing Opname Log documents in Firestore /opname_logs.
 */
export async function bulkUpdateOpnameLogsFirestore(
  user: User | null | undefined,
  rows: Array<{
    doc_id: string;
    partner_id: string | null;
    lot_no: string;
    sku?: string | null;
    hadSku?: boolean;
    checker_id: string | null;
    crop_year: string;
    months: Partial<Record<(typeof FISCAL_MONTH_COLS)[number]["key"], MonthlyOpnameCell | null>>;
  }>,
  existingLots: LotFsDoc[],
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const existingLotIds = new Set(
    stripLocalOnlyDocs(existingLots).map((l) => toValidDocId(l.doc_id)),
  );
  const candidateMissingLots = rows
    .map((r) => toValidDocId(String(r.lot_no || "").toUpperCase(), ""))
    .filter((id) => id && !existingLotIds.has(id));
  const serverExistingLots = await resolveServerExistingDocIds("lots", candidateMissingLots);
  serverExistingLots.forEach((id) => existingLotIds.add(id));

  const newLotOps = new Map<string, any>();
  const logOps: any[] = [];
  const skuOpsMap = new Map<string, any>();

  for (const r of rows) {
    const docId = toValidDocId(r.doc_id, "");
    const lotNo = toValidDocId(String(r.lot_no || "").toUpperCase(), "");
    if (!docId || !lotNo) continue;
    const skuVal = clampStr(r.sku, 80);

    if (!existingLotIds.has(lotNo) && !newLotOps.has(lotNo)) {
      newLotOps.set(lotNo, {
        type: "create" as const,
        colName: "lots",
        docId: lotNo,
        data: {
          doc_id: lotNo,
          hybrid_id: null,
          sku: skuVal || null,
          shipping_date: "",
          exp_date: clampStr(toIsoDateStr(extractExpFromLot(lotNo)), 20),
          initial_dr_kg: 0,
          ownerUid,
        },
      });
    }

    const rawCy = clampStr(r.crop_year || "FY2026", 12, "FY2026");
    const updateData: Record<string, any> = {
      partner_id: r.partner_id ? toValidDocId(r.partner_id) : null,
      lot_no: lotNo,
      sku: skuVal || null,
      checker_id: r.checker_id ? toValidDocId(r.checker_id) : null,
      crop_year: rawCy.length >= 4 ? rawCy : "FY2026",
    };

    let runStock = 0;
    FISCAL_MONTH_COLS.forEach(({ key }) => {
      const cell = r.months[key];
      const sanitized = cell ? sanitizeMonthCell(cell, runStock) : null;
      updateData[key] = sanitized;
      if (sanitized) runStock = sanitized.stock;
    });

    logOps.push({
      type: "update" as const,
      colName: "opname_logs",
      docId,
      data: updateData,
    });
    const logSkuOp = buildSkuMetaOp(ownerUid, "LOG", docId, skuVal);
    if (logSkuOp) skuOpsMap.set(logSkuOp.docId, logSkuOp);
  }

  if (logOps.length === 0) throw new Error("Nomor Lot wajib diisi pada Opname Log yang diedit.");
  if (newLotOps.size > 0) await commitInChunks(Array.from(newLotOps.values()), 15);
  await commitInChunks(logOps, 6);
  if (skuOpsMap.size > 0) await commitInChunks(Array.from(skuOpsMap.values()), 15);
  return logOps.length;
}

/**
 * Carry over prior month stock total balances into a target month cell on existing /opname_logs
 * documents with updated_by="admin" so sales visits remain untracked until verified.
 */
export async function carryoverOpnameLogsMonthFirestore(
  items: Array<{
    doc_id: string;
    idleKg: number;
  }>,
  targetMonthKey: (typeof FISCAL_MONTH_COLS)[number]["key"],
  existingLogs?: OpnameLogFsDoc[],
): Promise<number> {
  const existingById = new Map<string, OpnameLogFsDoc>();
  (existingLogs || []).forEach((l) => {
    const id = toValidDocId(l.doc_id, "");
    if (id) existingById.set(id, l);
  });

  const ops: Array<{
    type: "update";
    colName: string;
    docId: string;
    data: Record<string, any>;
  }> = [];

  for (const item of items) {
    const docId = toValidDocId(item.doc_id, "");
    const stockKg = Math.max(0, Number(item.idleKg) || 0);
    if (!docId || stockKg <= 0) continue;

    const targetCell: MonthlyOpnameCell = {
      stock: Number(Math.min(100000000, stockKg).toFixed(4)),
      updated_by: "admin" as OpnameUpdatedBy,
    };
    const existingLog = existingById.get(docId);
    const updateData: Record<string, any> = {};
    if (existingLog) {
      updateData.partner_id = existingLog.partner_id ? toValidDocId(existingLog.partner_id) : null;
      updateData.lot_no = toValidDocId(existingLog.lot_no);
      updateData.sku = clampStr(existingLog.sku, 80) || null;
      updateData.checker_id = existingLog.checker_id ? toValidDocId(existingLog.checker_id) : null;
      updateData.crop_year = clampStr(existingLog.crop_year || "FY2026", 12, "FY2026");
      let runStock = 0;
      FISCAL_MONTH_COLS.forEach(({ key }) => {
        if (key === targetMonthKey) {
          updateData[key] = targetCell;
          runStock = targetCell.stock;
        } else {
          const sanitized = existingLog[key] ? sanitizeMonthCell(existingLog[key], runStock) : null;
          updateData[key] = sanitized;
          if (sanitized) runStock = sanitized.stock;
        }
      });
    } else {
      updateData[targetMonthKey] = targetCell;
    }

    ops.push({
      type: "update",
      colName: "opname_logs",
      docId,
      data: updateData,
    });
  }

  if (ops.length === 0) {
    throw new Error("Tidak ada lot bersaldo > 0 yang siap disalin ke bulan tujuan.");
  }

  await commitInChunks(ops, 10);
  return ops.length;
}

/**
 * Bulk update existing Partner documents in Firestore /partners.
 */
export async function bulkUpdatePartnersFirestore(
  rows: Array<{
    doc_id: string;
    partner_name: string;
    category: string;
    pic_employee_id: string | null;
    pic_name?: string | null;
    division_group: DivisionStrict;
    province: string;
    area: string;
  }>,
  existingEmployees: EmployeeFsDoc[],
  _user?: User | null,
): Promise<number> {
  const empById = new Map(existingEmployees.map((e) => [toValidDocId(e.doc_id), e]));
  const ops = rows
    .filter((r) => toValidDocId(r.doc_id, "") && clampStr(r.partner_name, 160))
    .map((r) => {
      const docId = toValidDocId(r.doc_id);
      const picId = r.pic_employee_id ? toValidDocId(r.pic_employee_id) : null;
      const picEmp = picId ? empById.get(picId) : undefined;
      return {
        type: "update" as const,
        colName: "partners",
        docId,
        data: {
          partner_name: clampStr(r.partner_name, 160),
          category: clampStr(r.category || "R1", 40),
          pic_employee_id: picId,
          pic_name: clampStr(picEmp?.full_name || r.pic_name || "", 120),
          division_group: toStrictDivision(r.division_group),
          province: clampStr(r.province, 80, "-"),
          area: clampStr(r.area || r.province, 80, "-"),
        },
      };
    });

  if (ops.length === 0) throw new Error("Nama Partner wajib diisi.");
  await commitInChunks(ops, 15);
  return ops.length;
}

/**
 * Bulk update existing Employee documents in Firestore /employees.
 */
export async function bulkUpdateEmployeesFirestore(
  rows: Array<{
    doc_id: string;
    username: string;
    full_name: string;
    position: string;
    role_level: number;
    upline_id: string | null;
    subordinate_ids?: string[];
    access_scope_ids?: string[];
    division_group: DivisionStrict | "All";
    province: string;
    area: string;
    status?: "Aktif" | "Nonaktif";
    password?: string;
  }>,
  _user?: User | null,
): Promise<Array<{ doc_id: string; username: string; password?: string }>> {
  const ops: any[] = [];
  const updatedCreds: Array<{ doc_id: string; username: string; password?: string }> = [];

  for (const r of rows) {
    const docId = toValidDocId(r.doc_id, "");
    const fullName = clampStr(r.full_name, 120);
    if (!docId || !fullName) continue;

    const username = clampStr(String(r.username || "").toLowerCase(), 80);
    const divGroup = r.division_group === "All" ? "All" : toStrictDivision(r.division_group);
    const roleLevel = Math.min(5, Math.max(1, Math.round(Number(r.role_level) || 1)));
    const subIds = (r.subordinate_ids || []).map((id) => toValidDocId(id)).slice(0, 200);
    const scopeIds = (r.access_scope_ids && r.access_scope_ids.length > 0
      ? r.access_scope_ids
      : [docId, ...subIds]
    )
      .map((id) => toValidDocId(id))
      .slice(0, 200);

    ops.push({
      type: "update" as const,
      colName: "employees",
      docId,
      data: {
        username,
        full_name: fullName,
        position: clampStr(r.position || "Business Solution", 100, "Business Solution"),
        role_level: roleLevel,
        upline_id: r.upline_id ? toValidDocId(r.upline_id) : null,
        subordinate_ids: subIds,
        access_scope_ids: scopeIds,
        division_group: divGroup,
        province: clampStr(r.province, 80, "-"),
        area: clampStr(r.area || r.province, 80, "-"),
        status: r.status === "Nonaktif" ? "Nonaktif" : "Aktif",
        ...(r.password !== undefined
          ? { password: clampStr(r.password || "", 80) }
          : {}),
      },
    });
    updatedCreds.push({
      doc_id: docId,
      username,
      password: r.password,
    });
  }

  if (ops.length === 0) throw new Error("Nama Lengkap Employee wajib diisi.");
  await commitInChunks(ops, 15);
  return updatedCreds;
}

/**
 * Lookup lot metadata purely from Firestore (or normalized in-memory snapshot) without legacy /api calls.
 */
export async function lookupLotInfoFirestore(
  lotNoInput: string,
  currentDataset?: NormalizedDataset | null,
): Promise<{
  desc: string;
  crops: string;
  drDate: string;
  expDate: string;
  aging: string;
  channel: string;
} | null> {
  const lotNo = toValidDocId(String(lotNoInput || "").trim().toUpperCase(), "");
  if (!lotNo) return null;

  let lot = currentDataset?.lots?.find(
    (l) => toValidDocId(l.doc_id) === lotNo || cleanForMatch(l.doc_id) === cleanForMatch(lotNo),
  );
  if (!lot) {
    try {
      const snap = await raceTimeout(
        fsDocExistsAndData("lots", lotNo),
        5000,
        "Timeout lookup lot",
      );
      if (snap.exists()) {
        lot = { doc_id: snap.id, ...(snap.data() as any) } as LotFsDoc;
      }
    } catch {
      return null;
    }
  }
  if (!lot) return null;

  let hybrid = lot.hybrid_id
    ? currentDataset?.hybrids?.find((h) => toValidDocId(h.doc_id) === toValidDocId(lot!.hybrid_id!))
    : undefined;
  if (!hybrid && lot.hybrid_id) {
    try {
      const hybSnap = await raceTimeout(
        fsDocExistsAndData("hybrids", toValidDocId(lot.hybrid_id)),
        5000,
        "Timeout lookup hybrid",
      );
      if (hybSnap.exists()) {
        hybrid = unpackHybridDoc({ doc_id: hybSnap.id, ...(hybSnap.data() as any) });
      }
    } catch {
      // ignore optional hybrid lookup error
    }
  }

  let aging = "-";
  if (lot.shipping_date && lot.shipping_date !== "N/A" && lot.shipping_date !== "-") {
    const startMs = new Date(lot.shipping_date).getTime();
    if (!isNaN(startMs)) {
      const m = Math.round((Date.now() - startMs) / (1000 * 3600 * 24) / 30.416);
      aging = String(Math.max(0, m));
    }
  }

  const drDate = lot.shipping_date ? formatToDDMMYYYY(lot.shipping_date) : "N/A";
  const expDate = lot.exp_date ? formatToDDMMYYYY(lot.exp_date) : extractExpFromLot(lotNo);

  return {
    desc: hybrid?.hybrid_name || "",
    crops: hybrid?.crop_type || "",
    drDate,
    expDate,
    aging,
    channel: "",
  };
}

/**
 * Pure-Firestore monthly consolidation: carries over the latest prior month idle stock
 * into targetMonthCalendarIdx (JS 0..11) for opname logs not yet verified by sales in that month.
 */
export async function consolidateOpnameMonthFirestore(
  targetMonthCalendarIdx: number,
  dataset: NormalizedDataset,
): Promise<{ updatedCount: number }> {
  const targetFiscalIdx = FISCAL_MONTH_COLS.findIndex((m) => m.mIdx === targetMonthCalendarIdx);
  if (targetFiscalIdx < 0) {
    throw new Error("Bulan tujuan konsolidasi tidak valid.");
  }
  const targetCol = FISCAL_MONTH_COLS[targetFiscalIdx];

  const itemsToCarry: Array<{ doc_id: string; idleKg: number }> = [];
  for (const log of dataset.opname_logs || []) {
    const existingTarget = log[targetCol.key];
    if (existingTarget && normalizeOpnameUpdatedBy(existingTarget.updated_by) === "sales") {
      continue;
    }

    let runningStock = 0;
    let foundPrior = false;
    for (let i = 0; i < targetFiscalIdx; i++) {
      const priorCell = log[FISCAL_MONTH_COLS[i].key];
      if (priorCell) {
        runningStock = computeCellEndingStock(priorCell, runningStock);
        foundPrior = true;
      }
    }

    if (foundPrior && runningStock > 0) {
      itemsToCarry.push({ doc_id: log.doc_id, idleKg: runningStock });
    }
  }

  if (itemsToCarry.length === 0) {
    return { updatedCount: 0 };
  }

  const updatedCount = await carryoverOpnameLogsMonthFirestore(
    itemsToCarry,
    targetCol.key,
    dataset.opname_logs,
  );
  return { updatedCount };
}

/**
 * Pure-Firestore move of an opname log's latest monthly input cell to a target calendar month (0..11).
 */
export async function moveOpnameLogMonthFirestore(
  rowNumberOrDocId: number | string,
  targetMonthCalendarIdx: number,
  dataset: NormalizedDataset,
): Promise<void> {
  const targetCol = FISCAL_MONTH_COLS.find((m) => m.mIdx === targetMonthCalendarIdx);
  if (!targetCol) {
    throw new Error("Bulan tujuan tidak valid.");
  }

  const targetLog =
    typeof rowNumberOrDocId === "number"
      ? dataset.opname_logs[rowNumberOrDocId - 1]
      : dataset.opname_logs.find((l) => l.doc_id === String(rowNumberOrDocId));
  if (!targetLog) {
    throw new Error("Dokumen Opname Log tidak ditemukan di Firestore.");
  }

  let sourceKey: (typeof FISCAL_MONTH_COLS)[number]["key"] | null = null;
  let sourceCell: MonthlyOpnameCell | null = null;
  for (let i = FISCAL_MONTH_COLS.length - 1; i >= 0; i--) {
    const k = FISCAL_MONTH_COLS[i].key;
    const cell = targetLog[k];
    if (cell) {
      sourceKey = k;
      sourceCell = cell;
      break;
    }
  }

  if (!sourceKey || !sourceCell) {
    throw new Error("Baris tidak memiliki data bulan yang dapat dipindahkan.");
  }
  if (sourceKey === targetCol.key) {
    return;
  }

  const path = `opname_logs/${toValidDocId(targetLog.doc_id)}`;
  let runningBeforeSource = 0;
  for (const { key } of FISCAL_MONTH_COLS) {
    if (key === sourceKey) break;
    if (targetLog[key]) {
      runningBeforeSource = computeCellEndingStock(targetLog[key], runningBeforeSource);
    }
  }
  const sanitizedCell = sanitizeMonthCell(sourceCell, runningBeforeSource);
  const payload: Record<string, any> = {
    partner_id: targetLog.partner_id ? toValidDocId(targetLog.partner_id) : null,
    lot_no: toValidDocId(targetLog.lot_no),
    sku: clampStr(targetLog.sku, 80) || null,
    checker_id: targetLog.checker_id ? toValidDocId(targetLog.checker_id) : null,
    crop_year: clampStr(targetLog.crop_year || "FY2026", 12, "FY2026"),
    updatedAt: serverTimestamp(),
  };
  let runStock = 0;
  FISCAL_MONTH_COLS.forEach(({ key }) => {
    if (key === sourceKey) {
      payload[key] = null;
    } else if (key === targetCol.key) {
      payload[key] = sanitizedCell;
      if (sanitizedCell) runStock = sanitizedCell.stock;
    } else {
      const s = targetLog[key] ? sanitizeMonthCell(targetLog[key], runStock) : null;
      payload[key] = s;
      if (s) runStock = s.stock;
    }
  });

  try {
    await raceTimeout(
      fsUpdateDoc("opname_logs", toValidDocId(targetLog.doc_id), payload),
      12000,
      "Koneksi lambat / timeout saat memindahkan bulan opname.",
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Save or update manual 4-week (w1..w4) date ranges for a fiscal crop year in /week_configs/{configId}.
 */
export async function saveWeekConfigFirestore(
  user: User | null | undefined,
  config: WeekConfigFsDoc,
): Promise<WeekConfigFsDoc> {
  const ownerUid = user?.uid || "public";
  const normalized = normalizeWeekConfigDoc(config, config?.crop_year || "FY2026");
  const docId = toValidDocId(normalized.doc_id || normalized.crop_year, "FY2026");
  const path = `week_configs/${docId}`;

  try {
    const snap = await raceTimeout(
      fsDocExistsAndData("week_configs", docId),
      8000,
      "Koneksi lambat / timeout saat memeriksa konfigurasi minggu.",
    );
    if (snap.exists()) {
      await raceTimeout(
        fsUpdateDoc("week_configs", docId, {
          crop_year: normalized.crop_year,
          months: normalized.months,
          updatedAt: serverTimestamp(),
        }),
        12000,
        "Koneksi lambat / timeout saat memperbarui konfigurasi minggu.",
      );
    } else {
      await raceTimeout(
        fsSetDoc("week_configs", docId, {
          doc_id: docId,
          crop_year: normalized.crop_year,
          months: normalized.months,
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        12000,
        "Koneksi lambat / timeout saat menyimpan konfigurasi minggu.",
      );
    }
    return { ...normalized, doc_id: docId };
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch (wrappedErr: any) {
      if (isPermissionDeniedError(wrappedErr) && wrappedErr && typeof wrappedErr === "object") {
        wrappedErr.diagnosticMessage = `Penyimpanan week_configs/${docId} ditolak Rules di Firebase Console (${firebaseConfig.projectId}). Klik Lihat Rules / Copy Rules → Buka Console Rules → Paste & Publish Rules terbaru di sana.`;
        wrappedErr.diagnosticDetail = `path=${path}; auth=${user?.uid || "none"}; project=${firebaseConfig.projectId}`;
      }
      throw wrappedErr;
    }
  }
}

const clampCommitmentWeight = (raw: any): number => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Number(Math.min(100000000, n).toFixed(4));
};

/**
 * Bulk add (or upsert by month_key + hybrid_name + area) WeeklyCommitment rows in /weekly_commitments.
 */
export async function bulkAddWeeklyCommitmentsFirestore(
  user: User | null | undefined,
  rows: Array<{
    area: string;
    crop_type?: DivisionStrict | string;
    hybrid_name: string;
    month_key: FiscalMonthKey | string;
    w1: number;
    w2: number;
    w3: number;
    w4: number;
    actual_w1?: number;
    actual_w2?: number;
    actual_w3?: number;
    actual_w4?: number;
  }>,
  existingCommitments: WeeklyCommitmentFsDoc[],
  existingHybrids: HybridFsDoc[],
): Promise<number> {
  const ownerUid = user?.uid || "public";
  const existingIds = new Set(existingCommitments.map((c) => toValidDocId(c.doc_id)));
  const existingByKey = new Map(
    existingCommitments.map((c) => [
      `${c.month_key}__${cleanForMatch(c.hybrid_name)}__${cleanForMatch(c.area)}`,
      c,
    ]),
  );
  const hybridByClean = new Map(existingHybrids.map((h) => [cleanForMatch(h.hybrid_name), h]));

  const opsMap = new Map<string, any>();

  for (const r of rows) {
    const cleanHybridName = clampStr(String(r.hybrid_name || "").trim().toUpperCase(), 100);
    const cleanArea = clampStr(String(r.area || "").trim(), 80);
    if (!cleanHybridName || !cleanArea) continue;

    const monthKey = normalizeMonthKey(r.month_key, "apr");
    const matchedHybrid = hybridByClean.get(cleanForMatch(cleanHybridName));
    const resolvedCropType = toStrictDivision(r.crop_type || matchedHybrid?.crop_type || "Field Corn");
    const w1 = clampCommitmentWeight(r.w1);
    const w2 = clampCommitmentWeight(r.w2);
    const w3 = clampCommitmentWeight(r.w3);
    const w4 = clampCommitmentWeight(r.w4);
    const actual_w1 = clampCommitmentWeight(r.actual_w1);
    const actual_w2 = clampCommitmentWeight(r.actual_w2);
    const actual_w3 = clampCommitmentWeight(r.actual_w3);
    const actual_w4 = clampCommitmentWeight(r.actual_w4);

    const compositeKey = `${monthKey}__${cleanForMatch(cleanHybridName)}__${cleanForMatch(cleanArea)}`;
    const existingDoc = existingByKey.get(compositeKey);

    if (existingDoc) {
      opsMap.set(existingDoc.doc_id, {
        type: "update" as const,
        colName: "weekly_commitments",
        docId: existingDoc.doc_id,
        data: {
          area: cleanArea,
          crop_type: resolvedCropType,
          hybrid_name: cleanHybridName,
          month_key: monthKey,
          w1,
          w2,
          w3,
          w4,
          actual_w1,
          actual_w2,
          actual_w3,
          actual_w4,
        },
      });
      continue;
    }

    let docId = generateUniqueFsId("CMT");
    while (existingIds.has(docId)) {
      docId = generateUniqueFsId("CMT");
    }
    existingIds.add(docId);

    const newDoc: WeeklyCommitmentFsDoc = {
      doc_id: docId,
      area: cleanArea,
      crop_type: resolvedCropType,
      hybrid_name: cleanHybridName,
      month_key: monthKey,
      w1,
      w2,
      w3,
      w4,
      actual_w1,
      actual_w2,
      actual_w3,
      actual_w4,
    };
    existingByKey.set(compositeKey, newDoc);

    opsMap.set(docId, {
      type: "create" as const,
      colName: "weekly_commitments",
      docId,
      data: {
        ...newDoc,
        ownerUid,
      },
    });
  }

  const ops = Array.from(opsMap.values());
  if (ops.length === 0) {
    throw new Error("Isi minimal 1 baris dengan nama hybrid dan area yang valid.");
  }
  await commitInChunks(ops, 15);
  return ops.length;
}

/**
 * Bulk update existing WeeklyCommitment documents in /weekly_commitments.
 */
export async function bulkUpdateWeeklyCommitmentsFirestore(
  rows: Array<{
    doc_id: string;
    area: string;
    crop_type?: DivisionStrict | string;
    hybrid_name: string;
    month_key: FiscalMonthKey | string;
    w1: number;
    w2: number;
    w3: number;
    w4: number;
    actual_w1?: number;
    actual_w2?: number;
    actual_w3?: number;
    actual_w4?: number;
  }>,
  existingHybrids: HybridFsDoc[],
  _user?: User | null,
): Promise<number> {
  const hybridByClean = new Map(existingHybrids.map((h) => [cleanForMatch(h.hybrid_name), h]));

  const ops = rows
    .filter((r) => toValidDocId(r.doc_id, "") && clampStr(r.hybrid_name, 100) && clampStr(r.area, 80))
    .map((r) => {
      const cleanHybridName = clampStr(String(r.hybrid_name || "").trim().toUpperCase(), 100);
      const matchedHybrid = hybridByClean.get(cleanForMatch(cleanHybridName));
      return {
        type: "update" as const,
        colName: "weekly_commitments",
        docId: toValidDocId(r.doc_id),
        data: {
          area: clampStr(r.area, 80),
          crop_type: toStrictDivision(r.crop_type || matchedHybrid?.crop_type || "Field Corn"),
          hybrid_name: cleanHybridName,
          month_key: normalizeMonthKey(r.month_key, "apr"),
          w1: clampCommitmentWeight(r.w1),
          w2: clampCommitmentWeight(r.w2),
          w3: clampCommitmentWeight(r.w3),
          w4: clampCommitmentWeight(r.w4),
          actual_w1: clampCommitmentWeight(r.actual_w1),
          actual_w2: clampCommitmentWeight(r.actual_w2),
          actual_w3: clampCommitmentWeight(r.actual_w3),
          actual_w4: clampCommitmentWeight(r.actual_w4),
        },
      };
    });

  if (ops.length === 0) {
    throw new Error("Isi nama hybrid dan area yang valid untuk diperbarui.");
  }
  await commitInChunks(ops, 15);
  return ops.length;
}

export interface LotAdjustmentInputRow {
  rowKey: string;
  sourceType: "dr" | "opname" | "lot" | "new";
  drDocId?: string | null;
  originalLotNo?: string | null;
  originalQty?: number | null;
  originalStockQty?: number | null;
  originalPartnerId?: string | null;
  originalEmployeeName?: string | null;
  lotNo: string;
  employeeName: string;
  qtyKg: number;
  channelName: string;
  shippingDate: string;
  expDate: string;
  hybridId?: string | null;
  hybridName?: string | null;
  sku?: string | null;
}

export interface LotAdjustmentResult {
  updatedDr: number;
  createdDr: number;
  updatedLots: number;
  createdLots: number;
  updatedPartners: number;
  createdPartners: number;
  createdHybrids: number;
  updatedOpnameLogs: number;
  touchedLotNos: string[];
  touchedDrIds: string[];
}

/**
 * Batch save editable lot adjustment rows across /partners, /lots, /dr_shipments,
 * and optionally synchronize partner/employee/qty changes to matching /opname_logs.
 * Respects Firestore rules staging & server-existence verification.
 */
export async function saveLotAdjustmentsFirestore(
  user: User | null | undefined,
  rows: LotAdjustmentInputRow[],
  dataset: NormalizedDataset,
  options?: {
    syncOpnameLogs?: boolean;
  },
): Promise<LotAdjustmentResult> {
  if (!rows || rows.length === 0) {
    throw new Error("Tidak ada baris adjustment untuk disimpan.");
  }

  const ownerUid = user?.uid || "public";
  const existingPartners = stripLocalOnlyDocs(dataset.partners);
  const existingEmployees = stripLocalOnlyDocs(dataset.employees);
  const existingHybrids = stripLocalOnlyDocs(dataset.hybrids);
  const existingLots = stripLocalOnlyDocs(dataset.lots);
  const existingDrShipments = stripLocalOnlyDocs(dataset.dr_shipments);
  const existingOpnameLogs = stripLocalOnlyDocs(dataset.opname_logs);

  const empByCleanName = new Map<string, EmployeeFsDoc>();
  const empById = new Map<string, EmployeeFsDoc>();
  existingEmployees.forEach((emp) => {
    const clean = cleanForMatch(emp.full_name || "");
    if (clean && !empByCleanName.has(clean)) empByCleanName.set(clean, emp);
    const id = toValidDocId(emp.doc_id, "");
    if (id) empById.set(id, emp);
  });

  const partnerByCleanName = new Map<string, PartnerFsDoc>();
  const partnerById = new Map<string, PartnerFsDoc>();
  existingPartners.forEach((p) => {
    const clean = cleanForMatch(p.partner_name || "");
    if (clean && !partnerByCleanName.has(clean)) partnerByCleanName.set(clean, p);
    const id = toValidDocId(p.doc_id, "");
    if (id) partnerById.set(id, p);
  });

  const lotById = new Map<string, LotFsDoc>();
  existingLots.forEach((l) => {
    const id = toValidDocId(l.doc_id, "");
    if (id) lotById.set(id, l);
  });

  const drById = new Map<string, DrShipmentFsDoc>();
  existingDrShipments.forEach((d) => {
    const id = toValidDocId(d.doc_id, "");
    if (id) drById.set(id, d);
  });

  const hybridIdsAll = new Set(
    existingHybrids.map((h) => toValidDocId(h.doc_id, "")).filter(Boolean),
  );
  const hybridById = new Map<string, HybridFsDoc>();
  const hybridByCleanName = new Map<string, HybridFsDoc>();
  const skuToHybridMap = new Map<string, { hybrid: HybridFsDoc; sku: string }>();

  const registerSkuTokens = (rawSku: string | null | undefined, hyb: HybridFsDoc) => {
    const full = String(rawSku || "").trim();
    if (!full) return;
    const tokens = full
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (!tokens.includes(full)) tokens.unshift(full);
    tokens.forEach((tok) => {
      const cleanSku = cleanForMatch(tok);
      if (cleanSku && !skuToHybridMap.has(cleanSku)) {
        skuToHybridMap.set(cleanSku, { hybrid: hyb, sku: tok });
      }
    });
  };

  existingHybrids.forEach((h) => {
    const id = toValidDocId(h.doc_id, "");
    if (id) hybridById.set(id, h);
    const clean = cleanForMatch(h.hybrid_name || "");
    if (clean && !hybridByCleanName.has(clean)) hybridByCleanName.set(clean, h);
    registerSkuTokens(h.sku, h);
  });

  existingLots.forEach((l) => {
    if (!l.sku || !l.hybrid_id) return;
    const h = hybridById.get(toValidDocId(l.hybrid_id, ""));
    if (h) registerSkuTokens(l.sku, h);
  });
  existingDrShipments.forEach((d) => {
    if (!d.sku || !d.lot_no) return;
    const lot = lotById.get(toValidDocId(d.lot_no, ""));
    const h = lot?.hybrid_id ? hybridById.get(toValidDocId(lot.hybrid_id, "")) : null;
    if (h) registerSkuTokens(d.sku, h);
  });
  existingOpnameLogs.forEach((o) => {
    if (!o.sku || !o.lot_no) return;
    const lot = lotById.get(toValidDocId(o.lot_no, ""));
    const h = lot?.hybrid_id ? hybridById.get(toValidDocId(lot.hybrid_id, "")) : null;
    if (h) registerSkuTokens(o.sku, h);
  });

  const nowLocal = new Date();
  const todayFallbackIso = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, "0")}-${String(nowLocal.getDate()).padStart(2, "0")}`;

  // Normalize rows first & resolve target employee / channel / hybrid / sku / lot values
  const normalizedRows = rows.map((row, idx) => {
    const lotNo = toValidDocId(String(row.lotNo || "").trim().toUpperCase(), "");
    if (!lotNo) {
      throw new Error(`Baris ${idx + 1}: Nomor Lot tidak boleh kosong atau hanya berisi karakter tidak valid.`);
    }
    const rawShipping = parseDDMMYYYYToIso(row.shippingDate || "");
    const shippingDate = clampStr(rawShipping || todayFallbackIso, 20, todayFallbackIso);
    const rawExp = row.expDate ? parseDDMMYYYYToIso(row.expDate) : toIsoDateStr(extractExpFromLot(lotNo));
    const expDate = clampStr(rawExp, 20);
    const numQty = Number(row.qtyKg);
    if (!Number.isFinite(numQty) || numQty < 0) {
      throw new Error(`Baris ${idx + 1} (${lotNo}): Qty harus berupa angka >= 0.`);
    }
    const qtyKg = Number(numQty.toFixed(4));
    const channelName = clampStr(String(row.channelName || "").trim(), 160);
    const employeeName = clampStr(String(row.employeeName || "").trim(), 120);
    const matchedEmp = employeeName ? empByCleanName.get(cleanForMatch(employeeName)) || null : null;

    const rawHybridOrSku = clampStr(String(row.hybridName || "").trim().toUpperCase(), 100);
    let resolvedHybridName = rawHybridOrSku;
    let resolvedHybridId = row.hybridId ? toValidDocId(row.hybridId, "") : null;
    let resolvedSku = clampStr(row.sku, 80) || null;

    if (rawHybridOrSku) {
      const cleanInput = cleanForMatch(rawHybridOrSku);
      const matchedByName = hybridByCleanName.get(cleanInput);
      if (matchedByName) {
        resolvedHybridId = toValidDocId(matchedByName.doc_id, "");
        resolvedHybridName = clampStr(matchedByName.hybrid_name, 100);
        if (!resolvedSku && matchedByName.sku) {
          const firstTok = String(matchedByName.sku).split(",")[0]?.trim();
          resolvedSku = clampStr(firstTok, 80) || null;
        }
      } else {
        const matchedBySku = skuToHybridMap.get(cleanInput);
        if (matchedBySku) {
          resolvedHybridId = toValidDocId(matchedBySku.hybrid.doc_id, "");
          resolvedHybridName = clampStr(matchedBySku.hybrid.hybrid_name, 100);
          resolvedSku = clampStr(row.sku || matchedBySku.sku || rawHybridOrSku, 80) || null;
        }
      }
    } else if (resolvedHybridId && hybridById.has(resolvedHybridId)) {
      const hObj = hybridById.get(resolvedHybridId)!;
      resolvedHybridName = clampStr(hObj.hybrid_name, 100);
    }

    return {
      ...row,
      lotNo,
      originalLotNo: row.originalLotNo
        ? toValidDocId(String(row.originalLotNo).trim().toUpperCase(), "")
        : lotNo,
      drDocId: row.drDocId ? toValidDocId(row.drDocId, "") : null,
      shippingDate,
      expDate,
      qtyKg,
      channelName,
      employeeName,
      matchedEmp,
      sku: resolvedSku,
      hybridName: resolvedHybridName,
      hybridId: resolvedHybridId,
      drTargetQtyKg: qtyKg,
    };
  });

  // -------------------------------------------------------------------------
  // STAGE 0: Resolve / Create Hybrids (/hybrids/{doc_id}) if hybridName entered
  // -------------------------------------------------------------------------
  const hybridOpsMap = new Map<string, any>();
  for (const r of normalizedRows) {
    if (!r.hybridName) continue;
    const cleanHyb = cleanForMatch(r.hybridName);
    const matched =
      hybridByCleanName.get(cleanHyb) ||
      (r.hybridId ? hybridById.get(r.hybridId) : null) ||
      skuToHybridMap.get(cleanHyb)?.hybrid;
    if (matched) {
      r.hybridId = toValidDocId(matched.doc_id, "");
      continue;
    }
    let newHybId = generateUniqueFsId("HYB");
    while (hybridIdsAll.has(newHybId) || hybridOpsMap.has(newHybId)) {
      newHybId = generateUniqueFsId("HYB");
    }
    hybridIdsAll.add(newHybId);
    const cropType = toStrictDivision(
      r.matchedEmp?.division_group && r.matchedEmp.division_group !== "All"
        ? r.matchedEmp.division_group
        : "Field Corn",
    );
    const newHybDoc: HybridFsDoc = {
      doc_id: newHybId,
      hybrid_name: r.hybridName,
      ...(r.sku ? { sku: r.sku } : {}),
      crop_type: cropType,
    };
    hybridById.set(newHybId, newHybDoc);
    hybridByCleanName.set(cleanHyb, newHybDoc);
    r.hybridId = newHybId;
    hybridOpsMap.set(newHybId, {
      type: "create" as const,
      colName: "hybrids",
      docId: newHybId,
      data: {
        doc_id: newHybId,
        hybrid_name: r.hybridName,
        sku: r.sku || null,
        crop_type: cropType,
        ownerUid,
      },
    });
  }
  const createdHybrids = hybridOpsMap.size;
  if (createdHybrids > 0) {
    await commitInChunks(Array.from(hybridOpsMap.values()), 15);
  }

  // -------------------------------------------------------------------------
  // STAGE 1: Resolve / Create / Update Partners (and verify referenced Employees)
  // -------------------------------------------------------------------------
  const candidateEmpIds = normalizedRows
    .map((r) => (r.matchedEmp ? toValidDocId(r.matchedEmp.doc_id, "") : ""))
    .filter(Boolean);
  const existingEmpIdsOnServer = await resolveServerExistingDocIds("employees", candidateEmpIds);

  const partnerOpsMap = new Map<string, any>();
  const resolvedPartnerIdsByRowKey = new Map<string, string | null>();
  const createdPartnerIdsSet = new Set<string>();
  const updatedPartnerIdsSet = new Set<string>();

  for (const r of normalizedRows) {
    if (!r.channelName) {
      resolvedPartnerIdsByRowKey.set(r.rowKey, null);
      continue;
    }

    const cleanCh = cleanForMatch(r.channelName);
    let existingPartner = partnerByCleanName.get(cleanCh) || null;
    if (!existingPartner && r.originalPartnerId) {
      const byOrig = partnerById.get(toValidDocId(r.originalPartnerId, ""));
      if (byOrig && cleanForMatch(byOrig.partner_name) === cleanCh) {
        existingPartner = byOrig;
      }
    }

    const picEmpId =
      r.matchedEmp && existingEmpIdsOnServer.has(toValidDocId(r.matchedEmp.doc_id, ""))
        ? toValidDocId(r.matchedEmp.doc_id, "")
        : null;
    const picDisplayName = clampStr(
      r.matchedEmp?.full_name || r.employeeName || existingPartner?.pic_name || "-",
      120,
      "-",
    );

    if (existingPartner) {
      const pid = toValidDocId(existingPartner.doc_id, "");
      resolvedPartnerIdsByRowKey.set(r.rowKey, pid);

      // Update partner PIC only if employee was explicitly modified (or filled on an empty/new row)
      const employeeChanged = r.originalEmployeeName
        ? cleanForMatch(r.employeeName) !== cleanForMatch(r.originalEmployeeName)
        : cleanForMatch(r.employeeName) !== cleanForMatch(existingPartner.pic_name || "");

      if (r.employeeName && employeeChanged && !partnerOpsMap.has(pid)) {
        const nextPicEmpId =
          picEmpId ||
          (existingPartner.pic_employee_id ? toValidDocId(existingPartner.pic_employee_id, "") : null);
        partnerOpsMap.set(pid, {
          type: "update" as const,
          colName: "partners",
          docId: pid,
          data: {
            partner_name: clampStr(existingPartner.partner_name || r.channelName.toUpperCase(), 160),
            category: clampStr(existingPartner.category || "R1", 40, "R1"),
            pic_employee_id: nextPicEmpId,
            pic_name: picDisplayName,
            division_group: toStrictDivision(
              r.matchedEmp?.division_group && r.matchedEmp.division_group !== "All"
                ? r.matchedEmp.division_group
                : existingPartner.division_group,
            ),
            province: clampStr(existingPartner.province || r.matchedEmp?.province || "-", 80),
            area: clampStr(existingPartner.area || r.matchedEmp?.area || "-", 80),
          },
        });
        updatedPartnerIdsSet.add(pid);
      }
    } else {
      let newPid = generateUniqueFsId("PRT");
      while (partnerById.has(newPid) || partnerOpsMap.has(newPid)) {
        newPid = generateUniqueFsId("PRT");
      }
      const newPartnerObj: PartnerFsDoc = {
        doc_id: newPid,
        partner_name: clampStr(r.channelName.toUpperCase(), 160),
        category: "R1",
        pic_employee_id: picEmpId,
        pic_name: picDisplayName,
        division_group: toStrictDivision(
          r.matchedEmp?.division_group && r.matchedEmp.division_group !== "All"
            ? r.matchedEmp.division_group
            : "Field Corn",
        ),
        province: clampStr(r.matchedEmp?.province || "-", 80),
        area: clampStr(r.matchedEmp?.area || "-", 80),
      };
      partnerByCleanName.set(cleanCh, newPartnerObj);
      partnerById.set(newPid, newPartnerObj);
      resolvedPartnerIdsByRowKey.set(r.rowKey, newPid);
      partnerOpsMap.set(newPid, {
        type: "create" as const,
        colName: "partners",
        docId: newPid,
        data: {
          ...newPartnerObj,
          ownerUid,
        },
      });
      createdPartnerIdsSet.add(newPid);
    }
  }

  // Double-check server existence for any partner ops marked update/create
  if (partnerOpsMap.size > 0) {
    const partnerServerExisting = await resolveServerExistingDocIds(
      "partners",
      Array.from(partnerOpsMap.keys()),
    );
    partnerOpsMap.forEach((op, pid) => {
      if (op.type === "update" && !partnerServerExisting.has(pid)) {
        op.type = "create";
        op.data = { doc_id: pid, ...op.data, ownerUid };
        updatedPartnerIdsSet.delete(pid);
        createdPartnerIdsSet.add(pid);
      } else if (op.type === "create" && partnerServerExisting.has(pid)) {
        op.type = "update";
        createdPartnerIdsSet.delete(pid);
        updatedPartnerIdsSet.add(pid);
      }
    });
    await commitInChunks(Array.from(partnerOpsMap.values()), 15);
  }

  // -------------------------------------------------------------------------
  // STAGE 2: Verify existing DR docs & recompute / save Lots (/lots/{lotNo})
  // -------------------------------------------------------------------------
  const candidateDrIds = normalizedRows
    .map((r) => r.drDocId || "")
    .filter(Boolean);
  const existingDrIdsOnServer = await resolveServerExistingDocIds("dr_shipments", candidateDrIds);

  const replacedDrIds = new Set<string>();
  normalizedRows.forEach((r) => {
    if (r.drDocId && existingDrIdsOnServer.has(r.drDocId)) {
      replacedDrIds.add(r.drDocId);
      const existingDr = drById.get(r.drDocId);
      // When row originated from opname (in + idle total stock), adjust existing DR qty by the stock delta
      // instead of clobbering historical shipped_qty_kg with remaining stock.
      if (r.sourceType === "opname" && existingDr) {
        const baseDrQty = Number(existingDr.shipped_qty_kg ?? 0);
        const baseStock =
          r.originalStockQty !== null &&
          r.originalStockQty !== undefined &&
          Number.isFinite(Number(r.originalStockQty))
            ? Number(r.originalStockQty)
            : r.originalQty !== null && r.originalQty !== undefined
              ? Number(r.originalQty)
              : 0;
        const delta = Number((r.qtyKg - baseStock).toFixed(4));
        r.drTargetQtyKg = Math.max(0, Number((baseDrQty + delta).toFixed(4)));
      }
    }
  });

  // Collect all affected lot_nos (both target lotNo and any renamed originalLotNo)
  const affectedLotNos = new Set<string>();
  normalizedRows.forEach((r) => {
    affectedLotNos.add(r.lotNo);
    if (r.originalLotNo) affectedLotNos.add(r.originalLotNo);
  });

  const existingLotIdsOnServer = await resolveServerExistingDocIds(
    "lots",
    Array.from(affectedLotNos),
  );
  const candidateHybridIds = Array.from(affectedLotNos)
    .map((lotNo) => {
      const fromRow = normalizedRows.find((r) => r.lotNo === lotNo)?.hybridId;
      const fromLot = lotById.get(lotNo)?.hybrid_id;
      return toValidDocId(fromRow || fromLot || "", "");
    })
    .filter((id) => Boolean(id) && hybridIdsAll.has(id));
  const existingHybridIdsOnServer = await resolveServerExistingDocIds(
    "hybrids",
    candidateHybridIds,
  );

  // Sum untouched DR qty per lot + adjusted/new DR rows qty per lot
  const lotTotalQtyMap = new Map<string, number>();
  existingDrShipments.forEach((dr) => {
    const drId = toValidDocId(dr.doc_id, "");
    if (replacedDrIds.has(drId)) return;
    const lotNo = toValidDocId(dr.lot_no, "");
    if (!lotNo || !affectedLotNos.has(lotNo)) return;
    lotTotalQtyMap.set(lotNo, (lotTotalQtyMap.get(lotNo) || 0) + (Number(dr.shipped_qty_kg) || 0));
  });

  normalizedRows.forEach((r) => {
    lotTotalQtyMap.set(r.lotNo, (lotTotalQtyMap.get(r.lotNo) || 0) + r.drTargetQtyKg);
  });

  const lotOps: any[] = [];
  let updatedLots = 0;
  let createdLots = 0;

  for (const lotNo of affectedLotNos) {
    const rowsForLot = normalizedRows.filter((r) => r.lotNo === lotNo);
    const existingLot = lotById.get(lotNo);
    const existsOnServer = existingLotIdsOnServer.has(lotNo);

    // If this lotNo was only affected because a row renamed AWAY from it and there are 0 rows left,
    // only update its initial_dr_kg if it exists on server.
    if (rowsForLot.length === 0) {
      if (existsOnServer && existingLot) {
        const nextTotal = Number((lotTotalQtyMap.get(lotNo) || 0).toFixed(4));
        lotOps.push({
          type: "update" as const,
          colName: "lots",
          docId: lotNo,
          data: {
            hybrid_id: existingLot.hybrid_id || null,
            sku: existingLot.sku || null,
            shipping_date: clampStr(toIsoDateStr(existingLot.shipping_date || ""), 20),
            exp_date: clampStr(toIsoDateStr(existingLot.exp_date || extractExpFromLot(lotNo)), 20),
            initial_dr_kg: Math.max(0, nextTotal),
          },
        });
        updatedLots++;
      }
      continue;
    }

    const totalDrKg = Number(Math.max(0, lotTotalQtyMap.get(lotNo) || 0).toFixed(4));
    const sortedShipDates = rowsForLot
      .map((r) => r.shippingDate)
      .filter(Boolean)
      .sort();
    const chosenShipDate = sortedShipDates[0] || clampStr(toIsoDateStr(existingLot?.shipping_date || ""), 20);
    const chosenExpDate =
      rowsForLot.map((r) => r.expDate).find(Boolean) ||
      clampStr(toIsoDateStr(existingLot?.exp_date || extractExpFromLot(lotNo)), 20);
    const chosenSku =
      rowsForLot.map((r) => r.sku).find(Boolean) ||
      clampStr(existingLot?.sku, 80) ||
      null;
    const rawHybridId =
      rowsForLot.map((r) => r.hybridId).find(Boolean) ||
      (existingLot?.hybrid_id ? toValidDocId(existingLot.hybrid_id, "") : null);
    const safeHybridId =
      rawHybridId && existingHybridIdsOnServer.has(rawHybridId) ? rawHybridId : null;

    if (existsOnServer) {
      lotOps.push({
        type: "update" as const,
        colName: "lots",
        docId: lotNo,
        data: {
          hybrid_id: safeHybridId,
          sku: chosenSku,
          shipping_date: chosenShipDate,
          exp_date: chosenExpDate,
          initial_dr_kg: totalDrKg,
        },
      });
      updatedLots++;
    } else {
      lotOps.push({
        type: "create" as const,
        colName: "lots",
        docId: lotNo,
        data: {
          doc_id: lotNo,
          hybrid_id: safeHybridId,
          sku: chosenSku,
          shipping_date: chosenShipDate,
          exp_date: chosenExpDate,
          initial_dr_kg: totalDrKg,
          ownerUid,
        },
      });
      createdLots++;
    }
  }

  if (lotOps.length > 0) {
    await commitInChunks(lotOps, 15);
  }

  // -------------------------------------------------------------------------
  // STAGE 3: Save DR Shipments (/dr_shipments/{drId})
  // -------------------------------------------------------------------------
  const existingDrIdsAll = new Set(existingDrShipments.map((d) => toValidDocId(d.doc_id, "")));
  const drOps: any[] = [];
  const touchedDrIds: string[] = [];
  let updatedDr = 0;
  let createdDr = 0;

  for (const r of normalizedRows) {
    const partnerId = resolvedPartnerIdsByRowKey.get(r.rowKey) ?? null;
    const partnerObj = partnerId ? partnerById.get(partnerId) : null;
    const existingDr = r.drDocId ? drById.get(r.drDocId) : null;
    const isExistingOnServer = Boolean(r.drDocId && existingDrIdsOnServer.has(r.drDocId));

    if (isExistingOnServer && r.drDocId) {
      drOps.push({
        type: "update" as const,
        colName: "dr_shipments",
        docId: r.drDocId,
        data: {
          shipping_date: r.shippingDate,
          partner_id: partnerId,
          lot_no: r.lotNo,
          sku: r.sku || existingDr?.sku || null,
          customer_name: clampStr(partnerObj?.partner_name || r.channelName.toUpperCase() || (existingDr as any)?.customer_name || "", 160) || null,
          province: clampStr(partnerObj?.province || (existingDr as any)?.province || "", 80) || null,
          exp_date: r.expDate,
          shipped_qty_kg: r.drTargetQtyKg,
        },
      });
      touchedDrIds.push(r.drDocId);
      updatedDr++;
    } else if (r.sourceType !== "opname") {
      let newDrId = generateUniqueFsId("DR");
      while (existingDrIdsAll.has(newDrId)) {
        newDrId = generateUniqueFsId("DR");
      }
      existingDrIdsAll.add(newDrId);
      drOps.push({
        type: "create" as const,
        colName: "dr_shipments",
        docId: newDrId,
        data: {
          doc_id: newDrId,
          shipping_date: r.shippingDate,
          partner_id: partnerId,
          lot_no: r.lotNo,
          sku: r.sku || lotById.get(r.lotNo)?.sku || null,
          customer_name: clampStr(partnerObj?.partner_name || r.channelName.toUpperCase() || "", 160) || null,
          province: clampStr(partnerObj?.province || "", 80) || null,
          exp_date: r.expDate,
          shipped_qty_kg: r.drTargetQtyKg,
          ownerUid,
        },
      });
      touchedDrIds.push(newDrId);
      createdDr++;
    } else {
      touchedDrIds.push("");
    }
  }

  if (drOps.length > 0) {
    await commitInChunks(drOps, 15);
  }

  // -------------------------------------------------------------------------
  // STAGE 4 (Optional): Sync Employee/Channel/Qty changes to matching Opname Logs
  // -------------------------------------------------------------------------
  let updatedOpnameLogs = 0;
  if (options?.syncOpnameLogs) {
    const candidateOpnameLogs: Array<{
      log: OpnameLogFsDoc;
      partnerId: string | null;
      checkerId: string | null;
      lotNo: string;
      sku: string | null;
      qtyDelta: number;
    }> = [];

    for (const r of normalizedRows) {
      const targetPartnerId = resolvedPartnerIdsByRowKey.get(r.rowKey) ?? null;
      const targetCheckerId =
        r.matchedEmp && existingEmpIdsOnServer.has(toValidDocId(r.matchedEmp.doc_id, ""))
          ? toValidDocId(r.matchedEmp.doc_id, "")
          : null;
      const origPartnerId = r.originalPartnerId ? toValidDocId(r.originalPartnerId, "") : null;

      const logsForLot = existingOpnameLogs.filter((l) => {
        const logLot = toValidDocId(l.lot_no, "");
        return logLot === r.originalLotNo || logLot === r.lotNo;
      });
      const filterPartnerId = origPartnerId || targetPartnerId;
      const partnerMatchedLogs = filterPartnerId
        ? logsForLot.filter((l) => l.partner_id && toValidDocId(l.partner_id, "") === filterPartnerId)
        : [];
      const matchingLogs =
        partnerMatchedLogs.length > 0
          ? partnerMatchedLogs
          : !filterPartnerId && logsForLot.length === 1
            ? logsForLot
            : [];

      const baselineQty =
        r.originalStockQty !== null &&
        r.originalStockQty !== undefined &&
        Number.isFinite(Number(r.originalStockQty))
          ? Number(r.originalStockQty)
          : r.originalQty !== null &&
              r.originalQty !== undefined &&
              Number.isFinite(Number(r.originalQty))
            ? Number(r.originalQty)
            : null;
      const qtyDelta =
        baselineQty !== null ? Number((r.qtyKg - baselineQty).toFixed(4)) : 0;

      matchingLogs.forEach((log) => {
        candidateOpnameLogs.push({
          log,
          partnerId: targetPartnerId ?? (log.partner_id ? toValidDocId(log.partner_id, "") : null),
          checkerId: targetCheckerId ?? (log.checker_id ? toValidDocId(log.checker_id, "") : null),
          lotNo: r.lotNo,
          sku: r.sku || clampStr(log.sku, 80) || null,
          qtyDelta: matchingLogs.length === 1 ? qtyDelta : 0,
        });
      });
    }

    if (candidateOpnameLogs.length > 0) {
      const uniqueLogIds = Array.from(
        new Set(candidateOpnameLogs.map((c) => toValidDocId(c.log.doc_id, "")).filter(Boolean)),
      );
      const serverLogIds = await resolveServerExistingDocIds("opname_logs", uniqueLogIds);
      const opnameOpsMap = new Map<string, any>();

      for (const item of candidateOpnameLogs) {
        const logId = toValidDocId(item.log.doc_id, "");
        if (!logId || !serverLogIds.has(logId) || opnameOpsMap.has(logId)) continue;

        const updatePayload: Record<string, any> = {
          partner_id: item.partnerId,
          lot_no: item.lotNo,
          checker_id: item.checkerId,
          sku: item.sku,
        };

        // Adjust the latest non-empty fiscal month total stock directly by qtyDelta
        if (Math.abs(item.qtyDelta) > 0.0001) {
          let latestKey: FiscalMonthKey | null = null;
          let runningStock = 0;
          let latestStock = 0;
          FISCAL_MONTH_COLS.forEach(({ key }) => {
            if (item.log[key]) {
              latestKey = key;
              runningStock = computeCellEndingStock(item.log[key], runningStock);
              latestStock = runningStock;
            }
          });
          if (latestKey && item.log[latestKey]) {
            const targetTotal = Math.max(
              0,
              Math.min(100000000, Number((latestStock + item.qtyDelta).toFixed(4))),
            );
            updatePayload[latestKey] = {
              stock: targetTotal,
              updated_by: "admin",
            };
          }
        }

        opnameOpsMap.set(logId, {
          type: "update" as const,
          colName: "opname_logs",
          docId: logId,
          data: updatePayload,
        });
      }

      if (opnameOpsMap.size > 0) {
        const ops = Array.from(opnameOpsMap.values());
        await commitInChunks(ops, 15);
        updatedOpnameLogs = ops.length;
      }
    }
  }

  return {
    updatedDr,
    createdDr,
    updatedLots,
    createdLots,
    updatedPartners: updatedPartnerIdsSet.size,
    createdPartners: createdPartnerIdsSet.size,
    createdHybrids,
    updatedOpnameLogs,
    touchedLotNos: Array.from(affectedLotNos),
    touchedDrIds,
  };
}

/**
 * Save or update a weekly partner+hybrid progress cell (w1..w4, ignoring lot numbers)
 * into /weekly_partner_reports/{partner_id}__{hybrid_id}__{crop_year}.
 * Automatically ensures the hybrid exists in /hybrids so existsAfter FK checks succeed.
 */
export async function saveWeeklyPartnerReportCellFirestore(
  user: User | null | undefined,
  params: {
    partnerId: string;
    partnerName?: string;
    hybridId?: string | null;
    hybridName: string;
    cropType?: DivisionStrict | string;
    employeeId?: string | null;
    checkerName?: string;
    monthKey: FiscalMonthKey;
    weekKey: WeekKey;
    inKg: number;
    pogKg: number;
    visitDate: string;
    openingStock?: number;
    cropYear?: string;
    currentDataset: NormalizedDataset;
  },
): Promise<{
  reportDoc: WeeklyPartnerReportFsDoc;
  createdHybrid?: HybridFsDoc;
}> {
  const ownerUid = user?.uid || "public";
  const cropYear = clampStr(params.cropYear || "FY2026", 12, "FY2026");

  // Resolve valid partner_id (must exist in /partners)
  let resolvedPartnerId = params.partnerId ? toValidDocId(params.partnerId, "") : "";
  if (!resolvedPartnerId && params.partnerName) {
    const cleanP = cleanForMatch(params.partnerName);
    const matched = params.currentDataset.partners.find(
      (p) => cleanForMatch(p.partner_name) === cleanP,
    );
    if (matched) resolvedPartnerId = toValidDocId(matched.doc_id, "");
  }
  if (!resolvedPartnerId) {
    throw new Error(
      `Partner/Mitra "${params.partnerName || "-"}" belum terdaftar di database Partners Firestore. Tambahkan mitra terlebih dahulu di menu Partner.`,
    );
  }

  // Resolve or create valid hybrid_id in /hybrids
  const cleanHybridName = clampStr(String(params.hybridName || "").trim().toUpperCase(), 100);
  if (!cleanHybridName) {
    throw new Error("Nama Hybrid / Varietas wajib dipilih sebelum menyimpan laporan mingguan.");
  }

  const realHybrids = stripLocalOnlyDocs(params.currentDataset.hybrids);
  let matchedHybrid =
    (params.hybridId
      ? realHybrids.find((h) => toValidDocId(h.doc_id) === toValidDocId(params.hybridId || ""))
      : undefined) ||
    realHybrids.find((h) => cleanForMatch(h.hybrid_name) === cleanForMatch(cleanHybridName));

  let createdHybrid: HybridFsDoc | undefined;
  let resolvedHybridId = matchedHybrid ? toValidDocId(matchedHybrid.doc_id) : "";

  if (!resolvedHybridId) {
    const newHybId = generateUniqueFsId("HYB");
    const newHybridDoc: HybridFsDoc = {
      doc_id: newHybId,
      hybrid_name: cleanHybridName,
      crop_type: toStrictDivision(params.cropType),
    };
    try {
      await raceTimeout(
        fsSetDoc("hybrids", newHybId, {
          doc_id: newHybId,
          hybrid_name: newHybridDoc.hybrid_name,
          sku: null,
          crop_type: newHybridDoc.crop_type,
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        10000,
        "Timeout saat mendaftarkan varietas hybrid baru.",
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `hybrids/${newHybId}`);
    }
    createdHybrid = newHybridDoc;
    resolvedHybridId = newHybId;
  }

  // Resolve optional employee_id
  let resolvedEmployeeId: string | null = params.employeeId
    ? toValidDocId(params.employeeId, "") || null
    : null;
  if (!resolvedEmployeeId && params.checkerName) {
    const cleanChk = cleanForMatch(params.checkerName);
    const matchedEmp = params.currentDataset.employees.find(
      (e) =>
        cleanForMatch(e.full_name) === cleanChk ||
        cleanForMatch(e.username) === cleanChk,
    );
    if (matchedEmp) resolvedEmployeeId = toValidDocId(matchedEmp.doc_id, "") || null;
  }
  if (resolvedEmployeeId) {
    const existsInDataset = params.currentDataset.employees.some(
      (e) => !(e as any)?._localOnly && toValidDocId(e.doc_id) === resolvedEmployeeId,
    );
    if (!existsInDataset) resolvedEmployeeId = null;
  }

  const reportDocId = buildWeeklyPartnerReportDocId(resolvedPartnerId, resolvedHybridId, cropYear);
  const reportRef = isLocalDbOnlyMode() ? null : doc(db, "weekly_partner_reports", reportDocId);

  // Cache-first existence & existing doc lookup (saves reads)
  let rawExisting: Record<string, any> | null = null;
  const cachedInMemory = (params.currentDataset.weekly_partner_reports || []).find(
    (r) => toValidDocId(r.doc_id) === reportDocId,
  );
  if (cachedInMemory) {
    rawExisting = { ...cachedInMemory };
  }

  let existsOnServer = false;
  if (isBundleModeActive()) {
    const bundledReport = getBundledItem("weekly_partner_reports", reportDocId);
    if (bundledReport) {
      existsOnServer = true;
      rawExisting = { doc_id: reportDocId, ...bundledReport };
    }
  } else if (isLocalDbOnlyMode()) {
    const localDoc = await fetchLocalDbDoc<Record<string, any>>("weekly_partner_reports", reportDocId);
    if (localDoc) {
      existsOnServer = true;
      rawExisting = { doc_id: reportDocId, ...localDoc };
    }
  } else if (reportRef) {
    try {
      const localCached = await readCachedDoc<Record<string, any>>("weekly_partner_reports", reportDocId);
      if (localCached) {
        existsOnServer = true;
        rawExisting = { doc_id: reportDocId, ...localCached };
      } else {
        const cachedSnap = await getDocFromCache(reportRef);
        if (cachedSnap.exists()) {
          existsOnServer = true;
          rawExisting = { doc_id: reportDocId, ...(cachedSnap.data() as Record<string, any>) };
        }
      }
    } catch {
      // ignore cache miss
    }
    if (!existsOnServer && !isFirestoreQuotaCooldownActive()) {
      try {
        const liveSnap = await raceTimeout(
          getDoc(reportRef),
          6000,
          `Timeout memeriksa weekly_partner_reports/${reportDocId}`,
        );
        if (liveSnap.exists()) {
          existsOnServer = true;
          rawExisting = { doc_id: reportDocId, ...(liveSnap.data() as Record<string, any>) };
        }
      } catch (err) {
        if (isQuotaExceededError(err)) markFirestoreQuotaExceeded();
        existsOnServer = Boolean(cachedInMemory);
      }
    } else if (!existsOnServer) {
      existsOnServer = Boolean(cachedInMemory);
    }
  }

  const prevMonth = sanitizeWeeklyPartnerReportMonth(rawExisting?.[params.monthKey]);
  const prevWeeks: Partial<Record<WeekKey, WeeklyPartnerReportWeekCell>> = {};
  WEEK_KEYS.forEach((wk) => {
    if (prevMonth?.[wk]) prevWeeks[wk] = prevMonth[wk]!;
  });

  const cleanIn = Math.max(0, Number(Number(params.inKg || 0).toFixed(4)));
  const cleanPog = Math.max(0, Number(Number(params.pogKg || 0).toFixed(4)));
  const nextWeeks: Partial<Record<WeekKey, WeeklyPartnerReportWeekCell>> = {
    ...prevWeeks,
    [params.weekKey]: {
      in: cleanIn,
      pog: cleanPog,
      ending: 0,
      visit_date: clampStr(toIsoDateStr(params.visitDate) || "", 20),
      updated_by: "sales",
    },
  };

  const openingStock =
    params.openingStock !== undefined && Number.isFinite(Number(params.openingStock))
      ? Math.max(0, Number(params.openingStock))
      : prevMonth?.opening_stock ?? 0;

  // Editing weekly numbers keeps month status "open" until reconciled with month-end lot opname
  const updatedMonthCell = computeWeeklyPartnerReportMonthTotals({
    weeks: nextWeeks,
    openingStock,
    status: "open",
    reconciledAt: null,
  });

  const firestoreMonthPayload: Record<string, any> = {
    opening_stock: updatedMonthCell.opening_stock ?? 0,
    total_in: updatedMonthCell.total_in,
    total_pog: updatedMonthCell.total_pog,
    ending_stock: updatedMonthCell.ending_stock,
    status: "open",
    reconciled_at: null,
  };
  WEEK_KEYS.forEach((wk) => {
    if (updatedMonthCell[wk]) {
      firestoreMonthPayload[wk] = updatedMonthCell[wk];
    }
  });

  try {
    if (existsOnServer) {
      await raceTimeout(
        fsUpdateDoc("weekly_partner_reports", reportDocId, {
          partner_id: resolvedPartnerId,
          hybrid_id: resolvedHybridId,
          employee_id: resolvedEmployeeId ?? rawExisting?.employee_id ?? null,
          crop_year: cropYear,
          [params.monthKey]: firestoreMonthPayload,
          updatedAt: serverTimestamp(),
        }),
        12000,
        "Timeout saat memperbarui laporan mingguan.",
      );
    } else {
      const createPayload: Record<string, any> = {
        doc_id: reportDocId,
        partner_id: resolvedPartnerId,
        hybrid_id: resolvedHybridId,
        employee_id: resolvedEmployeeId,
        crop_year: cropYear,
        [params.monthKey]: firestoreMonthPayload,
        ownerUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await raceTimeout(
        fsSetDoc("weekly_partner_reports", reportDocId, createPayload),
        12000,
        "Timeout saat menyimpan laporan mingguan.",
      );
    }
  } catch (err: any) {
    try {
      handleFirestoreError(
        err,
        existsOnServer ? OperationType.UPDATE : OperationType.CREATE,
        `weekly_partner_reports/${reportDocId}`,
      );
    } catch (wrappedErr: any) {
      if (isPermissionDeniedError(wrappedErr) && wrappedErr && typeof wrappedErr === "object") {
        wrappedErr.diagnosticMessage = `Penyimpanan weekly_partner_reports/${reportDocId} ditolak Rules di Firebase Console (${firebaseConfig.projectId}). Klik Lihat Rules / Copy Rules → Buka Console Rules → Paste & Publish Rules terbaru.`;
        wrappedErr.diagnosticDetail = `path=weekly_partner_reports/${reportDocId}; auth=${user?.uid || "none"}; project=${firebaseConfig.projectId}`;
      }
      throw wrappedErr;
    }
  }

  const normalizedDoc = normalizeWeeklyPartnerReportDoc({
    ...(rawExisting || {}),
    doc_id: reportDocId,
    partner_id: resolvedPartnerId,
    hybrid_id: resolvedHybridId,
    employee_id: resolvedEmployeeId ?? rawExisting?.employee_id ?? null,
    crop_year: cropYear,
    [params.monthKey]: updatedMonthCell,
  });

  return { reportDoc: normalizedDoc, createdHybrid };
}

/**
 * Month-end strict reconciliation (manual edit rule):
 * Verifies total weekly In & POG (W1..W4 without lot) === sum of per-Lot opname In & POG
 * for (partnerId, hybridId, monthKey).
 * Blocks closing if selisih !== 0; on exact match, optionally saves dirty lot items and atomically
 * marks weekly_partner_reports.{monthKey}.status = "reconciled" with reconciled_at = serverTimestamp().
 */
export async function reconcileMonthEndPartnerHybridFirestore(
  user: User | null | undefined,
  params: {
    partnerId: string;
    kioskName: string;
    checkerName: string;
    hybridId: string;
    hybridName: string;
    monthKey: FiscalMonthKey;
    cropYear?: string;
    partnerHybridLotRows: Array<Record<string, any>>;
    dirtyItemsForPartnerHybrid?: Array<Record<string, any>>;
    allowAggregateHybridMatch?: boolean;
    extraDirtyLotGroups?: Array<{
      kioskName: string;
      items: Array<Record<string, any>>;
    }>;
    currentDataset: NormalizedDataset;
  },
): Promise<{
  reportDoc: WeeklyPartnerReportFsDoc;
  reconciliation: PartnerHybridReconciliationResult;
}> {
  const ownerUid = user?.uid || "public";
  const cropYear = clampStr(params.cropYear || "FY2026", 12, "FY2026");
  const partnerId = toValidDocId(params.partnerId, "");
  const hybridId = toValidDocId(params.hybridId, "");
  if (!partnerId || !hybridId) {
    throw new Error("Partner ID dan Hybrid ID wajib valid untuk rekonsiliasi akhir bulan.");
  }

  const reportDocId = buildWeeklyPartnerReportDocId(partnerId, hybridId, cropYear);
  const weeklyDoc = (params.currentDataset.weekly_partner_reports || []).find(
    (r) => toValidDocId(r.doc_id) === reportDocId,
  );
  const weeklyMonth = weeklyDoc?.[params.monthKey];

  const computedOpening = computePartnerHybridOpeningStock({
    monthKey: params.monthKey,
    partnerLotRows: params.partnerHybridLotRows,
    weeklyDoc,
  });
  const openingStockKg =
    computedOpening > 0
      ? computedOpening
      : Number(weeklyMonth?.opening_stock || 0);

  const reconciliation = computePartnerHybridReconciliation({
    weeklyMonth,
    lotRowsForPartnerHybrid: params.partnerHybridLotRows,
    monthKey: params.monthKey,
    openingStockKg,
  });

  if (!reconciliation.hasWeeklyReport) {
    throw new Error(
      `Belum ada laporan mingguan (W1–W4) untuk ${params.hybridName} di ${params.kioskName} bulan ${params.monthKey.toUpperCase()}.`,
    );
  }

  if (!reconciliation.isMatched && !params.allowAggregateHybridMatch) {
    const fmtDiff = (v: number) => `${v > 0 ? "+" : ""}${v} Kg`;
    throw new Error(
      `Rekonsiliasi ditolak: Terdapat selisih untuk ${params.hybridName} bulan ${params.monthKey.toUpperCase()} — ` +
        `Selisih Total LOT: ${fmtDiff(reconciliation.selisihLotKg)} (Stok Akhir Mingguan ${reconciliation.weeklyEndingKg} Kg vs Total LOT ${reconciliation.lotEndingKg} Kg). ` +
        `Sesuaikan manual di W4 (Input Mingguan) atau Qty per Lot hingga selisih = 0 Kg.`,
    );
  }

  // Save dirty lot items first (if any) before committing reconciled status
  const dirtyLots = (params.dirtyItemsForPartnerHybrid || []).filter(
    (i) => i.isNew || i.isEdited || String(i.condition || "").trim().toLowerCase() === "habis",
  );
  if (dirtyLots.length > 0) {
    await saveBatchActivityToFirestore(user, {
      kioskName: params.kioskName,
      checkerName: params.checkerName,
      items: dirtyLots,
      currentDataset: params.currentDataset,
    });
  }
  for (const grp of params.extraDirtyLotGroups || []) {
    const grpDirty = (grp.items || []).filter(
      (i) => i.isNew || i.isEdited || String(i.condition || "").trim().toLowerCase() === "habis",
    );
    if (grpDirty.length > 0) {
      await saveBatchActivityToFirestore(user, {
        kioskName: grp.kioskName,
        checkerName: params.checkerName,
        items: grpDirty,
        currentDataset: params.currentDataset,
      });
    }
  }

  // Atomic batch write updating weekly_partner_reports month status = "reconciled" + serverTimestamp()
  const reportRef = isLocalDbOnlyMode() ? null : doc(db, "weekly_partner_reports", reportDocId);
  let existsOnServer = Boolean(weeklyDoc);
  if (!existsOnServer) {
    if (isBundleModeActive()) {
      existsOnServer = Boolean(getBundledItem("weekly_partner_reports", reportDocId));
    } else if (isLocalDbOnlyMode()) {
      const localDoc = await fetchLocalDbDoc("weekly_partner_reports", reportDocId);
      existsOnServer = Boolean(localDoc);
    } else if (reportRef) {
      try {
        const localDoc = await readCachedDoc("weekly_partner_reports", reportDocId);
        if (localDoc) {
          existsOnServer = true;
        } else {
          const snap = await getDocFromCache(reportRef);
          existsOnServer = snap.exists();
        }
      } catch {
        if (!isFirestoreQuotaCooldownActive()) {
          try {
            const live = await getDoc(reportRef);
            existsOnServer = live.exists();
          } catch (err) {
            if (isQuotaExceededError(err)) markFirestoreQuotaExceeded();
            existsOnServer = false;
          }
        }
      }
    }
  }

  const prevWeeks: Partial<Record<WeekKey, WeeklyPartnerReportWeekCell>> = {};
  WEEK_KEYS.forEach((wk) => {
    if (weeklyMonth?.[wk]) prevWeeks[wk] = weeklyMonth[wk]!;
  });

  const reconciledMonthLocal = computeWeeklyPartnerReportMonthTotals({
    weeks: prevWeeks,
    openingStock: weeklyMonth?.opening_stock ?? 0,
    status: "reconciled",
    reconciledAt: new Date().toISOString(),
  });

  const firestoreMonthPayload: Record<string, any> = {
    opening_stock: reconciledMonthLocal.opening_stock ?? 0,
    total_in: reconciledMonthLocal.total_in,
    total_pog: reconciledMonthLocal.total_pog,
    ending_stock: reconciledMonthLocal.ending_stock,
    status: "reconciled",
    reconciled_at: serverTimestamp(),
  };
  WEEK_KEYS.forEach((wk) => {
    if (reconciledMonthLocal[wk]) {
      firestoreMonthPayload[wk] = reconciledMonthLocal[wk];
    }
  });

  try {
    if (isBundleModeActive() || isLocalDbOnlyMode()) {
      if (existsOnServer) {
        await fsUpdateDoc("weekly_partner_reports", reportDocId, {
          partner_id: partnerId,
          hybrid_id: hybridId,
          employee_id: weeklyDoc?.employee_id ?? null,
          crop_year: cropYear,
          [params.monthKey]: firestoreMonthPayload,
          updatedAt: serverTimestamp(),
        });
      } else {
        await fsSetDoc("weekly_partner_reports", reportDocId, {
          doc_id: reportDocId,
          partner_id: partnerId,
          hybrid_id: hybridId,
          employee_id: null,
          crop_year: cropYear,
          [params.monthKey]: firestoreMonthPayload,
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else if (reportRef) {
      const batch = writeBatch(db);
      if (existsOnServer) {
        batch.update(reportRef, {
          partner_id: partnerId,
          hybrid_id: hybridId,
          employee_id: weeklyDoc?.employee_id ?? null,
          crop_year: cropYear,
          [params.monthKey]: firestoreMonthPayload,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(reportRef, {
          doc_id: reportDocId,
          partner_id: partnerId,
          hybrid_id: hybridId,
          employee_id: null,
          crop_year: cropYear,
          [params.monthKey]: firestoreMonthPayload,
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await raceTimeout(
        batch.commit(),
        12000,
        "Timeout saat melakukan closing & rekonsiliasi akhir bulan.",
      );
    }
  } catch (err: any) {
    try {
      handleFirestoreError(
        err,
        existsOnServer ? OperationType.UPDATE : OperationType.CREATE,
        `weekly_partner_reports/${reportDocId}`,
      );
    } catch (wrappedErr: any) {
      if (isPermissionDeniedError(wrappedErr) && wrappedErr && typeof wrappedErr === "object") {
        wrappedErr.diagnosticMessage = `Rekonsiliasi weekly_partner_reports/${reportDocId} ditolak Rules di Firebase Console (${firebaseConfig.projectId}). Publikasikan Rules terbaru terlebih dahulu.`;
        wrappedErr.diagnosticDetail = `path=weekly_partner_reports/${reportDocId}; auth=${user?.uid || "none"}`;
      }
      throw wrappedErr;
    }
  }

  const updatedDoc = normalizeWeeklyPartnerReportDoc({
    ...(weeklyDoc || {}),
    doc_id: reportDocId,
    partner_id: partnerId,
    hybrid_id: hybridId,
    employee_id: weeklyDoc?.employee_id ?? null,
    crop_year: cropYear,
    [params.monthKey]: reconciledMonthLocal,
  });

  return { reportDoc: updatedDoc, reconciliation };
}

export type LoginMethodType =
  | "google_admin"
  | "employee_selector"
  | "role_shortcut"
  | "credential";

export interface LoginLogFsDoc {
  doc_id: string;
  user_key: string;
  display_name: string;
  position: string;
  division_group: "Field Corn" | "Fresh Corn" | "Vegetables" | "All";
  login_method: LoginMethodType;
  login_count: number;
  last_login_at: string | null;
  last_active_at: string | null;
  created_at?: string | null;
  source?: "firestore" | "local";
}

export function getLocalDateKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const LOGIN_LOG_COOLDOWN_MS = 30 * 60 * 1000;
const ACTIVE_LOG_COOLDOWN_MS = 15 * 60 * 1000;
const LOGIN_LOG_THROTTLE_KEY = `radar_login_throttle_v1_${firebaseConfig.projectId}_${firebaseConfig.firestoreDatabaseId || "default"}`;
const ACTIVE_LOG_THROTTLE_KEY = `radar_active_throttle_v1_${firebaseConfig.projectId}_${firebaseConfig.firestoreDatabaseId || "default"}`;
const LOCAL_LOGIN_LOGS_KEY = `radar_local_login_logs_v1_${firebaseConfig.projectId}_${firebaseConfig.firestoreDatabaseId || "default"}`;

function readLocalLoginLogsMap(): Record<string, LoginLogFsDoc> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(LOCAL_LOGIN_LOGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalLoginLogsMap(map: Record<string, LoginLogFsDoc>): void {
  if (typeof localStorage === "undefined") return;
  try {
    const entries = Object.entries(map)
      .sort((a, b) =>
        String(b[1]?.last_active_at || b[1]?.last_login_at || "").localeCompare(
          String(a[1]?.last_active_at || a[1]?.last_login_at || ""),
        ),
      )
      .slice(0, 200);
    localStorage.setItem(LOCAL_LOGIN_LOGS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

function readThrottleMap(storageKey: string): Record<string, number> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeThrottleTimestamp(storageKey: string, docId: string, ts: number): void {
  if (typeof localStorage === "undefined") return;
  try {
    const map = readThrottleMap(storageKey);
    map[docId] = ts;
    localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLoginActivityThrottle(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(LOGIN_LOG_THROTTLE_KEY);
    localStorage.removeItem(ACTIVE_LOG_THROTTLE_KEY);
  } catch {
    // ignore storage errors
  }
}

function toIsoFromFsTs(val: any): string | null {
  if (!val) return null;
  if (typeof val === "string") return val;
  if (typeof val?.toDate === "function") {
    try {
      return val.toDate().toISOString();
    } catch {
      return null;
    }
  }
  if (typeof val?.seconds === "number") {
    return new Date(val.seconds * 1000).toISOString();
  }
  return null;
}

function normalizeLoginDivision(raw?: string | null): "Field Corn" | "Fresh Corn" | "Vegetables" | "All" {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s === "all" || s === "semua") return "All";
  return toStrictDivision(raw);
}

/**
 * Mencatat login user dengan arsitektur super ringan:
 * - 1 dokumen per user (doc_id deterministik) sehingga total dokumen tidak membengkak.
 * - Cooldown 30 menit di hari yang sama (reset otomatis tiap pergantian hari 00:00 / logout).
 * - Langsung updateDoc dengan increment(1) (0 read) lalu fallback setDoc bila dokumen belum ada.
 */
export async function recordUserLoginActivity(params: {
  user: User | null;
  docIdHint?: string;
  userKey: string;
  displayName: string;
  position: string;
  divisionGroup?: string | null;
  loginMethod: LoginMethodType;
  force?: boolean;
}): Promise<void> {
  const cleanKey = clampStr(params.userKey, 80);
  if (!cleanKey || cleanKey.toLowerCase() === "public") return;

  const docId = toValidDocId(
    `login_${String(params.docIdHint || cleanKey).toLowerCase()}`,
    "LOGIN_USER",
  );
  const displayName = clampStr(params.displayName, 120, cleanKey);
  const position = clampStr(params.position, 100, "Business Solution");
  const divisionGroup = normalizeLoginDivision(params.divisionGroup);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const throttleMap = readThrottleMap(LOGIN_LOG_THROTTLE_KEY);
  const lastMs = Number(throttleMap[docId] || 0);
  const isSameDay =
    lastMs > 0 && getLocalDateKey(new Date(lastMs)) === getLocalDateKey(new Date(nowMs));
  const withinCooldown =
    !params.force && isSameDay && lastMs > 0 && nowMs - lastMs < LOGIN_LOG_COOLDOWN_MS;

  const localMap = readLocalLoginLogsMap();
  const prevLocal = localMap[docId];
  localMap[docId] = {
    doc_id: docId,
    user_key: cleanKey,
    display_name: displayName,
    position,
    division_group: divisionGroup,
    login_method: params.loginMethod,
    login_count: withinCooldown
      ? Math.max(1, prevLocal?.login_count || 1)
      : (prevLocal?.login_count || 0) + 1,
    last_login_at: withinCooldown ? prevLocal?.last_login_at || nowIso : nowIso,
    last_active_at: nowIso,
    created_at: prevLocal?.created_at || nowIso,
    source: prevLocal?.source || "local",
  };
  writeLocalLoginLogsMap(localMap);

  if (withinCooldown) return;
  if (!isLocalDbOnlyMode()) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (isFirestoreQuotaCooldownActive()) return;
  }

  const docRef = isLocalDbOnlyMode() ? null : doc(db, "login_logs", docId);
  try {
    await raceTimeout(
      isLocalDbOnlyMode() || !docRef
        ? fsUpdateDoc(
            "login_logs",
            docId,
            {
              user_key: cleanKey,
              display_name: displayName,
              position,
              division_group: divisionGroup,
              login_method: params.loginMethod,
              login_count: increment(1),
              last_login_at: serverTimestamp(),
              last_active_at: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
            { strictUpdate: true },
          )
        : updateDoc(docRef, {
            user_key: cleanKey,
            display_name: displayName,
            position,
            division_group: divisionGroup,
            login_method: params.loginMethod,
            login_count: increment(1),
            last_login_at: serverTimestamp(),
            last_active_at: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
      5000,
      "Timeout update login log",
    );
    writeThrottleTimestamp(LOGIN_LOG_THROTTLE_KEY, docId, nowMs);
    writeThrottleTimestamp(ACTIVE_LOG_THROTTLE_KEY, docId, nowMs);
    localMap[docId] = { ...localMap[docId], source: "firestore" };
    writeLocalLoginLogsMap(localMap);
  } catch (err: any) {
    if (isQuotaExceededError(err)) {
      markFirestoreQuotaExceeded();
      return;
    }
    const code = String(err?.code || "").toLowerCase();
    const msg = String(err?.message || "").toLowerCase();
    if (code === "not-found" || msg.includes("no document to update")) {
      try {
        const ownerUid = toValidDocId(params.user?.uid || "public", "public");
        await raceTimeout(
          fsSetDoc("login_logs", docId, {
            doc_id: docId,
            user_key: cleanKey,
            display_name: displayName,
            position,
            division_group: divisionGroup,
            login_method: params.loginMethod,
            login_count: 1,
            last_login_at: serverTimestamp(),
            last_active_at: serverTimestamp(),
            ownerUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
          5000,
          "Timeout create login log",
        );
        writeThrottleTimestamp(LOGIN_LOG_THROTTLE_KEY, docId, nowMs);
        writeThrottleTimestamp(ACTIVE_LOG_THROTTLE_KEY, docId, nowMs);
        localMap[docId] = { ...localMap[docId], login_count: 1, source: "firestore" };
        writeLocalLoginLogsMap(localMap);
      } catch {
        // Fallback diam-diam ke cache lokal agar alur login user tidak terganggu
      }
    }
    // Permission denied / offline / quota: tetap aman dengan fallback lokal
  }
}

/**
 * Memperbarui timestamp terakhir aktif user secara hemat kuota:
 * - Cache lokal diperbarui instan (0 biaya).
 * - Penulisan ke Firestore di-throttle maksimal 1x setiap 15 menit per user (0 read, 1 write kecil).
 */
export async function touchUserLastActive(params: {
  docIdHint?: string;
  userKey: string;
  force?: boolean;
}): Promise<void> {
  const cleanKey = clampStr(params.userKey, 80);
  if (!cleanKey || cleanKey.toLowerCase() === "public") return;

  const docId = toValidDocId(
    `login_${String(params.docIdHint || cleanKey).toLowerCase()}`,
    "LOGIN_USER",
  );
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const localMap = readLocalLoginLogsMap();
  if (localMap[docId]) {
    localMap[docId] = {
      ...localMap[docId],
      last_active_at: nowIso,
    };
    writeLocalLoginLogsMap(localMap);
  }

  const activeThrottle = readThrottleMap(ACTIVE_LOG_THROTTLE_KEY);
  const lastActiveMs = Number(activeThrottle[docId] || 0);
  if (!params.force && lastActiveMs > 0 && nowMs - lastActiveMs < ACTIVE_LOG_COOLDOWN_MS) {
    return;
  }

  if (!isLocalDbOnlyMode()) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (isFirestoreQuotaCooldownActive()) return;
  }

  try {
    await raceTimeout(
      fsUpdateDoc(
        "login_logs",
        docId,
        {
          last_active_at: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { strictUpdate: true },
      ),
      4500,
      "Timeout update last_active_at",
    );
    writeThrottleTimestamp(ACTIVE_LOG_THROTTLE_KEY, docId, nowMs);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markFirestoreQuotaExceeded();
    }
    // Abaikan diam-diam bila dokumen belum ada / offline / rules belum diperbarui
  }
}

export async function fetchLoginLogsFirestore(limitCount = 100): Promise<{
  logs: LoginLogFsDoc[];
  rulesBlocked: boolean;
  fromLocalFallback: boolean;
}> {
  const localList = Object.values(readLocalLoginLogsMap()).sort((a, b) =>
    String(b.last_active_at || b.last_login_at || "").localeCompare(
      String(a.last_active_at || a.last_login_at || ""),
    ),
  );

  if (isLocalDbOnlyMode()) {
    try {
      const docs = await fetchLocalDbCollection<any>("login_logs");
      const byId = new Map<string, LoginLogFsDoc>();
      docs
        .map((data) => {
          const docId = String(data.doc_id || "");
          const lastLoginIso = toIsoFromFsTs(data.last_login_at) || toIsoFromFsTs(data.updatedAt);
          const lastActiveIso =
            toIsoFromFsTs(data.last_active_at) || lastLoginIso || toIsoFromFsTs(data.updatedAt);
          return {
            doc_id: docId,
            user_key: String(data.user_key || docId),
            display_name: String(data.display_name || data.user_key || "-"),
            position: String(data.position || "-"),
            division_group: normalizeLoginDivision(data.division_group),
            login_method: (data.login_method || "employee_selector") as LoginMethodType,
            login_count: Number(data.login_count || 1),
            last_login_at: lastLoginIso,
            last_active_at: lastActiveIso,
            created_at: toIsoFromFsTs(data.createdAt),
            source: "firestore" as const,
          };
        })
        .sort((a, b) =>
          String(b.last_login_at || b.last_active_at || "").localeCompare(
            String(a.last_login_at || a.last_active_at || ""),
          ),
        )
        .slice(0, limitCount)
        .forEach((row) => {
          if (row.doc_id) byId.set(row.doc_id, row);
        });

      localList.forEach((loc) => {
        if (!byId.has(loc.doc_id)) {
          byId.set(loc.doc_id, {
            ...loc,
            last_active_at: loc.last_active_at || loc.last_login_at,
          });
        }
      });

      const sorted = Array.from(byId.values()).sort((a, b) =>
        String(b.last_active_at || b.last_login_at || "").localeCompare(
          String(a.last_active_at || a.last_login_at || ""),
        ),
      );
      return { logs: sorted, rulesBlocked: false, fromLocalFallback: false };
    } catch {
      return { logs: localList, rulesBlocked: false, fromLocalFallback: true };
    }
  }

  if (
    (typeof navigator !== "undefined" && navigator.onLine === false) ||
    isFirestoreQuotaCooldownActive()
  ) {
    return { logs: localList, rulesBlocked: false, fromLocalFallback: true };
  }

  try {
    const q = query(
      collection(db, "login_logs"),
      orderBy("last_login_at", "desc"),
      limit(limitCount),
    );
    const snap = await raceTimeout(getDocs(q), 8000, "Timeout memuat login_logs");
    const byId = new Map<string, LoginLogFsDoc>();

    snap.docs.forEach((d) => {
      const data = d.data() as any;
      const lastLoginIso = toIsoFromFsTs(data.last_login_at) || toIsoFromFsTs(data.updatedAt);
      const lastActiveIso =
        toIsoFromFsTs(data.last_active_at) || lastLoginIso || toIsoFromFsTs(data.updatedAt);
      byId.set(d.id, {
        doc_id: d.id,
        user_key: String(data.user_key || d.id),
        display_name: String(data.display_name || data.user_key || "-"),
        position: String(data.position || "-"),
        division_group: normalizeLoginDivision(data.division_group),
        login_method: (data.login_method || "employee_selector") as LoginMethodType,
        login_count: Number(data.login_count || 1),
        last_login_at: lastLoginIso,
        last_active_at: lastActiveIso,
        created_at: toIsoFromFsTs(data.createdAt),
        source: "firestore",
      });
    });

    // Gabungkan entri lokal yang belum tersinkron (mis. saat offline sebelumnya)
    localList.forEach((loc) => {
      if (!byId.has(loc.doc_id)) {
        byId.set(loc.doc_id, {
          ...loc,
          last_active_at: loc.last_active_at || loc.last_login_at,
        });
      }
    });

    const sorted = Array.from(byId.values()).sort((a, b) =>
      String(b.last_active_at || b.last_login_at || "").localeCompare(
        String(a.last_active_at || a.last_login_at || ""),
      ),
    );

    return { logs: sorted, rulesBlocked: false, fromLocalFallback: false };
  } catch (err: any) {
    if (isPermissionDeniedError(err)) {
      return { logs: localList, rulesBlocked: true, fromLocalFallback: true };
    }
    return { logs: localList, rulesBlocked: false, fromLocalFallback: true };
  }
}

export async function deleteLoginLogDocsFirestore(docIds: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(docIds.map((id) => String(id || "").trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const localMap = readLocalLoginLogsMap();
  uniqueIds.forEach((id) => {
    delete localMap[id];
  });
  writeLocalLoginLogsMap(localMap);

  try {
    const throttleMap = readThrottleMap(LOGIN_LOG_THROTTLE_KEY);
    const activeMap = readThrottleMap(ACTIVE_LOG_THROTTLE_KEY);
    uniqueIds.forEach((id) => {
      delete throttleMap[id];
      delete activeMap[id];
    });
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LOGIN_LOG_THROTTLE_KEY, JSON.stringify(throttleMap));
      localStorage.setItem(ACTIVE_LOG_THROTTLE_KEY, JSON.stringify(activeMap));
    }
  } catch {
    // ignore storage error
  }

  if (isLocalDbOnlyMode()) {
    await mutateLocalDb(
      uniqueIds.map((id) => ({
        type: "delete" as const,
        colName: "login_logs",
        docId: id,
      })),
    );
    return;
  }

  for (let i = 0; i < uniqueIds.length; i += 400) {
    const chunk = uniqueIds.slice(i, i + 400);
    const batch = writeBatch(db);
    chunk.forEach((id) => {
      batch.delete(doc(db, "login_logs", id));
    });
    await raceTimeout(batch.commit(), 8000, "Timeout menghapus login_logs");
  }
}

/**
 * One-time / on-demand migration that packs all 10 normalized collections into sharded
 * `radar_bundles` documents (~120 docs total instead of ~5,170 docs) to cut Firestore reads by ~97%.
 * Legacy collections are left completely intact as backup.
 */
export async function migrateToBundlesFirestore(
  user: User | null | undefined,
  dataset?: NormalizedDataset | null,
  accessRules?: Record<string, Record<string, boolean>> | null,
  onStage?: (msg: string) => void,
): Promise<{ bundleCount: number; totalItems: number; totalWrites: number }> {
  const ownerUid = toValidDocId(user?.uid || "public", "public");
  onStage?.("Menyiapkan data untuk dikemas ke radar_bundles...");

  const rawCollections: Partial<Record<BundledCollectionName, Array<Record<string, any>>>> = {};

  if (isLocalDbOnlyMode()) {
    const { collections } = await fetchAllLocalDbCollections();
    for (const col of BUNDLED_COLLECTIONS) {
      rawCollections[col] = Array.isArray(collections[col]) ? collections[col] : [];
    }
  } else {
    let sourceDs = dataset || null;
    let sourceAccess = accessRules || null;

    if (!sourceDs) {
      onStage?.("Mengunduh data sumber dari koleksi standar...");
      const [
        empSnap,
        prtSnap,
        hybSnap,
        lotSnap,
        drSnap,
        logSnap,
        accSnap,
        wcSnap,
        cmtSnap,
        wprSnap,
      ] = await Promise.all([
        getDocs(collection(db, "employees")),
        getDocs(collection(db, "partners")),
        getDocs(collection(db, "hybrids")),
        getDocs(collection(db, "lots")),
        getDocs(collection(db, "dr_shipments")),
        getDocs(collection(db, "opname_logs")),
        getDocs(collection(db, "access_rules")),
        getDocs(collection(db, "week_configs")),
        getDocs(collection(db, "weekly_commitments")),
        getDocs(collection(db, "weekly_partner_reports")),
      ]);

      rawCollections.employees = empSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.partners = prtSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.hybrids = hybSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.lots = lotSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.dr_shipments = drSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.opname_logs = logSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.access_rules = accSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.week_configs = wcSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.weekly_commitments = cmtSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
      rawCollections.weekly_partner_reports = wprSnap.docs.map((d) => ({ doc_id: d.id, ...(d.data() as any) }));
    } else {
      const accessDocs: Array<Record<string, any>> = [];
      for (const [position, perms] of Object.entries(sourceAccess || {})) {
        const cleanPos = String(position || "").trim();
        if (!cleanPos) continue;
        accessDocs.push({
          doc_id: toValidDocId(cleanPos, "ROLE"),
          position: clampStr(cleanPos, 100),
          home: Boolean(perms?.home),
          partner: Boolean(perms?.partner),
          stock: Boolean(perms?.stock),
          pog: Boolean(perms?.pog),
          overview: Boolean(perms?.overview),
          analyze: perms?.analyze !== undefined ? Boolean(perms.analyze) : true,
          temp: Boolean(perms?.temp),
          access: Boolean(perms?.access),
          ownerUid,
        });
      }

      rawCollections.access_rules = accessDocs;
      rawCollections.employees = stripLocalOnlyDocs(sourceDs.employees) as Array<Record<string, any>>;
      rawCollections.partners = stripLocalOnlyDocs(sourceDs.partners) as Array<Record<string, any>>;
      rawCollections.hybrids = stripLocalOnlyDocs(sourceDs.hybrids) as Array<Record<string, any>>;
      rawCollections.lots = stripLocalOnlyDocs(sourceDs.lots) as Array<Record<string, any>>;
      rawCollections.dr_shipments = stripLocalOnlyDocs(sourceDs.dr_shipments) as Array<Record<string, any>>;
      rawCollections.opname_logs = stripLocalOnlyDocs(sourceDs.opname_logs) as Array<Record<string, any>>;
      rawCollections.week_configs = stripLocalOnlyDocs(sourceDs.week_configs) as Array<Record<string, any>>;
      rawCollections.weekly_commitments = stripLocalOnlyDocs(sourceDs.weekly_commitments) as Array<Record<string, any>>;
      rawCollections.weekly_partner_reports = stripLocalOnlyDocs(sourceDs.weekly_partner_reports) as Array<Record<string, any>>;
    }
  }

  onStage?.("Mengemas dokumen menjadi bundel hemat kuota...");
  const packedBundles = packCollectionsToBundles(rawCollections, ownerUid);
  const totalItems = packedBundles.reduce(
    (sum, b) => sum + Object.keys(b.items || {}).length,
    0,
  );

  // Check existing radar_bundles so we update existing bundle docs cleanly & remove stale ones
  const existingMap = new Map<string, RadarBundleDoc>();
  if (isLocalDbOnlyMode()) {
    const curLocal = await fetchLocalDbCollection<RadarBundleDoc>(RADAR_BUNDLES_COLLECTION);
    curLocal.forEach((b) => {
      if (b?.doc_id) existingMap.set(b.doc_id, b);
    });
  } else {
    try {
      const snap = await raceTimeout(
        getDocs(collection(db, RADAR_BUNDLES_COLLECTION)),
        12000,
        "Timeout membaca bundel lama.",
      );
      snap.docs.forEach((d) => {
        existingMap.set(d.id, { doc_id: d.id, ...(d.data() as any) } as RadarBundleDoc);
      });
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        notifyFirestoreRulesAlert({
          operationType: OperationType.LIST,
          path: RADAR_BUNDLES_COLLECTION,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      throw err;
    }
  }

  const writeOps: Array<{
    type: "create" | "update" | "delete";
    colName: string;
    docId: string;
    data?: Record<string, any>;
  }> = [];

  const targetIds = new Set<string>();
  const isAdm = Boolean(user?.emailVerified && isBootstrappedAdminEmail(user.email));

  for (const bundle of packedBundles) {
    targetIds.add(bundle.doc_id);
    const existing = existingMap.get(bundle.doc_id);
    if (existing) {
      const canUpdateInPlace =
        existing.col === bundle.col &&
        (existing.ownerUid === bundle.ownerUid || isAdm);
      if (canUpdateInPlace) {
        writeOps.push({
          type: "update",
          colName: RADAR_BUNDLES_COLLECTION,
          docId: bundle.doc_id,
          data: {
            items: bundle.items,
          },
        });
      } else {
        writeOps.push({
          type: "delete",
          colName: RADAR_BUNDLES_COLLECTION,
          docId: bundle.doc_id,
        });
        writeOps.push({
          type: "create",
          colName: RADAR_BUNDLES_COLLECTION,
          docId: bundle.doc_id,
          data: {
            doc_id: bundle.doc_id,
            col: bundle.col,
            items: bundle.items,
            ownerUid: bundle.ownerUid,
          },
        });
      }
    } else {
      writeOps.push({
        type: "create",
        colName: RADAR_BUNDLES_COLLECTION,
        docId: bundle.doc_id,
        data: {
          doc_id: bundle.doc_id,
          col: bundle.col,
          items: bundle.items,
          ownerUid: bundle.ownerUid,
        },
      });
    }
  }

  // Delete obsolete bundle docs that are no longer needed after re-packing
  for (const oldId of existingMap.keys()) {
    if (!targetIds.has(oldId)) {
      writeOps.push({
        type: "delete",
        colName: RADAR_BUNDLES_COLLECTION,
        docId: oldId,
      });
    }
  }

  const totalWrites = writeOps.length;
  const BATCH = 5;
  for (let i = 0; i < writeOps.length; i += BATCH) {
    const slice = writeOps.slice(i, i + BATCH);
    const done = Math.min(i + slice.length, writeOps.length);
    onStage?.(`Menyimpan bundel ${done}/${writeOps.length} (${packedBundles.length} bundel)...`);
    await commitRawOpsInChunks(slice, BATCH, undefined, {
      skipLocalCacheForCol: RADAR_BUNDLES_COLLECTION,
    });
  }

  hydrateBundleIndex(packedBundles, { activate: true });
  if (!isLocalDbOnlyMode()) {
    await writeCachedCollection(
      RADAR_BUNDLES_COLLECTION,
      getAllIndexedBundles() as Array<Record<string, any>>,
    );
  }
  writeLastSyncMs(Date.now());
  onStage?.(`Selesai! ${totalItems} data dikemas menjadi ${packedBundles.length} bundel.`);

  return {
    bundleCount: packedBundles.length,
    totalItems,
    totalWrites,
  };
}







