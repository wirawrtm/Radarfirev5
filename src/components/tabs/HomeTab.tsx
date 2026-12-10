import React, {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CROP_OPTIONS } from "../../utils/constants";
import {
  cleanForMatch,
  extractExpFromLot,
  matchNames,
  safeParseFloat,
} from "../../utils/formatters";
import { DetailItemSection } from "../common/DetailItemSection";
import { ConfirmModal } from "../modals/ConfirmModal";
import { EditModal } from "../modals/EditModal";
import {
  computePartnerHybridOpeningStock,
  computePartnerHybridReconciliation,
  formatWeekRangeShort,
  getTodayIsoLocal,
  getWeekRangeDayCount,
  getWeekRangesForMonth,
  toStrictDivision,
  toValidDocId,
  WEEK_KEYS,
  type DivisionStrict,
  type FiscalMonthKey,
  type HybridFsDoc,
  type PartnerHybridReconciliationResult,
  type WeekConfigFsDoc,
  type WeekKey,
  type WeeklyPartnerReportFsDoc,
} from "../../utils/firestoreNormalization";

const QrScanModal = lazy(() => import("../modals/QrScanModal"));

interface HomeTabProps {
  isBusinessAnalyst: boolean;
  selectedKiosk: string;
  setSelectedKiosk: (v: string) => void;
  myKiosks: any[];
  kiosks: any[];
  lotNo: string;
  setLotNo: (v: string) => void;
  qty: string;
  setQty: (v: string) => void;
  isLotChecking: boolean;
  lotIntel: any;
  isLotNotFound: boolean;
  manualHybrid: string;
  setManualHybrid: (v: string) => void;
  manualHybridCustom: string;
  setManualHybridCustom: (v: string) => void;
  manualCrop: string;
  setManualCrop: (v: string) => void;
  manualDrDate: string;
  setManualDrDate: (v: string) => void;
  manualExpDate: string;
  setManualExpDate: (v: string) => void;
  materialsList: string[];
  handleAddLocal: () => void;
  workingData: any[];
  editModal: { isOpen: boolean; item: any };
  setEditModal: (v: { isOpen: boolean; item: any }) => void;
  deleteModal: { isOpen: boolean; item: any };
  setDeleteModal: (v: { isOpen: boolean; item: any }) => void;
  handleEditLocal: (id: any, newQty: any, updatedFields?: any) => void;
  handleDeleteLocal: () => void;
  handleUploadActivity: () => void;
  isSyncing: boolean;
  hasChanges: boolean;
  isActionLoading: boolean;
  isScannerOpen: boolean;
  setIsScannerOpen: (v: boolean) => void;
  filterBelowMonth?: string;
  activeWeekConfig?: WeekConfigFsDoc;
  selectedVisitDate?: string;
  onChangeVisitDate?: (dateIso: string) => void;
  activeInputMonthKey?: FiscalMonthKey;
  activeInputWeekKey?: WeekKey;
  onSelectWeekKey?: (wk: WeekKey) => void;
  activitySyncError?: { message: string; detail?: string; isPermission: boolean } | null;
  onDismissActivitySyncError?: () => void;
  onDiscardChanges?: () => void;
  onCopyRules?: () => void;
  onShowRulesModal?: () => void;
  copiedRules?: boolean;
  rulesConsoleUrl?: string;
  rulesProjectId?: string;
  rulesFingerprint?: string;
  isAuthorizedFirebase?: boolean;
  onConnectGoogle?: () => void;
  weeklyPartnerReports?: WeeklyPartnerReportFsDoc[];
  hybridsCatalog?: HybridFsDoc[];
  cropYear?: string;
  checkerName?: string;
  checkerEmployeeId?: string | null;
  employeeDivisionGroup?: string;
  onSaveWeeklyPartnerReport?: (params: {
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
  onReconcileMonthEndPartnerHybrid?: (params: {
    partnerId: string;
    kioskName: string;
    checkerName: string;
    hybridId: string;
    hybridName: string;
    monthKey: FiscalMonthKey;
    cropYear?: string;
    partnerHybridLotRows: Array<Record<string, any>>;
    dirtyItemsForPartnerHybrid?: Array<Record<string, any>>;
  }) => Promise<{
    reportDoc: WeeklyPartnerReportFsDoc;
    reconciliation: PartnerHybridReconciliationResult;
  }>;
}

type HomeInputMode = "weekly" | "closing";

interface HybridSummaryRow {
  hybridKey: string;
  hybridId: string;
  hybridName: string;
  cropType: string;
  weeklyDoc?: WeeklyPartnerReportFsDoc;
  weeklyMonth?: WeeklyPartnerReportFsDoc[FiscalMonthKey];
  openingKg: number;
  lotRows: any[];
  dirtyLotRows: any[];
  reconciliation: PartnerHybridReconciliationResult;
}

function fmtKg(val: number): string {
  const n = Number(val || 0);
  return Number.isInteger(n)
    ? n.toLocaleString("id-ID")
    : n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
}

export default function HomeTab({
  isBusinessAnalyst,
  selectedKiosk,
  setSelectedKiosk,
  myKiosks,
  kiosks,
  lotNo,
  setLotNo,
  qty,
  setQty,
  isLotChecking,
  lotIntel,
  isLotNotFound,
  manualHybrid,
  setManualHybrid,
  manualHybridCustom,
  setManualHybridCustom,
  manualCrop,
  setManualCrop,
  manualDrDate,
  setManualDrDate,
  manualExpDate,
  setManualExpDate,
  materialsList,
  handleAddLocal,
  workingData,
  editModal,
  setEditModal,
  deleteModal,
  setDeleteModal,
  handleEditLocal,
  handleDeleteLocal,
  handleUploadActivity,
  isSyncing,
  hasChanges,
  isActionLoading,
  isScannerOpen,
  setIsScannerOpen,
  filterBelowMonth = "All",
  activeWeekConfig,
  selectedVisitDate = "",
  onChangeVisitDate,
  activeInputMonthKey = "apr",
  activeInputWeekKey = "w1",
  onSelectWeekKey,
  activitySyncError,
  onDismissActivitySyncError,
  onDiscardChanges,
  onCopyRules,
  onShowRulesModal,
  copiedRules,
  rulesConsoleUrl,
  rulesProjectId,
  rulesFingerprint,
  isAuthorizedFirebase,
  onConnectGoogle,
  weeklyPartnerReports = [],
  hybridsCatalog = [],
  cropYear = "FY2026",
  checkerName = "",
  checkerEmployeeId = null,
  employeeDivisionGroup = "",
  onSaveWeeklyPartnerReport,
  onReconcileMonthEndPartnerHybrid,
}: HomeTabProps) {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const [homeInputMode, setHomeInputMode] = useState<HomeInputMode>("weekly");
  const [selectedWeeklyCrop, setSelectedWeeklyCrop] = useState<DivisionStrict>("Field Corn");
  const [weeklyHybridSearch, setWeeklyHybridSearch] = useState<string>("");
  const [weeklyDrafts, setWeeklyDrafts] = useState<
    Record<string, { inStr: string; pogStr: string }>
  >({});
  const [savingHybridKey, setSavingHybridKey] = useState<string | null>(null);
  const [isSavingAllWeekly, setIsSavingAllWeekly] = useState(false);
  const [rowSavedFlashKey, setRowSavedFlashKey] = useState<string | null>(null);
  const [highlightedHybridKey, setHighlightedHybridKey] = useState<string | null>(null);
  const [showCustomHybridForm, setShowCustomHybridForm] = useState(false);
  const [customHybridName, setCustomHybridName] = useState("");
  const [customHybridInStr, setCustomHybridInStr] = useState("");
  const [customHybridPogStr, setCustomHybridPogStr] = useState("");
  const [weeklyFeedback, setWeeklyFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [reconcilingKey, setReconcilingKey] = useState<string | null>(null);
  const [closingFeedback, setClosingFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const hybridCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Determine allowed crops based on active employee's division group:
  // - Field Corn => ["Field Corn"]
  // - Vegetables (or Fresh Corn) => ["Fresh Corn", "Vegetables"]
  // - All / empty => all crops
  const allowedCrops = useMemo<DivisionStrict[]>(() => {
    const norm = String(employeeDivisionGroup || "").trim().toLowerCase();
    if (!norm || norm === "all") {
      return [...CROP_OPTIONS] as DivisionStrict[];
    }
    if (norm.includes("field")) {
      return ["Field Corn"];
    }
    if (norm.includes("veg") || norm.includes("fresh")) {
      return ["Fresh Corn", "Vegetables"];
    }
    return [...CROP_OPTIONS] as DivisionStrict[];
  }, [employeeDivisionGroup]);

  const effectiveWeeklyCrop: DivisionStrict = allowedCrops.includes(selectedWeeklyCrop)
    ? selectedWeeklyCrop
    : allowedCrops[0];

  // Keep manualCrop synced inside allowedCrops
  useEffect(() => {
    if (!allowedCrops.includes(manualCrop as DivisionStrict)) {
      setManualCrop(allowedCrops[0]);
    }
  }, [allowedCrops, manualCrop, setManualCrop]);

  const monthWeekRanges = useMemo(
    () => getWeekRangesForMonth(activeInputMonthKey, activeWeekConfig),
    [activeInputMonthKey, activeWeekConfig],
  );
  const activeWeekRange = monthWeekRanges[activeInputWeekKey];
  const activeWeekDays = getWeekRangeDayCount(activeWeekRange);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filteredKiosks = useMemo(
    () =>
      myKiosks.filter((k) =>
        String(k.name || "")
          .toLowerCase()
          .includes(searchTerm.toLowerCase()),
      ),
    [myKiosks, searchTerm],
  );

  const selectedKioskObj = useMemo(() => {
    const rawTarget = String(selectedKiosk || "").trim().toLowerCase();
    const cleanTarget = cleanForMatch(selectedKiosk);
    return (
      myKiosks.find((k) => String(k.name || "").trim().toLowerCase() === rawTarget) ||
      myKiosks.find((k) => cleanForMatch(k.name) === cleanTarget) ||
      kiosks.find((k) => String(k.name || "").trim().toLowerCase() === rawTarget) ||
      kiosks.find((k) => cleanForMatch(k.name) === cleanTarget)
    );
  }, [myKiosks, kiosks, selectedKiosk]);

  const selectedPartnerId = selectedKioskObj?.doc_id || selectedKioskObj?.id || "";

  const selectedCategory = useMemo(
    () => selectedKioskObj?.category || "Uncategorized",
    [selectedKioskObj],
  );

  const currentKioskItems = useMemo(
    () =>
      workingData.filter((item) => {
        if (selectedPartnerId && item.partner_id) {
          return String(item.partner_id) === String(selectedPartnerId);
        }
        return (
          cleanForMatch(item.kiosk) === cleanForMatch(selectedKiosk) ||
          matchNames(item.kiosk, selectedKiosk)
        );
      }),
    [workingData, selectedKiosk, selectedPartnerId],
  );

  // Build Hybrid lookup maps from hybridsCatalog + materialsList + currentKioskItems
  const hybridCatalogLookup = useMemo(() => {
    const byId = new Map<string, HybridFsDoc>();
    const byCleanName = new Map<string, HybridFsDoc>();
    const namesSet = new Set<string>();

    (hybridsCatalog || []).forEach((h) => {
      if (!h?.hybrid_name) return;
      byId.set(toValidDocId(h.doc_id), h);
      byCleanName.set(cleanForMatch(h.hybrid_name), h);
      namesSet.add(String(h.hybrid_name).trim().toUpperCase());
    });
    (materialsList || []).forEach((m) => {
      if (m && String(m).trim()) namesSet.add(String(m).trim().toUpperCase());
    });
    currentKioskItems.forEach((it) => {
      const hName = String(it?.hybrid || "").trim().toUpperCase();
      if (hName && hName !== "BELUM TERPETAKAN") {
        namesSet.add(hName);
      }
    });

    return {
      byId,
      byCleanName,
      sortedNames: Array.from(namesSet).sort((a, b) => a.localeCompare(b)),
    };
  }, [hybridsCatalog, materialsList, currentKioskItems]);

  // Build per-Hybrid summary for the currently selected Partner + Month
  const partnerHybridSummaries = useMemo<HybridSummaryRow[]>(() => {
    const map = new Map<string, HybridSummaryRow>();

    // 1. Group current partner's lots by hybrid clean name
    currentKioskItems.forEach((row) => {
      const rawHybridName = String(row?.hybrid || "Belum Terpetakan").trim().toUpperCase();
      const hKey = cleanForMatch(rawHybridName) || "BELUMTERPETAKAN";
      const catalogMatch = hybridCatalogLookup.byCleanName.get(hKey);
      let entry = map.get(hKey);
      if (!entry) {
        entry = {
          hybridKey: hKey,
          hybridId: catalogMatch ? toValidDocId(catalogMatch.doc_id) : "",
          hybridName: catalogMatch?.hybrid_name || rawHybridName,
          cropType: String(row?.crops || catalogMatch?.crop_type || "Field Corn"),
          lotRows: [],
          dirtyLotRows: [],
          openingKg: 0,
          reconciliation: computePartnerHybridReconciliation({
            weeklyMonth: null,
            lotRowsForPartnerHybrid: [],
            monthKey: activeInputMonthKey,
          }),
        };
        map.set(hKey, entry);
      }
      entry.lotRows.push(row);
      if (
        row.isNew ||
        row.isEdited ||
        String(row.condition || "").trim().toLowerCase() === "habis"
      ) {
        entry.dirtyLotRows.push(row);
      }
    });

    // 2. Attach weekly_partner_reports docs for this partner
    if (selectedPartnerId) {
      const cleanPid = toValidDocId(selectedPartnerId);
      (weeklyPartnerReports || []).forEach((docItem) => {
        if (toValidDocId(docItem.partner_id) !== cleanPid) return;
        const catalogMatch = hybridCatalogLookup.byId.get(toValidDocId(docItem.hybrid_id));
        const hybName = String(catalogMatch?.hybrid_name || docItem.hybrid_id || "").toUpperCase();
        const hKey = cleanForMatch(hybName) || toValidDocId(docItem.hybrid_id);
        let entry = map.get(hKey);
        if (!entry) {
          entry = {
            hybridKey: hKey,
            hybridId: toValidDocId(docItem.hybrid_id),
            hybridName: hybName,
            cropType: catalogMatch?.crop_type || "Field Corn",
            lotRows: [],
            dirtyLotRows: [],
            openingKg: 0,
            reconciliation: computePartnerHybridReconciliation({
              weeklyMonth: null,
              lotRowsForPartnerHybrid: [],
              monthKey: activeInputMonthKey,
            }),
          };
          map.set(hKey, entry);
        } else if (!entry.hybridId) {
          entry.hybridId = toValidDocId(docItem.hybrid_id);
        }
        entry.weeklyDoc = docItem;
        entry.weeklyMonth = docItem[activeInputMonthKey] || undefined;
      });
    }

    // 3. Compute opening stock & reconciliation for each hybrid
    const list: HybridSummaryRow[] = [];
    map.forEach((entry) => {
      const computedOpening = computePartnerHybridOpeningStock({
        monthKey: activeInputMonthKey,
        partnerLotRows: entry.lotRows,
        weeklyDoc: entry.weeklyDoc,
      });
      const effectiveOpening =
        computedOpening > 0 ? computedOpening : safeParseFloat(entry.weeklyMonth?.opening_stock);
      const reconciliation = computePartnerHybridReconciliation({
        weeklyMonth: entry.weeklyMonth,
        lotRowsForPartnerHybrid: entry.lotRows,
        monthKey: activeInputMonthKey,
      });
      // Only include in summary if there is activity/opening/weekly/lots AND matches employee's allowed crops
      const effectiveCrop = toStrictDivision(
        hybridCatalogLookup.byCleanName.get(entry.hybridKey)?.crop_type || entry.cropType,
      );
      if (
        (entry.lotRows.length > 0 ||
          reconciliation.hasWeeklyReport ||
          effectiveOpening > 0) &&
        allowedCrops.includes(effectiveCrop)
      ) {
        list.push({
          ...entry,
          cropType: effectiveCrop,
          openingKg: effectiveOpening,
          reconciliation,
        });
      }
    });

    return list.sort((a, b) => {
      const rank = (s: PartnerHybridReconciliationResult["status"]) =>
        s === "mismatch" ? 0 : s === "open" ? 1 : s === "unreported" ? 2 : 3;
      const rDiff = rank(a.reconciliation.status) - rank(b.reconciliation.status);
      if (rDiff !== 0) return rDiff;
      return a.hybridName.localeCompare(b.hybridName);
    });
  }, [
    currentKioskItems,
    hybridCatalogLookup,
    selectedPartnerId,
    weeklyPartnerReports,
    activeInputMonthKey,
    allowedCrops,
  ]);

  // Default weekly crop selection to the partner's division (constrained to employee's allowedCrops)
  useEffect(() => {
    const rawDiv = String(selectedKioskObj?.division_group || "").trim();
    const preferred =
      rawDiv && rawDiv.toLowerCase() !== "all"
        ? toStrictDivision(rawDiv)
        : allowedCrops[0];
    setSelectedWeeklyCrop(
      allowedCrops.includes(preferred) ? preferred : allowedCrops[0],
    );
  }, [selectedPartnerId, selectedKioskObj?.division_group, allowedCrops]);

  // Reset inline weekly drafts whenever partner/month/week changes
  useEffect(() => {
    setWeeklyDrafts({});
    setWeeklyFeedback(null);
    setRowSavedFlashKey(null);
  }, [selectedPartnerId, activeInputMonthKey, activeInputWeekKey]);

  // Scroll highlighted hybrid card into view after jumping from Closing tab
  useEffect(() => {
    if (homeInputMode !== "weekly" || !highlightedHybridKey) return;
    const timer = window.setTimeout(() => {
      const el = hybridCardRefs.current[highlightedHybridKey];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [homeInputMode, highlightedHybridKey, selectedWeeklyCrop]);

  const partnerSummaryByKey = useMemo(() => {
    const map = new Map<string, HybridSummaryRow>();
    partnerHybridSummaries.forEach((s) => map.set(s.hybridKey, s));
    return map;
  }, [partnerHybridSummaries]);

  // Build all hybrids grouped by strict crop (Field Corn | Fresh Corn | Vegetables)
  const hybridsByCrop = useMemo(() => {
    const buckets: Record<
      DivisionStrict,
      Array<{
        hybridKey: string;
        hybridId: string;
        hybridName: string;
        sku: string;
        cropType: DivisionStrict;
        openingKg: number;
        priorEnding: number;
        summary?: HybridSummaryRow;
        savedCell?: NonNullable<HybridSummaryRow["weeklyMonth"]>[WeekKey];
      }>
    > = {
      "Field Corn": [],
      "Fresh Corn": [],
      Vegetables: [],
    };
    const seenByCrop: Record<DivisionStrict, Set<string>> = {
      "Field Corn": new Set(),
      "Fresh Corn": new Set(),
      Vegetables: new Set(),
    };

    const addHybridItem = (params: {
      hybridId?: string;
      hybridName: string;
      sku?: string;
      cropType: DivisionStrict;
    }) => {
      const displayName = String(params.hybridName || "").trim().toUpperCase();
      const hKey = cleanForMatch(displayName);
      if (!hKey || hKey === "BELUMTERPETAKAN") return;
      const crop = params.cropType;
      if (seenByCrop[crop].has(hKey)) return;
      seenByCrop[crop].add(hKey);

      const summary = partnerSummaryByKey.get(hKey);
      const openingKg = summary?.openingKg ?? 0;
      const wm = summary?.weeklyMonth;
      const curWkIdx = WEEK_KEYS.indexOf(activeInputWeekKey);
      let running = openingKg;
      for (let i = 0; i < curWkIdx; i++) {
        const wk = WEEK_KEYS[i];
        const c = wm?.[wk];
        if (c) {
          running = Math.max(
            0,
            Number((running + safeParseFloat(c.in) - safeParseFloat(c.pog)).toFixed(4)),
          );
        }
      }

      buckets[crop].push({
        hybridKey: hKey,
        hybridId: params.hybridId || summary?.hybridId || "",
        hybridName: summary?.hybridName || displayName,
        sku: params.sku || "",
        cropType: crop,
        openingKg,
        priorEnding: Number(running.toFixed(4)),
        summary,
        savedCell: wm?.[activeInputWeekKey],
      });
    };

    // 1. All catalog hybrids from Firestore `hybrids`
    (hybridsCatalog || []).forEach((h) => {
      if (!h?.hybrid_name) return;
      addHybridItem({
        hybridId: toValidDocId(h.doc_id),
        hybridName: h.hybrid_name,
        sku: h.sku || "",
        cropType: toStrictDivision(h.crop_type),
      });
    });

    // 2. Include any partner-specific hybrids (e.g. custom hybrids) matching crop
    partnerHybridSummaries.forEach((s) => {
      const catalogMatch = hybridCatalogLookup.byCleanName.get(s.hybridKey);
      const crop = toStrictDivision(catalogMatch?.crop_type || s.cropType);
      addHybridItem({
        hybridId: s.hybridId || catalogMatch?.doc_id || "",
        hybridName: s.hybridName,
        sku: catalogMatch?.sku || "",
        cropType: crop,
      });
    });

    (Object.keys(buckets) as DivisionStrict[]).forEach((crop) => {
      buckets[crop].sort((a, b) => a.hybridName.localeCompare(b.hybridName));
    });

    return buckets;
  }, [
    hybridsCatalog,
    partnerHybridSummaries,
    partnerSummaryByKey,
    hybridCatalogLookup,
    activeInputWeekKey,
  ]);

  const cropHybridsList = hybridsByCrop[effectiveWeeklyCrop] || [];

  const filteredMaterialsList = useMemo(() => {
    if (allowedCrops.length >= CROP_OPTIONS.length || (hybridsCatalog || []).length === 0) {
      return materialsList;
    }
    return materialsList.filter((mat) => {
      const catMatch = hybridCatalogLookup.byCleanName.get(cleanForMatch(mat));
      if (!catMatch?.crop_type) return false;
      return allowedCrops.includes(toStrictDivision(catMatch.crop_type));
    });
  }, [materialsList, hybridsCatalog, hybridCatalogLookup, allowedCrops]);

  const filteredCropHybridsList = useMemo(() => {
    const sq = weeklyHybridSearch.trim().toLowerCase();
    if (!sq) return cropHybridsList;
    return cropHybridsList.filter(
      (it) =>
        it.hybridName.toLowerCase().includes(sq) ||
        it.sku.toLowerCase().includes(sq),
    );
  }, [cropHybridsList, weeklyHybridSearch]);

  const isCropHybridDirty = (item: (typeof cropHybridsList)[number]) => {
    const draft = weeklyDrafts[item.hybridKey];
    if (!draft) return false;
    const savedIn = item.savedCell ? String(item.savedCell.in ?? 0) : "";
    const savedPog = item.savedCell ? String(item.savedCell.pog ?? 0) : "";
    return draft.inStr !== savedIn || draft.pogStr !== savedPog;
  };

  const dirtyCropItems = useMemo(
    () =>
      cropHybridsList.filter((item) => {
        const draft = weeklyDrafts[item.hybridKey];
        if (!draft) return false;
        const savedIn = item.savedCell ? String(item.savedCell.in ?? 0) : "";
        const savedPog = item.savedCell ? String(item.savedCell.pog ?? 0) : "";
        return draft.inStr !== savedIn || draft.pogStr !== savedPog;
      }),
    [cropHybridsList, weeklyDrafts],
  );

  const mismatchCount = useMemo(
    () =>
      partnerHybridSummaries.filter((s) => s.reconciliation.status === "mismatch").length,
    [partnerHybridSummaries],
  );

  const readyToReconcileCount = useMemo(
    () =>
      partnerHybridSummaries.filter(
        (s) => s.reconciliation.status === "open" && s.reconciliation.isMatched,
      ).length,
    [partnerHybridSummaries],
  );

  const handleUpdateWeeklyDraft = (
    hybridKey: string,
    savedCell: NonNullable<HybridSummaryRow["weeklyMonth"]>[WeekKey] | undefined,
    field: "inStr" | "pogStr",
    value: string,
  ) => {
    setWeeklyDrafts((prev) => {
      const existing = prev[hybridKey] || {
        inStr: savedCell ? String(savedCell.in ?? 0) : "",
        pogStr: savedCell ? String(savedCell.pog ?? 0) : "",
      };
      return {
        ...prev,
        [hybridKey]: {
          ...existing,
          [field]: value,
        },
      };
    });
  };

  const handleSaveSingleHybridWeekly = async (item: (typeof cropHybridsList)[number]) => {
    if (!onSaveWeeklyPartnerReport) return;
    if (!selectedPartnerId) {
      setWeeklyFeedback({
        type: "error",
        text: `Mitra "${selectedKiosk}" belum memiliki Partner ID Firestore. Pastikan mitra terdaftar di menu Partner.`,
      });
      return;
    }

    const draft = weeklyDrafts[item.hybridKey];
    const rawIn = draft ? draft.inStr : item.savedCell ? String(item.savedCell.in ?? 0) : "";
    const rawPog = draft ? draft.pogStr : item.savedCell ? String(item.savedCell.pog ?? 0) : "";
    const inKg = rawIn === "" ? 0 : Number(rawIn);
    const pogKg = rawPog === "" ? 0 : Number(rawPog);

    if (!Number.isFinite(inKg) || inKg < 0 || !Number.isFinite(pogKg) || pogKg < 0) {
      setWeeklyFeedback({
        type: "error",
        text: `Nilai Stock In dan POG untuk ${item.hybridName} tidak boleh negatif.`,
      });
      return;
    }

    setSavingHybridKey(item.hybridKey);
    setWeeklyFeedback(null);
    try {
      await onSaveWeeklyPartnerReport({
        partnerId: selectedPartnerId,
        partnerName: selectedKiosk,
        hybridId: item.hybridId || null,
        hybridName: item.hybridName,
        cropType: item.cropType,
        employeeId: checkerEmployeeId || selectedKioskObj?.pic_employee_id || null,
        checkerName,
        monthKey: activeInputMonthKey,
        weekKey: activeInputWeekKey,
        inKg,
        pogKg,
        visitDate: selectedVisitDate || getTodayIsoLocal(),
        openingStock: item.openingKg,
        cropYear,
      });
      setWeeklyDrafts((prev) => {
        const next = { ...prev };
        delete next[item.hybridKey];
        return next;
      });
      setRowSavedFlashKey(item.hybridKey);
      setWeeklyFeedback({
        type: "success",
        text: `${item.hybridName} (${activeInputWeekKey.toUpperCase()} · ${activeInputMonthKey.toUpperCase()}) tersimpan — In: ${fmtKg(inKg)} Kg, POG: ${fmtKg(pogKg)} Kg.`,
      });
    } catch (err: any) {
      setWeeklyFeedback({
        type: "error",
        text:
          err?.diagnosticMessage ||
          err?.message ||
          `Gagal menyimpan laporan mingguan ${item.hybridName}.`,
      });
    } finally {
      setSavingHybridKey(null);
    }
  };

  const handleSaveAllDirtyWeekly = async () => {
    if (!onSaveWeeklyPartnerReport || dirtyCropItems.length === 0) return;
    if (!selectedPartnerId) {
      setWeeklyFeedback({
        type: "error",
        text: `Mitra "${selectedKiosk}" belum memiliki Partner ID Firestore.`,
      });
      return;
    }

    for (const item of dirtyCropItems) {
      const draft = weeklyDrafts[item.hybridKey];
      const inKg = draft.inStr === "" ? 0 : Number(draft.inStr);
      const pogKg = draft.pogStr === "" ? 0 : Number(draft.pogStr);
      if (!Number.isFinite(inKg) || inKg < 0 || !Number.isFinite(pogKg) || pogKg < 0) {
        setWeeklyFeedback({
          type: "error",
          text: `Nilai Stock In dan POG untuk ${item.hybridName} tidak boleh negatif.`,
        });
        return;
      }
    }

    setIsSavingAllWeekly(true);
    setWeeklyFeedback(null);
    let savedCount = 0;
    try {
      const visitDate = selectedVisitDate || getTodayIsoLocal();
      const savedKeys: string[] = [];
      for (const item of dirtyCropItems) {
        const draft = weeklyDrafts[item.hybridKey];
        const inKg = draft.inStr === "" ? 0 : Number(draft.inStr);
        const pogKg = draft.pogStr === "" ? 0 : Number(draft.pogStr);
        await onSaveWeeklyPartnerReport({
          partnerId: selectedPartnerId,
          partnerName: selectedKiosk,
          hybridId: item.hybridId || null,
          hybridName: item.hybridName,
          cropType: item.cropType,
          employeeId: checkerEmployeeId || selectedKioskObj?.pic_employee_id || null,
          checkerName,
          monthKey: activeInputMonthKey,
          weekKey: activeInputWeekKey,
          inKg,
          pogKg,
          visitDate,
          openingStock: item.openingKg,
          cropYear,
        });
        savedKeys.push(item.hybridKey);
        savedCount += 1;
      }
      setWeeklyDrafts((prev) => {
        const next = { ...prev };
        savedKeys.forEach((k) => delete next[k]);
        return next;
      });
      setWeeklyFeedback({
        type: "success",
        text: `${savedCount} laporan hybrid (${activeInputWeekKey.toUpperCase()} · ${activeInputMonthKey.toUpperCase()}) berhasil disimpan.`,
      });
    } catch (err: any) {
      setWeeklyFeedback({
        type: "error",
        text:
          err?.diagnosticMessage ||
          err?.message ||
          `Terjadi kesalahan saat menyimpan (${savedCount} tersimpan sebelumnya).`,
      });
    } finally {
      setIsSavingAllWeekly(false);
    }
  };

  const handleSaveCustomWeeklySubmit = async () => {
    if (!onSaveWeeklyPartnerReport) return;
    if (!selectedPartnerId) {
      setWeeklyFeedback({
        type: "error",
        text: `Mitra "${selectedKiosk}" belum memiliki Partner ID Firestore.`,
      });
      return;
    }
    const resolvedName = customHybridName.trim().toUpperCase();
    if (!resolvedName) {
      setWeeklyFeedback({
        type: "error",
        text: "Ketik nama Hybrid / Varietas baru terlebih dahulu.",
      });
      return;
    }
    const inKg = customHybridInStr === "" ? 0 : Number(customHybridInStr);
    const pogKg = customHybridPogStr === "" ? 0 : Number(customHybridPogStr);
    if (!Number.isFinite(inKg) || inKg < 0 || !Number.isFinite(pogKg) || pogKg < 0) {
      setWeeklyFeedback({
        type: "error",
        text: "Nilai Stock In dan POG tidak boleh negatif.",
      });
      return;
    }

    setSavingHybridKey("__CUSTOM__");
    setWeeklyFeedback(null);
    try {
      const catalogMatch = hybridCatalogLookup.byCleanName.get(cleanForMatch(resolvedName));
      await onSaveWeeklyPartnerReport({
        partnerId: selectedPartnerId,
        partnerName: selectedKiosk,
        hybridId: catalogMatch?.doc_id || null,
        hybridName: resolvedName,
        cropType: effectiveWeeklyCrop,
        employeeId: checkerEmployeeId || selectedKioskObj?.pic_employee_id || null,
        checkerName,
        monthKey: activeInputMonthKey,
        weekKey: activeInputWeekKey,
        inKg,
        pogKg,
        visitDate: selectedVisitDate || getTodayIsoLocal(),
        openingStock: 0,
        cropYear,
      });
      setCustomHybridName("");
      setCustomHybridInStr("");
      setCustomHybridPogStr("");
      setShowCustomHybridForm(false);
      setWeeklyFeedback({
        type: "success",
        text: `Varietas ${resolvedName} (${effectiveWeeklyCrop}) tersimpan untuk ${activeInputWeekKey.toUpperCase()}.`,
      });
    } catch (err: any) {
      setWeeklyFeedback({
        type: "error",
        text:
          err?.diagnosticMessage ||
          err?.message ||
          "Gagal menyimpan varietas baru.",
      });
    } finally {
      setSavingHybridKey(null);
    }
  };

  const handleJumpToWeeklyEdit = (hybridName: string, weekKey: WeekKey) => {
    const cleanTarget = cleanForMatch(hybridName);
    const catMatch = hybridCatalogLookup.byCleanName.get(cleanTarget);
    const sumMatch = partnerSummaryByKey.get(cleanTarget);
    const targetCropRaw = toStrictDivision(
      catMatch?.crop_type || sumMatch?.cropType || effectiveWeeklyCrop,
    );
    const targetCrop = allowedCrops.includes(targetCropRaw)
      ? targetCropRaw
      : allowedCrops[0];
    setSelectedWeeklyCrop(targetCrop);
    setWeeklyHybridSearch("");
    setHighlightedHybridKey(cleanTarget);
    onSelectWeekKey?.(weekKey);
    setHomeInputMode("weekly");
    setWeeklyFeedback(null);
    setClosingFeedback(null);
  };

  const handleReconcileHybrid = async (summary: HybridSummaryRow) => {
    if (!onReconcileMonthEndPartnerHybrid || !selectedPartnerId) return;
    const resolvedHybridId =
      summary.hybridId ||
      hybridCatalogLookup.byCleanName.get(summary.hybridKey)?.doc_id ||
      "";
    if (!resolvedHybridId) {
      setClosingFeedback({
        type: "error",
        text: `Hybrid "${summary.hybridName}" belum terdaftar ID-nya di Firestore.`,
      });
      return;
    }

    setReconcilingKey(summary.hybridKey);
    setClosingFeedback(null);
    try {
      await onReconcileMonthEndPartnerHybrid({
        partnerId: selectedPartnerId,
        kioskName: selectedKiosk,
        checkerName: checkerName || "Sales",
        hybridId: resolvedHybridId,
        hybridName: summary.hybridName,
        monthKey: activeInputMonthKey,
        cropYear,
        partnerHybridLotRows: summary.lotRows,
        dirtyItemsForPartnerHybrid: summary.dirtyLotRows,
      });
      setClosingFeedback({
        type: "success",
        text: `Closing ${summary.hybridName} (${activeInputMonthKey.toUpperCase()}) berhasil direkonsiliasi! Mingguan & Per Lot cocok 100%.`,
      });
    } catch (err: any) {
      setClosingFeedback({
        type: "error",
        text:
          err?.diagnosticMessage ||
          err?.message ||
          "Gagal melakukan rekonsiliasi akhir bulan.",
      });
    } finally {
      setReconcilingKey(null);
    }
  };

  return (
    <div className="animate-in fade-in slide-in-from-left-4 duration-300">
      {isBusinessAnalyst ? (
        <div className="bg-white p-6 rounded-[24px] shadow-[0_12px_32px_rgba(21,75,226,0.12)] border border-[#edecff] text-center max-w-md mx-auto my-12">
          <span className="material-symbols-outlined text-[48px] text-primary/40 mb-3">
            analytics
          </span>
          <h2 className="text-base font-semibold text-[#181a2c] mb-1.5">
            Akses Analis Bisnis
          </h2>
          <p className="text-xs text-[#8E94B7] leading-relaxed">
            Sebagai Business Analyst, Anda tidak perlu menginput stok secara
            manual untuk masing-masing Toko/Channel Partner melainkan memantau
            visualisasi, performa, dan ringkasan data. Silakan buka tab{" "}
            <strong className="text-primary font-medium">Stock</strong> atau{" "}
            <strong className="text-primary font-medium">POG</strong>.
          </p>
        </div>
      ) : (
        <>
          <div className="mb-4 ml-1">
            <h1 className="text-lg font-semibold text-[#181a2c] tracking-tight">
              Channel <span className="text-primary font-bold">Partner</span>
            </h1>
          </div>
          <div className="relative mb-5" ref={dropdownRef}>
            <button
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className="flex items-center justify-between w-full px-6 py-4 bg-gradient-to-r from-primary to-cyan-400 text-white rounded-full shadow-[0_12px_32px_rgba(21,75,226,0.25)] hover:shadow-[0_16px_40px_rgba(21,75,226,0.35)] hover:scale-[1.01] active:scale-[0.99] transition-all relative z-30"
            >
              <span className="font-semibold text-sm truncate">
                {selectedKiosk}
              </span>
              <span className="material-symbols-outlined text-white/80">
                unfold_more
              </span>
            </button>
            {isDropdownOpen && (
              <div className="absolute left-0 right-0 mt-2 bg-white/95 backdrop-blur-md shadow-[0_12px_32px_rgba(21,75,226,0.15)] z-[100] rounded-[24px] p-4 animate-in fade-in slide-in-from-top-4">
                <input
                  type="text"
                  placeholder="Search channel..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full h-11 bg-white shadow-[0_4px_16px_rgba(21,75,226,0.06)] rounded-full px-5 text-xs font-semibold outline-none focus:ring-1 focus:ring-primary/20 mb-3"
                />
                <div className="max-h-[200px] overflow-y-auto custom-scrollbar space-y-1">
                  {filteredKiosks.map((k, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        setSelectedKiosk(k.name);
                        setIsDropdownOpen(false);
                        setSearchTerm("");
                      }}
                      className={`w-full text-left px-5 py-2.5 rounded-full font-semibold text-[11px] uppercase transition-all ${
                        selectedKiosk === k.name
                          ? "bg-[#edecff] text-primary"
                          : "text-[#635b6e] hover:bg-[#fbf8ff]"
                      }`}
                    >
                      {k.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 2-Mode Switcher: Weekly (No Lot) vs Month-End Closing (Per Lot & Reconcile) */}
          <div className="bg-white p-1.5 rounded-2xl border border-[#e6e7f7] shadow-sm grid grid-cols-2 gap-1.5 mb-6">
            <button
              type="button"
              onClick={() => setHomeInputMode("weekly")}
              className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                homeInputMode === "weekly"
                  ? "bg-primary text-white shadow-sm"
                  : "text-[#635b6e] hover:bg-[#f4f2ff]"
              }`}
            >
              <span className="material-symbols-outlined text-[17px]">date_range</span>
              <span className="truncate">Input Mingguan (W1–W4 · Tanpa Lot)</span>
            </button>
            <button
              type="button"
              onClick={() => setHomeInputMode("closing")}
              className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                homeInputMode === "closing"
                  ? "bg-primary text-white shadow-sm"
                  : "text-[#635b6e] hover:bg-[#f4f2ff]"
              }`}
            >
              <span className="material-symbols-outlined text-[17px]">fact_check</span>
              <span className="truncate">Closing Akhir Bulan (Lot & Rekonsiliasi)</span>
              {mismatchCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                    homeInputMode === "closing"
                      ? "bg-rose-500 text-white"
                      : "bg-rose-100 text-rose-700"
                  }`}
                >
                  {mismatchCount} Selisih
                </span>
              )}
              {mismatchCount === 0 && readyToReconcileCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                    homeInputMode === "closing"
                      ? "bg-emerald-500 text-white"
                      : "bg-emerald-100 text-emerald-700"
                  }`}
                >
                  {readyToReconcileCount} Siap
                </span>
              )}
            </button>
          </div>

          {homeInputMode === "weekly" ? (
            <div className="space-y-5">
              {/* Top Controls: Week W1-W4, Visit Date, and Crops Selector */}
              <div className="bg-white p-5 rounded-[24px] shadow-[0_12px_32px_rgba(21,75,226,0.12)] border border-[#edecff] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#181a2c]">
                      Laporan Mingguan{" "}
                      <span className="text-primary">({activeInputMonthKey.toUpperCase()})</span>
                    </h2>
                    <p className="text-[11px] text-[#635b6e] mt-0.5">
                      Pilih <strong className="text-[#181a2c]">Crops</strong> untuk menampilkan langsung seluruh hybrid & input <strong className="text-[#181a2c]">W1–W4 tanpa nomor Lot</strong>.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#f4f2ff] border border-[#dce2ff] text-[10px] font-bold text-primary uppercase tracking-wider">
                    {activeInputMonthKey.toUpperCase()} · {activeInputWeekKey.toUpperCase()} ({formatWeekRangeShort(activeWeekRange)}
                    {activeWeekDays > 0 ? ` · ${activeWeekDays}hr` : ""})
                  </span>
                </div>

                {/* Week W1-W4 Pills + Visit Date Picker */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-7 space-y-1">
                    <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                      Pilih Minggu (W1–W4)
                    </label>
                    <div className="grid grid-cols-4 gap-1.5 p-1 bg-[#f4f2ff] rounded-xl">
                      {WEEK_KEYS.map((wk) => {
                        const isSel = activeInputWeekKey === wk;
                        const filledInCropCount = cropHybridsList.filter((it) =>
                          Boolean(it.summary?.weeklyMonth?.[wk]),
                        ).length;
                        return (
                          <button
                            key={wk}
                            type="button"
                            onClick={() => onSelectWeekKey?.(wk)}
                            className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                              isSel
                                ? "bg-white text-primary shadow-sm"
                                : "text-[#635b6e] hover:text-[#181a2c]"
                            }`}
                          >
                            <span>{wk.toUpperCase()}</span>
                            {filledInCropCount > 0 && (
                              <span
                                className={`px-1 rounded text-[9px] font-mono ${
                                  isSel
                                    ? "bg-emerald-100 text-emerald-700"
                                    : "bg-white/80 text-emerald-700"
                                }`}
                              >
                                {filledInCropCount}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="sm:col-span-5 space-y-1">
                    <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                      Tanggal Kunjungan
                    </label>
                    <input
                      type="date"
                      value={selectedVisitDate || getTodayIsoLocal()}
                      onChange={(e) => onChangeVisitDate?.(e.target.value)}
                      className="w-full h-10 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-3 font-bold text-xs text-[#181a2c] outline-none focus:border-primary transition-all"
                    />
                  </div>
                </div>

                {/* Crops Selector Pills (scoped by employee division group) */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                      Pilihan Crops (Tampilkan Semua Hybrid)
                    </label>
                    <span className="text-[10px] font-semibold text-[#635b6e]">
                      Mitra: <strong className="text-[#181a2c]">{selectedKiosk}</strong>
                      {employeeDivisionGroup && employeeDivisionGroup.toLowerCase() !== "all" && (
                        <span className="ml-1.5 text-primary">
                          · Divisi: {employeeDivisionGroup}
                        </span>
                      )}
                    </span>
                  </div>
                  <div
                    className={`grid gap-2 ${
                      allowedCrops.length === 1
                        ? "grid-cols-1"
                        : allowedCrops.length === 2
                          ? "grid-cols-2"
                          : "grid-cols-3"
                    }`}
                  >
                    {allowedCrops.map((crop) => {
                      const isSel = effectiveWeeklyCrop === crop;
                      const count = (hybridsByCrop[crop] || []).length;
                      return (
                        <button
                          key={crop}
                          type="button"
                          onClick={() => {
                            setSelectedWeeklyCrop(crop);
                            setHighlightedHybridKey(null);
                          }}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                            isSel
                              ? "bg-primary border-primary text-white shadow-sm"
                              : "bg-[#fbf8ff] border-[#e6e7f7] text-[#434655] hover:bg-[#f4f2ff]"
                          }`}
                        >
                          <span className="truncate">{crop}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums shrink-0 ${
                              isSel
                                ? "bg-white/20 text-white"
                                : "bg-white border border-[#e6e7f7] text-[#635b6e]"
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Search + Batch Save Bar */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <div className="relative flex-1 min-w-[200px]">
                    <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[#8E94B7] text-[17px]">
                      search
                    </span>
                    <input
                      type="text"
                      value={weeklyHybridSearch}
                      onChange={(e) => setWeeklyHybridSearch(e.target.value)}
                      placeholder={`Cari hybrid di ${effectiveWeeklyCrop}...`}
                      className="w-full h-10 bg-[#fbf8ff] border border-[#e6e7f7] rounded-xl pl-9 pr-8 text-xs font-semibold text-[#181a2c] outline-none focus:border-primary"
                    />
                    {weeklyHybridSearch && (
                      <button
                        type="button"
                        onClick={() => setWeeklyHybridSearch("")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E94B7] hover:text-[#181a2c] text-xs font-bold cursor-pointer"
                        aria-label="Hapus pencarian"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  {dirtyCropItems.length > 0 && (
                    <button
                      type="button"
                      disabled={isSavingAllWeekly || !selectedPartnerId}
                      onClick={handleSaveAllDirtyWeekly}
                      className="h-10 px-4 rounded-xl bg-gradient-to-r from-primary to-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm hover:opacity-95 cursor-pointer disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        {isSavingAllWeekly ? "sync" : "done_all"}
                      </span>
                      {isSavingAllWeekly
                        ? "Menyimpan..."
                        : `Simpan Semua (${dirtyCropItems.length})`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setHomeInputMode("closing")}
                    className="h-10 px-3 rounded-xl bg-[#f4f2ff] hover:bg-[#e7e4ff] text-primary text-xs font-bold cursor-pointer"
                  >
                    Closing & Lot →
                  </button>
                </div>

                {weeklyFeedback && (
                  <div
                    className={`p-3 rounded-2xl border text-xs font-semibold flex items-start gap-2 ${
                      weeklyFeedback.type === "success"
                        ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                        : "bg-rose-50 border-rose-200 text-rose-800"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[17px] shrink-0 mt-0.5">
                      {weeklyFeedback.type === "success" ? "check_circle" : "error"}
                    </span>
                    <span>{weeklyFeedback.text}</span>
                  </div>
                )}
              </div>

              {/* Direct List of ALL Hybrids for the Selected Crop */}
              <div className="space-y-3">
                {filteredCropHybridsList.length === 0 ? (
                  <div className="bg-white rounded-[24px] border border-[#e6e7f7] p-8 text-center text-xs text-[#8E94B7]">
                    {cropHybridsList.length === 0
                      ? `Belum ada daftar hybrid untuk komoditas ${effectiveWeeklyCrop} di katalog.`
                      : `Tidak ada hybrid yang cocok dengan "${weeklyHybridSearch}".`}
                  </div>
                ) : (
                  filteredCropHybridsList.map((item) => {
                    const draft = weeklyDrafts[item.hybridKey];
                    const inStr =
                      draft !== undefined
                        ? draft.inStr
                        : item.savedCell
                          ? String(item.savedCell.in ?? 0)
                          : "";
                    const pogStr =
                      draft !== undefined
                        ? draft.pogStr
                        : item.savedCell
                          ? String(item.savedCell.pog ?? 0)
                          : "";
                    const inputInNum = inStr === "" ? 0 : Math.max(0, Number(inStr) || 0);
                    const inputPogNum = pogStr === "" ? 0 : Math.max(0, Number(pogStr) || 0);
                    const estWeekEnding = Math.max(
                      0,
                      Number((item.priorEnding + inputInNum - inputPogNum).toFixed(4)),
                    );
                    const dirty = isCropHybridDirty(item);
                    const isSavingRow =
                      savingHybridKey === item.hybridKey || (isSavingAllWeekly && dirty);
                    const rec = item.summary?.reconciliation;
                    const wm = item.summary?.weeklyMonth;
                    const isHighlighted = highlightedHybridKey === item.hybridKey;
                    const wasJustSaved = rowSavedFlashKey === item.hybridKey && !dirty;

                    let totalMonthInKg = 0;
                    let totalMonthPogKg = 0;
                    let runningMonthStock = item.openingKg;
                    WEEK_KEYS.forEach((wk) => {
                      const wkIn =
                        wk === activeInputWeekKey
                          ? inputInNum
                          : Math.max(0, safeParseFloat(wm?.[wk]?.in));
                      const wkPog =
                        wk === activeInputWeekKey
                          ? inputPogNum
                          : Math.max(0, safeParseFloat(wm?.[wk]?.pog));
                      totalMonthInKg = Number((totalMonthInKg + wkIn).toFixed(4));
                      totalMonthPogKg = Number((totalMonthPogKg + wkPog).toFixed(4));
                      runningMonthStock = Math.max(
                        0,
                        Number((runningMonthStock + wkIn - wkPog).toFixed(4)),
                      );
                    });
                    const totalMonthStockKg = runningMonthStock;

                    return (
                      <div
                        key={`${item.cropType}-${item.hybridKey}`}
                        ref={(el) => {
                          hybridCardRefs.current[item.hybridKey] = el;
                        }}
                        className={`rounded-[22px] border p-3.5 transition-all space-y-2.5 ${
                          isHighlighted
                            ? "bg-amber-50/70 border-amber-400 shadow-[0_10px_28px_rgba(245,158,11,0.16)]"
                            : dirty
                              ? "bg-[#f6f8ff] border-primary/50 shadow-[0_8px_24px_rgba(21,75,226,0.10)]"
                              : rec?.status === "mismatch"
                                ? "bg-rose-50/40 border-rose-200"
                                : "bg-white border-[#e6e7f7] shadow-[0_6px_18px_rgba(24,26,44,0.05)]"
                        }`}
                      >
                        {/* Hybrid Header & Reconciliation Status */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <span className="font-bold text-sm text-[#181a2c]">
                              {item.hybridName}
                            </span>
                            {item.sku && (
                              <span className="text-[10px] font-mono text-[#8E94B7] bg-[#f4f2ff] px-2 py-0.5 rounded-md">
                                {item.sku}
                              </span>
                            )}
                            {dirty && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">
                                Belum Disimpan
                              </span>
                            )}
                            {wasJustSaved && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                                Tersimpan ✓
                              </span>
                            )}
                          </div>
                          {rec ? (
                            <span
                              className={`text-[10px] font-bold px-2.5 py-0.5 rounded-md ${
                                rec.status === "reconciled"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : rec.status === "mismatch"
                                    ? "bg-rose-100 text-rose-800"
                                    : rec.status === "open"
                                      ? "bg-blue-100 text-blue-800"
                                      : "bg-slate-100 text-slate-600"
                              }`}
                            >
                              {rec.status === "reconciled"
                                ? "Reconciled (Cocok)"
                                : rec.status === "mismatch"
                                  ? `Selisih In ${rec.selisihInKg >= 0 ? "+" : ""}${fmtKg(rec.selisihInKg)} / POG ${rec.selisihPogKg >= 0 ? "+" : ""}${fmtKg(rec.selisihPogKg)} Kg`
                                  : rec.status === "open"
                                    ? "Open (Tercatat)"
                                    : "Belum Input Mingguan"}
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-500">
                              Belum Ada Transaksi
                            </span>
                          )}
                        </div>

                        {/* W1-W4 Mini Strip (clickable to switch active week) */}
                        <div className="grid grid-cols-4 gap-1.5">
                          {WEEK_KEYS.map((wk) => {
                            const c = wm?.[wk];
                            const isActiveWk = activeInputWeekKey === wk;
                            return (
                              <button
                                key={wk}
                                type="button"
                                onClick={() => {
                                  onSelectWeekKey?.(wk);
                                  setHighlightedHybridKey(item.hybridKey);
                                }}
                                className={`text-left px-2 py-1.5 rounded-xl border transition-all cursor-pointer ${
                                  isActiveWk
                                    ? "bg-[#eef2ff] border-primary"
                                    : c
                                      ? "bg-[#fbfaff] border-[#dce2ff] hover:border-primary"
                                      : "bg-[#fbfaff]/60 border-dashed border-[#dcdff2] hover:border-primary"
                                }`}
                              >
                                <div className="flex items-center justify-between text-[9.5px] font-bold text-[#635b6e]">
                                  <span>{wk.toUpperCase()}</span>
                                  {c && <span className="size-1.5 rounded-full bg-emerald-500" />}
                                </div>
                                {c ? (
                                  <div className="text-[10.5px] font-mono tabular-nums font-bold mt-0.5 truncate">
                                    <span className="text-[#154be2]">+{fmtKg(c.in)}</span>
                                    {" / "}
                                    <span className="text-emerald-700">-{fmtKg(c.pog)}</span>
                                  </div>
                                ) : (
                                  <div className="text-[9.5px] text-[#8E94B7] mt-0.5">—</div>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        {/* Single-Row Total Summary + Active Week Inputs + Save */}
                        <div className="grid grid-cols-2 sm:flex sm:flex-nowrap sm:items-end gap-2 pt-0.5">
                          {/* Total Stock, Total In, & Total POG Summary */}
                          <div className="col-span-2 sm:w-auto sm:shrink-0 grid grid-cols-3 divide-x divide-[#e6e7f7] rounded-xl bg-[#f8f9ff] border border-[#e6e7f7] h-9 items-center text-center">
                            <div className="px-2 sm:px-2.5 flex flex-col justify-center min-w-[66px]">
                              <span className="block text-[8.5px] leading-none font-bold uppercase tracking-tight text-[#8E94B7] whitespace-nowrap">
                                Total Stock
                              </span>
                              <span className="text-[11px] leading-none font-extrabold font-mono tabular-nums text-[#181a2c] mt-0.5 whitespace-nowrap">
                                {fmtKg(totalMonthStockKg)} Kg
                              </span>
                            </div>
                            <div className="px-2 sm:px-2.5 flex flex-col justify-center min-w-[66px]">
                              <span className="block text-[8.5px] leading-none font-bold uppercase tracking-tight text-[#8E94B7] whitespace-nowrap">
                                Total In
                              </span>
                              <span className="text-[11px] leading-none font-extrabold font-mono tabular-nums text-[#154be2] mt-0.5 whitespace-nowrap">
                                +{fmtKg(totalMonthInKg)} Kg
                              </span>
                            </div>
                            <div className="px-2 sm:px-2.5 flex flex-col justify-center min-w-[66px]">
                              <span className="block text-[8.5px] leading-none font-bold uppercase tracking-tight text-[#8E94B7] whitespace-nowrap">
                                Total POG
                              </span>
                              <span className="text-[11px] leading-none font-extrabold font-mono tabular-nums text-emerald-700 mt-0.5 whitespace-nowrap">
                                -{fmtKg(totalMonthPogKg)} Kg
                              </span>
                            </div>
                          </div>

                          {/* Stock In Wx */}
                          <div className="sm:flex-1 sm:min-w-[82px] space-y-1">
                            <label className="text-[9.5px] leading-none text-[#8E94B7] font-bold uppercase tracking-wider block truncate">
                              Stock In {activeInputWeekKey.toUpperCase()} (Kg)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={inStr}
                              onChange={(e) =>
                                handleUpdateWeeklyDraft(
                                  item.hybridKey,
                                  item.savedCell,
                                  "inStr",
                                  e.target.value,
                                )
                              }
                              placeholder="0"
                              className="w-full h-9 bg-white border border-[#dce2ff] rounded-xl px-2.5 font-bold font-mono text-xs text-[#154be2] outline-none focus:border-primary"
                            />
                          </div>

                          {/* POG Wx */}
                          <div className="sm:flex-1 sm:min-w-[82px] space-y-1">
                            <label className="text-[9.5px] leading-none text-[#8E94B7] font-bold uppercase tracking-wider block truncate">
                              POG {activeInputWeekKey.toUpperCase()} (Kg)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={pogStr}
                              onChange={(e) =>
                                handleUpdateWeeklyDraft(
                                  item.hybridKey,
                                  item.savedCell,
                                  "pogStr",
                                  e.target.value,
                                )
                              }
                              placeholder="0"
                              className="w-full h-9 bg-white border border-emerald-200 rounded-xl px-2.5 font-bold font-mono text-xs text-emerald-700 outline-none focus:border-emerald-500"
                            />
                          </div>

                          {/* Awal -> Akhir & Save */}
                          <div className="col-span-2 flex items-center gap-2 sm:contents">
                            <div className="flex-1 sm:flex-initial sm:shrink-0 h-9 bg-[#fbfaff] border border-[#eceefe] rounded-xl px-2.5 flex flex-col justify-center font-mono tabular-nums whitespace-nowrap">
                              <span className="block text-[#8E94B7] font-sans font-bold uppercase text-[8.5px] leading-none">
                                Awal → Akhir {activeInputWeekKey.toUpperCase()}
                              </span>
                              <span className="text-[10.5px] leading-none font-bold text-[#181a2c] mt-0.5">
                                {fmtKg(item.priorEnding)} →{" "}
                                <span className="text-primary">{fmtKg(estWeekEnding)} Kg</span>
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={isSavingRow || !selectedPartnerId}
                              onClick={() => handleSaveSingleHybridWeekly(item)}
                              className={`h-9 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1 transition-all cursor-pointer shrink-0 ${
                                dirty
                                  ? "bg-primary text-white shadow-sm hover:bg-primary/90"
                                  : item.savedCell
                                    ? "bg-[#f4f2ff] text-primary border border-[#dce2ff] hover:bg-[#e7e4ff]"
                                    : "bg-emerald-600 text-white hover:bg-emerald-700"
                              } disabled:opacity-50 disabled:cursor-not-allowed`}
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                {isSavingRow ? "sync" : "save"}
                              </span>
                              <span>{isSavingRow ? "..." : "Simpan"}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Bottom Batch Save Button (if multiple rows edited) */}
              {dirtyCropItems.length > 1 && (
                <button
                  type="button"
                  disabled={isSavingAllWeekly || !selectedPartnerId}
                  onClick={handleSaveAllDirtyWeekly}
                  className="w-full h-12 rounded-full bg-gradient-to-r from-primary to-cyan-500 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(21,75,226,0.22)] hover:opacity-95 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {isSavingAllWeekly ? "sync" : "done_all"}
                  </span>
                  {isSavingAllWeekly
                    ? "Menyimpan Semua..."
                    : `Simpan Semua Perubahan (${dirtyCropItems.length} Hybrid)`}
                </button>
              )}

              {/* Optional Collapsible Custom Hybrid Entry */}
              <div className="bg-white rounded-[22px] border border-[#e6e7f7] p-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowCustomHybridForm((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-bold text-[#434655] cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[17px] text-primary">
                      add_circle
                    </span>
                    Input Varietas Lain di Luar Katalog ({effectiveWeeklyCrop})
                  </span>
                  <span className="material-symbols-outlined text-[18px] text-[#8E94B7]">
                    {showCustomHybridForm ? "expand_less" : "expand_more"}
                  </span>
                </button>

                {showCustomHybridForm && (
                  <div className="pt-2 border-t border-[#eceefe] space-y-3">
                    <input
                      type="text"
                      value={customHybridName}
                      onChange={(e) => setCustomHybridName(e.target.value)}
                      placeholder={`Ketik Nama Hybrid Baru (${effectiveWeeklyCrop})...`}
                      className="w-full h-10 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-3.5 font-bold text-xs text-[#111] outline-none focus:border-primary"
                    />
                    <div className="grid grid-cols-2 gap-2.5">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={customHybridInStr}
                        onChange={(e) => setCustomHybridInStr(e.target.value)}
                        placeholder={`Stock In ${activeInputWeekKey.toUpperCase()} (Kg)`}
                        className="w-full h-10 bg-white border border-[#dce2ff] rounded-xl px-3 font-bold font-mono text-xs text-[#154be2] outline-none focus:border-primary"
                      />
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={customHybridPogStr}
                        onChange={(e) => setCustomHybridPogStr(e.target.value)}
                        placeholder={`POG ${activeInputWeekKey.toUpperCase()} (Kg)`}
                        className="w-full h-10 bg-white border border-emerald-200 rounded-xl px-3 font-bold font-mono text-xs text-emerald-700 outline-none focus:border-emerald-500"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={
                        savingHybridKey === "__CUSTOM__" ||
                        !customHybridName.trim() ||
                        !selectedPartnerId
                      }
                      onClick={handleSaveCustomWeeklySubmit}
                      className="w-full h-10 rounded-xl bg-primary text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:bg-[#e0e0fa] disabled:text-[#8E94B7]"
                    >
                      <span className="material-symbols-outlined text-[16px]">save</span>
                      Simpan Varietas Baru ({activeInputWeekKey.toUpperCase()})
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Panel Rekonsiliasi Akhir Bulan (Mingguan W1-W4 vs Per Lot) */}
              <div className="bg-white p-5 rounded-[24px] shadow-[0_12px_32px_rgba(21,75,226,0.12)] border border-[#edecff] mb-6 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#181a2c]">
                      Rekonsiliasi Akhir Bulan{" "}
                      <span className="text-primary">({activeInputMonthKey.toUpperCase()})</span>
                    </h2>
                    <p className="text-[11px] text-[#635b6e] mt-0.5">
                      Total <strong className="text-[#181a2c]">Mingguan (W1–W4)</strong> harus sama persis dengan total <strong className="text-[#181a2c]">Qty Per Lot</strong> (selisih = 0 Kg). Jika ada selisih, sesuaikan manual di W4 atau Qty per Lot.
                    </p>
                  </div>
                </div>

                {closingFeedback && (
                  <div
                    className={`p-3 rounded-2xl border text-xs font-semibold flex items-start gap-2 ${
                      closingFeedback.type === "success"
                        ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                        : "bg-rose-50 border-rose-200 text-rose-800"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[17px] shrink-0 mt-0.5">
                      {closingFeedback.type === "success" ? "check_circle" : "error"}
                    </span>
                    <span>{closingFeedback.text}</span>
                  </div>
                )}

                {partnerHybridSummaries.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#8E94B7]">
                    Belum ada laporan mingguan atau lot untuk direkonsiliasi di mitra ini.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {partnerHybridSummaries.map((summary) => {
                      const rec = summary.reconciliation;
                      const isReconcilingThis = reconcilingKey === summary.hybridKey;
                      const canFinalize =
                        rec.hasWeeklyReport &&
                        rec.isMatched &&
                        rec.status !== "reconciled" &&
                        Boolean(selectedPartnerId) &&
                        Boolean(
                          summary.hybridId ||
                            hybridCatalogLookup.byCleanName.get(summary.hybridKey)?.doc_id,
                        );
                      return (
                        <div
                          key={summary.hybridKey}
                          className={`rounded-2xl border p-4 space-y-3 ${
                            rec.status === "mismatch"
                              ? "bg-rose-50/50 border-rose-200"
                              : rec.status === "reconciled"
                                ? "bg-emerald-50/40 border-emerald-200"
                                : "bg-[#fbfaff] border-[#e6e7f7]"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="text-xs font-bold text-[#181a2c]">
                                {summary.hybridName}
                              </span>
                              <span className="text-[11px] text-[#635b6e] ml-2">
                                · {rec.lotCount} Lot tercatat
                                {summary.dirtyLotRows.length > 0 && (
                                  <span className="text-amber-700 font-semibold ml-1.5">
                                    ({summary.dirtyLotRows.length} draft lot belum di-sync)
                                  </span>
                                )}
                              </span>
                            </div>
                            <span
                              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase ${
                                rec.status === "reconciled"
                                  ? "bg-emerald-600 text-white"
                                  : rec.status === "mismatch"
                                    ? "bg-rose-600 text-white"
                                    : rec.status === "open"
                                      ? "bg-primary text-white"
                                      : "bg-slate-200 text-slate-700"
                              }`}
                            >
                              {rec.status === "reconciled"
                                ? "Reconciled"
                                : rec.status === "mismatch"
                                  ? "Selisih · Wajib Edit Manual"
                                  : rec.status === "open"
                                    ? "Cocok · Siap Finalisasi"
                                    : "Belum Ada W1–W4"}
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-2 text-xs bg-white rounded-xl p-3 border border-[#eceefe]">
                            <div>
                              <span className="block text-[10px] font-bold text-[#8E94B7] uppercase">
                                Mingguan (W1–W4)
                              </span>
                              <div className="font-mono tabular-nums font-bold mt-0.5">
                                <span className="text-[#154be2]">+{fmtKg(rec.weeklyInKg)}</span>
                                {" / "}
                                <span className="text-emerald-700">-{fmtKg(rec.weeklyPogKg)}</span> Kg
                              </div>
                            </div>
                            <div>
                              <span className="block text-[10px] font-bold text-[#8E94B7] uppercase">
                                Per Lot (Akhir Bln)
                              </span>
                              <div className="font-mono tabular-nums font-bold mt-0.5">
                                <span className="text-[#154be2]">+{fmtKg(rec.lotInKg)}</span>
                                {" / "}
                                <span className="text-emerald-700">-{fmtKg(rec.lotPogKg)}</span> Kg
                              </div>
                            </div>
                            <div>
                              <span className="block text-[10px] font-bold text-[#8E94B7] uppercase">
                                Selisih (W - Lot)
                              </span>
                              <div
                                className={`font-mono tabular-nums font-bold mt-0.5 ${
                                  rec.isMatched ? "text-emerald-700" : "text-rose-700"
                                }`}
                              >
                                In {rec.selisihInKg > 0 ? "+" : ""}
                                {fmtKg(rec.selisihInKg)} · POG {rec.selisihPogKg > 0 ? "+" : ""}
                                {fmtKg(rec.selisihPogKg)} Kg
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {rec.status === "mismatch" && (
                              <button
                                type="button"
                                onClick={() => handleJumpToWeeklyEdit(summary.hybridName, "w4")}
                                className="px-3.5 py-2 rounded-xl bg-white border border-rose-300 hover:bg-rose-50 text-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[15px]">edit</span>
                                Sesuaikan Manual di W4
                              </button>
                            )}
                            {rec.status !== "reconciled" && rec.hasWeeklyReport && (
                              <button
                                type="button"
                                disabled={!canFinalize || isReconcilingThis}
                                onClick={() => handleReconcileHybrid(summary)}
                                title={
                                  !rec.isMatched
                                    ? "Selisih harus 0 Kg sebelum closing dapat difinalisasi"
                                    : "Simpan & finalisasi rekonsiliasi akhir bulan"
                                }
                                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
                                  canFinalize && !isReconcilingThis
                                    ? "bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shadow-sm"
                                    : "bg-slate-200 text-slate-500 cursor-not-allowed"
                                }`}
                              >
                                <span className="material-symbols-outlined text-[15px]">
                                  {isReconcilingThis ? "sync" : "verified"}
                                </span>
                                {isReconcilingThis
                                  ? "Memproses..."
                                  : summary.dirtyLotRows.length > 0
                                    ? "Simpan Lot & Rekonsiliasi"
                                    : "Finalisasi / Rekonsiliasi"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="mb-4 ml-1 flex items-center justify-between gap-2">
                <h1 className="text-lg font-semibold text-[#181a2c] tracking-tight">
                  Tambah <span className="text-primary font-bold">LOT</span> (Akhir Bulan)
                </h1>
                <span className="px-2.5 py-1 rounded-lg bg-[#f4f2ff] border border-[#dce2ff] text-[10px] font-bold text-primary uppercase tracking-wider">
                  {activeInputMonthKey.toUpperCase()} · {activeInputWeekKey.toUpperCase()} ({formatWeekRangeShort(activeWeekRange)}
                  {activeWeekDays > 0 ? ` · ${activeWeekDays}hr` : ""})
                </span>
              </div>
              <div className="bg-white p-5 rounded-[24px] shadow-[0_12px_32px_rgba(21,75,226,0.15)] mb-6">
                <div className="space-y-4">
                  <div className="px-3.5 py-2.5 rounded-2xl bg-[#fbf8ff] border border-[#edecff] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="material-symbols-outlined text-[16px] text-primary shrink-0">
                        calendar_today
                      </span>
                      <span className="text-xs font-bold text-[#181a2c] truncate">
                        Minggu ke-{activeInputWeekKey.replace(/^w/i, "") || "1"} ({activeInputWeekKey.toUpperCase()})
                      </span>
                      <span className="text-[10px] font-semibold text-[#635b6e] uppercase shrink-0">
                        · {activeInputMonthKey.toUpperCase()}
                      </span>
                    </div>
                    <span className="text-[10px] font-semibold text-primary bg-white border border-[#dce2ff] px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0">
                      {formatWeekRangeShort(activeWeekRange)}
                      {activeWeekDays > 0 ? ` · ${activeWeekDays}hr` : ""}
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-3">
                    <div className="col-span-3 relative">
                      <button
                        type="button"
                        onClick={() => !isLotChecking && setIsScannerOpen(true)}
                        className={`absolute left-3 top-1/2 -translate-y-1/2 size-9 rounded-full flex items-center justify-center transition-all z-20 ${
                          isLotChecking
                            ? "cursor-not-allowed text-primary animate-spin"
                            : "cursor-pointer hover:bg-[#f4f2ff] text-primary active:scale-[0.93]"
                        }`}
                        title="Scan QR / Barcode"
                      >
                        <span className="material-symbols-outlined text-lg leading-none">
                          {isLotChecking ? "sync" : "photo_camera"}
                        </span>
                      </button>
                      <input
                        value={lotNo}
                        onChange={(e) => setLotNo(e.target.value)}
                        className="w-full h-14 bg-white shadow-[0_4px_16px_rgba(21,75,226,0.08)] rounded-full pl-14 pr-6 font-semibold text-xs outline-none focus:ring-1 focus:ring-primary/20 transition-all"
                        placeholder="Batch / Lot No"
                      />
                    </div>
                    <input
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      className="col-span-2 h-14 bg-white shadow-[0_4px_16px_rgba(21,75,226,0.08)] rounded-full px-6 font-semibold text-xs outline-none focus:ring-1 focus:ring-primary/20 transition-all"
                      placeholder="Qty (Kg)"
                      type="number"
                      min="0"
                      step="any"
                    />
                  </div>

                  {isLotChecking && (
                    <div className="bg-[#f0f3ff] border border-[#dce2ff] p-3.5 rounded-[18px] flex items-center gap-2.5 animate-pulse shadow-sm">
                      <span className="material-symbols-outlined text-primary text-lg animate-spin">
                        sync
                      </span>
                      <p className="text-xs font-semibold text-primary">
                        Mengecek LOT di database...
                      </p>
                    </div>
                  )}

                  {!isLotChecking && lotIntel && typeof lotIntel === "object" && (
                    <div className="space-y-2">
                      <div className="bg-emerald-50 border border-emerald-100 p-3.5 rounded-[18px] flex items-center gap-2.5 animate-in slide-in-from-top-2 shadow-sm">
                        <span className="material-symbols-outlined text-emerald-500 text-lg">
                          check_circle
                        </span>
                        <p className="text-xs font-semibold text-emerald-800">
                          [OK] LOT ditemukan di database!
                        </p>
                      </div>
                      <div className="bg-white shadow-[0_4px_16px_rgba(21,75,226,0.06)] p-4 rounded-[20px] animate-in slide-in-from-top-2">
                        <div className="mb-3">
                          <p className="text-[8.5px] font-bold text-[#8E94B7] uppercase tracking-wider mb-0.5">
                            Hybrid Description
                          </p>
                          <p className="text-xs font-semibold text-[#181a2c] leading-snug">
                            {lotIntel.desc}
                          </p>
                        </div>
                        <div className="flex items-center gap-4 border-t border-[#edecff] pt-3">
                          <div className="flex-1">
                            <p className="text-[8.5px] font-bold text-[#8E94B7] uppercase tracking-wider mb-0.5">
                              Dr Date
                            </p>
                            <p className="text-[10px] font-semibold text-[#181a2c]">
                              {lotIntel.drDate}
                            </p>
                          </div>
                          <div className="w-px h-6 bg-[#edecff]" />
                          <div className="flex-1">
                            <p className="text-[8.5px] font-bold text-red-400 uppercase tracking-wider mb-0.5">
                              Exp Date
                            </p>
                            <p className="text-[10px] font-bold text-red-700">
                              {!lotIntel.expDate ||
                              lotIntel.expDate === "N/A" ||
                              lotIntel.expDate === "-"
                                ? extractExpFromLot(lotNo)
                                : lotIntel.expDate}
                            </p>
                          </div>
                        </div>
                      </div>
                      {lotIntel.channel &&
                        cleanForMatch(lotIntel.channel) !==
                          cleanForMatch(selectedKiosk) && (
                          <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-[18px] flex items-start gap-2.5 shadow-sm animate-in fade-in slide-in-from-top-2">
                            <span className="material-symbols-outlined text-amber-600 text-lg shrink-0 mt-0.5">
                              warning
                            </span>
                            <div>
                              <p className="text-xs font-bold text-amber-800">
                                Perhatian: LOT milik Channel lain!
                              </p>
                              <p className="text-[10px] font-medium text-amber-700 mt-0.5 leading-relaxed">
                                Menurut database, LOT ini dikirim ke toko:{" "}
                                <span className="font-bold uppercase">
                                  {lotIntel.channel}
                                </span>
                                .
                              </p>
                            </div>
                          </div>
                        )}
                    </div>
                  )}

                  {!isLotChecking && lotIntel && typeof lotIntel === "string" && (
                    <div className="space-y-2">
                      <div className="bg-emerald-50 border border-emerald-100 p-3.5 rounded-[18px] flex items-center gap-2.5 animate-in slide-in-from-top-2 shadow-sm">
                        <span className="material-symbols-outlined text-emerald-500 text-lg">
                          check_circle
                        </span>
                        <p className="text-xs font-semibold text-emerald-800">
                          [OK] LOT ditemukan di database!
                        </p>
                      </div>
                      <div className="bg-white shadow-[0_4px_16px_rgba(21,75,226,0.06)] p-4 rounded-[18px] animate-in slide-in-from-top-2">
                        <p className="text-[8.5px] font-bold text-primary uppercase mb-0.5">
                          Lot Metadata Note
                        </p>
                        <p className="text-xs font-semibold text-[#181a2c]">
                          {lotIntel}
                        </p>
                      </div>
                    </div>
                  )}

                  {!isLotChecking && isLotNotFound && (
                    <div className="space-y-4 animate-in fade-in duration-200">
                      <div className="bg-red-50 border border-red-100 p-3.5 rounded-[18px] flex items-center gap-2.5 shadow-sm">
                        <span className="material-symbols-outlined text-red-500 text-lg flex-shrink-0">
                          warning
                        </span>
                        <div className="flex flex-col">
                          <p className="text-xs font-bold text-red-700 leading-tight">
                            [!] LOT tidak ditemukan di database!
                          </p>
                          <p className="text-[10px] text-red-600 mt-0.5 font-medium leading-relaxed">
                            LOT ini belum terdaftar. Agar data stock tetap valid,
                            Anda wajib melengkapi data Hybrid & Komoditas secara
                            manual di bawah ini.
                          </p>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                          Hybrid / Varietas <span className="text-red-500">*</span>
                        </label>
                        <div className="relative">
                          <select
                            value={manualHybrid}
                            onChange={(e) => setManualHybrid(e.target.value)}
                            className="w-full h-11 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-4 font-bold text-xs text-[#111] outline-none focus:border-primary transition-all appearance-none pr-10"
                            required
                          >
                            <option value="">-- Pilih Hybrid / Varietas --</option>
                            {filteredMaterialsList.map((mat) => (
                              <option key={mat} value={mat}>
                                {mat}
                              </option>
                            ))}
                            <option value="CUSTOM">
                              -- Ketik Manual (Varietas Baru) --
                            </option>
                          </select>
                          <span className="material-symbols-outlined absolute right-4 top-1/2 -translate-y-1/2 text-[#8E94B7] pointer-events-none text-lg">
                            expand_more
                          </span>
                        </div>
                        {manualHybrid === "CUSTOM" && (
                          <input
                            type="text"
                            value={manualHybridCustom}
                            onChange={(e) => setManualHybridCustom(e.target.value)}
                            placeholder="Ketik Nama Hybrid Baru..."
                            className="w-full h-11 mt-2 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-4 font-bold text-xs text-[#111] outline-none focus:border-primary transition-all"
                            required
                          />
                        )}
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                          Komoditas <span className="text-red-500">*</span>
                        </label>
                        <div className="relative">
                          <select
                            value={allowedCrops.includes(manualCrop as DivisionStrict) ? manualCrop : allowedCrops[0]}
                            onChange={(e) => setManualCrop(e.target.value)}
                            className="w-full h-11 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-4 font-bold text-xs text-[#111] outline-none focus:border-primary transition-all appearance-none pr-10"
                            required
                          >
                            {allowedCrops.map((crop) => (
                              <option key={crop} value={crop}>
                                {crop}
                              </option>
                            ))}
                          </select>
                          <span className="material-symbols-outlined absolute right-4 top-1/2 -translate-y-1/2 text-[#8E94B7] pointer-events-none text-lg">
                            expand_more
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                            Tgl DR / Shipping
                          </label>
                          <input
                            type="date"
                            value={manualDrDate}
                            onChange={(e) => setManualDrDate(e.target.value)}
                            className="w-full h-11 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-4 font-bold text-xs text-[#111] outline-none focus:border-primary transition-all"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                            Expired Date
                          </label>
                          <input
                            type="date"
                            value={manualExpDate}
                            onChange={(e) => setManualExpDate(e.target.value)}
                            className="w-full h-11 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-4 font-bold text-xs text-[#111] outline-none focus:border-primary transition-all"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  <button
                    onClick={handleAddLocal}
                    disabled={
                      !lotNo ||
                      !qty ||
                      isNaN(Number(qty)) ||
                      Number(qty) < 0 ||
                      (isLotNotFound &&
                        (!manualHybrid ||
                          (manualHybrid === "CUSTOM" &&
                            !manualHybridCustom.trim()) ||
                          !manualCrop))
                    }
                    className={`w-full h-14 rounded-full font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-[0.98] ${
                      !lotNo ||
                      !qty ||
                      isNaN(Number(qty)) ||
                      Number(qty) < 0 ||
                      (isLotNotFound &&
                        (!manualHybrid ||
                          (manualHybrid === "CUSTOM" &&
                            !manualHybridCustom.trim()) ||
                          !manualCrop))
                        ? "bg-[#e0e0fa] text-[#8E94B7] shadow-none cursor-not-allowed"
                        : "bg-gradient-to-r from-emerald-500 to-[#00D2FF] text-white shadow-[0_8px_20px_rgba(16,185,129,0.2)] hover:opacity-95"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      add_box
                    </span>{" "}
                    Tambah ke List
                  </button>
                </div>
              </div>

              <DetailItemSection
                items={currentKioskItems}
                onEdit={(item) => setEditModal({ isOpen: true, item })}
                onDelete={(item) => setDeleteModal({ isOpen: true, item })}
                onUploadActivity={handleUploadActivity}
                isSyncing={isSyncing}
                hasChanges={hasChanges}
                title="Existing Stock"
                subtitle={selectedKiosk}
                category={selectedCategory}
                kiosks={kiosks}
                filterBelowMonth={filterBelowMonth}
                activeInputMonthKey={activeInputMonthKey}
                activeInputWeekKey={activeInputWeekKey}
                activitySyncError={activitySyncError}
                onDismissActivitySyncError={onDismissActivitySyncError}
                onDiscardChanges={onDiscardChanges}
                onCopyRules={onCopyRules}
                onShowRulesModal={onShowRulesModal}
                copiedRules={copiedRules}
                rulesConsoleUrl={rulesConsoleUrl}
                rulesProjectId={rulesProjectId}
                rulesFingerprint={rulesFingerprint}
                isAuthorizedFirebase={isAuthorizedFirebase}
                onConnectGoogle={onConnectGoogle}
              />

              <EditModal
                isOpen={editModal.isOpen}
                item={editModal.item}
                onClose={() => setEditModal({ isOpen: false, item: null })}
                onSave={handleEditLocal}
                isSaving={isActionLoading}
                activeWeekConfig={activeWeekConfig}
                initialMonthKey={activeInputMonthKey}
                initialWeekKey={activeInputWeekKey}
                initialVisitDate={selectedVisitDate}
              />
              <ConfirmModal
                isOpen={deleteModal.isOpen}
                onClose={() => setDeleteModal({ isOpen: false, item: null })}
                onConfirm={handleDeleteLocal}
                isProcessing={isActionLoading}
              />
              {isScannerOpen && (
                <Suspense fallback={null}>
                  <QrScanModal
                    isOpen={isScannerOpen}
                    onClose={() => setIsScannerOpen(false)}
                    onScanSuccess={(val) => setLotNo(val)}
                  />
                </Suspense>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
