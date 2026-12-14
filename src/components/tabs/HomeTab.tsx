import React, {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { CROP_OPTIONS } from "../../utils/constants";
import {
  cleanForMatch,
  extractExpFromLot,
  matchNames,
  safeParseFloat,
} from "../../utils/formatters";
import { getResolvedPic } from "../../utils/hierarchy";
import { ConfirmModal } from "../modals/ConfirmModal";
import { EditModal } from "../modals/EditModal";
import {
  computePartnerHybridOpeningStock,
  computePartnerHybridReconciliation,
  FISCAL_MONTH_COLS,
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
    allowAggregateHybridMatch?: boolean;
    extraDirtyLotGroups?: Array<{
      kioskName: string;
      items: Array<Record<string, any>>;
    }>;
  }) => Promise<{
    reportDoc: WeeklyPartnerReportFsDoc;
    reconciliation: PartnerHybridReconciliationResult;
  }>;
  isFullscreen?: boolean;
}

type HomeInputMode = "weekly" | "closing";
type InputFocusDimension = "partner" | "hybrid";
type ColumnFilterKey =
  | "label"
  | "opening"
  | "w1_in"
  | "w1_pog"
  | "w2_in"
  | "w2_pog"
  | "w3_in"
  | "w3_pog"
  | "w4_in"
  | "w4_pog"
  | "end_inv"
  | "aksi";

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
  mismatchChannels?: Array<{
    partnerRowKey: string;
    partnerName: string;
    weeklyEndingKg: number;
    lotEndingKg: number;
    selisihLotKg: number;
    lotCount: number;
    primaryLot?: any | null;
    lotDetails?: Array<{
      lotNo: string;
      prevKg: number;
      currKg: number;
      diffKg: number;
      rawLot?: any;
    }>;
  }>;
  reconciliation: PartnerHybridReconciliationResult;
}

interface WeeklyMatrixRow {
  rowKey: string;
  label: string;
  sku?: string;
  partnerId: string;
  partnerName: string;
  partnerCategory?: string;
  hybridId: string;
  hybridName: string;
  cropType: DivisionStrict;
  openingKg: number;
  picEmployeeId?: string | null;
  weeklyMonth?: WeeklyPartnerReportFsDoc[FiscalMonthKey];
  reconciliation?: PartnerHybridReconciliationResult;
  lotRows: any[];
}

function fmtKg(val: number): string {
  const raw = Number(val || 0);
  const n = Object.is(raw, -0) || Math.abs(raw) <= 0.00005 ? 0 : raw;
  if (Number.isInteger(n)) {
    return n.toLocaleString("id-ID");
  }
  if (Math.abs(n) < 0.01) {
    return n.toLocaleString("id-ID", { maximumFractionDigits: 4 });
  }
  return n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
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
  isFullscreen = false,
}: HomeTabProps) {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const [homeInputMode, setHomeInputMode] = useState<HomeInputMode>("weekly");
  const [inputFocusDimension, setInputFocusDimension] =
    useState<InputFocusDimension>("partner");
  const [selectedTopHybridKey, setSelectedTopHybridKey] = useState<string>("");
  const [selectedChannelCategory, setSelectedChannelCategory] = useState<string>("All");
  const [selectedWeeklyCrop, setSelectedWeeklyCrop] = useState<DivisionStrict>("Field Corn");
  const [columnFilters, setColumnFilters] = useState<
    Partial<Record<ColumnFilterKey, string[]>>
  >({});
  const [sortConfig, setSortConfig] = useState<{
    key: ColumnFilterKey;
    dir: "asc" | "desc";
  } | null>(null);
  const [activeFilterCol, setActiveFilterCol] = useState<ColumnFilterKey | null>(null);
  const [hybridFilterQuery, setHybridFilterQuery] = useState("");
  const [hybridFilterPos, setHybridFilterPos] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const hybridFilterMenuRef = useRef<HTMLDivElement | null>(null);
  const [weeklyDrafts, setWeeklyDrafts] = useState<
    Record<string, Partial<Record<WeekKey, { inStr: string; pogStr: string }>>>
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
  const [openAddLotCardKey, setOpenAddLotCardKey] = useState<string | null>(null);
  const [collapsedClosingCardKeys, setCollapsedClosingCardKeys] = useState<
    Record<string, boolean>
  >({});
  const [closingFeedback, setClosingFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const hybridCardRefs = useRef<Record<string, HTMLElement | null>>({});
  const inlineLotSectionRef = useRef<HTMLDivElement | null>(null);
  const inlineLotInputRef = useRef<HTMLInputElement | null>(null);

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

  const sortedMyKiosks = useMemo(
    () =>
      [...(myKiosks || [])].sort((a, b) =>
        String(a?.name || "").localeCompare(String(b?.name || "")),
      ),
    [myKiosks],
  );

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

  const currentKioskItems = useMemo(() => {
    const cleanPid =
      selectedPartnerId && !String(selectedPartnerId).startsWith("auto_")
        ? toValidDocId(selectedPartnerId)
        : "";
    return workingData.filter((item) => {
      const itemPid =
        item.partner_id && !String(item.partner_id).startsWith("auto_")
          ? toValidDocId(item.partner_id)
          : "";
      if (cleanPid && itemPid && itemPid === cleanPid) {
        return true;
      }
      return (
        cleanForMatch(item.kiosk) === cleanForMatch(selectedKiosk) ||
        matchNames(item.kiosk, selectedKiosk)
      );
    });
  }, [workingData, selectedKiosk, selectedPartnerId]);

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
        openingStockKg: effectiveOpening,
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
    if (inputFocusDimension !== "partner") return;
    const rawDiv = String(selectedKioskObj?.division_group || "").trim();
    const preferred =
      rawDiv && rawDiv.toLowerCase() !== "all"
        ? toStrictDivision(rawDiv)
        : allowedCrops[0];
    setSelectedWeeklyCrop(
      allowedCrops.includes(preferred) ? preferred : allowedCrops[0],
    );
  }, [inputFocusDimension, selectedPartnerId, selectedKioskObj?.division_group, allowedCrops]);

  // Build top-level Hybrid options scoped by employee's allowedCrops (for "hybrid" focus mode)
  const selectableTopHybrids = useMemo(() => {
    const map = new Map<
      string,
      {
        hybridKey: string;
        hybridId: string;
        hybridName: string;
        sku: string;
        cropType: DivisionStrict;
      }
    >();

    const registerHybrid = (params: {
      hybridId?: string;
      hybridName: string;
      sku?: string;
      cropType: DivisionStrict;
    }) => {
      const displayName = String(params.hybridName || "").trim().toUpperCase();
      const hKey = cleanForMatch(displayName);
      if (!hKey || hKey === "BELUMTERPETAKAN") return;
      if (!allowedCrops.includes(params.cropType)) return;
      const existing = map.get(hKey);
      if (!existing) {
        map.set(hKey, {
          hybridKey: hKey,
          hybridId: params.hybridId || "",
          hybridName: displayName,
          sku: params.sku || "",
          cropType: params.cropType,
        });
      } else if (!existing.hybridId && params.hybridId) {
        existing.hybridId = params.hybridId;
      }
    };

    (hybridsCatalog || []).forEach((h) => {
      if (!h?.hybrid_name) return;
      registerHybrid({
        hybridId: toValidDocId(h.doc_id),
        hybridName: h.hybrid_name,
        sku: h.sku || "",
        cropType: toStrictDivision(h.crop_type),
      });
    });

    (workingData || []).forEach((row) => {
      const hName = String(row?.hybrid || "").trim();
      if (!hName) return;
      const hKey = cleanForMatch(hName);
      const cat = hybridCatalogLookup.byCleanName.get(hKey);
      const crop = toStrictDivision(cat?.crop_type || row?.crops);
      registerHybrid({
        hybridId: cat ? toValidDocId(cat.doc_id) : "",
        hybridName: cat?.hybrid_name || hName,
        sku: cat?.sku || "",
        cropType: crop,
      });
    });

    (weeklyPartnerReports || []).forEach((docItem) => {
      const cat =
        hybridCatalogLookup.byId.get(toValidDocId(docItem.hybrid_id)) ||
        hybridCatalogLookup.byCleanName.get(cleanForMatch(docItem.hybrid_id));
      const hName = String(cat?.hybrid_name || docItem.hybrid_id || "").trim();
      if (!hName) return;
      const crop = toStrictDivision(cat?.crop_type || "Field Corn");
      registerHybrid({
        hybridId: toValidDocId(docItem.hybrid_id),
        hybridName: hName,
        sku: cat?.sku || "",
        cropType: crop,
      });
    });

    return Array.from(map.values()).sort((a, b) =>
      a.hybridName.localeCompare(b.hybridName),
    );
  }, [hybridsCatalog, workingData, weeklyPartnerReports, hybridCatalogLookup, allowedCrops]);

  const hybridsForSelectedCrop = useMemo(
    () => selectableTopHybrids.filter((h) => h.cropType === effectiveWeeklyCrop),
    [selectableTopHybrids, effectiveWeeklyCrop],
  );

  const hybridCountByCrop = useMemo(() => {
    const counts: Record<DivisionStrict, number> = {
      "Field Corn": 0,
      "Fresh Corn": 0,
      Vegetables: 0,
    };
    selectableTopHybrids.forEach((h) => {
      counts[h.cropType] = (counts[h.cropType] || 0) + 1;
    });
    return counts;
  }, [selectableTopHybrids]);

  const effectiveTopHybrid = useMemo(() => {
    if (hybridsForSelectedCrop.length === 0) return null;
    return (
      hybridsForSelectedCrop.find((h) => h.hybridKey === selectedTopHybridKey) ||
      hybridsForSelectedCrop[0]
    );
  }, [hybridsForSelectedCrop, selectedTopHybridKey]);

  const filteredTopCrops = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return allowedCrops;
    return allowedCrops.filter((c) => c.toLowerCase().includes(q));
  }, [allowedCrops, searchTerm]);

  // Reset inline weekly drafts whenever focus mode, partner, hybrid, or month changes
  useEffect(() => {
    setWeeklyDrafts({});
    setWeeklyFeedback(null);
    setRowSavedFlashKey(null);
  }, [inputFocusDimension, selectedPartnerId, effectiveTopHybrid?.hybridKey, activeInputMonthKey]);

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

  const partnerModeMatrixRows = useMemo<WeeklyMatrixRow[]>(
    () =>
      cropHybridsList.map((it) => ({
        rowKey: it.hybridKey,
        label: it.hybridName,
        sku: it.sku,
        partnerId: selectedPartnerId,
        partnerName: selectedKiosk,
        hybridId: it.hybridId,
        hybridName: it.hybridName,
        cropType: it.cropType,
        openingKg: it.openingKg,
        picEmployeeId: selectedKioskObj?.pic_employee_id || null,
        weeklyMonth: it.summary?.weeklyMonth,
        reconciliation: it.summary?.reconciliation,
        lotRows: it.summary?.lotRows || [],
      })),
    [cropHybridsList, selectedPartnerId, selectedKiosk, selectedKioskObj?.pic_employee_id],
  );

  // In "hybrid" focus mode, list all Channel Partners (myKiosks) as rows for the selected Hybrid
  const hybridModeAllPartnerRows = useMemo<WeeklyMatrixRow[]>(() => {
    if (inputFocusDimension !== "hybrid" || !effectiveTopHybrid) return [];
    const targetHKey = effectiveTopHybrid.hybridKey;
    const targetHId = toValidDocId(effectiveTopHybrid.hybridId);

    const knownPartnerIds = new Set<string>();
    (myKiosks || []).forEach((k) => {
      const pid = k?.doc_id || k?.id || "";
      if (pid && !String(pid).startsWith("auto_")) {
        knownPartnerIds.add(toValidDocId(pid));
      }
    });

    const lotsByPartnerId = new Map<string, any[]>();
    const lotsByCleanKiosk = new Map<string, any[]>();
    (workingData || []).forEach((row) => {
      if (cleanForMatch(row?.hybrid) !== targetHKey) return;
      const rawPid = row?.partner_id ? String(row.partner_id) : "";
      const pid = rawPid && !rawPid.startsWith("auto_") ? toValidDocId(rawPid) : "";
      if (pid && knownPartnerIds.has(pid)) {
        const arr = lotsByPartnerId.get(pid) || [];
        arr.push(row);
        lotsByPartnerId.set(pid, arr);
      } else if (row?.kiosk) {
        const kKey = cleanForMatch(row.kiosk);
        const arr = lotsByCleanKiosk.get(kKey) || [];
        arr.push(row);
        lotsByCleanKiosk.set(kKey, arr);
      }
    });

    const weeklyDocByPartnerId = new Map<string, WeeklyPartnerReportFsDoc>();
    (weeklyPartnerReports || []).forEach((docItem) => {
      const docHId = toValidDocId(docItem.hybrid_id);
      const cat = hybridCatalogLookup.byId.get(docHId);
      const docHKey = cleanForMatch(cat?.hybrid_name || docItem.hybrid_id);
      const isMatch = (targetHId && docHId === targetHId) || docHKey === targetHKey;
      if (!isMatch) return;
      const pid = toValidDocId(docItem.partner_id);
      if (pid) {
        weeklyDocByPartnerId.set(pid, docItem);
      }
    });

    const seenKeys = new Set<string>();
    const rows: WeeklyMatrixRow[] = [];
    const sortedKiosks = [...(myKiosks || [])].sort((a, b) =>
      String(a?.name || "").localeCompare(String(b?.name || "")),
    );

    sortedKiosks.forEach((k) => {
      const pName = String(k?.name || "").trim();
      if (!pName) return;
      const pid = k?.doc_id || k?.id || "";
      const cleanPid = pid ? toValidDocId(pid) : "";
      const cleanPName = cleanForMatch(pName);
      const rowKey = cleanPid || cleanPName;
      if (!rowKey || seenKeys.has(rowKey)) return;
      seenKeys.add(rowKey);

      const partnerLotRows = [
        ...(cleanPid ? lotsByPartnerId.get(cleanPid) || [] : []),
        ...(cleanPName ? lotsByCleanKiosk.get(cleanPName) || [] : []),
      ];
      const weeklyDoc = cleanPid ? weeklyDocByPartnerId.get(cleanPid) : undefined;
      const weeklyMonth = weeklyDoc?.[activeInputMonthKey] || undefined;
      const computedOpening = computePartnerHybridOpeningStock({
        monthKey: activeInputMonthKey,
        partnerLotRows,
        weeklyDoc,
      });
      const openingKg =
        computedOpening > 0
          ? computedOpening
          : safeParseFloat(weeklyMonth?.opening_stock);
      const reconciliation = computePartnerHybridReconciliation({
        weeklyMonth,
        lotRowsForPartnerHybrid: partnerLotRows,
        monthKey: activeInputMonthKey,
        openingStockKg: openingKg,
      });

      const partnerCategory =
        String(k?.category || "Uncategorized").trim() || "Uncategorized";

      rows.push({
        rowKey,
        label: pName,
        partnerId: pid,
        partnerName: pName,
        partnerCategory,
        hybridId: effectiveTopHybrid.hybridId,
        hybridName: effectiveTopHybrid.hybridName,
        cropType: effectiveTopHybrid.cropType,
        openingKg,
        picEmployeeId: k?.pic_employee_id || null,
        weeklyMonth,
        reconciliation,
        lotRows: partnerLotRows,
      });
    });

    return rows;
  }, [
    inputFocusDimension,
    effectiveTopHybrid,
    workingData,
    weeklyPartnerReports,
    hybridCatalogLookup,
    myKiosks,
    activeInputMonthKey,
  ]);

  const hybridModeClosingMeta = useMemo(() => {
    if (inputFocusDimension !== "hybrid" || hybridsForSelectedCrop.length === 0) {
      return {
        summaries: [] as HybridSummaryRow[],
        readyPartnerRowsByHybrid: {} as Record<string, WeeklyMatrixRow[]>,
        extraDirtyLotGroupsByHybrid: {} as Record<
          string,
          Array<{ kioskName: string; items: Array<Record<string, any>> }>
        >,
      };
    }

    const uniquePartners: Array<{
      partnerId: string;
      cleanPid: string;
      partnerName: string;
      cleanPName: string;
      partnerCategory: string;
      picEmployeeId: string | null;
      rowKey: string;
    }> = [];
    const seenPartners = new Set<string>();
    const knownPartnerIds = new Set<string>();
    sortedMyKiosks.forEach((k) => {
      const pName = String(k?.name || "").trim();
      if (!pName) return;
      const pid = k?.doc_id || k?.id || "";
      const cleanPid =
        pid && !String(pid).startsWith("auto_") ? toValidDocId(pid) : "";
      const cleanPName = cleanForMatch(pName);
      const rowKey = cleanPid || cleanPName;
      if (!rowKey || seenPartners.has(rowKey)) return;
      seenPartners.add(rowKey);
      if (cleanPid) knownPartnerIds.add(cleanPid);
      uniquePartners.push({
        partnerId: pid,
        cleanPid,
        partnerName: pName,
        cleanPName,
        partnerCategory:
          String(k?.category || "Uncategorized").trim() || "Uncategorized",
        picEmployeeId: k?.pic_employee_id || null,
        rowKey,
      });
    });

    const lotsByHybridAndPartnerId = new Map<string, Map<string, any[]>>();
    const lotsByHybridAndCleanKiosk = new Map<string, Map<string, any[]>>();
    (workingData || []).forEach((row) => {
      const hKey = cleanForMatch(row?.hybrid);
      if (!hKey) return;
      const rawPid = row?.partner_id ? String(row.partner_id) : "";
      const pid = rawPid && !rawPid.startsWith("auto_") ? toValidDocId(rawPid) : "";
      if (pid && knownPartnerIds.has(pid)) {
        let pMap = lotsByHybridAndPartnerId.get(hKey);
        if (!pMap) {
          pMap = new Map();
          lotsByHybridAndPartnerId.set(hKey, pMap);
        }
        const arr = pMap.get(pid) || [];
        arr.push(row);
        pMap.set(pid, arr);
      } else if (row?.kiosk) {
        const kKey = cleanForMatch(row.kiosk);
        let kMap = lotsByHybridAndCleanKiosk.get(hKey);
        if (!kMap) {
          kMap = new Map();
          lotsByHybridAndCleanKiosk.set(hKey, kMap);
        }
        const arr = kMap.get(kKey) || [];
        arr.push(row);
        kMap.set(kKey, arr);
      }
    });

    const weeklyDocsByHybridAndPartner = new Map<
      string,
      Map<string, WeeklyPartnerReportFsDoc>
    >();
    (weeklyPartnerReports || []).forEach((docItem) => {
      const docHId = toValidDocId(docItem.hybrid_id);
      const cat = hybridCatalogLookup.byId.get(docHId);
      const docHKey = cleanForMatch(cat?.hybrid_name || docItem.hybrid_id);
      const pid = toValidDocId(docItem.partner_id);
      if (!pid) return;
      const keys = new Set<string>();
      if (docHKey) keys.add(docHKey);
      if (docHId) keys.add(docHId);
      keys.forEach((k) => {
        let pMap = weeklyDocsByHybridAndPartner.get(k);
        if (!pMap) {
          pMap = new Map();
          weeklyDocsByHybridAndPartner.set(k, pMap);
        }
        pMap.set(pid, docItem);
      });
    });

    const summaries: HybridSummaryRow[] = [];
    const readyPartnerRowsByHybrid: Record<string, WeeklyMatrixRow[]> = {};
    const extraDirtyLotGroupsByHybrid: Record<
      string,
      Array<{ kioskName: string; items: Array<Record<string, any>> }>
    > = {};

    hybridsForSelectedCrop.forEach((hyb) => {
      const targetHKey = hyb.hybridKey;
      const targetHId = toValidDocId(hyb.hybridId);
      const resolvedHybridId =
        hyb.hybridId ||
        hybridCatalogLookup.byCleanName.get(targetHKey)?.doc_id ||
        "";

      const pLotMap = lotsByHybridAndPartnerId.get(targetHKey);
      const kLotMap = lotsByHybridAndCleanKiosk.get(targetHKey);
      const wByKey = weeklyDocsByHybridAndPartner.get(targetHKey);
      const wById = targetHId ? weeklyDocsByHybridAndPartner.get(targetHId) : undefined;

      const partnerRows: WeeklyMatrixRow[] = [];
      uniquePartners.forEach((p) => {
        const partnerLotRows = [
          ...(p.cleanPid && pLotMap ? pLotMap.get(p.cleanPid) || [] : []),
          ...(p.cleanPName && kLotMap ? kLotMap.get(p.cleanPName) || [] : []),
        ];
        const weeklyDoc = p.cleanPid
          ? wById?.get(p.cleanPid) || wByKey?.get(p.cleanPid)
          : undefined;
        const weeklyMonth = weeklyDoc?.[activeInputMonthKey] || undefined;
        const computedOpening = computePartnerHybridOpeningStock({
          monthKey: activeInputMonthKey,
          partnerLotRows,
          weeklyDoc,
        });
        const openingKg =
          computedOpening > 0
            ? computedOpening
            : safeParseFloat(weeklyMonth?.opening_stock);
        const reconciliation = computePartnerHybridReconciliation({
          weeklyMonth,
          lotRowsForPartnerHybrid: partnerLotRows,
          monthKey: activeInputMonthKey,
          openingStockKg: openingKg,
        });
        partnerRows.push({
          rowKey: p.rowKey,
          label: p.partnerName,
          partnerId: p.partnerId,
          partnerName: p.partnerName,
          partnerCategory: p.partnerCategory,
          hybridId: resolvedHybridId,
          hybridName: hyb.hybridName,
          cropType: hyb.cropType,
          openingKg,
          picEmployeeId: p.picEmployeeId,
          weeklyMonth,
          reconciliation,
          lotRows: partnerLotRows,
        });
      });

      const allLotRows = partnerRows
        .flatMap((r) => r.lotRows || [])
        .sort((a, b) => {
          const kCmp = String(a?.kiosk || "").localeCompare(String(b?.kiosk || ""));
          if (kCmp !== 0) return kCmp;
          return String(a?.lot || "").localeCompare(String(b?.lot || ""));
        });

      const dirtyLotRows = allLotRows.filter(
        (row) =>
          row?.isNew ||
          row?.isEdited ||
          String(row?.condition || "").trim().toLowerCase() === "habis",
      );

      const openingKg = Number(
        partnerRows.reduce((acc, r) => acc + (r.openingKg || 0), 0).toFixed(4),
      );
      const weeklyInKg = Number(
        partnerRows
          .reduce((acc, r) => acc + r.reconciliation.weeklyInKg, 0)
          .toFixed(4),
      );
      const weeklyPogKg = Number(
        partnerRows
          .reduce((acc, r) => acc + r.reconciliation.weeklyPogKg, 0)
          .toFixed(4),
      );
      const weeklyEndingKg = Number(
        partnerRows
          .reduce((acc, r) => acc + r.reconciliation.weeklyEndingKg, 0)
          .toFixed(4),
      );
      const lotInKg = Number(
        partnerRows
          .reduce((acc, r) => acc + r.reconciliation.lotInKg, 0)
          .toFixed(4),
      );
      const lotPogKg = Number(
        partnerRows
          .reduce((acc, r) => acc + r.reconciliation.lotPogKg, 0)
          .toFixed(4),
      );
      const lotEndingKg = Number(
        partnerRows
          .reduce((acc, r) => acc + r.reconciliation.lotEndingKg, 0)
          .toFixed(4),
      );

      const selisihInKg = Number((weeklyInKg - lotInKg).toFixed(4));
      const selisihPogKg = Number((weeklyPogKg - lotPogKg).toFixed(4));
      const selisihLotKg = Number((weeklyEndingKg - lotEndingKg).toFixed(4));

      const reportedRows = partnerRows.filter(
        (r) => r.reconciliation.hasWeeklyReport,
      );
      const hasWeeklyReport = reportedRows.length > 0;
      const allReportedReconciled =
        hasWeeklyReport &&
        reportedRows.every((r) => r.reconciliation.status === "reconciled");
      const isMatched = Math.abs(selisihLotKg) <= 0.001;

      let status: PartnerHybridReconciliationResult["status"] = "unreported";
      if (!isMatched) {
        status = "mismatch";
      } else if (hasWeeklyReport) {
        if (allReportedReconciled) {
          status = "reconciled";
        } else {
          status = "open";
        }
      }

      const readyRows = isMatched
        ? reportedRows.filter(
            (r) => r.reconciliation.status !== "reconciled" && Boolean(r.partnerId),
          )
        : [];
      readyPartnerRowsByHybrid[targetHKey] = readyRows;

      const readyRowKeys = new Set(readyRows.map((r) => r.rowKey));
      const extraGroups: Array<{
        kioskName: string;
        items: Array<Record<string, any>>;
      }> = [];
      if (readyRows.length > 0) {
        partnerRows.forEach((pr) => {
          if (readyRowKeys.has(pr.rowKey)) return;
          const prDirty = (pr.lotRows || []).filter(
            (row) =>
              row?.isNew ||
              row?.isEdited ||
              String(row?.condition || "").trim().toLowerCase() === "habis",
          );
          if (prDirty.length > 0) {
            extraGroups.push({
              kioskName: pr.partnerName,
              items: prDirty,
            });
          }
        });
      }
      extraDirtyLotGroupsByHybrid[targetHKey] = extraGroups;

      const curFiscalIdxMeta = FISCAL_MONTH_COLS.findIndex(
        (c) => c.key === activeInputMonthKey,
      );
      const mismatchChannels =
        status === "mismatch"
          ? partnerRows
              .filter((r) => Math.abs(r.reconciliation.selisihLotKg) > 0.001)
              .map((r) => {
                const lotEntries = (r.lotRows || []).map((lr: any) => {
                  const isDel =
                    String(lr?.condition || "").trim().toLowerCase() === "habis";
                  const currKg = isDel ? 0 : safeParseFloat(lr?.stock);
                  let prevKg = 0;
                  for (let i = curFiscalIdxMeta - 1; i >= 0; i--) {
                    const mk = FISCAL_MONTH_COLS[i].key;
                    if (lr?.[`has_${mk}`]) {
                      prevKg = safeParseFloat(lr[mk]);
                      break;
                    }
                  }
                  return {
                    rawLot: lr,
                    detail: {
                      lotNo: String(lr?.lot || "-"),
                      prevKg,
                      currKg,
                      diffKg: Number((currKg - prevKg).toFixed(4)),
                    },
                  };
                });
                const changedEntry = lotEntries.find(
                  (e) => Math.abs(e.detail.diffKg) > 0.001,
                );
                return {
                  partnerRowKey: r.rowKey,
                  partnerName: r.partnerName,
                  weeklyEndingKg: r.reconciliation.weeklyEndingKg,
                  lotEndingKg: r.reconciliation.lotEndingKg,
                  selisihLotKg: r.reconciliation.selisihLotKg,
                  lotCount: r.lotRows.length,
                  primaryLot:
                    changedEntry?.rawLot || lotEntries[0]?.rawLot || null,
                  lotDetails: lotEntries.map((e) => ({
                    ...e.detail,
                    rawLot: e.rawLot,
                  })),
                };
              })
              .sort((a, b) => {
                if (a.selisihLotKg > 0 && b.selisihLotKg <= 0) return -1;
                if (a.selisihLotKg <= 0 && b.selisihLotKg > 0) return 1;
                return Math.abs(b.selisihLotKg) - Math.abs(a.selisihLotKg);
              })
          : [];

      summaries.push({
        hybridKey: targetHKey,
        hybridId: resolvedHybridId,
        hybridName: hyb.hybridName,
        cropType: hyb.cropType,
        openingKg,
        lotRows: allLotRows,
        dirtyLotRows,
        mismatchChannels,
        reconciliation: {
          weeklyInKg,
          weeklyPogKg,
          weeklyEndingKg,
          hasWeeklyReport,
          lotInKg,
          lotPogKg,
          lotEndingKg,
          lotCount: allLotRows.length,
          selisihInKg,
          selisihPogKg,
          selisihLotKg,
          isMatched,
          status,
        },
      });
    });

    summaries.sort((a, b) => {
      const rank = (s: HybridSummaryRow) => {
        if (s.reconciliation.status === "mismatch") return 0;
        if (s.reconciliation.status === "open") return 1;
        if (
          s.reconciliation.status === "unreported" &&
          (s.lotRows.length > 0 || s.openingKg > 0)
        ) {
          return 2;
        }
        if (s.reconciliation.status === "reconciled") return 3;
        return 4;
      };
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return a.hybridName.localeCompare(b.hybridName);
    });

    return {
      summaries,
      readyPartnerRowsByHybrid,
      extraDirtyLotGroupsByHybrid,
    };
  }, [
    inputFocusDimension,
    hybridsForSelectedCrop,
    workingData,
    weeklyPartnerReports,
    hybridCatalogLookup,
    sortedMyKiosks,
    activeInputMonthKey,
  ]);

  const displayedClosingSummaries =
    inputFocusDimension === "partner"
      ? partnerHybridSummaries
      : hybridModeClosingMeta.summaries;

  const selectedHybridMatched = useMemo(() => {
    if (inputFocusDimension !== "hybrid" || !effectiveTopHybrid) return false;
    const sum = hybridModeClosingMeta.summaries.find(
      (s) => s.hybridKey === effectiveTopHybrid.hybridKey,
    );
    return Boolean(sum?.reconciliation?.isMatched);
  }, [inputFocusDimension, effectiveTopHybrid, hybridModeClosingMeta.summaries]);

  // Ensure selectedKiosk always points to a valid assigned channel when in Hybrids mode
  useEffect(() => {
    if (inputFocusDimension !== "hybrid" || sortedMyKiosks.length === 0) return;
    const isValid = sortedMyKiosks.some(
      (k) =>
        cleanForMatch(k.name) === cleanForMatch(selectedKiosk) ||
        String(k.name || "").trim().toLowerCase() ===
          String(selectedKiosk || "").trim().toLowerCase(),
    );
    if (!isValid && sortedMyKiosks[0]?.name) {
      setSelectedKiosk(sortedMyKiosks[0].name);
    }
  }, [inputFocusDimension, sortedMyKiosks, selectedKiosk, setSelectedKiosk]);

  // Close inline add-LOT panel cleanly when switching view context
  useEffect(() => {
    setOpenAddLotCardKey(null);
    setCollapsedClosingCardKeys({});
    setClosingFeedback(null);
  }, [inputFocusDimension, effectiveWeeklyCrop]);

  useEffect(() => {
    if (inputFocusDimension === "partner") {
      setOpenAddLotCardKey(null);
      setCollapsedClosingCardKeys({});
      setClosingFeedback(null);
    }
  }, [inputFocusDimension, selectedPartnerId]);

  const hybridModeChannelCategoryMeta = useMemo(() => {
    const counts: Record<string, number> = {};
    hybridModeAllPartnerRows.forEach((r) => {
      const cat = r.partnerCategory || "Uncategorized";
      counts[cat] = (counts[cat] || 0) + 1;
    });
    const order = ["Distributor", "Sub Dist", "R1", "R2"];
    const categories = Object.keys(counts).sort((a, b) => {
      const idxA = order.indexOf(a);
      const idxB = order.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });
    return { categories, counts };
  }, [hybridModeAllPartnerRows]);

  const effectiveChannelCategory =
    selectedChannelCategory === "All" ||
    hybridModeChannelCategoryMeta.categories.includes(selectedChannelCategory)
      ? selectedChannelCategory
      : "All";

  const hybridModePartnerRows = useMemo(() => {
    if (effectiveChannelCategory === "All") return hybridModeAllPartnerRows;
    return hybridModeAllPartnerRows.filter(
      (r) => (r.partnerCategory || "Uncategorized") === effectiveChannelCategory,
    );
  }, [hybridModeAllPartnerRows, effectiveChannelCategory]);

  const activeTableRows =
    inputFocusDimension === "partner" ? partnerModeMatrixRows : hybridModePartnerRows;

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

  // Keep manualHybrid & manualCrop synced to the currently open hybrid card (even after handleAddLocal resets them)
  useEffect(() => {
    if (!openAddLotCardKey) return;
    const activeSummary = displayedClosingSummaries.find(
      (s) => s.hybridKey === openAddLotCardKey,
    );
    if (!activeSummary) return;
    const matchedMaterial = filteredMaterialsList.find(
      (m) => cleanForMatch(m) === activeSummary.hybridKey,
    );
    const expectedHybrid = matchedMaterial || "CUSTOM";
    const expectedCustom = matchedMaterial ? "" : activeSummary.hybridName;
    if (!manualHybrid) {
      setManualHybrid(expectedHybrid);
      setManualHybridCustom(expectedCustom);
    }
    const cardCrop = toStrictDivision(activeSummary.cropType);
    if (allowedCrops.includes(cardCrop) && manualCrop !== cardCrop) {
      setManualCrop(cardCrop);
    }
  }, [
    openAddLotCardKey,
    displayedClosingSummaries,
    filteredMaterialsList,
    allowedCrops,
    manualHybrid,
    manualCrop,
    setManualHybrid,
    setManualHybridCustom,
    setManualCrop,
  ]);

  const getDirtyWeeksForItem = (item: WeeklyMatrixRow): WeekKey[] => {
    const rowDrafts = weeklyDrafts[item.rowKey];
    if (!rowDrafts) return [];
    const wm = item.weeklyMonth;
    const dirtyWeeks: WeekKey[] = [];
    WEEK_KEYS.forEach((wk) => {
      const d = rowDrafts[wk];
      if (!d) return;
      const cell = wm?.[wk];
      const savedIn = cell ? String(cell.in ?? 0) : "";
      const savedPog = cell ? String(cell.pog ?? 0) : "";
      if (d.inStr !== savedIn || d.pogStr !== savedPog) {
        dirtyWeeks.push(wk);
      }
    });
    return dirtyWeeks;
  };

  type ComputedMatrixRow = {
    item: WeeklyMatrixRow;
    dirtyWeeks: WeekKey[];
    dirty: boolean;
    totalMonthInKg: number;
    totalMonthPogKg: number;
    totalMonthStockKg: number;
    weekCells: Array<{
      wk: WeekKey;
      savedCell: NonNullable<WeeklyMatrixRow["weeklyMonth"]>[WeekKey] | undefined;
      inStr: string;
      pogStr: string;
      inNum: number;
      pogNum: number;
      isInDirty: boolean;
      isPogDirty: boolean;
    }>;
    numericValues: Record<Exclude<ColumnFilterKey, "label" | "aksi">, number>;
    numericTokens: Record<Exclude<ColumnFilterKey, "label" | "aksi">, string>;
    statusTokens: string[];
  };

  const toNumToken = (val: number): string => String(Number(val.toFixed(4)));

  const computedActiveRows = useMemo<ComputedMatrixRow[]>(() => {
    return activeTableRows.map((item) => {
      const rowDrafts = weeklyDrafts[item.rowKey] || {};
      const wm = item.weeklyMonth;
      const dirtyWeeks: WeekKey[] = [];
      let totalMonthInKg = 0;
      let totalMonthPogKg = 0;
      let runningMonthStock = item.openingKg;

      const weekCells = WEEK_KEYS.map((wk) => {
        const savedCell = wm?.[wk];
        const draft = rowDrafts[wk];
        const savedInStr = savedCell ? String(savedCell.in ?? 0) : "";
        const savedPogStr = savedCell ? String(savedCell.pog ?? 0) : "";
        const inStr = draft !== undefined ? draft.inStr : savedInStr;
        const pogStr = draft !== undefined ? draft.pogStr : savedPogStr;
        const isInDirty = draft !== undefined && draft.inStr !== savedInStr;
        const isPogDirty = draft !== undefined && draft.pogStr !== savedPogStr;
        if (isInDirty || isPogDirty) {
          dirtyWeeks.push(wk);
        }
        const inNum = inStr === "" ? 0 : Math.max(0, Number(inStr) || 0);
        const pogNum = pogStr === "" ? 0 : Math.max(0, Number(pogStr) || 0);
        totalMonthInKg = Number((totalMonthInKg + inNum).toFixed(4));
        totalMonthPogKg = Number((totalMonthPogKg + pogNum).toFixed(4));
        runningMonthStock = Math.max(
          0,
          Number((runningMonthStock + inNum - pogNum).toFixed(4)),
        );
        return {
          wk,
          savedCell,
          inStr,
          pogStr,
          inNum,
          pogNum,
          isInDirty,
          isPogDirty,
        };
      });

      const dirty = dirtyWeeks.length > 0;
      const totalMonthStockKg = runningMonthStock;

      const numericValues: Record<Exclude<ColumnFilterKey, "label" | "aksi">, number> = {
        opening: item.openingKg,
        w1_in: weekCells[0].inNum,
        w1_pog: weekCells[0].pogNum,
        w2_in: weekCells[1].inNum,
        w2_pog: weekCells[1].pogNum,
        w3_in: weekCells[2].inNum,
        w3_pog: weekCells[2].pogNum,
        w4_in: weekCells[3].inNum,
        w4_pog: weekCells[3].pogNum,
        end_inv: totalMonthStockKg,
      };

      const numericTokens: Record<Exclude<ColumnFilterKey, "label" | "aksi">, string> = {
        opening: toNumToken(numericValues.opening),
        w1_in: toNumToken(numericValues.w1_in),
        w1_pog: toNumToken(numericValues.w1_pog),
        w2_in: toNumToken(numericValues.w2_in),
        w2_pog: toNumToken(numericValues.w2_pog),
        w3_in: toNumToken(numericValues.w3_in),
        w3_pog: toNumToken(numericValues.w3_pog),
        w4_in: toNumToken(numericValues.w4_in),
        w4_pog: toNumToken(numericValues.w4_pog),
        end_inv: toNumToken(numericValues.end_inv),
      };

      const statusTokens: string[] = [];
      if (dirty) statusTokens.push("Belum Disimpan (Draft)");
      statusTokens.push(wm ? "Sudah Diisi" : "Belum Diisi");
      const effectiveRecStatus =
        inputFocusDimension === "hybrid" &&
        selectedHybridMatched &&
        item.reconciliation?.status === "mismatch"
          ? "open"
          : item.reconciliation?.status;
      if (effectiveRecStatus === "reconciled") statusTokens.push("Cocok");
      else if (effectiveRecStatus === "mismatch") statusTokens.push("Selisih");
      else if (effectiveRecStatus === "open") statusTokens.push("Open");

      return {
        item,
        dirtyWeeks,
        dirty,
        totalMonthInKg,
        totalMonthPogKg,
        totalMonthStockKg,
        weekCells,
        numericValues,
        numericTokens,
        statusTokens,
      };
    });
  }, [activeTableRows, weeklyDrafts, inputFocusDimension, selectedHybridMatched]);

  const getColumnOptions = (col: ColumnFilterKey): Array<{
    token: string;
    label: string;
    count: number;
    numValue?: number;
  }> => {
    if (col === "label") {
      return computedActiveRows.map((r) => ({
        token: r.item.rowKey,
        label: r.item.label,
        count: 1,
      }));
    }
    if (col === "aksi") {
      const order = [
        "Belum Diisi",
        "Sudah Diisi",
        "Belum Disimpan (Draft)",
        "Cocok",
        "Selisih",
        "Open",
      ];
      const counts = new Map<string, number>();
      computedActiveRows.forEach((r) => {
        r.statusTokens.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
      });
      return order
        .filter((t) => (counts.get(t) || 0) > 0)
        .map((t) => ({ token: t, label: t, count: counts.get(t) || 0 }));
    }
    const map = new Map<string, { token: string; label: string; count: number; numValue: number }>();
    computedActiveRows.forEach((r) => {
      const numVal = r.numericValues[col];
      const tok = r.numericTokens[col];
      const ex = map.get(tok);
      if (ex) {
        ex.count += 1;
      } else {
        map.set(tok, {
          token: tok,
          label: `${fmtKg(numVal)} Kg`,
          count: 1,
          numValue: numVal,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.numValue - b.numValue);
  };

  const activeFilterOptions = useMemo(() => {
    if (!activeFilterCol) return [];
    return getColumnOptions(activeFilterCol);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFilterCol, computedActiveRows]);

  const getSelectedSetForColumn = (col: ColumnFilterKey) => {
    const opts = col === activeFilterCol ? activeFilterOptions : getColumnOptions(col);
    const allTokens = opts.map((o) => o.token);
    const stored = columnFilters[col];
    if (stored === undefined) {
      return {
        selectedSet: new Set(allTokens),
        allTokens,
        isAllSelected: true,
      };
    }
    const allowed = new Set(allTokens);
    const filtered = stored.filter((t) => allowed.has(t));
    const isAll = allTokens.length > 0 && filtered.length === allTokens.length;
    return {
      selectedSet: new Set(filtered),
      allTokens,
      isAllSelected: isAll,
    };
  };

  const handleSelectAllForColumn = (col: ColumnFilterKey) => {
    setColumnFilters((prev) => {
      if (!(col in prev)) return prev;
      const next = { ...prev };
      delete next[col];
      return next;
    });
  };

  const handleUnselectAllForColumn = (col: ColumnFilterKey) => {
    setColumnFilters((prev) => ({
      ...prev,
      [col]: [],
    }));
  };

  const handleToggleColumnToken = (col: ColumnFilterKey, token: string) => {
    const { selectedSet, allTokens } = getSelectedSetForColumn(col);
    const next = new Set(selectedSet);
    if (next.has(token)) {
      next.delete(token);
    } else {
      next.add(token);
    }
    if (next.size >= allTokens.length) {
      handleSelectAllForColumn(col);
    } else {
      setColumnFilters((prev) => ({
        ...prev,
        [col]: Array.from(next),
      }));
    }
  };

  const handlePresetNumericColumn = (
    col: Exclude<ColumnFilterKey, "label" | "aksi">,
    mode: "gt_zero" | "eq_zero",
  ) => {
    const opts = getColumnOptions(col);
    const matching = opts
      .filter((o) =>
        mode === "gt_zero" ? (o.numValue || 0) > 0 : (o.numValue || 0) === 0,
      )
      .map((o) => o.token);
    if (matching.length >= opts.length && opts.length > 0) {
      handleSelectAllForColumn(col);
    } else {
      setColumnFilters((prev) => ({
        ...prev,
        [col]: matching,
      }));
    }
  };

  const openOrToggleColumnFilter = (
    col: ColumnFilterKey,
    triggerEl: HTMLElement | null,
  ) => {
    if (activeFilterCol === col) {
      setActiveFilterCol(null);
      return;
    }
    const rect = triggerEl?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 256;
      const clampedLeft = Math.max(
        8,
        Math.min(rect.left, window.innerWidth - menuWidth - 8),
      );
      const clampedTop = Math.max(
        8,
        Math.min(rect.bottom + 6, window.innerHeight - 380),
      );
      setHybridFilterPos({ top: clampedTop, left: clampedLeft });
    }
    setHybridFilterQuery("");
    setActiveFilterCol(col);
  };

  const handleResetAllColumnFilters = () => {
    setColumnFilters({});
    setSortConfig(null);
    setActiveFilterCol(null);
    setHybridFilterQuery("");
  };

  useEffect(() => {
    setColumnFilters({});
    setSortConfig(null);
    setActiveFilterCol(null);
    setHybridFilterQuery("");
  }, [
    inputFocusDimension,
    effectiveWeeklyCrop,
    effectiveChannelCategory,
    selectedPartnerId,
    effectiveTopHybrid?.hybridKey,
  ]);

  useEffect(() => {
    if (!activeFilterCol) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("[data-col-filter-trigger]")) return;
      if (hybridFilterMenuRef.current?.contains(target)) return;
      setActiveFilterCol(null);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveFilterCol(null);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [activeFilterCol]);

  const activeColumnFilterCount =
    Object.keys(columnFilters).length + (sortConfig ? 1 : 0);

  const filteredComputedRows = useMemo(() => {
    const filterEntries = Object.entries(columnFilters) as Array<
      [ColumnFilterKey, string[]]
    >;
    const allowedSets = filterEntries.map(([col, vals]) => ({
      col,
      set: new Set(vals || []),
    }));

    const list = computedActiveRows.filter((row) => {
      for (const { col, set } of allowedSets) {
        if (col === "label") {
          if (!set.has(row.item.rowKey)) return false;
        } else if (col === "aksi") {
          if (!row.statusTokens.some((tok) => set.has(tok))) return false;
        } else {
          if (!set.has(row.numericTokens[col])) return false;
        }
      }
      return true;
    });

    if (sortConfig) {
      const { key, dir } = sortConfig;
      const mult = dir === "asc" ? 1 : -1;
      return [...list].sort((a, b) => {
        if (key === "label") {
          return a.item.label.localeCompare(b.item.label) * mult;
        }
        if (key === "aksi") {
          const sa = a.statusTokens[0] || "";
          const sb = b.statusTokens[0] || "";
          return sa.localeCompare(sb) * mult;
        }
        return (a.numericValues[key] - b.numericValues[key]) * mult;
      });
    }

    return list;
  }, [computedActiveRows, columnFilters, sortConfig]);

  const dirtyCropItems = useMemo(
    () =>
      computedActiveRows
        .filter((r) => r.dirty)
        .map((r) => r.item),
    [computedActiveRows],
  );

  const mismatchCount = useMemo(
    () =>
      displayedClosingSummaries.filter((s) => s.reconciliation.status === "mismatch").length,
    [displayedClosingSummaries],
  );

  const readyToReconcileCount = useMemo(
    () =>
      displayedClosingSummaries.filter(
        (s) => s.reconciliation.status === "open" && s.reconciliation.isMatched,
      ).length,
    [displayedClosingSummaries],
  );

  const handleUpdateWeeklyDraft = (
    rowKey: string,
    weekKey: WeekKey,
    savedCell: NonNullable<HybridSummaryRow["weeklyMonth"]>[WeekKey] | undefined,
    field: "inStr" | "pogStr",
    value: string,
  ) => {
    setWeeklyDrafts((prev) => {
      const rowDrafts = prev[rowKey] || {};
      const existing = rowDrafts[weekKey] || {
        inStr: savedCell ? String(savedCell.in ?? 0) : "",
        pogStr: savedCell ? String(savedCell.pog ?? 0) : "",
      };
      return {
        ...prev,
        [rowKey]: {
          ...rowDrafts,
          [weekKey]: {
            ...existing,
            [field]: value,
          },
        },
      };
    });
  };

  const handleSaveSingleHybridWeekly = async (item: WeeklyMatrixRow) => {
    if (!onSaveWeeklyPartnerReport) return;
    if (!item.partnerId) {
      setWeeklyFeedback({
        type: "error",
        text: `Mitra "${item.partnerName}" belum memiliki Partner ID Firestore. Pastikan mitra terdaftar di menu Partner.`,
      });
      return;
    }

    const dirtyWeeks = getDirtyWeeksForItem(item);
    const weeksToSave: WeekKey[] =
      dirtyWeeks.length > 0 ? dirtyWeeks : [activeInputWeekKey];

    const rowDrafts = weeklyDrafts[item.rowKey] || {};
    const wm = item.weeklyMonth;

    const payloads: Array<{ weekKey: WeekKey; inKg: number; pogKg: number }> = [];
    for (const wk of weeksToSave) {
      const draft = rowDrafts[wk];
      const cell = wm?.[wk];
      const rawIn = draft ? draft.inStr : cell ? String(cell.in ?? 0) : "";
      const rawPog = draft ? draft.pogStr : cell ? String(cell.pog ?? 0) : "";
      const inKg = rawIn === "" ? 0 : Number(rawIn);
      const pogKg = rawPog === "" ? 0 : Number(rawPog);
      if (!Number.isFinite(inKg) || inKg < 0 || !Number.isFinite(pogKg) || pogKg < 0) {
        setWeeklyFeedback({
          type: "error",
          text: `Nilai In dan POG untuk ${item.label} (${wk.toUpperCase()}) tidak boleh negatif.`,
        });
        return;
      }
      payloads.push({ weekKey: wk, inKg, pogKg });
    }

    setSavingHybridKey(item.rowKey);
    setWeeklyFeedback(null);
    try {
      const visitDate = selectedVisitDate || getTodayIsoLocal();
      for (const p of payloads) {
        await onSaveWeeklyPartnerReport({
          partnerId: item.partnerId,
          partnerName: item.partnerName,
          hybridId: item.hybridId || null,
          hybridName: item.hybridName,
          cropType: item.cropType,
          employeeId: checkerEmployeeId || item.picEmployeeId || null,
          checkerName,
          monthKey: activeInputMonthKey,
          weekKey: p.weekKey,
          inKg: p.inKg,
          pogKg: p.pogKg,
          visitDate,
          openingStock: item.openingKg,
          cropYear,
        });
      }
      setWeeklyDrafts((prev) => {
        const next = { ...prev };
        delete next[item.rowKey];
        return next;
      });
      setRowSavedFlashKey(item.rowKey);
      const savedSummary = payloads
        .map((p) => `${p.weekKey.toUpperCase()} (In: ${fmtKg(p.inKg)}, POG: ${fmtKg(p.pogKg)})`)
        .join(", ");
      setWeeklyFeedback({
        type: "success",
        text: `${item.label} — ${
          inputFocusDimension === "partner" ? item.partnerName : item.hybridName
        } (${activeInputMonthKey.toUpperCase()}) tersimpan — ${savedSummary}.`,
      });
    } catch (err: any) {
      setWeeklyFeedback({
        type: "error",
        text:
          err?.diagnosticMessage ||
          err?.message ||
          `Gagal menyimpan laporan mingguan ${item.label}.`,
      });
    } finally {
      setSavingHybridKey(null);
    }
  };

  const handleSaveAllDirtyWeekly = async () => {
    if (!onSaveWeeklyPartnerReport || dirtyCropItems.length === 0) return;

    const tasks: Array<{
      item: WeeklyMatrixRow;
      weekKey: WeekKey;
      inKg: number;
      pogKg: number;
    }> = [];

    for (const item of dirtyCropItems) {
      if (!item.partnerId) {
        setWeeklyFeedback({
          type: "error",
          text: `Mitra "${item.partnerName}" belum memiliki Partner ID Firestore.`,
        });
        return;
      }
      const dirtyWeeks = getDirtyWeeksForItem(item);
      const rowDrafts = weeklyDrafts[item.rowKey] || {};
      const wm = item.weeklyMonth;
      for (const wk of dirtyWeeks) {
        const draft = rowDrafts[wk];
        const cell = wm?.[wk];
        const rawIn = draft ? draft.inStr : cell ? String(cell.in ?? 0) : "";
        const rawPog = draft ? draft.pogStr : cell ? String(cell.pog ?? 0) : "";
        const inKg = rawIn === "" ? 0 : Number(rawIn);
        const pogKg = rawPog === "" ? 0 : Number(rawPog);
        if (!Number.isFinite(inKg) || inKg < 0 || !Number.isFinite(pogKg) || pogKg < 0) {
          setWeeklyFeedback({
            type: "error",
            text: `Nilai In dan POG untuk ${item.label} (${wk.toUpperCase()}) tidak boleh negatif.`,
          });
          return;
        }
        tasks.push({ item, weekKey: wk, inKg, pogKg });
      }
    }

    setIsSavingAllWeekly(true);
    setWeeklyFeedback(null);
    let savedCells = 0;
    try {
      const visitDate = selectedVisitDate || getTodayIsoLocal();
      const savedRowKeys = new Set<string>();
      for (const t of tasks) {
        await onSaveWeeklyPartnerReport({
          partnerId: t.item.partnerId,
          partnerName: t.item.partnerName,
          hybridId: t.item.hybridId || null,
          hybridName: t.item.hybridName,
          cropType: t.item.cropType,
          employeeId: checkerEmployeeId || t.item.picEmployeeId || null,
          checkerName,
          monthKey: activeInputMonthKey,
          weekKey: t.weekKey,
          inKg: t.inKg,
          pogKg: t.pogKg,
          visitDate,
          openingStock: t.item.openingKg,
          cropYear,
        });
        savedRowKeys.add(t.item.rowKey);
        savedCells += 1;
      }
      setWeeklyDrafts((prev) => {
        const next = { ...prev };
        savedRowKeys.forEach((k) => delete next[k]);
        return next;
      });
      setWeeklyFeedback({
        type: "success",
        text: `${savedRowKeys.size} ${
          inputFocusDimension === "partner" ? "hybrid" : "channel partner"
        } (${savedCells} input minggu) pada ${activeInputMonthKey.toUpperCase()} berhasil disimpan.`,
      });
    } catch (err: any) {
      setWeeklyFeedback({
        type: "error",
        text:
          err?.diagnosticMessage ||
          err?.message ||
          `Terjadi kesalahan saat menyimpan (${savedCells} sel tersimpan sebelumnya).`,
      });
    } finally {
      setIsSavingAllWeekly(false);
    }
  };

  const handleSaveAllTableWeekly = async (visibleItems: WeeklyMatrixRow[]) => {
    if (!onSaveWeeklyPartnerReport) return;
    if (dirtyCropItems.length > 0) {
      await handleSaveAllDirtyWeekly();
      return;
    }
    const itemsToSave = visibleItems.filter((item) => Boolean(item.partnerId));
    if (itemsToSave.length === 0) {
      setWeeklyFeedback({
        type: "error",
        text: "Tidak ada baris dengan Partner ID Firestore yang dapat disimpan.",
      });
      return;
    }

    const tasks: Array<{
      item: WeeklyMatrixRow;
      weekKey: WeekKey;
      inKg: number;
      pogKg: number;
    }> = [];
    for (const item of itemsToSave) {
      const rowDrafts = weeklyDrafts[item.rowKey] || {};
      const cell = item.weeklyMonth?.[activeInputWeekKey];
      const draft = rowDrafts[activeInputWeekKey];
      const rawIn = draft ? draft.inStr : cell ? String(cell.in ?? 0) : "";
      const rawPog = draft ? draft.pogStr : cell ? String(cell.pog ?? 0) : "";
      const inKg = rawIn === "" ? 0 : Number(rawIn);
      const pogKg = rawPog === "" ? 0 : Number(rawPog);
      if (!Number.isFinite(inKg) || inKg < 0 || !Number.isFinite(pogKg) || pogKg < 0) {
        setWeeklyFeedback({
          type: "error",
          text: `Nilai In dan POG untuk ${item.label} (${activeInputWeekKey.toUpperCase()}) tidak boleh negatif.`,
        });
        return;
      }
      tasks.push({ item, weekKey: activeInputWeekKey, inKg, pogKg });
    }

    setIsSavingAllWeekly(true);
    setWeeklyFeedback(null);
    let savedCells = 0;
    try {
      const visitDate = selectedVisitDate || getTodayIsoLocal();
      const savedRowKeys = new Set<string>();
      for (const t of tasks) {
        await onSaveWeeklyPartnerReport({
          partnerId: t.item.partnerId,
          partnerName: t.item.partnerName,
          hybridId: t.item.hybridId || null,
          hybridName: t.item.hybridName,
          cropType: t.item.cropType,
          employeeId: checkerEmployeeId || t.item.picEmployeeId || null,
          checkerName,
          monthKey: activeInputMonthKey,
          weekKey: t.weekKey,
          inKg: t.inKg,
          pogKg: t.pogKg,
          visitDate,
          openingStock: t.item.openingKg,
          cropYear,
        });
        savedRowKeys.add(t.item.rowKey);
        savedCells += 1;
      }
      setWeeklyDrafts((prev) => {
        const next = { ...prev };
        savedRowKeys.forEach((k) => delete next[k]);
        return next;
      });
      setWeeklyFeedback({
        type: "success",
        text: `Keseluruhan ${savedRowKeys.size} ${
          inputFocusDimension === "partner" ? "hybrid" : "channel partner"
        } (${activeInputWeekKey.toUpperCase()} · ${activeInputMonthKey.toUpperCase()}) berhasil disimpan.`,
      });
    } catch (err: any) {
      setWeeklyFeedback({
        type: "error",
        text:
          err?.diagnosticMessage ||
          err?.message ||
          `Terjadi kesalahan saat menyimpan (${savedCells} baris tersimpan sebelumnya).`,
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

  const handleJumpToWeeklyEdit = (
    hybridName: string,
    weekKey: WeekKey,
    partnerRowKey?: string,
  ) => {
    const cleanTarget = cleanForMatch(hybridName);
    const catMatch = hybridCatalogLookup.byCleanName.get(cleanTarget);
    const sumMatch = partnerSummaryByKey.get(cleanTarget);
    const targetCropRaw = toStrictDivision(
      catMatch?.crop_type || sumMatch?.cropType || effectiveWeeklyCrop,
    );
    const targetCrop = allowedCrops.includes(targetCropRaw)
      ? targetCropRaw
      : allowedCrops[0];
    if (inputFocusDimension === "partner") {
      setSelectedWeeklyCrop(targetCrop);
      setHighlightedHybridKey(cleanTarget);
    } else {
      setSelectedTopHybridKey(cleanTarget);
      setSelectedChannelCategory("All");
      setHighlightedHybridKey(partnerRowKey || null);
    }
    setColumnFilters({});
    setSortConfig(null);
    onSelectWeekKey?.(weekKey);
    setHomeInputMode("weekly");
    setWeeklyFeedback(null);
    setClosingFeedback(null);
  };

  const handleJumpToLotEdit = (item: WeeklyMatrixRow) => {
    const targetHybridKey = cleanForMatch(item.hybridName);
    const curFiscalIdxMeta = FISCAL_MONTH_COLS.findIndex(
      (c) => c.key === activeInputMonthKey,
    );
    const lots = item.lotRows || [];
    const changedLot = lots.find((lr: any) => {
      const isDel =
        String(lr?.condition || "").trim().toLowerCase() === "habis";
      const currKg = isDel ? 0 : safeParseFloat(lr?.stock);
      let prevKg = 0;
      for (let i = curFiscalIdxMeta - 1; i >= 0; i--) {
        const mk = FISCAL_MONTH_COLS[i].key;
        if (lr?.[`has_${mk}`]) {
          prevKg = safeParseFloat(lr[mk]);
          break;
        }
      }
      return Math.abs(currKg - prevKg) > 0.001;
    });
    const targetLot = changedLot || lots[0] || null;

    setCollapsedClosingCardKeys((prev) => ({
      ...prev,
      [targetHybridKey]: false,
    }));
    setHomeInputMode("closing");
    setWeeklyFeedback(null);
    setClosingFeedback(null);

    if (targetLot) {
      setEditModal({
        isOpen: true,
        item: targetLot,
      });
    } else {
      if (item.partnerName) {
        setSelectedKiosk(item.partnerName);
      }
      setOpenAddLotCardKey(targetHybridKey);
      const matchedMaterial = filteredMaterialsList.find(
        (m) => cleanForMatch(m) === targetHybridKey,
      );
      if (matchedMaterial) {
        setManualHybrid(matchedMaterial);
        setManualHybridCustom("");
      } else {
        setManualHybrid("CUSTOM");
        setManualHybridCustom(item.hybridName);
      }
      const cardCrop = toStrictDivision(item.cropType);
      if (allowedCrops.includes(cardCrop)) {
        setManualCrop(cardCrop);
      }
      window.setTimeout(() => {
        inlineLotSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
        inlineLotInputRef.current?.focus();
      }, 80);
    }
  };

  const handleReconcileHybrid = async (summary: HybridSummaryRow) => {
    if (!onReconcileMonthEndPartnerHybrid) return;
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

    if (inputFocusDimension === "hybrid") {
      const targets =
        hybridModeClosingMeta.readyPartnerRowsByHybrid[summary.hybridKey] || [];
      const extraDirtyGroups =
        hybridModeClosingMeta.extraDirtyLotGroupsByHybrid[summary.hybridKey] || [];
      if (targets.length === 0) return;
      setReconcilingKey(summary.hybridKey);
      setClosingFeedback(null);
      try {
        for (let idx = 0; idx < targets.length; idx += 1) {
          const pr = targets[idx];
          const prDirty = (pr.lotRows || []).filter(
            (row) =>
              row?.isNew ||
              row?.isEdited ||
              String(row?.condition || "").trim().toLowerCase() === "habis",
          );
          await onReconcileMonthEndPartnerHybrid({
            partnerId: pr.partnerId,
            kioskName: pr.partnerName,
            checkerName: checkerName || "Sales",
            hybridId: resolvedHybridId,
            hybridName: summary.hybridName,
            monthKey: activeInputMonthKey,
            cropYear,
            partnerHybridLotRows: pr.lotRows || [],
            dirtyItemsForPartnerHybrid: prDirty,
            allowAggregateHybridMatch: true,
            extraDirtyLotGroups: idx === 0 ? extraDirtyGroups : undefined,
          });
        }
        setClosingFeedback({
          type: "success",
          text: `Closing ${summary.hybridName} (${activeInputMonthKey.toUpperCase()}) berhasil direkonsiliasi untuk ${targets.length} channel partner!`,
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
      return;
    }

    if (!selectedPartnerId) return;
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

  const renderAddLotSection = (embedded = false) => (
    <div>
      <div
        className={`${
          embedded ? "mb-3" : "mb-4 ml-1"
        } flex flex-wrap items-center justify-between gap-2`}
      >
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-semibold text-[#181a2c] tracking-tight">
            Tambah <span className="text-primary font-bold">LOT</span>{" "}
            {embedded ? (
              <span className="text-xs font-semibold text-[#635b6e]">
                · {selectedKiosk || "Belum ada Channel"}
              </span>
            ) : (
              "(Akhir Bulan)"
            )}
          </h2>
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-[#f4f2ff] border border-[#dce2ff] text-[10px] font-bold text-primary uppercase tracking-wider">
          {activeInputMonthKey.toUpperCase()} · {activeInputWeekKey.toUpperCase()} (
          {formatWeekRangeShort(activeWeekRange)}
          {activeWeekDays > 0 ? ` · ${activeWeekDays}hr` : ""})
        </span>
      </div>
      <div
        className={
          embedded
            ? "bg-white p-4 sm:p-5 rounded-[20px] border border-[#e6e7f7] shadow-[0_4px_18px_rgba(24,26,44,0.05)]"
            : "bg-white p-5 rounded-[24px] shadow-[0_12px_32px_rgba(21,75,226,0.15)] mb-6"
        }
      >
        <div className="space-y-4">
          {!embedded && (
            <div className="px-3.5 py-2.5 rounded-2xl bg-[#fbf8ff] border border-[#edecff] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="material-symbols-outlined text-[16px] text-primary shrink-0">
                  calendar_today
                </span>
                <span className="text-xs font-bold text-[#181a2c] truncate">
                  Minggu ke-{activeInputWeekKey.replace(/^w/i, "") || "1"} (
                  {activeInputWeekKey.toUpperCase()})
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
          )}

          {inputFocusDimension === "hybrid" && (
            <div className="space-y-1">
              <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                Channel Partner *
              </label>
              <div className="relative">
                <select
                  value={selectedKioskObj?.name || selectedKiosk || ""}
                  onChange={(e) => setSelectedKiosk(e.target.value)}
                  className="w-full h-11 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-4 pr-9 font-bold text-xs text-[#181a2c] outline-none focus:border-primary transition-all appearance-none cursor-pointer"
                >
                  {sortedMyKiosks.length === 0 ? (
                    <option value="">Belum ada Channel Partner</option>
                  ) : (
                    sortedMyKiosks.map((k, idx) => (
                      <option key={k.doc_id || k.id || idx} value={k.name}>
                        {k.name}
                        {k.category ? ` (${k.category})` : ""}
                      </option>
                    ))
                  )}
                </select>
                <span className="material-symbols-outlined text-[18px] text-[#8E94B7] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
                  expand_more
                </span>
              </div>
            </div>
          )}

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
                ref={embedded ? inlineLotInputRef : undefined}
                value={lotNo}
                onChange={(e) => setLotNo(e.target.value)}
                className="w-full h-14 bg-white border border-[#e6e7f7] shadow-[0_4px_16px_rgba(21,75,226,0.06)] rounded-full pl-14 pr-6 font-semibold text-xs outline-none focus:ring-1 focus:ring-primary/20 transition-all"
                placeholder="Batch / Lot No"
              />
            </div>
            <input
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="col-span-2 h-14 bg-white border border-[#e6e7f7] shadow-[0_4px_16px_rgba(21,75,226,0.06)] rounded-full px-6 font-semibold text-xs outline-none focus:ring-1 focus:ring-primary/20 transition-all"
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
                    LOT ini belum terdaftar. Hybrid &amp; komoditas otomatis
                    mengikuti kartu ini; lengkapi Tgl DR / Expired Date bila ada.
                  </p>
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
              !selectedKiosk ||
              (inputFocusDimension === "hybrid" && sortedMyKiosks.length === 0)
            }
            className={`w-full h-14 rounded-full font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-[0.98] ${
              !lotNo ||
              !qty ||
              isNaN(Number(qty)) ||
              Number(qty) < 0 ||
              !selectedKiosk ||
              (inputFocusDimension === "hybrid" && sortedMyKiosks.length === 0)
                ? "bg-[#e0e0fa] text-[#8E94B7] shadow-none cursor-not-allowed"
                : "bg-gradient-to-r from-emerald-500 to-[#00D2FF] text-white shadow-[0_8px_20px_rgba(16,185,129,0.2)] hover:opacity-95 cursor-pointer"
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">
              add_box
            </span>{" "}
            Tambah ke List
          </button>
        </div>
      </div>
    </div>
  );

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
          <div className="mb-3 flex items-center justify-between gap-2.5 ml-1">
            <h1 className="text-lg font-semibold text-[#181a2c] tracking-tight">
              {inputFocusDimension === "partner" ? (
                <>
                  Channel <span className="text-primary font-bold">Partner</span>
                </>
              ) : (
                <>
                  Master <span className="text-primary font-bold">Hybrid</span>
                </>
              )}
            </h1>
          </div>
          {/* Single-row unified switchers: Channel / Hybrids + Weekly / LOT */}
          <div className="grid grid-cols-2 gap-1.5 sm:gap-2.5 mb-3.5">
            <div
              role="group"
              aria-label="Mode tampilan input"
              className="bg-white p-1 sm:p-1.5 rounded-xl sm:rounded-2xl border border-[#e6e7f7] shadow-sm grid grid-cols-2 gap-1"
            >
              <button
                type="button"
                onClick={() => {
                  setInputFocusDimension("partner");
                  setIsDropdownOpen(false);
                  setSearchTerm("");
                }}
                className={`px-1 sm:px-2.5 py-2 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold flex items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer min-w-0 ${
                  inputFocusDimension === "partner"
                    ? "bg-primary text-white shadow-sm"
                    : "text-[#635b6e] hover:bg-[#f4f2ff]"
                }`}
              >
                <span className="material-symbols-outlined text-[12px] sm:text-[15px] shrink-0">
                  storefront
                </span>
                <span className="whitespace-nowrap">Channel</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setInputFocusDimension("hybrid");
                  setIsDropdownOpen(false);
                  setSearchTerm("");
                }}
                className={`px-1 sm:px-2.5 py-2 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold flex items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer min-w-0 ${
                  inputFocusDimension === "hybrid"
                    ? "bg-primary text-white shadow-sm"
                    : "text-[#635b6e] hover:bg-[#f4f2ff]"
                }`}
              >
                <span className="material-symbols-outlined text-[12px] sm:text-[15px] shrink-0">
                  eco
                </span>
                <span className="whitespace-nowrap">Hybrids</span>
              </button>
            </div>

            <div
              role="group"
              aria-label="Mode aktivitas mingguan dan LOT"
              className="bg-white p-1 sm:p-1.5 rounded-xl sm:rounded-2xl border border-[#e6e7f7] shadow-sm grid grid-cols-2 gap-1"
            >
              <button
                type="button"
                onClick={() => setHomeInputMode("weekly")}
                className={`px-1 sm:px-2.5 py-2 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold flex items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer min-w-0 ${
                  homeInputMode === "weekly"
                    ? "bg-primary text-white shadow-sm"
                    : "text-[#635b6e] hover:bg-[#f4f2ff]"
                }`}
              >
                <span className="material-symbols-outlined text-[12px] sm:text-[15px] shrink-0">
                  date_range
                </span>
                <span className="whitespace-nowrap">Weekly</span>
              </button>
              <button
                type="button"
                onClick={() => setHomeInputMode("closing")}
                className={`px-1 sm:px-2.5 py-2 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold flex items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer min-w-0 ${
                  homeInputMode === "closing"
                    ? "bg-primary text-white shadow-sm"
                    : "text-[#635b6e] hover:bg-[#f4f2ff]"
                }`}
              >
                <span className="material-symbols-outlined text-[12px] sm:text-[15px] shrink-0">
                  fact_check
                </span>
                <span className="whitespace-nowrap">LOT</span>
                {mismatchCount > 0 && (
                  <span
                    className={`px-1 sm:px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-mono tabular-nums leading-none shrink-0 ${
                      homeInputMode === "closing"
                        ? "bg-rose-500 text-white"
                        : "bg-rose-100 text-rose-700"
                    }`}
                  >
                    {mismatchCount}
                    <span className="hidden sm:inline"> Selisih</span>
                  </span>
                )}
                {mismatchCount === 0 && readyToReconcileCount > 0 && (
                  <span
                    className={`px-1 sm:px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-mono tabular-nums leading-none shrink-0 ${
                      homeInputMode === "closing"
                        ? "bg-emerald-500 text-white"
                        : "bg-emerald-100 text-emerald-700"
                    }`}
                  >
                    {readyToReconcileCount}
                    <span className="hidden sm:inline"> Siap</span>
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="relative mb-5" ref={dropdownRef}>
            <button
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className="flex items-center justify-between w-full px-6 py-4 bg-gradient-to-r from-primary to-cyan-400 text-white rounded-full shadow-[0_12px_32px_rgba(21,75,226,0.25)] hover:shadow-[0_16px_40px_rgba(21,75,226,0.35)] hover:scale-[1.01] active:scale-[0.99] transition-all relative z-30 cursor-pointer"
            >
              <span className="font-semibold text-sm truncate">
                {inputFocusDimension === "partner"
                  ? selectedKiosk
                  : `${effectiveWeeklyCrop} · ${hybridsForSelectedCrop.length} Hybrid`}
              </span>
              <span className="material-symbols-outlined text-white/80">
                unfold_more
              </span>
            </button>
            {isDropdownOpen && (
              <div className="absolute left-0 right-0 mt-2 bg-white/95 backdrop-blur-md shadow-[0_12px_32px_rgba(21,75,226,0.15)] z-[100] rounded-[24px] p-4 animate-in fade-in slide-in-from-top-4">
                <input
                  type="text"
                  placeholder={
                    inputFocusDimension === "partner"
                      ? "Search channel..."
                      : "Search crop..."
                  }
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full h-11 bg-white shadow-[0_4px_16px_rgba(21,75,226,0.06)] rounded-full px-5 text-xs font-semibold outline-none focus:ring-1 focus:ring-primary/20 mb-3"
                />
                <div className="max-h-[200px] overflow-y-auto custom-scrollbar space-y-1">
                  {inputFocusDimension === "partner" ? (
                    filteredKiosks.map((k, i) => (
                      <button
                        key={i}
                        onClick={() => {
                          setSelectedKiosk(k.name);
                          setIsDropdownOpen(false);
                          setSearchTerm("");
                        }}
                        className={`w-full text-left px-5 py-2.5 rounded-full font-semibold text-[11px] uppercase transition-all cursor-pointer ${
                          selectedKiosk === k.name
                            ? "bg-[#edecff] text-primary"
                            : "text-[#635b6e] hover:bg-[#fbf8ff]"
                        }`}
                      >
                        {k.name}
                      </button>
                    ))
                  ) : filteredTopCrops.length === 0 ? (
                    <div className="py-4 text-center text-xs text-[#8E94B7]">
                      Crop tidak ditemukan.
                    </div>
                  ) : (
                    filteredTopCrops.map((crop) => (
                      <button
                        key={crop}
                        onClick={() => {
                          setSelectedWeeklyCrop(crop);
                          setIsDropdownOpen(false);
                          setSearchTerm("");
                        }}
                        className={`w-full text-left px-5 py-2.5 rounded-full font-semibold text-[11px] uppercase transition-all flex items-center justify-between gap-2 cursor-pointer ${
                          effectiveWeeklyCrop === crop
                            ? "bg-[#edecff] text-primary"
                            : "text-[#635b6e] hover:bg-[#fbf8ff]"
                        }`}
                      >
                        <span className="truncate">{crop}</span>
                        <span className="text-[10px] font-bold text-[#8E94B7] shrink-0 normal-case">
                          {hybridCountByCrop[crop] || 0} Hybrid
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {homeInputMode === "weekly" ? (
            <div className="space-y-5">
              {/* Top Controls: Crops Selector (partner) or Hybrid + Channel Category Selector (hybrid) */}
              {(inputFocusDimension === "partner" ||
                hybridsForSelectedCrop.length > 0 ||
                hybridModeChannelCategoryMeta.categories.length > 0) && (
                <div className="bg-white p-4 rounded-[24px] shadow-[0_12px_32px_rgba(21,75,226,0.12)] border border-[#edecff]">
                  {inputFocusDimension === "partner" ? (
                    <div className="space-y-1.5">
                      <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                        Pilihan Crops
                      </label>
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
                  ) : (
                    <div className="space-y-3">
                      {hybridModeChannelCategoryMeta.categories.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                              Pilihan Category Channel
                            </label>
                            <span className="text-[10px] font-semibold text-[#635b6e]">
                              Kategori:{" "}
                              <strong className="text-[#181a2c]">
                                {effectiveChannelCategory === "All"
                                  ? "Semua Kategori"
                                  : effectiveChannelCategory}
                              </strong>
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedChannelCategory("All")}
                              className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                                effectiveChannelCategory === "All"
                                  ? "bg-primary border-primary text-white shadow-sm"
                                  : "bg-[#fbf8ff] border-[#e6e7f7] text-[#434655] hover:bg-[#f4f2ff]"
                              }`}
                            >
                              <span>Semua</span>
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                                  effectiveChannelCategory === "All"
                                    ? "bg-white/20 text-white"
                                    : "bg-white border border-[#e6e7f7] text-[#635b6e]"
                                }`}
                              >
                                {hybridModeAllPartnerRows.length}
                              </span>
                            </button>
                            {hybridModeChannelCategoryMeta.categories.map((cat) => {
                              const isSel = effectiveChannelCategory === cat;
                              const count = hybridModeChannelCategoryMeta.counts[cat] || 0;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => setSelectedChannelCategory(cat)}
                                  className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                                    isSel
                                      ? "bg-primary border-primary text-white shadow-sm"
                                      : "bg-[#fbf8ff] border-[#e6e7f7] text-[#434655] hover:bg-[#f4f2ff]"
                                  }`}
                                >
                                  <span>{cat}</span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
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
                      )}

                      <div
                        className={`space-y-1.5 ${
                          hybridModeChannelCategoryMeta.categories.length > 0
                            ? "pt-2.5 border-t border-[#eceefe]"
                            : ""
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                            Pilihan Hybrid ({effectiveWeeklyCrop})
                          </label>
                          {effectiveTopHybrid && (
                            <span className="text-[10px] font-semibold text-[#635b6e]">
                              Aktif:{" "}
                              <strong className="text-[#181a2c]">
                                {effectiveTopHybrid.hybridName}
                              </strong>
                            </span>
                          )}
                        </div>
                        {hybridsForSelectedCrop.length === 0 ? (
                          <div className="text-xs text-[#8E94B7] px-1">
                            Belum ada hybrid untuk komoditas {effectiveWeeklyCrop}.
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {hybridsForSelectedCrop.map((h) => {
                              const isSel = effectiveTopHybrid?.hybridKey === h.hybridKey;
                              return (
                                <button
                                  key={h.hybridKey}
                                  type="button"
                                  onClick={() => setSelectedTopHybridKey(h.hybridKey)}
                                  className={`py-1.5 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                                    isSel
                                      ? "bg-primary border-primary text-white shadow-sm"
                                      : "bg-[#fbf8ff] border-[#e6e7f7] text-[#434655] hover:bg-[#f4f2ff]"
                                  }`}
                                >
                                  {h.hybridName}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Table of ALL Hybrids (partner mode) or ALL Channel Partners (hybrid mode) */}
              <div
                className={`bg-white -mx-5 ${
                  isFullscreen ? "lg:-mx-6" : "lg:-mx-8"
                } rounded-[32px] border border-[#e6e7f7] shadow-[0_8px_28px_rgba(24,26,44,0.06)] overflow-hidden`}
              >
                {(activeColumnFilterCount > 0 ||
                  dirtyCropItems.length > 0 ||
                  weeklyFeedback) && (
                  <div className="px-4 py-3 border-b border-[#e6e7f7] bg-[#fbfcff] space-y-2.5">
                    {(activeColumnFilterCount > 0 || dirtyCropItems.length > 0) && (
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {activeColumnFilterCount > 0 && (
                          <button
                            type="button"
                            onClick={handleResetAllColumnFilters}
                            className="h-9 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px]">
                              filter_alt_off
                            </span>
                            <span>Reset Filter ({activeColumnFilterCount})</span>
                          </button>
                        )}
                        {dirtyCropItems.length > 0 && (
                          <button
                            type="button"
                            disabled={
                              isSavingAllWeekly ||
                              (inputFocusDimension === "partner" && !selectedPartnerId)
                            }
                            onClick={handleSaveAllDirtyWeekly}
                            className="h-9 px-4 rounded-xl bg-gradient-to-r from-primary to-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm hover:opacity-95 cursor-pointer disabled:opacity-50"
                          >
                            <span className="material-symbols-outlined text-[16px]">
                              {isSavingAllWeekly ? "sync" : "done_all"}
                            </span>
                            {isSavingAllWeekly
                              ? "Menyimpan..."
                              : `Simpan Semua (${dirtyCropItems.length})`}
                          </button>
                        )}
                      </div>
                    )}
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
                )}
                {activeTableRows.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#8E94B7]">
                    {inputFocusDimension === "partner"
                      ? `Belum ada daftar hybrid untuk komoditas ${effectiveWeeklyCrop} di katalog.`
                      : "Belum ada daftar channel partner untuk ditampilkan."}
                  </div>
                ) : (() => {
                  let footerOpening = 0;
                  let footerEndInv = 0;
                  const footerWeekTotals: Record<WeekKey, { in: number; pog: number }> = {
                    w1: { in: 0, pog: 0 },
                    w2: { in: 0, pog: 0 },
                    w3: { in: 0, pog: 0 },
                    w4: { in: 0, pog: 0 },
                  };

                  const rows = filteredComputedRows.map((comp) => {
                    const {
                      item,
                      dirty,
                      totalMonthInKg,
                      totalMonthPogKg,
                      totalMonthStockKg,
                      weekCells,
                    } = comp;
                    const wm = item.weeklyMonth;
                    const isSavingRow =
                      savingHybridKey === item.rowKey || (isSavingAllWeekly && dirty);
                    const rec = item.reconciliation;
                    const isHighlighted = highlightedHybridKey === item.rowKey;
                    const wasJustSaved = rowSavedFlashKey === item.rowKey && !dirty;

                    weekCells.forEach((wc) => {
                      footerWeekTotals[wc.wk].in = Number(
                        (footerWeekTotals[wc.wk].in + wc.inNum).toFixed(4),
                      );
                      footerWeekTotals[wc.wk].pog = Number(
                        (footerWeekTotals[wc.wk].pog + wc.pogNum).toFixed(4),
                      );
                    });

                    footerOpening = Number((footerOpening + item.openingKg).toFixed(4));
                    footerEndInv = Number((footerEndInv + totalMonthStockKg).toFixed(4));

                    const effectiveRecStatus =
                      inputFocusDimension === "hybrid" &&
                      selectedHybridMatched &&
                      rec?.status === "mismatch"
                        ? "open"
                        : rec?.status;

                    const rowBgClass = isHighlighted
                      ? "bg-amber-50"
                      : dirty
                        ? "bg-[#f6f8ff]"
                        : effectiveRecStatus === "mismatch"
                          ? "bg-rose-50/50"
                          : "bg-white hover:bg-[#fbfaff]";

                    const stickyBgClass = isHighlighted
                      ? "bg-amber-50"
                      : dirty
                        ? "bg-[#f6f8ff]"
                        : effectiveRecStatus === "mismatch"
                          ? "bg-rose-50"
                          : "bg-white";

                    return (
                      <tr
                        key={`${inputFocusDimension}-${item.cropType}-${item.rowKey}`}
                        ref={(el) => {
                          hybridCardRefs.current[item.rowKey] = el;
                        }}
                        className={`transition-colors ${rowBgClass}`}
                      >
                        <td
                          className={`sticky left-0 z-10 px-2.5 py-2 border-r border-[#e6e7f7] align-middle w-[125px] min-w-[118px] max-w-[132px] ${stickyBgClass}`}
                        >
                          <div className="flex flex-col gap-0.5 max-w-[112px]">
                            <span className="font-bold text-[11px] text-[#181a2c] leading-tight whitespace-normal break-words">
                              {item.label}
                            </span>
                            <div className="flex items-center gap-1 flex-wrap">
                              {dirty && (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                  Belum Disimpan
                                </span>
                              )}
                              {wasJustSaved && (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                  Tersimpan ✓
                                </span>
                              )}
                              {rec && effectiveRecStatus && effectiveRecStatus !== "unreported" && (
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                    effectiveRecStatus === "reconciled"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : effectiveRecStatus === "mismatch"
                                        ? "bg-rose-100 text-rose-800"
                                        : "bg-blue-100 text-blue-800"
                                  }`}
                                >
                                  {effectiveRecStatus === "reconciled"
                                    ? "Cocok"
                                    : effectiveRecStatus === "mismatch"
                                      ? `Selisih ${
                                          Math.abs(rec.selisihLotKg) > 0.001 &&
                                          rec.selisihLotKg > 0
                                            ? "+"
                                            : ""
                                        }${fmtKg(
                                          Math.abs(rec.selisihLotKg) <= 0.001
                                            ? 0
                                            : rec.selisihLotKg,
                                        )} Kg`
                                      : "Open"}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-xs text-[#434655] border-r border-[#e6e7f7] whitespace-nowrap align-middle">
                          {fmtKg(item.openingKg)} Kg
                        </td>

                        {weekCells.map((wc) => {
                          const isActiveWk = activeInputWeekKey === wc.wk;
                          return (
                            <React.Fragment key={`${item.rowKey}-${wc.wk}`}>
                              <td
                                className={`px-1 py-2 border-r border-[#eceefe] align-middle ${
                                  isActiveWk ? "bg-[#eef2ff]/45" : ""
                                }`}
                              >
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  aria-label={`${item.label} ${wc.wk.toUpperCase()} In`}
                                  value={wc.inStr}
                                  onChange={(e) =>
                                    handleUpdateWeeklyDraft(
                                      item.rowKey,
                                      wc.wk,
                                      wc.savedCell,
                                      "inStr",
                                      e.target.value,
                                    )
                                  }
                                  placeholder="0"
                                  className={`w-[62px] h-8 px-1.5 text-right font-mono tabular-nums text-xs font-bold rounded-lg border outline-none transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                                    wc.isInDirty
                                      ? "bg-amber-50 border-amber-400 text-[#154be2]"
                                      : "bg-white border-[#dce2ff] text-[#154be2] focus:border-primary"
                                  }`}
                                />
                              </td>
                              <td
                                className={`px-1 py-2 border-r border-[#e6e7f7] align-middle ${
                                  isActiveWk ? "bg-[#eef2ff]/45" : ""
                                }`}
                              >
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  aria-label={`${item.label} ${wc.wk.toUpperCase()} POG`}
                                  value={wc.pogStr}
                                  onChange={(e) =>
                                    handleUpdateWeeklyDraft(
                                      item.rowKey,
                                      wc.wk,
                                      wc.savedCell,
                                      "pogStr",
                                      e.target.value,
                                    )
                                  }
                                  placeholder="0"
                                  className={`w-[62px] h-8 px-1.5 text-right font-mono tabular-nums text-xs font-bold rounded-lg border outline-none transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                                    wc.isPogDirty
                                      ? "bg-amber-50 border-amber-400 text-emerald-700"
                                      : "bg-white border-emerald-200 text-emerald-700 focus:border-emerald-500"
                                  }`}
                                />
                              </td>
                            </React.Fragment>
                          );
                        })}

                        <td className="px-3 py-2.5 text-right font-mono tabular-nums border-r border-[#e6e7f7] whitespace-nowrap align-middle">
                          <div className="font-extrabold text-xs text-[#181a2c]">
                            {fmtKg(totalMonthStockKg)} Kg
                          </div>
                          <div className="text-[9.5px] font-semibold mt-0.5">
                            <span className="text-[#154be2]">+{fmtKg(totalMonthInKg)}</span>
                            {" / "}
                            <span className="text-emerald-700">-{fmtKg(totalMonthPogKg)}</span>
                          </div>
                        </td>

                        <td className="px-2.5 py-2 text-center whitespace-nowrap align-middle">
                          {isSavingRow ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-[#eef2ff] text-primary border border-[#dce2ff]">
                              <span className="material-symbols-outlined text-[13px] animate-spin">
                                sync
                              </span>
                              Menyimpan...
                            </span>
                          ) : dirty ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                              Belum Disimpan
                            </span>
                          ) : wasJustSaved ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                              Tersimpan ✓
                            </span>
                          ) : rec && effectiveRecStatus && effectiveRecStatus !== "unreported" ? (
                            <span
                              role={effectiveRecStatus === "mismatch" ? "button" : undefined}
                              tabIndex={effectiveRecStatus === "mismatch" ? 0 : undefined}
                              onClick={
                                effectiveRecStatus === "mismatch"
                                  ? () => handleJumpToLotEdit(item)
                                  : undefined
                              }
                              onKeyDown={
                                effectiveRecStatus === "mismatch"
                                  ? (e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        handleJumpToLotEdit(item);
                                      }
                                    }
                                  : undefined
                              }
                              title={
                                effectiveRecStatus === "mismatch"
                                  ? "Buka halaman LOT & Edit Qty"
                                  : undefined
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-bold border ${
                                effectiveRecStatus === "reconciled"
                                  ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                  : effectiveRecStatus === "mismatch"
                                    ? "bg-rose-100 text-rose-800 border-rose-200 hover:bg-rose-200 hover:border-rose-300 cursor-pointer transition-colors"
                                    : "bg-blue-100 text-blue-800 border-blue-200"
                              }`}
                            >
                              {effectiveRecStatus === "reconciled"
                                ? "Cocok"
                                : effectiveRecStatus === "mismatch"
                                  ? `Selisih ${
                                      Math.abs(rec.selisihLotKg) > 0.001 &&
                                      rec.selisihLotKg > 0
                                        ? "+"
                                        : ""
                                    }${fmtKg(
                                      Math.abs(rec.selisihLotKg) <= 0.001
                                        ? 0
                                        : rec.selisihLotKg,
                                    )} Kg`
                                  : "Open"}
                            </span>
                          ) : wm ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Sudah Diisi
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                              Belum Diisi
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  });

                  return (
                  <div className="overflow-x-auto max-h-[460px] overflow-y-auto custom-scrollbar">
                    <table className="w-full border-collapse text-left min-w-[960px]">
                      <thead className="sticky top-0 z-30">
                        <tr className="bg-[#f8f9ff] border-b border-[#e6e7f7] text-[10px] font-bold uppercase tracking-wider text-[#635b6e]">
                          {(() => {
                            const labelFiltered = "label" in columnFilters;
                            const labelSorted = sortConfig?.key === "label";
                            const labelInfo = getSelectedSetForColumn("label");
                            return (
                              <th
                                rowSpan={2}
                                className="sticky left-0 z-20 bg-[#f8f9ff] px-2.5 py-2 text-left border-r border-[#e6e7f7] w-[125px] min-w-[118px] max-w-[132px] align-middle"
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span>
                                    {inputFocusDimension === "partner"
                                      ? "Hybrid"
                                      : "Channel Partner"}
                                  </span>
                                  {labelFiltered && (
                                    <button
                                      type="button"
                                      onClick={() => handleSelectAllForColumn("label")}
                                      className="text-[9px] font-bold text-primary hover:underline cursor-pointer normal-case"
                                      title="Reset filter kolom"
                                    >
                                      Reset
                                    </button>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  data-col-filter-trigger="label"
                                  aria-label={
                                    inputFocusDimension === "partner"
                                      ? "Filter Hybrid"
                                      : "Filter Channel Partner"
                                  }
                                  aria-expanded={activeFilterCol === "label"}
                                  onClick={(e) =>
                                    openOrToggleColumnFilter("label", e.currentTarget)
                                  }
                                  className={`w-full max-w-[112px] h-6 mt-1 px-1.5 rounded-md border text-[10px] font-semibold normal-case tracking-normal flex items-center justify-between gap-1 cursor-pointer transition-colors ${
                                    labelFiltered || labelSorted
                                      ? "bg-[#eef2ff] border-primary text-primary"
                                      : "bg-white border-[#dce2ff] text-[#181a2c] hover:border-primary"
                                  }`}
                                >
                                  <span className="truncate">
                                    {labelFiltered
                                      ? `${labelInfo.selectedSet.size} / ${labelInfo.allTokens.length}`
                                      : `Semua (${labelInfo.allTokens.length})`}
                                  </span>
                                  <span className="material-symbols-outlined text-[13px] shrink-0">
                                    {activeFilterCol === "label"
                                      ? "expand_less"
                                      : "expand_more"}
                                  </span>
                                </button>
                              </th>
                            );
                          })()}


                          {(() => {
                            const openFiltered = "opening" in columnFilters;
                            const openSorted = sortConfig?.key === "opening";
                            const openInfo = getSelectedSetForColumn("opening");
                            return (
                              <th
                                rowSpan={2}
                                className="px-2.5 py-2 text-right border-r border-[#e6e7f7] whitespace-nowrap align-middle"
                              >
                                <div className="flex flex-col items-end gap-1">
                                  <span>Opening Inv</span>
                                  <button
                                    type="button"
                                    data-col-filter-trigger="opening"
                                    aria-label="Filter Opening Inv"
                                    aria-expanded={activeFilterCol === "opening"}
                                    onClick={(e) =>
                                      openOrToggleColumnFilter("opening", e.currentTarget)
                                    }
                                    className={`h-6 px-1.5 rounded-md border text-[10px] font-semibold normal-case tracking-normal inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                      openFiltered || openSorted
                                        ? "bg-[#eef2ff] border-primary text-primary"
                                        : "bg-white border-[#dce2ff] text-[#434655] hover:border-primary"
                                    }`}
                                  >
                                    <span className="material-symbols-outlined text-[11px]">
                                      filter_alt
                                    </span>
                                    <span>
                                      {openFiltered
                                        ? `${openInfo.selectedSet.size}/${openInfo.allTokens.length}`
                                        : "Semua"}
                                    </span>
                                    <span className="material-symbols-outlined text-[12px]">
                                      {activeFilterCol === "opening"
                                        ? "expand_less"
                                        : "expand_more"}
                                    </span>
                                  </button>
                                </div>
                              </th>
                            );
                          })()}

                          {WEEK_KEYS.map((wk) => {
                            const isActiveWk = activeInputWeekKey === wk;
                            return (
                              <th
                                key={wk}
                                colSpan={2}
                                className={`px-2 py-1.5 text-center border-r border-[#e6e7f7] whitespace-nowrap ${
                                  isActiveWk ? "bg-[#eef2ff] text-primary" : ""
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => onSelectWeekKey?.(wk)}
                                  className="inline-flex items-center gap-1 font-bold uppercase cursor-pointer hover:text-primary"
                                >
                                  <span>{wk.toUpperCase()}</span>
                                  {isActiveWk && (
                                    <span className="size-1.5 rounded-full bg-primary" />
                                  )}
                                </button>
                              </th>
                            );
                          })}

                          {(() => {
                            const endFiltered = "end_inv" in columnFilters;
                            const endSorted = sortConfig?.key === "end_inv";
                            const endInfo = getSelectedSetForColumn("end_inv");
                            return (
                              <th
                                rowSpan={2}
                                className="px-2.5 py-2 text-right border-r border-[#e6e7f7] whitespace-nowrap align-middle"
                              >
                                <div className="flex flex-col items-end gap-1">
                                  <span>End Inv</span>
                                  <button
                                    type="button"
                                    data-col-filter-trigger="end_inv"
                                    aria-label="Filter End Inv"
                                    aria-expanded={activeFilterCol === "end_inv"}
                                    onClick={(e) =>
                                      openOrToggleColumnFilter("end_inv", e.currentTarget)
                                    }
                                    className={`h-6 px-1.5 rounded-md border text-[10px] font-semibold normal-case tracking-normal inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                      endFiltered || endSorted
                                        ? "bg-[#eef2ff] border-primary text-primary"
                                        : "bg-white border-[#dce2ff] text-[#434655] hover:border-primary"
                                    }`}
                                  >
                                    <span className="material-symbols-outlined text-[11px]">
                                      filter_alt
                                    </span>
                                    <span>
                                      {endFiltered
                                        ? `${endInfo.selectedSet.size}/${endInfo.allTokens.length}`
                                        : "Semua"}
                                    </span>
                                    <span className="material-symbols-outlined text-[12px]">
                                      {activeFilterCol === "end_inv"
                                        ? "expand_less"
                                        : "expand_more"}
                                    </span>
                                  </button>
                                </div>
                              </th>
                            );
                          })()}

                          {(() => {
                            const aksiFiltered = "aksi" in columnFilters;
                            const aksiSorted = sortConfig?.key === "aksi";
                            const aksiInfo = getSelectedSetForColumn("aksi");
                            return (
                              <th
                                rowSpan={2}
                                className="px-2.5 py-2 text-center whitespace-nowrap align-middle"
                              >
                                <div className="flex flex-col items-center gap-1">
                                  <span>Aksi</span>
                                  <button
                                    type="button"
                                    data-col-filter-trigger="aksi"
                                    aria-label="Filter Status Aksi"
                                    aria-expanded={activeFilterCol === "aksi"}
                                    onClick={(e) =>
                                      openOrToggleColumnFilter("aksi", e.currentTarget)
                                    }
                                    className={`h-6 px-1.5 rounded-md border text-[10px] font-semibold normal-case tracking-normal inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                      aksiFiltered || aksiSorted
                                        ? "bg-[#eef2ff] border-primary text-primary"
                                        : "bg-white border-[#dce2ff] text-[#434655] hover:border-primary"
                                    }`}
                                  >
                                    <span className="material-symbols-outlined text-[11px]">
                                      filter_alt
                                    </span>
                                    <span>
                                      {aksiFiltered
                                        ? `${aksiInfo.selectedSet.size}/${aksiInfo.allTokens.length}`
                                        : "Semua"}
                                    </span>
                                    <span className="material-symbols-outlined text-[12px]">
                                      {activeFilterCol === "aksi"
                                        ? "expand_less"
                                        : "expand_more"}
                                    </span>
                                  </button>
                                </div>
                              </th>
                            );
                          })()}
                        </tr>
                        <tr className="bg-[#f8f9ff] border-b border-[#e6e7f7] text-[9.5px] font-bold uppercase tracking-wider">
                          {WEEK_KEYS.map((wk) => {
                            const isActiveWk = activeInputWeekKey === wk;
                            const inColKey = `${wk}_in` as ColumnFilterKey;
                            const pogColKey = `${wk}_pog` as ColumnFilterKey;
                            const inFiltered = inColKey in columnFilters;
                            const pogFiltered = pogColKey in columnFilters;
                            const inSorted = sortConfig?.key === inColKey;
                            const pogSorted = sortConfig?.key === pogColKey;
                            const inInfo = getSelectedSetForColumn(inColKey);
                            const pogInfo = getSelectedSetForColumn(pogColKey);
                            return (
                              <React.Fragment key={`${wk}-sub`}>
                                <th
                                  className={`px-1 py-1 text-center text-[#154be2] border-r border-[#eceefe] ${
                                    isActiveWk ? "bg-[#eef2ff]" : ""
                                  }`}
                                >
                                  <div className="flex flex-col items-center gap-0.5">
                                    <span>In</span>
                                    <button
                                      type="button"
                                      data-col-filter-trigger={inColKey}
                                      aria-label={`Filter ${wk.toUpperCase()} In`}
                                      aria-expanded={activeFilterCol === inColKey}
                                      onClick={(e) =>
                                        openOrToggleColumnFilter(inColKey, e.currentTarget)
                                      }
                                      className={`w-[58px] h-5 px-1 rounded border text-[9px] font-semibold normal-case tracking-normal flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                                        inFiltered || inSorted
                                          ? "bg-[#eef2ff] border-primary text-primary"
                                          : "bg-white border-[#dce2ff] text-[#434655] hover:border-primary"
                                      }`}
                                    >
                                      <span className="material-symbols-outlined text-[12px] shrink-0">
                                        {activeFilterCol === inColKey
                                          ? "expand_less"
                                          : "expand_more"}
                                      </span>
                                      <span className="truncate">
                                        {inFiltered
                                          ? `${inInfo.selectedSet.size}`
                                          : "All"}
                                      </span>
                                    </button>
                                  </div>
                                </th>
                                <th
                                  className={`px-1 py-1 text-center text-emerald-700 border-r border-[#e6e7f7] ${
                                    isActiveWk ? "bg-[#eef2ff]" : ""
                                  }`}
                                >
                                  <div className="flex flex-col items-center gap-0.5">
                                    <span>POG</span>
                                    <button
                                      type="button"
                                      data-col-filter-trigger={pogColKey}
                                      aria-label={`Filter ${wk.toUpperCase()} POG`}
                                      aria-expanded={activeFilterCol === pogColKey}
                                      onClick={(e) =>
                                        openOrToggleColumnFilter(pogColKey, e.currentTarget)
                                      }
                                      className={`w-[58px] h-5 px-1 rounded border text-[9px] font-semibold normal-case tracking-normal flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                                        pogFiltered || pogSorted
                                          ? "bg-emerald-50 border-emerald-500 text-emerald-700"
                                          : "bg-white border-[#dce2ff] text-[#434655] hover:border-emerald-500"
                                      }`}
                                    >
                                      <span className="material-symbols-outlined text-[12px] shrink-0">
                                        {activeFilterCol === pogColKey
                                          ? "expand_less"
                                          : "expand_more"}
                                      </span>
                                      <span className="truncate">
                                        {pogFiltered
                                          ? `${pogInfo.selectedSet.size}`
                                          : "All"}
                                      </span>
                                    </button>
                                  </div>
                                </th>
                              </React.Fragment>
                            );
                          })}
                        </tr>
                        {filteredComputedRows.length > 0 && (
                          <tr className="bg-[#eef2ff] border-b-2 border-[#dce2ff] font-bold text-xs">
                            <td className="sticky left-0 z-20 bg-[#eef2ff] px-2.5 py-2 text-[#181a2c] border-r border-[#e6e7f7] w-[125px] min-w-[118px] max-w-[132px] whitespace-normal leading-tight">
                              Total ({filteredComputedRows.length})
                            </td>
                            <td className="bg-[#eef2ff] px-3 py-2.5 text-right font-mono tabular-nums text-[#434655] border-r border-[#e6e7f7] whitespace-nowrap">
                              {fmtKg(footerOpening)} Kg
                            </td>
                            {WEEK_KEYS.map((wk) => (
                              <React.Fragment key={`total-${wk}`}>
                                <td className="bg-[#eef2ff] px-2 py-2.5 text-right font-mono tabular-nums text-[#154be2] border-r border-[#eceefe] whitespace-nowrap">
                                  +{fmtKg(footerWeekTotals[wk].in)}
                                </td>
                                <td className="bg-[#eef2ff] px-2 py-2.5 text-right font-mono tabular-nums text-emerald-700 border-r border-[#e6e7f7] whitespace-nowrap">
                                  -{fmtKg(footerWeekTotals[wk].pog)}
                                </td>
                              </React.Fragment>
                            ))}
                            <td className="bg-[#eef2ff] px-3 py-2.5 text-right font-mono tabular-nums text-[#181a2c] border-r border-[#e6e7f7] whitespace-nowrap">
                              {fmtKg(footerEndInv)} Kg
                            </td>
                            <td className="bg-[#eef2ff] px-2.5 py-2 text-center whitespace-nowrap align-middle">
                              <button
                                type="button"
                                disabled={
                                  isSavingAllWeekly ||
                                  savingHybridKey !== null ||
                                  (inputFocusDimension === "partner" && !selectedPartnerId) ||
                                  filteredComputedRows.every((r) => !r.item.partnerId)
                                }
                                onClick={() =>
                                  handleSaveAllTableWeekly(
                                    filteredComputedRows.map((r) => r.item),
                                  )
                                }
                                title={
                                  dirtyCropItems.length > 0
                                    ? `Simpan semua ${dirtyCropItems.length} perubahan`
                                    : `Simpan keseluruhan ${filteredComputedRows.length} baris (${activeInputWeekKey.toUpperCase()})`
                                }
                                className={`h-8 px-2.5 rounded-lg font-bold text-[11px] inline-flex items-center justify-center gap-1 transition-all cursor-pointer ${
                                  dirtyCropItems.length > 0
                                    ? "bg-primary text-white shadow-sm hover:bg-primary/90"
                                    : "bg-emerald-600 text-white shadow-sm hover:bg-emerald-700"
                                } disabled:opacity-50 disabled:cursor-not-allowed`}
                              >
                                <span className="material-symbols-outlined text-[13px]">
                                  {isSavingAllWeekly ? "sync" : "done_all"}
                                </span>
                                <span>
                                  {isSavingAllWeekly
                                    ? "..."
                                    : dirtyCropItems.length > 0
                                      ? `Simpan (${dirtyCropItems.length})`
                                      : "Simpan Semua"}
                                </span>
                              </button>
                            </td>
                          </tr>
                        )}
                      </thead>
                      <tbody className="divide-y divide-[#eceefe]">
                        {filteredComputedRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={13}
                              className="px-6 py-8 text-center text-xs text-[#8E94B7]"
                            >
                              <div className="flex flex-col items-center gap-2">
                                <span>
                                  Tidak ada baris yang cocok dengan filter / pencarian saat ini.
                                </span>
                                <div className="flex items-center gap-2">
                                  {activeColumnFilterCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={handleResetAllColumnFilters}
                                      className="px-3 py-1.5 rounded-lg bg-[#f4f2ff] text-primary font-bold text-[11px] hover:bg-[#e7e4ff] cursor-pointer"
                                    >
                                      Reset Semua Filter
                                    </button>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        ) : (
                          rows
                        )}
                      </tbody>
                    </table>
                  </div>
                  );
                })()}

              </div>

              {activeFilterCol &&
                typeof document !== "undefined" &&
                createPortal(
                  (() => {
                    const colInfo = getSelectedSetForColumn(activeFilterCol);
                    const isNumericCol =
                      activeFilterCol !== "label" && activeFilterCol !== "aksi";
                    const colTitleMap: Record<ColumnFilterKey, string> = {
                      label:
                        inputFocusDimension === "partner"
                          ? "Filter Hybrid"
                          : "Filter Channel Partner",
                      opening: "Filter Opening Inv",
                      w1_in: "Filter W1 In",
                      w1_pog: "Filter W1 POG",
                      w2_in: "Filter W2 In",
                      w2_pog: "Filter W2 POG",
                      w3_in: "Filter W3 In",
                      w3_pog: "Filter W3 POG",
                      w4_in: "Filter W4 In",
                      w4_pog: "Filter W4 POG",
                      end_inv: "Filter End Inv",
                      aksi: "Filter Status Aksi",
                    };
                    const isAscActive =
                      sortConfig?.key === activeFilterCol && sortConfig.dir === "asc";
                    const isDescActive =
                      sortConfig?.key === activeFilterCol && sortConfig.dir === "desc";

                    return (
                      <div
                        ref={hybridFilterMenuRef}
                        style={{
                          top: `${hybridFilterPos.top}px`,
                          left: `${hybridFilterPos.left}px`,
                        }}
                        className="fixed z-[140] w-[256px] bg-white rounded-2xl border border-[#dce2ff] shadow-[0_16px_40px_rgba(24,26,44,0.18)] p-2.5 space-y-2 animate-in fade-in zoom-in-95 duration-150"
                      >
                        <div className="flex items-center justify-between px-0.5">
                          <span className="text-[11px] font-bold text-[#181a2c]">
                            {colTitleMap[activeFilterCol]}
                          </span>
                          {(activeFilterCol in columnFilters ||
                            sortConfig?.key === activeFilterCol) && (
                            <button
                              type="button"
                              onClick={() => {
                                handleSelectAllForColumn(activeFilterCol);
                                if (sortConfig?.key === activeFilterCol) {
                                  setSortConfig(null);
                                }
                              }}
                              className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                            >
                              Reset
                            </button>
                          )}
                        </div>

                        {/* Quick Sort */}
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setSortConfig(
                                isAscActive
                                  ? null
                                  : { key: activeFilterCol, dir: "asc" },
                              )
                            }
                            className={`h-7 rounded-lg text-[10px] font-bold transition-colors cursor-pointer border flex items-center justify-center gap-1 ${
                              isAscActive
                                ? "bg-primary text-white border-primary"
                                : "bg-[#fbf8ff] text-[#434655] border-[#e6e7f7] hover:border-primary"
                            }`}
                          >
                            <span className="material-symbols-outlined text-[13px]">
                              arrow_upward
                            </span>
                            <span>{isNumericCol ? "Terkecil" : "A → Z"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSortConfig(
                                isDescActive
                                  ? null
                                  : { key: activeFilterCol, dir: "desc" },
                              )
                            }
                            className={`h-7 rounded-lg text-[10px] font-bold transition-colors cursor-pointer border flex items-center justify-center gap-1 ${
                              isDescActive
                                ? "bg-primary text-white border-primary"
                                : "bg-[#fbf8ff] text-[#434655] border-[#e6e7f7] hover:border-primary"
                            }`}
                          >
                            <span className="material-symbols-outlined text-[13px]">
                              arrow_downward
                            </span>
                            <span>{isNumericCol ? "Terbesar" : "Z → A"}</span>
                          </button>
                        </div>

                        {/* Quick Numeric Presets */}
                        {isNumericCol && (
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handlePresetNumericColumn(
                                  activeFilterCol as Exclude<
                                    ColumnFilterKey,
                                    "label" | "aksi"
                                  >,
                                  "gt_zero",
                                )
                              }
                              className="h-6 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                            >
                              {"> 0 (Ada Nilai)"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handlePresetNumericColumn(
                                  activeFilterCol as Exclude<
                                    ColumnFilterKey,
                                    "label" | "aksi"
                                  >,
                                  "eq_zero",
                                )
                              }
                              className="h-6 rounded-lg text-[10px] font-bold bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100 cursor-pointer"
                            >
                              {"= 0 (Kosong)"}
                            </button>
                          </div>
                        )}

                        <div className="relative">
                          <span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8E94B7] text-[15px]">
                            search
                          </span>
                          <input
                            type="text"
                            value={hybridFilterQuery}
                            onChange={(e) => setHybridFilterQuery(e.target.value)}
                            placeholder={
                              activeFilterCol === "label"
                                ? inputFocusDimension === "partner"
                                  ? "Cari hybrid..."
                                  : "Cari channel partner..."
                                : isNumericCol
                                  ? "Cari angka (Kg)..."
                                  : "Cari status..."
                            }
                            className="w-full h-8 bg-[#fbf8ff] border border-[#e6e7f7] rounded-lg pl-8 pr-2.5 text-[11px] font-semibold text-[#181a2c] outline-none focus:border-primary"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSelectAllForColumn(activeFilterCol)}
                            className={`h-7 rounded-lg text-[10px] font-bold transition-colors cursor-pointer border ${
                              colInfo.isAllSelected
                                ? "bg-primary text-white border-primary"
                                : "bg-[#f4f2ff] text-primary border-[#dce2ff] hover:bg-[#e7e4ff]"
                            }`}
                          >
                            Pilih Semua
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUnselectAllForColumn(activeFilterCol)}
                            className={`h-7 rounded-lg text-[10px] font-bold transition-colors cursor-pointer border ${
                              colInfo.selectedSet.size === 0
                                ? "bg-rose-600 text-white border-rose-600"
                                : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                            }`}
                          >
                            Unselect All
                          </button>
                        </div>

                        <div className="max-h-[180px] overflow-y-auto custom-scrollbar divide-y divide-[#f3f4fb]">
                          {activeFilterOptions
                            .filter(
                              (opt) =>
                                !hybridFilterQuery.trim() ||
                                opt.label
                                  .toLowerCase()
                                  .includes(hybridFilterQuery.trim().toLowerCase()),
                            )
                            .map((opt) => {
                              const checked = colInfo.selectedSet.has(opt.token);
                              return (
                                <label
                                  key={opt.token}
                                  className="flex items-center justify-between gap-2 px-1.5 py-1.5 hover:bg-[#f8f9ff] rounded-lg cursor-pointer select-none"
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        handleToggleColumnToken(
                                          activeFilterCol,
                                          opt.token,
                                        )
                                      }
                                      className="size-3.5 rounded accent-primary cursor-pointer shrink-0"
                                    />
                                    <span className="text-[11px] font-semibold text-[#181a2c] leading-tight break-words">
                                      {opt.label}
                                    </span>
                                  </span>
                                  {activeFilterCol !== "label" && (
                                    <span className="text-[10px] font-mono text-[#8E94B7] shrink-0">
                                      ({opt.count})
                                    </span>
                                  )}
                                </label>
                              );
                            })}
                        </div>

                        <div className="pt-1.5 border-t border-[#eceefe] flex items-center justify-between">
                          <span className="text-[10px] font-semibold text-[#635b6e]">
                            {colInfo.selectedSet.size} / {colInfo.allTokens.length} dipilih
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveFilterCol(null)}
                            className="px-2.5 py-1 rounded-lg bg-[#f4f2ff] hover:bg-[#e7e4ff] text-primary text-[10px] font-bold cursor-pointer"
                          >
                            Tutup
                          </button>
                        </div>
                      </div>
                    );
                  })(),
                  document.body,
                )}

              {/* Bottom Batch Save Button (if multiple rows edited) */}
              {dirtyCropItems.length > 1 && (
                <button
                  type="button"
                  disabled={
                    isSavingAllWeekly ||
                    (inputFocusDimension === "partner" && !selectedPartnerId)
                  }
                  onClick={handleSaveAllDirtyWeekly}
                  className="w-full h-12 rounded-full bg-gradient-to-r from-primary to-cyan-500 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(21,75,226,0.22)] hover:opacity-95 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {isSavingAllWeekly ? "sync" : "done_all"}
                  </span>
                  {isSavingAllWeekly
                    ? "Menyimpan Semua..."
                    : `Simpan Semua Perubahan (${dirtyCropItems.length} ${
                        inputFocusDimension === "partner" ? "Hybrid" : "Channel Partner"
                      })`}
                </button>
              )}

              {/* Optional Collapsible Custom Hybrid Entry (partner mode only) */}
              {inputFocusDimension === "partner" && (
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
              )}
            </div>
          ) : (
            <div
              className={`bg-white p-4 sm:p-5 -mx-5 ${
                isFullscreen ? "lg:-mx-6" : "lg:-mx-8"
              } rounded-[32px] shadow-[0_12px_32px_rgba(21,75,226,0.12)] border border-[#edecff] mb-6 space-y-3.5`}
            >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#181a2c]">
                      Rekonsiliasi Akhir Bulan{" "}
                      <span className="text-primary">({activeInputMonthKey.toUpperCase()})</span>
                    </h2>
                    <p className="text-[11px] text-[#635b6e] mt-0.5">
                      Total <strong className="text-[#181a2c]">Stok Akhir Mingguan (W1–W4)</strong> harus sama persis dengan <strong className="text-[#181a2c]">Total LOT</strong> (selisih = 0 Kg). Jika ada selisih, sesuaikan manual di W4 atau Qty per Lot.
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

                {displayedClosingSummaries.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#8E94B7]">
                    {inputFocusDimension === "hybrid"
                      ? `Belum ada hybrid untuk komoditas ${effectiveWeeklyCrop}.`
                      : "Belum ada laporan mingguan atau lot untuk direkonsiliasi di mitra ini."}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {displayedClosingSummaries.map((summary) => {
                      const rec = summary.reconciliation;
                      const isReconcilingThis = reconcilingKey === summary.hybridKey;
                      const resolvedHybId =
                        summary.hybridId ||
                        hybridCatalogLookup.byCleanName.get(summary.hybridKey)?.doc_id;
                      const hybridReadyRows =
                        hybridModeClosingMeta.readyPartnerRowsByHybrid[
                          summary.hybridKey
                        ] || [];
                      const canFinalize =
                        inputFocusDimension === "hybrid"
                          ? hybridReadyRows.length > 0 && Boolean(resolvedHybId)
                          : rec.hasWeeklyReport &&
                            rec.isMatched &&
                            rec.status !== "reconciled" &&
                            Boolean(selectedPartnerId) &&
                            Boolean(resolvedHybId);
                      const isCardCollapsed =
                        collapsedClosingCardKeys[summary.hybridKey] !== false;
                      const handleToggleCardCollapse = () => {
                        setCollapsedClosingCardKeys((prev) => {
                          const currentlyCollapsed = prev[summary.hybridKey] !== false;
                          return {
                            ...prev,
                            [summary.hybridKey]: !currentlyCollapsed,
                          };
                        });
                      };
                      return (
                        <div
                          key={summary.hybridKey}
                          onClick={(e) => {
                            const target = e.target as HTMLElement | null;
                            if (
                              target?.closest(
                                'button, a, input, select, textarea, label, [role="button"]',
                              )
                            ) {
                              return;
                            }
                            handleToggleCardCollapse();
                          }}
                          className={`@container rounded-2xl border p-3.5 sm:p-4 transition-all duration-200 ${
                            isCardCollapsed ? "cursor-pointer hover:shadow-sm" : ""
                          } ${
                            rec.status === "mismatch"
                              ? "bg-rose-50/50 border-rose-200"
                              : rec.status === "reconciled"
                                ? "bg-emerald-50/40 border-emerald-200"
                                : "bg-[#fbfaff] border-[#e6e7f7]"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
                            <div className="min-w-0 flex-1">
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
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase whitespace-nowrap ${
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
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleCardCollapse();
                                }}
                                aria-expanded={!isCardCollapsed}
                                aria-label={
                                  isCardCollapsed
                                    ? `Tampilkan detail ${summary.hybridName}`
                                    : `Sembunyikan detail ${summary.hybridName}`
                                }
                                title={isCardCollapsed ? "Expand" : "Collapse"}
                                className="size-7 rounded-lg bg-white border border-[#dce2ff] hover:bg-[#f4f2ff] text-[#434655] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                              >
                                <span
                                  className={`material-symbols-outlined text-[18px] leading-none transition-transform duration-300 ${
                                    isCardCollapsed ? "" : "rotate-180"
                                  }`}
                                >
                                  keyboard_arrow_down
                                </span>
                              </button>
                            </div>
                          </div>

                          <div
                            className={`grid -mx-1 transition-[grid-template-rows,opacity] duration-300 ease-out ${
                              isCardCollapsed
                                ? "grid-rows-[0fr] opacity-0 invisible pointer-events-none"
                                : "grid-rows-[1fr] opacity-100 visible"
                            }`}
                            aria-hidden={isCardCollapsed}
                          >
                            <div className="overflow-hidden min-h-0">
                              <div className="pt-3 px-1 pb-0.5 space-y-3">
                              <div className="bg-white rounded-xl p-3 border border-[#eceefe] text-xs flex flex-col divide-y divide-[#f2f3fc] @[460px]:grid @[460px]:grid-cols-3 @[460px]:gap-3 @[460px]:divide-y-0">
                            <div className="flex items-center justify-between gap-2 pb-2 @[460px]:block @[460px]:pb-0">
                              <span className="text-[10px] font-bold text-[#8E94B7] uppercase whitespace-nowrap">
                                Weekly Inv
                              </span>
                              <div className="font-mono tabular-nums font-bold @[460px]:mt-0.5 whitespace-nowrap">
                                <span className="text-[#181a2c]">{fmtKg(rec.weeklyEndingKg)} Kg</span>
                                <span className="text-[10px] font-semibold text-[#8E94B7] ml-1.5">
                                  (<span className="text-[#154be2]">+{fmtKg(rec.weeklyInKg)}</span> /{" "}
                                  <span className="text-emerald-700">-{fmtKg(rec.weeklyPogKg)}</span>)
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2 py-2 @[460px]:block @[460px]:py-0">
                              <span className="text-[10px] font-bold text-[#8E94B7] uppercase whitespace-nowrap">
                                Total LOT
                              </span>
                              <div className="font-mono tabular-nums font-bold @[460px]:mt-0.5 whitespace-nowrap text-primary">
                                {fmtKg(rec.lotEndingKg)} Kg
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2 pt-2 @[460px]:block @[460px]:pt-0">
                              <span className="text-[10px] font-bold text-[#8E94B7] uppercase whitespace-nowrap">
                                Selisih (Total LOT)
                              </span>
                              {(() => {
                                const isTotalLotZero = Math.abs(rec.selisihLotKg) <= 0.001;
                                const displayDiff = isTotalLotZero ? 0 : rec.selisihLotKg;
                                return (
                                  <div
                                    className={`font-mono tabular-nums font-bold @[460px]:mt-0.5 whitespace-nowrap ${
                                      isTotalLotZero ? "text-emerald-700" : "text-rose-700"
                                    }`}
                                  >
                                    {displayDiff > 0 ? "+" : ""}
                                    {fmtKg(displayDiff)} Kg
                                  </div>
                                );
                              })()}
                            </div>
                          </div>

                          {inputFocusDimension === "hybrid" &&
                            rec.status === "mismatch" &&
                            (summary.mismatchChannels?.length || 0) > 0 && (
                              <div className="bg-white rounded-xl border border-rose-200 p-3 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="material-symbols-outlined text-[15px] text-rose-600 shrink-0">
                                      info
                                    </span>
                                    <span className="text-[11px] font-bold text-[#181a2c]">
                                      Channel yang Selisih ({summary.mismatchChannels!.length})
                                    </span>
                                  </div>
                                  <span className="text-[10px] text-[#635b6e]">
                                    Sesuaikan qty LOT atau input mingguan pada channel di bawah
                                  </span>
                                </div>
                                <div className="space-y-2.5">
                                  {summary.mismatchChannels!.map((ch) => {
                                    const lotItems =
                                      ch.lotDetails && ch.lotDetails.length > 0
                                        ? ch.lotDetails
                                        : ch.primaryLot
                                          ? [
                                              {
                                                lotNo: String(ch.primaryLot?.lot || "-"),
                                                prevKg: 0,
                                                currKg: ch.lotEndingKg,
                                                diffKg: 0,
                                                rawLot: ch.primaryLot,
                                              },
                                            ]
                                          : [];

                                    if (lotItems.length > 0) {
                                      return lotItems.map((ld, lotIdx) => {
                                        const lotItem = ld.rawLot || ch.primaryLot;
                                        const isHabis =
                                          String(lotItem?.condition || "")
                                            .trim()
                                            .toLowerCase() === "habis";
                                        const isPendingLot =
                                          Boolean(lotItem?.isNew) ||
                                          Boolean(lotItem?.isEdited) ||
                                          isHabis;
                                        const expLabel =
                                          !lotItem?.expired ||
                                          lotItem.expired === "N/A" ||
                                          lotItem.expired === "-"
                                            ? extractExpFromLot(lotItem?.lot || ld.lotNo || "")
                                            : lotItem.expired;
                                        const kioskInfo = kiosks.find(
                                          (k) =>
                                            (lotItem?.partner_id &&
                                              (k.doc_id === lotItem.partner_id ||
                                                k.id === lotItem.partner_id)) ||
                                            cleanForMatch(k.name) ===
                                              cleanForMatch(lotItem?.kiosk || ch.partnerName),
                                        );
                                        const picName = getResolvedPic(
                                          lotItem?.kiosk || ch.partnerName,
                                          kioskInfo?.pic,
                                          lotItem?.user,
                                          lotItem?.lot || ld.lotNo,
                                          lotItem?.pic,
                                        );

                                        return (
                                          <div
                                            key={
                                              lotItem?.id
                                                ? `${summary.hybridKey}-mismatch-${ch.partnerRowKey}-${lotItem.id}`
                                                : `${summary.hybridKey}-mismatch-${ch.partnerRowKey}-lot-${lotIdx}`
                                            }
                                            className={`group rounded-[16px] p-3 flex flex-col @[520px]:flex-row @[520px]:items-center @[520px]:justify-between gap-2.5 font-sans border transition-all duration-200 ${
                                              isPendingLot
                                                ? "bg-amber-50 border-amber-300 shadow-[0_6px_18px_rgba(217,119,6,0.14)]"
                                                : "bg-[#fbfaff] border-[#e6e7f7] shadow-[0_6px_18px_rgba(21,75,226,0.1)] hover:shadow-[0_10px_24px_rgba(21,75,226,0.16)]"
                                            }`}
                                          >
                                            <div className="flex items-start justify-between gap-2 min-w-0 flex-1">
                                              <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary text-white shadow-[0_4px_12px_rgba(21,75,226,0.24)] text-[10px] font-bold uppercase tracking-wide whitespace-nowrap shrink-0">
                                                    <span className="material-symbols-outlined text-[12px] leading-none">
                                                      storefront
                                                    </span>
                                                    {ch.partnerName}
                                                  </span>
                                                  <p className="font-semibold text-[#434655] text-xs tracking-tight leading-tight">
                                                    {ld.lotNo || lotItem?.lot || "-"}
                                                  </p>
                                                  <span className="px-2 py-0.5 rounded-full bg-red-100/60 border border-red-200 text-[8.5px] font-bold text-red-700 uppercase tracking-wide whitespace-nowrap">
                                                    EXP: {expLabel || "-"}
                                                  </span>
                                                  {lotItems.length > 1 && (
                                                    <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-[8.5px] font-bold text-indigo-700 uppercase tracking-wide whitespace-nowrap">
                                                      LOT {lotIdx + 1}/{lotItems.length}
                                                    </span>
                                                  )}
                                                </div>
                                                <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[10px] text-[#8E94B7] mt-1 font-medium">
                                                  <span className="px-2 py-0.5 rounded-full bg-rose-100 border border-rose-200 text-[8.5px] font-bold text-rose-700 uppercase tracking-wide whitespace-nowrap">
                                                    Selisih: {ch.selisihLotKg > 0 ? "+" : ""}
                                                    {fmtKg(ch.selisihLotKg)} Kg
                                                  </span>
                                                  <span className="whitespace-nowrap">
                                                    End Inv:{" "}
                                                    <strong className="text-slate-700 font-semibold">
                                                      {fmtKg(ch.weeklyEndingKg)} Kg
                                                    </strong>
                                                  </span>
                                                  {lotItems.length > 1 && (
                                                    <span className="whitespace-nowrap">
                                                      Total LOT:{" "}
                                                      <strong className="text-primary font-semibold">
                                                        {fmtKg(ch.lotEndingKg)} Kg
                                                      </strong>
                                                    </span>
                                                  )}
                                                  {picName && picName !== "Unknown" && (
                                                    <span className="hidden @[520px]:inline text-[9px] font-semibold uppercase tracking-wider whitespace-nowrap">
                                                      · PIC:{" "}
                                                      <strong className="text-primary font-bold">
                                                        {picName}
                                                      </strong>
                                                    </span>
                                                  )}
                                                </div>
                                              </div>
                                            </div>

                                            <div className="flex items-center justify-between @[520px]:justify-end gap-2 shrink-0 pt-2 border-t border-[#eceefe] @[520px]:pt-0 @[520px]:border-t-0">
                                              <div className="inline-flex items-center gap-2 bg-primary px-3 py-1.5 rounded-full shadow-[0_6px_16px_rgba(21,75,226,0.3)] whitespace-nowrap">
                                                <span className="text-[11px] font-black text-white">
                                                  {fmtKg(ld.currKg)}{" "}
                                                  <span className="text-[8.5px] text-white/75 font-medium">
                                                    Kg
                                                  </span>
                                                </span>
                                                <span className="w-px h-3 bg-white/25" />
                                                <span className="text-[10px] font-black text-amber-300 uppercase tracking-tight">
                                                  {lotItem?.aging ?? 0} BLN
                                                </span>
                                              </div>

                                              <div className="flex items-center gap-1.5 shrink-0">
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setEditModal({
                                                      isOpen: true,
                                                      item: lotItem,
                                                    })
                                                  }
                                                  className="size-8 rounded-full bg-[#edecff] text-primary hover:bg-[#e6e6ff] transition-all flex items-center justify-center border border-[#c4c5d8] shadow-sm cursor-pointer"
                                                  title="Edit Qty LOT"
                                                  aria-label="Edit Qty LOT"
                                                >
                                                  <span className="material-symbols-outlined text-[16px]">
                                                    edit_square
                                                  </span>
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    handleJumpToWeeklyEdit(
                                                      summary.hybridName,
                                                      "w4",
                                                      ch.partnerRowKey,
                                                    )
                                                  }
                                                  className="size-8 rounded-full bg-rose-50 text-rose-600 hover:bg-rose-100 transition-all flex items-center justify-center border border-rose-200 shadow-sm cursor-pointer"
                                                  title="Edit Weekly Activity"
                                                  aria-label="Edit Weekly Activity"
                                                >
                                                  <span className="material-symbols-outlined text-[16px]">
                                                    edit_calendar
                                                  </span>
                                                </button>
                                              </div>
                                            </div>
                                          </div>
                                        );
                                      });
                                    }

                                    return (
                                      <div
                                        key={`${summary.hybridKey}-mismatch-${ch.partnerRowKey}`}
                                        className="rounded-xl bg-rose-50/45 border border-rose-100 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                                      >
                                        <div className="min-w-0">
                                          <p className="text-[11px] font-bold text-[#181a2c] truncate">
                                            {ch.partnerName}
                                          </p>
                                          <p className="text-[10px] text-[#635b6e] font-mono tabular-nums mt-0.5">
                                            End Inv:{" "}
                                            <strong className="text-[#181a2c]">
                                              {fmtKg(ch.weeklyEndingKg)} Kg
                                            </strong>{" "}
                                            · Qty LOT:{" "}
                                            <strong className="text-primary">
                                              {fmtKg(ch.lotEndingKg)} Kg
                                            </strong>{" "}
                                            · Selisih{" "}
                                            <strong className="text-rose-700">
                                              {ch.selisihLotKg > 0 ? "+" : ""}
                                              {fmtKg(ch.selisihLotKg)} Kg
                                            </strong>
                                          </p>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setSelectedKiosk(ch.partnerName);
                                              setOpenAddLotCardKey(summary.hybridKey);
                                              const matchedMaterial =
                                                filteredMaterialsList.find(
                                                  (m) =>
                                                    cleanForMatch(m) ===
                                                    summary.hybridKey,
                                                );
                                              if (matchedMaterial) {
                                                setManualHybrid(matchedMaterial);
                                                setManualHybridCustom("");
                                              } else {
                                                setManualHybrid("CUSTOM");
                                                setManualHybridCustom(
                                                  summary.hybridName,
                                                );
                                              }
                                              const cardCrop = toStrictDivision(
                                                summary.cropType,
                                              );
                                              if (allowedCrops.includes(cardCrop)) {
                                                setManualCrop(cardCrop);
                                              }
                                              window.setTimeout(() => {
                                                inlineLotSectionRef.current?.scrollIntoView(
                                                  {
                                                    behavior: "smooth",
                                                    block: "nearest",
                                                  },
                                                );
                                                inlineLotInputRef.current?.focus();
                                              }, 60);
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-white text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                                          >
                                            <span className="material-symbols-outlined text-[13px]">
                                              add_box
                                            </span>
                                            <span>Isi LOT &amp; Qty</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleJumpToWeeklyEdit(
                                                summary.hybridName,
                                                "w4",
                                                ch.partnerRowKey,
                                              )
                                            }
                                            className="px-2.5 py-1.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                                          >
                                            <span className="material-symbols-outlined text-[13px]">
                                              edit
                                            </span>
                                            <span>Edit W4</span>
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                          {/* Existing LOT List & Inline Form Tambah LOT inside each card */}
                          {(() => {
                            const curFiscalIdx = FISCAL_MONTH_COLS.findIndex(
                              (c) => c.key === activeInputMonthKey,
                            );
                            const totalCardLotKg = summary.lotRows.reduce((acc, lr) => {
                              const isDel =
                                String(lr?.condition || "").trim().toLowerCase() === "habis";
                              return acc + (isDel ? 0 : safeParseFloat(lr?.stock));
                            }, 0);
                            const isCardAddOpen = openAddLotCardKey === summary.hybridKey;

                            const handleToggleCardAddLot = () => {
                              if (isCardAddOpen) {
                                setOpenAddLotCardKey(null);
                                return;
                              }
                              setOpenAddLotCardKey(summary.hybridKey);
                              const matchedMaterial = filteredMaterialsList.find(
                                (m) => cleanForMatch(m) === summary.hybridKey,
                              );
                              if (matchedMaterial) {
                                setManualHybrid(matchedMaterial);
                                setManualHybridCustom("");
                              } else {
                                setManualHybrid("CUSTOM");
                                setManualHybridCustom(summary.hybridName);
                              }
                              const cardCrop = toStrictDivision(summary.cropType);
                              if (allowedCrops.includes(cardCrop)) {
                                setManualCrop(cardCrop);
                              }
                            };

                            return (
                              <div className="space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="size-2 rounded-full bg-primary shrink-0" />
                                    <span className="text-[11px] font-bold text-[#181a2c] uppercase tracking-wider truncate">
                                      Existing LOT ({summary.lotRows.length})
                                    </span>
                                    <span className="text-[11px] font-mono font-bold text-primary whitespace-nowrap shrink-0">
                                      · {fmtKg(totalCardLotKg)} Kg
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={handleToggleCardAddLot}
                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer border whitespace-nowrap shrink-0 ${
                                      isCardAddOpen
                                        ? "bg-[#181a2c] text-white border-[#181a2c]"
                                        : "bg-[#f4f2ff] hover:bg-[#e7e4ff] text-primary border-[#dce2ff]"
                                    }`}
                                  >
                                    <span className="material-symbols-outlined text-[13px]">
                                      {isCardAddOpen ? "close" : "add_box"}
                                    </span>
                                    <span>{isCardAddOpen ? "Tutup" : "Tambah LOT"}</span>
                                  </button>
                                </div>

                                {summary.lotRows.length === 0 ? (
                                  <div className="px-3 py-2.5 rounded-lg bg-[#fbfaff] border border-dashed border-[#dce2ff] text-[11px] text-[#8E94B7] font-medium">
                                    Belum ada existing LOT tercatat untuk {summary.hybridName}.
                                  </div>
                                ) : (
                                  <div className="space-y-2.5">
                                    {summary.lotRows.map((lotItem: any, lotIdx: number) => {
                                      const condLower = String(lotItem?.condition || "")
                                        .trim()
                                        .toLowerCase();
                                      const isHabis = condLower === "habis";
                                      const isPendingLot =
                                        Boolean(lotItem?.isNew) ||
                                        Boolean(lotItem?.isEdited) ||
                                        isHabis;
                                      const lotStockNum = isHabis
                                        ? 0
                                        : safeParseFloat(lotItem?.stock);
                                      const expLabel =
                                        !lotItem?.expired ||
                                        lotItem.expired === "N/A" ||
                                        lotItem.expired === "-"
                                          ? extractExpFromLot(lotItem?.lot || "")
                                          : lotItem.expired;

                                      let prevActiveKey =
                                        curFiscalIdx > 0
                                          ? FISCAL_MONTH_COLS[curFiscalIdx - 1].key
                                          : "AWAL";
                                      let prevVal = 0;
                                      for (let i = curFiscalIdx - 1; i >= 0; i--) {
                                        const mk = FISCAL_MONTH_COLS[i].key;
                                        if (lotItem?.[`has_${mk}`]) {
                                          prevActiveKey = mk;
                                          prevVal = safeParseFloat(lotItem[mk]);
                                          break;
                                        }
                                      }

                                      const kioskInfo = kiosks.find(
                                        (k) =>
                                          (lotItem?.partner_id &&
                                            (k.doc_id === lotItem.partner_id ||
                                              k.id === lotItem.partner_id)) ||
                                          cleanForMatch(k.name) ===
                                            cleanForMatch(lotItem?.kiosk || selectedKiosk),
                                      );
                                      const picName = getResolvedPic(
                                        lotItem?.kiosk || selectedKiosk,
                                        kioskInfo?.pic,
                                        lotItem?.user,
                                        lotItem?.lot,
                                        lotItem?.pic,
                                      );

                                      return (
                                        <div
                                          key={lotItem?.id || `${summary.hybridKey}-lot-${lotIdx}`}
                                          className={`group rounded-[16px] p-3 flex flex-col @[520px]:flex-row @[520px]:items-center @[520px]:justify-between gap-2.5 font-sans border transition-all duration-200 ${
                                            isPendingLot
                                              ? "bg-amber-50 border-amber-300 shadow-[0_6px_18px_rgba(217,119,6,0.14)]"
                                              : "bg-[#fbfaff] border-[#e6e7f7] shadow-[0_6px_18px_rgba(21,75,226,0.1)] hover:shadow-[0_10px_24px_rgba(21,75,226,0.16)]"
                                          }`}
                                        >
                                          <div className="flex items-start justify-between gap-2 min-w-0 flex-1">
                                            <div className="min-w-0 flex-1">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                {inputFocusDimension === "hybrid" && (
                                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary text-white shadow-[0_4px_12px_rgba(21,75,226,0.24)] text-[10px] font-bold uppercase tracking-wide whitespace-nowrap shrink-0">
                                                    <span className="material-symbols-outlined text-[12px] leading-none">
                                                      storefront
                                                    </span>
                                                    {lotItem?.kiosk || kioskInfo?.name || "-"}
                                                  </span>
                                                )}
                                                <p
                                                  className={
                                                    inputFocusDimension === "hybrid"
                                                      ? "font-semibold text-[#434655] text-xs tracking-tight leading-tight"
                                                      : "font-bold text-[#181a2c] text-xs sm:text-sm tracking-tight leading-tight"
                                                  }
                                                >
                                                  {lotItem?.lot || "-"}
                                                </p>
                                                <span className="px-2 py-0.5 rounded-full bg-red-100/60 border border-red-200 text-[8.5px] font-bold text-red-700 uppercase tracking-wide whitespace-nowrap">
                                                  EXP: {expLabel || "-"}
                                                </span>
                                                {rec.status === "mismatch" &&
                                                  Math.abs(lotStockNum - prevVal) > 0.001 && (
                                                    <span className="px-2 py-0.5 rounded-full bg-rose-100 border border-rose-200 text-[8.5px] font-bold text-rose-700 uppercase tracking-wide whitespace-nowrap">
                                                      Selisih Qty LOT:{" "}
                                                      {lotStockNum - prevVal > 0 ? "+" : ""}
                                                      {fmtKg(lotStockNum - prevVal)} Kg
                                                    </span>
                                                  )}
                                              </div>
                                              <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[10px] text-[#8E94B7] mt-1 font-medium">
                                                <span className="whitespace-nowrap">
                                                  Sebelum ({String(prevActiveKey).toUpperCase()}):{" "}
                                                  <strong className="text-slate-700 font-semibold">
                                                    {prevVal} Kg
                                                  </strong>
                                                </span>
                                                {picName && picName !== "Unknown" && (
                                                  <span className="hidden @[520px]:inline text-[9px] font-semibold uppercase tracking-wider">
                                                    · PIC:{" "}
                                                    <strong className="text-primary font-bold">
                                                      {picName}
                                                    </strong>
                                                  </span>
                                                )}
                                              </div>
                                            </div>
                                            {picName && picName !== "Unknown" && (
                                              <div className="flex flex-col items-end gap-0.5 shrink-0 @[520px]:hidden">
                                                <span className="text-[8.5px] text-[#8E94B7] font-semibold uppercase tracking-wider text-right max-w-[120px] truncate">
                                                  PIC:{" "}
                                                  <strong className="text-primary font-bold">
                                                    {picName}
                                                  </strong>
                                                </span>
                                              </div>
                                            )}
                                          </div>

                                          <div className="flex items-center justify-between @[520px]:justify-end gap-2 shrink-0 pt-2 border-t border-[#eceefe] @[520px]:pt-0 @[520px]:border-t-0">
                                            <div className="inline-flex items-center gap-2 bg-primary px-3 py-1.5 rounded-full shadow-[0_6px_16px_rgba(21,75,226,0.3)] whitespace-nowrap">
                                              <span className="text-[11px] font-black text-white">
                                                {!isNaN(lotStockNum) && lotStockNum < 1
                                                  ? lotStockNum.toFixed(2)
                                                  : isHabis
                                                    ? 0
                                                    : lotItem?.stock}{" "}
                                                <span className="text-[8.5px] text-white/75 font-medium">
                                                  Kg
                                                </span>
                                              </span>
                                              <span className="w-px h-3 bg-white/25" />
                                              <span className="text-[10px] font-black text-amber-300 uppercase tracking-tight">
                                                {lotItem?.aging ?? 0} BLN
                                              </span>
                                            </div>

                                            <div className="flex items-center gap-1.5 shrink-0">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setEditModal({ isOpen: true, item: lotItem })
                                                }
                                                className="size-8 rounded-full bg-[#edecff] text-primary hover:bg-[#e6e6ff] transition-all flex items-center justify-center border border-[#c4c5d8] shadow-sm cursor-pointer"
                                                title="Edit LOT"
                                              >
                                                <span className="material-symbols-outlined text-[16px]">
                                                  edit_square
                                                </span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setDeleteModal({ isOpen: true, item: lotItem })
                                                }
                                                className="size-8 rounded-full bg-red-50 text-red-500 hover:bg-red-100 transition-all flex items-center justify-center border border-red-100 shadow-sm cursor-pointer"
                                                title="Hapus LOT"
                                              >
                                                <span className="material-symbols-outlined text-[16px]">
                                                  delete_sweep
                                                </span>
                                              </button>
                                            </div>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {isCardAddOpen && (
                                  <div
                                    ref={inlineLotSectionRef}
                                    className="pt-2.5 border-t border-[#eceefe]"
                                  >
                                    {renderAddLotSection(true)}
                                  </div>
                                )}
                              </div>
                            );
                          })()}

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
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
          )}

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
    </div>
  );
}
