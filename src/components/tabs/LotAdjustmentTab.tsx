import React, { useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { StickyHorizontalScroll } from "../common/StickyHorizontalScroll";
import { cleanForMatch, extractExpFromLot, safeParseFloat } from "../../utils/formatters";
import {
  FISCAL_MONTH_COLS,
  parseDDMMYYYYToIso,
  toIsoDateStr,
  toValidDocId,
  type NormalizedDataset,
} from "../../utils/firestoreNormalization";
import {
  saveLotAdjustmentsFirestore,
  type LotAdjustmentInputRow,
  type LotAdjustmentResult,
} from "../../services/firestoreDb";

interface LotAdjustmentTabProps {
  firebaseUser: User | null | undefined;
  normalizedSnapshot: NormalizedDataset | null;
  drSalesData: any[];
  rawWorkingData: any[];
  employees: any[];
  kiosks: any[];
  onSavedRefresh: () => Promise<void>;
}

interface InitialInputRow {
  rowKey: string;
  lotNo: string;
  hybridName: string;
  channelName: string;
  qtyKgInput: string;
}

interface ProcessedAdjustmentRow {
  rowKey: string;
  hasDbInfo: boolean;
  sourceType: "dr" | "opname" | "lot" | "new";
  infoStatus: string;
  drDocId: string | null;
  hybridId: string | null;
  sku: string;
  dbStockInIdleKg: number | null;
  dbStockInKg: number | null;
  dbStockIdleKg: number | null;
  originalLotNo: string;
  originalHybridName: string;
  originalChannelName: string;
  originalPartnerId: string | null;
  originalEmployeeName: string;
  originalQtyKg: number | null;
  originalStockQtyKg: number | null;
  originalShippingDate: string;
  originalExpDate: string;
  // Editable columns
  lotNo: string;
  hybridName: string;
  channelName: string;
  qtyKgInput: string;
  employeeName: string;
  shippingDate: string;
  expDate: string;
}

interface HybridSkuEntry {
  doc_id: string;
  name: string;
  sku: string;
}

function makeEmptyInputRow(idx = 0): InitialInputRow {
  return {
    rowKey: `in_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    lotNo: "",
    hybridName: "",
    channelName: "",
    qtyKgInput: "",
  };
}

function toInputDateIso(val: unknown): string {
  const iso = parseDDMMYYYYToIso(String(val || "").trim());
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const fallback = toIsoDateStr(String(val || "").trim());
  return /^\d{4}-\d{2}-\d{2}$/.test(fallback) ? fallback : "";
}

function formatKgNumber(val: number): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("id-ID", { maximumFractionDigits: 4 });
}

function extractOpnameStockInfo(opRow: any): {
  hasCell: boolean;
  totalStockKg: number;
  inKg: number;
  idleKg: number;
  monthLabel: string;
} {
  let latestKey: string | null = null;
  let latestLabel = "";
  FISCAL_MONTH_COLS.forEach(({ key, label }) => {
    if (opRow?.[`has_${key}`]) {
      latestKey = key;
      latestLabel = label;
    }
  });
  if (latestKey) {
    const inKg = safeParseFloat(opRow?.[`in_${latestKey}`]);
    const idleKg = safeParseFloat(opRow?.[`idle_raw_${latestKey}`]);
    const totalStockKg = Math.max(0, Number((inKg + idleKg).toFixed(4)));
    return { hasCell: true, totalStockKg, inKg, idleKg, monthLabel: latestLabel };
  }
  const fallbackStock = Math.max(0, safeParseFloat(opRow?.stock));
  return {
    hasCell: opRow?.stock !== undefined && opRow?.stock !== null,
    totalStockKg: fallbackStock,
    inKg: fallbackStock,
    idleKg: 0,
    monthLabel: "",
  };
}

const LotAdjustmentTab: React.FC<LotAdjustmentTabProps> = ({
  firebaseUser,
  normalizedSnapshot,
  drSalesData,
  rawWorkingData,
  employees,
  kiosks,
  onSavedRefresh,
}) => {
  const [inputRows, setInputRows] = useState<InitialInputRow[]>(() => [makeEmptyInputRow(0)]);
  const [isProcessed, setIsProcessed] = useState(false);
  const [processedRows, setProcessedRows] = useState<ProcessedAdjustmentRow[]>([]);
  const [tableFilter, setTableFilter] = useState("");
  const [syncOpnameLogs, setSyncOpnameLogs] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<LotAdjustmentResult | null>(null);

  const activeEmployeeOptions = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    (employees || []).forEach((emp: any) => {
      const status = String(emp?.status || "").trim().toLowerCase();
      if (status === "nonaktif" || status === "inactive") return;
      const name = String(emp?.name || emp?.full_name || "").trim();
      const key = cleanForMatch(name);
      if (name && key && !seen.has(key)) {
        seen.add(key);
        list.push(name);
      }
    });
    return list.sort((a, b) => a.localeCompare(b));
  }, [employees]);

  const channelInfoMap = useMemo<
    Map<string, { doc_id: string | null; name: string; picName: string }>
  >(() => {
    const byCleanName = new Map<
      string,
      { doc_id: string | null; name: string; picName: string }
    >();
    const addEntry = (docId: string | null, rawName: string, picName: string) => {
      const name = String(rawName || "").trim();
      const clean = cleanForMatch(name);
      if (!clean) return;
      if (!byCleanName.has(clean)) {
        byCleanName.set(clean, { doc_id: docId, name, picName: String(picName || "").trim() });
      }
    };
    (normalizedSnapshot?.partners || []).forEach((p) => {
      addEntry(p.doc_id, p.partner_name, p.pic_name || "");
    });
    (kiosks || []).forEach((k: any) => {
      addEntry(k.doc_id || null, k.name || k.partner_name || "", k.pic || k.pic_name || "");
    });
    return byCleanName;
  }, [normalizedSnapshot, kiosks]);

  const channelSuggestions = useMemo(() => {
    return Array.from(channelInfoMap.values())
      .map((c: { doc_id: string | null; name: string; picName: string }) => c.name)
      .sort((a, b) => a.localeCompare(b));
  }, [channelInfoMap]);

  const hybridIndex = useMemo(() => {
    const hybridsById = new Map<string, HybridSkuEntry>();
    const hybridsByClean = new Map<string, HybridSkuEntry>();
    const skuToHybrid = new Map<string, HybridSkuEntry>();
    const lotHybridLookup = new Map<string, string>();
    const skuSuggestionsMap = new Map<string, string>(); // sku -> hybridName

    const registerSkuTokens = (rawSku: unknown, entry: HybridSkuEntry) => {
      const full = String(rawSku || "").trim().toUpperCase();
      if (!full) return;
      const tokens = full
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      if (!tokens.includes(full)) tokens.unshift(full);
      tokens.forEach((tok) => {
        const clean = cleanForMatch(tok);
        if (!clean) return;
        if (!skuToHybrid.has(clean)) {
          skuToHybrid.set(clean, { doc_id: entry.doc_id, name: entry.name, sku: tok });
        }
        if (!skuSuggestionsMap.has(tok) && !tok.includes(",")) {
          skuSuggestionsMap.set(tok, entry.name);
        }
      });
    };

    (normalizedSnapshot?.hybrids || []).forEach((h) => {
      const id = toValidDocId(h.doc_id || "", "");
      const name = String(h.hybrid_name || "").trim().toUpperCase();
      const rawSku = String(h.sku || "").trim().toUpperCase();
      if (!id || !name) return;
      const entry: HybridSkuEntry = {
        doc_id: id,
        name,
        sku: rawSku.split(",")[0]?.trim() || rawSku,
      };
      hybridsById.set(id, entry);
      const cleanName = cleanForMatch(name);
      if (cleanName && !hybridsByClean.has(cleanName)) {
        hybridsByClean.set(cleanName, entry);
      }
      registerSkuTokens(rawSku, entry);
    });

    (normalizedSnapshot?.lots || []).forEach((l) => {
      const lotId = toValidDocId(String(l.doc_id || "").toUpperCase(), "");
      const hybId = l.hybrid_id ? toValidDocId(l.hybrid_id, "") : "";
      if (lotId && hybId) lotHybridLookup.set(lotId, hybId);
      const hEntry = hybId ? hybridsById.get(hybId) : null;
      if (hEntry && l.sku) registerSkuTokens(l.sku, hEntry);
    });

    (normalizedSnapshot?.dr_shipments || []).forEach((d) => {
      if (!d.sku || !d.lot_no) return;
      const hybId = lotHybridLookup.get(toValidDocId(String(d.lot_no).toUpperCase(), ""));
      const hEntry = hybId ? hybridsById.get(hybId) : null;
      if (hEntry) registerSkuTokens(d.sku, hEntry);
    });

    (normalizedSnapshot?.opname_logs || []).forEach((o) => {
      if (!o.sku || !o.lot_no) return;
      const hybId = lotHybridLookup.get(toValidDocId(String(o.lot_no).toUpperCase(), ""));
      const hEntry = hybId ? hybridsById.get(hybId) : null;
      if (hEntry) registerSkuTokens(o.sku, hEntry);
    });

    const hybridOptions = Array.from(hybridsByClean.values())
      .map((e) => ({ value: e.name, label: e.sku ? `SKU: ${e.sku}` : "Hybrid" }))
      .sort((a, b) => a.value.localeCompare(b.value));

    const skuOptions = Array.from(skuSuggestionsMap.entries())
      .filter(([sku]) => !hybridsByClean.has(cleanForMatch(sku)))
      .map(([sku, hybName]) => ({ value: sku, label: `Hybrid: ${hybName}` }))
      .sort((a, b) => a.value.localeCompare(b.value));

    return {
      hybridsById,
      hybridsByClean,
      skuToHybrid,
      datalistOptions: [...hybridOptions, ...skuOptions],
    };
  }, [normalizedSnapshot]);

  const resolveHybridOrSkuInput = (rawInput: string): {
    matched: boolean;
    hybridId: string | null;
    hybridName: string;
    sku: string;
    matchedViaSku: boolean;
  } => {
    const val = String(rawInput || "").trim().toUpperCase();
    if (!val) {
      return { matched: false, hybridId: null, hybridName: "", sku: "", matchedViaSku: false };
    }
    const cleanVal = cleanForMatch(val);
    const byName = hybridIndex.hybridsByClean.get(cleanVal);
    if (byName) {
      return {
        matched: true,
        hybridId: byName.doc_id,
        hybridName: byName.name,
        sku: byName.sku,
        matchedViaSku: false,
      };
    }
    const bySku = hybridIndex.skuToHybrid.get(cleanVal);
    if (bySku) {
      return {
        matched: true,
        hybridId: bySku.doc_id,
        hybridName: bySku.name,
        sku: bySku.sku,
        matchedViaSku: true,
      };
    }
    return { matched: false, hybridId: null, hybridName: val, sku: "", matchedViaSku: false };
  };

  const lotSuggestions = useMemo(() => {
    const set = new Set<string>();
    (normalizedSnapshot?.lots || []).forEach((l) => {
      if (l.doc_id) set.add(String(l.doc_id).trim().toUpperCase());
    });
    (drSalesData || []).forEach((d: any) => {
      if (d?.lot) set.add(String(d.lot).trim().toUpperCase());
    });
    (rawWorkingData || []).forEach((w: any) => {
      if (w?.lot) set.add(String(w.lot).trim().toUpperCase());
    });
    return Array.from(set).filter(Boolean).sort();
  }, [normalizedSnapshot, drSalesData, rawWorkingData]);

  // Phase 1 handlers (4-column initial input table)
  const updateInitialCell = (
    rowKey: string,
    field: keyof Pick<InitialInputRow, "lotNo" | "hybridName" | "channelName" | "qtyKgInput">,
    value: string,
  ) => {
    setErrorMsg(null);
    setSaveSuccess(null);
    setInputRows((prev) =>
      prev.map((r) =>
        r.rowKey === rowKey
          ? {
              ...r,
              [field]: field === "lotNo" || field === "hybridName" ? value.toUpperCase() : value,
            }
          : r,
      ),
    );
  };

  const handleInitialPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    startRowIdx: number,
    startColIdx: number,
  ) => {
    const raw = e.clipboardData?.getData("text/plain") || "";
    if (!raw.includes("\t") && !raw.includes("\n")) return;

    e.preventDefault();
    const lines = raw
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .filter((line) => line.trim() !== "");
    if (lines.length === 0) return;

    const fieldOrder: Array<
      keyof Pick<InitialInputRow, "lotNo" | "hybridName" | "channelName" | "qtyKgInput">
    > = ["lotNo", "hybridName", "channelName", "qtyKgInput"];

    setInputRows((prev) => {
      const next = [...prev];
      lines.forEach((line, offset) => {
        const cols = line.split("\t");
        const targetIdx = startRowIdx + offset;
        while (next.length <= targetIdx) {
          next.push(makeEmptyInputRow(next.length));
        }
        const updated = { ...next[targetIdx] };
        cols.forEach((cellVal, cOffset) => {
          const colIdx = startColIdx + cOffset;
          const field = fieldOrder[colIdx];
          if (!field) return;
          const cleaned = cellVal.trim();
          updated[field] =
            field === "lotNo" || field === "hybridName"
              ? cleaned.toUpperCase()
              : field === "qtyKgInput"
                ? cleaned.replace(/,/g, "")
                : cleaned;
        });
        next[targetIdx] = updated;
      });
      return next;
    });
    setErrorMsg(null);
    setSaveSuccess(null);
  };

  const handleAddInitialRow = () => {
    setInputRows((prev) => [...prev, makeEmptyInputRow(prev.length)]);
    setErrorMsg(null);
  };

  const handleRemoveInitialRow = (rowKey: string) => {
    setInputRows((prev) => {
      const filtered = prev.filter((r) => r.rowKey !== rowKey);
      return filtered.length > 0 ? filtered : [makeEmptyInputRow(0)];
    });
  };

  const handleClearInitial = () => {
    setInputRows([makeEmptyInputRow(0)]);
    setProcessedRows([]);
    setIsProcessed(false);
    setTableFilter("");
    setErrorMsg(null);
    setSaveSuccess(null);
  };

  // Process: match each entered row against DB (prioritizing Opname total stock in+idle, DR, Lot)
  const handleProcess = () => {
    setErrorMsg(null);
    setSaveSuccess(null);

    const nonEmptyRows = inputRows.filter(
      (r) =>
        r.lotNo.trim() !== "" ||
        r.hybridName.trim() !== "" ||
        r.channelName.trim() !== "" ||
        r.qtyKgInput.trim() !== "",
    );

    if (nonEmptyRows.length === 0) {
      setErrorMsg(
        "Masukkan minimal 1 baris data (Lot / Hybrid atau SKU / Channel / Qty) lalu klik Process.",
      );
      return;
    }

    for (let i = 0; i < nonEmptyRows.length; i++) {
      const r = nonEmptyRows[i];
      if (!toValidDocId(r.lotNo.trim().toUpperCase(), "")) {
        setErrorMsg(`Baris ${i + 1}: Nomor Lot wajib diisi dengan huruf/angka valid.`);
        return;
      }
      if (r.qtyKgInput.trim() !== "") {
        const q = Number(r.qtyKgInput);
        if (!Number.isFinite(q) || q < 0) {
          setErrorMsg(`Baris ${i + 1} (${r.lotNo}): Qty harus angka >= 0.`);
          return;
        }
      }
    }

    const lotsById = new Map<string, any>();
    (normalizedSnapshot?.lots || []).forEach((l) => {
      const id = toValidDocId(String(l.doc_id || "").toUpperCase(), "");
      if (id) lotsById.set(id, l);
    });

    const partnersById = new Map<string, any>();
    (normalizedSnapshot?.partners || []).forEach((p) => {
      if (p.doc_id) partnersById.set(toValidDocId(p.doc_id, ""), p);
    });

    const results: ProcessedAdjustmentRow[] = [];

    nonEmptyRows.forEach((inRow, idx) => {
      const lotNo = toValidDocId(inRow.lotNo.trim().toUpperCase(), "");
      const enteredHybridRaw = inRow.hybridName.trim().toUpperCase();
      const resolvedEntered = resolveHybridOrSkuInput(enteredHybridRaw);
      const enteredChannel = inRow.channelName.trim();
      const cleanEnteredChannel = cleanForMatch(enteredChannel);
      const hasEnteredQty = inRow.qtyKgInput.trim() !== "";
      const enteredQtyNum = hasEnteredQty ? Number(inRow.qtyKgInput) : null;

      const lotDoc = lotsById.get(lotNo) || null;
      const lotHybridObj = lotDoc?.hybrid_id
        ? hybridIndex.hybridsById.get(toValidDocId(lotDoc.hybrid_id, "")) || null
        : null;

      // Match Opname Logs (source of total stock: in + idle)
      const opnameMatches = (rawWorkingData || []).filter(
        (w: any) => toValidDocId(String(w?.lot || "").toUpperCase(), "") === lotNo,
      );
      const exactOpname = cleanEnteredChannel
        ? opnameMatches.find((w: any) => cleanForMatch(w?.kiosk || "") === cleanEnteredChannel)
        : null;
      const chosenOpname =
        exactOpname || (!cleanEnteredChannel && opnameMatches.length > 0 ? opnameMatches[0] : null);

      // Match DR Shipments
      const drMatchesForLot = (drSalesData || []).filter(
        (d: any) => toValidDocId(String(d?.lot || "").toUpperCase(), "") === lotNo,
      );
      const exactDrMatch = cleanEnteredChannel
        ? drMatchesForLot.find(
            (d: any) => cleanForMatch(d?.channel || "") === cleanEnteredChannel,
          )
        : null;
      const chosenDr =
        exactDrMatch || (!cleanEnteredChannel && drMatchesForLot.length > 0 ? drMatchesForLot[0] : null);

      // 1. Prioritize Opname total stock (in + idle) whenever Opname log exists
      if (chosenOpname) {
        const stockInfo = extractOpnameStockInfo(chosenOpname);
        const partnerId = chosenOpname.partner_id
          ? toValidDocId(String(chosenOpname.partner_id), "")
          : chosenDr?.partner_id
            ? toValidDocId(String(chosenDr.partner_id), "")
            : null;
        const partnerDoc = partnerId ? partnersById.get(partnerId) : null;
        const dbChannel = String(
          chosenOpname.kiosk || chosenDr?.channel || partnerDoc?.partner_name || "",
        ).trim();
        const dbEmployee = String(
          chosenOpname.pic ||
            chosenOpname.name ||
            chosenDr?.pic ||
            partnerDoc?.pic_name ||
            "",
        ).trim();
        const dbHybrid = String(
          chosenOpname.hybrid || chosenDr?.hybrid || lotHybridObj?.name || "",
        ).trim();
        const dbSku = String(
          resolvedEntered.sku || chosenOpname.sku || chosenDr?.sku || lotDoc?.sku || "",
        ).trim();
        const dbShipDate = toInputDateIso(
          chosenDr?.drDate || chosenOpname.drDate || lotDoc?.shipping_date,
        );
        const dbExpDate = toInputDateIso(
          chosenOpname.exp || chosenDr?.expired || lotDoc?.exp_date,
        );

        const targetChannel = enteredChannel || dbChannel;
        const matchedTargetPartner = targetChannel
          ? channelInfoMap.get(cleanForMatch(targetChannel))
          : null;
        const targetEmployee =
          enteredChannel &&
          cleanForMatch(targetChannel) !== cleanForMatch(dbChannel) &&
          matchedTargetPartner?.picName
            ? matchedTargetPartner.picName
            : dbEmployee;

        const targetQty = enteredQtyNum !== null ? enteredQtyNum : stockInfo.totalStockKg;
        const displayHybrid = enteredHybridRaw || dbHybrid || dbSku;
        const drId = chosenDr?.doc_id ? toValidDocId(String(chosenDr.doc_id), "") : null;
        const isSameChannel =
          !enteredChannel || cleanForMatch(enteredChannel) === cleanForMatch(dbChannel);

        const infoParts = [
          `Tersedia · In ${formatKgNumber(stockInfo.inKg)} + Idle ${formatKgNumber(stockInfo.idleKg)} = ${formatKgNumber(stockInfo.totalStockKg)} kg`,
        ];
        if (resolvedEntered.matchedViaSku && resolvedEntered.hybridName) {
          infoParts.push(`Hybrid: ${resolvedEntered.hybridName}`);
        }

        results.push({
          rowKey: `proc_${inRow.rowKey}_${idx}`,
          hasDbInfo: true,
          sourceType: "opname",
          infoStatus: infoParts.join(" · "),
          drDocId: isSameChannel ? drId : null,
          hybridId: resolvedEntered.hybridId || lotHybridObj?.doc_id || null,
          sku: dbSku,
          dbStockInIdleKg: stockInfo.totalStockKg,
          dbStockInKg: stockInfo.inKg,
          dbStockIdleKg: stockInfo.idleKg,
          originalLotNo: lotNo,
          originalHybridName: dbHybrid,
          originalChannelName: dbChannel,
          originalPartnerId: partnerId,
          originalEmployeeName: dbEmployee,
          originalQtyKg: stockInfo.totalStockKg,
          originalStockQtyKg: stockInfo.totalStockKg,
          originalShippingDate: dbShipDate,
          originalExpDate: dbExpDate,
          lotNo,
          hybridName: displayHybrid,
          channelName: targetChannel,
          qtyKgInput: String(targetQty),
          employeeName: targetEmployee,
          shippingDate: dbShipDate,
          expDate: dbExpDate,
        });
        return;
      }

      // 2. Fallback to DR Shipment if no Opname Log exists for this lot/channel
      const fallbackDr = chosenDr || drMatchesForLot[0] || null;
      if (fallbackDr) {
        const drId = fallbackDr.doc_id ? toValidDocId(String(fallbackDr.doc_id), "") : null;
        const partnerId = fallbackDr.partner_id
          ? toValidDocId(String(fallbackDr.partner_id), "")
          : null;
        const partnerDoc = partnerId ? partnersById.get(partnerId) : null;
        const dbChannel = String(fallbackDr.channel || partnerDoc?.partner_name || "").trim();
        const dbEmployee = String(fallbackDr.pic || partnerDoc?.pic_name || "").trim();
        const dbHybrid = String(fallbackDr.hybrid || lotHybridObj?.name || "").trim();
        const dbSku = String(resolvedEntered.sku || fallbackDr.sku || lotDoc?.sku || "").trim();
        const dbQty = Number.isFinite(Number(fallbackDr.qty)) ? Number(fallbackDr.qty) : 0;
        const dbShipDate = toInputDateIso(fallbackDr.drDate || lotDoc?.shipping_date);
        const dbExpDate = toInputDateIso(fallbackDr.expired || lotDoc?.exp_date);

        const targetChannel = enteredChannel || dbChannel;
        const matchedTargetPartner = targetChannel
          ? channelInfoMap.get(cleanForMatch(targetChannel))
          : null;
        const targetEmployee =
          enteredChannel &&
          cleanForMatch(targetChannel) !== cleanForMatch(dbChannel) &&
          matchedTargetPartner?.picName
            ? matchedTargetPartner.picName
            : dbEmployee;
        const targetQty = enteredQtyNum !== null ? enteredQtyNum : dbQty;
        const displayHybrid = enteredHybridRaw || dbHybrid || dbSku;

        const isSameChannel =
          !enteredChannel || cleanForMatch(enteredChannel) === cleanForMatch(dbChannel);
        const infoParts = [`Tersedia · DR Awal ${formatKgNumber(dbQty)} kg`];
        if (!isSameChannel && dbChannel) infoParts.push(`Channel DR: ${dbChannel}`);
        if (resolvedEntered.matchedViaSku && resolvedEntered.hybridName) {
          infoParts.push(`Hybrid: ${resolvedEntered.hybridName}`);
        }

        results.push({
          rowKey: `proc_${inRow.rowKey}_${idx}`,
          hasDbInfo: true,
          sourceType: "dr",
          infoStatus: infoParts.join(" · "),
          drDocId: isSameChannel ? drId : null,
          hybridId: resolvedEntered.hybridId || lotHybridObj?.doc_id || null,
          sku: dbSku,
          dbStockInIdleKg: null,
          dbStockInKg: null,
          dbStockIdleKg: null,
          originalLotNo: lotNo,
          originalHybridName: dbHybrid,
          originalChannelName: dbChannel,
          originalPartnerId: partnerId,
          originalEmployeeName: dbEmployee,
          originalQtyKg: dbQty,
          originalStockQtyKg: null,
          originalShippingDate: dbShipDate,
          originalExpDate: dbExpDate,
          lotNo,
          hybridName: displayHybrid,
          channelName: targetChannel,
          qtyKgInput: String(targetQty),
          employeeName: targetEmployee,
          shippingDate: dbShipDate,
          expDate: dbExpDate,
        });
        return;
      }

      // 3. Fallback to Master Lot doc
      if (lotDoc) {
        const dbHybrid = lotHybridObj?.name || "";
        const dbSku = String(resolvedEntered.sku || lotDoc.sku || lotHybridObj?.sku || "").trim();
        const dbQty = Number.isFinite(Number(lotDoc.initial_dr_kg))
          ? Number(lotDoc.initial_dr_kg)
          : 0;
        const dbShipDate = toInputDateIso(lotDoc.shipping_date);
        const dbExpDate = toInputDateIso(lotDoc.exp_date);
        const matchedChannel = cleanEnteredChannel ? channelInfoMap.get(cleanEnteredChannel) : null;

        const infoParts = [`Tersedia · Master Lot ${formatKgNumber(dbQty)} kg`];
        if (resolvedEntered.matchedViaSku && resolvedEntered.hybridName) {
          infoParts.push(`Hybrid: ${resolvedEntered.hybridName}`);
        }

        results.push({
          rowKey: `proc_${inRow.rowKey}_${idx}`,
          hasDbInfo: true,
          sourceType: "lot",
          infoStatus: infoParts.join(" · "),
          drDocId: null,
          hybridId: resolvedEntered.hybridId || lotHybridObj?.doc_id || null,
          sku: dbSku,
          dbStockInIdleKg: null,
          dbStockInKg: null,
          dbStockIdleKg: null,
          originalLotNo: lotNo,
          originalHybridName: dbHybrid,
          originalChannelName: "",
          originalPartnerId: null,
          originalEmployeeName: "",
          originalQtyKg: dbQty,
          originalStockQtyKg: null,
          originalShippingDate: dbShipDate,
          originalExpDate: dbExpDate,
          lotNo,
          hybridName: enteredHybridRaw || dbHybrid || dbSku,
          channelName: enteredChannel,
          qtyKgInput: String(enteredQtyNum !== null ? enteredQtyNum : dbQty),
          employeeName:
            matchedChannel?.picName && matchedChannel.picName !== "-" ? matchedChannel.picName : "",
          shippingDate: dbShipDate,
          expDate: dbExpDate,
        });
        return;
      }

      // 4. Not available in DB
      const matchedChannel = cleanEnteredChannel ? channelInfoMap.get(cleanEnteredChannel) : null;
      const inferredPic =
        matchedChannel?.picName && matchedChannel.picName !== "-" ? matchedChannel.picName : "";

      const unavailableLabel =
        resolvedEntered.matchedViaSku && resolvedEntered.hybridName
          ? `Informasi tidak tersedia · Hybrid: ${resolvedEntered.hybridName}`
          : "Informasi tidak tersedia";

      results.push({
        rowKey: `proc_${inRow.rowKey}_${idx}`,
        hasDbInfo: false,
        sourceType: "new",
        infoStatus: unavailableLabel,
        drDocId: null,
        hybridId: resolvedEntered.hybridId,
        sku: resolvedEntered.sku,
        dbStockInIdleKg: null,
        dbStockInKg: null,
        dbStockIdleKg: null,
        originalLotNo: lotNo,
        originalHybridName: "",
        originalChannelName: "",
        originalPartnerId: matchedChannel?.doc_id || null,
        originalEmployeeName: "",
        originalQtyKg: null,
        originalStockQtyKg: null,
        originalShippingDate: "",
        originalExpDate: "",
        lotNo,
        hybridName: enteredHybridRaw,
        channelName: enteredChannel,
        qtyKgInput: enteredQtyNum !== null ? String(enteredQtyNum) : "0",
        employeeName: inferredPic,
        shippingDate: "",
        expDate: toInputDateIso(extractExpFromLot(lotNo)) || "",
      });
    });

    setProcessedRows(results);
    setIsProcessed(true);
    setTableFilter("");
  };

  // Phase 2 handlers
  const updateProcessedField = (
    rowKey: string,
    field: keyof Pick<
      ProcessedAdjustmentRow,
      | "lotNo"
      | "hybridName"
      | "channelName"
      | "qtyKgInput"
      | "employeeName"
      | "shippingDate"
      | "expDate"
    >,
    value: string,
  ) => {
    setErrorMsg(null);
    setSaveSuccess(null);
    setProcessedRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        if (field === "lotNo") {
          return { ...row, lotNo: value.toUpperCase() };
        }
        if (field === "hybridName") {
          const upper = value.toUpperCase();
          const resolved = resolveHybridOrSkuInput(upper);
          return {
            ...row,
            hybridName: upper,
            hybridId: resolved.hybridId || row.hybridId,
            sku: resolved.sku || row.sku,
          };
        }
        if (field === "channelName") {
          const matchedCh = channelInfoMap.get(cleanForMatch(value));
          const shouldAutoFillPic =
            Boolean(matchedCh?.picName) &&
            matchedCh?.picName !== "-" &&
            (!row.employeeName ||
              cleanForMatch(row.employeeName) === cleanForMatch(row.originalEmployeeName));
          return {
            ...row,
            channelName: value,
            employeeName: shouldAutoFillPic ? matchedCh!.picName : row.employeeName,
          };
        }
        return { ...row, [field]: value };
      }),
    );
  };

  const handleBackToInitial = () => {
    setIsProcessed(false);
    setErrorMsg(null);
    setSaveSuccess(null);
  };

  const handleSave = async () => {
    if (!normalizedSnapshot) {
      setErrorMsg("Dataset database belum termuat. Silakan tunggu atau muat ulang halaman.");
      return;
    }
    if (processedRows.length === 0) {
      setErrorMsg("Tidak ada baris untuk disimpan.");
      return;
    }

    setErrorMsg(null);
    setSaveSuccess(null);

    const payloadRows: LotAdjustmentInputRow[] = [];
    for (let i = 0; i < processedRows.length; i++) {
      const r = processedRows[i];
      const validLot = toValidDocId(r.lotNo.trim().toUpperCase(), "");
      if (!validLot) {
        setErrorMsg(`Baris ${i + 1}: Nomor Lot wajib diisi dengan huruf/angka valid.`);
        return;
      }
      const parsedQty = Number(r.qtyKgInput);
      if (!Number.isFinite(parsedQty) || parsedQty < 0) {
        setErrorMsg(`Baris ${i + 1} (${validLot}): Qty harus berupa angka >= 0.`);
        return;
      }
      const resolvedHybrid = resolveHybridOrSkuInput(r.hybridName);
      payloadRows.push({
        rowKey: r.rowKey,
        sourceType: r.sourceType,
        drDocId: r.drDocId,
        originalLotNo: r.originalLotNo,
        originalQty: r.originalQtyKg,
        originalStockQty: r.originalStockQtyKg,
        originalPartnerId: r.originalPartnerId,
        originalEmployeeName: r.originalEmployeeName,
        lotNo: validLot,
        hybridId: resolvedHybrid.hybridId || r.hybridId,
        hybridName: r.hybridName.trim() || null,
        employeeName: r.employeeName.trim(),
        qtyKg: parsedQty,
        channelName: r.channelName.trim(),
        shippingDate: r.shippingDate,
        expDate: r.expDate,
        sku: resolvedHybrid.sku || r.sku || null,
      });
    }

    setIsSaving(true);
    try {
      const res = await saveLotAdjustmentsFirestore(
        firebaseUser,
        payloadRows,
        normalizedSnapshot,
        { syncOpnameLogs },
      );
      await onSavedRefresh();
      setSaveSuccess(res);

      setProcessedRows((prev) =>
        prev.map((row, idx) => {
          const validLot = toValidDocId(row.lotNo.trim().toUpperCase(), row.lotNo);
          const nextDrId = res.touchedDrIds[idx] || row.drDocId;
          const nextQty = Number(row.qtyKgInput) || 0;
          const chMatch = channelInfoMap.get(cleanForMatch(row.channelName));
          const isOpnameSource = row.sourceType === "opname";
          return {
            ...row,
            hasDbInfo: true,
            sourceType: isOpnameSource ? "opname" : "dr",
            infoStatus: `Tersimpan · ${formatKgNumber(nextQty)} kg`,
            drDocId: nextDrId || null,
            dbStockInIdleKg: isOpnameSource ? nextQty : row.dbStockInIdleKg,
            lotNo: validLot,
            originalLotNo: validLot,
            originalHybridName: row.hybridName.trim(),
            originalChannelName: row.channelName.trim(),
            originalPartnerId: chMatch?.doc_id || row.originalPartnerId,
            originalEmployeeName: row.employeeName.trim(),
            originalQtyKg: nextQty,
            originalStockQtyKg: isOpnameSource ? nextQty : row.originalStockQtyKg,
            originalShippingDate: row.shippingDate,
            originalExpDate: row.expDate,
          };
        }),
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Gagal menyimpan data adjustment ke database.");
    } finally {
      setIsSaving(false);
    }
  };

  const filteredProcessedRows = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    if (!q) return processedRows;
    return processedRows.filter(
      (r) =>
        r.lotNo.toLowerCase().includes(q) ||
        r.hybridName.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.channelName.toLowerCase().includes(q) ||
        r.employeeName.toLowerCase().includes(q) ||
        r.infoStatus.toLowerCase().includes(q),
    );
  }, [processedRows, tableFilter]);

  return (
    <div className="pb-16 space-y-3">
      <datalist id="lot-adj-lot-list">
        {lotSuggestions.map((lot) => (
          <option key={lot} value={lot} />
        ))}
      </datalist>
      <datalist id="lot-adj-hybrid-list">
        {hybridIndex.datalistOptions.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </datalist>
      <datalist id="lot-adj-channel-list">
        {channelSuggestions.map((ch) => (
          <option key={ch} value={ch} />
        ))}
      </datalist>

      <div className="bg-white rounded-xl border border-[#d9dcf0] shadow-[0_1px_4px_rgba(24,26,44,0.04)] overflow-hidden">
        {/* Toolbar */}
        <div className="p-3 bg-[#f7f8ff] border-b border-[#e2e4f3] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#434655] tabular-nums">
            <span className="font-bold text-[#181a2c]">
              {isProcessed ? "Hasil Pengecekan & Edit Lot" : "Input Adjustment Lot"}
            </span>
            <span className="text-[#c5c7da]">·</span>
            <span>
              {isProcessed ? `${processedRows.length} baris diproses` : `${inputRows.length} baris`}
            </span>
            {!isProcessed && (
              <>
                <span className="text-[#c5c7da]">·</span>
                <span className="text-[#696e87]">
                  Isi Lot, Hybrid / SKU, Channel, Qty (atau paste langsung dari Excel)
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {!isProcessed ? (
              <>
                <button
                  type="button"
                  onClick={handleAddInitialRow}
                  className="h-9 px-3 rounded-lg border border-[#cfd3eb] bg-white hover:bg-[#eef2ff] text-xs font-bold text-[#181a2c] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <span className="material-symbols-outlined text-[15px]">add</span>
                  <span>Tambah Baris</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearInitial}
                  className="h-9 px-3 rounded-lg border border-[#cfd3eb] bg-white hover:bg-[#f4f6ff] text-xs font-bold text-[#5d6175] whitespace-nowrap cursor-pointer transition-colors"
                >
                  Bersihkan
                </button>
                <button
                  type="button"
                  onClick={handleProcess}
                  className="h-9 px-4 rounded-lg bg-[#154be2] hover:bg-[#123fc2] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <span>Process</span>
                </button>
              </>
            ) : (
              <>
                <div className="relative">
                  <span className="material-symbols-outlined text-[15px] text-[#787d96] absolute left-2.5 top-1/2 -translate-y-1/2">
                    search
                  </span>
                  <input
                    type="text"
                    value={tableFilter}
                    onChange={(e) => setTableFilter(e.target.value)}
                    placeholder="Filter tabel..."
                    className="h-9 pl-7 pr-2.5 rounded-lg border border-[#cfd3eb] bg-white text-xs text-[#181a2c] placeholder:text-[#868ca8] focus:outline-none focus:ring-2 focus:ring-[#154be2]/25 focus:border-[#154be2] w-36"
                  />
                </div>

                <label className="h-9 px-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#434655] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncOpnameLogs}
                    onChange={(e) => setSyncOpnameLogs(e.target.checked)}
                    className="size-3.5 rounded border-[#c6c9e0] text-[#154be2] focus:ring-[#154be2]"
                  />
                  <span className="whitespace-nowrap">Sync Opname</span>
                </label>

                <button
                  type="button"
                  onClick={handleBackToInitial}
                  disabled={isSaving}
                  className="h-9 px-3 rounded-lg border border-[#cfd3eb] bg-white hover:bg-[#f4f6ff] text-xs font-bold text-[#434655] whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
                >
                  Ubah Input
                </button>

                <button
                  type="button"
                  onClick={handleSave}
                  disabled={isSaving || processedRows.length === 0}
                  className="h-9 px-4 rounded-lg bg-[#154be2] hover:bg-[#123fc2] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[15px]">
                    {isSaving ? "sync" : "save"}
                  </span>
                  <span>{isSaving ? "Menyimpan..." : "Save"}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Status / Error Strip */}
        {(errorMsg || saveSuccess) && (
          <div className="px-3 py-2 border-b border-[#e2e4f3] bg-white text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums">
            {errorMsg && (
              <div className="text-rose-700 font-bold flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[15px]">error</span>
                <span>{errorMsg}</span>
              </div>
            )}
            {!errorMsg && saveSuccess && (
              <div className="text-emerald-700 font-bold flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[15px]">check_circle</span>
                <span>
                  Data berhasil diupdate: {saveSuccess.updatedDr + saveSuccess.createdDr} DR ·{" "}
                  {saveSuccess.updatedLots + saveSuccess.createdLots} Lot
                  {saveSuccess.createdHybrids > 0 ? ` · ${saveSuccess.createdHybrids} Hybrid baru` : ""}
                  {saveSuccess.createdPartners + saveSuccess.updatedPartners > 0
                    ? ` · ${saveSuccess.createdPartners + saveSuccess.updatedPartners} Channel`
                    : ""}
                  {saveSuccess.updatedOpnameLogs > 0
                    ? ` · ${saveSuccess.updatedOpnameLogs} Opname Log`
                    : ""}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Phase 1 Table: Only Lot, Hybrid / SKU, Channel, Qty */}
        {!isProcessed ? (
          <StickyHorizontalScroll>
            <table className="w-full min-w-[740px] text-left border-collapse">
              <thead>
                <tr className="bg-[#f1f3fb] border-b border-[#d9dcf0] text-[11px] font-bold uppercase tracking-wider text-[#3d4152]">
                  <th className="py-2.5 px-2 w-10 text-center border-r border-[#e4e6f4]">#</th>
                  <th className="py-2.5 px-2.5 min-w-[180px] border-r border-[#e4e6f4]">Lot</th>
                  <th className="py-2.5 px-2.5 min-w-[200px] border-r border-[#e4e6f4]">
                    Hybrid / SKU
                  </th>
                  <th className="py-2.5 px-2.5 min-w-[220px] border-r border-[#e4e6f4]">Channel</th>
                  <th className="py-2.5 px-2.5 w-[135px] text-right border-r border-[#e4e6f4]">
                    Qty (kg)
                  </th>
                  <th className="py-2.5 px-2 w-14 text-center">Hapus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e4e6f4] text-xs">
                {inputRows.map((row, idx) => (
                  <tr key={row.rowKey} className="h-10 bg-white hover:bg-[#fafbff]">
                    <td className="px-2 text-center font-semibold text-[#696e87] tabular-nums border-r border-[#eceef8]">
                      {idx + 1}
                    </td>
                    <td className="p-0 border-r border-[#eceef8]">
                      <input
                        type="text"
                        list="lot-adj-lot-list"
                        aria-label={`Lot baris ${idx + 1}`}
                        value={row.lotNo}
                        onChange={(e) => updateInitialCell(row.rowKey, "lotNo", e.target.value)}
                        onPaste={(e) => handleInitialPaste(e, idx, 0)}
                        placeholder="No. Lot"
                        className="w-full h-10 px-2.5 bg-transparent font-mono font-bold text-xs uppercase text-[#181a2c] placeholder:normal-case placeholder:font-sans placeholder:text-[#a2a7c0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                      />
                    </td>
                    <td className="p-0 border-r border-[#eceef8]">
                      <input
                        type="text"
                        list="lot-adj-hybrid-list"
                        aria-label={`Hybrid atau SKU baris ${idx + 1}`}
                        value={row.hybridName}
                        onChange={(e) =>
                          updateInitialCell(row.rowKey, "hybridName", e.target.value)
                        }
                        onPaste={(e) => handleInitialPaste(e, idx, 1)}
                        placeholder="Hybrid atau SKU"
                        className="w-full h-10 px-2.5 bg-transparent text-xs font-semibold uppercase text-[#181a2c] placeholder:normal-case placeholder:font-normal placeholder:text-[#a2a7c0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                      />
                    </td>
                    <td className="p-0 border-r border-[#eceef8]">
                      <input
                        type="text"
                        list="lot-adj-channel-list"
                        aria-label={`Channel baris ${idx + 1}`}
                        value={row.channelName}
                        onChange={(e) =>
                          updateInitialCell(row.rowKey, "channelName", e.target.value)
                        }
                        onPaste={(e) => handleInitialPaste(e, idx, 2)}
                        placeholder="Nama Channel"
                        className="w-full h-10 px-2.5 bg-transparent text-xs font-medium text-[#181a2c] placeholder:text-[#a2a7c0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                      />
                    </td>
                    <td className="p-0 border-r border-[#eceef8]">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        aria-label={`Qty kg baris ${idx + 1}`}
                        value={row.qtyKgInput}
                        onChange={(e) =>
                          updateInitialCell(row.rowKey, "qtyKgInput", e.target.value)
                        }
                        onPaste={(e) => handleInitialPaste(e, idx, 3)}
                        placeholder="Stock DB"
                        className="w-full h-10 px-2.5 bg-transparent text-right font-bold text-xs tabular-nums text-[#181a2c] placeholder:font-normal placeholder:text-[#a2a7c0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                      />
                    </td>
                    <td className="px-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => handleRemoveInitialRow(row.rowKey)}
                        title="Hapus baris"
                        className="size-7 rounded-md border border-[#d9dcf0] bg-white hover:bg-rose-50 hover:text-rose-700 text-[#696e87] inline-flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <span className="material-symbols-outlined text-[15px]">close</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StickyHorizontalScroll>
        ) : (
          /* Phase 2 Table: Shows DB Total Stock (In+Idle) + existing info (or unavailable) + all editable columns */
          <StickyHorizontalScroll>
            <table className="w-full min-w-[1340px] text-left border-collapse">
              <thead>
                <tr className="bg-[#f1f3fb] border-b border-[#d9dcf0] text-[11px] font-bold uppercase tracking-wider text-[#3d4152]">
                  <th className="py-2.5 px-2 w-10 text-center border-r border-[#e4e6f4]">#</th>
                  <th className="py-2.5 px-2.5 min-w-[145px] border-r border-[#e4e6f4]">Lot</th>
                  <th className="py-2.5 px-2.5 min-w-[175px] border-r border-[#e4e6f4]">
                    Hybrid / SKU
                  </th>
                  <th className="py-2.5 px-2.5 min-w-[180px] border-r border-[#e4e6f4]">Channel</th>
                  <th className="py-2.5 px-2.5 w-[130px] text-right border-r border-[#e4e6f4]">
                    Stock (In+Idle)
                  </th>
                  <th className="py-2.5 px-2.5 w-[115px] text-right border-r border-[#e4e6f4]">
                    Qty (kg)
                  </th>
                  <th className="py-2.5 px-2.5 min-w-[170px] border-r border-[#e4e6f4]">
                    Employee
                  </th>
                  <th className="py-2.5 px-2.5 w-[132px] border-r border-[#e4e6f4]">
                    Dikirim Kapan
                  </th>
                  <th className="py-2.5 px-2.5 w-[132px] border-r border-[#e4e6f4]">
                    Expired Kapan
                  </th>
                  <th className="py-2.5 px-2.5 min-w-[230px]">Info Database</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e4e6f4] text-xs">
                {filteredProcessedRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 px-4 text-center text-xs text-[#696e87]">
                      Tidak ada baris yang cocok dengan pencarian.
                    </td>
                  </tr>
                ) : (
                  filteredProcessedRows.map((row, idx) => {
                    const hasEmpInActive =
                      !row.employeeName ||
                      activeEmployeeOptions.some(
                        (e) => cleanForMatch(e) === cleanForMatch(row.employeeName),
                      );
                    const chClean = cleanForMatch(row.channelName);
                    const isKnownChannel = !chClean || channelInfoMap.has(chClean);

                    return (
                      <tr
                        key={row.rowKey}
                        className={`h-10 transition-colors ${
                          row.hasDbInfo
                            ? "bg-white hover:bg-[#fafbff]"
                            : "bg-amber-50/40 hover:bg-amber-50/70"
                        }`}
                      >
                        <td className="px-2 text-center font-semibold text-[#696e87] tabular-nums border-r border-[#eceef8]">
                          {idx + 1}
                        </td>

                        <td className="p-0 border-r border-[#eceef8]">
                          <input
                            type="text"
                            aria-label={`Lot baris ${idx + 1}`}
                            value={row.lotNo}
                            onChange={(e) =>
                              updateProcessedField(row.rowKey, "lotNo", e.target.value)
                            }
                            className="w-full h-10 px-2.5 bg-transparent font-mono font-bold text-xs uppercase text-[#181a2c] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                          />
                        </td>

                        <td className="p-0 border-r border-[#eceef8]">
                          <input
                            type="text"
                            list="lot-adj-hybrid-list"
                            aria-label={`Hybrid atau SKU baris ${idx + 1}`}
                            value={row.hybridName}
                            onChange={(e) =>
                              updateProcessedField(row.rowKey, "hybridName", e.target.value)
                            }
                            placeholder="Belum tersedia"
                            className="w-full h-10 px-2.5 bg-transparent text-xs font-semibold uppercase text-[#181a2c] placeholder:normal-case placeholder:font-normal placeholder:text-[#9ca2bc] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                          />
                        </td>

                        <td className="p-0 border-r border-[#eceef8]">
                          <input
                            type="text"
                            list="lot-adj-channel-list"
                            aria-label={`Channel baris ${idx + 1}`}
                            value={row.channelName}
                            onChange={(e) =>
                              updateProcessedField(row.rowKey, "channelName", e.target.value)
                            }
                            placeholder="Belum tersedia"
                            className={`w-full h-10 px-2.5 bg-transparent text-xs font-medium placeholder:text-[#9ca2bc] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2] ${
                              !isKnownChannel ? "text-[#154be2] font-semibold" : "text-[#181a2c]"
                            }`}
                          />
                        </td>

                        <td className="px-2.5 text-right font-bold text-xs tabular-nums border-r border-[#eceef8] bg-[#fafbff] text-[#181a2c] whitespace-nowrap">
                          {row.dbStockInIdleKg !== null
                            ? `${formatKgNumber(row.dbStockInIdleKg)} kg`
                            : "—"}
                        </td>

                        <td className="p-0 border-r border-[#eceef8]">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            aria-label={`Qty kg baris ${idx + 1}`}
                            value={row.qtyKgInput}
                            onChange={(e) =>
                              updateProcessedField(row.rowKey, "qtyKgInput", e.target.value)
                            }
                            className="w-full h-10 px-2.5 bg-transparent text-right font-bold text-xs tabular-nums text-[#181a2c] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                          />
                        </td>

                        <td className="p-0 border-r border-[#eceef8]">
                          <select
                            aria-label={`Employee baris ${idx + 1}`}
                            value={row.employeeName}
                            onChange={(e) =>
                              updateProcessedField(row.rowKey, "employeeName", e.target.value)
                            }
                            className="w-full h-10 px-2 bg-transparent text-xs font-medium text-[#181a2c] focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                          >
                            <option value="">
                              {row.hasDbInfo ? "-- Pilih Employee --" : "Tidak tersedia"}
                            </option>
                            {!hasEmpInActive && row.employeeName && (
                              <option value={row.employeeName}>{row.employeeName}</option>
                            )}
                            {activeEmployeeOptions.map((empName) => (
                              <option key={empName} value={empName}>
                                {empName}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="p-0 border-r border-[#eceef8]">
                          <input
                            type="date"
                            aria-label={`Dikirim kapan baris ${idx + 1}`}
                            value={row.shippingDate}
                            onChange={(e) =>
                              updateProcessedField(row.rowKey, "shippingDate", e.target.value)
                            }
                            className="w-full h-10 px-2 bg-transparent text-xs font-medium text-[#181a2c] tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                          />
                        </td>

                        <td className="p-0 border-r border-[#eceef8]">
                          <input
                            type="date"
                            aria-label={`Expired kapan baris ${idx + 1}`}
                            value={row.expDate}
                            onChange={(e) =>
                              updateProcessedField(row.rowKey, "expDate", e.target.value)
                            }
                            className="w-full h-10 px-2 bg-transparent text-xs font-medium text-[#181a2c] tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#154be2]"
                          />
                        </td>

                        <td className="px-2.5 text-xs tabular-nums whitespace-nowrap">
                          <span
                            className={
                              row.hasDbInfo
                                ? "text-emerald-700 font-semibold"
                                : "text-amber-800 font-semibold"
                            }
                          >
                            {row.infoStatus}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </StickyHorizontalScroll>
        )}
      </div>
    </div>
  );
};

export default LotAdjustmentTab;
