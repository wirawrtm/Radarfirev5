import React, { useEffect, useMemo, useState } from "react";
import { safeParseFloat } from "../../utils/formatters";
import {
  computeCellEndingStock,
  getTodayIsoLocal,
  resolveMonthAndWeekFromDate,
  type FiscalMonthKey,
  type WeekConfigFsDoc,
  type WeekKey,
} from "../../utils/firestoreNormalization";

const FISCAL_MONTH_KEYS: FiscalMonthKey[] = [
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
];

interface EditModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: any;
  onSave: (id: any, newQty: string, updatedFields?: any) => void;
  isSaving: boolean;
  activeWeekConfig?: WeekConfigFsDoc;
  initialMonthKey?: FiscalMonthKey;
  initialWeekKey?: WeekKey;
  initialVisitDate?: string;
}

export const EditModal: React.FC<EditModalProps> = ({
  isOpen,
  onClose,
  item,
  onSave,
  isSaving,
  activeWeekConfig,
  initialMonthKey,
  initialVisitDate,
}) => {
  const defaultDate = initialVisitDate || getTodayIsoLocal();
  const defaultResolved = useMemo(
    () => resolveMonthAndWeekFromDate(defaultDate, activeWeekConfig),
    [defaultDate, activeWeekConfig],
  );

  const [targetMonthKey, setTargetMonthKey] = useState<FiscalMonthKey>(
    initialMonthKey || defaultResolved.monthKey,
  );
  const [stockIn, setStockIn] = useState("");
  const [stockOut, setStockOut] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const nextDate = initialVisitDate || getTodayIsoLocal();
    const resolved = resolveMonthAndWeekFromDate(nextDate, activeWeekConfig);
    setTargetMonthKey(initialMonthKey || resolved.monthKey);
  }, [isOpen, item?.id, initialVisitDate, initialMonthKey, activeWeekConfig]);

  useEffect(() => {
    if (!item) {
      setStockIn("");
      setStockOut("");
      return;
    }
    if (item[`has_${targetMonthKey}`] || item[`edited_${targetMonthKey}`]) {
      const curIn = safeParseFloat(item[`in_${targetMonthKey}`]);
      const curOut = safeParseFloat(item[`pog_${targetMonthKey}`]);
      setStockIn(curIn > 0 ? String(curIn) : "");
      setStockOut(curOut > 0 ? String(curOut) : "");
    } else {
      setStockIn("");
      setStockOut("");
    }
  }, [item, targetMonthKey]);

  const priorStockInfo = useMemo(() => {
    if (!item) {
      return { prevLabel: "AWAL", monthOpeningStock: 0 };
    }

    let monthOpeningLabel = "AWAL";
    let monthOpeningStock = 0;
    const curFiscalIdx = FISCAL_MONTH_KEYS.indexOf(targetMonthKey);
    for (let i = curFiscalIdx - 1; i >= 0; i--) {
      const mk = FISCAL_MONTH_KEYS[i];
      if (item[`has_${mk}`]) {
        monthOpeningLabel = mk.toUpperCase();
        monthOpeningStock = safeParseFloat(item[mk]);
        break;
      }
    }

    return {
      prevLabel: monthOpeningLabel,
      monthOpeningStock,
    };
  }, [item, targetMonthKey]);

  if (!isOpen) return null;

  const { prevLabel, monthOpeningStock } = priorStockInfo;

  const isInvalidIn =
    stockIn.trim() !== "" && (isNaN(Number(stockIn)) || Number(stockIn) < 0);
  const isInvalidOut =
    stockOut.trim() !== "" && (isNaN(Number(stockOut)) || Number(stockOut) < 0);

  const stockInNum =
    stockIn.trim() === "" || isInvalidIn ? 0 : Number(stockIn) || 0;
  const stockOutNum =
    stockOut.trim() === "" || isInvalidOut ? 0 : Number(stockOut) || 0;

  const rawTotalStock = monthOpeningStock + stockInNum - stockOutNum;
  const isDeficit = rawTotalStock < 0;
  const calculatedIdle = Number((monthOpeningStock - stockOutNum).toFixed(4));
  const calculatedTotalStock = computeCellEndingStock(
    { in: stockInNum, idle: calculatedIdle, pog: stockOutNum },
    monthOpeningStock,
  );

  const handleSaveClick = () => {
    if (isSaving || isInvalidIn || isInvalidOut || isDeficit) return;

    onSave(item.id, String(calculatedTotalStock), {
      _targetMonthKey: targetMonthKey,
      [targetMonthKey]: calculatedTotalStock,
      [`in_${targetMonthKey}`]: Number(stockInNum.toFixed(4)),
      [`pog_${targetMonthKey}`]: Number(stockOutNum.toFixed(4)),
      [`idle_raw_${targetMonthKey}`]: calculatedIdle,
      [`has_${targetMonthKey}`]: true,
      [`edited_${targetMonthKey}`]: true,
      [`upd_${targetMonthKey}`]: "sales",
      [`weeks_${targetMonthKey}`]: undefined,
    });
  };

  return (
    <div className="fixed inset-0 z-[110] bg-[#181a2c]/50 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-[400px] rounded-[24px] p-6 shadow-2xl border border-[#edecff] animate-in fade-in zoom-in-95 duration-200 my-auto">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="size-11 bg-[#edecff] rounded-full flex items-center justify-center text-primary shrink-0">
            <span className="material-symbols-outlined text-[22px]">
              inventory_2
            </span>
          </div>
          <div className="text-right">
            <span className="inline-block px-2.5 py-1 rounded-lg bg-[#f4f2ff] border border-[#dce2ff] text-[10px] font-bold text-primary uppercase tracking-wider">
              CLOSING {targetMonthKey.toUpperCase()} · PER LOT
            </span>
            <p className="text-[10px] text-[#8E94B7] font-semibold mt-0.5">
              Input stok akhir bulan per nomor lot
            </p>
          </div>
        </div>

        <h2 className="text-lg font-semibold text-[#181a2c] leading-tight mb-1">
          Edit Stok Lot Akhir Bulan
        </h2>
        <p className="text-[10px] text-[#8E94B7] font-semibold uppercase tracking-wider mb-4">
          Total Stock In &amp; POG bulan {targetMonthKey.toUpperCase()} pada lot ini
        </p>

        <div className="space-y-4 mb-6">
          <div className="p-3.5 bg-[#fbf8ff] border border-[#edecff] rounded-2xl space-y-2.5">
            <div className="flex justify-between items-center gap-2">
              <span className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider">
                Hybrid / Varietas
              </span>
              <span
                className="text-xs font-bold text-primary text-right max-w-[190px] truncate"
                title={item?.hybrid}
              >
                {item?.hybrid}
              </span>
            </div>

            <div className="h-px bg-[#edecff]" />

            <div className="flex justify-between items-center">
              <span className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider">
                Nomor Lot
              </span>
              <span className="text-xs font-mono font-bold text-[#181a2c]">
                {item?.lot}
              </span>
            </div>

            <div className="h-px bg-[#edecff]" />

            <div className="flex justify-between items-center">
              <span className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider">
                Stok Awal Bulan ({prevLabel})
              </span>
              <span className="text-xs font-bold text-slate-700">
                {monthOpeningStock} Kg
              </span>
            </div>
          </div>

          <div className="px-3.5 py-2.5 rounded-2xl bg-[#fbf8ff] border border-[#edecff] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="material-symbols-outlined text-[16px] text-primary shrink-0">
                calendar_month
              </span>
              <span className="text-xs font-bold text-[#181a2c]">
                Bulan Closing
              </span>
            </div>
            <select
              value={targetMonthKey}
              onChange={(e) => setTargetMonthKey(e.target.value as FiscalMonthKey)}
              className="h-8 px-2.5 rounded-lg bg-white border border-[#dce2ff] text-xs font-bold text-primary uppercase outline-none cursor-pointer"
            >
              {FISCAL_MONTH_KEYS.map((mk) => (
                <option key={mk} value={mk}>
                  {mk.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                Stock In Bulan (Kg)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={stockIn}
                onChange={(e) => setStockIn(e.target.value)}
                placeholder="0"
                className="w-full h-11 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-4 font-bold text-xs text-[#111] outline-none focus:border-primary transition-all"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider ml-1 block">
                POG / Out Bulan (Kg)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={stockOut}
                onChange={(e) => setStockOut(e.target.value)}
                placeholder="0"
                className="w-full h-11 bg-[#fbf8ff] border border-[#edecff] rounded-xl px-4 font-bold text-xs text-[#111] outline-none focus:border-primary transition-all"
                autoFocus
              />
            </div>
          </div>

          <div
            className={`p-3.5 rounded-2xl border space-y-2.5 ${
              isDeficit
                ? "bg-red-50 border-red-200"
                : "bg-[#f4f2ff] border-[#dce2ff]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider block">
                  Idle Bulan ({targetMonthKey.toUpperCase()})
                </span>
                <span className="text-[10px] font-medium text-[#635b6e] block mt-0.5">
                  Awal {monthOpeningStock} − POG {stockOutNum} Kg
                </span>
              </div>
              <span
                className={`text-sm font-extrabold shrink-0 ${
                  calculatedIdle > 0
                    ? "text-amber-700"
                    : calculatedIdle < 0
                      ? "text-rose-600"
                      : "text-slate-500"
                }`}
              >
                {calculatedIdle} Kg
              </span>
            </div>

            <div className="h-px bg-[#dce2ff]" />

            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] text-[#8E94B7] font-bold uppercase tracking-wider block">
                  Real Stock ({targetMonthKey.toUpperCase()})
                </span>
                <span className="text-[10px] font-medium text-[#635b6e] block mt-0.5">
                  {calculatedIdle < 0
                    ? `Stock In ${stockInNum} + Idle (${calculatedIdle}) Kg`
                    : `Stock In ${stockInNum} + Idle ${calculatedIdle} Kg`}
                </span>
                {isDeficit && (
                  <span className="text-[10px] font-bold text-red-600 block mt-0.5">
                    POG melebihi stok ({monthOpeningStock + stockInNum} Kg)
                  </span>
                )}
              </div>
              <span
                className={`text-base font-extrabold shrink-0 ${
                  isDeficit ? "text-red-600" : "text-primary"
                }`}
              >
                {calculatedTotalStock} Kg
              </span>
            </div>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 py-3 text-[#635b6e] font-semibold text-xs uppercase tracking-wider hover:bg-[#f4f2ff] rounded-full transition-colors cursor-pointer"
          >
            Batal
          </button>
          <button
            onClick={handleSaveClick}
            disabled={isSaving || isInvalidIn || isInvalidOut || isDeficit}
            className={`flex-[2] py-3 rounded-full font-semibold text-xs uppercase tracking-wider transition-all ${
              isSaving || isInvalidIn || isInvalidOut || isDeficit
                ? "bg-[#e0e0fa] text-[#8E94B7] cursor-not-allowed"
                : "bg-gradient-to-r from-primary to-cyan-400 text-white shadow-[0_4px_12px_rgba(21,75,226,0.25)] active:scale-[0.98] cursor-pointer"
            }`}
          >
            {isSaving ? "Saving..." : `Simpan ${targetMonthKey.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
};
