import React from "react";
import { MONTH_KEYS, resolveMonthIdxFromFilter } from "../../utils/constants";
import {
  cleanForMatch,
  extractExpFromLot,
  safeParseFloat,
} from "../../utils/formatters";
import { getResolvedPic } from "../../utils/hierarchy";

import {
  FISCAL_MONTH_COLS,
  type FiscalMonthKey,
  type WeekKey,
} from "../../utils/firestoreNormalization";

interface DetailItemSectionProps {
  items: any[];
  onEdit: (item: any) => void;
  onDelete: (item: any) => void;
  onUploadActivity: () => void;
  isSyncing: boolean;
  hasChanges: boolean;
  title: string;
  subtitle: string;
  category?: string;
  kiosks?: any[];
  filterBelowMonth?: string;
  activeInputMonthKey?: FiscalMonthKey;
  activeInputWeekKey?: WeekKey;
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
}

export const DetailItemSection: React.FC<DetailItemSectionProps> = ({
  items,
  onEdit,
  onDelete,
  onUploadActivity,
  isSyncing,
  hasChanges,
  title,
  subtitle,
  category,
  kiosks = [],
  filterBelowMonth = "All",
  activeInputMonthKey,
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
}) => {
  const getConditionBadge = (cond: any) => {
    const condition = String(cond).toLowerCase();
    if (condition === "new" || condition === "baru")
      return (
        <div className="px-2.5 py-0.5 rounded-full bg-cyan-100/60 border border-cyan-200 text-cyan-800 text-[8px] font-bold uppercase tracking-wider">
          BARU
        </div>
      );
    if (condition === "berkurang")
      return (
        <div className="px-2.5 py-0.5 rounded-full bg-emerald-100/60 border border-emerald-200 text-emerald-800 text-[8px] font-bold uppercase tracking-wider">
          BERKURANG
        </div>
      );
    if (condition === "bertambah")
      return (
        <div className="px-2.5 py-0.5 rounded-full bg-[#edecff] border border-[#c4c5d8] text-primary text-[8px] font-bold uppercase tracking-wider">
          BERTAMBAH
        </div>
      );
    if (condition === "habis")
      return (
        <div className="px-2.5 py-0.5 rounded-full bg-orange-100/60 border border-orange-200 text-orange-850 text-[8px] font-bold uppercase tracking-wider">
          AKAN DIHAPUS
        </div>
      );
    return (
      <div className="px-2.5 py-0.5 rounded-full bg-red-100/60 border border-red-200 text-red-800 text-[8px] font-bold uppercase tracking-wider">
        TETAP
      </div>
    );
  };

  const resolvedFilterIdx = resolveMonthIdxFromFilter(filterBelowMonth);
  const displayMonthKey = (
    resolvedFilterIdx !== -1
      ? MONTH_KEYS[resolvedFilterIdx]
      : activeInputMonthKey || MONTH_KEYS[new Date().getMonth()]
  ) as FiscalMonthKey;

  const hasPendingChanges = Boolean(
    hasChanges &&
      items.some(
        (item) =>
          Boolean(item.isNew) ||
          Boolean(item.isEdited) ||
          String(item.condition || "").trim().toLowerCase() === "habis",
      ),
  );

  return (
    <div
      className={`-mx-5 overflow-hidden rounded-[48px] pt-6 px-5 pb-6 mb-8 border font-sans mt-8 relative transition-colors duration-300 ${
        hasPendingChanges
          ? "bg-amber-50 border-amber-300 shadow-[0_8px_40px_rgba(217,119,6,0.22)]"
          : "bg-white border-[#edecff] shadow-[0_4px_44px_rgba(24,26,44,0.15)]"
      }`}
    >
      <div className={`flex justify-between items-start ${hasPendingChanges ? "mb-4" : "mb-6"}`}>
        <div>
          <div className="flex items-center gap-2 mb-1">
            <div
              className={`size-2 rounded-full animate-pulse ${
                hasPendingChanges ? "bg-amber-500" : "bg-primary"
              }`}
            />
            <h3 className="text-base font-semibold text-[#181a2c] tracking-tight">
              {title}
            </h3>
          </div>
          <p className="text-[11px] text-[#8E94B7] font-semibold uppercase tracking-wider">
            {subtitle}
            {filterBelowMonth && filterBelowMonth !== "All"
              ? ` · ${filterBelowMonth}`
              : ""}
          </p>
          {category && (
            <p className="text-[9px] text-primary font-bold uppercase tracking-widest mt-0.5">
              {category}
            </p>
          )}
        </div>
        <div className="bg-white shadow-[0_4px_12px_rgba(21,75,226,0.08)] px-3 py-1.5 rounded-full text-right">
          <p className="text-[8px] font-bold text-[#8E94B7] uppercase leading-none mb-0.5">
            Total LOT
          </p>
          <p className="text-xs font-bold text-primary">{items.length}</p>
        </div>
      </div>

      {hasPendingChanges && (
        <div
          role="alert"
          className="mb-5 px-4 py-3 rounded-2xl bg-amber-100 border border-amber-300 text-amber-950 flex items-center justify-between gap-2.5 shadow-sm relative z-10"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="material-symbols-outlined text-amber-600 text-xl shrink-0">
              warning
            </span>
            <p className="text-xs font-bold leading-snug">
              Ada penambahan atau perubahan data. Jangan lupa klik{" "}
              <span className="underline decoration-amber-600/70">Upload Activity</span>{" "}
              untuk menyimpan ke database!
            </p>
          </div>
          {onDiscardChanges && (
            <button
              type="button"
              onClick={onDiscardChanges}
              className="px-2.5 py-1 rounded-xl bg-white/90 hover:bg-white border border-amber-300 text-amber-900 text-[10px] font-bold uppercase tracking-wider shrink-0 cursor-pointer transition-colors"
            >
              Reset
            </button>
          )}
        </div>
      )}

      <div className="space-y-3.5 max-h-[480px] overflow-y-auto px-5 py-5 -mx-5 -my-5 custom-scrollbar">
        {items.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-center px-4 bg-white shadow-sm rounded-[24px]">
            <p className="text-[11px] font-semibold text-[#8E94B7] uppercase tracking-wider">
              Feed Kosong
            </p>
          </div>
        ) : (
          items.map((item, index) => {
            const curFiscalIdx = FISCAL_MONTH_COLS.findIndex((c) => c.key === displayMonthKey);
            let prevActiveKey =
              curFiscalIdx > 0 ? FISCAL_MONTH_COLS[curFiscalIdx - 1].key : "AWAL";
            let prevVal = 0;
            for (let i = curFiscalIdx - 1; i >= 0; i--) {
              const mk = FISCAL_MONTH_COLS[i].key;
              if (item[`has_${mk}`]) {
                prevActiveKey = mk;
                prevVal = safeParseFloat(item[mk]);
                break;
              }
            }
            const kioskInfo = kiosks.find(
              (k) =>
                (item.partner_id && (k.doc_id === item.partner_id || k.id === item.partner_id)) ||
                cleanForMatch(k.name) === cleanForMatch(item.kiosk || subtitle),
            );
            const picName = getResolvedPic(
              item.kiosk || subtitle,
              kioskInfo?.pic,
              item.user,
              item.lot,
              item.pic,
            );
            const isDeletedLocal = String(item.condition || "").toLowerCase() === "habis";
            const isPendingItemChange =
              hasPendingChanges &&
              (Boolean(item.isNew) || Boolean(item.isEdited) || isDeletedLocal);
            const stockNum = isDeletedLocal ? 0 : safeParseFloat(item.stock);

            return (
              <div
                key={item.id || index}
                className={`group rounded-[18px] p-3.5 flex flex-col gap-3 transition-all duration-300 ${
                  isPendingItemChange
                    ? "bg-amber-100/80 border border-amber-300 shadow-[0_12px_28px_rgba(217,119,6,0.18)]"
                    : "bg-[#fbfaff] shadow-[0_16px_36px_rgba(21,75,226,0.25)] hover:shadow-[0_20px_48px_rgba(21,75,226,0.32)]"
                }`}
              >
                <div className="flex items-start justify-between w-full gap-2 font-sans">
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-[#181a2c] text-sm tracking-tight">
                        {item.lot}
                      </p>
                      <div className="px-2 py-0.5 rounded-full bg-red-100/50 border border-red-200 mt-0.5">
                        <p className="text-[8.5px] font-bold text-red-700 uppercase tracking-wide">
                          EXP:{" "}
                          {!item.expired ||
                          item.expired === "N/A" ||
                          item.expired === "-"
                            ? extractExpFromLot(item.lot)
                            : item.expired}
                        </p>
                      </div>
                    </div>
                    <p className="text-[10px] text-[#8E94B7] mt-0.5 font-medium">
                      Stok sebelum ({String(prevActiveKey).toUpperCase()}):{" "}
                      <span className="text-slate-700 font-semibold">
                        {prevVal} Kg
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1 flex-shrink-0">
                    {getConditionBadge(item.condition)}
                    {picName && picName !== "Unknown" && (
                      <span className="text-[9px] text-[#8E94B7] font-semibold uppercase tracking-wider text-right">
                        PIC:{" "}
                        <span className="text-primary font-bold">{picName}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between w-full gap-2">
                  <div className="flex items-center gap-2 bg-primary px-3 py-1.5 rounded-full min-w-0 flex-1 shadow-[0_10px_24px_rgba(21,75,226,0.38)]">
                    <p className="text-[11px] text-white font-semibold uppercase tracking-tight whitespace-normal break-words leading-tight flex-1">
                      {item.hybrid}
                    </p>
                    <div className="w-px h-3.5 bg-white/25 flex-shrink-0" />
                    <p className="text-[11px] font-black text-white flex-shrink-0">
                      {!isNaN(stockNum) && stockNum < 1
                        ? stockNum.toFixed(2)
                        : item.stock}{" "}
                      <span className="text-[8.5px] text-white/75 font-medium">
                        Kg
                      </span>
                    </p>
                    <div className="w-px h-3.5 bg-white/25 flex-shrink-0" />
                    <p className="text-[10px] font-black text-amber-300 uppercase tracking-tight flex-shrink-0">
                      {item.aging} BLN
                    </p>
                  </div>

                  <div className="flex gap-1.5 flex-shrink-0">
                    <button
                      onClick={() => onEdit(item)}
                      className="size-9 rounded-full bg-[#edecff] text-primary hover:bg-[#e6e6ff] transition-all flex items-center justify-center border border-[#c4c5d8] shadow-sm"
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        edit_square
                      </span>
                    </button>
                    <button
                      onClick={() => onDelete(item)}
                      className="size-9 rounded-full bg-red-50 text-red-500 hover:bg-red-100 transition-all flex items-center justify-center border border-red-100 shadow-sm"
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        delete_sweep
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {activitySyncError && (
        <div
          role="alert"
          className="mt-5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-900 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 text-xs">
              <span className="material-symbols-outlined text-red-600 text-lg shrink-0 mt-0.5">
                error
              </span>
              <div>
                <p className="font-bold">
                  Gagal Upload Activity ke Firestore
                  {rulesProjectId && (
                    <span className="ml-1.5 font-mono text-[10px] font-semibold text-red-700">
                      ({rulesProjectId}
                      {rulesFingerprint ? ` · ${rulesFingerprint}` : ""})
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-red-800 mt-0.5 leading-snug">
                  {activitySyncError.message}
                </p>
                {activitySyncError.detail && (
                  <p className="mt-1.5 px-2 py-1 rounded-lg bg-red-100/80 border border-red-200/80 font-mono text-[9.5px] text-red-900 break-all">
                    {activitySyncError.detail}
                  </p>
                )}
              </div>
            </div>
            {onDismissActivitySyncError && (
              <button
                type="button"
                onClick={onDismissActivitySyncError}
                className="text-red-500 hover:text-red-800 text-xs font-bold px-1 cursor-pointer"
                aria-label="Tutup error"
              >
                ✕
              </button>
            )}
          </div>
          {activitySyncError.isPermission && (
            <div className="flex flex-wrap items-center gap-2 pl-6">
              {onCopyRules && (
                <button
                  type="button"
                  onClick={onCopyRules}
                  className="px-3 py-1.5 rounded-xl bg-white border border-red-300 hover:bg-red-100 text-red-900 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[13px]">
                    {copiedRules ? "check" : "content_copy"}
                  </span>
                  {copiedRules ? "Tersalin!" : "Copy Rules"}
                </button>
              )}
              {onShowRulesModal && (
                <button
                  type="button"
                  onClick={onShowRulesModal}
                  className="px-3 py-1.5 rounded-xl bg-white border border-red-300 hover:bg-red-100 text-red-900 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[13px]">
                    visibility
                  </span>
                  Lihat Rules
                </button>
              )}
              {rulesConsoleUrl && (
                <a
                  href={rulesConsoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold uppercase tracking-wider flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[13px]">
                    open_in_new
                  </span>
                  Buka Console Rules
                </a>
              )}
              {!isAuthorizedFirebase && onConnectGoogle && (
                <button
                  type="button"
                  onClick={onConnectGoogle}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[13px]">
                    login
                  </span>
                  Login Admin Google
                </button>
              )}
              {hasChanges && (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={onUploadActivity}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[13px]">
                    refresh
                  </span>
                  Coba Upload Lagi
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <button
        onClick={onUploadActivity}
        disabled={isSyncing || !hasPendingChanges}
        className={`w-full h-14 mt-6 rounded-full font-semibold text-xs uppercase tracking-wider shadow-none transition-all flex items-center justify-center gap-3 active:scale-[0.98] ${
          isSyncing || !hasPendingChanges
            ? "bg-[#e0e0fa] text-[#8E94B7] border border-[#edecff] cursor-not-allowed"
            : "bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:opacity-95 shadow-[0_8px_24px_rgba(245,158,11,0.35)]"
        }`}
      >
        {isSyncing ? (
          <div className="size-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
        ) : (
          <span className="material-symbols-outlined text-sm">
            cloud_upload
          </span>
        )}
        {isSyncing
          ? "Uploading..."
          : hasPendingChanges
            ? "Upload Activity"
            : "Data Tersinkron"}
      </button>
    </div>
  );
};
