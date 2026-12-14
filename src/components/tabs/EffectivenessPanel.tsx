import React, { useEffect, useMemo, useState } from "react";
import { formatOverviewWithUnit } from "../../utils/formatters";
import { StickyHorizontalScroll } from "../common/StickyHorizontalScroll";

export type EffectivenessMovementStatus =
  | "fast"
  | "slow"
  | "stagnant"
  | "empty";

export type EffectivenessDimensionKey =
  | "channel"
  | "employee"
  | "hybrid"
  | "area";

export interface EffectivenessRow {
  id: string;
  name: string;
  subtitle: string;
  openingKg: number;
  stockInKg: number;
  availableKg: number;
  pogKg: number;
  endingKg: number;
  idleKg: number;
  movementPct: number;
  status: EffectivenessMovementStatus;
  subItemCount: number;
  stagnantSubCount: number;
  stagnantSubLabel?: string;
  visitedCount?: number;
  unvisitedCount?: number;
  totalCount?: number;
  visitPct?: number;
  totalVisits?: number;
  isVisited?: boolean;
}

export interface EffectivenessDimensionSummary {
  rows: EffectivenessRow[];
  totalCount: number;
  fastCount: number;
  slowCount: number;
  stagnantCount: number;
  emptyCount: number;
  stagnantStockKg: number;
  overallMovementPct: number;
  totalStockInKg: number;
  totalVisits: number;
  visitedChannelsCount: number;
  unvisitedChannelsCount: number;
  totalAssignedChannelsCount: number;
}

export interface EffectivenessAnalytics {
  channel: EffectivenessDimensionSummary;
  employee: EffectivenessDimensionSummary;
  hybrid: EffectivenessDimensionSummary;
  area: EffectivenessDimensionSummary;
}

interface EffectivenessPanelProps {
  effectivenessData: EffectivenessAnalytics;
  overviewUseMt: boolean;
  jumpRequest?: {
    dimension: EffectivenessDimensionKey;
    statusFilter?: StatusFilterKey;
    visitFilter?: VisitFilterKey;
    nonce: number;
  } | null;
}

type StatusFilterKey = "all" | "stagnant" | "slow" | "fast";
type VisitFilterKey = "all" | "unvisited";
type SortModeKey = "attention" | "fastest" | "stock";

const DIMENSION_OPTIONS: Array<{
  key: EffectivenessDimensionKey;
  label: string;
  singular: string;
}> = [
  { key: "channel", label: "Channel", singular: "Channel" },
  { key: "employee", label: "Employee", singular: "Employee (PIC)" },
  { key: "hybrid", label: "Hybrid", singular: "Hybrid" },
  { key: "area", label: "Area", singular: "Wilayah" },
];

const STATUS_META: Record<
  EffectivenessMovementStatus,
  {
    label: string;
    shortLabel: string;
    badgeClass: string;
    barClass: string;
    textClass: string;
  }
> = {
  fast: {
    label: "Cepat Bergerak",
    shortLabel: "Cepat",
    badgeClass: "bg-emerald-50 text-emerald-700 border border-emerald-200/80",
    barClass: "bg-emerald-500",
    textClass: "text-emerald-700",
  },
  slow: {
    label: "Bergerak Lambat",
    shortLabel: "Lambat",
    badgeClass: "bg-amber-50 text-amber-700 border border-amber-200/80",
    barClass: "bg-amber-500",
    textClass: "text-amber-700",
  },
  stagnant: {
    label: "Tidak Bergerak",
    shortLabel: "Tidak Bergerak",
    badgeClass: "bg-rose-50 text-rose-700 border border-rose-200/80",
    barClass: "bg-rose-500",
    textClass: "text-rose-700",
  },
  empty: {
    label: "Tanpa Stok",
    shortLabel: "Kosong",
    badgeClass: "bg-slate-100 text-slate-600 border border-slate-200",
    barClass: "bg-slate-300",
    textClass: "text-slate-500",
  },
};

export const EffectivenessPanel: React.FC<EffectivenessPanelProps> = ({
  effectivenessData,
  overviewUseMt,
  jumpRequest,
}) => {
  const [activeDimension, setActiveDimension] =
    useState<EffectivenessDimensionKey>("channel");
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>("all");
  const [visitFilter, setVisitFilter] = useState<VisitFilterKey>("all");
  const [sortMode, setSortMode] = useState<SortModeKey>("attention");
  const [searchQuery, setSearchQuery] = useState("");
  const [showAllRows, setShowAllRows] = useState(false);

  useEffect(() => {
    if (!jumpRequest) return;
    setActiveDimension(jumpRequest.dimension);
    setStatusFilter(jumpRequest.statusFilter || "all");
    setVisitFilter(jumpRequest.visitFilter || "all");
    setShowAllRows(false);
  }, [jumpRequest]);

  const activeSummary = effectivenessData[activeDimension];
  const activeDimMeta =
    DIMENSION_OPTIONS.find((d) => d.key === activeDimension) ||
    DIMENSION_OPTIONS[0];
  const showVisitMetrics =
    activeDimension === "channel" || activeDimension === "employee";

  const handleSelectDimension = (dim: EffectivenessDimensionKey) => {
    setActiveDimension(dim);
    setStatusFilter("all");
    setVisitFilter("all");
    setShowAllRows(false);
  };

  const filteredAndSortedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = activeSummary.rows;

    if (statusFilter !== "all") {
      list = list.filter((row) => row.status === statusFilter);
    }

    if (visitFilter === "unvisited") {
      if (activeDimension === "channel") {
        list = list.filter((row) => row.isVisited === false);
      } else if (activeDimension === "employee") {
        list = list.filter((row) => (row.unvisitedCount || 0) > 0);
      }
    }

    if (q) {
      list = list.filter(
        (row) =>
          row.name.toLowerCase().includes(q) ||
          row.subtitle.toLowerCase().includes(q),
      );
    }

    const statusPriority: Record<EffectivenessMovementStatus, number> = {
      stagnant: 0,
      slow: 1,
      fast: 2,
      empty: 3,
    };

    const sorted = [...list].sort((a, b) => {
      if (sortMode === "fastest") {
        if (b.movementPct !== a.movementPct) {
          return b.movementPct - a.movementPct;
        }
        return b.pogKg - a.pogKg;
      }
      if (sortMode === "stock") {
        if (b.availableKg !== a.availableKg) {
          return b.availableKg - a.availableKg;
        }
        return b.pogKg - a.pogKg;
      }
      // "attention": stagnant (largest stuck stock first) -> slow (lowest % first) -> fast -> empty
      const pa = statusPriority[a.status];
      const pb = statusPriority[b.status];
      if (pa !== pb) return pa - pb;
      if (a.status === "stagnant") {
        return b.endingKg + b.availableKg - (a.endingKg + a.availableKg);
      }
      if (a.status === "slow" || a.status === "fast") {
        if (a.movementPct !== b.movementPct) {
          return a.movementPct - b.movementPct;
        }
        return b.endingKg - a.endingKg;
      }
      return (b.unvisitedCount || 0) - (a.unvisitedCount || 0) || a.name.localeCompare(b.name);
    });

    return sorted;
  }, [
    activeSummary.rows,
    activeDimension,
    statusFilter,
    visitFilter,
    searchQuery,
    sortMode,
  ]);

  const visibleRows = showAllRows
    ? filteredAndSortedRows
    : filteredAndSortedRows.slice(0, 10);

  const filteredTotals = useMemo(() => {
    const count = filteredAndSortedRows.length;
    const stockInKg = filteredAndSortedRows.reduce((s, r) => s + (r.stockInKg || 0), 0);
    const pogKg = filteredAndSortedRows.reduce((s, r) => s + (r.pogKg || 0), 0);
    const availableKg = filteredAndSortedRows.reduce((s, r) => s + (r.availableKg || 0), 0);
    const movementPct =
      pogKg > 0
        ? availableKg > 0
          ? Math.min(100, Math.max(1, Math.round((pogKg / availableKg) * 100)))
          : 100
        : 0;
    const status: EffectivenessMovementStatus =
      availableKg <= 0 && pogKg <= 0
        ? "empty"
        : movementPct >= 50
          ? "fast"
          : movementPct >= 1
            ? "slow"
            : "stagnant";

    const fastCount = filteredAndSortedRows.filter((r) => r.status === "fast").length;
    const slowCount = filteredAndSortedRows.filter((r) => r.status === "slow").length;
    const stagnantCount = filteredAndSortedRows.filter((r) => r.status === "stagnant").length;

    const totalVisits = filteredAndSortedRows.reduce((s, r) => s + (r.totalVisits || 0), 0);
    const visitedChannels =
      activeDimension === "channel"
        ? filteredAndSortedRows.filter((r) => r.isVisited).length
        : filteredAndSortedRows.reduce((s, r) => s + (r.visitedCount || 0), 0);
    const unvisitedChannels =
      activeDimension === "channel"
        ? filteredAndSortedRows.filter((r) => r.isVisited === false).length
        : filteredAndSortedRows.reduce((s, r) => s + (r.unvisitedCount || 0), 0);
    const totalChannels =
      activeDimension === "channel"
        ? count
        : filteredAndSortedRows.reduce((s, r) => s + (r.totalCount || 0), 0);
    const visitPct =
      totalChannels > 0 ? Math.round((visitedChannels / totalChannels) * 100) : 0;

    return {
      count,
      stockInKg,
      pogKg,
      availableKg,
      movementPct,
      status,
      fastCount,
      slowCount,
      stagnantCount,
      totalVisits,
      visitedChannels,
      unvisitedChannels,
      totalChannels,
      visitPct,
    };
  }, [filteredAndSortedRows, activeDimension]);

  const renderNoteText = (row: EffectivenessRow) => {
    const parts: string[] = [];

    if (activeDimension === "channel") {
      if (row.stagnantSubCount > 0) {
        parts.push(
          `${row.stagnantSubCount}/${row.subItemCount} ${row.stagnantSubLabel || "item mandek"}`,
        );
      } else if (row.subItemCount > 0) {
        parts.push(`${row.subItemCount} item bergerak`);
      } else {
        parts.push("Belum ada input stok");
      }
    } else if (activeDimension === "employee") {
      if (row.stagnantSubCount > 0) {
        parts.push(
          `${row.stagnantSubCount}/${row.subItemCount} channel mandek`,
        );
      } else if (row.subItemCount > 0) {
        parts.push(`${row.subItemCount} channel bergerak`);
      } else {
        parts.push("Belum ada transaksi");
      }
    } else {
      if (row.stagnantSubCount > 0) {
        parts.push(
          `${row.stagnantSubCount} dari ${row.subItemCount} channel belum jual`,
        );
      } else if (row.subItemCount > 0) {
        parts.push(`Semua ${row.subItemCount} channel bergerak`);
      }
      if (activeDimension === "area" && (row.totalCount || 0) > 0) {
        parts.push(`Kunjungan ${row.visitedCount || 0}/${row.totalCount} (${row.visitPct || 0}%)`);
      }
    }

    return parts.join(" · ") || "-";
  };

  return (
    <div className="bg-white p-4 sm:p-6 rounded-[24px] shadow-[0_12px_32px_rgba(21,75,226,0.04)] border border-[#e6e7f7] flex flex-col gap-5 mb-6">
      {/* Header + Dimension Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-[#f0effc]">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined size-8 rounded-xl bg-[#154be2]/10 text-[#154be2] text-[18px] inline-flex items-center justify-center shrink-0">
              speed
            </span>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-[#181a2c] tracking-tight">
                Efektivitas & Kecepatan Pergerakan Barang
              </h3>
              <p className="text-[11px] text-[#646987] mt-0.5 leading-snug">
                Cepat (≥50% terjual) · Lambat (1–49% terjual) · Tidak Bergerak
                (0% terjual) · Stok Tersedia = Idle Stock + Stock In
              </p>
            </div>
          </div>
        </div>

        {/* 4 Dimension Segmented Tabs */}
        <div
          role="tablist"
          aria-label="Dimensi Efektivitas"
          className="grid grid-cols-4 sm:inline-flex bg-[#f5f6fc] p-1 rounded-xl border border-[#e6e7f7] shrink-0"
        >
          {DIMENSION_OPTIONS.map((dim) => {
            const isActive = activeDimension === dim.key;
            return (
              <button
                key={dim.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectDimension(dim.key)}
                className={`px-2.5 sm:px-4 py-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer text-center whitespace-nowrap ${
                  isActive
                    ? "bg-white text-[#154be2] shadow-sm"
                    : "text-[#646987] hover:text-[#181a2c]"
                }`}
              >
                {dim.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4 Clickable Movement Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setStatusFilter("all");
            setVisitFilter("all");
            setShowAllRows(false);
          }}
          className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "all" && visitFilter === "all"
              ? "bg-[#f7f8ff] border-[#154be2]/40 ring-1 ring-[#154be2]/15"
              : "bg-[#fbfaff] border-[#e6e7f7] hover:border-[#cdd3f3]"
          }`}
        >
          <span className="block text-[10px] font-bold uppercase tracking-wider text-[#646987]">
            Total {activeDimMeta.label}
          </span>
          <div className="mt-1 flex items-baseline gap-2 flex-wrap">
            <span className="text-xl font-extrabold text-[#181a2c] tabular-nums">
              {activeSummary.totalCount}
            </span>
            <span className="text-[11px] font-semibold text-[#154be2] tabular-nums">
              {activeSummary.overallMovementPct}% rata-rata gerak
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter(statusFilter === "fast" ? "all" : "fast");
            setShowAllRows(false);
          }}
          className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "fast"
              ? "bg-emerald-50/70 border-emerald-400 ring-1 ring-emerald-200"
              : "bg-[#fbfaff] border-[#e6e7f7] hover:border-emerald-300"
          }`}
        >
          <span className="block text-[10px] font-bold uppercase tracking-wider text-emerald-700">
            Cepat Bergerak
          </span>
          <div className="mt-1 flex items-baseline gap-2 flex-wrap">
            <span className="text-xl font-extrabold text-emerald-700 tabular-nums">
              {activeSummary.fastCount}
            </span>
            <span className="text-[11px] font-medium text-[#646987]">
              ≥50% stok terjual
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter(statusFilter === "slow" ? "all" : "slow");
            setShowAllRows(false);
          }}
          className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "slow"
              ? "bg-amber-50/70 border-amber-400 ring-1 ring-amber-200"
              : "bg-[#fbfaff] border-[#e6e7f7] hover:border-amber-300"
          }`}
        >
          <span className="block text-[10px] font-bold uppercase tracking-wider text-amber-700">
            Bergerak Lambat
          </span>
          <div className="mt-1 flex items-baseline gap-2 flex-wrap">
            <span className="text-xl font-extrabold text-amber-700 tabular-nums">
              {activeSummary.slowCount}
            </span>
            <span className="text-[11px] font-medium text-[#646987]">
              1–49% terjual
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter(statusFilter === "stagnant" ? "all" : "stagnant");
            setShowAllRows(false);
          }}
          className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "stagnant"
              ? "bg-rose-50/70 border-rose-400 ring-1 ring-rose-200"
              : "bg-[#fbfaff] border-[#e6e7f7] hover:border-rose-300"
          }`}
        >
          <span className="block text-[10px] font-bold uppercase tracking-wider text-rose-700">
            Tidak Bergerak (0 POG)
          </span>
          <div className="mt-1 flex items-baseline gap-2 flex-wrap">
            <span className="text-xl font-extrabold text-rose-700 tabular-nums">
              {activeSummary.stagnantCount}
            </span>
            <span className="text-[11px] font-medium text-rose-600 tabular-nums">
              {activeSummary.stagnantCount > 0
                ? `Tertahan ${formatOverviewWithUnit(activeSummary.stagnantStockKg, overviewUseMt)}`
                : "Semua bergerak"}
            </span>
          </div>
        </button>
      </div>

      {/* Visit & Stock In Summary Strip for Employee & Channel */}
      {showVisitMetrics && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-2xl border border-[#e6e7f7] bg-[#fbfaff]">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#646987]">
              Total Stock In
            </span>
            <div className="mt-1 flex items-baseline gap-2 flex-wrap">
              <span className="text-lg font-extrabold text-emerald-700 tabular-nums">
                {formatOverviewWithUnit(
                  activeSummary.totalStockInKg,
                  overviewUseMt,
                )}
              </span>
              <span className="text-[11px] text-[#646987]">
                Total barang masuk
              </span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl border border-[#e6e7f7] bg-[#fbfaff]">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#646987]">
              Total Kunjungan
            </span>
            <div className="mt-1 flex items-baseline gap-2 flex-wrap">
              <span className="text-lg font-extrabold text-[#154be2] tabular-nums">
                {activeSummary.totalVisits}x
              </span>
              <span className="text-[11px] text-[#646987] tabular-nums">
                {activeSummary.visitedChannelsCount}/
                {activeSummary.totalAssignedChannelsCount} channel dikunjungi
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setVisitFilter(
                visitFilter === "unvisited" ? "all" : "unvisited",
              );
              setShowAllRows(false);
            }}
            className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
              visitFilter === "unvisited"
                ? "bg-amber-50/80 border-amber-400 ring-1 ring-amber-200"
                : "bg-[#fbfaff] border-[#e6e7f7] hover:border-amber-300"
            }`}
          >
            <span className="block text-[10px] font-bold uppercase tracking-wider text-amber-800">
              Channel Belum Dikunjungi
            </span>
            <div className="mt-1 flex items-baseline gap-2 flex-wrap">
              <span
                className={`text-lg font-extrabold tabular-nums ${
                  activeSummary.unvisitedChannelsCount > 0
                    ? "text-rose-600"
                    : "text-emerald-700"
                }`}
              >
                {activeSummary.unvisitedChannelsCount} channel
              </span>
              <span className="text-[11px] text-[#646987]">
                {activeSummary.unvisitedChannelsCount > 0
                  ? visitFilter === "unvisited"
                    ? "Filter aktif · klik untuk reset"
                    : "Klik untuk lihat daftar"
                  : "Semua sudah dikunjungi"}
              </span>
            </div>
          </button>
        </div>
      )}

      {/* Controls Bar: Search & Sort */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-[#8E94B7] pointer-events-none">
            search
          </span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setShowAllRows(false);
            }}
            placeholder={`Cari ${activeDimMeta.label.toLowerCase()} atau keterangan...`}
            className="w-full h-10 pl-9 pr-9 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-semibold text-[#181a2c] placeholder:text-[#8E94B7] focus:outline-none focus:ring-2 focus:ring-[#154be2]/20 focus:border-[#154be2]"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Hapus pencarian"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E94B7] hover:text-[#181a2c] cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">
                close
              </span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10.5px] font-bold text-[#646987] uppercase tracking-wider">
            Urutkan:
          </span>
          <div className="inline-flex bg-[#f5f6fc] p-0.5 rounded-xl border border-[#e6e7f7]">
            <button
              type="button"
              onClick={() => setSortMode("attention")}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                sortMode === "attention"
                  ? "bg-white text-[#154be2] shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              Perlu Perhatian
            </button>
            <button
              type="button"
              onClick={() => setSortMode("fastest")}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                sortMode === "fastest"
                  ? "bg-white text-[#154be2] shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              Paling Cepat
            </button>
            <button
              type="button"
              onClick={() => setSortMode("stock")}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                sortMode === "stock"
                  ? "bg-white text-[#154be2] shadow-sm"
                  : "text-[#646987] hover:text-[#181a2c]"
              }`}
            >
              Stok Terbesar
            </button>
          </div>

          {(statusFilter !== "all" ||
            visitFilter !== "all" ||
            searchQuery.trim() !== "") && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("all");
                setVisitFilter("all");
                setSearchQuery("");
                setShowAllRows(false);
              }}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Empty State */}
      {visibleRows.length === 0 ? (
        <div className="py-10 px-4 text-center rounded-2xl border border-dashed border-[#e2e8f0] bg-[#fbfaff]">
          <span className="material-symbols-outlined text-[32px] text-[#8E94B7]/60">
            inventory_2
          </span>
          <p className="text-xs font-bold text-[#181a2c] mt-2">
            Tidak ada data {activeDimMeta.label.toLowerCase()} yang sesuai
            filter
          </p>
          <p className="text-[11px] text-[#646987] mt-1">
            Coba ubah filter status di atas atau hapus kata kunci pencarian.
          </p>
        </div>
      ) : (
        <>
          {/* Mobile View: Easy-to-read Cards */}
          <div className="flex flex-col gap-3 md:hidden">
            {(() => {
              const totalMeta = STATUS_META[filteredTotals.status];
              return (
                <div className="rounded-2xl border-2 border-[#154be2]/25 bg-[#eef2ff]/60 p-3.5 flex flex-col gap-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#154be2] uppercase tracking-wider">
                        Total {activeDimMeta.label} ({filteredTotals.count})
                      </p>
                      <p className="text-[10.5px] text-[#434655] font-semibold mt-0.5">
                        {filteredTotals.fastCount} Cepat · {filteredTotals.slowCount} Lambat · {filteredTotals.stagnantCount} Tidak Bergerak
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${totalMeta.badgeClass}`}
                    >
                      {totalMeta.shortLabel}
                    </span>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[10.5px] mb-1">
                      <span className="font-semibold text-[#434655]">
                        Rata-rata Kecepatan Gerak
                      </span>
                      <span className={`font-extrabold tabular-nums ${totalMeta.textClass}`}>
                        {filteredTotals.movementPct}% terjual
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${totalMeta.barClass}`}
                        style={{
                          width: `${
                            filteredTotals.status === "stagnant"
                              ? 4
                              : Math.min(100, Math.max(0, filteredTotals.movementPct))
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#dce2ff] text-center">
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-[#646987]">
                        Stock In
                      </span>
                      <span className="text-[11px] font-extrabold text-emerald-700 tabular-nums">
                        {formatOverviewWithUnit(filteredTotals.stockInKg, overviewUseMt)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-[#646987]">
                        Terjual (POG)
                      </span>
                      <span className="text-[11px] font-extrabold text-[#154be2] tabular-nums">
                        {formatOverviewWithUnit(filteredTotals.pogKg, overviewUseMt)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-[#646987]">
                        Stok Tersedia
                      </span>
                      <span className="text-[11px] font-extrabold text-[#181a2c] tabular-nums">
                        {formatOverviewWithUnit(filteredTotals.availableKg, overviewUseMt)}
                      </span>
                    </div>
                  </div>

                  {showVisitMetrics && (
                    <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[#dce2ff]">
                      <span className="text-[#434655] font-semibold">
                        Total Kunjungan:{" "}
                        <strong className="text-[#154be2] tabular-nums">
                          {filteredTotals.totalVisits}x
                        </strong>{" "}
                        <span className="tabular-nums">
                          ({filteredTotals.visitedChannels}/{filteredTotals.totalChannels})
                        </span>
                      </span>
                      <span
                        className={`font-bold tabular-nums ${
                          filteredTotals.unvisitedChannels > 0
                            ? "text-rose-600"
                            : "text-emerald-700"
                        }`}
                      >
                        {filteredTotals.unvisitedChannels} blm dikunjungi
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}
            {visibleRows.map((row, idx) => {
              const meta = STATUS_META[row.status];
              return (
                <div
                  key={row.id}
                  className="rounded-2xl border border-[#e6e7f7] bg-[#fbfaff] p-3.5 flex flex-col gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#181a2c] leading-snug truncate">
                        {idx + 1}. {row.name}
                      </p>
                      <p className="text-[10.5px] text-[#646987] mt-0.5 truncate">
                        {row.subtitle}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${meta.badgeClass}`}
                    >
                      {meta.shortLabel}
                    </span>
                  </div>

                  {/* Speed Progress Bar */}
                  <div>
                    <div className="flex items-center justify-between text-[10.5px] mb-1">
                      <span className="font-semibold text-[#646987]">
                        Kecepatan Gerak
                      </span>
                      <span
                        className={`font-bold tabular-nums ${meta.textClass}`}
                      >
                        {row.movementPct}% terjual
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#e6e7f7] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${meta.barClass}`}
                        style={{
                          width: `${
                            row.status === "stagnant"
                              ? 4
                              : Math.min(100, Math.max(0, row.movementPct))
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* 3 Inventory Numbers */}
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#ecebf9] text-center">
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-[#8E94B7]">
                        Stock In
                      </span>
                      <span className="text-[11px] font-bold text-emerald-700 tabular-nums">
                        {formatOverviewWithUnit(row.stockInKg, overviewUseMt)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-[#8E94B7]">
                        Terjual (POG)
                      </span>
                      <span className="text-[11px] font-bold text-[#154be2] tabular-nums">
                        {formatOverviewWithUnit(row.pogKg, overviewUseMt)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-[#8E94B7]">
                        Stok Tersedia
                      </span>
                      <span className="text-[11px] font-bold text-[#181a2c] tabular-nums">
                        {formatOverviewWithUnit(row.availableKg, overviewUseMt)}
                      </span>
                    </div>
                  </div>

                  {/* Visit Summary for Channel & Employee */}
                  {activeDimension === "channel" && (
                    <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[#ecebf9]/80">
                      <span className="text-[#646987] font-semibold">
                        Total Kunjungan:{" "}
                        <strong className="text-[#154be2] tabular-nums">
                          {row.totalVisits || 0}x
                        </strong>
                      </span>
                      <span
                        className={`font-bold ${
                          row.isVisited ? "text-emerald-700" : "text-rose-600"
                        }`}
                      >
                        {row.isVisited
                          ? "Sudah dikunjungi"
                          : "Belum dikunjungi"}
                      </span>
                    </div>
                  )}

                  {activeDimension === "employee" && (
                    <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[#ecebf9]/80">
                      <span className="text-[#646987] font-semibold">
                        Kunjungan:{" "}
                        <strong className="text-[#154be2] tabular-nums">
                          {row.totalVisits || 0}x
                        </strong>{" "}
                        <span className="tabular-nums">
                          ({row.visitedCount || 0}/{row.totalCount || 0} kios)
                        </span>
                      </span>
                      <span
                        className={`font-bold tabular-nums ${
                          (row.unvisitedCount || 0) > 0
                            ? "text-rose-600"
                            : "text-emerald-700"
                        }`}
                      >
                        {row.unvisitedCount || 0} blm dikunjungi
                      </span>
                    </div>
                  )}

                  <p className="text-[10.5px] text-[#646987] pt-1 border-t border-[#ecebf9]/70">
                    {renderNoteText(row)}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Desktop View: Crisp Scannable Table */}
          <div className="hidden md:block border border-[#e6e7f7] rounded-2xl overflow-clip bg-white">
            <StickyHorizontalScroll>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f7f8ff] border-b border-[#e8e8fa] text-[10px] uppercase tracking-wider text-[#646987]">
                    <th className="py-3 pl-4 pr-2 font-bold w-10">#</th>
                    <th className="py-3 px-3 font-bold">
                      {activeDimMeta.singular}
                    </th>
                    <th className="py-3 px-3 font-bold">Status</th>
                    <th className="py-3 px-3 font-bold w-40">
                      Kecepatan (% Terjual)
                    </th>
                    <th className="py-3 px-3 font-bold text-right">Stock In</th>
                    <th className="py-3 px-3 font-bold text-right">
                      Terjual (POG)
                    </th>
                    <th
                      className="py-3 px-3 font-bold text-right"
                      title="Stok Tersedia = Idle Stock + Stock In"
                    >
                      Stok Tersedia
                    </th>
                    {activeDimension === "channel" && (
                      <th className="py-3 px-3 font-bold text-right">
                        Total Kunjungan
                      </th>
                    )}
                    {activeDimension === "employee" && (
                      <>
                        <th className="py-3 px-3 font-bold text-right">
                          Total Kunjungan
                        </th>
                        <th className="py-3 px-3 font-bold text-right">
                          Blm Dikunjungi
                        </th>
                      </>
                    )}
                    <th className="py-3 pl-3 pr-4 font-bold">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eff0fc]">
                  {/* Total Summary Row (Pinned at Top) */}
                  {(() => {
                    const totalMeta = STATUS_META[filteredTotals.status];
                    return (
                      <tr className="bg-[#eef2ff]/75 border-b-2 border-[#154be2]/20">
                        <td className="py-3 pl-4 pr-2 text-[#154be2] font-extrabold">
                          Σ
                        </td>
                        <td className="py-3 px-3 min-w-[190px] max-w-[260px]">
                          <p className="font-extrabold text-[#154be2] uppercase tracking-wide text-[11px]">
                            Total {activeDimMeta.label}
                          </p>
                          <p className="text-[10.5px] font-semibold text-[#434655] mt-0.5 tabular-nums">
                            {filteredTotals.count} {activeDimMeta.label.toLowerCase()}
                          </p>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-lg text-[10.5px] font-bold ${totalMeta.badgeClass}`}
                          >
                            {totalMeta.label}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2.5">
                            <div className="flex-1 h-2 rounded-full bg-white overflow-hidden min-w-[68px]">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${totalMeta.barClass}`}
                                style={{
                                  width: `${
                                    filteredTotals.status === "stagnant"
                                      ? 4
                                      : Math.min(
                                          100,
                                          Math.max(0, filteredTotals.movementPct),
                                        )
                                  }%`,
                                }}
                              />
                            </div>
                            <span
                              className={`text-xs font-extrabold tabular-nums w-10 text-right ${totalMeta.textClass}`}
                            >
                              {filteredTotals.movementPct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-extrabold text-emerald-700 tabular-nums whitespace-nowrap">
                          {formatOverviewWithUnit(
                            filteredTotals.stockInKg,
                            overviewUseMt,
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-extrabold text-[#154be2] tabular-nums whitespace-nowrap">
                          {formatOverviewWithUnit(
                            filteredTotals.pogKg,
                            overviewUseMt,
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-extrabold text-[#181a2c] tabular-nums whitespace-nowrap">
                          {formatOverviewWithUnit(
                            filteredTotals.availableKg,
                            overviewUseMt,
                          )}
                        </td>
                        {activeDimension === "channel" && (
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                            <span className="font-extrabold text-[#154be2]">
                              {filteredTotals.totalVisits}x kunjungan
                            </span>
                            <span className="block text-[10px] font-semibold text-[#434655]">
                              {filteredTotals.visitedChannels}/{filteredTotals.totalChannels} dikunjungi ·{" "}
                              <span
                                className={
                                  filteredTotals.unvisitedChannels > 0
                                    ? "text-rose-600 font-bold"
                                    : "text-emerald-700 font-bold"
                                }
                              >
                                {filteredTotals.unvisitedChannels} blm
                              </span>
                            </span>
                          </td>
                        )}
                        {activeDimension === "employee" && (
                          <>
                            <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                              <span className="font-extrabold text-[#154be2]">
                                {filteredTotals.totalVisits}x
                              </span>
                              <span className="block text-[10px] font-semibold text-[#434655]">
                                {filteredTotals.visitedChannels}/{filteredTotals.totalChannels} channel
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                              <span
                                className={`font-extrabold ${
                                  filteredTotals.unvisitedChannels > 0
                                    ? "text-rose-600"
                                    : "text-emerald-700"
                                }`}
                              >
                                {filteredTotals.unvisitedChannels} channel
                              </span>
                              {filteredTotals.totalChannels > 0 && (
                                <span className="block text-[10px] font-semibold text-[#434655]">
                                  {filteredTotals.visitPct}% dikunjungi
                                </span>
                              )}
                            </td>
                          </>
                        )}
                        <td className="py-3 pl-3 pr-4 text-[11px] font-semibold text-[#434655] min-w-[160px] tabular-nums">
                          {filteredTotals.fastCount} cepat · {filteredTotals.slowCount} lambat ·{" "}
                          {filteredTotals.stagnantCount} tidak bergerak
                        </td>
                      </tr>
                    );
                  })()}
                  {visibleRows.map((row, idx) => {
                    const meta = STATUS_META[row.status];
                    return (
                      <tr
                        key={row.id}
                        className="hover:bg-[#fafbff] transition-colors"
                      >
                        <td className="py-3 pl-4 pr-2 text-[#8E94B7] font-bold tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-3 min-w-[190px] max-w-[260px]">
                          <p
                            className="font-bold text-[#181a2c] truncate"
                            title={row.name}
                          >
                            {row.name}
                          </p>
                          <p
                            className="text-[10.5px] text-[#646987] truncate mt-0.5"
                            title={row.subtitle}
                          >
                            {row.subtitle}
                          </p>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-lg text-[10.5px] font-bold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2.5">
                            <div className="flex-1 h-2 rounded-full bg-[#eef0fb] overflow-hidden min-w-[68px]">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${meta.barClass}`}
                                style={{
                                  width: `${
                                    row.status === "stagnant"
                                      ? 4
                                      : Math.min(
                                          100,
                                          Math.max(0, row.movementPct),
                                        )
                                  }%`,
                                }}
                              />
                            </div>
                            <span
                              className={`text-xs font-extrabold tabular-nums w-10 text-right ${meta.textClass}`}
                            >
                              {row.movementPct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                          {formatOverviewWithUnit(row.stockInKg, overviewUseMt)}
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-[#154be2] tabular-nums whitespace-nowrap">
                          {formatOverviewWithUnit(row.pogKg, overviewUseMt)}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-[#181a2c] tabular-nums whitespace-nowrap">
                          {formatOverviewWithUnit(
                            row.availableKg,
                            overviewUseMt,
                          )}
                        </td>
                        {activeDimension === "channel" && (
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                            {row.isVisited ? (
                              <>
                                <span className="font-bold text-[#154be2]">
                                  {row.totalVisits || 1}x kunjungan
                                </span>
                                <span className="block text-[10px] text-emerald-700 font-semibold">
                                  Sudah dikunjungi
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="font-bold text-rose-600">
                                  0x
                                </span>
                                <span className="block text-[10px] text-rose-600 font-semibold">
                                  Belum dikunjungi
                                </span>
                              </>
                            )}
                          </td>
                        )}
                        {activeDimension === "employee" && (
                          <>
                            <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                              <span className="font-bold text-[#154be2]">
                                {row.totalVisits || 0}x
                              </span>
                              <span className="block text-[10px] text-[#646987]">
                                {row.visitedCount || 0}/{row.totalCount || 0}{" "}
                                channel
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                              <span
                                className={`font-bold ${
                                  (row.unvisitedCount || 0) > 0
                                    ? "text-rose-600"
                                    : "text-emerald-700"
                                }`}
                              >
                                {row.unvisitedCount || 0} channel
                              </span>
                              {(row.totalCount || 0) > 0 && (
                                <span className="block text-[10px] text-[#646987]">
                                  {row.visitPct || 0}% dikunjungi
                                </span>
                              )}
                            </td>
                          </>
                        )}
                        <td className="py-3 pl-3 pr-4 text-[11px] text-[#646987] min-w-[160px]">
                          {renderNoteText(row)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </StickyHorizontalScroll>
          </div>

          {/* Expand / Collapse Footer */}
          {filteredAndSortedRows.length > 10 && (
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-[#646987] tabular-nums">
                Menampilkan {visibleRows.length} dari{" "}
                {filteredAndSortedRows.length}{" "}
                {activeDimMeta.label.toLowerCase()}
              </span>
              <button
                type="button"
                onClick={() => setShowAllRows(!showAllRows)}
                className="px-3.5 py-1.5 rounded-xl bg-[#f5f6fc] hover:bg-[#ebeeff] text-[#154be2] text-xs font-bold transition-colors cursor-pointer"
              >
                {showAllRows
                  ? "Tampilkan Ringkas (10)"
                  : `Lihat Semua (${filteredAndSortedRows.length})`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
