import {
  cleanForMatch,
  extractExpFromLot,
  formatDateToAppFormat,
  getValidCategory,
  safeParseFloat,
} from "./formatters";
import { MONTH_KEYS } from "./constants";

export type DivisionStrict = "Field Corn" | "Fresh Corn" | "Vegetables";

export type OpnameUpdatedBy = "admin" | "sales";

export type WeekKey = "w1" | "w2" | "w3" | "w4";

export const WEEK_KEYS: WeekKey[] = ["w1", "w2", "w3", "w4"];

export type FiscalMonthKey =
  | "apr"
  | "mei"
  | "jun"
  | "jul"
  | "ags"
  | "sep"
  | "okt"
  | "nov"
  | "des"
  | "jan"
  | "feb"
  | "mar";

export const normalizeOpnameUpdatedBy = (raw: any): OpnameUpdatedBy =>
  String(raw || "").trim().toLowerCase() === "admin" ? "admin" : "sales";

export interface WeeklyOpnameCell {
  in: number;
  idle: number;
  pog: number;
  visit_date: string;
  updated_by: OpnameUpdatedBy;
}

export interface MonthlyOpnameCell {
  stock: number;
  updated_by: OpnameUpdatedBy;
}

export interface WeekRange {
  start: string;
  end: string;
}

export type MonthWeekConfig = Record<WeekKey, WeekRange>;

export interface WeekConfigFsDoc {
  doc_id: string;
  crop_year: string;
  months: Record<FiscalMonthKey, MonthWeekConfig>;
}

export interface WeeklyCommitmentFsDoc {
  doc_id: string;
  area: string;
  crop_type: DivisionStrict;
  hybrid_name: string;
  month_key: FiscalMonthKey;
  w1: number;
  w2: number;
  w3: number;
  w4: number;
  actual_w1: number;
  actual_w2: number;
  actual_w3: number;
  actual_w4: number;
}

export interface EmployeeFsDoc {
  doc_id: string;
  username: string;
  full_name: string;
  position: string;
  role_level: number;
  upline_id: string | null;
  subordinate_ids: string[];
  access_scope_ids: string[];
  division_group: DivisionStrict | "All";
  province: string;
  area: string;
  status: "Aktif" | "Nonaktif";
  picEmail?: string | null;
  password?: string;
  _raw?: any;
  _password?: string;
}

export interface PartnerFsDoc {
  doc_id: string;
  partner_name: string;
  category: string;
  pic_employee_id: string | null;
  pic_name: string;
  division_group: DivisionStrict;
  province: string;
  area: string;
  picEmail?: string | null;
  _raw?: any;
}

export interface HybridFsDoc {
  doc_id: string;
  hybrid_name: string;
  sku?: string | null;
  crop_type: DivisionStrict;
}

export interface LotFsDoc {
  doc_id: string;
  hybrid_id: string | null;
  sku?: string | null;
  shipping_date: string;
  exp_date: string;
  initial_dr_kg: number;
}

export interface DrShipmentFsDoc {
  doc_id: string;
  shipping_date: string;
  partner_name?: string | null;
  partner_id: string | null;
  lot_no: string;
  sku?: string | null;
  exp_date: string;
  shipped_qty_kg: number;
}

export interface OpnameLogFsDoc {
  doc_id: string;
  _key: string;
  partner_id: string | null;
  lot_no: string;
  sku?: string | null;
  checker_id: string | null;
  crop_year: string;
  apr: MonthlyOpnameCell | null;
  mei: MonthlyOpnameCell | null;
  jun: MonthlyOpnameCell | null;
  jul: MonthlyOpnameCell | null;
  ags: MonthlyOpnameCell | null;
  sep: MonthlyOpnameCell | null;
  okt: MonthlyOpnameCell | null;
  nov: MonthlyOpnameCell | null;
  des: MonthlyOpnameCell | null;
  jan: MonthlyOpnameCell | null;
  feb: MonthlyOpnameCell | null;
  mar: MonthlyOpnameCell | null;
}

export type WeeklyPartnerReportStatus = "open" | "reconciled";

export interface WeeklyPartnerReportWeekCell {
  in: number;
  pog: number;
  ending: number;
  visit_date: string;
  updated_by: OpnameUpdatedBy;
}

export interface WeeklyPartnerReportMonth {
  w1?: WeeklyPartnerReportWeekCell | null;
  w2?: WeeklyPartnerReportWeekCell | null;
  w3?: WeeklyPartnerReportWeekCell | null;
  w4?: WeeklyPartnerReportWeekCell | null;
  opening_stock?: number;
  total_in: number;
  total_pog: number;
  ending_stock: number;
  status: WeeklyPartnerReportStatus;
  reconciled_at?: any | null;
}

export interface WeeklyPartnerReportFsDoc {
  doc_id: string;
  partner_id: string;
  hybrid_id: string;
  employee_id?: string | null;
  crop_year: string;
  apr?: WeeklyPartnerReportMonth | null;
  mei?: WeeklyPartnerReportMonth | null;
  jun?: WeeklyPartnerReportMonth | null;
  jul?: WeeklyPartnerReportMonth | null;
  ags?: WeeklyPartnerReportMonth | null;
  sep?: WeeklyPartnerReportMonth | null;
  okt?: WeeklyPartnerReportMonth | null;
  nov?: WeeklyPartnerReportMonth | null;
  des?: WeeklyPartnerReportMonth | null;
  jan?: WeeklyPartnerReportMonth | null;
  feb?: WeeklyPartnerReportMonth | null;
  mar?: WeeklyPartnerReportMonth | null;
}

export interface NormalizedDataset {
  employees: EmployeeFsDoc[];
  partners: PartnerFsDoc[];
  hybrids: HybridFsDoc[];
  lots: LotFsDoc[];
  dr_shipments: DrShipmentFsDoc[];
  opname_logs: OpnameLogFsDoc[];
  week_configs?: WeekConfigFsDoc[];
  weekly_commitments?: WeeklyCommitmentFsDoc[];
  weekly_partner_reports?: WeeklyPartnerReportFsDoc[];
}

export const padFsId = (prefix: string, num: number, len = 3): string =>
  `${prefix}-${String(num).padStart(len, "0")}`;

export const toValidDocId = (raw: string, fallback = "DOC"): string => {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_\-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 128);
  return cleaned || fallback;
};

export const clampStr = (raw: any, maxLen: number, fallback = ""): string => {
  const trimmed = String(raw ?? "").trim();
  const s = trimmed || String(fallback ?? "").trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
};

export const toStrictDivision = (raw: any): DivisionStrict => {
  const s = String(raw || "").toLowerCase();
  if (s.includes("fresh")) return "Fresh Corn";
  if (s.includes("veg")) return "Vegetables";
  return "Field Corn";
};

export const toIsoDateStr = (raw: any): string => {
  if (!raw || raw === "N/A" || raw === "-") return "";
  const str = String(raw).trim();
  if (!str) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);

  const monthMap: Record<string, string> = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", mei: "05",
    jun: "06", jul: "07", aug: "08", ags: "08", agu: "08", sep: "09",
    oct: "10", okt: "10", nov: "11", dec: "12", des: "12",
  };

  const parts = str.split(/[\s/\-.:]+/);
  if (parts.length >= 3) {
    const p0 = parts[0].padStart(2, "0");
    const p1 = parts[1].toLowerCase();
    let month = "01";
    if (/^\d+$/.test(p1)) {
      month = String(Math.min(12, Math.max(1, parseInt(p1, 10)))).padStart(2, "0");
    } else {
      const matched = Object.keys(monthMap).find((k) => p1.startsWith(k));
      if (matched) month = monthMap[matched];
    }
    let year = parts[2];
    if (year.length === 2) year = parseInt(year, 10) > 50 ? `19${year}` : `20${year}`;
    else if (year.length > 4) year = year.slice(0, 4);
    if (/^\d{4}$/.test(year) && /^\d{2}$/.test(p0)) return `${year}-${month}-${p0}`;
  }
  return str.slice(0, 20);
};

export const FISCAL_MONTH_COLS: Array<{
  key: "apr" | "mei" | "jun" | "jul" | "ags" | "sep" | "okt" | "nov" | "des" | "jan" | "feb" | "mar";
  label: string;
  mIdx: number;
  period: string;
}> = [
  { key: "apr", label: "apr (2026-04)", mIdx: 3, period: "2026-04" },
  { key: "mei", label: "mei (2026-05)", mIdx: 4, period: "2026-05" },
  { key: "jun", label: "jun (2026-06)", mIdx: 5, period: "2026-06" },
  { key: "jul", label: "jul (2026-07)", mIdx: 6, period: "2026-07" },
  { key: "ags", label: "ags (2026-08)", mIdx: 7, period: "2026-08" },
  { key: "sep", label: "sep (2026-09)", mIdx: 8, period: "2026-09" },
  { key: "okt", label: "okt (2026-10)", mIdx: 9, period: "2026-10" },
  { key: "nov", label: "nov (2026-11)", mIdx: 10, period: "2026-11" },
  { key: "des", label: "des (2026-12)", mIdx: 11, period: "2026-12" },
  { key: "jan", label: "jan (2027-01)", mIdx: 0, period: "2027-01" },
  { key: "feb", label: "feb (2027-02)", mIdx: 1, period: "2027-02" },
  { key: "mar", label: "mar (2027-03)", mIdx: 2, period: "2027-03" },
];

const CROP_YEAR_ORDER = [3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2];

const PIC_ALIAS_MAP: Record<string, string> = {
  ikbarthomyf: "Ikbar Thomy Firdausi",
  nurilmiftawila: "Nuril Miftawil Arifin",
  hermawanajasmara: "Hermawan Anjasmara",
  abdullahfaris: "Abdullah Faris Saragih",
  mahendraberutu: "Mahendra Syahroni Berutu",
  muhammadiqbal: "M. Iqbal",
  mirawan: "M. Irawan",
  rico: "Rico Valentino",
  endi: "Setyo Endi B.P.",
  darul: "Darul Arifin",
  yuangga: "Adi Yuangga P.",
  rezza: "M. Alfi Faisal Rizza",
  abidin: "Nor Abidin Saputra",
  mohammadsolihin: "Solihin",
  ahmadzidnirodhiya: "AHMAD ZIDNI RODHIYA",
  rahmadahmad: "Rahmat Ahmat",
  pakbudi: "Suryanto Budi Santoso",
};

const FRESH_CORN_HYBRIDS = new Set([
  "madu59",
  "advrenjana",
  "advanara",
  "adv71",
  "hibrix72f1",
  "lilac22",
  "advreva",
]);

const resolvePicAliasName = (raw: string): string => {
  const cleaned = cleanForMatch(raw);
  return (cleaned && PIC_ALIAS_MAP[cleaned]) || String(raw || "").trim();
};

const inferHybridFromLotNo = (lotNo: string, rawHybrid?: string): string => {
  const h = String(rawHybrid || "").trim();
  if (h && h.toLowerCase() !== "unknown") return h.toUpperCase();
  const upper = String(lotNo || "").trim().toUpperCase();
  if (upper.startsWith("PL52B") || upper.startsWith("PJ52B")) return "MADU 59";
  return "";
};

const inferCropType = (
  rawCrop: any,
  hybridName?: string,
  lotNo?: string,
  fallbackDiv?: any,
): DivisionStrict => {
  const cStr = String(rawCrop || "").trim();
  if (cStr && cStr.toLowerCase() !== "unknown") {
    const s = cStr.toLowerCase();
    if (s.includes("fresh")) return "Fresh Corn";
    if (s.includes("veg")) return "Vegetables";
    if (s.includes("field")) return "Field Corn";
  }
  const hClean = cleanForMatch(hybridName || "");
  if (FRESH_CORN_HYBRIDS.has(hClean)) return "Fresh Corn";
  const upperLot = String(lotNo || "").trim().toUpperCase();
  if (upperLot.startsWith("PL52B") || upperLot.startsWith("PJ52B")) return "Fresh Corn";
  return toStrictDivision(fallbackDiv);
};

export function buildNormalizedCollections(params: {
  employees: any[];
  kiosks: any[];
  workingRows: any[];
  drSalesRows: any[];
}): NormalizedDataset {
  const { employees = [], kiosks = [], workingRows = [], drSalesRows = [] } = params;

  // 1. EMPLOYEES (Separate exact name+division & name maps from colliding username fallback)
  const idByNameAndDiv = new Map<string, string>();
  const idByName = new Map<string, string>();
  const idByUser = new Map<string, string>();

  employees.forEach((e, idx) => {
    const docId = toValidDocId(e.doc_id || padFsId("EMP", idx + 1, 3), padFsId("EMP", idx + 1, 3));
    const rawName = resolvePicAliasName(e.name || e.full_name || "");
    const cn = cleanForMatch(rawName);
    const cu = cleanForMatch(e.user || e.username || "");
    const rawDiv = String(e.group || e.division_group || "").trim();
    const divKey = rawDiv.toLowerCase() === "all" ? "all" : cleanForMatch(toStrictDivision(rawDiv || e.position));
    if (cn) {
      if (!idByName.has(cn)) idByName.set(cn, docId);
      if (divKey && !idByNameAndDiv.has(`${cn}__${divKey}`)) {
        idByNameAndDiv.set(`${cn}__${divKey}`, docId);
      }
    }
    if (cu && !idByUser.has(cu)) {
      idByUser.set(cu, docId);
    }
  });

  const resolveEmpIdByRaw = (raw: string, preferredDiv?: string): string | null => {
    const aliased = resolvePicAliasName(raw);
    const cleaned = cleanForMatch(aliased);
    if (!cleaned) return null;
    if (preferredDiv) {
      const divKey = cleanForMatch(preferredDiv);
      const exactDiv = idByNameAndDiv.get(`${cleaned}__${divKey}`);
      if (exactDiv) return exactDiv;
    }
    return idByName.get(cleaned) || idByUser.get(cleaned) || null;
  };

  const getRoleLevel = (posRaw: string, rawLvl: any): number => {
    const p = String(posRaw || "").toLowerCase();
    if (p.includes("admin") || p.includes("country head") || p.includes("business analyst")) return 5;
    if (p.includes("commercial lead") || (p.includes("sales manager") && !p.includes("area"))) return 4;
    if (p.includes("area sales manager")) return 3;
    if (p.includes("sales agronomist")) return 2;
    if (p.includes("business solution")) return 1;
    const n = Number(rawLvl);
    return Number.isFinite(n) && n >= 1 && n <= 5 ? Math.round(n) : 1;
  };

  const baseEmpDocs: EmployeeFsDoc[] = employees.map((e, idx) => {
    const doc_id = toValidDocId(e.doc_id || padFsId("EMP", idx + 1, 3), padFsId("EMP", idx + 1, 3));
    const position = clampStr(e.position || "Business Solution", 100, "Business Solution");
    const role_level = getRoleLevel(position, e.level ?? e.role_level);
    const rawDivStr = String(e.group || e.division_group || "").trim();
    const division_group =
      rawDivStr.toLowerCase() === "all"
        ? ("All" as const)
        : toStrictDivision(rawDivStr || position);

    // Resolve upline strictly from actual source data (never hardcode SA -> Agus Herdianto)
    const rawUpline = String(e.upline || "").trim();
    const directUplineId = e.upline_id ? toValidDocId(e.upline_id) : null;
    const resolvedUpId =
      directUplineId ||
      (rawUpline && rawUpline !== "-"
        ? resolveEmpIdByRaw(rawUpline, division_group === "All" ? undefined : division_group)
        : null);
    const upline_id = resolvedUpId && resolvedUpId !== doc_id ? resolvedUpId : null;

    return {
      doc_id,
      username: clampStr(String(e.user || e.username || e.email || "").toLowerCase(), 80),
      full_name: clampStr(e.name || e.full_name || doc_id, 120, doc_id),
      position,
      role_level,
      upline_id,
      subordinate_ids: [],
      access_scope_ids: [],
      division_group,
      province: clampStr(e.province || "-", 80, "-"),
      area: clampStr(e.area || e.province || "-", 80, "-"),
      status: String(e.status || "").toLowerCase().includes("non") ? "Nonaktif" : "Aktif",
      _raw: e,
      _password: String(e.password || "123").trim(),
    };
  });

  const childrenByUpline = new Map<string, string[]>();
  baseEmpDocs.forEach((d) => {
    if (d.upline_id) {
      const list = childrenByUpline.get(d.upline_id) || [];
      list.push(d.doc_id);
      childrenByUpline.set(d.upline_id, list);
    }
  });

  const empDocs: EmployeeFsDoc[] = baseEmpDocs.map((d) => {
    if (d.role_level >= 5 && d.division_group === "All") {
      const divSubs = baseEmpDocs
        .filter((other) => other.doc_id !== d.doc_id)
        .map((other) => other.doc_id)
        .slice(0, 200);
      return {
        ...d,
        subordinate_ids: divSubs,
        access_scope_ids: [d.doc_id, ...divSubs].slice(0, 200),
      };
    }
    const subs: string[] = [];
    const visited = new Set<string>([d.doc_id]);
    const queue = [...(childrenByUpline.get(d.doc_id) || [])];
    while (queue.length > 0 && subs.length < 200) {
      const curr = queue.shift()!;
      if (!visited.has(curr)) {
        visited.add(curr);
        subs.push(curr);
        queue.push(...(childrenByUpline.get(curr) || []));
      }
    }
    return {
      ...d,
      subordinate_ids: subs.slice(0, 200),
      access_scope_ids: [d.doc_id, ...subs].slice(0, 200),
    };
  });

  const empByNameAndDiv = new Map<string, EmployeeFsDoc>();
  const empByName = new Map<string, EmployeeFsDoc>();
  const empByUser = new Map<string, EmployeeFsDoc>();
  empDocs.forEach((d) => {
    const cn = cleanForMatch(d.full_name);
    const cu = cleanForMatch(d.username);
    const dk = cleanForMatch(d.division_group);
    if (cn) {
      if (!empByName.has(cn)) empByName.set(cn, d);
      if (dk && !empByNameAndDiv.has(`${cn}__${dk}`)) empByNameAndDiv.set(`${cn}__${dk}`, d);
    }
    if (cu && !empByUser.has(cu)) empByUser.set(cu, d);
  });

  const resolveEmpDoc = (raw: string, preferredDiv?: string): EmployeeFsDoc | undefined => {
    const aliased = resolvePicAliasName(raw);
    const cleaned = cleanForMatch(aliased);
    if (!cleaned) return undefined;
    if (preferredDiv) {
      const m = empByNameAndDiv.get(`${cleaned}__${cleanForMatch(preferredDiv)}`);
      if (m) return m;
    }
    return empByName.get(cleaned) || empByUser.get(cleaned);
  };

  // 2. PARTNERS (Keep same-named stores distinct across different PIC / Area / Division)
  const seenPartners = new Set<string>();
  const partnerDocs: PartnerFsDoc[] = [];
  const partnerByNameAndEmp = new Map<string, PartnerFsDoc>();
  const partnerByNameAndPic = new Map<string, PartnerFsDoc>();
  const partnerByNameAndArea = new Map<string, PartnerFsDoc>();
  const partnerByClean = new Map<string, PartnerFsDoc>();

  const registerPartner = (
    docIdHint: string | undefined,
    nameRaw: string,
    catRaw: any,
    picRaw: string,
    provRaw: string,
    areaRaw: string,
    groupRaw: string,
    rawObj: any,
  ) => {
    const name = clampStr(nameRaw, 160);
    const ck = cleanForMatch(name);
    if (!ck) return;

    const aliasedPic = resolvePicAliasName(picRaw);
    const preferredDiv = String(groupRaw || "").trim();
    const emp = resolveEmpDoc(aliasedPic, preferredDiv);
    const picKey = emp ? emp.doc_id : cleanForMatch(aliasedPic);
    const areaKey = cleanForMatch(areaRaw || provRaw || emp?.area || "");
    const divResolved = emp
      ? emp.division_group === "All"
        ? inferCropType(groupRaw)
        : emp.division_group
      : inferCropType(groupRaw);
    const scopeKey = picKey || areaKey || cleanForMatch(divResolved);
    const dedupKey = `${ck}__${scopeKey}`;
    if (seenPartners.has(dedupKey)) return;
    seenPartners.add(dedupKey);

    const category = clampStr(getValidCategory(catRaw, undefined, name), 40);
    const doc_id = toValidDocId(
      docIdHint || padFsId("PRT", partnerDocs.length + 1, 3),
      padFsId("PRT", partnerDocs.length + 1, 3),
    );

    const pDoc: PartnerFsDoc = {
      doc_id,
      partner_name: name,
      category,
      pic_employee_id: emp ? emp.doc_id : null,
      pic_name: clampStr(emp ? emp.full_name : aliasedPic || "", 120),
      division_group: divResolved,
      province: clampStr(provRaw || emp?.province || "-", 80, "-"),
      area: clampStr(areaRaw || provRaw || emp?.area || "-", 80, "-"),
      _raw: rawObj,
    };

    partnerDocs.push(pDoc);
    if (!partnerByClean.has(ck)) partnerByClean.set(ck, pDoc);
    if (emp) partnerByNameAndEmp.set(`${ck}__${emp.doc_id}`, pDoc);
    const rawPicClean = cleanForMatch(aliasedPic);
    if (rawPicClean) partnerByNameAndPic.set(`${ck}__${rawPicClean}`, pDoc);
    if (areaKey) partnerByNameAndArea.set(`${ck}__${areaKey}`, pDoc);
  };

  kiosks.forEach((k) =>
    registerPartner(k.doc_id, k.name || k.partner_name, k.category, k.pic || k.pic_name, k.province, k.area, k.group || k.division_group, k),
  );
  workingRows.forEach((w) => {
    const wName = String(w.kiosk || w.channel || w.toko || "").trim();
    const wCk = cleanForMatch(wName);
    if (!wCk) return;
    const wPic = resolvePicAliasName(w.user || w.pic || "");
    const wEmp = resolveEmpDoc(wPic, String(w.crops || "").trim());
    const areaKey = cleanForMatch(w.area || w.province || "");
    const existsForPic =
      (wEmp && partnerByNameAndEmp.has(`${wCk}__${wEmp.doc_id}`)) ||
      (cleanForMatch(wPic) && partnerByNameAndPic.has(`${wCk}__${cleanForMatch(wPic)}`)) ||
      (!wPic && !wEmp && partnerByClean.has(wCk)) ||
      (areaKey && partnerByNameAndArea.has(`${wCk}__${areaKey}`) && !wEmp);
    if (!existsForPic) {
      registerPartner(undefined, wName, w.category, wPic, w.province, w.area, w.crops, w);
    }
  });
  drSalesRows.forEach((d) => {
    const dName = String(d.channel || "").trim();
    const dCk = cleanForMatch(dName);
    if (dCk && !partnerByClean.has(dCk)) {
      registerPartner(undefined, dName, "Distributor", d.pic || "", d.province || "", d.area || "", d.crops, d);
    }
  });

  const resolvePartnerForRow = (
    rawName: string,
    checkerName: string,
    checkerEmp?: EmployeeFsDoc,
    areaRaw?: string,
  ): PartnerFsDoc | undefined => {
    const ck = cleanForMatch(rawName);
    if (!ck) return undefined;
    if (checkerEmp) {
      const mEmp = partnerByNameAndEmp.get(`${ck}__${checkerEmp.doc_id}`);
      if (mEmp) return mEmp;
    }
    const checkerClean = cleanForMatch(resolvePicAliasName(checkerName));
    if (checkerClean) {
      const mPic = partnerByNameAndPic.get(`${ck}__${checkerClean}`);
      if (mPic) return mPic;
    }
    const areaClean = cleanForMatch(areaRaw || "");
    if (areaClean) {
      const mArea = partnerByNameAndArea.get(`${ck}__${areaClean}`);
      if (mArea) return mArea;
    }
    return partnerByClean.get(ck);
  };

  // 3. HYBRIDS (infer MADU 59 / Fresh Corn cleanly, never keep "UNKNOWN")
  const hybMap = new Map<string, { hybrid_name: string; crop_type: DivisionStrict }>();
  drSalesRows.forEach((d) => {
    const hName = clampStr(inferHybridFromLotNo(d.lot || "", d.hybrid), 100);
    if (!hName) return;
    const ck = cleanForMatch(hName);
    const crop = inferCropType(d.crops, hName, d.lot);
    if (!hybMap.has(ck)) hybMap.set(ck, { hybrid_name: hName, crop_type: crop });
  });
  workingRows.forEach((w) => {
    const hName = clampStr(inferHybridFromLotNo(w.lot || "", w.hybrid), 100);
    if (!hName) return;
    const ck = cleanForMatch(hName);
    const crop = inferCropType(w.crops, hName, w.lot);
    if (!hybMap.has(ck)) hybMap.set(ck, { hybrid_name: hName, crop_type: crop });
  });

  const hybridDocs: HybridFsDoc[] = Array.from(hybMap.values())
    .sort((a, b) => a.hybrid_name.localeCompare(b.hybrid_name))
    .map((h, i) => ({
      doc_id: padFsId("HYB", i + 1, 3),
      hybrid_name: h.hybrid_name,
      crop_type: h.crop_type,
    }));

  const hybridByClean = new Map<string, HybridFsDoc>();
  hybridDocs.forEach((h) => hybridByClean.set(cleanForMatch(h.hybrid_name), h));

  // 4. LOTS & 5. DR_SHIPMENTS
  const lotMap = new Map<string, LotFsDoc>();
  const seenDr = new Set<string>();
  const drDocs: DrShipmentFsDoc[] = [];

  const stripCorpPrefix = (s: string) =>
    cleanForMatch(s).replace(/^(pt|cv|ud|toko|kios|udt|pd)+/, "");

  const findPartnerByName = (rawName: string) => {
    const ck = cleanForMatch(rawName);
    if (!ck) return undefined;
    const exact = partnerByClean.get(ck);
    if (exact) return exact;
    const stripped = stripCorpPrefix(rawName);
    if (!stripped) return undefined;
    for (const [, pDoc] of partnerByClean.entries()) {
      if (stripCorpPrefix(pDoc.partner_name) === stripped) return pDoc;
    }
    return undefined;
  };

  const seenDrIds = new Set<string>();
  let drAutoSeq = 1;
  const nextUniqueDrId = (preferred?: string): string => {
    if (preferred) {
      const cleaned = toValidDocId(preferred, "");
      if (cleaned && !seenDrIds.has(cleaned)) {
        seenDrIds.add(cleaned);
        return cleaned;
      }
    }
    while (true) {
      const candidate = padFsId("DR", drAutoSeq++, 4);
      if (!seenDrIds.has(candidate)) {
        seenDrIds.add(candidate);
        return candidate;
      }
    }
  };

  drSalesRows.forEach((d) => {
    const rawLot = String(d.lot || "").trim().toUpperCase();
    const rawLotId = toValidDocId(rawLot, "");
    if (!rawLotId) return;
    const cl = cleanForMatch(rawLotId);
    if (!cl) return;

    const shipping_date = toIsoDateStr(d.drDate || d.date) || "2026-01-01";
    const custClean = cleanForMatch(d.channel || "");
    const partner = findPartnerByName(d.channel || "");
    const rawQty = Number(d.qty);
    const shipped_qty_kg = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 0;

    const dedupKey = `${cl}|${shipping_date}|${custClean}|${shipped_qty_kg}`;
    if (seenDr.has(dedupKey)) return;
    seenDr.add(dedupKey);

    const infHybrid = inferHybridFromLotNo(rawLot, d.hybrid);
    const hyb = hybridByClean.get(cleanForMatch(infHybrid));
    const expRaw =
      !d.expired || d.expired === "N/A" || d.expired === "-"
        ? extractExpFromLot(rawLot)
        : d.expired;
    const exp_date = toIsoDateStr(expRaw);

    let existingLot = lotMap.get(cl);
    if (!existingLot) {
      existingLot = {
        doc_id: rawLotId,
        hybrid_id: hyb ? hyb.doc_id : null,
        shipping_date: clampStr(shipping_date, 20),
        exp_date: clampStr(exp_date, 20),
        initial_dr_kg: shipped_qty_kg,
      };
      lotMap.set(cl, existingLot);
    } else {
      existingLot.initial_dr_kg += shipped_qty_kg;
      if (!existingLot.hybrid_id && hyb) existingLot.hybrid_id = hyb.doc_id;
      if (!existingLot.shipping_date && shipping_date) existingLot.shipping_date = clampStr(shipping_date, 20);
      if (!existingLot.exp_date && exp_date) existingLot.exp_date = clampStr(exp_date, 20);
    }

    drDocs.push({
      doc_id: nextUniqueDrId(d.doc_id),
      shipping_date: clampStr(shipping_date, 20, "2026-01-01"),
      partner_id: partner ? partner.doc_id : null,
      lot_no: existingLot.doc_id,
      exp_date: clampStr(exp_date, 20),
      shipped_qty_kg,
    });
  });

  workingRows.forEach((w) => {
    const rawLot = String(w.lot || "").trim().toUpperCase();
    const lot_no = toValidDocId(rawLot, "");
    const cl = cleanForMatch(lot_no);
    if (!lot_no || !cl) return;
    const infHybrid = inferHybridFromLotNo(rawLot, w.hybrid);
    const hyb = hybridByClean.get(cleanForMatch(infHybrid));
    const shipping_date = toIsoDateStr(w.drDate || w.shippingDate);
    const exp_date = toIsoDateStr(w.expired || w.exp || extractExpFromLot(rawLot));

    const existing = lotMap.get(cl);
    if (!existing) {
      lotMap.set(cl, {
        doc_id: lot_no,
        hybrid_id: hyb ? hyb.doc_id : null,
        shipping_date: clampStr(shipping_date, 20),
        exp_date: clampStr(exp_date, 20),
        initial_dr_kg: 0,
      });
    } else {
      if (!existing.hybrid_id && hyb) existing.hybrid_id = hyb.doc_id;
      if (!existing.shipping_date && shipping_date) existing.shipping_date = clampStr(shipping_date, 20);
      if (!existing.exp_date && exp_date) existing.exp_date = clampStr(exp_date, 20);
    }
  });

  // 6. OPNAME_LOGS
  const empByIdForLogs = new Map<string, EmployeeFsDoc>(empDocs.map((e) => [e.doc_id, e]));
  const isSalesAgronomistEmp = (e?: EmployeeFsDoc | null) =>
    Boolean(e && String(e.position || "").toLowerCase().includes("sales agronomist"));
  const resolveSaCheckerId = (empId: string | null | undefined): string | null => {
    let cur = empId ? empByIdForLogs.get(empId) : undefined;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.doc_id)) {
      seen.add(cur.doc_id);
      if (isSalesAgronomistEmp(cur)) return cur.doc_id;
      cur = cur.upline_id ? empByIdForLogs.get(cur.upline_id) : undefined;
    }
    return empId || null;
  };

  const invMap = new Map<
    string,
    {
      partner_id: string | null;
      lot_no: string;
      sku: string;
      last_checker_id: string | null;
      stock_qty_kg: number;
      _mVals: number[];
      _mHas: boolean[];
      _mUpd: string[];
      _mCheckerId: Array<string | null>;
    }
  >();

  workingRows.forEach((item) => {
    const partnerName = String(item.kiosk || item.channel || item.toko || "").trim();
    const rawLotId = toValidDocId(String(item.lot || "").trim().toUpperCase(), "");
    if (!rawLotId || !cleanForMatch(rawLotId)) return;
    const matchedLot = lotMap.get(cleanForMatch(rawLotId));
    const canonicalLot = matchedLot?.doc_id || rawLotId;
    const matchedHybrid = matchedLot?.hybrid_id
      ? hybridDocs.find((h) => h.doc_id === matchedLot.hybrid_id)
      : undefined;
    const itemSku = clampStr(
      String(item.sku || matchedLot?.sku || matchedHybrid?.sku || "").trim().toUpperCase(),
      80,
    );
    const rawCheckerName = String(item.user || item.pic || item.checker || "").trim();
    const checkerName = resolvePicAliasName(rawCheckerName);
    const checker = resolveEmpDoc(checkerName, String(item.crops || "").trim());
    const partner = resolvePartnerForRow(
      partnerName,
      checkerName,
      checker,
      String(item.area || item.province || ""),
    );
    const saCheckerId =
      resolveSaCheckerId(checker?.doc_id) ||
      resolveSaCheckerId(partner?.pic_employee_id) ||
      null;

    const mVals = Array(12).fill(0);
    const mHas = Array(12).fill(false);
    const mUpd = Array(12).fill("");
    const mChk = Array<string | null>(12).fill(saCheckerId);

    CROP_YEAR_ORDER.forEach((mIdx) => {
      const mKey = MONTH_KEYS[mIdx];
      const v = item[mKey];
      const u = item[`upd_${mKey}`];
      const numV = Number(v);
      const active =
        (v !== undefined && v !== null && String(v).trim() !== "" && Number.isFinite(numV) && numV !== 0) ||
        (u !== undefined && u !== null && String(u).trim() !== "");
      if (active) {
        mVals[mIdx] = Number.isFinite(numV) && numV > 0 ? numV : 0;
        mHas[mIdx] = true;
        mUpd[mIdx] = String(u || "sales").trim().toLowerCase();
      }
    });

    const prtKeyPart = partner ? partner.doc_id : toValidDocId(partnerName, "NO_PRT");
    const chkKeyPart = saCheckerId ? saCheckerId : toValidDocId(checkerName, "NO_CHK");
    const uqKey = toValidDocId(
      `${prtKeyPart}_${canonicalLot}_${chkKeyPart}_FY2026`,
      padFsId("LOG", invMap.size + 1, 4),
    );
    const existing = invMap.get(uqKey);
    const rawStock = Number(item.stock) || Number(item.qty) || 0;
    if (!existing) {
      invMap.set(uqKey, {
        partner_id: partner ? partner.doc_id : null,
        lot_no: canonicalLot,
        sku: itemSku,
        last_checker_id: saCheckerId,
        stock_qty_kg: Number.isFinite(rawStock) && rawStock > 0 ? rawStock : 0,
        _mVals: mVals,
        _mHas: mHas,
        _mUpd: mUpd,
        _mCheckerId: mChk,
      });
    } else {
      if (!existing.sku && itemSku) existing.sku = itemSku;
      for (let m = 0; m < 12; m++) {
        if (mHas[m]) {
          const bothPositiveSales =
            mVals[m] > 0 &&
            existing._mVals[m] > 0 &&
            mUpd[m] !== "admin" &&
            existing._mUpd[m] !== "admin";
          if (bothPositiveSales) {
            existing._mVals[m] += mVals[m];
          } else {
            // Never overwrite an existing positive qty with 0 when consolidating duplicates
            const shouldTake =
              !existing._mHas[m] ||
              (mVals[m] > 0 && existing._mVals[m] === 0) ||
              (mVals[m] > 0 && mUpd[m] !== "admin" && existing._mUpd[m] === "admin");
            if (shouldTake) {
              existing._mVals[m] = mVals[m];
              existing._mHas[m] = true;
              existing._mUpd[m] = mUpd[m];
              existing._mCheckerId[m] = mChk[m];
            }
          }
        }
      }
    }
  });

  const opnameDocs: OpnameLogFsDoc[] = [];
  invMap.forEach((inv, uqKey) => {
    let firstIdx = -1;
    let lastIdx = -1;

    const monthCells: Record<string, MonthlyOpnameCell | null> = {
      apr: null, mei: null, jun: null, jul: null, ags: null, sep: null,
      okt: null, nov: null, des: null, jan: null, feb: null, mar: null,
    };

    FISCAL_MONTH_COLS.forEach(({ key, mIdx }) => {
      if (!inv._mHas[mIdx]) return;
      const qty = Math.max(0, Number((inv._mVals[mIdx] || 0).toFixed(4)));
      if (firstIdx === -1) firstIdx = mIdx;
      lastIdx = mIdx;

      monthCells[key] = {
        stock: qty,
        updated_by: normalizeOpnameUpdatedBy(inv._mUpd[mIdx]),
      };
    });

    if (firstIdx !== -1 && lastIdx !== -1) {
      inv.last_checker_id = inv._mCheckerId[lastIdx] || inv.last_checker_id;
    } else {
      monthCells.apr = {
        stock: Math.max(0, Number((inv.stock_qty_kg || 0).toFixed(4))),
        updated_by: "sales",
      };
    }

    const docId = toValidDocId(uqKey, padFsId("LOG", opnameDocs.length + 1, 4));
    opnameDocs.push({
      doc_id: docId,
      _key: docId,
      partner_id: inv.partner_id,
      lot_no: inv.lot_no,
      sku: inv.sku || null,
      checker_id: inv.last_checker_id,
      crop_year: "FY2026",
      apr: monthCells.apr,
      mei: monthCells.mei,
      jun: monthCells.jun,
      jul: monthCells.jul,
      ags: monthCells.ags,
      sep: monthCells.sep,
      okt: monthCells.okt,
      nov: monthCells.nov,
      des: monthCells.des,
      jan: monthCells.jan,
      feb: monthCells.feb,
      mar: monthCells.mar,
    });
  });

  return {
    employees: empDocs,
    partners: partnerDocs,
    hybrids: hybridDocs,
    lots: Array.from(lotMap.values()),
    dr_shipments: drDocs,
    opname_logs: opnameDocs,
  };
}

/**
 * Hydrate legacy Dashboard flat structures (employees, kiosks, workingData, drSalesData)
 * directly from the 6 normalized Firestore collections.
 */
export function hydrateDashboardFromNormalized(data: NormalizedDataset): {
  employees: any[];
  kiosks: any[];
  workingData: any[];
  drSalesData: any[];
} {
  const empById = new Map<string, EmployeeFsDoc>();
  data.employees.forEach((e) => empById.set(e.doc_id, e));

  const partnerById = new Map<string, PartnerFsDoc>();
  data.partners.forEach((p) => partnerById.set(p.doc_id, p));

  const hybridById = new Map<string, HybridFsDoc>();
  data.hybrids.forEach((h) => hybridById.set(h.doc_id, h));

  const lotById = new Map<string, LotFsDoc>();
  data.lots.forEach((l) => lotById.set(l.doc_id, l));

  const employees = data.employees.map((e) => {
    const upline = e.upline_id ? empById.get(e.upline_id) : undefined;
    return {
      doc_id: e.doc_id,
      name: e.full_name,
      email: e.picEmail || e.username.toUpperCase(),
      user: e.username,
      position: e.position,
      province: e.province,
      area: e.area,
      upline: upline ? upline.full_name : "-",
      upline_id: e.upline_id,
      password: String((e as any).password || e._password || "123").trim(),
      hasFirestorePassword: Boolean((e as any).password && String((e as any).password).trim()),
      level: String(e.role_level),
      group: e.division_group,
      status: e.status,
    };
  });

  const kiosks = data.partners.map((p) => {
    const picEmp = p.pic_employee_id ? empById.get(p.pic_employee_id) : undefined;
    const uplineEmp = picEmp?.upline_id ? empById.get(picEmp.upline_id) : undefined;
    return {
      id: p.doc_id,
      doc_id: p.doc_id,
      name: p.partner_name,
      category: p.category,
      pic: picEmp ? picEmp.full_name : p.pic_name || "",
      pic_employee_id: p.pic_employee_id,
      upline: uplineEmp ? uplineEmp.full_name : "",
      province: p.province,
      area: p.area,
      group: p.division_group,
    };
  });

  const drSalesData = data.dr_shipments.map((dr) => {
    const partner = dr.partner_id ? partnerById.get(dr.partner_id) : undefined;
    const lot = lotById.get(dr.lot_no);
    const hybrid = lot?.hybrid_id ? hybridById.get(lot.hybrid_id) : undefined;
    const picEmp = partner?.pic_employee_id ? empById.get(partner.pic_employee_id) : undefined;
    const resolvedHybridName = inferHybridFromLotNo(dr.lot_no, hybrid?.hybrid_name) || hybrid?.hybrid_name || "Belum Terpetakan";
    const resolvedCrop = inferCropType(hybrid?.crop_type, resolvedHybridName, dr.lot_no, partner?.division_group);
    return {
      doc_id: dr.doc_id,
      lot: dr.lot_no,
      sku: dr.sku || lot?.sku || hybrid?.sku || "",
      hybrid: resolvedHybridName,
      crops: resolvedCrop,
      channel: partner?.partner_name || "",
      partner_id: dr.partner_id,
      qty: dr.shipped_qty_kg,
      drDate: dr.shipping_date,
      expired: dr.exp_date || lot?.exp_date || extractExpFromLot(dr.lot_no) || "N/A",
      pic: picEmp?.full_name || resolvePicAliasName(partner?.pic_name || ""),
      province: partner?.province || "",
      area: partner?.area || "",
    };
  });

  const currentMonthIdx = new Date().getMonth();
  const workingData = data.opname_logs.map((log, index) => {
    const partner = log.partner_id ? partnerById.get(log.partner_id) : undefined;
    const lot = lotById.get(log.lot_no);
    const hybrid = lot?.hybrid_id ? hybridById.get(lot.hybrid_id) : undefined;
    const checker = log.checker_id ? empById.get(log.checker_id) : undefined;

    const rawShipping = lot?.shipping_date || "";
    const rawExp = lot?.exp_date || "";
    let computedAging: number | string = "-";
    if (rawShipping && rawShipping !== "N/A" && rawShipping !== "-") {
      const startMs = new Date(rawShipping).getTime();
      if (!isNaN(startMs)) {
        const months = Math.round((Date.now() - startMs) / (1000 * 3600 * 24) / 30.416);
        computedAging = months >= 0 ? months : 0;
      }
    }

    const resolvedHybridName =
      inferHybridFromLotNo(log.lot_no, hybrid?.hybrid_name) ||
      hybrid?.hybrid_name ||
      "Belum Terpetakan";
    const resolvedCrop = inferCropType(
      hybrid?.crop_type,
      resolvedHybridName,
      log.lot_no,
      partner?.division_group,
    );
    const resolvedUser =
      checker?.full_name || resolvePicAliasName(partner?.pic_name || "");

    const row: Record<string, any> = {
      id: log.doc_id,
      doc_id: log.doc_id,
      rowNumber: index + 1,
      lot: log.lot_no,
      sku: log.sku || lot?.sku || hybrid?.sku || "",
      hybrid: resolvedHybridName,
      crops: resolvedCrop,
      drDate: rawShipping ? formatDateToAppFormat(rawShipping) : "N/A",
      shippingDate: rawShipping || "N/A",
      expired: rawExp ? formatDateToAppFormat(rawExp) : extractExpFromLot(log.lot_no) || "N/A",
      aging: computedAging,
      kiosk: partner?.partner_name || "",
      channel: partner?.partner_name || "",
      partner_id: log.partner_id || null,
      checker_id: log.checker_id || null,
      category: partner?.category || "",
      province: partner?.province || checker?.province || "",
      area: partner?.area || checker?.area || "",
      user: resolvedUser,
      pic: resolvedUser,
      originalUser: resolvedUser,
      crop_year: log.crop_year || "FY2026",
      timestamp: new Date().toLocaleDateString("en-GB"),
      pog: 0,
      condition: "tetap",
    };

    let runningStock = 0;
    let latestBalance = 0;
    let prevBalance: number | null = null;
    let latestIn = 0;
    let hasAnyCell = false;
    let hasPositiveCell = false;
    let totalPog = 0;
    FISCAL_MONTH_COLS.forEach(({ key, mIdx }) => {
      const cell = log[key] as any;
      const val = cell ? computeCellEndingStock(cell, runningStock) : 0;
      let inVal = 0;
      let pogVal = 0;
      let rawIdleVal = 0;
      if (cell) {
        const hasStockOnly =
          typeof cell === "object" &&
          "stock" in cell &&
          cell.stock !== undefined &&
          cell.stock !== null;
        if (hasStockOnly) {
          if (!hasAnyCell) {
            inVal = val;
            pogVal = 0;
            rawIdleVal = 0;
          } else {
            inVal = val > runningStock ? Number((val - runningStock).toFixed(4)) : 0;
            pogVal = val < runningStock ? Number((runningStock - val).toFixed(4)) : 0;
            rawIdleVal = Number((runningStock - pogVal).toFixed(4));
          }
        } else {
          inVal = safeParseFloat(cell.in);
          pogVal = safeParseFloat(cell.pog);
          rawIdleVal = safeParseFloat(cell.idle);
        }
      }
      row[key] = val;
      row[`in_${key}`] = inVal;
      row[`pog_${key}`] = pogVal;
      row[`idle_raw_${key}`] = rawIdleVal;
      row[`has_${key}`] = Boolean(cell);
      row[`upd_${key}`] = cell ? normalizeOpnameUpdatedBy(cell.updated_by) : "";
      const sanitizedWeeks = cell?.weeks ? sanitizeWeeksMap(cell.weeks) : undefined;
      if (sanitizedWeeks) {
        row[`weeks_${key}`] = sanitizedWeeks;
      }
      if (cell) {
        if (hasAnyCell) prevBalance = latestBalance;
        hasAnyCell = true;
        runningStock = val;
        latestBalance = val;
        latestIn = inVal;
        if (val > 0) hasPositiveCell = true;
        totalPog += pogVal;
      }
      if (mIdx === currentMonthIdx && cell) {
        row.stock = val;
      }
    });
    if (row.stock === undefined) row.stock = latestBalance;
    row.pog = totalPog;
    if (hasAnyCell && latestBalance === 0 && !hasPositiveCell) {
      row.condition = "habis";
    } else if (hasAnyCell && latestBalance === 0) {
      row.condition = "habis";
    } else if (prevBalance !== null && latestBalance === prevBalance && latestIn === 0) {
      row.condition = "tetap";
    } else if (prevBalance === null && latestBalance > 0 && latestIn === 0) {
      row.condition = "tetap";
    } else {
      row.condition = "aktif";
    }
    return row;
  });

  return { employees, kiosks, workingData, drSalesData };
}

export const formatToDDMMYYYY = (raw: any): string => {
  if (!raw) return "";
  const s = String(raw).trim();
  if (/^\d{8}$/.test(s)) return s;
  const iso = toIsoDateStr(s);
  if (iso) {
    const [y, m, d] = iso.split("-");
    return `${d}${m}${y}`;
  }
  return s;
};

export const parseDDMMYYYYToIso = (raw: any): string => {
  if (!raw) return new Date().toISOString().slice(0, 10);
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{8}$/.test(s)) {
    const d = s.slice(0, 2);
    const m = s.slice(2, 4);
    const y = s.slice(4, 8);
    return `${y}-${m}-${d}`;
  }
  const iso = toIsoDateStr(s);
  return iso || new Date().toISOString().slice(0, 10);
};

// ============================================================================
// 4-WEEK (W1-W4) PROGRESS TRACKING & MANUAL WEEKLY DATE RANGE HELPERS
// ============================================================================

export const getTodayIsoLocal = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const pad2 = (n: number): string => String(n).padStart(2, "0");

export function getDefaultMonthWeekRanges(periodYYYYMM: string): MonthWeekConfig {
  const [yStr, mStr] = String(periodYYYYMM || "2026-04").split("-");
  const year = Number(yStr) || 2026;
  const monthNum = Math.min(12, Math.max(1, Number(mStr) || 4));
  const lastDay = new Date(year, monthNum, 0).getDate();
  const prefix = `${year}-${pad2(monthNum)}`;
  return {
    w1: { start: `${prefix}-01`, end: `${prefix}-07` },
    w2: { start: `${prefix}-08`, end: `${prefix}-14` },
    w3: { start: `${prefix}-15`, end: `${prefix}-21` },
    w4: { start: `${prefix}-22`, end: `${prefix}-${pad2(lastDay)}` },
  };
}

export function getFiscalPeriodForMonth(monthKey: FiscalMonthKey, cropYear = "FY2026"): string {
  const match = String(cropYear || "FY2026").match(/(\d{4})/);
  const baseYear = match ? Number(match[1]) : 2026;
  const col = FISCAL_MONTH_COLS.find((c) => c.key === monthKey);
  if (!col) return `${baseYear}-04`;
  const calMonthNum = col.mIdx + 1;
  const year = calMonthNum >= 4 ? baseYear : baseYear + 1;
  return `${year}-${pad2(calMonthNum)}`;
}

export function buildDefaultWeekConfig(cropYear = "FY2026"): WeekConfigFsDoc {
  const cleanCropYear = clampStr(cropYear || "FY2026", 12, "FY2026");
  const months = {} as Record<FiscalMonthKey, MonthWeekConfig>;
  FISCAL_MONTH_COLS.forEach(({ key }) => {
    months[key] = getDefaultMonthWeekRanges(getFiscalPeriodForMonth(key, cleanCropYear));
  });
  return {
    doc_id: toValidDocId(cleanCropYear, "FY2026"),
    crop_year: cleanCropYear,
    months,
  };
}

export function normalizeWeekConfigDoc(raw: any, cropYearFallback = "FY2026"): WeekConfigFsDoc {
  const cropYear = clampStr(raw?.crop_year || raw?.doc_id || cropYearFallback, 12, "FY2026");
  const defaults = buildDefaultWeekConfig(cropYear);
  const rawMonths = raw?.months && typeof raw.months === "object" ? raw.months : {};
  const months = {} as Record<FiscalMonthKey, MonthWeekConfig>;

  FISCAL_MONTH_COLS.forEach(({ key }) => {
    const defM = defaults.months[key];
    const srcM = rawMonths[key] && typeof rawMonths[key] === "object" ? rawMonths[key] : {};
    months[key] = {
      w1: {
        start: clampStr(toIsoDateStr(srcM.w1?.start) || defM.w1.start, 12, defM.w1.start),
        end: clampStr(toIsoDateStr(srcM.w1?.end) || defM.w1.end, 12, defM.w1.end),
      },
      w2: {
        start: clampStr(toIsoDateStr(srcM.w2?.start) || defM.w2.start, 12, defM.w2.start),
        end: clampStr(toIsoDateStr(srcM.w2?.end) || defM.w2.end, 12, defM.w2.end),
      },
      w3: {
        start: clampStr(toIsoDateStr(srcM.w3?.start) || defM.w3.start, 12, defM.w3.start),
        end: clampStr(toIsoDateStr(srcM.w3?.end) || defM.w3.end, 12, defM.w3.end),
      },
      w4: {
        start: clampStr(toIsoDateStr(srcM.w4?.start) || defM.w4.start, 12, defM.w4.start),
        end: clampStr(toIsoDateStr(srcM.w4?.end) || defM.w4.end, 12, defM.w4.end),
      },
    };
  });

  return {
    doc_id: toValidDocId(raw?.doc_id || cropYear, "FY2026"),
    crop_year: cropYear,
    months,
  };
}

export function getWeekRangesForMonth(
  monthKey: FiscalMonthKey,
  weekConfig?: WeekConfigFsDoc | null,
): MonthWeekConfig {
  if (weekConfig?.months?.[monthKey]) {
    return weekConfig.months[monthKey];
  }
  return getDefaultMonthWeekRanges(getFiscalPeriodForMonth(monthKey, weekConfig?.crop_year || "FY2026"));
}

export function resolveMonthAndWeekFromDate(
  dateIsoInput: string,
  weekConfig?: WeekConfigFsDoc | null,
): { monthKey: FiscalMonthKey; weekKey: WeekKey; range: WeekRange } {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(dateIsoInput) ? dateIsoInput : getTodayIsoLocal();
  const cfg = normalizeWeekConfigDoc(weekConfig || buildDefaultWeekConfig("FY2026"));

  for (const { key: monthKey } of FISCAL_MONTH_COLS) {
    const mCfg = cfg.months[monthKey];
    for (const wk of WEEK_KEYS) {
      const r = mCfg[wk];
      if (r?.start && r?.end && iso >= r.start && iso <= r.end) {
        return { monthKey, weekKey: wk, range: r };
      }
    }
  }

  // Fallback by calendar month + day bracket (w1:1-7, w2:8-14, w3:15-21, w4:22+)
  const [, mmStr, ddStr] = iso.split("-");
  const calIdx = Math.min(11, Math.max(0, (Number(mmStr) || 1) - 1));
  const fallbackMonthKey = (MONTH_KEYS[calIdx] || "apr") as FiscalMonthKey;
  const day = Number(ddStr) || 1;
  const fallbackWeek: WeekKey = day <= 7 ? "w1" : day <= 14 ? "w2" : day <= 21 ? "w3" : "w4";
  return {
    monthKey: fallbackMonthKey,
    weekKey: fallbackWeek,
    range: getWeekRangesForMonth(fallbackMonthKey, cfg)[fallbackWeek],
  };
}

export function getWeekRangeDayCount(range?: WeekRange | null): number {
  if (!range?.start || !range?.end) return 0;
  const s = new Date(`${range.start}T00:00:00`).getTime();
  const e = new Date(`${range.end}T00:00:00`).getTime();
  if (isNaN(s) || isNaN(e) || e < s) return 0;
  return Math.round((e - s) / 86400000) + 1;
}

const SHORT_MONTH_NAMES_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Ags",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

export function formatWeekRangeShort(range?: WeekRange | null): string {
  if (!range?.start || !range?.end) return "-";
  const [, sm, sd] = range.start.split("-");
  const [, em, ed] = range.end.split("-");
  const sMon = SHORT_MONTH_NAMES_ID[(Number(sm) || 1) - 1] || sm;
  const eMon = SHORT_MONTH_NAMES_ID[(Number(em) || 1) - 1] || em;
  if (sm === em) {
    return `${sd}–${ed} ${eMon}`;
  }
  return `${sd} ${sMon}–${ed} ${eMon}`;
}

export function sanitizeWeeksMap(
  rawWeeks: any,
): Partial<Record<WeekKey, WeeklyOpnameCell>> | undefined {
  if (!rawWeeks || typeof rawWeeks !== "object") return undefined;
  const result: Partial<Record<WeekKey, WeeklyOpnameCell>> = {};
  let hasAny = false;
  WEEK_KEYS.forEach((wk) => {
    const w = rawWeeks[wk];
    if (!w || typeof w !== "object") return;
    const inVal = Number(w.in);
    const idleVal = Number(w.idle);
    const pogVal = Number(w.pog);
    const clampedIdle = Number.isFinite(idleVal)
      ? Number(Math.max(-100000000, Math.min(100000000, idleVal)).toFixed(4))
      : 0;
    result[wk] = {
      in: Number.isFinite(inVal) && inVal > 0 ? Number(inVal.toFixed(4)) : 0,
      idle: clampedIdle,
      pog: Number.isFinite(pogVal) && pogVal > 0 ? Number(pogVal.toFixed(4)) : 0,
      visit_date: clampStr(toIsoDateStr(w.visit_date) || "", 20),
      updated_by: normalizeOpnameUpdatedBy(w.updated_by),
    };
    hasAny = true;
  });
  return hasAny ? result : undefined;
}

export function getLatestPopulatedWeek(
  weeks?: Partial<Record<WeekKey, WeeklyOpnameCell>> | null,
): { weekKey: WeekKey; cell: WeeklyOpnameCell } | null {
  if (!weeks || typeof weeks !== "object") return null;
  for (let i = WEEK_KEYS.length - 1; i >= 0; i--) {
    const wk = WEEK_KEYS[i];
    if (weeks[wk]) {
      return { weekKey: wk, cell: weeks[wk]! };
    }
  }
  return null;
}

export function computeCellEndingStock(
  cell:
    | MonthlyOpnameCell
    | { stock?: number; in?: number; idle?: number; pog?: number }
    | Pick<WeeklyOpnameCell, "in" | "idle" | "pog">
    | null
    | undefined,
  prevStock = 0,
  options?: { isWeekly?: boolean },
): number {
  const prev = Number.isFinite(Number(prevStock)) ? Math.max(0, Number(prevStock)) : 0;
  if (!cell) return prev;
  if (
    !options?.isWeekly &&
    "stock" in cell &&
    cell.stock !== undefined &&
    cell.stock !== null &&
    Number.isFinite(Number(cell.stock))
  ) {
    return Math.max(0, Number(safeParseFloat(cell.stock).toFixed(4)));
  }

  const inKg = safeParseFloat((cell as any).in);
  const idleKg = safeParseFloat((cell as any).idle);
  const pogKg = safeParseFloat((cell as any).pog);

  // Within a month (W1 -> W2 -> W3 -> W4), previous week's new `in` flows into next week's
  // opening stock while `idle` only tracks remaining carryover from the previous month.
  if (options?.isWeekly) {
    if (prev === 0 && pogKg === 0 && idleKg > 0 && idleKg !== inKg) {
      return Number((inKg + idleKg).toFixed(4));
    }
    if (inKg > 0 || pogKg > 0 || prev > 0) {
      return Math.max(0, Number((prev + inKg - pogKg).toFixed(4)));
    }
    return Math.max(0, Number(idleKg.toFixed(4)));
  }

  // Legacy monthly cell fallback: distinguish ending-style idle vs carryover-style idle (prev - pog)
  if (inKg === 0 && pogKg === 0) {
    return Math.max(0, Number(idleKg.toFixed(4)));
  }
  if (idleKg < 0) {
    return Math.max(0, Number((inKg + idleKg).toFixed(4)));
  }
  if (
    inKg > 0 &&
    Math.abs(idleKg - (prev - pogKg)) <= 0.001 &&
    Math.abs(idleKg - (prev + inKg - pogKg)) > 0.001
  ) {
    return Math.max(0, Number((inKg + idleKg).toFixed(4)));
  }
  if (idleKg > 0) {
    return Math.max(0, Number(idleKg.toFixed(4)));
  }
  if (prev === 0 && pogKg === 0) {
    return Math.max(0, Number(inKg.toFixed(4)));
  }
  const excessPogFromIn = Math.max(0, Number((pogKg - prev).toFixed(4)));
  const remainingIn = Math.max(0, Number((inKg - excessPogFromIn).toFixed(4)));
  return Number(remainingIn.toFixed(4));
}

export function recalculateWeeksIdle(
  rawWeeks: Partial<Record<WeekKey, WeeklyOpnameCell>> | null | undefined,
  monthOpeningStock = 0,
): Partial<Record<WeekKey, WeeklyOpnameCell>> | undefined {
  const weeks = sanitizeWeeksMap(rawWeeks);
  if (!weeks) return undefined;

  let remainingCarryover = Number.isFinite(Number(monthOpeningStock))
    ? Math.max(0, Number(monthOpeningStock))
    : 0;

  const updated: Partial<Record<WeekKey, WeeklyOpnameCell>> = {};
  WEEK_KEYS.forEach((wk) => {
    const wc = weeks[wk];
    if (!wc) return;
    remainingCarryover = Number((remainingCarryover - wc.pog).toFixed(4));
    updated[wk] = {
      ...wc,
      idle: remainingCarryover,
    };
  });

  return updated;
}

export function rollupMonthCellFromWeeks(
  rawWeeks: Partial<Record<WeekKey, WeeklyOpnameCell>> | null | undefined,
  fallbackUpdatedBy: OpnameUpdatedBy = "sales",
  prevMonthStock = 0,
): MonthlyOpnameCell | null {
  const weeks = sanitizeWeeksMap(rawWeeks);
  if (!weeks) return null;

  let running = Number.isFinite(Number(prevMonthStock)) ? Math.max(0, Number(prevMonthStock)) : 0;
  let hasSales = false;

  WEEK_KEYS.forEach((wk) => {
    const c = weeks[wk];
    if (!c) return;
    running = computeCellEndingStock(c, running, { isWeekly: true });
    if (c.updated_by === "sales") hasSales = true;
  });

  return {
    stock: Number(Math.max(0, Math.min(100000000, running)).toFixed(4)),
    updated_by: hasSales ? "sales" : normalizeOpnameUpdatedBy(fallbackUpdatedBy),
  };
}

export function sanitizeMonthCell(rawCell: any, prevStock = 0): MonthlyOpnameCell | null {
  if (!rawCell || typeof rawCell !== "object") return null;
  const rawStock =
    "stock" in rawCell && rawCell.stock !== undefined && rawCell.stock !== null
      ? Number(rawCell.stock)
      : computeCellEndingStock(rawCell, prevStock);
  const clampedStock = Number.isFinite(rawStock)
    ? Number(Math.max(0, Math.min(100000000, rawStock)).toFixed(4))
    : 0;
  return {
    stock: clampedStock,
    updated_by: normalizeOpnameUpdatedBy(rawCell.updated_by),
  };
}

const VALID_FISCAL_MONTH_KEYS = new Set<FiscalMonthKey>([
  "apr",
  "mei",
  "jun",
  "jul",
  "ags",
  "sep",
  "okt",
  "nov",
  "des",
  "jan",
  "feb",
  "mar",
]);

export function normalizeMonthKey(
  raw: any,
  fallback: FiscalMonthKey = "apr",
): FiscalMonthKey {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return fallback;
  if (VALID_FISCAL_MONTH_KEYS.has(s as FiscalMonthKey)) {
    return s as FiscalMonthKey;
  }
  const aliasMap: Record<string, FiscalMonthKey> = {
    april: "apr",
    may: "mei",
    june: "jun",
    juni: "jun",
    july: "jul",
    juli: "jul",
    aug: "ags",
    agu: "ags",
    august: "ags",
    agustus: "ags",
    sept: "sep",
    september: "sep",
    oct: "okt",
    october: "okt",
    oktober: "okt",
    november: "nov",
    dec: "des",
    december: "des",
    desember: "des",
    january: "jan",
    januari: "jan",
    february: "feb",
    februari: "feb",
    march: "mar",
    maret: "mar",
  };
  for (const [alias, key] of Object.entries(aliasMap)) {
    if (s === alias || s.startsWith(alias)) return key;
  }
  // Support YYYY-MM or numeric month (1..12)
  const ymMatch = s.match(/^\d{4}-(\d{1,2})/);
  if (ymMatch) {
    const mNum = Number(ymMatch[1]);
    const idxMap: FiscalMonthKey[] = [
      "jan", "feb", "mar", "apr", "mei", "jun",
      "jul", "ags", "sep", "okt", "nov", "des",
    ];
    if (mNum >= 1 && mNum <= 12) return idxMap[mNum - 1];
  }
  return fallback;
}

const clampNonNegWeight = (raw: any): number => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Number(Math.min(100000000, n).toFixed(4));
};

export function normalizeWeeklyCommitmentDoc(raw: any): WeeklyCommitmentFsDoc {
  const docId = toValidDocId(raw?.doc_id || "CMT-001", "CMT-001");
  return {
    doc_id: docId,
    area: clampStr(raw?.area || "-", 80, "-"),
    crop_type: toStrictDivision(raw?.crop_type),
    hybrid_name: clampStr(String(raw?.hybrid_name || "").toUpperCase(), 100, "UNKNOWN"),
    month_key: normalizeMonthKey(raw?.month_key, "apr"),
    w1: clampNonNegWeight(raw?.w1),
    w2: clampNonNegWeight(raw?.w2),
    w3: clampNonNegWeight(raw?.w3),
    w4: clampNonNegWeight(raw?.w4),
    actual_w1: clampNonNegWeight(raw?.actual_w1),
    actual_w2: clampNonNegWeight(raw?.actual_w2),
    actual_w3: clampNonNegWeight(raw?.actual_w3),
    actual_w4: clampNonNegWeight(raw?.actual_w4),
  };
}

export function areStockItemsEquivalent(baseItem: any, candidateItem: any): boolean {
  if (!baseItem || !candidateItem) return false;
  const baseHabis = String(baseItem?.condition || "").trim().toLowerCase() === "habis";
  const candHabis = String(candidateItem?.condition || "").trim().toLowerCase() === "habis";
  if (baseHabis !== candHabis) return false;

  if (Math.abs(safeParseFloat(baseItem?.stock) - safeParseFloat(candidateItem?.stock)) > 1e-4) {
    return false;
  }

  for (const { key: mk } of FISCAL_MONTH_COLS) {
    const baseHas = Boolean(baseItem?.[`has_${mk}`]);
    const candHas = Boolean(candidateItem?.[`has_${mk}`]);
    if (baseHas !== candHas) return false;

    if (Math.abs(safeParseFloat(baseItem?.[mk]) - safeParseFloat(candidateItem?.[mk])) > 1e-4) {
      return false;
    }
  }

  return true;
}

// ============================================================================
// WEEKLY PARTNER + HYBRID REPORTS (NO LOT) & MONTH-END LOT RECONCILIATION
// ============================================================================

export function buildWeeklyPartnerReportDocId(
  partnerId: string,
  hybridId: string,
  cropYear = "FY2026",
): string {
  const p = toValidDocId(partnerId, "PRT");
  const h = toValidDocId(hybridId, "HYB");
  const cy = toValidDocId(cropYear, "FY2026");
  return toValidDocId(`${p}__${h}__${cy}`, "WPR-DOC");
}

export function sanitizeWeeklyPartnerReportWeekCell(
  raw: any,
): WeeklyPartnerReportWeekCell | null {
  if (!raw || typeof raw !== "object") return null;
  const inVal = Number(raw.in);
  const pogVal = Number(raw.pog);
  const endingVal = Number(raw.ending);
  return {
    in: Number.isFinite(inVal) && inVal > 0 ? Number(Math.min(100000000, inVal).toFixed(4)) : 0,
    pog: Number.isFinite(pogVal) && pogVal > 0 ? Number(Math.min(100000000, pogVal).toFixed(4)) : 0,
    ending:
      Number.isFinite(endingVal) && endingVal > 0
        ? Number(Math.min(100000000, endingVal).toFixed(4))
        : 0,
    visit_date: clampStr(toIsoDateStr(raw.visit_date) || "", 20),
    updated_by: normalizeOpnameUpdatedBy(raw.updated_by),
  };
}

export function computeWeeklyPartnerReportMonthTotals(params: {
  weeks: Partial<Record<WeekKey, WeeklyPartnerReportWeekCell | null | undefined>>;
  openingStock?: number;
  status?: WeeklyPartnerReportStatus;
  reconciledAt?: any | null;
}): WeeklyPartnerReportMonth {
  const opening =
    Number.isFinite(Number(params.openingStock)) && Number(params.openingStock) > 0
      ? Number(Math.min(100000000, Number(params.openingStock)).toFixed(4))
      : 0;

  let running = opening;
  let totalIn = 0;
  let totalPog = 0;
  const cleanWeeks: Partial<Record<WeekKey, WeeklyPartnerReportWeekCell>> = {};

  WEEK_KEYS.forEach((wk) => {
    const rawCell = params.weeks?.[wk];
    if (!rawCell) return;
    const clean = sanitizeWeeklyPartnerReportWeekCell(rawCell);
    if (!clean) return;
    const weekEnding = Math.max(0, Number((running + clean.in - clean.pog).toFixed(4)));
    running = weekEnding;
    totalIn += clean.in;
    totalPog += clean.pog;
    cleanWeeks[wk] = {
      ...clean,
      ending: weekEnding,
    };
  });

  const status: WeeklyPartnerReportStatus =
    params.status === "reconciled" ? "reconciled" : "open";

  return {
    ...(cleanWeeks.w1 ? { w1: cleanWeeks.w1 } : {}),
    ...(cleanWeeks.w2 ? { w2: cleanWeeks.w2 } : {}),
    ...(cleanWeeks.w3 ? { w3: cleanWeeks.w3 } : {}),
    ...(cleanWeeks.w4 ? { w4: cleanWeeks.w4 } : {}),
    opening_stock: opening,
    total_in: Number(Math.min(100000000, totalIn).toFixed(4)),
    total_pog: Number(Math.min(100000000, totalPog).toFixed(4)),
    ending_stock: Math.max(0, Number(Math.min(100000000, running).toFixed(4))),
    status,
    ...(status === "reconciled" && params.reconciledAt !== undefined
      ? { reconciled_at: params.reconciledAt }
      : {}),
  };
}

export function sanitizeWeeklyPartnerReportMonth(
  raw: any,
): WeeklyPartnerReportMonth | null {
  if (!raw || typeof raw !== "object") return null;
  const weeks: Partial<Record<WeekKey, WeeklyPartnerReportWeekCell>> = {};
  WEEK_KEYS.forEach((wk) => {
    const sanitized = sanitizeWeeklyPartnerReportWeekCell(raw[wk]);
    if (sanitized) weeks[wk] = sanitized;
  });
  const openingStock =
    Number.isFinite(Number(raw.opening_stock)) && Number(raw.opening_stock) >= 0
      ? Number(raw.opening_stock)
      : Math.max(
          0,
          Number(
            (
              safeParseFloat(raw.ending_stock) -
              safeParseFloat(raw.total_in) +
              safeParseFloat(raw.total_pog)
            ).toFixed(4),
          ),
        );
  const status: WeeklyPartnerReportStatus =
    raw.status === "reconciled" ? "reconciled" : "open";

  // Preserve explicit weekly sums when weeks map exists; otherwise keep numeric fields
  if (Object.keys(weeks).length > 0) {
    return computeWeeklyPartnerReportMonthTotals({
      weeks,
      openingStock,
      status,
      reconciledAt: raw.reconciled_at ?? null,
    });
  }
  return {
    opening_stock: Number(Math.min(100000000, Math.max(0, openingStock)).toFixed(4)),
    total_in: clampNonNegWeight(raw.total_in),
    total_pog: clampNonNegWeight(raw.total_pog),
    ending_stock: clampNonNegWeight(raw.ending_stock),
    status,
    ...(status === "reconciled" && raw.reconciled_at !== undefined
      ? { reconciled_at: raw.reconciled_at }
      : {}),
  };
}

export function normalizeWeeklyPartnerReportDoc(raw: any): WeeklyPartnerReportFsDoc {
  const partnerId = toValidDocId(raw?.partner_id || "PRT", "PRT");
  const hybridId = toValidDocId(raw?.hybrid_id || "HYB", "HYB");
  const cropYear = clampStr(raw?.crop_year || "FY2026", 12, "FY2026");
  const docId = toValidDocId(
    raw?.doc_id || buildWeeklyPartnerReportDocId(partnerId, hybridId, cropYear),
    "WPR-DOC",
  );
  const out: WeeklyPartnerReportFsDoc = {
    doc_id: docId,
    partner_id: partnerId,
    hybrid_id: hybridId,
    employee_id: raw?.employee_id ? toValidDocId(raw.employee_id, "") || null : null,
    crop_year: cropYear,
  };
  FISCAL_MONTH_COLS.forEach(({ key }) => {
    const m = sanitizeWeeklyPartnerReportMonth(raw?.[key]);
    if (m) out[key] = m;
  });
  return out;
}

export function computePartnerHybridOpeningStock(params: {
  monthKey: FiscalMonthKey;
  partnerLotRows?: Array<Record<string, any>>;
  weeklyDoc?: WeeklyPartnerReportFsDoc | null;
}): number {
  const targetIdx = FISCAL_MONTH_COLS.findIndex((m) => m.key === params.monthKey);
  if (targetIdx <= 0) return 0;

  let lotOpeningSum = 0;
  let foundAnyPriorLot = false;
  (params.partnerLotRows || []).forEach((row) => {
    for (let i = targetIdx - 1; i >= 0; i--) {
      const pm = FISCAL_MONTH_COLS[i].key;
      if (row?.[`has_${pm}`]) {
        lotOpeningSum += safeParseFloat(row[pm]);
        foundAnyPriorLot = true;
        break;
      }
    }
  });
  if (foundAnyPriorLot) {
    return Math.max(0, Number(lotOpeningSum.toFixed(4)));
  }

  if (params.weeklyDoc) {
    for (let i = targetIdx - 1; i >= 0; i--) {
      const pm = FISCAL_MONTH_COLS[i].key;
      const cell = params.weeklyDoc[pm];
      if (cell) {
        return Math.max(0, safeParseFloat(cell.ending_stock));
      }
    }
  }
  return 0;
}

export interface PartnerHybridReconciliationResult {
  weeklyInKg: number;
  weeklyPogKg: number;
  weeklyEndingKg: number;
  hasWeeklyReport: boolean;
  lotInKg: number;
  lotPogKg: number;
  lotEndingKg: number;
  lotCount: number;
  selisihInKg: number;
  selisihPogKg: number;
  selisihLotKg: number;
  isMatched: boolean;
  status: "unreported" | "open" | "mismatch" | "reconciled";
}

export function computePartnerHybridReconciliation(params: {
  weeklyMonth: WeeklyPartnerReportMonth | null | undefined;
  lotRowsForPartnerHybrid: Array<Record<string, any>>;
  monthKey: FiscalMonthKey;
  openingStockKg?: number;
}): PartnerHybridReconciliationResult {
  const { weeklyMonth, lotRowsForPartnerHybrid, monthKey } = params;
  const weeklyInKg = Number(safeParseFloat(weeklyMonth?.total_in).toFixed(4));
  const weeklyPogKg = Number(safeParseFloat(weeklyMonth?.total_pog).toFixed(4));

  const hasWeeklyReport = Boolean(
    weeklyMonth &&
      (weeklyMonth.w1 ||
        weeklyMonth.w2 ||
        weeklyMonth.w3 ||
        weeklyMonth.w4 ||
        weeklyInKg > 0 ||
        weeklyPogKg > 0),
  );

  const effectiveOpeningKg =
    params.openingStockKg !== undefined
      ? Math.max(0, Number(safeParseFloat(params.openingStockKg).toFixed(4)))
      : Math.max(0, Number(safeParseFloat(weeklyMonth?.opening_stock).toFixed(4)));

  let weeklyEndingKg = effectiveOpeningKg;
  if (weeklyMonth) {
    const hasWeekCells = Boolean(
      weeklyMonth.w1 || weeklyMonth.w2 || weeklyMonth.w3 || weeklyMonth.w4,
    );
    if (hasWeekCells) {
      let running = effectiveOpeningKg;
      (["w1", "w2", "w3", "w4"] as const).forEach((wk) => {
        const cell = weeklyMonth[wk];
        if (!cell) return;
        const wIn = Math.max(0, safeParseFloat(cell.in));
        const wPog = Math.max(0, safeParseFloat(cell.pog));
        running = Math.max(0, Number((running + wIn - wPog).toFixed(4)));
      });
      weeklyEndingKg = running;
    } else if (params.openingStockKg !== undefined) {
      weeklyEndingKg = Math.max(
        0,
        Number((effectiveOpeningKg + weeklyInKg - weeklyPogKg).toFixed(4)),
      );
    } else {
      weeklyEndingKg = Number(safeParseFloat(weeklyMonth?.ending_stock).toFixed(4));
    }
  }

  let lotInKg = 0;
  let lotPogKg = 0;
  let lotEndingKg = 0;
  const activeLots = lotRowsForPartnerHybrid || [];
  const targetIdx = FISCAL_MONTH_COLS.findIndex((m) => m.key === monthKey);

  activeLots.forEach((row) => {
    const isDeleted = String(row?.condition || "").trim().toLowerCase() === "habis";
    if (row?.[`has_${monthKey}`] || row?.[`edited_${monthKey}`] || row?.isNew) {
      lotInKg += safeParseFloat(row?.[`in_${monthKey}`]);
      lotPogKg += safeParseFloat(row?.[`pog_${monthKey}`]);
      const monthVal =
        row?.[monthKey] !== undefined && row?.[monthKey] !== ""
          ? safeParseFloat(row?.[monthKey])
          : safeParseFloat(row?.stock);
      lotEndingKg += isDeleted ? 0 : monthVal;
    } else if (!isDeleted) {
      // Carryover stock from prior month contributes to ending stock if unchanged
      let foundPrior = false;
      for (let i = targetIdx - 1; i >= 0; i--) {
        const pm = FISCAL_MONTH_COLS[i].key;
        if (row?.[`has_${pm}`]) {
          lotEndingKg += safeParseFloat(row[pm]);
          foundPrior = true;
          break;
        }
      }
      if (!foundPrior && row?.stock !== undefined && row?.stock !== "") {
        lotEndingKg += safeParseFloat(row.stock);
      }
    }
  });

  lotInKg = Number(lotInKg.toFixed(4));
  lotPogKg = Number(lotPogKg.toFixed(4));
  lotEndingKg = Number(lotEndingKg.toFixed(4));

  const selisihInKg = Number((weeklyInKg - lotInKg).toFixed(4));
  const selisihPogKg = Number((weeklyPogKg - lotPogKg).toFixed(4));
  const selisihLotKg = Number((weeklyEndingKg - lotEndingKg).toFixed(4));
  const isMatched = Math.abs(selisihLotKg) <= 0.001;

  let status: PartnerHybridReconciliationResult["status"] = "unreported";
  if (!isMatched) {
    status = "mismatch";
  } else if (hasWeeklyReport) {
    if (weeklyMonth?.status === "reconciled") {
      status = "reconciled";
    } else {
      status = "open";
    }
  }

  return {
    weeklyInKg,
    weeklyPogKg,
    weeklyEndingKg,
    hasWeeklyReport,
    lotInKg,
    lotPogKg,
    lotEndingKg,
    lotCount: activeLots.length,
    selisihInKg,
    selisihPogKg,
    selisihLotKg,
    isMatched,
    status,
  };
}

