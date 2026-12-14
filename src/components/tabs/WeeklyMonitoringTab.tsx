import React, { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import * as XLSX from "xlsx";
import { useFirebase } from "../../contexts/FirebaseContext";
import {
  CROP_OPTIONS,
  CROP_YEAR_MONTH_LABELS,
  INDO_MONTHS_FULL,
  MONTH_KEYS,
  resolveMonthIdxFromFilter,
} from "../../utils/constants";
import {
  checkCropMatch,
  cleanForMatch,
  formatOverviewVal,
  getValidCategory,
  matchNames,
  safeParseFloat,
} from "../../utils/formatters";
import {
  computeCellEndingStock,
  computePartnerHybridOpeningStock,
  computePartnerHybridReconciliation,
  FISCAL_MONTH_COLS,
  formatWeekRangeShort,
  getFiscalPeriodForMonth,
  getTodayIsoLocal,
  getWeekRangeDayCount,
  getWeekRangesForMonth,
  sanitizeWeeksMap,
  toValidDocId,
  WEEK_KEYS,
  type FiscalMonthKey,
  type PartnerHybridReconciliationResult,
  type WeekConfigFsDoc,
  type WeekKey,
  type WeeklyOpnameCell,
  type WeeklyPartnerReportFsDoc,
} from "../../utils/firestoreNormalization";
import { getFromRecord, getResolvedPic } from "../../utils/hierarchy";
import { StickyHorizontalScroll } from "../common/StickyHorizontalScroll";
import { WeeklyCommitmentInputView } from "./WeeklyCommitmentInputView";

export interface WeeklyMonitoringTabProps {
  scopedRawWorkingData: any[];
  myKiosks: any[];
  allKiosks: any[];
  isBusinessAnalyst: boolean;
  teamMembers: string[];
  teamAreas: Record<string, string>;
  teamPositions: Record<string, string>;
  employees: any[];
  activeWeekConfig: WeekConfigFsDoc;
  effectiveInputMonthKey: FiscalMonthKey;
  effectiveInputWeekKey: WeekKey;
  filterBelowMonth: string;
  setFilterBelowMonth: (v: string) => void;
  filterBelowCrop: string;
  setFilterBelowCrop: (v: string) => void;
  overviewUseMt: boolean;
  workingCategoryMap: Record<string, string>;
  normalizeName: (name: string) => string;
  userData: any;
  onSelectPartnerForInput?: (partnerName: string, targetWeekKey?: WeekKey, targetDateIso?: string) => void;
}

type WeeklySubPage = "monitor" | "commitments";
type WeekFilterKey = "all" | WeekKey;
type DetailViewMode = "kiosk" | "hybrid" | "lot";
type VisitStatusFilter = "all" | "visited" | "unvisited";

interface WeekBreakdown {
  hasData: boolean;
  inKg: number;
  pogKg: number;
  idleKg: number;
  openingKg: number;
  endingKg: number;
  visitDate: string;
  updatedBy: string;
}

interface LotWeeklyItem {
  rowKey: string;
  partnerKey: string;
  partnerId: string | null;
  kiosk: string;
  category: string;
  pic: string;
  area: string;
  crops: string;
  lot: string;
  hybrid: string;
  aging: string;
  monthOpeningKg: number;
  hasWeeklyAny: boolean;
  hasMonthlyOnly: boolean;
  monthlyInKg: number;
  monthlyPogKg: number;
  monthlyIdleKg: number;
  monthlyEndingKg: number;
  totalWeeklyInKg: number;
  totalWeeklyPogKg: number;
  latestIdleKg: number;
  latestEndingKg: number;
  latestVisitDate: string;
  latestUpdatedBy: string;
  weeks: Record<WeekKey, WeekBreakdown>;
}

interface HybridWeeklySummary {
  pairKey: string;
  partnerKey: string;
  partnerId: string | null;
  kiosk: string;
  category: string;
  pic: string;
  area: string;
  hybridId: string | null;
  hybridName: string;
  crops: string;
  source: "weekly_report" | "legacy_lot" | "unreported";
  monthOpeningKg: number;
  hasWeeklyAny: boolean;
  totalInKg: number;
  totalPogKg: number;
  idleKg: number;
  endingKg: number;
  latestVisitDate: string;
  lotCount: number;
  reconciliation: PartnerHybridReconciliationResult;
  weeks: Record<WeekKey, WeekBreakdown>;
  lots: LotWeeklyItem[];
}

interface KioskWeeklySummary {
  partnerKey: string;
  partnerId: string | null;
  kiosk: string;
  category: string;
  pic: string;
  area: string;
  cropsSet: string[];
  lotCount: number;
  hybridCount: number;
  reconciledHybridCount: number;
  mismatchHybridCount: number;
  monthOpeningKg: number;
  hasWeeklyAny: boolean;
  hasMonthlyOnlyAny: boolean;
  totalInKg: number;
  totalPogKg: number;
  endingKg: number;
  idleKg: number;
  latestVisitDate: string;
  weeks: Record<
    WeekKey,
    {
      visited: boolean;
      lotCount: number;
      hybridCount: number;
      inKg: number;
      pogKg: number;
      idleKg: number;
      endingKg: number;
      visitDate: string;
    }
  >;
  hybrids: HybridWeeklySummary[];
  lots: LotWeeklyItem[];
}

function fmtMetric(kg: number, useMt: boolean): string {
  const res = formatOverviewVal(kg, useMt);
  return `${res.valueStr} ${res.unit}`;
}

function fmtShortVisitDate(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "-";
  const [, mm, dd] = isoDate.split("-");
  const mNames = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Ags", "Sep", "Okt", "Nov", "Des"];
  return `${dd} ${mNames[(Number(mm) || 1) - 1] || mm}`;
}

function toChartUnit(kg: number, useMt: boolean): number {
  return Number((useMt ? kg / 1000 : kg).toFixed(2));
}

function getMonthLabelFromKey(monthKey: FiscalMonthKey, cropYear = "FY2026"): string {
  const calIdx = MONTH_KEYS.indexOf(monthKey);
  const fullMonth = calIdx >= 0 ? INDO_MONTHS_FULL[calIdx] : monthKey.toUpperCase();
  const period = getFiscalPeriodForMonth(monthKey, cropYear);
  const year = period.split("-")[0] || "2026";
  return `${fullMonth} ${year}`;
}

export default function WeeklyMonitoringTab({
  scopedRawWorkingData,
  myKiosks,
  allKiosks,
  isBusinessAnalyst,
  teamMembers,
  teamAreas,
  employees,
  activeWeekConfig,
  effectiveInputMonthKey,
  effectiveInputWeekKey,
  filterBelowMonth,
  setFilterBelowMonth,
  filterBelowCrop,
  setFilterBelowCrop,
  overviewUseMt,
  workingCategoryMap,
  normalizeName,
  userData,
  onSelectPartnerForInput,
}: WeeklyMonitoringTabProps) {
  const activeMonthKey = useMemo<FiscalMonthKey>(() => {
    if (filterBelowMonth && filterBelowMonth !== "All") {
      const idx = resolveMonthIdxFromFilter(filterBelowMonth);
      if (idx !== -1 && MONTH_KEYS[idx]) {
        return MONTH_KEYS[idx] as FiscalMonthKey;
      }
    }
    return effectiveInputMonthKey;
  }, [filterBelowMonth, effectiveInputMonthKey]);

  const activeMonthLabel = useMemo(
    () => getMonthLabelFromKey(activeMonthKey, activeWeekConfig?.crop_year || "FY2026"),
    [activeMonthKey, activeWeekConfig?.crop_year],
  );

  const weekRanges = useMemo(
    () => getWeekRangesForMonth(activeMonthKey, activeWeekConfig),
    [activeMonthKey, activeWeekConfig],
  );

  const { firestoreDataset } = useFirebase();
  const weeklyCommitmentsAll = useMemo(
    () => firestoreDataset?.weekly_commitments || [],
    [firestoreDataset?.weekly_commitments],
  );
  const weeklyPartnerReportsAll = useMemo<WeeklyPartnerReportFsDoc[]>(
    () => firestoreDataset?.weekly_partner_reports || [],
    [firestoreDataset?.weekly_partner_reports],
  );
  const hybridsCatalogAll = useMemo(
    () => firestoreDataset?.hybrids || [],
    [firestoreDataset?.hybrids],
  );

  const [activeSubPage, setActiveSubPage] = useState<WeeklySubPage>("monitor");
  const [selectedWeek, setSelectedWeek] = useState<WeekFilterKey>("all");
  const [viewMode, setViewMode] = useState<DetailViewMode>("kiosk");
  const [visitStatusFilter, setVisitStatusFilter] = useState<VisitStatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPicFilter, setSelectedPicFilter] = useState("All");
  const [selectedAreaFilter, setSelectedAreaFilter] = useState("All");
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState("All");
  const [expandedKiosks, setExpandedKiosks] = useState<Record<string, boolean>>({});
  const [localUseMt, setLocalUseMt] = useState<boolean>(overviewUseMt);

  useEffect(() => {
    setLocalUseMt(overviewUseMt);
  }, [overviewUseMt]);

  const activeMonthCommitments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return weeklyCommitmentsAll.filter((c) => {
      if (c.month_key !== activeMonthKey) return false;
      if (filterBelowCrop && filterBelowCrop !== "All" && !checkCropMatch(c.crop_type, filterBelowCrop)) {
        return false;
      }
      if (selectedAreaFilter !== "All" && cleanForMatch(c.area) !== cleanForMatch(selectedAreaFilter)) {
        return false;
      }
      if (q) {
        const hit =
          c.area.toLowerCase().includes(q) ||
          c.hybrid_name.toLowerCase().includes(q) ||
          c.crop_type.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [weeklyCommitmentsAll, activeMonthKey, filterBelowCrop, selectedAreaFilter, searchQuery]);

  const fiscalMonthOptions = useMemo(() => {
    const cy = activeWeekConfig?.crop_year || "FY2026";
    return FISCAL_MONTH_COLS.map((m) => {
      const label = getMonthLabelFromKey(m.key, cy);
      const matchingGlobal =
        CROP_YEAR_MONTH_LABELS.find(
          (gl) => resolveMonthIdxFromFilter(gl) === MONTH_KEYS.indexOf(m.key),
        ) || label;
      return { key: m.key, label, globalLabel: matchingGlobal };
    });
  }, [activeWeekConfig?.crop_year]);

  const baseLotItems = useMemo<LotWeeklyItem[]>(() => {
    const scopedKiosks = isBusinessAnalyst ? allKiosks : myKiosks;
    const empById: Record<string, any> = {};
    (employees || []).forEach((e) => {
      if (e.doc_id) empById[String(e.doc_id)] = e;
    });

    const kiosksMapById: Record<string, any> = {};
    const kiosksMapByClean: Record<string, any> = {};
    scopedKiosks.forEach((k) => {
      if (k.doc_id) kiosksMapById[String(k.doc_id)] = k;
      if (k.id) kiosksMapById[String(k.id)] = k;
      const ck = cleanForMatch(k.name);
      if (ck && !kiosksMapByClean[ck]) kiosksMapByClean[ck] = k;
    });

    const targetMonthPos = FISCAL_MONTH_COLS.findIndex((m) => m.key === activeMonthKey);
    const dedupMap = new Map<string, any>();

    (scopedRawWorkingData || []).forEach((d) => {
      const pKey = d.partner_id ? String(d.partner_id) : cleanForMatch(d.kiosk);
      const lotKey = String(d.lot || "").trim().toUpperCase();
      if (!pKey || !lotKey) return;
      const rk = `${pKey}__${lotKey}`;
      if (!dedupMap.has(rk)) {
        dedupMap.set(rk, d);
      } else {
        const existing = dedupMap.get(rk);
        const curHasWeeks = Boolean(d[`weeks_${activeMonthKey}`]);
        const prevHasWeeks = Boolean(existing[`weeks_${activeMonthKey}`]);
        if (curHasWeeks && !prevHasWeeks) {
          dedupMap.set(rk, d);
        }
      }
    });

    const items: LotWeeklyItem[] = [];

    dedupMap.forEach((d, rowKey) => {
      const cleanKName = cleanForMatch(d.kiosk);
      const kInfo =
        (d.partner_id ? kiosksMapById[String(d.partner_id)] : undefined) ||
        kiosksMapByClean[cleanKName] ||
        scopedKiosks.find((k) => matchNames(k.name, d.kiosk)) ||
        {};

      const empByChecker = d.checker_id ? empById[String(d.checker_id)] : undefined;
      const pic = normalizeName(
        empByChecker?.name ||
          getResolvedPic(d.kiosk, kInfo.pic, d.user, d.lot, d.pic),
      );
      const area =
        (empByChecker?.area && empByChecker.area !== "-" ? empByChecker.area : "") ||
        getFromRecord<string>(teamAreas, pic) ||
        (d.area && d.area !== "-" ? d.area : "") ||
        kInfo.area ||
        userData?.area ||
        "-";
      const category = getValidCategory(
        d.category,
        kInfo.category,
        d.kiosk,
        workingCategoryMap,
      );
      const crops =
        d.crops && String(d.crops).trim() !== "" ? String(d.crops).trim() : "Belum Terpetakan";

      if (filterBelowCrop && filterBelowCrop !== "All" && !checkCropMatch(crops, filterBelowCrop)) {
        return;
      }

      // Compute opening stock prior to activeMonthKey
      let priorOpening = 0;
      let hasPrior = false;
      for (let i = 0; i < targetMonthPos; i++) {
        const pm = FISCAL_MONTH_COLS[i].key;
        if (d[`has_${pm}`]) {
          priorOpening = safeParseFloat(d[pm]);
          hasPrior = true;
        }
      }

      const hasMonthCell = Boolean(d[`has_${activeMonthKey}`]);
      const monthlyInKg = hasMonthCell ? safeParseFloat(d[`in_${activeMonthKey}`]) : 0;
      const monthlyPogKg = hasMonthCell ? safeParseFloat(d[`pog_${activeMonthKey}`]) : 0;
      const monthlyIdleRaw =
        hasMonthCell && d[`idle_raw_${activeMonthKey}`] !== undefined
          ? safeParseFloat(d[`idle_raw_${activeMonthKey}`])
          : Number((priorOpening - monthlyPogKg).toFixed(4));
      const monthlyEndingKg = hasMonthCell ? safeParseFloat(d[activeMonthKey]) : priorOpening;

      // Handle initial carryover-only April import (in = 0, pog = 0, idle > 0)
      const effectiveMonthOpening =
        !hasPrior && hasMonthCell && monthlyInKg === 0 && monthlyPogKg === 0 && monthlyIdleRaw > 0
          ? monthlyIdleRaw
          : priorOpening;

      const rawWeeks = sanitizeWeeksMap(d[`weeks_${activeMonthKey}`]);
      const hasWeeklyAny = Boolean(rawWeeks && Object.keys(rawWeeks).length > 0);
      const hasMonthlyOnly = Boolean(
        hasMonthCell && !hasWeeklyAny && (monthlyInKg > 0 || monthlyPogKg > 0 || monthlyEndingKg > 0),
      );

      // Skip totally empty lots with zero balance & zero movement before/during this month
      if (
        effectiveMonthOpening === 0 &&
        !hasMonthCell &&
        !hasWeeklyAny
      ) {
        return;
      }

      const weekMap = {} as Record<WeekKey, WeekBreakdown>;
      let runningWeekBal = effectiveMonthOpening;
      let totalWeeklyInKg = 0;
      let totalWeeklyPogKg = 0;
      let latestIdleKg = effectiveMonthOpening;
      let latestEndingKg = effectiveMonthOpening;
      let latestVisitDate = "";
      let latestUpdatedBy = String(d[`upd_${activeMonthKey}`] || "");

      WEEK_KEYS.forEach((wk) => {
        const wc: WeeklyOpnameCell | undefined = rawWeeks?.[wk];
        if (wc) {
          const wIn = safeParseFloat(wc.in);
          const wPog = safeParseFloat(wc.pog);
          const wIdle = safeParseFloat(wc.idle);
          const wOpen = runningWeekBal;
          const wEnd = computeCellEndingStock(wc, runningWeekBal, { isWeekly: true });
          runningWeekBal = wEnd;
          totalWeeklyInKg += wIn;
          totalWeeklyPogKg += wPog;
          latestIdleKg = wIdle;
          latestEndingKg = wEnd;
          if (wc.visit_date && (!latestVisitDate || wc.visit_date >= latestVisitDate)) {
            latestVisitDate = wc.visit_date;
          }
          if (wc.updated_by) {
            latestUpdatedBy = wc.updated_by;
          }
          weekMap[wk] = {
            hasData: true,
            inKg: wIn,
            pogKg: wPog,
            idleKg: wIdle,
            openingKg: wOpen,
            endingKg: wEnd,
            visitDate: wc.visit_date || "",
            updatedBy: wc.updated_by || "sales",
          };
        } else {
          weekMap[wk] = {
            hasData: false,
            inKg: 0,
            pogKg: 0,
            idleKg: latestIdleKg,
            openingKg: runningWeekBal,
            endingKg: runningWeekBal,
            visitDate: "",
            updatedBy: "",
          };
        }
      });

      if (!hasWeeklyAny && hasMonthCell) {
        latestEndingKg = monthlyEndingKg;
        latestIdleKg = monthlyIdleRaw;
      }

      const partnerKey = d.partner_id
        ? String(d.partner_id)
        : cleanForMatch(kInfo.name || d.kiosk);

      items.push({
        rowKey,
        partnerKey,
        partnerId: d.partner_id || kInfo.doc_id || null,
        kiosk: kInfo.name || d.kiosk,
        category,
        pic,
        area: String(area || "-").trim(),
        crops,
        lot: String(d.lot || "").trim().toUpperCase(),
        hybrid: String(d.hybrid || "Belum Terpetakan").trim(),
        aging: String(d.aging || "-"),
        monthOpeningKg: effectiveMonthOpening,
        hasWeeklyAny,
        hasMonthlyOnly,
        monthlyInKg,
        monthlyPogKg,
        monthlyIdleKg: monthlyIdleRaw,
        monthlyEndingKg,
        totalWeeklyInKg: Number(totalWeeklyInKg.toFixed(4)),
        totalWeeklyPogKg: Number(totalWeeklyPogKg.toFixed(4)),
        latestIdleKg: Number(latestIdleKg.toFixed(4)),
        latestEndingKg: Number(latestEndingKg.toFixed(4)),
        latestVisitDate,
        latestUpdatedBy,
        weeks: weekMap,
      });
    });

    return items;
  }, [
    scopedRawWorkingData,
    isBusinessAnalyst,
    allKiosks,
    myKiosks,
    employees,
    activeMonthKey,
    filterBelowCrop,
    teamAreas,
    userData?.area,
    workingCategoryMap,
    normalizeName,
  ]);

  // Combine weekly_partner_reports (Partner+Hybrid, no Lot) + raw opname lot rows for reconciliation & hybrid views
  const hybridWeeklySummaries = useMemo<HybridWeeklySummary[]>(() => {
    const scopedKiosks = isBusinessAnalyst ? allKiosks : myKiosks;
    const empById: Record<string, any> = {};
    (employees || []).forEach((e) => {
      if (e.doc_id) empById[String(e.doc_id)] = e;
    });
    const hybridById = new Map<string, any>();
    hybridsCatalogAll.forEach((h) => {
      if (h?.doc_id) hybridById.set(toValidDocId(h.doc_id), h);
    });

    const kiosksMapById: Record<string, any> = {};
    const kiosksMapByClean: Record<string, any> = {};
    scopedKiosks.forEach((k) => {
      if (k.doc_id) kiosksMapById[String(k.doc_id)] = k;
      if (k.id) kiosksMapById[String(k.id)] = k;
      const ck = cleanForMatch(k.name);
      if (ck && !kiosksMapByClean[ck]) kiosksMapByClean[ck] = k;
    });

    // Map raw opname rows per (partnerKey, hybridClean) so reconciliation compares ALL lots in activeMonthKey
    const rawLotsByPair = new Map<string, any[]>();
    (scopedRawWorkingData || []).forEach((d) => {
      const pKey = d.partner_id ? String(d.partner_id) : cleanForMatch(d.kiosk);
      const hybClean = cleanForMatch(d.hybrid || "Belum Terpetakan");
      if (!pKey || !hybClean) return;
      const pairKey = `${pKey}__${hybClean}`;
      const list = rawLotsByPair.get(pairKey) || [];
      list.push(d);
      rawLotsByPair.set(pairKey, list);
    });

    // Map parsed LotWeeklyItem rows per (partnerKey, hybridClean)
    const lotItemsByPair = new Map<string, LotWeeklyItem[]>();
    baseLotItems.forEach((lot) => {
      const pairKey = `${lot.partnerKey}__${cleanForMatch(lot.hybrid || "Belum Terpetakan")}`;
      const list = lotItemsByPair.get(pairKey) || [];
      list.push(lot);
      lotItemsByPair.set(pairKey, list);
    });

    // Index weekly_partner_reports by (partnerKey, hybridClean)
    const reportByPair = new Map<string, WeeklyPartnerReportFsDoc>();
    weeklyPartnerReportsAll.forEach((docItem) => {
      const pid = toValidDocId(docItem.partner_id, "");
      if (!pid || !kiosksMapById[pid]) return; // only scoped kiosks
      const hyb = hybridById.get(toValidDocId(docItem.hybrid_id));
      const hybName = String(hyb?.hybrid_name || docItem.hybrid_id || "").toUpperCase();
      const hybClean = cleanForMatch(hybName);
      if (!hybClean) return;
      reportByPair.set(`${pid}__${hybClean}`, docItem);
    });

    const allPairKeys = new Set<string>([
      ...Array.from(lotItemsByPair.keys()),
      ...Array.from(reportByPair.keys()),
    ]);

    const summaries: HybridWeeklySummary[] = [];

    allPairKeys.forEach((pairKey) => {
      const lotList = lotItemsByPair.get(pairKey) || [];
      const rawLotList = rawLotsByPair.get(pairKey) || [];
      const reportDoc = reportByPair.get(pairKey);
      const weeklyMonth = reportDoc?.[activeMonthKey] || null;

      const [partnerKey] = pairKey.split("__");
      const firstLot = lotList[0];
      const kInfo =
        kiosksMapById[partnerKey] ||
        (firstLot?.partnerId ? kiosksMapById[String(firstLot.partnerId)] : undefined) ||
        (firstLot?.kiosk ? kiosksMapByClean[cleanForMatch(firstLot.kiosk)] : undefined) ||
        {};

      const hybCatalog = reportDoc
        ? hybridById.get(toValidDocId(reportDoc.hybrid_id))
        : undefined;
      const hybridName = String(
        hybCatalog?.hybrid_name || firstLot?.hybrid || reportDoc?.hybrid_id || "Belum Terpetakan",
      )
        .trim()
        .toUpperCase();
      const crops = String(
        hybCatalog?.crop_type || firstLot?.crops || kInfo?.division || "Field Corn",
      ).trim();

      if (filterBelowCrop && filterBelowCrop !== "All" && !checkCropMatch(crops, filterBelowCrop)) {
        return;
      }

      const empFromReport = reportDoc?.employee_id ? empById[String(reportDoc.employee_id)] : undefined;
      const pic = normalizeName(
        empFromReport?.name ||
          firstLot?.pic ||
          getResolvedPic(kInfo?.name || "", kInfo?.pic, "", "", ""),
      );
      const area =
        (empFromReport?.area && empFromReport.area !== "-" ? empFromReport.area : "") ||
        firstLot?.area ||
        (kInfo?.area && kInfo.area !== "-" ? kInfo.area : "") ||
        getFromRecord<string>(teamAreas, pic) ||
        userData?.area ||
        "-";
      const category = getValidCategory(
        firstLot?.category,
        kInfo?.category,
        kInfo?.name || firstLot?.kiosk || "",
        workingCategoryMap,
      );

      const computedOpening = computePartnerHybridOpeningStock({
        monthKey: activeMonthKey,
        partnerLotRows: rawLotList,
        weeklyDoc: reportDoc,
      });
      const lotOpeningSum = Number(
        lotList.reduce((acc, l) => acc + l.monthOpeningKg, 0).toFixed(4),
      );
      const monthOpeningKg =
        computedOpening > 0
          ? computedOpening
          : lotOpeningSum > 0
            ? lotOpeningSum
            : safeParseFloat(weeklyMonth?.opening_stock);

      const reconciliation = computePartnerHybridReconciliation({
        weeklyMonth,
        lotRowsForPartnerHybrid: rawLotList,
        monthKey: activeMonthKey,
        openingStockKg: monthOpeningKg,
      });

      // Skip entries with no weekly report, no lots, and zero opening
      if (!weeklyMonth && lotList.length === 0 && monthOpeningKg <= 0) {
        return;
      }

      const weekMap = {} as Record<WeekKey, WeekBreakdown>;
      let hasWeeklyAny = false;
      let totalInKg = 0;
      let totalPogKg = 0;
      let runningBal = monthOpeningKg;
      let latestIdleKg = monthOpeningKg;
      let latestEndingKg = monthOpeningKg;
      let latestVisitDate = "";

      if (weeklyMonth) {
        // Primary: Authoritative Partner+Hybrid weekly_partner_reports (ignores Lot numbers)
        WEEK_KEYS.forEach((wk) => {
          const wc = weeklyMonth[wk];
          if (wc) {
            hasWeeklyAny = true;
            const wIn = safeParseFloat(wc.in);
            const wPog = safeParseFloat(wc.pog);
            const wOpen = runningBal;
            const wEnd = Math.max(0, Number((runningBal + wIn - wPog).toFixed(4)));
            runningBal = wEnd;
            totalInKg += wIn;
            totalPogKg += wPog;
            latestIdleKg = Number((latestIdleKg - wPog).toFixed(4));
            latestEndingKg = wEnd;
            if (wc.visit_date && (!latestVisitDate || wc.visit_date >= latestVisitDate)) {
              latestVisitDate = wc.visit_date;
            }
            weekMap[wk] = {
              hasData: true,
              inKg: wIn,
              pogKg: wPog,
              idleKg: latestIdleKg,
              openingKg: wOpen,
              endingKg: wEnd,
              visitDate: wc.visit_date || "",
              updatedBy: wc.updated_by || "sales",
            };
          } else {
            weekMap[wk] = {
              hasData: false,
              inKg: 0,
              pogKg: 0,
              idleKg: latestIdleKg,
              openingKg: runningBal,
              endingKg: runningBal,
              visitDate: "",
              updatedBy: "",
            };
          }
        });
      } else {
        // Legacy fallback: aggregate historical opname_logs.weeks across lots for this Partner+Hybrid
        WEEK_KEYS.forEach((wk) => {
          let wHas = false;
          let wIn = 0;
          let wPog = 0;
          let wIdle = 0;
          let wOpen = 0;
          let wEnd = 0;
          let wDate = "";
          let wUpd = "";
          lotList.forEach((lot) => {
            const lw = lot.weeks[wk];
            if (lw.hasData) {
              wHas = true;
              if (!wUpd && lw.updatedBy) wUpd = lw.updatedBy;
              if (lw.visitDate && (!wDate || lw.visitDate >= wDate)) wDate = lw.visitDate;
            }
            wIn += lw.inKg;
            wPog += lw.pogKg;
            wIdle += lw.idleKg;
            wOpen += lw.openingKg;
            wEnd += lw.endingKg;
          });
          if (wHas) {
            hasWeeklyAny = true;
            totalInKg += wIn;
            totalPogKg += wPog;
            latestIdleKg = wIdle;
            latestEndingKg = wEnd;
            if (wDate && (!latestVisitDate || wDate >= latestVisitDate)) {
              latestVisitDate = wDate;
            }
          }
          weekMap[wk] = {
            hasData: wHas,
            inKg: Number(wIn.toFixed(4)),
            pogKg: Number(wPog.toFixed(4)),
            idleKg: Number(wIdle.toFixed(4)),
            openingKg: Number(wOpen.toFixed(4)),
            endingKg: Number(wEnd.toFixed(4)),
            visitDate: wDate,
            updatedBy: wUpd,
          };
        });
        if (!hasWeeklyAny && lotList.length > 0) {
          latestEndingKg = Number(
            lotList.reduce((acc, l) => acc + l.latestEndingKg, 0).toFixed(4),
          );
          latestIdleKg = Number(
            lotList.reduce((acc, l) => acc + l.latestIdleKg, 0).toFixed(4),
          );
        }
      }

      summaries.push({
        pairKey,
        partnerKey,
        partnerId: reportDoc?.partner_id || firstLot?.partnerId || kInfo?.doc_id || kInfo?.id || null,
        kiosk: kInfo?.name || firstLot?.kiosk || partnerKey,
        category,
        pic,
        area: String(area || "-").trim(),
        hybridId: reportDoc?.hybrid_id || hybCatalog?.doc_id || null,
        hybridName,
        crops,
        source: weeklyMonth ? "weekly_report" : hasWeeklyAny ? "legacy_lot" : "unreported",
        monthOpeningKg: Number(monthOpeningKg.toFixed(4)),
        hasWeeklyAny,
        totalInKg: Number(totalInKg.toFixed(4)),
        totalPogKg: Number(totalPogKg.toFixed(4)),
        idleKg: Number(latestIdleKg.toFixed(4)),
        endingKg: Number(latestEndingKg.toFixed(4)),
        latestVisitDate,
        lotCount: lotList.length,
        reconciliation,
        weeks: weekMap,
        lots: lotList,
      });
    });

    return summaries.sort((a, b) => {
      if (b.totalPogKg !== a.totalPogKg) return b.totalPogKg - a.totalPogKg;
      return a.kiosk.localeCompare(b.kiosk) || a.hybridName.localeCompare(b.hybridName);
    });
  }, [
    isBusinessAnalyst,
    allKiosks,
    myKiosks,
    employees,
    hybridsCatalogAll,
    scopedRawWorkingData,
    baseLotItems,
    weeklyPartnerReportsAll,
    activeMonthKey,
    filterBelowCrop,
    teamAreas,
    userData?.area,
    workingCategoryMap,
    normalizeName,
  ]);

  // Also include active scoped kiosks that have 0 active hybrids/lots yet so compliance reflects all target kiosks!
  const allScopedKiosksBase = useMemo<KioskWeeklySummary[]>(() => {
    const scopedKiosks = isBusinessAnalyst ? allKiosks : myKiosks;
    const kioskMap = new Map<string, KioskWeeklySummary>();

    const makeEmptyWeeks = (): KioskWeeklySummary["weeks"] => ({
      w1: { visited: false, lotCount: 0, hybridCount: 0, inKg: 0, pogKg: 0, idleKg: 0, endingKg: 0, visitDate: "" },
      w2: { visited: false, lotCount: 0, hybridCount: 0, inKg: 0, pogKg: 0, idleKg: 0, endingKg: 0, visitDate: "" },
      w3: { visited: false, lotCount: 0, hybridCount: 0, inKg: 0, pogKg: 0, idleKg: 0, endingKg: 0, visitDate: "" },
      w4: { visited: false, lotCount: 0, hybridCount: 0, inKg: 0, pogKg: 0, idleKg: 0, endingKg: 0, visitDate: "" },
    });

    scopedKiosks.forEach((k) => {
      if (filterBelowCrop && filterBelowCrop !== "All" && k.division && !checkCropMatch(k.division, filterBelowCrop)) {
        return;
      }
      const pKey = k.doc_id || k.id ? String(k.doc_id || k.id) : cleanForMatch(k.name);
      if (!pKey || kioskMap.has(pKey)) return;
      const pic = normalizeName(k.pic || "-");
      const area =
        (k.area && k.area !== "-" ? k.area : "") ||
        getFromRecord<string>(teamAreas, pic) ||
        "-";
      kioskMap.set(pKey, {
        partnerKey: pKey,
        partnerId: k.doc_id || k.id || null,
        kiosk: k.name,
        category: getValidCategory(k.category, undefined, k.name, workingCategoryMap),
        pic,
        area: String(area || "-").trim(),
        cropsSet: k.division ? [String(k.division)] : [],
        lotCount: 0,
        hybridCount: 0,
        reconciledHybridCount: 0,
        mismatchHybridCount: 0,
        monthOpeningKg: 0,
        hasWeeklyAny: false,
        hasMonthlyOnlyAny: false,
        totalInKg: 0,
        totalPogKg: 0,
        endingKg: 0,
        idleKg: 0,
        latestVisitDate: "",
        weeks: makeEmptyWeeks(),
        hybrids: [],
        lots: [],
      });
    });

    // Attach hybrids (authoritative for weekly KPIs)
    hybridWeeklySummaries.forEach((hyb) => {
      let entry = kioskMap.get(hyb.partnerKey);
      if (!entry) {
        entry = {
          partnerKey: hyb.partnerKey,
          partnerId: hyb.partnerId,
          kiosk: hyb.kiosk,
          category: hyb.category,
          pic: hyb.pic,
          area: hyb.area,
          cropsSet: [hyb.crops],
          lotCount: 0,
          hybridCount: 0,
          reconciledHybridCount: 0,
          mismatchHybridCount: 0,
          monthOpeningKg: 0,
          hasWeeklyAny: false,
          hasMonthlyOnlyAny: false,
          totalInKg: 0,
          totalPogKg: 0,
          endingKg: 0,
          idleKg: 0,
          latestVisitDate: "",
          weeks: makeEmptyWeeks(),
          hybrids: [],
          lots: [],
        };
        kioskMap.set(hyb.partnerKey, entry);
      }

      entry.hybrids.push(hyb);
      entry.hybridCount += 1;
      if (hyb.reconciliation.status === "reconciled") entry.reconciledHybridCount += 1;
      if (hyb.reconciliation.status === "mismatch") entry.mismatchHybridCount += 1;
      entry.monthOpeningKg += hyb.monthOpeningKg;
      if (hyb.hasWeeklyAny) entry.hasWeeklyAny = true;
      if (!entry.cropsSet.includes(hyb.crops)) entry.cropsSet.push(hyb.crops);

      entry.totalInKg += hyb.hasWeeklyAny ? hyb.totalInKg : 0;
      entry.totalPogKg += hyb.hasWeeklyAny ? hyb.totalPogKg : 0;
      entry.endingKg += hyb.endingKg;
      entry.idleKg += hyb.idleKg;
      if (hyb.latestVisitDate && (!entry.latestVisitDate || hyb.latestVisitDate >= entry.latestVisitDate)) {
        entry.latestVisitDate = hyb.latestVisitDate;
      }

      WEEK_KEYS.forEach((wk) => {
        const hw = hyb.weeks[wk];
        const kw = entry!.weeks[wk];
        if (hw.hasData) {
          kw.visited = true;
          kw.hybridCount += 1;
          kw.inKg += hw.inKg;
          kw.pogKg += hw.pogKg;
          kw.idleKg += hw.idleKg;
          kw.endingKg += hw.endingKg;
          if (hw.visitDate && (!kw.visitDate || hw.visitDate >= kw.visitDate)) {
            kw.visitDate = hw.visitDate;
          }
        } else {
          kw.endingKg += hw.endingKg;
          kw.idleKg += hw.idleKg;
        }
      });
    });

    // Attach month-end lot detail rows
    baseLotItems.forEach((lot) => {
      const entry = kioskMap.get(lot.partnerKey);
      if (!entry) return;
      entry.lots.push(lot);
      entry.lotCount += 1;
      if (lot.hasMonthlyOnly) entry.hasMonthlyOnlyAny = true;
      WEEK_KEYS.forEach((wk) => {
        if (lot.weeks[wk].hasData) {
          entry.weeks[wk].lotCount += 1;
        }
      });
    });

    return Array.from(kioskMap.values()).sort((a, b) => {
      if (b.totalPogKg !== a.totalPogKg) return b.totalPogKg - a.totalPogKg;
      if (b.endingKg !== a.endingKg) return b.endingKg - a.endingKg;
      return a.kiosk.localeCompare(b.kiosk);
    });
  }, [
    isBusinessAnalyst,
    allKiosks,
    myKiosks,
    filterBelowCrop,
    hybridWeeklySummaries,
    baseLotItems,
    normalizeName,
    teamAreas,
    workingCategoryMap,
  ]);

  // Filter options derived from scoped kiosks & commitments
  const filterMeta = useMemo(() => {
    const pics = new Set<string>();
    const areas = new Set<string>();
    const cats = new Set<string>();
    allScopedKiosksBase.forEach((k) => {
      if (k.pic && k.pic !== "-" && k.pic !== "Belum Terpetakan") pics.add(k.pic);
      if (k.area && k.area !== "-") areas.add(k.area);
      if (k.category && k.category !== "Uncategorized") cats.add(k.category);
    });
    weeklyCommitmentsAll.forEach((c) => {
      if (c.area && c.area !== "-") areas.add(c.area.trim());
    });
    return {
      pics: Array.from(pics).sort(),
      areas: Array.from(areas).sort(),
      categories: Array.from(cats).sort(),
    };
  }, [allScopedKiosksBase, weeklyCommitmentsAll]);

  // Kiosks filtered by dimension controls (before visitStatusFilter, used for aggregate W1-W4 KPIs & charts)
  const dimensionFilteredKiosks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allScopedKiosksBase.filter((k) => {
      if (selectedPicFilter !== "All" && k.pic !== selectedPicFilter) return false;
      if (selectedAreaFilter !== "All" && k.area !== selectedAreaFilter) return false;
      if (selectedCategoryFilter !== "All" && k.category !== selectedCategoryFilter) return false;
      if (q) {
        const hitKiosk = k.kiosk.toLowerCase().includes(q);
        const hitPic = k.pic.toLowerCase().includes(q);
        const hitArea = k.area.toLowerCase().includes(q);
        const hitHybrid = k.hybrids.some((h) => h.hybridName.toLowerCase().includes(q));
        const hitLot = k.lots.some(
          (l) => l.lot.toLowerCase().includes(q) || l.hybrid.toLowerCase().includes(q),
        );
        if (!hitKiosk && !hitPic && !hitArea && !hitHybrid && !hitLot) return false;
      }
      return true;
    });
  }, [
    allScopedKiosksBase,
    selectedPicFilter,
    selectedAreaFilter,
    selectedCategoryFilter,
    searchQuery,
  ]);

  // Apply visit status filter & selected week for table rendering
  const displayedKiosks = useMemo(() => {
    return dimensionFilteredKiosks.filter((k) => {
      const isVisited =
        selectedWeek === "all"
          ? k.hasWeeklyAny
          : k.weeks[selectedWeek].visited;
      if (visitStatusFilter === "visited") return isVisited;
      if (visitStatusFilter === "unvisited") return !isVisited;
      return true;
    });
  }, [dimensionFilteredKiosks, selectedWeek, visitStatusFilter]);

  const displayedHybrids = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out: HybridWeeklySummary[] = [];
    displayedKiosks.forEach((k) => {
      k.hybrids.forEach((hyb) => {
        if (q) {
          const hit =
            hyb.hybridName.toLowerCase().includes(q) ||
            hyb.kiosk.toLowerCase().includes(q) ||
            hyb.pic.toLowerCase().includes(q);
          if (!hit) return;
        }
        if (selectedWeek !== "all") {
          const isVisitedHyb = hyb.weeks[selectedWeek].hasData;
          if (visitStatusFilter === "visited" && !isVisitedHyb) return;
          if (visitStatusFilter === "unvisited" && isVisitedHyb) return;
        } else {
          if (visitStatusFilter === "visited" && !hyb.hasWeeklyAny) return;
          if (visitStatusFilter === "unvisited" && hyb.hasWeeklyAny) return;
        }
        out.push(hyb);
      });
    });
    return out;
  }, [displayedKiosks, searchQuery, selectedWeek, visitStatusFilter]);

  const displayedLots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out: LotWeeklyItem[] = [];
    displayedKiosks.forEach((k) => {
      k.lots.forEach((lot) => {
        if (q) {
          const hit =
            lot.lot.toLowerCase().includes(q) ||
            lot.hybrid.toLowerCase().includes(q) ||
            lot.kiosk.toLowerCase().includes(q) ||
            lot.pic.toLowerCase().includes(q);
          if (!hit) return;
        }
        if (selectedWeek !== "all") {
          const isVisitedLot = lot.weeks[selectedWeek].hasData;
          if (visitStatusFilter === "visited" && !isVisitedLot) return;
          if (visitStatusFilter === "unvisited" && isVisitedLot) return;
        } else {
          if (visitStatusFilter === "visited" && !lot.hasWeeklyAny) return;
          if (visitStatusFilter === "unvisited" && lot.hasWeeklyAny) return;
        }
        out.push(lot);
      });
    });
    return out;
  }, [displayedKiosks, searchQuery, selectedWeek, visitStatusFilter]);

  // Weekly 4-bucket aggregation (W1..W4) computed from dimensionFilteredKiosks + activeMonthCommitments
  const weeklyCardsData = useMemo(() => {
    const totalKiosks = dimensionFilteredKiosks.length;
    return WEEK_KEYS.map((wk) => {
      let stockInKg = 0;
      let pogKg = 0;
      let idleKg = 0;
      let endingKg = 0;
      let visitedKiosks = 0;
      let recordedLots = 0;
      let recordedHybrids = 0;

      dimensionFilteredKiosks.forEach((k) => {
        const kw = k.weeks[wk];
        if (kw.visited) {
          visitedKiosks += 1;
          recordedLots += kw.lotCount;
          recordedHybrids += kw.hybridCount;
          stockInKg += kw.inKg;
          pogKg += kw.pogKg;
          idleKg += kw.idleKg;
          endingKg += kw.endingKg;
        }
      });

      const commitmentKg = activeMonthCommitments.reduce(
        (acc, c) => acc + safeParseFloat(c[wk]),
        0,
      );
      const manualActualKg = activeMonthCommitments.reduce(
        (acc, c) => acc + safeParseFloat(c[`actual_${wk}` as const]),
        0,
      );
      const effectiveActualKg = manualActualKg > 0 ? manualActualKg : pogKg;
      const commitmentAchPct =
        commitmentKg > 0 ? Math.round((effectiveActualKg / commitmentKg) * 100) : 0;

      const completionPct =
        totalKiosks > 0 ? Math.round((visitedKiosks / totalKiosks) * 100) : 0;

      return {
        weekKey: wk,
        weekLabel: wk.toUpperCase(),
        rangeLabel: formatWeekRangeShort(weekRanges[wk]),
        daysCount: getWeekRangeDayCount(weekRanges[wk]),
        visitedKiosks,
        totalKiosks,
        unvisitedKiosks: Math.max(0, totalKiosks - visitedKiosks),
        completionPct,
        recordedLots,
        recordedHybrids,
        stockInKg: Number(stockInKg.toFixed(4)),
        pogKg: Number(pogKg.toFixed(4)),
        idleKg: Number(idleKg.toFixed(4)),
        endingKg: Number(endingKg.toFixed(4)),
        commitmentKg: Number(commitmentKg.toFixed(4)),
        manualActualKg: Number(manualActualKg.toFixed(4)),
        effectiveActualKg: Number(effectiveActualKg.toFixed(4)),
        commitmentAchPct,
        // Chart values in active unit
        StockInChart: toChartUnit(stockInKg, localUseMt),
        PogChart: toChartUnit(pogKg, localUseMt),
        IdleChart: toChartUnit(idleKg, localUseMt),
        CommitmentChart: toChartUnit(commitmentKg, localUseMt),
        ActualCommitChart: toChartUnit(effectiveActualKg, localUseMt),
      };
    });
  }, [dimensionFilteredKiosks, activeMonthCommitments, weekRanges, localUseMt]);

  // Top KPI totals respecting selectedWeek ("all" vs "w1".."w4")
  const kpiSummary = useMemo(() => {
    const totalKiosks = dimensionFilteredKiosks.length;
    if (selectedWeek !== "all") {
      const card = weeklyCardsData.find((w) => w.weekKey === selectedWeek);
      return {
        visitedKiosks: card?.visitedKiosks || 0,
        totalKiosks,
        unvisitedKiosks: card?.unvisitedKiosks || totalKiosks,
        completionPct: card?.completionPct || 0,
        recordedLots: card?.recordedLots || 0,
        recordedHybrids: card?.recordedHybrids || 0,
        stockInKg: card?.stockInKg || 0,
        pogKg: card?.pogKg || 0,
        idleKg: card?.idleKg || 0,
        commitmentKg: card?.commitmentKg || 0,
        effectiveActualKg: card?.effectiveActualKg || 0,
        commitmentAchPct: card?.commitmentAchPct || 0,
        monthlyOnlyLotsCount: 0,
      };
    }

    let visitedKiosks = 0;
    let recordedLots = 0;
    let recordedHybrids = 0;
    let stockInKg = 0;
    let pogKg = 0;
    let idleKg = 0;
    let monthlyOnlyLotsCount = 0;

    dimensionFilteredKiosks.forEach((k) => {
      if (k.hasWeeklyAny) visitedKiosks += 1;
      stockInKg += k.totalInKg;
      pogKg += k.totalPogKg;
      idleKg += k.idleKg;
      k.hybrids.forEach((h) => {
        if (h.hasWeeklyAny) recordedHybrids += 1;
      });
      k.lots.forEach((l) => {
        if (l.hasWeeklyAny) recordedLots += 1;
        if (l.hasMonthlyOnly) monthlyOnlyLotsCount += 1;
      });
    });

    const totalCommitmentKg = weeklyCardsData.reduce((acc, w) => acc + w.commitmentKg, 0);
    const totalManualActualKg = weeklyCardsData.reduce((acc, w) => acc + w.manualActualKg, 0);
    const totalEffectiveActualKg = totalManualActualKg > 0 ? totalManualActualKg : pogKg;
    const commitmentAchPct =
      totalCommitmentKg > 0
        ? Math.round((totalEffectiveActualKg / totalCommitmentKg) * 100)
        : 0;

    return {
      visitedKiosks,
      totalKiosks,
      unvisitedKiosks: Math.max(0, totalKiosks - visitedKiosks),
      completionPct: totalKiosks > 0 ? Math.round((visitedKiosks / totalKiosks) * 100) : 0,
      recordedLots,
      recordedHybrids,
      stockInKg: Number(stockInKg.toFixed(4)),
      pogKg: Number(pogKg.toFixed(4)),
      idleKg: Number(idleKg.toFixed(4)),
      commitmentKg: Number(totalCommitmentKg.toFixed(4)),
      effectiveActualKg: Number(totalEffectiveActualKg.toFixed(4)),
      commitmentAchPct,
      monthlyOnlyLotsCount,
    };
  }, [dimensionFilteredKiosks, weeklyCardsData, selectedWeek]);

  // PIC / Sales Team weekly compliance breakdown
  const picComplianceRows = useMemo(() => {
    const map = new Map<
      string,
      {
        pic: string;
        area: string;
        targetKiosks: number;
        uniqueVisited: number;
        wVisited: Record<WeekKey, number>;
        wPogKg: Record<WeekKey, number>;
        totalInKg: number;
        totalPogKg: number;
      }
    >();

    dimensionFilteredKiosks.forEach((k) => {
      const picName = k.pic || "Belum Terpetakan";
      let row = map.get(picName);
      if (!row) {
        row = {
          pic: picName,
          area: k.area || "-",
          targetKiosks: 0,
          uniqueVisited: 0,
          wVisited: { w1: 0, w2: 0, w3: 0, w4: 0 },
          wPogKg: { w1: 0, w2: 0, w3: 0, w4: 0 },
          totalInKg: 0,
          totalPogKg: 0,
        };
        map.set(picName, row);
      }
      if (row.area === "-" && k.area && k.area !== "-") {
        row.area = k.area;
      }
      row.targetKiosks += 1;
      if (k.hasWeeklyAny) row.uniqueVisited += 1;
      row.totalInKg += k.totalInKg;
      row.totalPogKg += k.totalPogKg;
      WEEK_KEYS.forEach((wk) => {
        if (k.weeks[wk].visited) {
          row!.wVisited[wk] += 1;
          row!.wPogKg[wk] += k.weeks[wk].pogKg;
        }
      });
    });

    // Ensure assigned teamMembers without filtered out kiosks still remain visible if no specific PIC filter is on
    if (selectedPicFilter === "All" && selectedAreaFilter === "All" && !searchQuery.trim()) {
      teamMembers.forEach((m) => {
        const norm = normalizeName(m);
        if (norm && norm !== "Belum Terpetakan" && !map.has(norm)) {
          map.set(norm, {
            pic: norm,
            area: getFromRecord<string>(teamAreas, norm) || "-",
            targetKiosks: 0,
            uniqueVisited: 0,
            wVisited: { w1: 0, w2: 0, w3: 0, w4: 0 },
            wPogKg: { w1: 0, w2: 0, w3: 0, w4: 0 },
            totalInKg: 0,
            totalPogKg: 0,
          });
        }
      });
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.totalPogKg !== a.totalPogKg) return b.totalPogKg - a.totalPogKg;
      return b.targetKiosks - a.targetKiosks;
    });
  }, [dimensionFilteredKiosks, teamMembers, normalizeName, teamAreas, selectedPicFilter, selectedAreaFilter, searchQuery]);

  const hasAnyWeeklyAcrossMonth = useMemo(
    () => weeklyCardsData.some((w) => w.visitedKiosks > 0),
    [weeklyCardsData],
  );

  const hasAnyCommitmentAcrossMonth = useMemo(
    () =>
      weeklyCardsData.some((w) => w.commitmentKg > 0 || w.manualActualKg > 0) ||
      activeMonthCommitments.length > 0,
    [weeklyCardsData, activeMonthCommitments],
  );

  const toggleKioskExpand = (partnerKey: string) => {
    setExpandedKiosks((prev) => ({ ...prev, [partnerKey]: !prev[partnerKey] }));
  };

  const handleJumpToInput = (kioskName: string, wkOverride?: WeekKey) => {
    if (!onSelectPartnerForInput) return;
    const wk = wkOverride || (selectedWeek !== "all" ? selectedWeek : effectiveInputWeekKey);
    const range = weekRanges[wk];
    const today = getTodayIsoLocal();
    const visitIso =
      range?.start && range?.end
        ? today >= range.start && today <= range.end
          ? today
          : range.start
        : today;
    onSelectPartnerForInput(kioskName, wk, visitIso);
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const summarySheetRows = weeklyCardsData.map((w) => ({
      Bulan: activeMonthLabel,
      Minggu: w.weekLabel,
      Rentang_Tanggal: w.rangeLabel,
      Kios_Dikunjungi: w.visitedKiosks,
      Total_Kios: w.totalKiosks,
      Persentase_Kepatuhan: `${w.completionPct}%`,
      Lot_Terinput: w.recordedLots,
      Stock_In_Kg: w.stockInKg,
      POG_Kg: w.pogKg,
      Idle_Snapshot_Kg: w.idleKg,
      Komitmen_Kg: w.commitmentKg,
      Actual_Komitmen_Kg: w.effectiveActualKg,
      Pencapaian_Komitmen: `${w.commitmentAchPct}%`,
    }));
    const ws1 = XLSX.utils.json_to_sheet(summarySheetRows);
    XLSX.utils.book_append_sheet(wb, ws1, "Ringkasan_Mingguan");

    const kioskSheetRows = displayedKiosks.map((k) => ({
      Partner_Kios: k.kiosk,
      Kategori: k.category,
      PIC: k.pic,
      Area: k.area,
      Jumlah_Hybrid: k.hybridCount,
      Jumlah_Lot_Akhir_Bulan: k.lotCount,
      Opening_Bulan_Kg: k.monthOpeningKg,
      W1_IN_Kg: k.weeks.w1.inKg,
      W1_POG_Kg: k.weeks.w1.pogKg,
      W1_Tanggal: k.weeks.w1.visitDate || "-",
      W2_IN_Kg: k.weeks.w2.inKg,
      W2_POG_Kg: k.weeks.w2.pogKg,
      W2_Tanggal: k.weeks.w2.visitDate || "-",
      W3_IN_Kg: k.weeks.w3.inKg,
      W3_POG_Kg: k.weeks.w3.pogKg,
      W3_Tanggal: k.weeks.w3.visitDate || "-",
      W4_IN_Kg: k.weeks.w4.inKg,
      W4_POG_Kg: k.weeks.w4.pogKg,
      W4_Tanggal: k.weeks.w4.visitDate || "-",
      Total_IN_Mingguan_Kg: k.totalInKg,
      Total_POG_Mingguan_Kg: k.totalPogKg,
      Idle_Akhir_Kg: k.idleKg,
      Real_Stock_Kg: k.endingKg,
    }));
    const ws2 = XLSX.utils.json_to_sheet(kioskSheetRows);
    XLSX.utils.book_append_sheet(wb, ws2, "Monitoring_Kios");

    const hybridSheetRows = displayedHybrids.map((h) => ({
      Partner_Kios: h.kiosk,
      Hybrid: h.hybridName,
      Crop: h.crops,
      PIC: h.pic,
      Area: h.area,
      Sumber_Mingguan: h.source === "weekly_report" ? "W1-W4 Tanpa Lot" : h.source === "legacy_lot" ? "Riwayat Lot" : "-",
      Opening_Bulan_Kg: h.monthOpeningKg,
      W1_IN: h.weeks.w1.inKg,
      W1_POG: h.weeks.w1.pogKg,
      W2_IN: h.weeks.w2.inKg,
      W2_POG: h.weeks.w2.pogKg,
      W3_IN: h.weeks.w3.inKg,
      W3_POG: h.weeks.w3.pogKg,
      W4_IN: h.weeks.w4.inKg,
      W4_POG: h.weeks.w4.pogKg,
      Mingguan_Total_IN_Kg: h.totalInKg,
      Mingguan_Total_POG_Kg: h.totalPogKg,
      Lot_AkhirBln_IN_Kg: h.reconciliation.lotInKg,
      Lot_AkhirBln_POG_Kg: h.reconciliation.lotPogKg,
      Selisih_IN_Kg: h.reconciliation.selisihInKg,
      Selisih_POG_Kg: h.reconciliation.selisihPogKg,
      Status_Rekonsiliasi: h.reconciliation.status,
      Real_Stock_Kg: h.endingKg,
    }));
    const ws2b = XLSX.utils.json_to_sheet(hybridSheetRows);
    XLSX.utils.book_append_sheet(wb, ws2b, "Monitoring_Hybrid_Mingguan");

    const lotSheetRows = displayedLots.map((l) => ({
      Nomor_Lot: l.lot,
      Hybrid: l.hybrid,
      Partner_Kios: l.kiosk,
      PIC: l.pic,
      Area: l.area,
      Crop: l.crops,
      Opening_Bulan_Kg: l.monthOpeningKg,
      W1_IN: l.weeks.w1.inKg,
      W1_POG: l.weeks.w1.pogKg,
      W1_Idle: l.weeks.w1.idleKg,
      W2_IN: l.weeks.w2.inKg,
      W2_POG: l.weeks.w2.pogKg,
      W2_Idle: l.weeks.w2.idleKg,
      W3_IN: l.weeks.w3.inKg,
      W3_POG: l.weeks.w3.pogKg,
      W3_Idle: l.weeks.w3.idleKg,
      W4_IN: l.weeks.w4.inKg,
      W4_POG: l.weeks.w4.pogKg,
      W4_Idle: l.weeks.w4.idleKg,
      Total_IN_Kg: l.totalWeeklyInKg,
      Total_POG_Kg: l.totalWeeklyPogKg,
      Idle_Akhir_Kg: l.latestIdleKg,
      Real_Stock_Kg: l.latestEndingKg,
      Tanggal_Terakhir: l.latestVisitDate || "-",
    }));
    const ws3 = XLSX.utils.json_to_sheet(lotSheetRows);
    XLSX.utils.book_append_sheet(wb, ws3, "Detail_Lot_Mingguan");

    if (activeMonthCommitments.length > 0) {
      const cmtSheetRows = activeMonthCommitments.map((c) => {
        const totCommit = c.w1 + c.w2 + c.w3 + c.w4;
        const totAct = c.actual_w1 + c.actual_w2 + c.actual_w3 + c.actual_w4;
        return {
          Area: c.area,
          Crops: c.crop_type,
          Hybrid: c.hybrid_name,
          Bulan: activeMonthLabel,
          W1_Commit_Kg: c.w1,
          W1_Actual_Kg: c.actual_w1,
          W2_Commit_Kg: c.w2,
          W2_Actual_Kg: c.actual_w2,
          W3_Commit_Kg: c.w3,
          W3_Actual_Kg: c.actual_w3,
          W4_Commit_Kg: c.w4,
          W4_Actual_Kg: c.actual_w4,
          Total_Commit_Kg: totCommit,
          Total_Actual_Kg: totAct,
          Pencapaian: totCommit > 0 ? `${Math.round((totAct / totCommit) * 100)}%` : "0%",
        };
      });
      const ws4 = XLSX.utils.json_to_sheet(cmtSheetRows);
      XLSX.utils.book_append_sheet(wb, ws4, "Komitmen_Mingguan");
    }

    XLSX.writeFile(wb, `Monitoring_Mingguan_${activeMonthKey.toUpperCase()}.xlsx`);
  };

  const resetAllFilters = () => {
    setSelectedWeek("all");
    setVisitStatusFilter("all");
    setSearchQuery("");
    setSelectedPicFilter("All");
    setSelectedAreaFilter("All");
    setSelectedCategoryFilter("All");
    setFilterBelowCrop("All");
  };

  const hasActiveLocalFilters =
    selectedWeek !== "all" ||
    visitStatusFilter !== "all" ||
    searchQuery.trim() !== "" ||
    selectedPicFilter !== "All" ||
    selectedAreaFilter !== "All" ||
    selectedCategoryFilter !== "All" ||
    filterBelowCrop !== "All";

  const unitLabel = localUseMt ? "MT" : "Kg";

  return (
    <div className="animate-in fade-in slide-in-from-right-4 duration-300 space-y-4 sm:space-y-5">
      {/* Header Zone with Sub-Page Switcher */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 sm:gap-4 px-0.5 sm:px-1">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[#181a2c] tracking-tight">
              {activeSubPage === "monitor" ? "Monitoring Mingguan" : "Input Komitmen Mingguan"}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-[#646987] mt-0.5 sm:mt-1 font-medium">
              <span>{activeMonthLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{activeWeekConfig?.crop_year || "FY2026"}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {activeSubPage === "monitor"
                  ? `${dimensionFilteredKiosks.length} Kios dalam cakupan`
                  : `${activeMonthCommitments.length} Komitmen di ${activeMonthLabel}`}
              </span>
            </div>
          </div>

          {/* Segmented Sub-Page Navigation inside Weekly Monitor */}
          <div
            role="tablist"
            aria-label="Halaman Weekly Monitor"
            className="grid grid-cols-2 sm:inline-flex items-center p-1 bg-white border border-[#e2e8f0] rounded-xl w-full sm:w-auto gap-1 sm:gap-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubPage === "monitor"}
              onClick={() => setActiveSubPage("monitor")}
              className={`px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap min-w-0 cursor-pointer ${
                activeSubPage === "monitor"
                  ? "bg-[#154be2] text-white"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              <span className="material-symbols-outlined text-[15px] shrink-0">monitoring</span>
              <span className="sm:hidden truncate">Monitoring</span>
              <span className="hidden sm:inline">Monitoring Mingguan</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubPage === "commitments"}
              onClick={() => setActiveSubPage("commitments")}
              className={`px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap min-w-0 cursor-pointer ${
                activeSubPage === "commitments"
                  ? "bg-[#154be2] text-white"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              <span className="material-symbols-outlined text-[15px] shrink-0">edit_note</span>
              <span className="sm:hidden truncate">
                Komitmen ({weeklyCommitmentsAll.length})
              </span>
              <span className="hidden sm:inline">
                Input Komitmen ({weeklyCommitmentsAll.length})
              </span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full xl:w-auto">
          {/* Month Selector */}
          <select
            aria-label="Pilih Bulan Fiskal"
            value={activeMonthKey}
            onChange={(e) => {
              const found = fiscalMonthOptions.find((m) => m.key === e.target.value);
              if (found) setFilterBelowMonth(found.globalLabel);
            }}
            className="flex-1 min-w-0 xl:flex-none h-10 sm:h-9 px-2.5 sm:px-3 rounded-xl bg-white border border-[#e2e8f0] text-xs font-semibold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
          >
            {fiscalMonthOptions.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>

          {/* Unit Switcher */}
          <div className="inline-flex items-center p-1 bg-white border border-[#e2e8f0] rounded-xl shrink-0 h-10 sm:h-9">
            <button
              type="button"
              onClick={() => setLocalUseMt(false)}
              className={`px-2.5 sm:px-3 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !localUseMt
                  ? "bg-[#154be2] text-white"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              Kg
            </button>
            <button
              type="button"
              onClick={() => setLocalUseMt(true)}
              className={`px-2.5 sm:px-3 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                localUseMt
                  ? "bg-[#154be2] text-white"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              MT
            </button>
          </div>

          {activeSubPage === "monitor" && (
            <button
              type="button"
              onClick={handleExportExcel}
              className="h-10 sm:h-9 px-3 sm:px-4 rounded-xl bg-[#154be2] hover:bg-[#154be2]/90 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">download</span>
              <span className="sm:hidden">Export</span>
              <span className="hidden sm:inline">Export Excel</span>
            </button>
          )}
        </div>
      </div>

      {activeSubPage === "commitments" ? (
        <WeeklyCommitmentInputView
          activeMonthKey={activeMonthKey}
          activeMonthLabel={activeMonthLabel}
          filterBelowCrop={filterBelowCrop}
          setFilterBelowCrop={setFilterBelowCrop}
          localUseMt={localUseMt}
          availableAreas={filterMeta.areas}
          defaultArea={userData?.area}
        />
      ) : (
        <>
          {/* Filter & Week Focus Bar */}
          <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3 sm:p-4 space-y-2.5 sm:space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
          {/* Segmented Week Focus Control */}
          <div className="grid grid-cols-5 sm:flex sm:items-center gap-1 p-1 bg-[#f4f2ff] rounded-xl sm:overflow-x-auto no-scrollbar-x">
            <button
              type="button"
              onClick={() => setSelectedWeek("all")}
              className={`px-1 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-w-0 flex flex-col sm:flex-row items-center justify-center cursor-pointer ${
                selectedWeek === "all"
                  ? "bg-white text-[#154be2] shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              <span className="sm:hidden">Semua</span>
              <span className="sm:hidden text-[9px] font-mono opacity-75 leading-tight">
                W1–W4
              </span>
              <span className="hidden sm:inline">Semua Minggu (W1–W4)</span>
            </button>
            {WEEK_KEYS.map((wk) => (
              <button
                key={wk}
                type="button"
                onClick={() => setSelectedWeek(wk)}
                className={`px-1 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-w-0 flex flex-col sm:flex-row sm:gap-1 items-center justify-center cursor-pointer ${
                  selectedWeek === wk
                    ? "bg-white text-[#154be2] shadow-sm"
                    : "text-[#646987] hover:text-[#181a2c]"
                }`}
              >
                <span>{wk.toUpperCase()}</span>
                <span className="sm:hidden text-[8.5px] font-mono opacity-75 truncate max-w-full leading-tight">
                  {formatWeekRangeShort(weekRanges[wk])}
                </span>
                <span className="hidden sm:inline">
                  · {formatWeekRangeShort(weekRanges[wk])}
                </span>
              </button>
            ))}
          </div>

          {/* Visit Status Filter */}
          <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-[#f4f2ff] rounded-xl w-full lg:w-auto shrink-0">
            <button
              type="button"
              onClick={() => setVisitStatusFilter("all")}
              className={`px-1.5 sm:px-3 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-w-0 flex items-center justify-center cursor-pointer ${
                visitStatusFilter === "all"
                  ? "bg-white text-[#181a2c] shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              <span className="sm:hidden">Semua</span>
              <span className="hidden sm:inline">Semua Status</span>
            </button>
            <button
              type="button"
              onClick={() => setVisitStatusFilter("visited")}
              className={`px-1.5 sm:px-3 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-w-0 flex items-center justify-center cursor-pointer ${
                visitStatusFilter === "visited"
                  ? "bg-white text-emerald-700 shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              Sudah Input
            </button>
            <button
              type="button"
              onClick={() => setVisitStatusFilter("unvisited")}
              className={`px-1.5 sm:px-3 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-w-0 flex items-center justify-center cursor-pointer ${
                visitStatusFilter === "unvisited"
                  ? "bg-white text-rose-700 shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              Belum Input
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-2.5">
          <div className="relative col-span-2 lg:col-span-1">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[16px] text-[#8E94B7]">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kios, PIC, lot..."
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-medium text-[#181a2c] placeholder:text-[#8E94B7] focus:outline-none focus:border-[#154be2]"
            />
          </div>

          <select
            aria-label="Filter PIC"
            value={selectedPicFilter}
            onChange={(e) => setSelectedPicFilter(e.target.value)}
            className="w-full min-w-0 h-9 px-2.5 sm:px-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-medium text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
          >
            <option value="All">Semua PIC / Sales</option>
            {filterMeta.pics.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Area"
            value={selectedAreaFilter}
            onChange={(e) => setSelectedAreaFilter(e.target.value)}
            className="w-full min-w-0 h-9 px-2.5 sm:px-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-medium text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
          >
            <option value="All">Semua Area</option>
            {filterMeta.areas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Kategori Partner"
            value={selectedCategoryFilter}
            onChange={(e) => setSelectedCategoryFilter(e.target.value)}
            className="w-full min-w-0 h-9 px-2.5 sm:px-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-medium text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
          >
            <option value="All">Semua Kategori</option>
            {filterMeta.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5 min-w-0">
            <select
              aria-label="Filter Divisi Crop"
              value={filterBelowCrop}
              onChange={(e) => setFilterBelowCrop(e.target.value)}
              className="flex-1 min-w-0 h-9 px-2.5 sm:px-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-medium text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua Crop</option>
              {CROP_OPTIONS.map((crop) => (
                <option key={crop} value={crop}>
                  {crop}
                </option>
              ))}
            </select>
            {hasActiveLocalFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                title="Reset semua filter"
                aria-label="Reset semua filter"
                className="h-9 px-2.5 sm:px-3 rounded-xl border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-semibold text-[#434655] whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-[15px] sm:hidden">
                  restart_alt
                </span>
                <span className="hidden sm:inline">Reset</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Transparency notice when monthly-only rows exist */}
      {kpiSummary.monthlyOnlyLotsCount > 0 && (
        <div className="rounded-2xl bg-amber-50/70 border border-amber-200 px-3.5 sm:px-4 py-3 flex items-start sm:items-center gap-2.5 text-xs text-amber-900">
          <span className="material-symbols-outlined text-amber-600 text-[18px] shrink-0 mt-0.5 sm:mt-0">
            info
          </span>
          <span>
            Terdapat <strong className="font-mono tabular-nums">{kpiSummary.monthlyOnlyLotsCount} lot</strong> pada bulan{" "}
            <strong>{activeMonthLabel}</strong> yang tercatat sebagai data bulanan tanpa rincian kunjungan mingguan (W1–W4). Input ulang melalui menu Input Activity akan otomatis mengisi rincian minggu aktif.
          </span>
        </div>
      )}

      {/* Section A: KPI Summary (Left) & Komitmen vs Actual Chart (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5 items-stretch">
        {/* Left: 4 KPI Cards (2x2 Grid) */}
        <div className="xl:col-span-5 grid grid-cols-2 gap-2.5 sm:gap-3.5">
          <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] sm:text-xs font-semibold text-[#646987] truncate">
                Check-In ({selectedWeek === "all" ? "W1–W4" : selectedWeek.toUpperCase()})
              </span>
              <span className="font-mono tabular-nums text-[11px] sm:text-xs font-bold text-[#154be2] shrink-0">
                {kpiSummary.completionPct}%
              </span>
            </div>
            <div className="text-lg sm:text-xl font-bold text-[#181a2c] font-mono tabular-nums leading-tight truncate">
              {kpiSummary.visitedKiosks} / {kpiSummary.totalKiosks}
            </div>
            <div className="space-y-1.5">
              <div className="h-1.5 w-full bg-[#eef0fb] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#154be2] rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, kpiSummary.completionPct))}%` }}
                />
              </div>
              <p className="text-[10px] sm:text-[11px] text-[#646987] font-medium tabular-nums truncate">
                {kpiSummary.recordedHybrids > 0 || kpiSummary.recordedLots === 0
                  ? `${kpiSummary.recordedHybrids} hybrid`
                  : `${kpiSummary.recordedLots} lot`}{" "}
                · {kpiSummary.unvisitedKiosks} belum
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold text-[#646987] truncate">
              Stock In ({selectedWeek === "all" ? "Bulan Ini" : selectedWeek.toUpperCase()})
            </span>
            <div className="text-lg sm:text-xl font-bold text-[#154be2] font-mono tabular-nums leading-tight truncate">
              {fmtMetric(kpiSummary.stockInKg, localUseMt)}
            </div>
            <p className="text-[10px] sm:text-[11px] text-[#646987] font-medium truncate">
              Penambahan stok tercatat
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] sm:text-xs font-semibold text-[#646987] truncate">
                POG / Actual ({selectedWeek === "all" ? "Bulan Ini" : selectedWeek.toUpperCase()})
              </span>
              {kpiSummary.commitmentKg > 0 && (
                <span
                  className={`font-mono tabular-nums text-[10px] sm:text-xs font-bold shrink-0 ${
                    kpiSummary.commitmentAchPct >= 100
                      ? "text-emerald-700"
                      : kpiSummary.commitmentAchPct >= 60
                        ? "text-[#154be2]"
                        : "text-amber-700"
                  }`}
                >
                  {kpiSummary.commitmentAchPct}%
                </span>
              )}
            </div>
            <div className="text-lg sm:text-xl font-bold text-emerald-700 font-mono tabular-nums leading-tight truncate">
              {fmtMetric(kpiSummary.effectiveActualKg, localUseMt)}
            </div>
            {kpiSummary.commitmentKg > 0 ? (
              <p className="text-[10px] sm:text-[11px] text-[#646987] font-medium font-mono tabular-nums truncate">
                Target: {fmtMetric(kpiSummary.commitmentKg, localUseMt)}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => setActiveSubPage("commitments")}
                className="text-left text-[10px] sm:text-[11px] font-semibold text-[#154be2] hover:underline cursor-pointer truncate"
              >
                + Input komitmen
              </button>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold text-[#646987] truncate">
              Sisa Idle (Carryover - POG)
            </span>
            <div
              className={`text-lg sm:text-xl font-bold font-mono tabular-nums leading-tight truncate ${
                kpiSummary.idleKg < 0 ? "text-rose-600" : "text-amber-700"
              }`}
            >
              {fmtMetric(kpiSummary.idleKg, localUseMt)}
            </div>
            <p className="text-[10px] sm:text-[11px] text-[#646987] font-medium truncate">
              {kpiSummary.idleKg < 0
                ? "Melampaui saldo carryover"
                : "Carryover tidak bergerak"}
            </p>
          </div>
        </div>

        {/* Right: Recharts Komitmen vs Actual */}
        <div className="xl:col-span-7 bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-5 flex flex-col justify-between gap-3 sm:gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 sm:pb-3 border-b border-[#f0f1fa]">
            <div>
              <h2 className="text-sm font-bold text-[#181a2c]">
                Komitmen vs Actual Mingguan ({activeMonthLabel})
              </h2>
              <p className="text-[11px] sm:text-xs text-[#646987] mt-0.5">
                Perbandingan target komitmen dan actual W1 hingga W4 ({unitLabel})
              </p>
            </div>
          </div>

          {!hasAnyCommitmentAcrossMonth && !hasAnyWeeklyAcrossMonth ? (
            <div className="flex-1 min-h-[200px] sm:min-h-[220px] flex flex-col items-center justify-center text-center px-4 py-6 sm:py-8">
              <span className="material-symbols-outlined text-[32px] text-[#8E94B7] mb-2">
                target
              </span>
              <p className="text-sm font-semibold text-[#181a2c]">
                Belum ada komitmen atau actual mingguan di bulan {activeMonthLabel}
              </p>
              <p className="text-xs text-[#646987] mt-1 max-w-md">
                Input target komitmen per area dan hybrid untuk membandingkan capaian actual mingguan (W1–W4).
              </p>
              <button
                type="button"
                onClick={() => setActiveSubPage("commitments")}
                className="mt-3 h-9 px-4 rounded-xl bg-[#154be2] hover:bg-[#154be2]/90 text-white text-xs font-semibold cursor-pointer"
              >
                Buka Input Komitmen
              </button>
            </div>
          ) : (
            <div className="h-52 sm:h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={weeklyCardsData}
                  margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="4 4" vertical={false} stroke="#e6e7f7" />
                  <XAxis
                    dataKey="weekLabel"
                    tick={{ fill: "#4e5572", fontSize: 11, fontWeight: 700 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: "#8E94B7", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#ffffff",
                      borderRadius: "12px",
                      border: "1px solid #e6e7f7",
                      boxShadow: "0 8px 24px rgba(24,26,44,0.08)",
                    }}
                    labelStyle={{ fontSize: "12px", fontWeight: 700, color: "#181a2c" }}
                    itemStyle={{ fontSize: "11px" }}
                    formatter={(value: any) => [
                      `${Number(value || 0).toLocaleString("id-ID")} ${unitLabel}`,
                    ]}
                  />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: "11px", fontWeight: 600 }} />
                  <Bar
                    dataKey="CommitmentChart"
                    name={`Komitmen (${unitLabel})`}
                    fill="#94a3b8"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={38}
                  />
                  <Bar
                    dataKey="ActualCommitChart"
                    name={`Actual (${unitLabel})`}
                    fill="#154be2"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={38}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Section B: Rekap Kepatuhan Kunjungan per PIC / Sales */}
      <div className="bg-white rounded-2xl border border-[#e6e7f7] overflow-clip">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#f0f1fa] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#181a2c]">
              Rekap Kunjungan & Kepatuhan Tim Sales
            </h2>
            <p className="text-[11px] sm:text-xs text-[#646987] mt-0.5">
              Tap/klik PIC untuk memfilter rincian kios dan lot di bawah
            </p>
          </div>
          {selectedPicFilter !== "All" && (
            <button
              type="button"
              onClick={() => setSelectedPicFilter("All")}
              className="px-3 py-1.5 rounded-lg border border-[#e2e8f0] text-xs font-semibold text-[#154be2] hover:bg-[#f4f2ff] self-start sm:self-auto whitespace-nowrap shrink-0 cursor-pointer"
            >
              Tampilkan Semua PIC
            </button>
          )}
        </div>

        {/* Mobile Card View (< md) */}
        <div className="md:hidden divide-y divide-[#f0f1fa]">
          {picComplianceRows.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#646987]">
              Tidak ada data tim yang sesuai filter saat ini.
            </div>
          ) : (
            picComplianceRows.map((row) => {
              const pct =
                row.targetKiosks > 0
                  ? Math.round((row.uniqueVisited / row.targetKiosks) * 100)
                  : 0;
              const isActivePic = selectedPicFilter === row.pic;
              return (
                <button
                  key={`mob-pic-${row.pic}`}
                  type="button"
                  onClick={() =>
                    setSelectedPicFilter((prev) => (prev === row.pic ? "All" : row.pic))
                  }
                  className={`w-full text-left p-3.5 space-y-2.5 transition-colors cursor-pointer ${
                    isActivePic ? "bg-[#eef2ff]/60" : "hover:bg-[#fbfaff]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#181a2c] truncate">
                        {row.pic}
                      </div>
                      <div className="text-[11px] text-[#646987] mt-0.5 truncate">
                        {row.area} · Target {row.targetKiosks} kios
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <span
                        className={`text-xs font-bold ${
                          pct >= 80
                            ? "text-emerald-700"
                            : pct > 0
                              ? "text-amber-700"
                              : "text-rose-600"
                        }`}
                      >
                        {row.uniqueVisited}/{row.targetKiosks} ({pct}%)
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 bg-[#fbfaff] border border-[#eceefe] rounded-xl p-2 text-center font-mono tabular-nums">
                    {WEEK_KEYS.map((wk) => {
                      const vis = row.wVisited[wk];
                      const wPct =
                        row.targetKiosks > 0
                          ? Math.round((vis / row.targetKiosks) * 100)
                          : 0;
                      return (
                        <div key={`mob-pic-${row.pic}-${wk}`} className="min-w-0">
                          <div className="text-[9.5px] font-sans font-bold text-[#8E94B7]">
                            {wk.toUpperCase()}
                          </div>
                          <div
                            className={`text-[11px] font-bold ${
                              vis === 0
                                ? "text-[#8E94B7]"
                                : wPct >= 80
                                  ? "text-emerald-700"
                                  : "text-[#154be2]"
                            }`}
                          >
                            {vis}/{row.targetKiosks}
                          </div>
                          {row.wPogKg[wk] > 0 && (
                            <div className="text-[9px] text-[#646987] truncate">
                              -{formatOverviewVal(row.wPogKg[wk], localUseMt).valueStr}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className="text-[#646987]">
                      IN:{" "}
                      <strong className="text-[#154be2]">
                        +{formatOverviewVal(row.totalInKg, localUseMt).valueStr} {unitLabel}
                      </strong>
                    </span>
                    <span className="text-[#646987]">
                      POG:{" "}
                      <strong className="text-emerald-700">
                        -{formatOverviewVal(row.totalPogKg, localUseMt).valueStr} {unitLabel}
                      </strong>
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Desktop Table View (md+) */}
        <StickyHorizontalScroll className="hidden md:block">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="bg-[#fbfaff] border-b border-[#f0f1fa] text-[11px] font-bold text-[#646987]">
                <th className="px-5 py-3">PIC / Sales</th>
                <th className="px-3 py-3">Area</th>
                <th className="px-3 py-3 text-right">Target Kios</th>
                {WEEK_KEYS.map((wk) => (
                  <th key={wk} className="px-3 py-3 text-center">
                    {wk.toUpperCase()}
                  </th>
                ))}
                <th className="px-3 py-3 text-right">Check-In Bulan</th>
                <th className="px-3 py-3 text-right">Total IN ({unitLabel})</th>
                <th className="px-5 py-3 text-right">Total POG ({unitLabel})</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f0f1fa] text-xs">
              {picComplianceRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-5 py-8 text-center text-[#646987]">
                    Tidak ada data tim yang sesuai filter saat ini.
                  </td>
                </tr>
              ) : (
                picComplianceRows.map((row) => {
                  const pct =
                    row.targetKiosks > 0
                      ? Math.round((row.uniqueVisited / row.targetKiosks) * 100)
                      : 0;
                  const isActivePic = selectedPicFilter === row.pic;
                  return (
                    <tr
                      key={row.pic}
                      onClick={() =>
                        setSelectedPicFilter((prev) => (prev === row.pic ? "All" : row.pic))
                      }
                      className={`h-11 transition-colors cursor-pointer ${
                        isActivePic ? "bg-[#eef2ff]/60" : "hover:bg-[#fbfaff]"
                      }`}
                    >
                      <td className="px-5 py-2.5 font-semibold text-[#181a2c]">
                        {row.pic}
                      </td>
                      <td className="px-3 py-2.5 text-[#646987]">{row.area}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#181a2c]">
                        {row.targetKiosks}
                      </td>
                      {WEEK_KEYS.map((wk) => {
                        const vis = row.wVisited[wk];
                        const wPct =
                          row.targetKiosks > 0
                            ? Math.round((vis / row.targetKiosks) * 100)
                            : 0;
                        return (
                          <td key={wk} className="px-3 py-2.5 text-center font-mono tabular-nums">
                            <span
                              className={`font-semibold ${
                                vis === 0
                                  ? "text-[#8E94B7]"
                                  : wPct >= 80
                                    ? "text-emerald-700"
                                    : "text-[#154be2]"
                              }`}
                            >
                              {vis}/{row.targetKiosks}
                            </span>
                            {row.wPogKg[wk] > 0 && (
                              <span className="block text-[10px] text-[#646987]">
                                {formatOverviewVal(row.wPogKg[wk], localUseMt).valueStr}
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <span
                          className={`font-bold ${
                            pct >= 80
                              ? "text-emerald-700"
                              : pct > 0
                                ? "text-amber-700"
                                : "text-rose-600"
                          }`}
                        >
                          {row.uniqueVisited}/{row.targetKiosks} ({pct}%)
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#154be2]">
                        {formatOverviewVal(row.totalInKg, localUseMt).valueStr}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-700">
                        {formatOverviewVal(row.totalPogKg, localUseMt).valueStr}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </StickyHorizontalScroll>
      </div>

      {/* Section B2: Pencapaian Komitmen Mingguan per Area & Hybrid */}
      <div className="bg-white rounded-2xl border border-[#e6e7f7] overflow-clip">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#f0f1fa] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h2 className="text-sm font-bold text-[#181a2c]">
              Komitmen vs Actual Per Area & Hybrid ({activeMonthLabel})
            </h2>
            <p className="text-[11px] sm:text-xs text-[#646987] mt-0.5 tabular-nums">
              {activeMonthCommitments.length > 0
                ? `${activeMonthCommitments.length} baris target komitmen aktif · Satuan ${unitLabel}`
                : `Belum ada target komitmen tercatat untuk bulan ${activeMonthLabel}`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveSubPage("commitments")}
            className="h-9 sm:h-8 px-3.5 rounded-xl bg-[#f4f2ff] hover:bg-[#e6e7ff] text-[#154be2] text-xs font-semibold inline-flex items-center justify-center gap-1.5 self-start sm:self-auto whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[15px]">edit_note</span>
            {activeMonthCommitments.length > 0 ? "Kelola / Input Komitmen" : "Input Komitmen"}
          </button>
        </div>

        {activeMonthCommitments.length > 0 && (
          <>
            {/* Mobile Card View (< md) */}
            <div className="md:hidden divide-y divide-[#f0f1fa]">
              {activeMonthCommitments.map((c) => {
                const totC = c.w1 + c.w2 + c.w3 + c.w4;
                const totA = c.actual_w1 + c.actual_w2 + c.actual_w3 + c.actual_w4;
                const ach = totC > 0 ? Math.round((totA / totC) * 100) : 0;
                const weekPairs = [
                  { wk: "W1", commit: c.w1, act: c.actual_w1 },
                  { wk: "W2", commit: c.w2, act: c.actual_w2 },
                  { wk: "W3", commit: c.w3, act: c.actual_w3 },
                  { wk: "W4", commit: c.w4, act: c.actual_w4 },
                ];
                return (
                  <div key={`mob-cmt-${c.doc_id}`} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#181a2c] truncate">
                          {c.hybrid_name}
                        </div>
                        <div className="text-[11px] text-[#646987] mt-0.5 truncate">
                          {c.area} · {c.crop_type}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-mono tabular-nums font-bold shrink-0 ${
                          ach >= 100
                            ? "text-emerald-700"
                            : ach >= 60
                              ? "text-[#154be2]"
                              : "text-amber-700"
                        }`}
                      >
                        {ach}%
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 bg-[#fbfaff] border border-[#eceefe] rounded-xl p-2 text-center font-mono tabular-nums">
                      {weekPairs.map((wp) => (
                        <div key={`mob-cmt-${c.doc_id}-${wp.wk}`} className="min-w-0">
                          <div className="text-[9.5px] font-sans font-bold text-[#8E94B7]">
                            {wp.wk}
                          </div>
                          <div className="text-[10.5px] font-bold text-emerald-700 truncate">
                            {formatOverviewVal(wp.act, localUseMt).valueStr}
                          </div>
                          <div className="text-[9px] text-[#646987] truncate">
                            /{formatOverviewVal(wp.commit, localUseMt).valueStr}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-[#646987]">
                        Target:{" "}
                        <strong className="text-[#154be2]">
                          {formatOverviewVal(totC, localUseMt).valueStr} {unitLabel}
                        </strong>
                      </span>
                      <span className="text-[#646987]">
                        Actual:{" "}
                        <strong className="text-emerald-700">
                          {formatOverviewVal(totA, localUseMt).valueStr} {unitLabel}
                        </strong>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View (md+) */}
            <StickyHorizontalScroll className="hidden md:block">
              <table className="w-full text-left border-collapse min-w-[920px] text-xs">
                <thead>
                  <tr className="bg-[#fbfaff] border-b border-[#f0f1fa] text-[11px] font-bold text-[#646987]">
                    <th className="px-5 py-3">Area</th>
                    <th className="px-3 py-3">Hybrid & Crops</th>
                    {WEEK_KEYS.map((wk) => (
                      <th key={wk} className="px-3 py-3 text-right">
                        {wk.toUpperCase()} (Komit / Act)
                      </th>
                    ))}
                    <th className="px-3 py-3 text-right">Total Komit</th>
                    <th className="px-3 py-3 text-right">Total Actual</th>
                    <th className="px-5 py-3 text-right">Pencapaian</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f1fa]">
                  {activeMonthCommitments.map((c) => {
                    const totC = c.w1 + c.w2 + c.w3 + c.w4;
                    const totA = c.actual_w1 + c.actual_w2 + c.actual_w3 + c.actual_w4;
                    const ach = totC > 0 ? Math.round((totA / totC) * 100) : 0;
                    return (
                      <tr key={c.doc_id} className="h-11 hover:bg-[#fbfaff] transition-colors">
                        <td className="px-5 py-2.5 font-semibold text-[#181a2c] whitespace-nowrap">
                          {c.area}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="font-bold text-[#181a2c]">{c.hybrid_name}</span>
                          <span className="text-[#646987] ml-1.5">· {c.crop_type}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-[#434655]">{formatOverviewVal(c.w1, localUseMt).valueStr}</span>
                          <span className="text-[#8E94B7]"> / </span>
                          <span className="font-semibold text-emerald-700">
                            {formatOverviewVal(c.actual_w1, localUseMt).valueStr}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-[#434655]">{formatOverviewVal(c.w2, localUseMt).valueStr}</span>
                          <span className="text-[#8E94B7]"> / </span>
                          <span className="font-semibold text-emerald-700">
                            {formatOverviewVal(c.actual_w2, localUseMt).valueStr}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-[#434655]">{formatOverviewVal(c.w3, localUseMt).valueStr}</span>
                          <span className="text-[#8E94B7]"> / </span>
                          <span className="font-semibold text-emerald-700">
                            {formatOverviewVal(c.actual_w3, localUseMt).valueStr}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-[#434655]">{formatOverviewVal(c.w4, localUseMt).valueStr}</span>
                          <span className="text-[#8E94B7]"> / </span>
                          <span className="font-semibold text-emerald-700">
                            {formatOverviewVal(c.actual_w4, localUseMt).valueStr}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#154be2]">
                          {formatOverviewVal(totC, localUseMt).valueStr}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-700">
                          {formatOverviewVal(totA, localUseMt).valueStr}
                        </td>
                        <td className="px-5 py-2.5 text-right font-mono tabular-nums font-bold">
                          <span
                            className={
                              ach >= 100
                                ? "text-emerald-700"
                                : ach >= 60
                                  ? "text-[#154be2]"
                                  : "text-amber-700"
                            }
                          >
                            {ach}%
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </StickyHorizontalScroll>
          </>
        )}
      </div>

      {/* Section C: Partner / Kios, Hybrid (No Lot) & Lot Weekly Matrix */}
      <div className="bg-white rounded-2xl border border-[#e6e7f7] overflow-clip">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#f0f1fa] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#181a2c]">
              Matriks Monitoring Per Minggu ({activeMonthLabel})
            </h2>
            <p className="text-[11px] sm:text-xs text-[#646987] mt-0.5 tabular-nums">
              {viewMode === "kiosk"
                ? `${displayedKiosks.length} Kios ditampilkan · Tap untuk rincian per Hybrid`
                : viewMode === "hybrid"
                  ? `${displayedHybrids.length} Laporan Mitra + Hybrid (W1–W4) & status rekonsiliasi`
                  : `${displayedLots.length} Lot akhir bulan ditampilkan`}
            </p>
          </div>

          <div className="grid grid-cols-3 sm:inline-flex items-center p-1 bg-[#f4f2ff] rounded-xl w-full sm:w-auto gap-1 sm:gap-0.5">
            <button
              type="button"
              onClick={() => setViewMode("kiosk")}
              className={`px-2 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-w-0 flex items-center justify-center cursor-pointer ${
                viewMode === "kiosk"
                  ? "bg-white text-[#154be2] shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              <span className="sm:hidden">Per Kios</span>
              <span className="hidden sm:inline">Per Kios / Partner</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("hybrid")}
              className={`px-2 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-w-0 flex items-center justify-center cursor-pointer ${
                viewMode === "hybrid"
                  ? "bg-white text-[#154be2] shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              <span className="sm:hidden">Per Hybrid</span>
              <span className="hidden sm:inline">Per Hybrid (Mingguan)</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("lot")}
              className={`px-2 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-w-0 flex items-center justify-center cursor-pointer ${
                viewMode === "lot"
                  ? "bg-white text-[#154be2] shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              <span className="sm:hidden">Per Lot</span>
              <span className="hidden sm:inline">Detail Per Lot (Akhir Bln)</span>
            </button>
          </div>
        </div>

        {viewMode === "kiosk" ? (
          <>
            {/* Mobile Card List: Per Kios (< md) */}
            <div className="md:hidden divide-y divide-[#f0f1fa]">
              {displayedKiosks.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-[#646987]">
                  Tidak ada kios yang cocok dengan filter yang dipilih.
                </div>
              ) : (
                displayedKiosks.map((k) => {
                  const isExpanded = !!expandedKiosks[k.partnerKey];
                  const canExpand = k.hybrids.length > 0 || k.lots.length > 0;
                  return (
                    <div key={`mob-kiosk-${k.partnerKey}`} className="bg-white">
                      <div
                        onClick={() => canExpand && toggleKioskExpand(k.partnerKey)}
                        className={`p-3.5 space-y-2.5 ${canExpand ? "cursor-pointer active:bg-[#fbfaff]" : ""}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-1.5 min-w-0 flex-1">
                            {canExpand && (
                              <span className="material-symbols-outlined text-[18px] text-[#154be2] mt-0.5 shrink-0">
                                {isExpanded ? "keyboard_arrow_down" : "keyboard_arrow_right"}
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#181a2c] leading-snug break-words">
                                {k.kiosk}
                              </div>
                              <div className="text-[11px] text-[#646987] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                <span>{k.category}</span>
                                <span aria-hidden="true">·</span>
                                <span className="truncate max-w-[120px]">{k.pic}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {k.hybridCount} hyb / {k.lotCount} lot
                                </span>
                              </div>
                              {k.mismatchHybridCount > 0 && (
                                <div className="mt-1 text-[10.5px] font-bold text-rose-600">
                                  {k.mismatchHybridCount} Hybrid Selisih
                                </div>
                              )}
                            </div>
                          </div>

                          {onSelectPartnerForInput && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleJumpToInput(k.kiosk);
                              }}
                              className="h-9 px-3 rounded-xl border border-[#e2e8f0] hover:border-[#154be2] text-[#154be2] bg-[#fbfaff] text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              Input
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-4 gap-1.5 bg-[#fbfaff] border border-[#eceefe] rounded-xl p-2 text-center font-mono tabular-nums">
                          {WEEK_KEYS.map((wk) => {
                            const kw = k.weeks[wk];
                            return (
                              <div
                                key={`mob-k-${k.partnerKey}-${wk}`}
                                className={`min-w-0 rounded-lg py-0.5 ${
                                  selectedWeek === wk ? "bg-[#eef2ff]" : ""
                                }`}
                              >
                                <div className="text-[9.5px] font-sans font-bold text-[#8E94B7]">
                                  {wk.toUpperCase()}
                                </div>
                                {kw.visited ? (
                                  <>
                                    <div className="text-[10px] font-bold text-[#154be2] truncate">
                                      +{formatOverviewVal(kw.inKg, localUseMt).valueStr}
                                    </div>
                                    <div className="text-[10px] font-bold text-emerald-700 truncate">
                                      -{formatOverviewVal(kw.pogKg, localUseMt).valueStr}
                                    </div>
                                  </>
                                ) : (
                                  <div className="text-[10px] text-[#8E94B7] py-1">-</div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-[#f0f1fa] text-[10.5px] font-mono tabular-nums">
                          <div className="min-w-0">
                            <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                              Opening
                            </span>
                            <span className="font-semibold text-[#434655] block truncate">
                              {formatOverviewVal(k.monthOpeningKg, localUseMt).valueStr}
                            </span>
                          </div>
                          <div className="min-w-0">
                            <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                              Total IN
                            </span>
                            <span className="font-semibold text-[#154be2] block truncate">
                              +{formatOverviewVal(k.totalInKg, localUseMt).valueStr}
                            </span>
                          </div>
                          <div className="min-w-0">
                            <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                              Total POG
                            </span>
                            <span className="font-bold text-emerald-700 block truncate">
                              -{formatOverviewVal(k.totalPogKg, localUseMt).valueStr}
                            </span>
                          </div>
                          <div className="min-w-0 text-right">
                            <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                              Real Stock
                            </span>
                            <span className="font-bold text-[#181a2c] block truncate">
                              {formatOverviewVal(k.endingKg, localUseMt).valueStr} {unitLabel}
                            </span>
                          </div>
                        </div>
                      </div>

                      {isExpanded && k.hybrids.length > 0 && (
                        <div className="bg-[#fbfaff] px-3.5 pb-3.5 pt-1 space-y-2 border-t border-[#f0f1fa]">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[#646987] pt-1">
                            Rincian Per Hybrid ({k.hybrids.length})
                          </div>
                          {k.hybrids.map((hyb) => {
                            const rec = hyb.reconciliation;
                            return (
                              <div
                                key={`mob-k-hyb-${hyb.pairKey}`}
                                className="bg-white rounded-xl border border-[#e6e7f7] p-2.5 space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-[#181a2c] truncate">
                                      {hyb.hybridName}
                                    </div>
                                    <div className="text-[10.5px] text-[#646987]">
                                      {hyb.crops} · {hyb.lotCount} lot
                                    </div>
                                  </div>
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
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
                                      ? "Reconciled"
                                      : rec.status === "mismatch"
                                        ? `Selisih ${rec.selisihLotKg > 0 ? "+" : ""}${rec.selisihLotKg} Kg`
                                        : rec.status === "open"
                                          ? "Open"
                                          : "Belum Mingguan"}
                                  </span>
                                </div>

                                <div className="grid grid-cols-4 gap-1 text-center font-mono tabular-nums bg-[#fbfaff] rounded-lg p-1.5">
                                  {WEEK_KEYS.map((wk) => {
                                    const hw = hyb.weeks[wk];
                                    return (
                                      <div key={`mob-kh-${hyb.pairKey}-${wk}`} className="min-w-0">
                                        <div className="text-[9px] font-sans font-bold text-[#8E94B7]">
                                          {wk.toUpperCase()}
                                        </div>
                                        {hw.hasData ? (
                                          <div className="text-[9.5px] leading-tight">
                                            <div className="text-[#154be2] font-semibold truncate">
                                              +{formatOverviewVal(hw.inKg, localUseMt).valueStr}
                                            </div>
                                            <div className="text-emerald-700 font-semibold truncate">
                                              -{formatOverviewVal(hw.pogKg, localUseMt).valueStr}
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="text-[10px] text-[#8E94B7]">-</div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>

                                <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums text-[#646987]">
                                  <span>
                                    Open: {formatOverviewVal(hyb.monthOpeningKg, localUseMt).valueStr}
                                  </span>
                                  <span>
                                    Stock:{" "}
                                    <strong className="text-[#181a2c]">
                                      {formatOverviewVal(hyb.endingKg, localUseMt).valueStr} {unitLabel}
                                    </strong>
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table: Per Kios (md+) */}
            <StickyHorizontalScroll className="hidden md:block">
              <table className="w-full text-left border-collapse min-w-[980px]">
              <thead>
                <tr className="bg-[#fbfaff] border-b border-[#f0f1fa] text-[11px] font-bold text-[#646987]">
                  <th className="sticky left-0 z-10 bg-[#fbfaff] px-5 py-3 border-r border-[#f0f1fa] min-w-[230px]">
                    Partner / Kios
                  </th>
                  <th className="px-3 py-3 text-right">Opening ({unitLabel})</th>
                  {WEEK_KEYS.map((wk) => (
                    <th
                      key={wk}
                      className={`px-3 py-3 text-center min-w-[120px] ${
                        selectedWeek === wk ? "bg-[#eef2ff]/70 text-[#154be2]" : ""
                      }`}
                    >
                      <div>{wk.toUpperCase()}</div>
                      <div className="text-[10px] font-normal text-[#8E94B7] font-mono">
                        {formatWeekRangeShort(weekRanges[wk])}
                      </div>
                    </th>
                  ))}
                  <th className="px-3 py-3 text-right">Total IN</th>
                  <th className="px-3 py-3 text-right">Total POG</th>
                  <th className="px-3 py-3 text-right">Idle Akhir</th>
                  <th className="px-3 py-3 text-right">Real Stock</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f1fa] text-xs">
                {displayedKiosks.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-5 py-10 text-center text-[#646987]">
                      Tidak ada kios yang cocok dengan filter yang dipilih.
                    </td>
                  </tr>
                ) : (
                  displayedKiosks.map((k) => {
                    const isExpanded = !!expandedKiosks[k.partnerKey];
                    const canExpand = k.hybrids.length > 0 || k.lots.length > 0;
                    return (
                      <React.Fragment key={k.partnerKey}>
                        <tr
                          onClick={() => canExpand && toggleKioskExpand(k.partnerKey)}
                          className={`transition-colors ${
                            canExpand ? "cursor-pointer hover:bg-[#fbfaff]" : ""
                          }`}
                        >
                          <td className="sticky left-0 z-10 bg-white px-5 py-3 border-r border-[#f0f1fa]">
                            <div className="flex items-start gap-2">
                              {canExpand && (
                                <span className="material-symbols-outlined text-[18px] text-[#154be2] mt-0.5 shrink-0">
                                  {isExpanded ? "keyboard_arrow_down" : "keyboard_arrow_right"}
                                </span>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-[#181a2c] truncate max-w-[190px]">
                                  {k.kiosk}
                                </div>
                                <div className="text-[11px] text-[#646987] flex items-center gap-1.5 mt-0.5 truncate max-w-[210px]">
                                  <span>{k.category}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate">{k.pic}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {k.hybridCount} hyb / {k.lotCount} lot
                                  </span>
                                </div>
                                {k.mismatchHybridCount > 0 && (
                                  <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                                    {k.mismatchHybridCount} Hybrid Selisih
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-[#434655] font-semibold">
                            {formatOverviewVal(k.monthOpeningKg, localUseMt).valueStr}
                          </td>
                          {WEEK_KEYS.map((wk) => {
                            const kw = k.weeks[wk];
                            return (
                              <td
                                key={wk}
                                className={`px-3 py-2.5 text-center font-mono tabular-nums ${
                                  selectedWeek === wk ? "bg-[#eef2ff]/35" : ""
                                }`}
                              >
                                {kw.visited ? (
                                  <div className="space-y-0.5">
                                    <div className="text-[10px] font-semibold text-emerald-700">
                                      {kw.visitDate ? fmtShortVisitDate(kw.visitDate) : "Terinput"}
                                    </div>
                                    <div className="text-[11px] font-bold text-[#181a2c]">
                                      <span className="text-[#154be2]">
                                        +{formatOverviewVal(kw.inKg, localUseMt).valueStr}
                                      </span>
                                      {" / "}
                                      <span className="text-emerald-700">
                                        -{formatOverviewVal(kw.pogKg, localUseMt).valueStr}
                                      </span>
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-[#8E94B7]">
                                    Belum Input
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-[#154be2]">
                            {formatOverviewVal(k.totalInKg, localUseMt).valueStr}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-emerald-700">
                            {formatOverviewVal(k.totalPogKg, localUseMt).valueStr}
                          </td>
                          <td
                            className={`px-3 py-3 text-right font-mono tabular-nums font-semibold ${
                              k.idleKg < 0 ? "text-rose-600" : "text-amber-700"
                            }`}
                          >
                            {formatOverviewVal(k.idleKg, localUseMt).valueStr}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-[#181a2c]">
                            {formatOverviewVal(k.endingKg, localUseMt).valueStr}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {onSelectPartnerForInput && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleJumpToInput(k.kiosk);
                                }}
                                className="px-3 py-1.5 rounded-lg border border-[#e2e8f0] hover:border-[#154be2] hover:text-[#154be2] text-xs font-semibold text-[#434655] transition-colors cursor-pointer"
                              >
                                Input
                              </button>
                            )}
                          </td>
                        </tr>

                        {isExpanded && k.hybrids.length > 0 && (
                          <tr className="bg-[#fbfaff]">
                            <td colSpan={11} className="px-5 py-3">
                              <div className="border border-[#e6e7f7] rounded-xl bg-white overflow-x-auto">
                                <table className="w-full text-left border-collapse min-w-[920px]">
                                  <thead>
                                    <tr className="border-b border-[#f0f1fa] text-[10px] font-bold text-[#8E94B7] bg-[#fbfaff]">
                                      <th className="px-3.5 py-2">Hybrid (Laporan W1–W4 Tanpa Lot)</th>
                                      <th className="px-3 py-2 text-right">Opening</th>
                                      {WEEK_KEYS.map((wk) => (
                                        <th key={wk} className="px-3 py-2 text-center">
                                          {wk.toUpperCase()} (IN / POG)
                                        </th>
                                      ))}
                                      <th className="px-3 py-2 text-center">Rekonsiliasi Akhir Bln</th>
                                      <th className="px-3.5 py-2 text-right">Real Stock</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#f4f5fc] text-[11px]">
                                    {k.hybrids.map((hyb) => {
                                      const rec = hyb.reconciliation;
                                      return (
                                        <tr key={hyb.pairKey} className="h-10">
                                          <td className="px-3.5 py-1.5">
                                            <span className="font-bold text-[#181a2c]">
                                              {hyb.hybridName}
                                            </span>
                                            <span className="text-[#646987] ml-1.5">
                                              · {hyb.crops} ({hyb.lotCount} lot)
                                            </span>
                                          </td>
                                          <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[#434655]">
                                            {formatOverviewVal(hyb.monthOpeningKg, localUseMt).valueStr}
                                          </td>
                                          {WEEK_KEYS.map((wk) => {
                                            const hw = hyb.weeks[wk];
                                            return (
                                              <td
                                                key={wk}
                                                className="px-3 py-1.5 text-center font-mono tabular-nums"
                                              >
                                                {hw.hasData ? (
                                                  <span>
                                                    <span className="text-[#154be2] font-semibold">
                                                      +{formatOverviewVal(hw.inKg, localUseMt).valueStr}
                                                    </span>
                                                    {" / "}
                                                    <span className="text-emerald-700 font-semibold">
                                                      -{formatOverviewVal(hw.pogKg, localUseMt).valueStr}
                                                    </span>
                                                  </span>
                                                ) : (
                                                  <span className="text-[#8E94B7]">-</span>
                                                )}
                                              </td>
                                            );
                                          })}
                                          <td className="px-3 py-1.5 text-center">
                                            <span
                                              className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${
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
                                                ? "Reconciled"
                                                : rec.status === "mismatch"
                                                  ? `Selisih ${rec.selisihLotKg > 0 ? "+" : ""}${rec.selisihLotKg} Kg`
                                                  : rec.status === "open"
                                                    ? "Open"
                                                    : "Belum Mingguan"}
                                            </span>
                                          </td>
                                          <td className="px-3.5 py-1.5 text-right font-mono tabular-nums font-bold text-[#181a2c]">
                                            {formatOverviewVal(hyb.endingKg, localUseMt).valueStr}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </StickyHorizontalScroll>
          </>
        ) : viewMode === "hybrid" ? (
          <>
            {/* Mobile Card List: Per Hybrid (< md) */}
            <div className="md:hidden divide-y divide-[#f0f1fa]">
              {displayedHybrids.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-[#646987]">
                  Tidak ada laporan Mitra + Hybrid yang cocok dengan filter saat ini.
                </div>
              ) : (
                displayedHybrids.map((hyb) => {
                  const rec = hyb.reconciliation;
                  return (
                    <div key={`mob-hyb-${hyb.pairKey}`} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#181a2c] truncate">
                            {hyb.hybridName}
                          </div>
                          <div className="text-[11px] text-[#646987] mt-0.5 truncate">
                            {hyb.kiosk} · {hyb.pic}
                          </div>
                          <div className="text-[10.5px] text-[#8E94B7]">
                            {hyb.crops} · {hyb.lotCount} lot
                          </div>
                        </div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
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
                            ? "Reconciled"
                            : rec.status === "mismatch"
                              ? `Selisih ${rec.selisihLotKg > 0 ? "+" : ""}${rec.selisihLotKg} Kg`
                              : rec.status === "open"
                                ? "Open"
                                : "Belum Mingguan"}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 bg-[#fbfaff] border border-[#eceefe] rounded-xl p-2 text-center font-mono tabular-nums">
                        {WEEK_KEYS.map((wk) => {
                          const hw = hyb.weeks[wk];
                          return (
                            <div
                              key={`mob-hyb-${hyb.pairKey}-${wk}`}
                              className={`min-w-0 rounded-lg py-0.5 ${
                                selectedWeek === wk ? "bg-[#eef2ff]" : ""
                              }`}
                            >
                              <div className="text-[9.5px] font-sans font-bold text-[#8E94B7]">
                                {wk.toUpperCase()}
                              </div>
                              {hw.hasData ? (
                                <>
                                  <div className="text-[10px] font-semibold text-[#154be2] truncate">
                                    +{formatOverviewVal(hw.inKg, localUseMt).valueStr}
                                  </div>
                                  <div className="text-[10px] font-semibold text-emerald-700 truncate">
                                    -{formatOverviewVal(hw.pogKg, localUseMt).valueStr}
                                  </div>
                                </>
                              ) : (
                                <div className="text-[10px] text-[#8E94B7] py-1">-</div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-[#f0f1fa] text-[10.5px] font-mono tabular-nums">
                        <div className="min-w-0">
                          <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                            Opening
                          </span>
                          <span className="font-semibold text-[#434655] block truncate">
                            {formatOverviewVal(hyb.monthOpeningKg, localUseMt).valueStr}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                            Mingguan
                          </span>
                          <span className="font-semibold block truncate">
                            <span className="text-[#154be2]">
                              +{formatOverviewVal(rec.weeklyInKg, localUseMt).valueStr}
                            </span>
                            {" / "}
                            <span className="text-emerald-700">
                              -{formatOverviewVal(rec.weeklyPogKg, localUseMt).valueStr}
                            </span>
                          </span>
                        </div>
                        <div className="min-w-0 text-right">
                          <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                            Real Stock
                          </span>
                          <span className="font-bold text-[#181a2c] block truncate">
                            {formatOverviewVal(hyb.endingKg, localUseMt).valueStr} {unitLabel}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table: Per Hybrid (md+) */}
            <StickyHorizontalScroll className="hidden md:block">
              <table className="w-full text-left border-collapse min-w-[1100px]">
                <thead>
                  <tr className="bg-[#fbfaff] border-b border-[#f0f1fa] text-[11px] font-bold text-[#646987]">
                    <th className="sticky left-0 z-10 bg-[#fbfaff] px-5 py-3 border-r border-[#f0f1fa] min-w-[190px]">
                      Hybrid & Crop
                    </th>
                    <th className="px-3 py-3">Partner / Kios</th>
                    <th className="px-3 py-3">PIC</th>
                    <th className="px-3 py-3 text-right">Opening ({unitLabel})</th>
                    {WEEK_KEYS.map((wk) => (
                      <th key={wk} className="px-3 py-3 text-center">
                        {wk.toUpperCase()} (IN / POG)
                      </th>
                    ))}
                    <th className="px-3 py-3 text-right">Mingguan IN/POG</th>
                    <th className="px-3 py-3 text-right">Lot Akhir Bln</th>
                    <th className="px-3 py-3 text-center">Status Rekonsiliasi</th>
                    <th className="px-4 py-3 text-right">Real Stock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f1fa] text-xs">
                  {displayedHybrids.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-5 py-10 text-center text-[#646987]">
                        Tidak ada laporan Mitra + Hybrid yang cocok dengan filter saat ini.
                      </td>
                    </tr>
                  ) : (
                    displayedHybrids.map((hyb) => {
                      const rec = hyb.reconciliation;
                      return (
                        <tr key={hyb.pairKey} className="h-11 hover:bg-[#fbfaff] transition-colors">
                          <td className="sticky left-0 z-10 bg-white px-5 py-2.5 border-r border-[#f0f1fa]">
                            <div className="font-bold text-[#181a2c]">{hyb.hybridName}</div>
                            <div className="text-[11px] text-[#646987]">
                              {hyb.crops} · {hyb.lotCount} lot
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-[#181a2c]">
                            {hyb.kiosk}
                          </td>
                          <td className="px-3 py-2.5 text-[#646987]">{hyb.pic}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#434655]">
                            {formatOverviewVal(hyb.monthOpeningKg, localUseMt).valueStr}
                          </td>
                          {WEEK_KEYS.map((wk) => {
                            const hw = hyb.weeks[wk];
                            return (
                              <td
                                key={wk}
                                className={`px-3 py-2.5 text-center font-mono tabular-nums ${
                                  selectedWeek === wk ? "bg-[#eef2ff]/35" : ""
                                }`}
                              >
                                {hw.hasData ? (
                                  <div>
                                    <div className="text-[10px] text-[#646987]">
                                      {hw.visitDate ? fmtShortVisitDate(hw.visitDate) : "Input"}
                                    </div>
                                    <div className="font-semibold">
                                      <span className="text-[#154be2]">
                                        +{formatOverviewVal(hw.inKg, localUseMt).valueStr}
                                      </span>
                                      {" / "}
                                      <span className="text-emerald-700">
                                        -{formatOverviewVal(hw.pogKg, localUseMt).valueStr}
                                      </span>
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-[#8E94B7]">-</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                            <span className="text-[#154be2]">
                              +{formatOverviewVal(rec.weeklyInKg, localUseMt).valueStr}
                            </span>
                            {" / "}
                            <span className="text-emerald-700">
                              -{formatOverviewVal(rec.weeklyPogKg, localUseMt).valueStr}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                            <span className="text-[#154be2]">
                              +{formatOverviewVal(rec.lotInKg, localUseMt).valueStr}
                            </span>
                            {" / "}
                            <span className="text-emerald-700">
                              -{formatOverviewVal(rec.lotPogKg, localUseMt).valueStr}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${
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
                                ? "Reconciled"
                                : rec.status === "mismatch"
                                  ? `Selisih ${rec.selisihLotKg > 0 ? "+" : ""}${rec.selisihLotKg} Kg`
                                  : rec.status === "open"
                                    ? "Open"
                                    : "Belum Mingguan"}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-[#181a2c]">
                            {formatOverviewVal(hyb.endingKg, localUseMt).valueStr}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </StickyHorizontalScroll>
          </>
        ) : (
          <>
            {/* Mobile Card List: Per Lot (< md) */}
            <div className="md:hidden divide-y divide-[#f0f1fa]">
              {displayedLots.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-[#646987]">
                  Tidak ada lot aktif yang cocok dengan filter saat ini.
                </div>
              ) : (
                displayedLots.map((lot) => (
                  <div key={`mob-lot-${lot.rowKey}`} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-bold text-[#181a2c] truncate">
                          {lot.lot}
                        </div>
                        <div className="text-[11px] font-semibold text-[#434655] truncate">
                          {lot.hybrid} · Aging {lot.aging} bln
                        </div>
                        <div className="text-[10.5px] text-[#646987] truncate">
                          {lot.kiosk} · {lot.pic}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                          Real Stock
                        </span>
                        <span className="text-xs font-bold text-[#181a2c]">
                          {formatOverviewVal(lot.latestEndingKg, localUseMt).valueStr} {unitLabel}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 bg-[#fbfaff] border border-[#eceefe] rounded-xl p-2 text-center font-mono tabular-nums">
                      {WEEK_KEYS.map((wk) => {
                        const lw = lot.weeks[wk];
                        return (
                          <div
                            key={`mob-lot-${lot.rowKey}-${wk}`}
                            className={`min-w-0 rounded-lg py-0.5 ${
                              selectedWeek === wk ? "bg-[#eef2ff]" : ""
                            }`}
                          >
                            <div className="text-[9.5px] font-sans font-bold text-[#8E94B7]">
                              {wk.toUpperCase()}
                            </div>
                            {lw.hasData ? (
                              <>
                                <div className="text-[10px] font-semibold text-[#154be2] truncate">
                                  +{formatOverviewVal(lw.inKg, localUseMt).valueStr}
                                </div>
                                <div className="text-[10px] font-semibold text-emerald-700 truncate">
                                  -{formatOverviewVal(lw.pogKg, localUseMt).valueStr}
                                </div>
                              </>
                            ) : (
                              <div className="text-[10px] text-[#8E94B7] py-1">-</div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-[#f0f1fa] text-[10.5px] font-mono tabular-nums">
                      <div className="min-w-0">
                        <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                          Open
                        </span>
                        <span className="font-semibold text-[#434655] block truncate">
                          {formatOverviewVal(lot.monthOpeningKg, localUseMt).valueStr}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                          Total IN
                        </span>
                        <span className="font-semibold text-[#154be2] block truncate">
                          +{formatOverviewVal(lot.totalWeeklyInKg, localUseMt).valueStr}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                          Total POG
                        </span>
                        <span className="font-bold text-emerald-700 block truncate">
                          -{formatOverviewVal(lot.totalWeeklyPogKg, localUseMt).valueStr}
                        </span>
                      </div>
                      <div className="min-w-0 text-right">
                        <span className="block text-[9px] font-sans font-semibold text-[#8E94B7] uppercase">
                          Idle Akhir
                        </span>
                        <span
                          className={`font-semibold block truncate ${
                            lot.latestIdleKg < 0 ? "text-rose-600" : "text-amber-700"
                          }`}
                        >
                          {formatOverviewVal(lot.latestIdleKg, localUseMt).valueStr}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop Table: Per Lot (md+) */}
            <StickyHorizontalScroll className="hidden md:block">
              <table className="w-full text-left border-collapse min-w-[1040px]">
                <thead>
                  <tr className="bg-[#fbfaff] border-b border-[#f0f1fa] text-[11px] font-bold text-[#646987]">
                    <th className="sticky left-0 z-10 bg-[#fbfaff] px-5 py-3 border-r border-[#f0f1fa] min-w-[210px]">
                      Nomor Lot & Hybrid
                    </th>
                    <th className="px-3 py-3">Partner / Kios</th>
                    <th className="px-3 py-3">PIC</th>
                    <th className="px-3 py-3 text-right">Opening ({unitLabel})</th>
                    {WEEK_KEYS.map((wk) => (
                      <th key={wk} className="px-3 py-3 text-center">
                        {wk.toUpperCase()} (IN / POG)
                      </th>
                    ))}
                    <th className="px-3 py-3 text-right">Total IN</th>
                    <th className="px-3 py-3 text-right">Total POG</th>
                    <th className="px-3 py-3 text-right">Idle Akhir</th>
                    <th className="px-4 py-3 text-right">Real Stock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f1fa] text-xs">
                  {displayedLots.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-5 py-10 text-center text-[#646987]">
                        Tidak ada lot aktif yang cocok dengan filter saat ini.
                      </td>
                    </tr>
                  ) : (
                    displayedLots.map((lot) => (
                      <tr key={lot.rowKey} className="h-11 hover:bg-[#fbfaff] transition-colors">
                        <td className="sticky left-0 z-10 bg-white px-5 py-2.5 border-r border-[#f0f1fa]">
                          <div className="font-mono font-bold text-[#181a2c]">
                            {lot.lot}
                          </div>
                          <div className="text-[11px] text-[#646987] truncate max-w-[190px]">
                            {lot.hybrid} · Aging {lot.aging} bln
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-[#181a2c]">
                          {lot.kiosk}
                        </td>
                        <td className="px-3 py-2.5 text-[#646987]">{lot.pic}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#434655]">
                          {formatOverviewVal(lot.monthOpeningKg, localUseMt).valueStr}
                        </td>
                        {WEEK_KEYS.map((wk) => {
                          const lw = lot.weeks[wk];
                          return (
                            <td
                              key={wk}
                              className={`px-3 py-2.5 text-center font-mono tabular-nums ${
                                selectedWeek === wk ? "bg-[#eef2ff]/35" : ""
                              }`}
                            >
                              {lw.hasData ? (
                                <div>
                                  <div className="text-[10px] text-[#646987]">
                                    {lw.visitDate ? fmtShortVisitDate(lw.visitDate) : "Input"}
                                  </div>
                                  <div className="font-semibold">
                                    <span className="text-[#154be2]">
                                      +{formatOverviewVal(lw.inKg, localUseMt).valueStr}
                                    </span>
                                    {" / "}
                                    <span className="text-emerald-700">
                                      -{formatOverviewVal(lw.pogKg, localUseMt).valueStr}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[#8E94B7]">-</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#154be2]">
                          {formatOverviewVal(lot.totalWeeklyInKg, localUseMt).valueStr}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-700">
                          {formatOverviewVal(lot.totalWeeklyPogKg, localUseMt).valueStr}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold ${
                            lot.latestIdleKg < 0 ? "text-rose-600" : "text-amber-700"
                          }`}
                        >
                          {formatOverviewVal(lot.latestIdleKg, localUseMt).valueStr}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-[#181a2c]">
                          {formatOverviewVal(lot.latestEndingKg, localUseMt).valueStr}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </StickyHorizontalScroll>
          </>
        )}
      </div>
        </>
      )}
    </div>
  );
}
