import React, { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { useFirebase } from "../../contexts/FirebaseContext";
import {
  bulkAddWeeklyCommitmentsFirestore,
  bulkDeleteCollectionDocsFirestore,
  bulkUpdateWeeklyCommitmentsFirestore,
} from "../../services/firestoreDb";
import { CROP_OPTIONS } from "../../utils/constants";
import { cleanForMatch, formatOverviewVal, checkCropMatch } from "../../utils/formatters";
import {
  FISCAL_MONTH_COLS,
  normalizeMonthKey,
  toStrictDivision,
  WEEK_KEYS,
  type DivisionStrict,
  type FiscalMonthKey,
  type WeeklyCommitmentFsDoc,
} from "../../utils/firestoreNormalization";
import { StickyHorizontalScroll } from "../common/StickyHorizontalScroll";

export interface WeeklyCommitmentInputViewProps {
  activeMonthKey: FiscalMonthKey;
  activeMonthLabel: string;
  filterBelowCrop: string;
  setFilterBelowCrop: (v: string) => void;
  localUseMt: boolean;
  availableAreas: string[];
  defaultArea?: string;
}

interface DraftCommitmentRow {
  _draftId: string;
  area: string;
  crop_type: DivisionStrict;
  hybrid_name: string;
  month_key: FiscalMonthKey;
  w1: string;
  actual_w1: string;
  w2: string;
  actual_w2: string;
  w3: string;
  actual_w3: string;
  w4: string;
  actual_w4: string;
}

interface EditCommitmentRow {
  doc_id: string;
  area: string;
  crop_type: DivisionStrict;
  hybrid_name: string;
  month_key: FiscalMonthKey;
  w1: string;
  actual_w1: string;
  w2: string;
  actual_w2: string;
  w3: string;
  actual_w3: string;
  w4: string;
  actual_w4: string;
}

type NumericFieldKey =
  | "w1"
  | "actual_w1"
  | "w2"
  | "actual_w2"
  | "w3"
  | "actual_w3"
  | "w4"
  | "actual_w4";

const ORDERED_FIELDS: Array<
  "area" | "crop_type" | "hybrid_name" | "month_key" | NumericFieldKey
> = [
  "area",
  "crop_type",
  "hybrid_name",
  "month_key",
  "w1",
  "actual_w1",
  "w2",
  "actual_w2",
  "w3",
  "actual_w3",
  "w4",
  "actual_w4",
];

const SHORT_PASTE_FIELDS: Array<"area" | "crop_type" | "hybrid_name" | "month_key" | NumericFieldKey> = [
  "area",
  "crop_type",
  "hybrid_name",
  "month_key",
  "w1",
  "w2",
  "w3",
  "w4",
];

const WEEK_FIELD_PAIRS: Array<{
  wk: "w1" | "w2" | "w3" | "w4";
  label: string;
  commitField: NumericFieldKey;
  actualField: NumericFieldKey;
}> = [
  { wk: "w1", label: "W1", commitField: "w1", actualField: "actual_w1" },
  { wk: "w2", label: "W2", commitField: "w2", actualField: "actual_w2" },
  { wk: "w3", label: "W3", commitField: "w3", actualField: "actual_w3" },
  { wk: "w4", label: "W4", commitField: "w4", actualField: "actual_w4" },
];

function parseNumericInputStr(raw: string): string {
  let s = String(raw || "")
    .replace(/\s+/g, "")
    .replace(/kg$/i, "")
    .trim();
  if (!s) return "0";
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma !== -1) {
    if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "");
    else s = s.replace(",", ".");
  } else if (lastDot !== -1) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  }
  const num = Number(s);
  return Number.isFinite(num) && num >= 0 ? String(num) : "0";
}

function parseClipboardMatrix(text: string): string[][] {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 1 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  return lines
    .map((line) => line.split("\t"))
    .filter((row) => row.some((cell) => cell.trim() !== ""));
}

function fmtCompactKgOrMt(kg: number, useMt: boolean): string {
  const res = formatOverviewVal(kg, useMt);
  return `${res.valueStr} ${res.unit}`;
}

export function WeeklyCommitmentInputView({
  activeMonthKey,
  activeMonthLabel,
  filterBelowCrop,
  setFilterBelowCrop,
  localUseMt,
  availableAreas,
  defaultArea,
}: WeeklyCommitmentInputViewProps) {
  const {
    firebaseUser,
    firestoreDataset,
    reloadFromFirestore,
    removeLocalFirestoreDocs,
    isLoadingFirestore,
    isOnline,
  } = useFirebase();

  const commitmentsCol = useMemo(
    () => firestoreDataset?.weekly_commitments || [],
    [firestoreDataset?.weekly_commitments],
  );
  const hybridsCol = useMemo(
    () => firestoreDataset?.hybrids || [],
    [firestoreDataset?.hybrids],
  );
  const partnersCol = useMemo(
    () => firestoreDataset?.partners || [],
    [firestoreDataset?.partners],
  );
  const employeesCol = useMemo(
    () => firestoreDataset?.employees || [],
    [firestoreDataset?.employees],
  );

  const [monthFilter, setMonthFilter] = useState<FiscalMonthKey | "all">(activeMonthKey);
  const [areaFilter, setAreaFilter] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [drafts, setDrafts] = useState<DraftCommitmentRow[]>([]);
  const [editsById, setEditsById] = useState<Record<string, EditCommitmentRow>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [isSavingDrafts, setIsSavingDrafts] = useState(false);
  const [isSavingEdits, setIsSavingEdits] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<{
    ids: string[];
    labels: string[];
  } | null>(null);

  useEffect(() => {
    setMonthFilter((prev) => (prev === "all" ? prev : activeMonthKey));
  }, [activeMonthKey]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 4500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const hybridByClean = useMemo(() => {
    const map = new Map<string, (typeof hybridsCol)[number]>();
    hybridsCol.forEach((h) => {
      const ck = cleanForMatch(h.hybrid_name);
      if (ck && !map.has(ck)) map.set(ck, h);
    });
    return map;
  }, [hybridsCol]);

  const areaOptions = useMemo(() => {
    const set = new Set<string>();
    availableAreas.forEach((a) => {
      if (a && a !== "-") set.add(a.trim());
    });
    partnersCol.forEach((p) => {
      if (p.area && p.area !== "-") set.add(p.area.trim());
    });
    employeesCol.forEach((e) => {
      if (e.area && e.area !== "-") set.add(e.area.trim());
    });
    commitmentsCol.forEach((c) => {
      if (c.area && c.area !== "-") set.add(c.area.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [availableAreas, partnersCol, employeesCol, commitmentsCol]);

  const hybridOptions = useMemo(() => {
    const set = new Set<string>();
    hybridsCol
      .filter((h) => filterBelowCrop === "All" || checkCropMatch(h.crop_type, filterBelowCrop))
      .forEach((h) => {
        if (h.hybrid_name) set.add(h.hybrid_name.trim().toUpperCase());
      });
    commitmentsCol.forEach((c) => {
      if (c.hybrid_name && (filterBelowCrop === "All" || checkCropMatch(c.crop_type, filterBelowCrop))) {
        set.add(c.hybrid_name.trim().toUpperCase());
      }
    });
    return Array.from(set).sort();
  }, [hybridsCol, commitmentsCol, filterBelowCrop]);

  const defaultCropStrict = useMemo<DivisionStrict>(() => {
    if (filterBelowCrop !== "All") return toStrictDivision(filterBelowCrop);
    return "Field Corn";
  }, [filterBelowCrop]);

  const makeEmptyDraft = useCallback((): DraftCommitmentRow => {
    const resolvedMonth: FiscalMonthKey = monthFilter === "all" ? activeMonthKey : monthFilter;
    const resolvedArea =
      areaFilter !== "All"
        ? areaFilter
        : defaultArea && defaultArea !== "-"
          ? defaultArea
          : "";
    return {
      _draftId: `cmt_draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      area: resolvedArea,
      crop_type: defaultCropStrict,
      hybrid_name: "",
      month_key: resolvedMonth,
      w1: "0",
      actual_w1: "0",
      w2: "0",
      actual_w2: "0",
      w3: "0",
      actual_w3: "0",
      w4: "0",
      actual_w4: "0",
    };
  }, [monthFilter, activeMonthKey, areaFilter, defaultArea, defaultCropStrict]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const monthOrder = new Map(FISCAL_MONTH_COLS.map((m, idx) => [m.key, idx]));
    return commitmentsCol
      .filter((c) => {
        if (monthFilter !== "all" && c.month_key !== monthFilter) return false;
        if (filterBelowCrop !== "All" && !checkCropMatch(c.crop_type, filterBelowCrop)) return false;
        if (areaFilter !== "All" && cleanForMatch(c.area) !== cleanForMatch(areaFilter)) return false;
        if (q) {
          const hit =
            c.area.toLowerCase().includes(q) ||
            c.hybrid_name.toLowerCase().includes(q) ||
            c.crop_type.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const mDiff = (monthOrder.get(a.month_key) ?? 99) - (monthOrder.get(b.month_key) ?? 99);
        if (mDiff !== 0) return mDiff;
        const aDiff = a.area.localeCompare(b.area);
        if (aDiff !== 0) return aDiff;
        return a.hybrid_name.localeCompare(b.hybrid_name);
      });
  }, [commitmentsCol, monthFilter, filterBelowCrop, areaFilter, searchQuery]);

  const summaryStats = useMemo(() => {
    let totalCommitKg = 0;
    let totalActualKg = 0;
    const weeklyTotals = WEEK_KEYS.map((wk) => ({
      wk,
      commitKg: 0,
      actualKg: 0,
    }));

    filteredRows.forEach((r) => {
      totalCommitKg += r.w1 + r.w2 + r.w3 + r.w4;
      totalActualKg += r.actual_w1 + r.actual_w2 + r.actual_w3 + r.actual_w4;
      weeklyTotals[0].commitKg += r.w1;
      weeklyTotals[0].actualKg += r.actual_w1;
      weeklyTotals[1].commitKg += r.w2;
      weeklyTotals[1].actualKg += r.actual_w2;
      weeklyTotals[2].commitKg += r.w3;
      weeklyTotals[2].actualKg += r.actual_w3;
      weeklyTotals[3].commitKg += r.w4;
      weeklyTotals[3].actualKg += r.actual_w4;
    });

    const pct = totalCommitKg > 0 ? Math.round((totalActualKg / totalCommitKg) * 100) : 0;
    const gapKg = totalActualKg - totalCommitKg;
    return {
      rowCount: filteredRows.length,
      totalCommitKg,
      totalActualKg,
      gapKg,
      pct,
      weeklyTotals,
    };
  }, [filteredRows]);

  const handleAddDraftRows = useCallback(
    (count = 1) => {
      setErrorMsg(null);
      setDrafts((prev) => [
        ...prev,
        ...Array.from({ length: count }, () => makeEmptyDraft()),
      ]);
    },
    [makeEmptyDraft],
  );

  const handleUpdateDraft = useCallback(
    (draftId: string, patch: Partial<DraftCommitmentRow>) => {
      setDrafts((prev) =>
        prev.map((row) => {
          if (row._draftId !== draftId) return row;
          const next = { ...row, ...patch };
          if (typeof patch.hybrid_name === "string") {
            const matched = hybridByClean.get(cleanForMatch(patch.hybrid_name));
            if (matched && patch.crop_type === undefined) {
              next.crop_type = matched.crop_type;
            }
          }
          return next;
        }),
      );
    },
    [hybridByClean],
  );

  const handleDuplicateDraft = useCallback((row: DraftCommitmentRow) => {
    const cloned: DraftCommitmentRow = {
      ...row,
      _draftId: `cmt_draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    };
    setDrafts((prev) => {
      const idx = prev.findIndex((r) => r._draftId === row._draftId);
      const next = [...prev];
      next.splice(idx + 1, 0, cloned);
      return next;
    });
  }, []);

  const handleRemoveDraft = useCallback((draftId: string) => {
    setDrafts((prev) => prev.filter((r) => r._draftId !== draftId));
  }, []);

  const buildEditDraftFromRow = useCallback((row: WeeklyCommitmentFsDoc): EditCommitmentRow => {
    return {
      doc_id: row.doc_id,
      area: row.area || "",
      crop_type: row.crop_type || "Field Corn",
      hybrid_name: row.hybrid_name || "",
      month_key: row.month_key || "apr",
      w1: String(row.w1 ?? 0),
      actual_w1: String(row.actual_w1 ?? 0),
      w2: String(row.w2 ?? 0),
      actual_w2: String(row.actual_w2 ?? 0),
      w3: String(row.w3 ?? 0),
      actual_w3: String(row.actual_w3 ?? 0),
      w4: String(row.w4 ?? 0),
      actual_w4: String(row.actual_w4 ?? 0),
    };
  }, []);

  const handleStartEditRow = useCallback(
    (row: WeeklyCommitmentFsDoc) => {
      setErrorMsg(null);
      setEditsById((prev) => ({
        ...prev,
        [row.doc_id]: buildEditDraftFromRow(row),
      }));
    },
    [buildEditDraftFromRow],
  );

  const handleStartEditSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    setErrorMsg(null);
    const idSet = new Set(selectedIds);
    setEditsById((prev) => {
      const next = { ...prev };
      filteredRows.forEach((row) => {
        if (idSet.has(row.doc_id) && !next[row.doc_id]) {
          next[row.doc_id] = buildEditDraftFromRow(row);
        }
      });
      return next;
    });
  }, [selectedIds, filteredRows, buildEditDraftFromRow]);

  const handleUpdateEditField = useCallback(
    (docId: string, patch: Partial<EditCommitmentRow>) => {
      setEditsById((prev) => {
        const cur = prev[docId];
        if (!cur) return prev;
        const next = { ...cur, ...patch };
        if (typeof patch.hybrid_name === "string") {
          const matched = hybridByClean.get(cleanForMatch(patch.hybrid_name));
          if (matched && patch.crop_type === undefined) {
            next.crop_type = matched.crop_type;
          }
        }
        return { ...prev, [docId]: next };
      });
    },
    [hybridByClean],
  );

  const handleCancelEdit = useCallback((docId: string) => {
    setEditsById((prev) => {
      const next = { ...prev };
      delete next[docId];
      return next;
    });
  }, []);

  const applyRowValues = useCallback(
    <T extends Record<string, any>>(
      baseRow: T,
      fieldsOrder: typeof ORDERED_FIELDS | typeof SHORT_PASTE_FIELDS,
      startColIdx: number,
      values: string[],
    ): T => {
      const next: Record<string, any> = { ...baseRow };
      const touched = new Set<string>();
      for (let c = 0; c < values.length; c++) {
        const f = fieldsOrder[startColIdx + c];
        if (f) touched.add(f);
      }

      for (let c = 0; c < values.length; c++) {
        const field = fieldsOrder[startColIdx + c];
        if (!field) break;
        const raw = String(values[c] ?? "").trim();

        if (field === "area") {
          next.area = raw;
        } else if (field === "crop_type") {
          next.crop_type = toStrictDivision(raw);
        } else if (field === "hybrid_name") {
          next.hybrid_name = raw.toUpperCase();
          const matched = hybridByClean.get(cleanForMatch(raw));
          if (matched && !touched.has("crop_type")) {
            next.crop_type = matched.crop_type;
          }
        } else if (field === "month_key") {
          next.month_key = normalizeMonthKey(raw, activeMonthKey);
        } else {
          next[field] = parseNumericInputStr(raw);
        }
      }
      return next as T;
    },
    [hybridByClean, activeMonthKey],
  );

  const handlePasteModalConfirm = useCallback(() => {
    let matrix = parseClipboardMatrix(pasteText);
    if (matrix.length === 0) {
      setErrorMsg("Tempel minimal 1 baris data dari Excel terlebih dahulu.");
      return;
    }

    // Auto-skip header row if first row contains column header keywords
    const firstRowJoined = matrix[0].map((s) => s.trim().toLowerCase()).join(" ");
    if (
      firstRowJoined.includes("area") &&
      (firstRowJoined.includes("hybrid") || firstRowJoined.includes("bulan"))
    ) {
      matrix = matrix.slice(1);
    }

    if (matrix.length === 0) {
      setErrorMsg("Tidak ada baris data setelah baris header.");
      return;
    }

    const usesShortFormat = matrix.every((r) => r.length <= 8);
    const fieldsOrder = usesShortFormat ? SHORT_PASTE_FIELDS : ORDERED_FIELDS;

    const appended: DraftCommitmentRow[] = matrix.map((rowVals) =>
      applyRowValues(makeEmptyDraft(), fieldsOrder, 0, rowVals),
    );

    setErrorMsg(null);
    setDrafts((prev) => [...prev, ...appended]);
    setPasteText("");
    setPasteModalOpen(false);
    showToast(`${appended.length} baris dari Excel siap diperiksa lalu klik Simpan Semua.`);
  }, [pasteText, applyRowValues, makeEmptyDraft, showToast]);

  const handlePasteOnDraftCell = useCallback(
    (
      draftIdx: number,
      startField: (typeof ORDERED_FIELDS)[number],
      e: React.ClipboardEvent<HTMLElement>,
      isSelect = false,
    ) => {
      const raw = e.clipboardData?.getData("text/plain") ?? "";
      if (!raw) return;
      const matrix = parseClipboardMatrix(raw);
      const isMulti = matrix.length > 1 || matrix.some((r) => r.length > 1);
      if (!isMulti && !isSelect) return;

      e.preventDefault();
      const startColIdx = ORDERED_FIELDS.indexOf(startField);
      if (startColIdx === -1 || matrix.length === 0) return;

      setErrorMsg(null);
      setDrafts((prev) => {
        const nextArr = [...prev];
        while (nextArr.length < draftIdx + matrix.length) {
          nextArr.push(makeEmptyDraft());
        }
        for (let r = 0; r < matrix.length; r++) {
          const targetIdx = draftIdx + r;
          nextArr[targetIdx] = applyRowValues(
            nextArr[targetIdx],
            ORDERED_FIELDS,
            startColIdx,
            matrix[r],
          );
        }
        return nextArr;
      });
      showToast(`${matrix.length} baris berhasil ditempel ke tabel draft.`);
    },
    [makeEmptyDraft, applyRowValues, showToast],
  );

  const handlePasteOnEditCell = useCallback(
    (
      rowIdx: number,
      startField: (typeof ORDERED_FIELDS)[number],
      e: React.ClipboardEvent<HTMLElement>,
      isSelect = false,
    ) => {
      const raw = e.clipboardData?.getData("text/plain") ?? "";
      if (!raw) return;
      const matrix = parseClipboardMatrix(raw);
      const isMulti = matrix.length > 1 || matrix.some((r) => r.length > 1);
      if (!isMulti && !isSelect) return;

      e.preventDefault();
      const startColIdx = ORDERED_FIELDS.indexOf(startField);
      if (startColIdx === -1 || matrix.length === 0) return;

      const overflowRows: string[][] = [];
      setErrorMsg(null);
      setEditsById((prev) => {
        const next = { ...prev };
        for (let r = 0; r < matrix.length; r++) {
          const targetIdx = rowIdx + r;
          if (targetIdx < filteredRows.length) {
            const existingRow = filteredRows[targetIdx];
            const baseEdit = next[existingRow.doc_id] || buildEditDraftFromRow(existingRow);
            next[existingRow.doc_id] = applyRowValues(
              baseEdit,
              ORDERED_FIELDS,
              startColIdx,
              matrix[r],
            );
          } else {
            overflowRows.push(matrix[r]);
          }
        }
        return next;
      });

      if (overflowRows.length > 0) {
        setDrafts((prev) => [
          ...prev,
          ...overflowRows.map((rowVals) =>
            applyRowValues(makeEmptyDraft(), ORDERED_FIELDS, startColIdx, rowVals),
          ),
        ]);
      }
      showToast(`${matrix.length} baris ditempel dari Excel.`);
    },
    [filteredRows, buildEditDraftFromRow, applyRowValues, makeEmptyDraft, showToast],
  );

  const handleSaveAllDrafts = useCallback(async () => {
    if (drafts.length === 0 || isSavingDrafts) return;
    setIsSavingDrafts(true);
    setErrorMsg(null);
    try {
      const savedCount = await bulkAddWeeklyCommitmentsFirestore(
        firebaseUser,
        drafts.map((d) => ({
          area: d.area,
          crop_type: d.crop_type,
          hybrid_name: d.hybrid_name,
          month_key: d.month_key,
          w1: Number(d.w1) || 0,
          w2: Number(d.w2) || 0,
          w3: Number(d.w3) || 0,
          w4: Number(d.w4) || 0,
          actual_w1: Number(d.actual_w1) || 0,
          actual_w2: Number(d.actual_w2) || 0,
          actual_w3: Number(d.actual_w3) || 0,
          actual_w4: Number(d.actual_w4) || 0,
        })),
        commitmentsCol,
        hybridsCol,
      );
      await reloadFromFirestore();
      setDrafts([]);
      showToast(`${savedCount} baris komitmen berhasil disimpan ke Firestore.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Gagal menyimpan baris komitmen.");
    } finally {
      setIsSavingDrafts(false);
    }
  }, [drafts, isSavingDrafts, firebaseUser, commitmentsCol, hybridsCol, reloadFromFirestore, showToast]);

  const handleSaveEdits = useCallback(
    async (targetIds?: string[]) => {
      const idsToSave =
        targetIds && targetIds.length > 0 ? targetIds : Object.keys(editsById);
      const rows = idsToSave.map((id) => editsById[id]).filter(Boolean);
      if (rows.length === 0 || isSavingEdits) return;

      setIsSavingEdits(true);
      setErrorMsg(null);
      try {
        const updatedCount = await bulkUpdateWeeklyCommitmentsFirestore(
          rows.map((r) => ({
            doc_id: r.doc_id,
            area: r.area,
            crop_type: r.crop_type,
            hybrid_name: r.hybrid_name,
            month_key: r.month_key,
            w1: Number(r.w1) || 0,
            w2: Number(r.w2) || 0,
            w3: Number(r.w3) || 0,
            w4: Number(r.w4) || 0,
            actual_w1: Number(r.actual_w1) || 0,
            actual_w2: Number(r.actual_w2) || 0,
            actual_w3: Number(r.actual_w3) || 0,
            actual_w4: Number(r.actual_w4) || 0,
          })),
          hybridsCol,
          firebaseUser,
        );
        await reloadFromFirestore();
        setEditsById((prev) => {
          const next = { ...prev };
          idsToSave.forEach((id) => delete next[id]);
          return next;
        });
        showToast(`${updatedCount} baris komitmen berhasil diperbarui.`);
      } catch (err: any) {
        setErrorMsg(err?.message || "Gagal memperbarui data komitmen.");
      } finally {
        setIsSavingEdits(false);
      }
    },
    [editsById, isSavingEdits, hybridsCol, firebaseUser, reloadFromFirestore, showToast],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget || deleteTarget.ids.length === 0 || isDeleting) return;
    setIsDeleting(true);
    setErrorMsg(null);
    try {
      const deletedCount = await bulkDeleteCollectionDocsFirestore(
        "weekly_commitments",
        deleteTarget.ids,
        firebaseUser,
      );
      removeLocalFirestoreDocs("weekly_commitments", deleteTarget.ids);
      setSelectedIds((prev) => prev.filter((id) => !deleteTarget.ids.includes(id)));
      setEditsById((prev) => {
        const next = { ...prev };
        deleteTarget.ids.forEach((id) => delete next[id]);
        return next;
      });
      setDeleteTarget(null);
      await reloadFromFirestore();
      showToast(`${deletedCount} baris komitmen berhasil dihapus.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Gagal menghapus baris komitmen.");
    } finally {
      setIsDeleting(false);
    }
  }, [deleteTarget, isDeleting, firebaseUser, removeLocalFirestoreDocs, reloadFromFirestore, showToast]);

  const handleExportExcel = useCallback(() => {
    const wb = XLSX.utils.book_new();
    const sheetRows = filteredRows.map((c) => {
      const totCommit = c.w1 + c.w2 + c.w3 + c.w4;
      const totActual = c.actual_w1 + c.actual_w2 + c.actual_w3 + c.actual_w4;
      const achPct = totCommit > 0 ? Math.round((totActual / totCommit) * 100) : 0;
      const monthLabel =
        FISCAL_MONTH_COLS.find((m) => m.key === c.month_key)?.label || c.month_key.toUpperCase();
      return {
        Area: c.area,
        Crops: c.crop_type,
        Hybrid: c.hybrid_name,
        Bulan: monthLabel,
        W1_Commit: c.w1,
        W1_Actual: c.actual_w1,
        W2_Commit: c.w2,
        W2_Actual: c.actual_w2,
        W3_Commit: c.w3,
        W3_Actual: c.actual_w3,
        W4_Commit: c.w4,
        W4_Actual: c.actual_w4,
        Total_Commit_Kg: totCommit,
        Total_Actual_Kg: totActual,
        Pencapaian_Pct: `${achPct}%`,
      };
    });
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, "Weekly_Commitments");
    const mSuffix = monthFilter === "all" ? "ALL" : monthFilter.toUpperCase();
    XLSX.writeFile(wb, `Weekly_Commitment_${mSuffix}.xlsx`);
  }, [filteredRows, monthFilter]);

  const editCount = Object.keys(editsById).length;
  const allVisibleSelected =
    filteredRows.length > 0 && filteredRows.every((r) => selectedIds.includes(r.doc_id));
  const unitLabel = localUseMt ? "MT" : "Kg";

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredRows.map((r) => r.doc_id));
    }
  };

  const toggleSelectOne = (docId: string) => {
    setSelectedIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  return (
    <div className="space-y-4">
      <datalist id="wk-cmt-areas">
        {areaOptions.map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      <datalist id="wk-cmt-hybrids">
        {hybridOptions.map((h) => (
          <option key={h} value={h} />
        ))}
      </datalist>

      {/* Toast & Error Alerts */}
      {toastMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-semibold text-emerald-800 flex items-center justify-between gap-3">
          <span>{toastMsg}</span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="text-emerald-700 hover:text-emerald-950 font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs font-semibold text-rose-800 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-700 hover:text-rose-950 font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
        <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-4 flex flex-col justify-between gap-1 sm:gap-1.5 min-w-0">
          <span className="text-[11px] sm:text-xs font-semibold text-[#646987] truncate">
            Total Baris Komitmen
          </span>
          <div className="text-lg sm:text-2xl font-bold text-[#181a2c] font-mono tabular-nums leading-tight truncate">
            {summaryStats.rowCount.toLocaleString("id-ID")}
          </div>
          <p className="text-[10px] sm:text-[11px] text-[#646987] font-medium truncate">
            {monthFilter === "all"
              ? "Seluruh bulan fiskal"
              : `Bulan ${
                  FISCAL_MONTH_COLS.find((m) => m.key === monthFilter)?.label ||
                  monthFilter.toUpperCase()
                }`}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-4 flex flex-col justify-between gap-1 sm:gap-1.5 min-w-0">
          <span className="text-[11px] sm:text-xs font-semibold text-[#646987] truncate">
            Target Komitmen (W1–W4)
          </span>
          <div className="text-lg sm:text-2xl font-bold text-[#154be2] font-mono tabular-nums leading-tight truncate">
            {fmtCompactKgOrMt(summaryStats.totalCommitKg, localUseMt)}
          </div>
          <p className="text-[10px] sm:text-[11px] text-[#646987] font-medium tabular-nums truncate">
            W1–W4 dalam {unitLabel}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-4 flex flex-col justify-between gap-1 sm:gap-1.5 min-w-0">
          <span className="text-[11px] sm:text-xs font-semibold text-[#646987] truncate">
            Total Actual (W1–W4)
          </span>
          <div className="text-lg sm:text-2xl font-bold text-emerald-700 font-mono tabular-nums leading-tight truncate">
            {fmtCompactKgOrMt(summaryStats.totalActualKg, localUseMt)}
          </div>
          <p className="text-[10px] sm:text-[11px] text-[#646987] font-medium tabular-nums truncate">
            Selisih: {summaryStats.gapKg >= 0 ? "+" : ""}
            {fmtCompactKgOrMt(summaryStats.gapKg, localUseMt)}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3.5 sm:p-4 flex flex-col justify-between gap-1 sm:gap-1.5 min-w-0">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-semibold text-[#646987] truncate">
              Pencapaian Target
            </span>
            <span
              className={`font-mono tabular-nums text-[11px] sm:text-xs font-bold shrink-0 ${
                summaryStats.pct >= 100
                  ? "text-emerald-700"
                  : summaryStats.pct >= 60
                    ? "text-[#154be2]"
                    : "text-amber-700"
              }`}
            >
              {summaryStats.pct}%
            </span>
          </div>
          <div className="text-lg sm:text-2xl font-bold text-[#181a2c] font-mono tabular-nums leading-tight truncate">
            {summaryStats.pct}%
          </div>
          <div className="h-1.5 w-full bg-[#eef0fb] rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                summaryStats.pct >= 100 ? "bg-emerald-600" : "bg-[#154be2]"
              }`}
              style={{ width: `${Math.min(100, Math.max(0, summaryStats.pct))}%` }}
            />
          </div>
        </div>
      </div>

      {/* Filter & Action Toolbar */}
      <div className="bg-white rounded-2xl border border-[#e6e7f7] p-3 sm:p-4 space-y-2.5 sm:space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5 flex-1">
            <div className="relative col-span-2 lg:col-span-1">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[16px] text-[#8E94B7]">
                search
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari area atau hybrid..."
                className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-medium text-[#181a2c] placeholder:text-[#8E94B7] focus:outline-none focus:border-[#154be2]"
              />
            </div>

            <select
              aria-label="Filter Bulan Komitmen"
              value={monthFilter}
              onChange={(e) =>
                setMonthFilter(e.target.value === "all" ? "all" : (e.target.value as FiscalMonthKey))
              }
              className="w-full min-w-0 h-9 px-2.5 sm:px-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-semibold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer col-span-2 sm:col-span-1"
            >
              <option value="all">Semua Bulan Fiskal</option>
              {FISCAL_MONTH_COLS.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label.toUpperCase()}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Area Komitmen"
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="w-full min-w-0 h-9 px-2.5 sm:px-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-semibold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua Area</option>
              {areaOptions.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Crops Komitmen"
              value={filterBelowCrop}
              onChange={(e) => setFilterBelowCrop(e.target.value)}
              className="w-full min-w-0 h-9 px-2.5 sm:px-3 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-semibold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua Crop</option>
              {CROP_OPTIONS.map((crop) => (
                <option key={crop} value={crop}>
                  {crop}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleAddDraftRows(1)}
              className="h-9 px-3 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap flex-1 sm:flex-none cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              <span>Tambah Baris</span>
            </button>
            <button
              type="button"
              onClick={() => handleAddDraftRows(5)}
              className="h-9 px-3 rounded-xl bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              +5 Baris
            </button>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setPasteModalOpen(true);
              }}
              className="h-9 px-3 sm:px-3.5 rounded-xl bg-white border border-[#e2e8f0] hover:border-[#154be2] hover:text-[#154be2] text-[#181a2c] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap flex-1 sm:flex-none cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">content_paste_go</span>
              Paste Excel
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredRows.length === 0}
              className="h-9 px-3 sm:px-3.5 rounded-xl bg-[#154be2] hover:bg-[#154be2]/90 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-45"
            >
              <span className="material-symbols-outlined text-[16px]">download</span>
              <span className="sm:hidden">Export</span>
              <span className="hidden sm:inline">Export Excel</span>
            </button>
            <button
              type="button"
              disabled={isLoadingFirestore || !isOnline}
              onClick={async () => {
                try {
                  await reloadFromFirestore();
                  showToast("Data komitmen berhasil diperbarui dari Firestore.");
                } catch (err: any) {
                  setErrorMsg(err?.message || "Gagal menyegarkan data komitmen.");
                }
              }}
              title="Muat ulang data terbaru"
              className="h-9 w-9 rounded-xl bg-white border border-[#e2e8f0] hover:bg-[#f4f2ff] text-[#434655] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45"
            >
              <span className={`material-symbols-outlined text-[17px] ${isLoadingFirestore ? "animate-spin" : ""}`}>
                refresh
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Draft Action Banner */}
      {drafts.length > 0 && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs text-emerald-950 font-semibold">
            {drafts.length} baris komitmen baru siap diisi atau disimpan ke Firestore (dalam satuan Kg).
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleAddDraftRows(1)}
              className="h-8 px-3 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold cursor-pointer"
            >
              +1 Baris
            </button>
            <button
              type="button"
              disabled={isSavingDrafts}
              onClick={() => setDrafts([])}
              className="h-8 px-3 rounded-lg bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={isSavingDrafts}
              onClick={handleSaveAllDrafts}
              className="h-8 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-[15px]">save</span>
              {isSavingDrafts ? "Menyimpan..." : `Simpan Semua (${drafts.length})`}
            </button>
          </div>
        </div>
      )}

      {/* Bulk Selection / Inline Edit Action Banner */}
      {(selectedIds.length > 0 || editCount > 0) && (
        <div className="rounded-2xl bg-[#eef2ff] border border-[#c7d4fb] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs text-[#181a2c] font-semibold flex flex-wrap items-center gap-2">
            {editCount > 0 && <span>{editCount} baris sedang diedit inline</span>}
            {editCount > 0 && selectedIds.length > 0 && <span aria-hidden="true">·</span>}
            {selectedIds.length > 0 && <span>{selectedIds.length} baris terpilih</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {selectedIds.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleStartEditSelected}
                  className="h-8 px-3 rounded-lg bg-white border border-[#b9c5f8] hover:bg-white/80 text-[#154be2] text-xs font-semibold cursor-pointer"
                >
                  Edit Terpilih ({selectedIds.length})
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() =>
                    setDeleteTarget({
                      ids: selectedIds,
                      labels: selectedIds.map((id) => {
                        const r = commitmentsCol.find((c) => c.doc_id === id);
                        return r ? `${r.area} · ${r.hybrid_name} (${r.month_key.toUpperCase()})` : id;
                      }),
                    })
                  }
                  className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Hapus Terpilih ({selectedIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="h-8 px-2.5 rounded-lg bg-white border border-[#e2e8f0] text-[#434655] text-xs font-semibold cursor-pointer"
                >
                  Batal Pilih
                </button>
              </>
            )}
            {editCount > 0 && (
              <>
                <button
                  type="button"
                  disabled={isSavingEdits}
                  onClick={() => setEditsById({})}
                  className="h-8 px-3 rounded-lg bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Batal Edit
                </button>
                <button
                  type="button"
                  disabled={isSavingEdits}
                  onClick={() => handleSaveEdits()}
                  className="h-8 px-4 rounded-lg bg-[#154be2] hover:bg-[#154be2]/90 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[15px]">save</span>
                  {isSavingEdits ? "Menyimpan..." : `Simpan Perubahan (${editCount})`}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Main Editable Commitment Table */}
      <div className="bg-white rounded-2xl border border-[#e6e7f7] overflow-clip">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#f0f1fa] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#181a2c]">
              Daftar & Input Komitmen Mingguan (Satuan Kg)
            </h2>
            <p className="text-[11px] sm:text-xs text-[#646987] mt-0.5">
              <span className="md:hidden">Tap Edit atau Tambah Baris untuk input angka per minggu</span>
              <span className="hidden md:inline">
                Anda bisa mengetik langsung atau menempel (Ctrl+V) baris dari Excel pada sel tabel · Duplikat Area + Hybrid + Bulan akan otomatis diperbarui
              </span>
            </p>
          </div>
          {monthFilter !== "all" && filteredRows.length === 0 && commitmentsCol.length > 0 && (
            <button
              type="button"
              onClick={() => setMonthFilter("all")}
              className="px-3 py-1.5 rounded-lg border border-[#e2e8f0] hover:border-[#154be2] text-xs font-semibold text-[#154be2] whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
            >
              Lihat Semua Bulan ({commitmentsCol.length})
            </button>
          )}
        </div>

        {/* Mobile Card View (< md) */}
        <div className="md:hidden divide-y divide-[#f0f1fa]">
          {/* Mobile Draft Cards */}
          {drafts.map((d, draftIdx) => {
            const dCommit =
              (Number(d.w1) || 0) +
              (Number(d.w2) || 0) +
              (Number(d.w3) || 0) +
              (Number(d.w4) || 0);
            const dActual =
              (Number(d.actual_w1) || 0) +
              (Number(d.actual_w2) || 0) +
              (Number(d.actual_w3) || 0) +
              (Number(d.actual_w4) || 0);
            const dPct = dCommit > 0 ? Math.round((dActual / dCommit) * 100) : 0;

            return (
              <div
                key={`mob-draft-${d._draftId}`}
                className="p-3.5 bg-emerald-50/45 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wide">
                    Baris Baru #{draftIdx + 1}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleDuplicateDraft(d)}
                      className="h-8 px-2.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 text-[11px] font-semibold cursor-pointer"
                    >
                      Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveDraft(d._draftId)}
                      className="h-8 px-2.5 rounded-lg bg-rose-50 text-rose-600 text-[11px] font-bold cursor-pointer"
                    >
                      Hapus
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    list="wk-cmt-areas"
                    value={d.area}
                    onChange={(e) => handleUpdateDraft(d._draftId, { area: e.target.value })}
                    placeholder="Area*"
                    className="h-9 w-full bg-white border border-emerald-300 focus:border-[#154be2] rounded-lg px-2.5 text-xs font-semibold text-[#181a2c] outline-none"
                  />
                  <select
                    value={d.crop_type}
                    onChange={(e) =>
                      handleUpdateDraft(d._draftId, {
                        crop_type: toStrictDivision(e.target.value),
                      })
                    }
                    className="h-9 w-full bg-white border border-emerald-300 focus:border-[#154be2] rounded-lg px-2.5 text-xs font-semibold text-[#181a2c] outline-none"
                  >
                    <option value="Field Corn">Field Corn</option>
                    <option value="Fresh Corn">Fresh Corn</option>
                    <option value="Vegetables">Vegetables</option>
                  </select>
                  <input
                    type="text"
                    list="wk-cmt-hybrids"
                    value={d.hybrid_name}
                    onChange={(e) =>
                      handleUpdateDraft(d._draftId, {
                        hybrid_name: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="Nama Hybrid*"
                    className="h-9 w-full bg-white border border-emerald-300 focus:border-[#154be2] rounded-lg px-2.5 text-xs font-bold uppercase text-[#181a2c] outline-none"
                  />
                  <select
                    value={d.month_key}
                    onChange={(e) =>
                      handleUpdateDraft(d._draftId, {
                        month_key: e.target.value as FiscalMonthKey,
                      })
                    }
                    className="h-9 w-full bg-white border border-emerald-300 focus:border-[#154be2] rounded-lg px-2.5 text-xs font-semibold text-[#181a2c] outline-none"
                  >
                    {FISCAL_MONTH_COLS.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {WEEK_FIELD_PAIRS.map((pair) => (
                    <div
                      key={`mob-draft-${d._draftId}-${pair.wk}`}
                      className="bg-white rounded-xl border border-emerald-200 p-2 space-y-1.5"
                    >
                      <div className="text-[10px] font-bold text-[#646987] uppercase">
                        {pair.label}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <span className="block text-[9px] font-semibold text-[#154be2]">
                            Komit
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={d[pair.commitField]}
                            onChange={(e) =>
                              handleUpdateDraft(d._draftId, {
                                [pair.commitField]: e.target.value,
                              } as Partial<DraftCommitmentRow>)
                            }
                            className="h-8 w-full bg-white border border-blue-300 rounded-lg px-1.5 text-xs font-mono tabular-nums font-bold text-right text-[#154be2] outline-none"
                          />
                        </div>
                        <div>
                          <span className="block text-[9px] font-semibold text-emerald-700">
                            Actual
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={d[pair.actualField]}
                            onChange={(e) =>
                              handleUpdateDraft(d._draftId, {
                                [pair.actualField]: e.target.value,
                              } as Partial<DraftCommitmentRow>)
                            }
                            className="h-8 w-full bg-white border border-emerald-400 rounded-lg px-1.5 text-xs font-mono tabular-nums font-bold text-right text-emerald-700 outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#434655]">
                  <span>
                    Total: <strong>{dActual.toLocaleString("id-ID")}</strong> /{" "}
                    {dCommit.toLocaleString("id-ID")} Kg
                  </span>
                  <span className="font-bold text-[#154be2]">{dPct}%</span>
                </div>
              </div>
            );
          })}

          {/* Mobile Existing & Inline Edit Cards */}
          {filteredRows.map((row) => {
            const editRow = editsById[row.doc_id];
            const isChecked = selectedIds.includes(row.doc_id);

            if (editRow) {
              const eCommit =
                (Number(editRow.w1) || 0) +
                (Number(editRow.w2) || 0) +
                (Number(editRow.w3) || 0) +
                (Number(editRow.w4) || 0);
              const eActual =
                (Number(editRow.actual_w1) || 0) +
                (Number(editRow.actual_w2) || 0) +
                (Number(editRow.actual_w3) || 0) +
                (Number(editRow.actual_w4) || 0);
              const ePct = eCommit > 0 ? Math.round((eActual / eCommit) * 100) : 0;

              return (
                <div
                  key={`mob-edit-${row.doc_id}`}
                  className="p-3.5 bg-[#eef2ff]/60 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#154be2] uppercase">
                      Edit Baris
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isSavingEdits}
                        onClick={() => handleSaveEdits([row.doc_id])}
                        className="h-8 px-3 rounded-lg bg-[#154be2] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        Simpan
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCancelEdit(row.doc_id)}
                        className="h-8 px-2.5 rounded-lg bg-white border border-[#e2e8f0] text-[#434655] text-[11px] font-semibold cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      list="wk-cmt-areas"
                      value={editRow.area}
                      onChange={(e) =>
                        handleUpdateEditField(row.doc_id, { area: e.target.value })
                      }
                      className="h-9 w-full bg-white border border-[#9db0f7] rounded-lg px-2.5 text-xs font-semibold text-[#181a2c] outline-none"
                    />
                    <select
                      value={editRow.crop_type}
                      onChange={(e) =>
                        handleUpdateEditField(row.doc_id, {
                          crop_type: toStrictDivision(e.target.value),
                        })
                      }
                      className="h-9 w-full bg-white border border-[#9db0f7] rounded-lg px-2.5 text-xs font-semibold text-[#181a2c] outline-none"
                    >
                      <option value="Field Corn">Field Corn</option>
                      <option value="Fresh Corn">Fresh Corn</option>
                      <option value="Vegetables">Vegetables</option>
                    </select>
                    <input
                      type="text"
                      list="wk-cmt-hybrids"
                      value={editRow.hybrid_name}
                      onChange={(e) =>
                        handleUpdateEditField(row.doc_id, {
                          hybrid_name: e.target.value.toUpperCase(),
                        })
                      }
                      className="h-9 w-full bg-white border border-[#9db0f7] rounded-lg px-2.5 text-xs font-bold uppercase text-[#181a2c] outline-none"
                    />
                    <select
                      value={editRow.month_key}
                      onChange={(e) =>
                        handleUpdateEditField(row.doc_id, {
                          month_key: e.target.value as FiscalMonthKey,
                        })
                      }
                      className="h-9 w-full bg-white border border-[#9db0f7] rounded-lg px-2.5 text-xs font-semibold text-[#181a2c] outline-none"
                    >
                      {FISCAL_MONTH_COLS.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {WEEK_FIELD_PAIRS.map((pair) => (
                      <div
                        key={`mob-edit-${row.doc_id}-${pair.wk}`}
                        className="bg-white rounded-xl border border-[#c7d4fb] p-2 space-y-1.5"
                      >
                        <div className="text-[10px] font-bold text-[#646987] uppercase">
                          {pair.label}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div>
                            <span className="block text-[9px] font-semibold text-[#154be2]">
                              Komit
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={editRow[pair.commitField]}
                              onChange={(e) =>
                                handleUpdateEditField(row.doc_id, {
                                  [pair.commitField]: e.target.value,
                                } as Partial<EditCommitmentRow>)
                              }
                              className="h-8 w-full bg-white border border-[#9db0f7] rounded-lg px-1.5 text-xs font-mono tabular-nums font-bold text-right text-[#154be2] outline-none"
                            />
                          </div>
                          <div>
                            <span className="block text-[9px] font-semibold text-emerald-700">
                              Actual
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={editRow[pair.actualField]}
                              onChange={(e) =>
                                handleUpdateEditField(row.doc_id, {
                                  [pair.actualField]: e.target.value,
                                } as Partial<EditCommitmentRow>)
                              }
                              className="h-8 w-full bg-white border border-emerald-400 rounded-lg px-1.5 text-xs font-mono tabular-nums font-bold text-right text-emerald-700 outline-none"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#434655]">
                    <span>
                      Total: <strong>{eActual.toLocaleString("id-ID")}</strong> /{" "}
                      {eCommit.toLocaleString("id-ID")} Kg
                    </span>
                    <span className="font-bold text-[#154be2]">{ePct}%</span>
                  </div>
                </div>
              );
            }

            const totCommit = row.w1 + row.w2 + row.w3 + row.w4;
            const totActual = row.actual_w1 + row.actual_w2 + row.actual_w3 + row.actual_w4;
            const achPct = totCommit > 0 ? Math.round((totActual / totCommit) * 100) : 0;
            const monthLabel =
              FISCAL_MONTH_COLS.find((m) => m.key === row.month_key)?.label ||
              row.month_key.toUpperCase();
            const mobWeeks = [
              { wk: "W1", c: row.w1, a: row.actual_w1 },
              { wk: "W2", c: row.w2, a: row.actual_w2 },
              { wk: "W3", c: row.w3, a: row.actual_w3 },
              { wk: "W4", c: row.w4, a: row.actual_w4 },
            ];

            return (
              <div
                key={`mob-row-${row.doc_id}`}
                className={`p-3.5 space-y-2.5 ${isChecked ? "bg-[#eef2ff]/35" : "bg-white"}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelectOne(row.doc_id)}
                      aria-label={`Pilih ${row.hybrid_name}`}
                      className="mt-0.5 size-4 cursor-pointer accent-[#154be2] shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#181a2c] truncate">
                        {row.hybrid_name}
                      </div>
                      <div className="text-[11px] text-[#646987] mt-0.5 truncate">
                        {row.area} · {row.crop_type} · {monthLabel}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleStartEditRow(row)}
                      className="h-8 px-2.5 rounded-lg border border-[#e2e8f0] text-[#154be2] text-[11px] font-semibold cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          ids: [row.doc_id],
                          labels: [
                            `${row.area} · ${row.hybrid_name} (${row.month_key.toUpperCase()})`,
                          ],
                        })
                      }
                      className="h-8 px-2.5 rounded-lg bg-rose-50 text-rose-600 text-[11px] font-semibold cursor-pointer"
                    >
                      Hapus
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5 bg-[#fbfaff] border border-[#eceefe] rounded-xl p-2 text-center font-mono tabular-nums">
                  {mobWeeks.map((mw) => (
                    <div key={`mob-row-${row.doc_id}-${mw.wk}`} className="min-w-0">
                      <div className="text-[9.5px] font-sans font-bold text-[#8E94B7]">
                        {mw.wk}
                      </div>
                      <div className="text-[10.5px] font-bold text-emerald-700 truncate">
                        {formatOverviewVal(mw.a, localUseMt).valueStr}
                      </div>
                      <div className="text-[9px] text-[#646987] truncate">
                        /{formatOverviewVal(mw.c, localUseMt).valueStr}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-[#646987]">
                    Actual / Komit:{" "}
                    <strong className="text-[#181a2c]">
                      {formatOverviewVal(totActual, localUseMt).valueStr}
                    </strong>{" "}
                    / {formatOverviewVal(totCommit, localUseMt).valueStr} {unitLabel}
                  </span>
                  <span
                    className={`font-bold ${
                      achPct >= 100
                        ? "text-emerald-700"
                        : achPct >= 60
                          ? "text-[#154be2]"
                          : "text-amber-700"
                    }`}
                  >
                    {achPct}%
                  </span>
                </div>
              </div>
            );
          })}

          {filteredRows.length === 0 && drafts.length === 0 && (
            <div className="px-4 py-10 text-center space-y-2.5">
              <p className="text-sm font-bold text-[#181a2c]">
                Belum ada data komitmen{" "}
                {monthFilter === "all" ? "" : `untuk bulan ${activeMonthLabel}`}
              </p>
              <p className="text-xs text-[#646987]">
                Tambahkan baris komitmen mingguan (W1–W4) atau tempel data langsung dari Excel.
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAddDraftRows(1)}
                  className="h-9 px-4 rounded-xl bg-[#154be2] hover:bg-[#154be2]/90 text-white text-xs font-semibold cursor-pointer"
                >
                  Input Komitmen Pertama
                </button>
                <button
                  type="button"
                  onClick={() => setPasteModalOpen(true)}
                  className="h-9 px-4 rounded-xl border border-[#e2e8f0] bg-white text-[#181a2c] text-xs font-semibold cursor-pointer"
                >
                  Paste dari Excel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Desktop Table View (md+) */}
        <StickyHorizontalScroll className="hidden md:block">
          <table className="w-full text-left border-collapse min-w-[1160px] text-xs">
            <thead>
              <tr className="bg-[#fbfaff] border-b border-[#f0f1fa] text-[11px] font-bold text-[#646987]">
                <th className="py-3 px-3 w-9">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    aria-label="Pilih semua baris"
                    className="cursor-pointer accent-[#154be2]"
                  />
                </th>
                <th className="py-3 px-3 min-w-[140px]">Area</th>
                <th className="py-3 px-3 min-w-[125px]">Crops</th>
                <th className="py-3 px-3 min-w-[155px]">Hybrid</th>
                <th className="py-3 px-3 min-w-[110px]">Bulan</th>
                <th className="py-3 px-2.5 text-right text-[#154be2]">W1 Komit</th>
                <th className="py-3 px-2.5 text-right text-emerald-700 border-r border-[#f0f1fa]">
                  W1 Actual
                </th>
                <th className="py-3 px-2.5 text-right text-[#154be2]">W2 Komit</th>
                <th className="py-3 px-2.5 text-right text-emerald-700 border-r border-[#f0f1fa]">
                  W2 Actual
                </th>
                <th className="py-3 px-2.5 text-right text-[#154be2]">W3 Komit</th>
                <th className="py-3 px-2.5 text-right text-emerald-700 border-r border-[#f0f1fa]">
                  W3 Actual
                </th>
                <th className="py-3 px-2.5 text-right text-[#154be2]">W4 Komit</th>
                <th className="py-3 px-2.5 text-right text-emerald-700 border-r border-[#f0f1fa]">
                  W4 Actual
                </th>
                <th className="py-3 px-3 text-right min-w-[120px]">Total / Ach</th>
                <th className="py-3 px-4 text-right min-w-[110px]">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f0f1fa]">
              {/* Draft Rows */}
              {drafts.map((d, draftIdx) => {
                const dCommit =
                  (Number(d.w1) || 0) +
                  (Number(d.w2) || 0) +
                  (Number(d.w3) || 0) +
                  (Number(d.w4) || 0);
                const dActual =
                  (Number(d.actual_w1) || 0) +
                  (Number(d.actual_w2) || 0) +
                  (Number(d.actual_w3) || 0) +
                  (Number(d.actual_w4) || 0);
                const dPct = dCommit > 0 ? Math.round((dActual / dCommit) * 100) : 0;

                return (
                  <tr key={d._draftId} className="bg-emerald-50/45 border-b border-emerald-200/70">
                    <td className="py-2 px-3 text-[11px] font-bold text-emerald-700">+</td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        list="wk-cmt-areas"
                        value={d.area}
                        onPaste={(e) => handlePasteOnDraftCell(draftIdx, "area", e)}
                        onChange={(e) => handleUpdateDraft(d._draftId, { area: e.target.value })}
                        placeholder="Area*"
                        className="h-8 w-36 bg-white border border-emerald-300 focus:border-[#154be2] rounded-lg px-2 text-xs font-semibold text-[#181a2c] outline-none"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <select
                        value={d.crop_type}
                        onPaste={(e) => handlePasteOnDraftCell(draftIdx, "crop_type", e, true)}
                        onChange={(e) =>
                          handleUpdateDraft(d._draftId, {
                            crop_type: toStrictDivision(e.target.value),
                          })
                        }
                        className="h-8 w-32 bg-white border border-emerald-300 focus:border-[#154be2] rounded-lg px-2 text-xs font-semibold text-[#181a2c] outline-none"
                      >
                        <option value="Field Corn">Field Corn</option>
                        <option value="Fresh Corn">Fresh Corn</option>
                        <option value="Vegetables">Vegetables</option>
                      </select>
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        list="wk-cmt-hybrids"
                        value={d.hybrid_name}
                        onPaste={(e) => handlePasteOnDraftCell(draftIdx, "hybrid_name", e)}
                        onChange={(e) =>
                          handleUpdateDraft(d._draftId, {
                            hybrid_name: e.target.value.toUpperCase(),
                          })
                        }
                        placeholder="Nama Hybrid*"
                        className="h-8 w-36 bg-white border border-emerald-300 focus:border-[#154be2] rounded-lg px-2 text-xs font-bold uppercase text-[#181a2c] outline-none"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <select
                        value={d.month_key}
                        onPaste={(e) => handlePasteOnDraftCell(draftIdx, "month_key", e, true)}
                        onChange={(e) =>
                          handleUpdateDraft(d._draftId, {
                            month_key: e.target.value as FiscalMonthKey,
                          })
                        }
                        className="h-8 w-28 bg-white border border-emerald-300 focus:border-[#154be2] rounded-lg px-2 text-xs font-semibold text-[#181a2c] outline-none"
                      >
                        {FISCAL_MONTH_COLS.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    {WEEK_FIELD_PAIRS.map((pair, idx) => (
                      <React.Fragment key={pair.wk}>
                        <td className="py-2 px-1.5">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={d[pair.commitField]}
                            onPaste={(e) =>
                              handlePasteOnDraftCell(draftIdx, pair.commitField, e)
                            }
                            onChange={(e) =>
                              handleUpdateDraft(d._draftId, {
                                [pair.commitField]: e.target.value,
                              } as Partial<DraftCommitmentRow>)
                            }
                            className="h-8 w-20 bg-white border border-blue-300 focus:border-[#154be2] rounded-lg px-2 text-xs font-mono tabular-nums font-bold text-right text-[#154be2] outline-none"
                          />
                        </td>
                        <td
                          className={`py-2 px-1.5 ${
                            idx < 3 ? "border-r border-[#e2e8f0]/80 pr-2" : "border-r border-[#f0f1fa]"
                          }`}
                        >
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={d[pair.actualField]}
                            onPaste={(e) =>
                              handlePasteOnDraftCell(draftIdx, pair.actualField, e)
                            }
                            onChange={(e) =>
                              handleUpdateDraft(d._draftId, {
                                [pair.actualField]: e.target.value,
                              } as Partial<DraftCommitmentRow>)
                            }
                            className="h-8 w-20 bg-white border border-emerald-400 focus:border-[#154be2] rounded-lg px-2 text-xs font-mono tabular-nums font-bold text-right text-emerald-700 outline-none"
                          />
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-[11px]">
                      <div className="font-bold text-[#181a2c]">
                        {dCommit.toLocaleString("id-ID")} / {dActual.toLocaleString("id-ID")}
                      </div>
                      <div className="text-[#646987]">{dPct}%</div>
                    </td>
                    <td className="py-2 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDuplicateDraft(d)}
                          className="px-2 py-1 rounded bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold cursor-pointer"
                        >
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveDraft(d._draftId)}
                          className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-600 text-[11px] font-bold cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {/* Existing Rows */}
              {filteredRows.map((row, rowIdx) => {
                const editRow = editsById[row.doc_id];
                const isChecked = selectedIds.includes(row.doc_id);

                if (editRow) {
                  const eCommit =
                    (Number(editRow.w1) || 0) +
                    (Number(editRow.w2) || 0) +
                    (Number(editRow.w3) || 0) +
                    (Number(editRow.w4) || 0);
                  const eActual =
                    (Number(editRow.actual_w1) || 0) +
                    (Number(editRow.actual_w2) || 0) +
                    (Number(editRow.actual_w3) || 0) +
                    (Number(editRow.actual_w4) || 0);
                  const ePct = eCommit > 0 ? Math.round((eActual / eCommit) * 100) : 0;

                  return (
                    <tr key={row.doc_id} className="bg-[#eef2ff]/60 border-b border-[#c7d4fb]">
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(row.doc_id)}
                          className="cursor-pointer accent-[#154be2]"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          list="wk-cmt-areas"
                          value={editRow.area}
                          onPaste={(e) => handlePasteOnEditCell(rowIdx, "area", e)}
                          onChange={(e) =>
                            handleUpdateEditField(row.doc_id, { area: e.target.value })
                          }
                          className="h-8 w-36 bg-white border border-[#9db0f7] focus:border-[#154be2] rounded-lg px-2 text-xs font-semibold text-[#181a2c] outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={editRow.crop_type}
                          onPaste={(e) => handlePasteOnEditCell(rowIdx, "crop_type", e, true)}
                          onChange={(e) =>
                            handleUpdateEditField(row.doc_id, {
                              crop_type: toStrictDivision(e.target.value),
                            })
                          }
                          className="h-8 w-32 bg-white border border-[#9db0f7] focus:border-[#154be2] rounded-lg px-2 text-xs font-semibold text-[#181a2c] outline-none"
                        >
                          <option value="Field Corn">Field Corn</option>
                          <option value="Fresh Corn">Fresh Corn</option>
                          <option value="Vegetables">Vegetables</option>
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          list="wk-cmt-hybrids"
                          value={editRow.hybrid_name}
                          onPaste={(e) => handlePasteOnEditCell(rowIdx, "hybrid_name", e)}
                          onChange={(e) =>
                            handleUpdateEditField(row.doc_id, {
                              hybrid_name: e.target.value.toUpperCase(),
                            })
                          }
                          className="h-8 w-36 bg-white border border-[#9db0f7] focus:border-[#154be2] rounded-lg px-2 text-xs font-bold uppercase text-[#181a2c] outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={editRow.month_key}
                          onPaste={(e) => handlePasteOnEditCell(rowIdx, "month_key", e, true)}
                          onChange={(e) =>
                            handleUpdateEditField(row.doc_id, {
                              month_key: e.target.value as FiscalMonthKey,
                            })
                          }
                          className="h-8 w-28 bg-white border border-[#9db0f7] focus:border-[#154be2] rounded-lg px-2 text-xs font-semibold text-[#181a2c] outline-none"
                        >
                          {FISCAL_MONTH_COLS.map((m) => (
                            <option key={m.key} value={m.key}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      {WEEK_FIELD_PAIRS.map((pair, idx) => (
                        <React.Fragment key={pair.wk}>
                          <td className="py-2 px-1.5">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={editRow[pair.commitField]}
                              onPaste={(e) =>
                                handlePasteOnEditCell(rowIdx, pair.commitField, e)
                              }
                              onChange={(e) =>
                                handleUpdateEditField(row.doc_id, {
                                  [pair.commitField]: e.target.value,
                                } as Partial<EditCommitmentRow>)
                              }
                              className="h-8 w-20 bg-white border border-[#9db0f7] focus:border-[#154be2] rounded-lg px-2 text-xs font-mono tabular-nums font-bold text-right text-[#154be2] outline-none"
                            />
                          </td>
                          <td
                            className={`py-2 px-1.5 ${
                              idx < 3 ? "border-r border-[#c7d4fb]/70 pr-2" : "border-r border-[#f0f1fa]"
                            }`}
                          >
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={editRow[pair.actualField]}
                              onPaste={(e) =>
                                handlePasteOnEditCell(rowIdx, pair.actualField, e)
                              }
                              onChange={(e) =>
                                handleUpdateEditField(row.doc_id, {
                                  [pair.actualField]: e.target.value,
                                } as Partial<EditCommitmentRow>)
                              }
                              className="h-8 w-20 bg-white border border-emerald-400 focus:border-[#154be2] rounded-lg px-2 text-xs font-mono tabular-nums font-bold text-right text-emerald-700 outline-none"
                            />
                          </td>
                        </React.Fragment>
                      ))}
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[11px]">
                        <div className="font-bold text-[#181a2c]">
                          {eCommit.toLocaleString("id-ID")} / {eActual.toLocaleString("id-ID")}
                        </div>
                        <div className="text-[#646987]">{ePct}%</div>
                      </td>
                      <td className="py-2 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isSavingEdits}
                            onClick={() => handleSaveEdits([row.doc_id])}
                            className="px-2.5 py-1 rounded-md bg-[#154be2] hover:bg-[#154be2]/90 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            Simpan
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCancelEdit(row.doc_id)}
                            className="px-2 py-1 rounded-md bg-white border border-[#e2e8f0] hover:bg-slate-50 text-[#434655] text-[11px] font-semibold cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                const totCommit = row.w1 + row.w2 + row.w3 + row.w4;
                const totActual = row.actual_w1 + row.actual_w2 + row.actual_w3 + row.actual_w4;
                const achPct = totCommit > 0 ? Math.round((totActual / totCommit) * 100) : 0;
                const monthLabel =
                  FISCAL_MONTH_COLS.find((m) => m.key === row.month_key)?.label ||
                  row.month_key.toUpperCase();

                return (
                  <tr
                    key={row.doc_id}
                    className={`h-11 transition-colors ${
                      isChecked ? "bg-[#eef2ff]/35" : "hover:bg-[#fbfaff]"
                    }`}
                  >
                    <td className="py-2.5 px-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelectOne(row.doc_id)}
                        className="cursor-pointer accent-[#154be2]"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#181a2c] whitespace-nowrap">
                      {row.area}
                    </td>
                    <td className="py-2.5 px-3 text-[#646987] whitespace-nowrap">{row.crop_type}</td>
                    <td className="py-2.5 px-3 font-bold text-[#181a2c] whitespace-nowrap">
                      {row.hybrid_name}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-[#434655] whitespace-nowrap">
                      {monthLabel}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-[#154be2] whitespace-nowrap">
                      {formatOverviewVal(row.w1, localUseMt).valueStr}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap border-r border-[#f0f1fa]">
                      {formatOverviewVal(row.actual_w1, localUseMt).valueStr}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-[#154be2] whitespace-nowrap">
                      {formatOverviewVal(row.w2, localUseMt).valueStr}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap border-r border-[#f0f1fa]">
                      {formatOverviewVal(row.actual_w2, localUseMt).valueStr}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-[#154be2] whitespace-nowrap">
                      {formatOverviewVal(row.w3, localUseMt).valueStr}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap border-r border-[#f0f1fa]">
                      {formatOverviewVal(row.actual_w3, localUseMt).valueStr}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-[#154be2] whitespace-nowrap">
                      {formatOverviewVal(row.w4, localUseMt).valueStr}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap border-r border-[#f0f1fa]">
                      {formatOverviewVal(row.actual_w4, localUseMt).valueStr}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-bold text-[#181a2c]">
                        {formatOverviewVal(totActual, localUseMt).valueStr}
                      </span>
                      <span className="text-[#8E94B7]"> / </span>
                      <span className="text-[#434655]">
                        {formatOverviewVal(totCommit, localUseMt).valueStr}
                      </span>
                      <span
                        className={`ml-1.5 text-[11px] font-bold ${
                          achPct >= 100
                            ? "text-emerald-700"
                            : achPct >= 60
                              ? "text-[#154be2]"
                              : "text-amber-700"
                        }`}
                      >
                        ({achPct}%)
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleStartEditRow(row)}
                          className="px-2.5 py-1 rounded-lg border border-[#e2e8f0] hover:border-[#154be2] text-[#154be2] text-[11px] font-semibold cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteTarget({
                              ids: [row.doc_id],
                              labels: [
                                `${row.area} · ${row.hybrid_name} (${row.month_key.toUpperCase()})`,
                              ],
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[11px] font-semibold cursor-pointer"
                        >
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {/* Empty State */}
              {filteredRows.length === 0 && drafts.length === 0 && (
                <tr>
                  <td colSpan={15} className="px-6 py-12 text-center">
                    <div className="max-w-md mx-auto space-y-2">
                      <p className="text-sm font-bold text-[#181a2c]">
                        Belum ada data komitmen{" "}
                        {monthFilter === "all" ? "" : `untuk bulan ${activeMonthLabel}`}
                      </p>
                      <p className="text-xs text-[#646987]">
                        Tambahkan baris komitmen mingguan (W1–W4) atau tempel data langsung dari Excel.
                      </p>
                      <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAddDraftRows(1)}
                          className="h-9 px-4 rounded-xl bg-[#154be2] hover:bg-[#154be2]/90 text-white text-xs font-semibold cursor-pointer"
                        >
                          Input Komitmen Pertama
                        </button>
                        <button
                          type="button"
                          onClick={() => setPasteModalOpen(true)}
                          className="h-9 px-4 rounded-xl border border-[#e2e8f0] bg-white hover:bg-slate-50 text-[#181a2c] text-xs font-semibold cursor-pointer"
                        >
                          Paste dari Excel
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </StickyHorizontalScroll>
      </div>

      {/* Paste Excel Modal */}
      {pasteModalOpen && (
        <div
          className="fixed inset-0 z-[130] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setPasteModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl bg-white rounded-2xl border border-[#e6e7f7] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#f0f1fa] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#181a2c]">
                  Paste Data Komitmen dari Excel
                </h3>
                <p className="text-xs text-[#646987] mt-0.5">
                  Salin baris dari Excel (tanpa atau dengan header) lalu tempel di bawah ini
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="h-8 w-8 rounded-lg hover:bg-slate-100 text-[#646987] flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="rounded-xl bg-[#fbfaff] border border-[#e6e7f7] p-3 text-[11px] text-[#434655] font-mono leading-relaxed">
                Urutan kolom 12-kolom: Area · Crops · Hybrid · Bulan · W1 Komit · W1 Actual · W2 Komit · W2 Actual · W3 Komit · W3 Actual · W4 Komit · W4 Actual
                <br />
                Atau urutan 8-kolom: Area · Crops · Hybrid · Bulan · W1 Komit · W2 Komit · W3 Komit · W4 Komit
              </div>
              <textarea
                rows={7}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={"Contoh:\nJawa Timur\tField Corn\tADV 777\tapr\t5000\t4200\t5000\t4800\t5000\t0\t5000\t0"}
                className="w-full rounded-xl border border-[#e2e8f0] bg-white p-3 font-mono text-xs text-[#181a2c] focus:outline-none focus:border-[#154be2]"
              />
            </div>
            <div className="px-5 py-3.5 bg-[#fbfaff] border-t border-[#f0f1fa] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="h-9 px-4 rounded-xl border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-semibold text-[#434655] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handlePasteModalConfirm}
                className="h-9 px-4 rounded-xl bg-[#154be2] hover:bg-[#154be2]/90 text-white text-xs font-semibold cursor-pointer"
              >
                Masukkan ke Draft
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[130] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !isDeleting && setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-[#e6e7f7] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#f0f1fa]">
              <h3 className="text-sm font-bold text-[#181a2c]">Hapus Data Komitmen</h3>
              <p className="text-xs text-[#646987] mt-1">
                Yakin ingin menghapus {deleteTarget.ids.length} baris komitmen berikut dari Firestore?
              </p>
            </div>
            <div className="p-5 max-h-48 overflow-y-auto space-y-1 text-xs text-[#434655]">
              {deleteTarget.labels.slice(0, 6).map((lbl, i) => (
                <div key={i} className="font-medium truncate">
                  · {lbl}
                </div>
              ))}
              {deleteTarget.labels.length > 6 && (
                <div className="text-[#646987]">
                  +{deleteTarget.labels.length - 6} baris lainnya
                </div>
              )}
            </div>
            <div className="px-5 py-3.5 bg-[#fbfaff] border-t border-[#f0f1fa] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-4 rounded-xl border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-semibold text-[#434655] cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? "Menghapus..." : "Ya, Hapus"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
