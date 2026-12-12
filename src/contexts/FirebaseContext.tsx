import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAILS,
  clearFirestoreQuotaCooldown,
  FIRESTORE_RULES_ALERT_EVENT,
  isBootstrappedAdminEmail,
  isFirestorePermissionError,
  isFirestoreQuotaError,
  OperationType,
  signInWithGooglePopup,
  signOutFirebase,
  testConnection,
  type FirestoreRulesAlertDetail,
} from "../firebase";
import { removeCachedDocs } from "../utils/firestoreLocalCache";
import firebaseConfig from "../firebaseConfig";
import firestoreRulesText from "../../firestore.rules?raw";
import { isLocalDbOnlyMode } from "../localMode";
import {
  checkHasRemoteUpdates,
  ensureUserBootstrap,
  fetchAllFirestoreData,
  fetchAllFromCacheOnly,
  getLastSyncTimestampMs,
  LAST_SYNC_STORAGE_KEY,
  migrateNormalizedDatasetToFirestore,
  reconcileMonthEndPartnerHybridFirestore,
  saveBatchActivityToFirestore,
  saveWeekConfigFirestore,
  saveWeeklyPartnerReportCellFirestore,
} from "../services/firestoreDb";
import {
  buildDefaultWeekConfig,
  buildNormalizedCollections,
  buildWeeklyPartnerReportDocId,
  computeCellEndingStock,
  computeWeeklyPartnerReportMonthTotals,
  FISCAL_MONTH_COLS,
  normalizeOpnameUpdatedBy,
  normalizeWeekConfigDoc,
  normalizeWeeklyPartnerReportDoc,
  recalculateWeeksIdle,
  rollupMonthCellFromWeeks,
  sanitizeWeeksMap,
  toIsoDateStr,
  toStrictDivision,
  toValidDocId,
  WEEK_KEYS,
  type DivisionStrict,
  type FiscalMonthKey,
  type MonthlyOpnameCell,
  type NormalizedDataset,
  type PartnerHybridReconciliationResult,
  type WeekConfigFsDoc,
  type WeekKey,
  type WeeklyPartnerReportFsDoc,
  type WeeklyPartnerReportWeekCell,
} from "../utils/firestoreNormalization";
import { customFetch } from "../utils/api";
import { waitIfLiveStressSignal } from "../utils/liveStress";
import { SCRIPT_URL, DEFAULT_ACCESS_RULES } from "../utils/constants";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { cleanForMatch, extractExpFromLot } from "../utils/formatters";
import {
  getOfflineActivityQueue,
  isLikelyNetworkError,
  markOfflineActivityRetry,
  OFFLINE_QUEUE_EVENT,
  removeOfflineActivityById,
  withTimeout,
} from "../utils/offlineQueue";

const ACTIVE_DB_LABEL = firebaseConfig.firestoreDatabaseId || firebaseConfig.projectId || "Firestore";
const RULES_CONFIRMED_STORAGE_KEY = `radar_fs_rules_hash_${firebaseConfig.projectId}_${firebaseConfig.firestoreDatabaseId || "default"}`;

function computeRulesFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `r-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

const CURRENT_RULES_FINGERPRINT = computeRulesFingerprint(firestoreRulesText);

interface FirebaseContextValue {
  firebaseUser: User | null;
  isAuthReady: boolean;
  isAuthorizedFirebase: boolean;
  isFirestoreConnected: boolean | null;
  isOnline: boolean;
  authError: string | null;
  firestoreReadError: string | null;
  isFirestoreQuotaExceeded: boolean;
  firestoreRulesAlert: FirestoreRulesAlertDetail | null;
  dismissFirestoreRulesAlert: () => void;
  rulesFingerprint: string;
  needsRulesPublish: boolean;
  markRulesAsPublished: () => void;
  firestoreDataset: NormalizedDataset | null;
  firestoreAccessRules: Record<string, Record<string, boolean>> | null;
  hasFirestoreData: boolean;
  isLoadingFirestore: boolean;
  isMigrating: boolean;
  migrationStage: string | null;
  syncMode: "full" | "delta" | "cache" | null;
  lastSyncAt: number | null;
  needsRefresh: boolean;
  refreshReason: string | null;
  pendingOfflineCount: number;
  isSyncingOfflineQueue: boolean;
  offlineSyncBanner: string | null;
  clearOfflineSyncBanner: () => void;
  connectGoogle: () => Promise<User>;
  disconnectGoogle: () => Promise<void>;
  migrateDatasetToFirestore: (
    dataset: NormalizedDataset,
    accessRules: Record<string, Record<string, boolean>>,
  ) => Promise<{ totalDocs: number }>;
  syncFromSourceToFirestore: () => Promise<{ totalDocs: number }>;
  reloadFromFirestore: (options?: { forceFull?: boolean }) => Promise<NormalizedDataset | null>;
  removeLocalFirestoreDocs: (colName: keyof NormalizedDataset, docIds: string[]) => void;
  applyLocalActivityPatch: (params: {
    kioskName: string;
    checkerName: string;
    items: any[];
  }) => void;
  syncOfflineQueueNow: () => Promise<{ synced: number; failed: number }>;
  retryFirestoreSync: () => void;
  activeWeekConfig: WeekConfigFsDoc;
  saveWeekConfig: (config: WeekConfigFsDoc) => Promise<WeekConfigFsDoc>;
  saveWeeklyPartnerReport: (params: {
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
  }) => Promise<WeeklyPartnerReportFsDoc>;
  reconcileMonthEndPartnerHybrid: (params: {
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
  }) => Promise<{
    reportDoc: WeeklyPartnerReportFsDoc;
    reconciliation: PartnerHybridReconciliationResult;
  }>;
  markWeeklyPartnerReportOpenLocally: (params: {
    partnerId: string;
    hybridId: string;
    monthKey: FiscalMonthKey;
    cropYear?: string;
  }) => void;
}

const EMPTY_DATASET: NormalizedDataset = {
  employees: [],
  partners: [],
  hybrids: [],
  lots: [],
  dr_shipments: [],
  opname_logs: [],
  week_configs: [],
  weekly_commitments: [],
  weekly_partner_reports: [],
};

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isOnline = useOnlineStatus();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [firestoreReadError, setFirestoreReadError] = useState<string | null>(null);
  const [isFirestoreQuotaExceeded, setIsFirestoreQuotaExceeded] = useState(false);
  const [firestoreRulesAlert, setFirestoreRulesAlert] = useState<FirestoreRulesAlertDetail | null>(
    null,
  );
  const [confirmedRulesHash, setConfirmedRulesHash] = useState<string | null>(() => {
    try {
      return localStorage.getItem(RULES_CONFIRMED_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [firestoreDataset, setFirestoreDataset] = useState<NormalizedDataset | null>(null);
  const [firestoreAccessRules, setFirestoreAccessRules] = useState<Record<
    string,
    Record<string, boolean>
  > | null>(null);
  const [isLoadingFirestore, setIsLoadingFirestore] = useState(false);
  const [isFirestoreConnected, setIsFirestoreConnected] = useState<boolean | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);
  const [migrationStage, setMigrationStage] = useState<string | null>(null);
  const [syncMode, setSyncMode] = useState<"full" | "delta" | "cache" | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(() => getLastSyncTimestampMs());
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [refreshReason, setRefreshReason] = useState<string | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState<number>(
    () => getOfflineActivityQueue().length,
  );
  const [isSyncingOfflineQueue, setIsSyncingOfflineQueue] = useState(false);
  const [offlineSyncBanner, setOfflineSyncBanner] = useState<string | null>(null);
  const [listenerRetryTick, setListenerRetryTick] = useState(0);
  const firestoreDatasetRef = useRef<NormalizedDataset | null>(null);
  const reloadInFlightRef = useRef<Promise<NormalizedDataset | null> | null>(null);
  const syncingQueueRef = useRef(false);
  const wasOfflineRef = useRef(!isOnline);
  const lastRemoteProbeAtRef = useRef(0);

  useEffect(() => {
    firestoreDatasetRef.current = firestoreDataset;
  }, [firestoreDataset]);

  useEffect(() => {
    const updateCount = () => {
      setPendingOfflineCount(getOfflineActivityQueue().length);
    };
    updateCount();
    window.addEventListener(OFFLINE_QUEUE_EVENT, updateCount);
    window.addEventListener("storage", updateCount);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, updateCount);
      window.removeEventListener("storage", updateCount);
    };
  }, []);

  useEffect(() => {
    const onRulesAlert = (ev: Event) => {
      const detail = (ev as CustomEvent<FirestoreRulesAlertDetail>)?.detail;
      if (!detail) return;
      setFirestoreRulesAlert(detail);
      setConfirmedRulesHash(null);
      try {
        localStorage.removeItem(RULES_CONFIRMED_STORAGE_KEY);
      } catch {
        // ignore storage errors
      }
    };
    window.addEventListener(FIRESTORE_RULES_ALERT_EVENT, onRulesAlert);
    return () => window.removeEventListener(FIRESTORE_RULES_ALERT_EVENT, onRulesAlert);
  }, []);

  useEffect(() => {
    if (isLocalDbOnlyMode() || !auth) {
      setAuthError(null);
      setFirebaseUser(null);
      setIsAuthReady(true);
      setIsFirestoreConnected(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user && (!user.emailVerified || !isBootstrappedAdminEmail(user.email))) {
        setAuthError(
          `Akses admin ditolak untuk ${user.email || "akun ini"}. Login admin hanya untuk ${BOOTSTRAPPED_ADMIN_EMAILS.join(" / ")}.`,
        );
        setFirebaseUser(null);
        setIsAuthReady(true);
        signOutFirebase().catch(() => {});
        return;
      }

      if (user) {
        setAuthError(null);
      }
      setFirebaseUser(user);
      setIsAuthReady(true);
    });
    return () => unsub();
  }, []);

  const isAuthorizedFirebase = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified &&
      isBootstrappedAdminEmail(firebaseUser.email),
  );

  const reloadFromFirestore = useCallback(
    async (options?: { forceFull?: boolean }): Promise<NormalizedDataset | null> => {
      if (!options?.forceFull && reloadInFlightRef.current) {
        return reloadInFlightRef.current;
      }

      const runReload = async (): Promise<NormalizedDataset | null> => {
        if (isLocalDbOnlyMode()) {
          setIsLoadingFirestore(true);
          try {
            setFirestoreRulesAlert(null);
            const data = await fetchAllFirestoreData(null, options);
            setFirestoreReadError(null);
            setIsFirestoreQuotaExceeded(false);
            setSyncMode(data.syncMode || "full");
            setLastSyncAt(getLastSyncTimestampMs());
            setIsFirestoreConnected(true);
            setNeedsRefresh(false);
            setRefreshReason(null);
            setFirestoreDataset(data.dataset);
            if (Object.keys(data.accessRules).length > 0) {
              setFirestoreAccessRules(data.accessRules);
            }
            return data.dataset;
          } catch (err: any) {
            setIsFirestoreConnected(false);
            setFirestoreReadError(
              `Gagal membaca database lokal: ${err?.message || "Unknown error"}`,
            );
            setFirestoreDataset((prev) => prev || EMPTY_DATASET);
            return firestoreDatasetRef.current || null;
          } finally {
            setIsLoadingFirestore(false);
            reloadInFlightRef.current = null;
          }
        }

        const current = isLocalDbOnlyMode() ? null : auth?.currentUser || null;
        const verifiedAdmin =
          current && current.emailVerified && isBootstrappedAdminEmail(current.email)
            ? current
            : null;

        setIsLoadingFirestore(true);
        try {
          // Hydrate immediately from local IndexedDB cache on initial load so UI renders without waiting for network
          if (!options?.forceFull && !firestoreDatasetRef.current) {
            try {
              const earlyCached = await fetchAllFromCacheOnly(verifiedAdmin);
              if (earlyCached) {
                setFirestoreReadError(null);
                setSyncMode("cache");
                setFirestoreDataset(earlyCached.dataset);
                if (Object.keys(earlyCached.accessRules).length > 0) {
                  setFirestoreAccessRules(earlyCached.accessRules);
                }
              }
            } catch {
              // ignore cache miss and continue to network sync
            }
          }

          const bootstrapPromise =
            verifiedAdmin && (typeof navigator === "undefined" || navigator.onLine !== false)
              ? ensureUserBootstrap(verifiedAdmin).catch(() => {})
              : Promise.resolve();

          await Promise.all([waitIfLiveStressSignal("firestore"), bootstrapPromise]);
          setFirestoreRulesAlert(null);

          const data = await fetchAllFirestoreData(verifiedAdmin, options);
          setFirestoreReadError(null);
          setIsFirestoreQuotaExceeded(Boolean(data.quotaExceeded));
          const resolvedMode = data.syncMode || "delta";
          setSyncMode(resolvedMode);
          setLastSyncAt(getLastSyncTimestampMs());
          if (resolvedMode === "delta" || resolvedMode === "full") {
            setIsFirestoreConnected(true);
            setNeedsRefresh(false);
            setRefreshReason(null);
          } else if (data.quotaExceeded) {
            setIsFirestoreConnected(true);
          }
          setFirestoreDataset(data.dataset);
          if (Object.keys(data.accessRules).length > 0) {
            setFirestoreAccessRules(data.accessRules);
          }
          return data.dataset;
        } catch (err: any) {
          const errText = String(err?.message || err || "");
          const isPermDenied =
            errText.toLowerCase().includes("permission") ||
            errText.toLowerCase().includes("insufficient");
          const isQuotaExceeded = isFirestoreQuotaError(err);

          if (isQuotaExceeded) {
            setIsFirestoreConnected(true);
          } else if (!isPermDenied) {
            testConnection()
              .then((connected) => setIsFirestoreConnected(connected))
              .catch(() => setIsFirestoreConnected(false));
          }

          if (!isPermDenied && !options?.forceFull) {
            const cached = await fetchAllFromCacheOnly(verifiedAdmin);
            if (cached) {
              setFirestoreReadError(null);
              setIsFirestoreQuotaExceeded(isQuotaExceeded);
              setSyncMode("cache");
              setFirestoreDataset(cached.dataset);
              if (Object.keys(cached.accessRules).length > 0) {
                setFirestoreAccessRules(cached.accessRules);
              }
              return cached.dataset;
            }
            if (firestoreDatasetRef.current) {
              setSyncMode("cache");
              setFirestoreReadError(null);
              setIsFirestoreQuotaExceeded(isQuotaExceeded);
              return firestoreDatasetRef.current;
            }
          }

          if (options?.forceFull && isLikelyNetworkError(err)) {
            throw err;
          }

          if (isPermDenied) {
            setConfirmedRulesHash(null);
            try {
              localStorage.removeItem(RULES_CONFIRMED_STORAGE_KEY);
            } catch {
              // ignore storage errors
            }
            setFirestoreRulesAlert({
              operationType: OperationType.LIST,
              path: null,
              message: errText,
              timestamp: Date.now(),
            });
          }

          setIsFirestoreQuotaExceeded(isQuotaExceeded);
          setFirestoreReadError(
            isPermDenied
              ? `Akses baca & edit belum aktif di Firestore Rules (${ACTIVE_DB_LABEL}). Publikasikan firestore.rules agar akses terbuka berjalan.`
              : isQuotaExceeded
                ? `Terhubung ke project Firebase (${ACTIVE_DB_LABEL}), tetapi kuota harian Firestore gratis (Free Tier) sedang habis ("Quota exceeded."). Kuota akan direset pukul 00:00 Pacific (~14:00 WIB) atau upgrade paket Blaze di Firebase Console.`
                : `Gagal terhubung ke database Firebase (${ACTIVE_DB_LABEL}). Periksa koneksi internet Anda.`,
          );
          setFirestoreDataset((prev) => prev || EMPTY_DATASET);
          return firestoreDatasetRef.current || null;
        } finally {
          setIsLoadingFirestore(false);
          reloadInFlightRef.current = null;
        }
      };

      const promise = runReload();
      if (!options?.forceFull) {
        reloadInFlightRef.current = promise;
      }
      return promise;
    },
    [],
  );

  const removeLocalFirestoreDocs = useCallback(
    (colName: keyof NormalizedDataset, docIds: string[]) => {
      const idSet = new Set(docIds.map((id) => String(id || "").trim()).filter(Boolean));
      if (idSet.size === 0) return;
      void removeCachedDocs(String(colName), Array.from(idSet));
      setFirestoreDataset((prev) => {
        if (!prev) return prev;
        const currentList = (prev[colName] || []) as any[];
        return {
          ...prev,
          [colName]: currentList.filter((item) => !idSet.has(String(item?.doc_id || ""))),
        };
      });
    },
    [],
  );

  const applyLocalActivityPatch = useCallback(
    (params: { kioskName: string; checkerName: string; items: any[] }) => {
      setFirestoreDataset((prev) => {
        const base = prev || EMPTY_DATASET;
        const nextHybrids = [...base.hybrids];
        const nextLots = [...base.lots];
        const nextLogs = [...base.opname_logs];

        const checker = base.employees.find(
          (e) =>
            cleanForMatch(e.full_name) === cleanForMatch(params.checkerName) ||
            cleanForMatch(e.username) === cleanForMatch(params.checkerName),
        );
        const cleanKiosk = cleanForMatch(params.kioskName);
        const rawKioskLower = String(params.kioskName || "").trim().toLowerCase();
        const explicitPartnerId = (params.items || [])
          .map((it) => (it?.partner_id ? String(it.partner_id) : ""))
          .find(Boolean);
        const partner =
          (explicitPartnerId
            ? base.partners.find((p) => p.doc_id === explicitPartnerId)
            : undefined) ||
          base.partners.find(
            (p) =>
              String(p.partner_name || "").trim().toLowerCase() === rawKioskLower &&
              (!checker || p.pic_employee_id === checker.doc_id),
          ) ||
          (checker
            ? base.partners.find(
                (p) =>
                  cleanForMatch(p.partner_name) === cleanKiosk &&
                  p.pic_employee_id === checker.doc_id,
              )
            : undefined) ||
          base.partners.find(
            (p) =>
              cleanForMatch(p.partner_name) === cleanKiosk &&
              cleanForMatch(p.pic_name) === cleanForMatch(params.checkerName),
          ) ||
          base.partners.find((p) => cleanForMatch(p.partner_name) === cleanKiosk);

        const hybridByClean = new Map(
          nextHybrids.map((h) => [cleanForMatch(h.hybrid_name), h]),
        );
        const lotIds = new Set(nextLots.map((l) => toValidDocId(l.doc_id)));
        const logIndexById = new Map(
          nextLogs.map((l, idx) => [toValidDocId(l.doc_id), idx]),
        );
        const logIndexByTuple = new Map<string, number>();
        nextLogs.forEach((l, idx) => {
          const tKey = `${l.partner_id ? toValidDocId(l.partner_id) : "NO_PRT"}__${toValidDocId(l.lot_no)}__${l.crop_year || "FY2026"}`;
          if (!logIndexByTuple.has(tKey)) {
            logIndexByTuple.set(tKey, idx);
          }
        });

        for (const item of params.items || []) {
          const lotNo = toValidDocId(String(item.lot || "").toUpperCase(), "");
          if (!lotNo) continue;

          const lotUpper = String(item.lot || "").trim().toUpperCase();
          const rawHybrid = String(item.hybrid || "").trim();
          const inferredHybrid =
            rawHybrid && rawHybrid.toLowerCase() !== "unknown"
              ? rawHybrid
              : lotUpper.startsWith("PL52B") || lotUpper.startsWith("PJ52B")
                ? "MADU 59"
                : "ADV808";
          const hybName = inferredHybrid.toUpperCase();
          const hybClean = cleanForMatch(hybName);
          let hyb = hybridByClean.get(hybClean);
          if (!hyb) {
            const hybId = `HYB-LOC-${Date.now().toString(36).toUpperCase()}`;
            hyb = {
              doc_id: hybId,
              hybrid_name: hybName,
              crop_type: toStrictDivision(item.crops),
              _localOnly: true,
            } as any;
            hybridByClean.set(hybClean, hyb);
            nextHybrids.push(hyb);
          }

          if (!lotIds.has(lotNo)) {
            lotIds.add(lotNo);
            nextLots.push({
              doc_id: lotNo,
              hybrid_id: hyb.doc_id,
              shipping_date: toIsoDateStr(item.drDate) || "",
              exp_date: toIsoDateStr(item.expired || extractExpFromLot(item.lot)) || "",
              initial_dr_kg: 0,
              _localOnly: true,
            } as any);
          }

          const prtPart = partner ? partner.doc_id : toValidDocId(params.kioskName, "NO_PRT");
          const chkPart = checker ? checker.doc_id : toValidDocId(params.checkerName, "NO_CHK");
          const explicitItemDocId = item?.doc_id ? toValidDocId(String(item.doc_id), "") : "";
          const preferredLogId = toValidDocId(`${prtPart}_${lotNo}_${chkPart}_FY2026`);
          const legacyLogId = toValidDocId(`${prtPart}_${lotNo}_FY2026`);
          const tupleKey = `${partner ? toValidDocId(partner.doc_id) : "NO_PRT"}__${lotNo}__FY2026`;
          const existingIdx =
            explicitItemDocId && logIndexById.has(explicitItemDocId)
              ? logIndexById.get(explicitItemDocId)!
              : logIndexById.has(preferredLogId)
                ? logIndexById.get(preferredLogId)!
                : logIndexById.has(legacyLogId)
                  ? logIndexById.get(legacyLogId)!
                  : logIndexByTuple.has(tupleKey)
                    ? logIndexByTuple.get(tupleKey)!
                    : -1;
          const existingLog = existingIdx >= 0 ? nextLogs[existingIdx] : undefined;
          const logId = existingLog ? existingLog.doc_id : preferredLogId;

          const monthPayload: Record<string, MonthlyOpnameCell | null> = {};
          let prevVal: number | null = null;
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

              const prevStockNum = prevVal ?? 0;

              if (!isEditedMonth && prevCell) {
                const preservedCell: MonthlyOpnameCell = {
                  stock: computeCellEndingStock(prevCell, prevStockNum),
                  updated_by: normalizeOpnameUpdatedBy(prevCell.updated_by || updSource),
                };
                monthPayload[key] = preservedCell;
                prevVal = preservedCell.stock;
                return;
              }

              const prevCellEnding = prevCell ? computeCellEndingStock(prevCell, prevStockNum) : 0;
              const qty = hasVal ? Math.max(0, val) : Math.max(0, prevCellEnding);
              const nextCell: MonthlyOpnameCell = {
                stock: Number(Math.max(0, Math.min(100000000, qty)).toFixed(4)),
                updated_by: normalizeOpnameUpdatedBy(updSource),
              };
              monthPayload[key] = nextCell;
              prevVal = nextCell.stock;
            } else {
              monthPayload[key] = null;
            }
          });

          const updatedLog: any = {
            doc_id: logId,
            _key: logId,
            partner_id: partner ? partner.doc_id : null,
            lot_no: lotNo,
            checker_id: checker ? checker.doc_id : existingLog?.checker_id || null,
            crop_year: "FY2026",
            apr: monthPayload.apr || null,
            mei: monthPayload.mei || null,
            jun: monthPayload.jun || null,
            jul: monthPayload.jul || null,
            ags: monthPayload.ags || null,
            sep: monthPayload.sep || null,
            okt: monthPayload.okt || null,
            nov: monthPayload.nov || null,
            des: monthPayload.des || null,
            jan: monthPayload.jan || null,
            feb: monthPayload.feb || null,
            mar: monthPayload.mar || null,
            ...(existingIdx < 0 || (existingLog as any)?._localOnly ? { _localOnly: true } : {}),
          };

          if (existingIdx >= 0) {
            nextLogs[existingIdx] = updatedLog;
          } else {
            logIndexById.set(toValidDocId(logId), nextLogs.length);
            logIndexByTuple.set(tupleKey, nextLogs.length);
            nextLogs.push(updatedLog);
          }
        }

        return {
          ...base,
          hybrids: nextHybrids,
          lots: nextLots,
          opname_logs: nextLogs,
        };
      });
    },
    [],
  );

  const syncOfflineQueueNow = useCallback(async (): Promise<{
    synced: number;
    failed: number;
  }> => {
    const queue = getOfflineActivityQueue();
    if (queue.length === 0) return { synced: 0, failed: 0 };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { synced: 0, failed: queue.length };
    }
    if (syncingQueueRef.current) {
      return { synced: 0, failed: 0 };
    }

    syncingQueueRef.current = true;
    setIsSyncingOfflineQueue(true);
    let synced = 0;
    let failed = 0;

    try {
      const current = isLocalDbOnlyMode() ? null : auth?.currentUser || null;
      const dataset = firestoreDatasetRef.current || EMPTY_DATASET;

      for (const entry of queue) {
        try {
          await withTimeout(
            saveBatchActivityToFirestore(current, {
              kioskName: entry.kioskName,
              checkerName: entry.checkerName,
              items: entry.items,
              currentDataset: dataset,
            }),
            15000,
            "Koneksi terlalu lambat saat mengirim antrean offline.",
          );
          removeOfflineActivityById(entry.id);
          synced++;
        } catch (err: any) {
          failed++;
          markOfflineActivityRetry(entry.id, err?.message || "Gagal kirim ke Firestore");
          if (isLikelyNetworkError(err) || isFirestorePermissionError(err)) {
            break;
          }
        }
      }

      if (synced > 0) {
        await reloadFromFirestore();
        setOfflineSyncBanner(
          `${synced} aktivitas offline berhasil dikirim ke Firestore saat sinyal kembali!`,
        );
      }
      return { synced, failed };
    } finally {
      syncingQueueRef.current = false;
      setIsSyncingOfflineQueue(false);
      setPendingOfflineCount(getOfflineActivityQueue().length);
    }
  }, [reloadFromFirestore]);

  const migrateDatasetToFirestore = useCallback(
    async (
      dataset: NormalizedDataset,
      accessRules: Record<string, Record<string, boolean>>,
    ) => {
      const current = isLocalDbOnlyMode() ? null : auth?.currentUser || null;
      setIsMigrating(true);
      setMigrationStage("Menyiapkan sinkronisasi ke Firestore...");
      try {
        const res = await migrateNormalizedDatasetToFirestore(
          current,
          dataset,
          accessRules,
          (msg) => setMigrationStage(msg),
        );
        await reloadFromFirestore();
        return res;
      } finally {
        setIsMigrating(false);
        setMigrationStage(null);
      }
    },
    [reloadFromFirestore],
  );

  const syncFromSourceToFirestore = useCallback(async (): Promise<{ totalDocs: number }> => {
    if (isLocalDbOnlyMode()) {
      setIsMigrating(true);
      setMigrationStage("Memuat ulang database lokal...");
      try {
        const loaded = await reloadFromFirestore({ forceFull: true });
        const ds = loaded || firestoreDatasetRef.current || EMPTY_DATASET;
        const totalDocs =
          ds.employees.length +
          ds.partners.length +
          ds.hybrids.length +
          ds.lots.length +
          ds.dr_shipments.length +
          ds.opname_logs.length +
          (ds.week_configs?.length || 0) +
          (ds.weekly_commitments?.length || 0) +
          (ds.weekly_partner_reports?.length || 0);
        return { totalDocs };
      } finally {
        setIsMigrating(false);
        setMigrationStage(null);
      }
    }
    setIsMigrating(true);
    setMigrationStage("Menarik database dari Google Sheets...");
    try {
      const resp = await customFetch(`${SCRIPT_URL}?action=getInitialData&user=adityahead`);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} saat menarik database sumber.`);
      }
      const json = await resp.json();
      if (json?.status !== "success" || !json?.data) {
        throw new Error(json?.message || "Respon database sumber tidak valid.");
      }

      const src = json.data;
      const srcEmployees = Array.isArray(src.employees) ? src.employees : [];
      const srcChannels = Array.isArray(src.channels) ? src.channels : [];
      const srcWorking = Array.isArray(src.workingData) ? src.workingData : [];
      const srcDr = Array.isArray(src.drSalesData) ? src.drSalesData : [];
      if (
        srcEmployees.length === 0 &&
        srcChannels.length === 0 &&
        srcWorking.length === 0 &&
        srcDr.length === 0
      ) {
        throw new Error(
          "Database sumber (Google Sheets / lokal) kosong — sinkronisasi dibatalkan agar data Firestore tidak terhapus.",
        );
      }

      setMigrationStage("Menormalisasi struktur data untuk Firestore...");
      const normalized = buildNormalizedCollections({
        employees: srcEmployees,
        kiosks: srcChannels,
        workingRows: srcWorking,
        drSalesRows: srcDr,
      });

      const rules =
        src.accessRules && Object.keys(src.accessRules).length > 0
          ? src.accessRules
          : DEFAULT_ACCESS_RULES;

      const current = auth?.currentUser || null;
      const res = await migrateNormalizedDatasetToFirestore(
        current,
        normalized,
        rules,
        (msg) => setMigrationStage(msg),
        { replaceStale: true },
      );
      await reloadFromFirestore({ forceFull: true });
      return res;
    } finally {
      setIsMigrating(false);
      setMigrationStage(null);
    }
  }, [reloadFromFirestore]);

  const firebaseUid = firebaseUser?.uid || null;

  // Pure Delta Mode: Smart Cache + Delta Sync on startup (100% Firestore, no legacy /api overwrite)
  useEffect(() => {
    if (!isAuthReady) return;
    let cancelled = false;

    (async () => {
      try {
        const loaded = await reloadFromFirestore();
        if (cancelled || !loaded) return;
      } catch (err) {
        console.error("Failed to initialize Firestore data:", err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isAuthReady,
    isAuthorizedFirebase,
    firebaseUid,
    listenerRetryTick,
    reloadFromFirestore,
  ]);

  // Auto-flush queued offline submissions when internet returns
  useEffect(() => {
    if (!isAuthReady || !isOnline || !firestoreDataset) return;
    if (getOfflineActivityQueue().length === 0) return;

    const timer = setTimeout(() => {
      syncOfflineQueueNow().catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [isAuthReady, isOnline, firestoreDataset, syncOfflineQueueNow]);

  // Smart Refresh Reminder triggers (quota-safe: local checks + throttled 5m focus probe)
  useEffect(() => {
    if (isLocalDbOnlyMode()) return;
    if (!isOnline) {
      wasOfflineRef.current = true;
      return;
    }

    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      if (firestoreReadError) {
        reloadFromFirestore().catch(() => {});
        return;
      }
      setNeedsRefresh(true);
      setRefreshReason(
        "Sinyal internet baru tersambung kembali — klik Refresh untuk mengambil data terbaru.",
      );
      return;
    }

    if (syncMode === "cache" && !isFirestoreQuotaExceeded) {
      setNeedsRefresh(true);
      setRefreshReason(
        "Data masih berasal dari cache offline — sinyal tersedia, klik Refresh untuk sinkronkan.",
      );
    }
  }, [isOnline, syncMode, firestoreReadError, isFirestoreQuotaExceeded, reloadFromFirestore]);

  useEffect(() => {
    if (isLocalDbOnlyMode()) return;
    if (!isAuthReady || !isOnline) return;

    const STALE_THRESHOLD_MS = 30 * 60 * 1000;
    const PROBE_COOLDOWN_MS = 15 * 60 * 1000;

    const evaluateStaleness = () => {
      if (!lastSyncAt) return;
      if (Date.now() - lastSyncAt >= STALE_THRESHOLD_MS) {
        setNeedsRefresh(true);
        setRefreshReason(
          "Sudah lebih dari 30 menit sejak sinkronisasi terakhir — klik Refresh untuk cek pembaruan.",
        );
      }
    };

    const probeRemoteIfVisible = async () => {
      if (isFirestoreQuotaExceeded) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (!lastSyncAt) return;
      const now = Date.now();
      if (now - lastSyncAt < 2 * 60 * 1000) return;
      if (now - lastRemoteProbeAtRef.current < PROBE_COOLDOWN_MS) return;

      lastRemoteProbeAtRef.current = now;
      const hasNew = await checkHasRemoteUpdates(lastSyncAt);
      if (hasNew) {
        setNeedsRefresh(true);
        setRefreshReason(
          "Ada pembaruan data baru dari pengguna lain — klik Refresh untuk memuat.",
        );
      }
    };

    evaluateStaleness();
    const interval = setInterval(evaluateStaleness, 60 * 1000);

    const onVisibilityOrFocus = () => {
      evaluateStaleness();
      probeRemoteIfVisible().catch(() => {});
    };

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === LAST_SYNC_STORAGE_KEY && e.newValue) {
        const externalMs = Number(e.newValue);
        if (Number.isFinite(externalMs) && (!lastSyncAt || externalMs > lastSyncAt)) {
          setNeedsRefresh(true);
          setRefreshReason(
            "Ada sinkronisasi terbaru dari tab lain — klik Refresh untuk menyelaraskan tampilan.",
          );
        }
      }
    };

    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);
    window.addEventListener("storage", onStorageSync);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
      window.removeEventListener("storage", onStorageSync);
    };
  }, [isAuthReady, isOnline, lastSyncAt, isFirestoreQuotaExceeded]);

  const retryFirestoreSync = useCallback(() => {
    clearFirestoreQuotaCooldown();
    setFirestoreRulesAlert(null);
    setListenerRetryTick((t) => t + 1);
  }, []);

  const dismissFirestoreRulesAlert = useCallback(() => {
    setFirestoreRulesAlert(null);
  }, []);

  const markRulesAsPublished = useCallback(() => {
    setConfirmedRulesHash(CURRENT_RULES_FINGERPRINT);
    setFirestoreRulesAlert(null);
    try {
      localStorage.setItem(RULES_CONFIRMED_STORAGE_KEY, CURRENT_RULES_FINGERPRINT);
    } catch {
      // ignore storage errors
    }
  }, []);

  const clearOfflineSyncBanner = useCallback(() => {
    setOfflineSyncBanner(null);
  }, []);

  const connectGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const user = await signInWithGooglePopup();
      if (isLocalDbOnlyMode()) {
        setFirebaseUser(user);
        return user;
      }
      await ensureUserBootstrap(user);
      return user;
    } catch (err: any) {
      const msg =
        err?.message ||
        `Gagal autentikasi. Gunakan akun ${BOOTSTRAPPED_ADMIN_EMAILS.join(" / ")}.`;
      setAuthError(msg);
      throw err;
    }
  }, []);

  const disconnectGoogle = useCallback(async () => {
    await signOutFirebase();
    setFirebaseUser(null);
    setAuthError(null);
  }, []);

  const activeWeekConfig = useMemo<WeekConfigFsDoc>(() => {
    const configs = firestoreDataset?.week_configs || [];
    const matched = configs.find((c) => c.crop_year === "FY2026" || c.doc_id === "FY2026") || configs[0];
    return matched ? normalizeWeekConfigDoc(matched) : buildDefaultWeekConfig("FY2026");
  }, [firestoreDataset?.week_configs]);

  const saveWeekConfig = useCallback(async (config: WeekConfigFsDoc): Promise<WeekConfigFsDoc> => {
    const current = isLocalDbOnlyMode() ? null : auth?.currentUser || null;
    const saved = await saveWeekConfigFirestore(current, config);
    setFirestoreDataset((prev) => {
      const base = prev || EMPTY_DATASET;
      const prevConfigs = [...(base.week_configs || [])];
      const idx = prevConfigs.findIndex(
        (c) => c.doc_id === saved.doc_id || c.crop_year === saved.crop_year,
      );
      if (idx >= 0) prevConfigs[idx] = saved;
      else prevConfigs.push(saved);
      return {
        ...base,
        week_configs: prevConfigs,
      };
    });
    return saved;
  }, []);

  const saveWeeklyPartnerReport = useCallback(
    async (params: {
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
    }): Promise<WeeklyPartnerReportFsDoc> => {
      const current = isLocalDbOnlyMode() ? null : auth?.currentUser || null;
      const datasetSnapshot = firestoreDatasetRef.current || EMPTY_DATASET;
      const result = await saveWeeklyPartnerReportCellFirestore(current, {
        ...params,
        currentDataset: datasetSnapshot,
      });

      setFirestoreDataset((prev) => {
        const base = prev || EMPTY_DATASET;
        const nextHybrids = [...base.hybrids];
        if (result.createdHybrid) {
          const existsH = nextHybrids.some(
            (h) => toValidDocId(h.doc_id) === toValidDocId(result.createdHybrid!.doc_id),
          );
          if (!existsH) {
            nextHybrids.push(result.createdHybrid);
          }
        }
        const prevReports = [...(base.weekly_partner_reports || [])];
        const idx = prevReports.findIndex(
          (r) => toValidDocId(r.doc_id) === toValidDocId(result.reportDoc.doc_id),
        );
        if (idx >= 0) prevReports[idx] = result.reportDoc;
        else prevReports.push(result.reportDoc);
        const nextDataset: NormalizedDataset = {
          ...base,
          hybrids: nextHybrids,
          weekly_partner_reports: prevReports,
        };
        firestoreDatasetRef.current = nextDataset;
        return nextDataset;
      });

      return result.reportDoc;
    },
    [],
  );

  const reconcileMonthEndPartnerHybrid = useCallback(
    async (params: {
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
    }): Promise<{
      reportDoc: WeeklyPartnerReportFsDoc;
      reconciliation: PartnerHybridReconciliationResult;
    }> => {
      const current = isLocalDbOnlyMode() ? null : auth?.currentUser || null;
      const datasetSnapshot = firestoreDatasetRef.current || EMPTY_DATASET;
      const result = await reconcileMonthEndPartnerHybridFirestore(current, {
        ...params,
        currentDataset: datasetSnapshot,
      });

      const dirtyLots = (params.dirtyItemsForPartnerHybrid || []).filter(
        (i) => i.isNew || i.isEdited || String(i.condition || "").trim().toLowerCase() === "habis",
      );
      if (dirtyLots.length > 0) {
        applyLocalActivityPatch({
          kioskName: params.kioskName,
          checkerName: params.checkerName,
          items: dirtyLots,
        });
      }
      for (const grp of params.extraDirtyLotGroups || []) {
        const grpDirty = (grp.items || []).filter(
          (i) => i.isNew || i.isEdited || String(i.condition || "").trim().toLowerCase() === "habis",
        );
        if (grpDirty.length > 0) {
          applyLocalActivityPatch({
            kioskName: grp.kioskName,
            checkerName: params.checkerName,
            items: grpDirty,
          });
        }
      }

      setFirestoreDataset((prev) => {
        const base = prev || EMPTY_DATASET;
        const prevReports = [...(base.weekly_partner_reports || [])];
        const idx = prevReports.findIndex(
          (r) => toValidDocId(r.doc_id) === toValidDocId(result.reportDoc.doc_id),
        );
        if (idx >= 0) prevReports[idx] = result.reportDoc;
        else prevReports.push(result.reportDoc);
        return {
          ...base,
          weekly_partner_reports: prevReports,
        };
      });

      return result;
    },
    [applyLocalActivityPatch],
  );

  const markWeeklyPartnerReportOpenLocally = useCallback(
    (params: {
      partnerId: string;
      hybridId: string;
      monthKey: FiscalMonthKey;
      cropYear?: string;
    }) => {
      const targetDocId = buildWeeklyPartnerReportDocId(
        params.partnerId,
        params.hybridId,
        params.cropYear || "FY2026",
      );
      setFirestoreDataset((prev) => {
        if (!prev) return prev;
        const list = [...(prev.weekly_partner_reports || [])];
        const idx = list.findIndex((r) => toValidDocId(r.doc_id) === targetDocId);
        if (idx < 0) return prev;
        const docItem = list[idx];
        const monthCell = docItem?.[params.monthKey];
        if (!monthCell || monthCell.status !== "reconciled") return prev;
        const weekMap: Partial<Record<WeekKey, WeeklyPartnerReportWeekCell>> = {};
        WEEK_KEYS.forEach((wk) => {
          if (monthCell[wk]) weekMap[wk] = monthCell[wk]!;
        });
        const reopened = computeWeeklyPartnerReportMonthTotals({
          weeks: weekMap,
          openingStock: monthCell.opening_stock ?? 0,
          status: "open",
          reconciledAt: null,
        });
        list[idx] = normalizeWeeklyPartnerReportDoc({
          ...docItem,
          [params.monthKey]: reopened,
        });
        return {
          ...prev,
          weekly_partner_reports: list,
        };
      });
    },
    [],
  );

  const hasFirestoreData = Boolean(
    firestoreDataset &&
      (firestoreDataset.employees.length > 0 ||
        firestoreDataset.partners.length > 0 ||
        firestoreDataset.opname_logs.length > 0 ||
        firestoreDataset.dr_shipments.length > 0 ||
        (firestoreDataset.weekly_partner_reports?.length || 0) > 0),
  );

  const needsRulesPublish = isLocalDbOnlyMode()
    ? false
    : confirmedRulesHash !== CURRENT_RULES_FINGERPRINT;

  const contextValue = useMemo<FirebaseContextValue>(
    () => ({
      firebaseUser,
      isAuthReady,
      isAuthorizedFirebase,
      isFirestoreConnected,
      isOnline,
      authError,
      firestoreReadError,
      isFirestoreQuotaExceeded,
      firestoreRulesAlert,
      dismissFirestoreRulesAlert,
      rulesFingerprint: CURRENT_RULES_FINGERPRINT,
      needsRulesPublish,
      markRulesAsPublished,
      firestoreDataset,
      firestoreAccessRules,
      hasFirestoreData,
      isLoadingFirestore,
      isMigrating,
      migrationStage,
      syncMode,
      lastSyncAt,
      needsRefresh,
      refreshReason,
      pendingOfflineCount,
      isSyncingOfflineQueue,
      offlineSyncBanner,
      clearOfflineSyncBanner,
      connectGoogle,
      disconnectGoogle,
      migrateDatasetToFirestore,
      syncFromSourceToFirestore,
      reloadFromFirestore,
      removeLocalFirestoreDocs,
      applyLocalActivityPatch,
      syncOfflineQueueNow,
      retryFirestoreSync,
      activeWeekConfig,
      saveWeekConfig,
      saveWeeklyPartnerReport,
      reconcileMonthEndPartnerHybrid,
      markWeeklyPartnerReportOpenLocally,
    }),
    [
      firebaseUser,
      isAuthReady,
      isAuthorizedFirebase,
      isFirestoreConnected,
      isOnline,
      authError,
      firestoreReadError,
      isFirestoreQuotaExceeded,
      firestoreRulesAlert,
      dismissFirestoreRulesAlert,
      needsRulesPublish,
      markRulesAsPublished,
      firestoreDataset,
      firestoreAccessRules,
      hasFirestoreData,
      isLoadingFirestore,
      isMigrating,
      migrationStage,
      syncMode,
      lastSyncAt,
      needsRefresh,
      refreshReason,
      pendingOfflineCount,
      isSyncingOfflineQueue,
      offlineSyncBanner,
      clearOfflineSyncBanner,
      connectGoogle,
      disconnectGoogle,
      migrateDatasetToFirestore,
      syncFromSourceToFirestore,
      reloadFromFirestore,
      removeLocalFirestoreDocs,
      applyLocalActivityPatch,
      syncOfflineQueueNow,
      retryFirestoreSync,
      activeWeekConfig,
      saveWeekConfig,
      saveWeeklyPartnerReport,
      reconcileMonthEndPartnerHybrid,
      markWeeklyPartnerReportOpenLocally,
    ],
  );

  return (
    <FirebaseContext.Provider value={contextValue}>
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error("useFirebase must be used inside FirebaseProvider");
  }
  return ctx;
}
