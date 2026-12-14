import React, { useMemo, useRef, useState } from "react";
import {
  ALL_CLUSTER_KEYS,
  CLUSTER_CONFIG,
  CROP_OPTIONS,
  resolveMonthIdxFromFilter,
} from "../../utils/constants";
import { formatOverviewWithUnit } from "../../utils/formatters";
import { StickyHorizontalScroll } from "../common/StickyHorizontalScroll";
import {
  EffectivenessPanel,
  type EffectivenessAnalytics,
  type EffectivenessDimensionKey,
} from "./EffectivenessPanel";

interface DirectorSummaryTabProps {
  filterBelowMonth: string;
  setFilterBelowMonth: (v: string) => void;
  filterBelowChannel: string;
  setFilterBelowChannel: (v: string) => void;
  filterBelowMaterial: string;
  setFilterBelowMaterial: (v: string) => void;
  filterBelowTeam: string;
  setFilterBelowTeam: (v: string) => void;
  filterBelowArea: string;
  setFilterBelowArea: (v: string) => void;
  filterBelowCrop: string;
  setFilterBelowCrop: (v: string) => void;
  filterOptions: {
    months: string[];
    channels: string[];
    materials: string[];
    teams: string[];
    areas: string[];
    distributors: string[];
  };
  overviewStats: {
    totalKiosks: number;
    totalOpeningStock: number;
    totalSellIn: number;
    totalSellOut: number;
    totalCurrentStock: number;
    totalIdleStock: number;
    totalPog: number;
    categoryChartData: Array<{ name: string; value: number }>;
  };
  overviewUseMt: boolean;
  effectivenessData: EffectivenessAnalytics;
  totalSummary: Record<string, number>;
  overviewHistoryData: Array<{
    monthKey: string;
    monthLabel: string;
    opening: number;
    ending: number;
    stockIn: number;
    idle: number;
    pog: number;
    activePartners?: number;
    visitedPartners?: number;
    visitPct?: number;
  }>;
  weeklyProgressReport?: {
    monthKey: string;
    monthLabel: string;
    totalKiosks: number;
    hasWeeklyData: boolean;
    hasCommitmentData: boolean;
    totalActual: number;
    totalCommitment: number;
    totalAchievementPct: number;
  };
}

type AttentionMode = "stagnant_channel" | "unvisited_channel" | "employee";
type TopMode = "channel" | "employee" | "hybrid";

export default function DirectorSummaryTab({
  filterBelowMonth,
  setFilterBelowMonth,
  filterBelowChannel,
  setFilterBelowChannel,
  filterBelowMaterial,
  setFilterBelowMaterial,
  filterBelowTeam,
  setFilterBelowTeam,
  filterBelowArea,
  setFilterBelowArea,
  filterBelowCrop,
  setFilterBelowCrop,
  filterOptions,
  overviewStats,
  overviewUseMt,
  effectivenessData,
  totalSummary,
  overviewHistoryData,
  weeklyProgressReport,
}: DirectorSummaryTabProps) {
  const [attentionMode, setAttentionMode] =
    useState<AttentionMode>("stagnant_channel");
  const [topMode, setTopMode] = useState<TopMode>("channel");
  const [jumpRequest, setJumpRequest] = useState<{
    dimension: EffectivenessDimensionKey;
    statusFilter?: "all" | "stagnant" | "slow" | "fast";
    visitFilter?: "all" | "unvisited";
    nonce: number;
  } | null>(null);

  const explorerRef = useRef<HTMLDivElement | null>(null);

  const triggerJump = (
    dimension: EffectivenessDimensionKey,
    statusFilter: "all" | "stagnant" | "slow" | "fast" = "all",
    visitFilter: "all" | "unvisited" = "all",
  ) => {
    setJumpRequest({
      dimension,
      statusFilter,
      visitFilter,
      nonce: Date.now(),
    });
    explorerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const hasActiveFilters =
    filterBelowMonth !== "All" ||
    filterBelowChannel !== "All" ||
    filterBelowMaterial !== "All" ||
    filterBelowTeam !== "All" ||
    filterBelowArea !== "All" ||
    filterBelowCrop !== "All";

  const resetAllFilters = () => {
    setFilterBelowMonth("All");
    setFilterBelowChannel("All");
    setFilterBelowMaterial("All");
    setFilterBelowTeam("All");
    setFilterBelowArea("All");
    setFilterBelowCrop("All");
  };

  const totalAvailableKg =
    Math.max(0, overviewStats.totalIdleStock) +
    Math.max(0, overviewStats.totalSellIn);
  const overallMovementPct =
    overviewStats.totalPog > 0
      ? totalAvailableKg > 0
        ? Math.min(
            100,
            Math.max(
              1,
              Math.round((overviewStats.totalPog / totalAvailableKg) * 100),
            ),
          )
        : 100
      : 0;

  const channelSummary = effectivenessData.channel;
  const overallVisitPct =
    channelSummary.totalAssignedChannelsCount > 0
      ? Math.round(
          (channelSummary.visitedChannelsCount /
            channelSummary.totalAssignedChannelsCount) *
            100,
        )
      : 0;

  // Aging summary from totalSummary
  const agingStats = useMemo(() => {
    const items = ALL_CLUSTER_KEYS.map((key) => {
      const cfg = CLUSTER_CONFIG.find((c) => c.key === key);
      const valueKg = Number(totalSummary[key] || 0);
      return {
        key,
        label:
          key === "Uncategorized" ? "Lainnya" : `${cfg?.label || key} bln`,
        valueKg,
      };
    }).filter((item) => item.valueKg > 0 || item.key !== "Uncategorized");

    const totalAgingKg = items.reduce((acc, item) => acc + item.valueKg, 0);
    const oldStockKg =
      Number(totalSummary["6-9"] || 0) +
      Number(totalSummary["9-12"] || 0) +
      Number(totalSummary[">12"] || 0);
    const oldStockPct =
      totalAgingKg > 0 ? Math.round((oldStockKg / totalAgingKg) * 100) : 0;

    return { items, totalAgingKg, oldStockKg, oldStockPct };
  }, [totalSummary]);

  // Top 5 needing attention
  const attentionRows = useMemo(() => {
    if (attentionMode === "stagnant_channel") {
      return [...effectivenessData.channel.rows]
        .filter((r) => r.status === "stagnant" || r.status === "slow")
        .sort((a, b) => {
          if (a.status !== b.status) return a.status === "stagnant" ? -1 : 1;
          return b.availableKg - a.availableKg;
        })
        .slice(0, 5);
    }
    if (attentionMode === "unvisited_channel") {
      return [...effectivenessData.channel.rows]
        .filter((r) => r.isVisited === false)
        .sort((a, b) => b.availableKg - a.availableKg)
        .slice(0, 5);
    }
    return [...effectivenessData.employee.rows]
      .filter((r) => (r.unvisitedCount || 0) > 0 || r.status === "stagnant" || r.status === "slow")
      .sort((a, b) => {
        const unvDiff = (b.unvisitedCount || 0) - (a.unvisitedCount || 0);
        if (unvDiff !== 0) return unvDiff;
        return a.movementPct - b.movementPct;
      })
      .slice(0, 5);
  }, [attentionMode, effectivenessData]);

  // Top 5 best performers
  const topPerformerRows = useMemo(() => {
    const source =
      topMode === "channel"
        ? effectivenessData.channel.rows
        : topMode === "employee"
          ? effectivenessData.employee.rows
          : effectivenessData.hybrid.rows;
    return [...source]
      .filter((r) => r.pogKg > 0 || r.availableKg > 0)
      .sort((a, b) => {
        if (b.pogKg !== a.pogKg) return b.pogKg - a.pogKg;
        return b.movementPct - a.movementPct;
      })
      .slice(0, 5);
  }, [topMode, effectivenessData]);

  const monthIdxToLabel: Record<number, string> = {
    3: "Apr 26",
    4: "Mei 26",
    5: "Jun 26",
    6: "Jul 26",
    7: "Ags 26",
    8: "Sep 26",
    9: "Okt 26",
    10: "Nov 26",
    11: "Des 26",
    0: "Jan 27",
    1: "Feb 27",
    2: "Mar 27",
  };
  const selectedMonthIdx = resolveMonthIdxFromFilter(filterBelowMonth);
  const highlightedMonthLabel =
    selectedMonthIdx !== -1 ? monthIdxToLabel[selectedMonthIdx] || null : null;

  const dimensionHealthCards: Array<{
    key: EffectivenessDimensionKey;
    label: string;
    unitLabel: string;
  }> = [
    { key: "channel", label: "Channel (Kios & Distributor)", unitLabel: "channel" },
    { key: "employee", label: "Employee (Tim Sales)", unitLabel: "PIC" },
    { key: "hybrid", label: "Hybrid (Produk)", unitLabel: "hybrid" },
    { key: "area", label: "Wilayah (Area)", unitLabel: "wilayah" },
  ];

  return (
    <div className="animate-in fade-in slide-in-from-right-4 duration-300 flex flex-col gap-6 pb-8">
      {/* Header & Inline Filters */}
      <div className="bg-white p-4 sm:p-6 rounded-[24px] border border-[#e6e7f7] shadow-[0_10px_28px_rgba(21,75,226,0.04)] flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined size-8 rounded-xl bg-[#154be2]/10 text-[#154be2] text-[18px] inline-flex items-center justify-center shrink-0">
                workspace_premium
              </span>
              <h1 className="text-lg sm:text-xl font-bold text-[#181a2c] tracking-tight">
                Ringkasan <span className="text-[#154be2]">Direktur</span>
              </h1>
            </div>
            <p className="text-xs text-[#646987] mt-1">
              Gambaran menyeluruh stok, penjualan, kecepatan gerak barang,
              kunjungan tim, dan umur stok dalam satu halaman sederhana.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="text-[11px] font-bold text-[#646987] bg-[#f5f6fc] border border-[#e6e7f7] rounded-xl px-3 py-1.5">
              Satuan: {overviewUseMt ? "MT" : "Kg"}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer transition-colors"
              >
                Reset Filter
              </button>
            )}
          </div>
        </div>

        {/* Always-Visible Filter Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-3 border-t border-[#f0effc]">
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#646987]">
              Bulan
            </label>
            <select
              value={filterBelowMonth}
              onChange={(e) => setFilterBelowMonth(e.target.value)}
              className="h-9 px-2.5 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-bold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua Bulan</option>
              {filterOptions.months.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#646987]">
              Wilayah
            </label>
            <select
              value={filterBelowArea}
              onChange={(e) => setFilterBelowArea(e.target.value)}
              className="h-9 px-2.5 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-bold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua Wilayah</option>
              {filterOptions.areas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#646987]">
              Channel
            </label>
            <select
              value={filterBelowChannel}
              onChange={(e) => setFilterBelowChannel(e.target.value)}
              className="h-9 px-2.5 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-bold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua Channel</option>
              {filterOptions.channels.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#646987]">
              Hybrid
            </label>
            <select
              value={filterBelowMaterial}
              onChange={(e) => setFilterBelowMaterial(e.target.value)}
              className="h-9 px-2.5 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-bold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua Hybrid</option>
              {filterOptions.materials.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#646987]">
              Tim (PIC)
            </label>
            <select
              value={filterBelowTeam}
              onChange={(e) => setFilterBelowTeam(e.target.value)}
              className="h-9 px-2.5 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-bold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua PIC</option>
              {filterOptions.teams.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#646987]">
              Komoditas
            </label>
            <select
              value={filterBelowCrop}
              onChange={(e) => setFilterBelowCrop(e.target.value)}
              className="h-9 px-2.5 rounded-xl bg-[#fbfaff] border border-[#e2e8f0] text-xs font-bold text-[#181a2c] focus:outline-none focus:border-[#154be2] cursor-pointer"
            >
              <option value="All">Semua Crop</option>
              {CROP_OPTIONS.map((crop) => (
                <option key={crop} value={crop}>
                  {crop}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 1. 5 Key Executive Numbers */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-[#e6e7f7] flex flex-col justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#646987]">
            Stok Tersedia
          </span>
          <span className="text-2xl font-extrabold text-[#181a2c] tabular-nums">
            {formatOverviewWithUnit(totalAvailableKg, overviewUseMt)}
          </span>
          <span className="text-[11px] text-[#646987] tabular-nums">
            Idle:{" "}
            {formatOverviewWithUnit(
              Math.max(0, overviewStats.totalIdleStock),
              overviewUseMt,
            )}{" "}
            · Masuk:{" "}
            {formatOverviewWithUnit(overviewStats.totalSellIn, overviewUseMt)}
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#e6e7f7] flex flex-col justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#154be2]">
            Total Terjual (POG)
          </span>
          <span className="text-2xl font-extrabold text-[#154be2] tabular-nums">
            {formatOverviewWithUnit(overviewStats.totalPog, overviewUseMt)}
          </span>
          <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
            Kecepatan gerak: {overallMovementPct}% terjual
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#e6e7f7] flex flex-col justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#646987]">
            Stok Akhir (Ending)
          </span>
          <span className="text-2xl font-extrabold text-[#181a2c] tabular-nums">
            {formatOverviewWithUnit(
              overviewStats.totalCurrentStock,
              overviewUseMt,
            )}
          </span>
          <span className="text-[11px] text-[#646987] tabular-nums">
            Opening:{" "}
            {formatOverviewWithUnit(
              overviewStats.totalOpeningStock,
              overviewUseMt,
            )}
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#e6e7f7] flex flex-col justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#646987]">
            Kunjungan Channel
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-[#181a2c] tabular-nums">
              {overallVisitPct}%
            </span>
            <span className="text-xs font-bold text-[#154be2] tabular-nums">
              ({channelSummary.visitedChannelsCount}/
              {channelSummary.totalAssignedChannelsCount})
            </span>
          </div>
          <span className="text-[11px] text-[#646987] tabular-nums">
            {channelSummary.totalVisits}x kunjungan ·{" "}
            <span
              className={
                channelSummary.unvisitedChannelsCount > 0
                  ? "text-rose-600 font-semibold"
                  : "text-emerald-700 font-semibold"
              }
            >
              {channelSummary.unvisitedChannelsCount} blm dikunjungi
            </span>
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#e6e7f7] flex flex-col justify-between gap-2 sm:col-span-2 lg:col-span-1">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#646987]">
            Target Mingguan
          </span>
          {weeklyProgressReport ? (
            <>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-2xl font-extrabold tabular-nums ${
                    weeklyProgressReport.totalAchievementPct >= 100
                      ? "text-emerald-700"
                      : weeklyProgressReport.totalCommitment > 0
                        ? "text-[#154be2]"
                        : "text-slate-500"
                  }`}
                >
                  {weeklyProgressReport.totalCommitment > 0
                    ? `${weeklyProgressReport.totalAchievementPct}%`
                    : "-"}
                </span>
                <span className="text-[11px] font-semibold text-[#646987]">
                  {weeklyProgressReport.monthLabel}
                </span>
              </div>
              <span className="text-[11px] text-[#646987] tabular-nums">
                Actual{" "}
                {formatOverviewWithUnit(
                  weeklyProgressReport.totalActual,
                  overviewUseMt,
                )}{" "}
                / Target{" "}
                {formatOverviewWithUnit(
                  weeklyProgressReport.totalCommitment,
                  overviewUseMt,
                )}
              </span>
            </>
          ) : (
            <span className="text-xs text-[#646987]">Belum ada target</span>
          )}
        </div>
      </div>

      {/* 2. Movement Health Across All 4 Dimensions + Aging & Outlet */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Health across Channel, Employee, Hybrid, Area */}
        <div className="lg:col-span-7 bg-white p-5 rounded-[24px] border border-[#e6e7f7] flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#f0effc]">
            <div>
              <h2 className="text-sm font-bold text-[#181a2c]">
                Kesehatan Pergerakan per Dimensi
              </h2>
              <p className="text-[11px] text-[#646987] mt-0.5">
                Klik baris mana saja untuk melihat rincian lengkapnya di bawah
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {dimensionHealthCards.map(({ key, label, unitLabel }) => {
              const s = effectivenessData[key];
              const activeBase = Math.max(
                1,
                s.fastCount + s.slowCount + s.stagnantCount,
              );
              const fastPct = Math.round((s.fastCount / activeBase) * 100);
              const slowPct = Math.round((s.slowCount / activeBase) * 100);
              const stagPct = Math.max(0, 100 - fastPct - slowPct);

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => triggerJump(key, "all", "all")}
                  className="text-left p-3.5 rounded-2xl border border-[#e6e7f7] bg-[#fbfaff] hover:border-[#154be2]/40 hover:bg-[#f7f8ff] transition-all cursor-pointer flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className="text-xs font-bold text-[#181a2c] truncate">
                        {label}
                      </span>
                      <span className="text-[11px] font-semibold text-[#646987] tabular-nums shrink-0">
                        {s.totalCount} {unitLabel}
                      </span>
                    </div>
                    <span className="text-xs font-extrabold text-[#154be2] tabular-nums shrink-0">
                      {s.overallMovementPct}% rata-rata gerak
                    </span>
                  </div>

                  {/* Proportional bar */}
                  <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden flex">
                    {s.fastCount > 0 && (
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${fastPct}%` }}
                      />
                    )}
                    {s.slowCount > 0 && (
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${slowPct}%` }}
                      />
                    )}
                    {s.stagnantCount > 0 && (
                      <div
                        className="h-full bg-rose-500"
                        style={{ width: `${stagPct}%` }}
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                    <span className="text-[#434655]">
                      <strong className="text-emerald-700">
                        {s.fastCount} Cepat
                      </strong>{" "}
                      ·{" "}
                      <strong className="text-amber-700">
                        {s.slowCount} Lambat
                      </strong>{" "}
                      ·{" "}
                      <strong className="text-rose-700">
                        {s.stagnantCount} Tidak Bergerak
                      </strong>
                    </span>
                    {s.stagnantCount > 0 && (
                      <span className="text-rose-600 font-semibold">
                        Stok diam:{" "}
                        {formatOverviewWithUnit(
                          s.stagnantStockKg,
                          overviewUseMt,
                        )}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Aging Stock & Outlet Mix */}
        <div className="lg:col-span-5 bg-white p-5 rounded-[24px] border border-[#e6e7f7] flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#f0effc]">
              <div>
                <h2 className="text-sm font-bold text-[#181a2c]">
                  Komposisi Umur Stok (Aging)
                </h2>
                <p className="text-[11px] text-[#646987] mt-0.5">
                  Pantau seberapa lama stok tersimpan di pasar
                </p>
              </div>
              {agingStats.oldStockKg > 0 && (
                <span className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-0.5 tabular-nums shrink-0">
                  &gt;6 bln: {agingStats.oldStockPct}%
                </span>
              )}
            </div>

            <div className="flex flex-col gap-2.5">
              {agingStats.items.map((item) => {
                const pct =
                  agingStats.totalAgingKg > 0
                    ? Math.round((item.valueKg / agingStats.totalAgingKg) * 100)
                    : 0;
                const isOld =
                  item.key === "6-9" ||
                  item.key === "9-12" ||
                  item.key === ">12";
                const isMid = item.key === "4-6";
                return (
                  <div key={item.key} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span
                        className={`font-semibold ${
                          isOld
                            ? "text-rose-700"
                            : isMid
                              ? "text-amber-700"
                              : "text-[#181a2c]"
                        }`}
                      >
                        {item.label}
                      </span>
                      <span className="font-bold text-[#434655]">
                        {formatOverviewWithUnit(item.valueKg, overviewUseMt)} ·{" "}
                        {pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#eef0fb] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isOld
                            ? "bg-rose-500"
                            : isMid
                              ? "bg-amber-500"
                              : "bg-[#154be2]"
                        }`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-[#f0effc]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-[#181a2c]">
                Sebaran Partner / Outlet
              </span>
              <span className="text-[11px] font-bold text-[#154be2] tabular-nums">
                {overviewStats.totalKiosks} total
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {overviewStats.categoryChartData.map((cat) => (
                <div
                  key={cat.name}
                  className="p-2 rounded-xl bg-[#fbfaff] border border-[#ecebf9] flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="font-semibold text-[#646987] truncate">
                    {cat.name}
                  </span>
                  <span className="font-bold text-[#181a2c] tabular-nums">
                    {cat.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Actionable Focus: Needs Attention vs Top Performers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left: Needs Immediate Attention */}
        <div className="bg-white p-5 rounded-[24px] border border-[#e6e7f7] flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-3 pb-3 border-b border-[#f0effc]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#181a2c]">
                  Perlu Perhatian Segera
                </h2>
                <p className="text-[11px] text-[#646987] mt-0.5">
                  Prioritas tindak lanjut stok macet atau channel belum
                  dikunjungi
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (attentionMode === "stagnant_channel") {
                    triggerJump("channel", "stagnant", "all");
                  } else if (attentionMode === "unvisited_channel") {
                    triggerJump("channel", "all", "unvisited");
                  } else {
                    triggerJump("employee", "all", "unvisited");
                  }
                }}
                className="text-[11px] font-bold text-[#154be2] hover:underline shrink-0 cursor-pointer"
              >
                Lihat Semua &rarr;
              </button>
            </div>

            <div className="inline-flex bg-[#f5f6fc] p-1 rounded-xl border border-[#e6e7f7] self-start">
              <button
                type="button"
                onClick={() => setAttentionMode("stagnant_channel")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                  attentionMode === "stagnant_channel"
                    ? "bg-white text-[#154be2] shadow-sm"
                    : "text-[#646987] hover:text-[#181a2c]"
                }`}
              >
                Channel Mandek
              </button>
              <button
                type="button"
                onClick={() => setAttentionMode("unvisited_channel")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                  attentionMode === "unvisited_channel"
                    ? "bg-white text-[#154be2] shadow-sm"
                    : "text-[#646987] hover:text-[#181a2c]"
                }`}
              >
                Blm Dikunjungi
              </button>
              <button
                type="button"
                onClick={() => setAttentionMode("employee")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                  attentionMode === "employee"
                    ? "bg-white text-[#154be2] shadow-sm"
                    : "text-[#646987] hover:text-[#181a2c]"
                }`}
              >
                Tim / PIC
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            {attentionRows.length === 0 ? (
              <p className="text-xs text-[#646987] py-6 text-center">
                Tidak ada item bermasalah pada kategori ini.
              </p>
            ) : (
              attentionRows.map((row, idx) => (
                <div
                  key={row.id}
                  className="p-3 rounded-xl bg-[#fbfaff] border border-[#ecebf9] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#181a2c] truncate">
                      {idx + 1}. {row.name}
                    </p>
                    <p className="text-[10.5px] text-[#646987] truncate mt-0.5">
                      {row.subtitle}
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    {attentionMode === "employee" ? (
                      <>
                        <p className="text-xs font-bold text-rose-600">
                          {row.unvisitedCount || 0} blm dikunjungi
                        </p>
                        <p className="text-[10.5px] text-[#646987]">
                          {row.movementPct}% gerak · POG{" "}
                          {formatOverviewWithUnit(row.pogKg, overviewUseMt)}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-xs font-bold text-rose-600">
                          {row.movementPct}% terjual
                        </p>
                        <p className="text-[10.5px] text-[#646987]">
                          Tersedia:{" "}
                          {formatOverviewWithUnit(
                            row.availableKg,
                            overviewUseMt,
                          )}{" "}
                          · {row.isVisited ? `${row.totalVisits}x kunj` : "0x kunj"}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: Top Performers */}
        <div className="bg-white p-5 rounded-[24px] border border-[#e6e7f7] flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-3 pb-3 border-b border-[#f0effc]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#181a2c]">
                  Performa Terbaik
                </h2>
                <p className="text-[11px] text-[#646987] mt-0.5">
                  Penjualan (POG) tertinggi dan pergerakan barang terbaik
                </p>
              </div>
              <button
                type="button"
                onClick={() => triggerJump(topMode, "fast", "all")}
                className="text-[11px] font-bold text-[#154be2] hover:underline shrink-0 cursor-pointer"
              >
                Lihat Semua &rarr;
              </button>
            </div>

            <div className="inline-flex bg-[#f5f6fc] p-1 rounded-xl border border-[#e6e7f7] self-start">
              <button
                type="button"
                onClick={() => setTopMode("channel")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                  topMode === "channel"
                    ? "bg-white text-[#154be2] shadow-sm"
                    : "text-[#646987] hover:text-[#181a2c]"
                }`}
              >
                Channel
              </button>
              <button
                type="button"
                onClick={() => setTopMode("employee")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                  topMode === "employee"
                    ? "bg-white text-[#154be2] shadow-sm"
                    : "text-[#646987] hover:text-[#181a2c]"
                }`}
              >
                Employee
              </button>
              <button
                type="button"
                onClick={() => setTopMode("hybrid")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                  topMode === "hybrid"
                    ? "bg-white text-[#154be2] shadow-sm"
                    : "text-[#646987] hover:text-[#181a2c]"
                }`}
              >
                Hybrid
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            {topPerformerRows.length === 0 ? (
              <p className="text-xs text-[#646987] py-6 text-center">
                Belum ada data penjualan untuk periode ini.
              </p>
            ) : (
              topPerformerRows.map((row, idx) => (
                <div
                  key={row.id}
                  className="p-3 rounded-xl bg-[#fbfaff] border border-[#ecebf9] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#181a2c] truncate">
                      {idx + 1}. {row.name}
                    </p>
                    <p className="text-[10.5px] text-[#646987] truncate mt-0.5">
                      {row.subtitle}
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-xs font-bold text-[#154be2]">
                      {formatOverviewWithUnit(row.pogKg, overviewUseMt)} POG
                    </p>
                    <p className="text-[10.5px] text-emerald-700 font-semibold">
                      {row.movementPct}% gerak · Stock In{" "}
                      {formatOverviewWithUnit(row.stockInKg, overviewUseMt)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 4. Full Searchable / Filterable Explorer */}
      <div ref={explorerRef} className="scroll-mt-4">
        <EffectivenessPanel
          effectivenessData={effectivenessData}
          overviewUseMt={overviewUseMt}
          jumpRequest={jumpRequest}
        />
      </div>

      {/* 5. Compact Monthly Trend Table */}
      {overviewHistoryData && overviewHistoryData.length > 0 && (
        <div className="bg-white border border-[#e6e7f7] rounded-[24px] overflow-clip">
          <div className="px-5 py-4 border-b border-[#eceefd] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#181a2c]">
                Ringkasan Bulanan (Apr 26 – Mar 27)
              </h2>
              <p className="text-[11px] text-[#646987] mt-0.5">
                Perbandingan volume stok masuk, penjualan (POG), dan kepatuhan
                kunjungan setiap bulan
              </p>
            </div>
            <span className="text-[11px] font-bold text-[#646987] shrink-0">
              {overviewUseMt ? "MT" : "Kg"}
            </span>
          </div>
          <StickyHorizontalScroll>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#f7f8ff] border-b border-[#e8e8fa] text-[10px] uppercase tracking-wider text-[#646987]">
                  <th className="py-2.5 px-4 font-bold">Bulan</th>
                  <th className="py-2.5 px-3 font-bold text-right">Opening</th>
                  <th className="py-2.5 px-3 font-bold text-right">Stock In</th>
                  <th className="py-2.5 px-3 font-bold text-right">POG</th>
                  <th className="py-2.5 px-3 font-bold text-right">Ending</th>
                  <th className="py-2.5 px-3 font-bold text-right">Idle</th>
                  <th className="py-2.5 px-4 font-bold text-right">Kunjungan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eff0fc]">
                {overviewHistoryData.map((m) => {
                  const isHighlighted = highlightedMonthLabel === m.monthLabel;
                  const activePartners = m.activePartners || 0;
                  const visitedPartners = m.visitedPartners || 0;
                  const visitPct = m.visitPct ?? 0;
                  return (
                    <tr
                      key={m.monthKey}
                      className={
                        isHighlighted ? "bg-[#eef2ff]/70" : "hover:bg-[#fafbff]"
                      }
                    >
                      <td className="py-2.5 px-4 font-bold text-[#181a2c] whitespace-nowrap">
                        {m.monthLabel}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                        {formatOverviewWithUnit(m.opening, overviewUseMt)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-emerald-700 font-semibold tabular-nums whitespace-nowrap">
                        {formatOverviewWithUnit(m.stockIn, overviewUseMt)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#154be2] font-bold tabular-nums whitespace-nowrap">
                        {formatOverviewWithUnit(m.pog, overviewUseMt)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                        {formatOverviewWithUnit(m.ending, overviewUseMt)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right tabular-nums whitespace-nowrap ${
                          m.idle < 0
                            ? "text-rose-600 font-semibold"
                            : "text-amber-700"
                        }`}
                      >
                        {formatOverviewWithUnit(m.idle, overviewUseMt)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums whitespace-nowrap">
                        {activePartners > 0
                          ? `${visitedPartners}/${activePartners} (${visitPct}%)`
                          : "-"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </StickyHorizontalScroll>
        </div>
      )}
    </div>
  );
}
