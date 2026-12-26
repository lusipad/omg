import { useState } from "react";
import {
  AlertTriangle,
  BatteryCharging,
  BatteryWarning,
  ChevronDown,
  ChevronUp,
  Flame,
  PlugZap,
  ShieldCheck,
  Thermometer,
  Zap,
} from "lucide-react";
import {
  THERMAL_DERATE_START_C,
  THERMAL_TRIP_TEMP_C,
  type AssemblyEnergyTopology,
  type EnergyStepSnapshot,
} from "@contracts/energy-ports";

export interface EnergyTelemetryStripProps {
  readonly topology: AssemblyEnergyTopology;
  readonly snapshot: EnergyStepSnapshot;
  readonly defaultExpanded?: boolean;
  readonly variant?: "strip" | "card";
  readonly className?: string;
}

type PillTone = "emerald" | "sky" | "amber" | "rose" | "slate";

const TONE_CLASS: Record<PillTone, string> = {
  emerald: "border-emerald-500/35 bg-emerald-500/10 text-emerald-200",
  sky: "border-sky-500/35 bg-sky-500/10 text-sky-200",
  amber: "border-amber-500/45 bg-amber-500/12 text-amber-200",
  rose: "border-rose-500/50 bg-rose-500/15 text-rose-200",
  slate: "border-border/75 bg-background/75 text-foreground",
};

const BAR_CLASS: Record<PillTone, string> = {
  emerald: "bg-emerald-400",
  sky: "bg-sky-400",
  amber: "bg-amber-400",
  rose: "bg-rose-400",
  slate: "bg-slate-400",
};

const LED_CLASS: Record<PillTone, string> = {
  emerald: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]",
  sky: "bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.75)]",
  amber: "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.75)]",
  rose: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.9)] animate-pulse",
  slate: "bg-slate-400",
};

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function batteryPillTone(snapshot: EnergyStepSnapshot): PillTone {
  if (snapshot.powerSourceMode === "bench_tether") return "sky";
  if (snapshot.brownout || snapshot.batterySocPct <= 0) return "rose";
  if (snapshot.batterySocPct <= 20) return "amber";
  return "emerald";
}

function propellantPillTone(snapshot: EnergyStepSnapshot): PillTone {
  if (snapshot.flameout || snapshot.propellantRemainingKg <= 0) return "rose";
  if (snapshot.propellantFraction <= 0.22) return "amber";
  return "sky";
}

function thermalPillTone(snapshot: EnergyStepSnapshot): PillTone {
  if (snapshot.thermalTrip || snapshot.windingTempC >= THERMAL_TRIP_TEMP_C) return "rose";
  if (snapshot.windingTempC >= THERMAL_DERATE_START_C - 15) return "amber";
  return "slate";
}

function faultOrLoadPillTone(snapshot: EnergyStepSnapshot): PillTone {
  if (
    snapshot.faultCode === "brownout" ||
    snapshot.faultCode === "flameout" ||
    snapshot.faultCode === "thermal_trip" ||
    snapshot.faultCode === "structural_overload"
  ) {
    return "rose";
  }
  if (
    snapshot.faultCode === "thermal_derate" ||
    snapshot.faultCode === "low_battery" ||
    snapshot.structuralLoadPct >= 75
  ) {
    return "amber";
  }
  return "emerald";
}

function GaugeBar({ pct, tone, thin = false }: { pct: number; tone: PillTone; thin?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`w-full overflow-hidden rounded-full bg-white/10 ${thin ? "h-1" : "h-1.5"}`}
    >
      <div
        className={`h-full rounded-full transition-[width] duration-150 ${BAR_CLASS[tone]}`}
        style={{ width: `${clampPct(pct)}%` }}
      />
    </div>
  );
}

export function EnergyTelemetryStrip({
  topology,
  snapshot,
  defaultExpanded = false,
  variant = "strip",
  className = "",
}: EnergyTelemetryStripProps) {
  const [expanded, setExpanded] = useState(defaultExpanded || variant === "card");

  const isOnboard = snapshot.powerSourceMode === "onboard_battery";
  const showPropellant = topology.hasPropellantTank || snapshot.hasPropellantTank;

  const batteryTone = batteryPillTone(snapshot);
  const propellantTone = propellantPillTone(snapshot);
  const thermalTone = thermalPillTone(snapshot);
  const statusTone = faultOrLoadPillTone(snapshot);

  const batterySocPct = clampPct(snapshot.batterySocPct);
  const propellantPct = clampPct(snapshot.propellantFraction * 100);
  const thermalPct = clampPct(((snapshot.windingTempC - 20) / (THERMAL_TRIP_TEMP_C - 20)) * 100);
  const structuralPct = clampPct(snapshot.structuralLoadPct);

  const batteryLabel = isOnboard
    ? `电量 ${Math.round(batterySocPct)}% · ${snapshot.busCurrentA.toFixed(1)}A`
    : `外接稳压源 · ${snapshot.busCurrentA.toFixed(1)}A`;

  const propellantLabel = `推进剂 ${snapshot.propellantRemainingKg.toFixed(2)} kg · ${Math.round(
    propellantPct,
  )}%`;

  const windingLabel = `绕组 ${Math.round(snapshot.windingTempC)}°C`;

  const statusBadgeLabel =
    snapshot.faultBadgeLabel ?? `结构 ${Math.round(snapshot.structuralLoadPct)}% · 正常`;

  const hasCriticalFault =
    snapshot.brownout || snapshot.flameout || snapshot.thermalTrip || snapshot.structuralOverload;

  const faultLampLabel = snapshot.flameout
    ? "MECO 熄火"
    : snapshot.brownout
      ? "BROWNOUT 断电"
      : snapshot.thermalTrip
        ? "OVERTEMP 关断"
        : snapshot.structuralOverload
          ? "OVERLOAD 过载"
          : null;

  if (variant === "card") {
    return (
      <section
        aria-label="能量与热力遥测条"
        className={`space-y-2.5 rounded-lg border bg-[#0e1218]/90 p-3 text-xs ${
          hasCriticalFault ? "border-rose-500/55 shadow-[0_0_20px_rgba(244,63,94,0.12)]" : "border-border/80"
        } ${className}`.trim()}
      >
        {/* Status Lamp Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <Zap className="size-3.5 text-primary" />
            <span>能源母线与热力遥测</span>
          </div>
          <span
            role="status"
            data-testid="energy-pill-status"
            title={
              snapshot.bannerText ??
              `峰值载荷 ${snapshot.peakForceN.toFixed(1)} N / 许用 ${snapshot.frameYieldForceN.toFixed(0)} N`
            }
            className={`mono inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${TONE_CLASS[statusTone]}`}
          >
            <span className={`size-2 rounded-full ${LED_CLASS[statusTone]}`} />
            {statusBadgeLabel}
          </span>
        </div>

        {/* MECO / Brownout / Fault Alert Lamps */}
        <div className="grid grid-cols-2 gap-1.5">
          <div
            className={`flex items-center justify-between rounded-md border px-2 py-1.5 text-[10.5px] ${
              snapshot.brownout
                ? "border-rose-500/60 bg-rose-500/15 text-rose-200"
                : "border-border/60 bg-background/50 text-muted-foreground"
            }`}
          >
            <span className="font-medium">BROWNOUT 欠压</span>
            <span className="mono inline-flex items-center gap-1.5 font-semibold">
              <span
                className={`size-2 rounded-full ${
                  snapshot.brownout ? LED_CLASS.rose : "bg-emerald-400/70"
                }`}
              />
              {snapshot.brownout ? "TRIP" : "OK"}
            </span>
          </div>
          <div
            className={`flex items-center justify-between rounded-md border px-2 py-1.5 text-[10.5px] ${
              snapshot.flameout
                ? "border-rose-500/60 bg-rose-500/15 text-rose-200"
                : showPropellant
                  ? "border-sky-500/30 bg-sky-500/5 text-sky-200"
                  : "border-border/60 bg-background/50 text-muted-foreground"
            }`}
          >
            <span className="font-medium">MECO 推进剂</span>
            <span className="mono inline-flex items-center gap-1.5 font-semibold">
              <span
                className={`size-2 rounded-full ${
                  snapshot.flameout
                    ? LED_CLASS.rose
                    : showPropellant
                      ? LED_CLASS.sky
                      : "bg-slate-500/60"
                }`}
              />
              {snapshot.flameout ? "MECO" : showPropellant ? "ARMED" : "N/A"}
            </span>
          </div>
        </div>

        {/* Primary Telemetry Gauges */}
        <div className="space-y-2">
          {/* Power / Battery SOC */}
          <div
            data-testid="energy-pill-power"
            title={topology.powerPromptText}
            className={`space-y-1.5 rounded-md border p-2.5 ${TONE_CLASS[batteryTone]}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {!isOnboard ? (
                  <PlugZap className="size-3.5 shrink-0" />
                ) : snapshot.brownout || batterySocPct <= 20 ? (
                  <BatteryWarning className="size-3.5 shrink-0" />
                ) : (
                  <BatteryCharging className="size-3.5 shrink-0" />
                )}
                <span className="mono">{batteryLabel}</span>
              </span>
              <span className="mono text-[11px] font-semibold">
                {snapshot.busVoltageV.toFixed(1)}V · {snapshot.electricalPowerW.toFixed(0)}W
              </span>
            </div>
            <GaugeBar pct={isOnboard ? batterySocPct : 100} tone={batteryTone} />
          </div>

          {/* Propellant Gauge */}
          {showPropellant && (
            <div
              data-testid="energy-pill-propellant"
              title={`干重 ${topology.totalTankDryMassKg.toFixed(2)} kg · 实时减重 ${snapshot.currentTotalMassDeltaKg.toFixed(2)} kg`}
              className={`space-y-1.5 rounded-md border p-2.5 ${TONE_CLASS[propellantTone]}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Flame className="size-3.5 shrink-0" />
                  <span className="mono">{propellantLabel}</span>
                </span>
                <span className="mono text-[11px] font-semibold">
                  ṁ {(snapshot.massFlowRateKgS * 1000).toFixed(1)} g/s
                </span>
              </div>
              <GaugeBar pct={propellantPct} tone={propellantTone} />
            </div>
          )}

          {/* Thermal + Structural Side-by-Side Gauges */}
          <div className="grid grid-cols-2 gap-2">
            <div
              data-testid="energy-pill-thermal"
              title={`热阻 R_th = ${topology.thermalResistanceKPerW.toFixed(2)} K/W · 降额系数 ${(
                snapshot.thermalDerateScale * 100
              ).toFixed(0)}%`}
              className={`space-y-1.5 rounded-md border p-2 ${TONE_CLASS[thermalTone]}`}
            >
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Thermometer className="size-3 shrink-0" />
                  <span className="mono">{windingLabel}</span>
                </span>
                <span className="mono text-[10px] opacity-85">
                  {(snapshot.thermalDerateScale * 100).toFixed(0)}%
                </span>
              </div>
              <GaugeBar pct={thermalPct} tone={thermalTone} thin />
            </div>

            <div className={`space-y-1.5 rounded-md border p-2 ${TONE_CLASS[statusTone]}`}>
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <span className="inline-flex items-center gap-1 font-medium">
                  {snapshot.faultBadgeLabel ? (
                    <AlertTriangle className="size-3 shrink-0" />
                  ) : (
                    <ShieldCheck className="size-3 shrink-0" />
                  )}
                  <span className="mono">结构 {Math.round(snapshot.structuralLoadPct)}%</span>
                </span>
                <span className="mono text-[10px] opacity-85">
                  {snapshot.peakForceN.toFixed(0)}N
                </span>
              </div>
              <GaugeBar pct={structuralPct} tone={statusTone} thin />
            </div>
          </div>
        </div>

        {/* Detailed Metrics Drawer */}
        <div
          data-testid="energy-detail-drawer"
          className="space-y-1.5 border-t border-border/60 pt-2 text-[10.5px]"
        >
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
              <div className="text-muted-foreground">母线电压 / 瞬时功率</div>
              <div className="mono mt-0.5 font-semibold text-foreground">
                {snapshot.busVoltageV.toFixed(1)}V · {snapshot.electricalPowerW.toFixed(0)}W
              </div>
              <div className="mono text-[10px] text-muted-foreground">
                {isOnboard
                  ? `压降 -${snapshot.voltageSagV.toFixed(2)}V · ${topology.nominalEnergyWh}Wh (${topology.nominalCapacityMah}mAh)`
                  : `24V 台架稳压 · 压降 -${snapshot.voltageSagV.toFixed(2)}V`}
              </div>
            </div>

            {showPropellant ? (
              <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
                <div className="text-muted-foreground">推进剂与实时减重</div>
                <div className="mono mt-0.5 font-semibold text-sky-300">
                  ΔM {snapshot.currentTotalMassDeltaKg.toFixed(2)} kg
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  干重 {topology.totalTankDryMassKg.toFixed(2)}kg · ṁ {(snapshot.massFlowRateKgS * 1000).toFixed(1)}g/s
                </div>
              </div>
            ) : (
              <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
                <div className="text-muted-foreground">动力单元配置</div>
                <div className="mono mt-0.5 font-semibold text-foreground">
                  电机 ×{topology.motorCount} · 电池 ×{topology.batteryCount}
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  持续限流 {topology.maxContinuousCurrentA.toFixed(0)}A · R_int {topology.internalResistanceOhm}Ω
                </div>
              </div>
            )}

            <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
              <div className="text-muted-foreground">绕组热平衡</div>
              <div className="mono mt-0.5 font-semibold text-foreground">
                R_th {topology.thermalResistanceKPerW.toFixed(2)} K/W · 散热 ×{topology.heatsinkCount}
              </div>
              <div className="mono text-[10px] text-muted-foreground">
                125°C 降额 / 165°C 关断
              </div>
            </div>

            <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
              <div className="text-muted-foreground">骨架结构裕度</div>
              <div className="mono mt-0.5 font-semibold text-foreground">
                {snapshot.peakForceN.toFixed(0)} / {snapshot.frameYieldForceN.toFixed(0)} N
              </div>
              <div className="mono text-[10px] text-muted-foreground">
                推力 {(snapshot.effectiveThrustScale * 100).toFixed(0)}% · 转矩 {(snapshot.effectiveTorqueScale * 100).toFixed(0)}%
              </div>
            </div>
          </div>

          <p
            className={`rounded px-2 py-1.5 leading-snug ${
              hasCriticalFault
                ? "bg-rose-500/15 text-rose-200"
                : snapshot.bannerText
                  ? "bg-amber-500/12 text-amber-200"
                  : "bg-muted/40 text-muted-foreground"
            }`}
          >
            {snapshot.bannerText ?? topology.powerPromptText}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="能量与热力遥测条"
      className={`shrink-0 rounded-lg border bg-[#0e1218]/90 px-2.5 py-2 text-[11px] ${
        hasCriticalFault
          ? "border-rose-500/55 shadow-[0_0_16px_rgba(244,63,94,0.14)]"
          : "border-border/80"
      } ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Pill 1: Battery SoC, Bus Voltage & Current with embedded progress bar */}
          <span
            data-testid="energy-pill-power"
            title={topology.powerPromptText}
            className={`inline-flex flex-col gap-0.5 rounded-md border px-2 py-1 font-medium ${TONE_CLASS[batteryTone]}`}
          >
            <span className="inline-flex items-center gap-1">
              {!isOnboard ? (
                <PlugZap className="size-3 shrink-0" />
              ) : snapshot.brownout || batterySocPct <= 20 ? (
                <BatteryWarning className="size-3 shrink-0" />
              ) : (
                <BatteryCharging className="size-3 shrink-0" />
              )}
              <span className="mono">{batteryLabel}</span>
              <span className="mono hidden opacity-75 sm:inline">
                · {snapshot.busVoltageV.toFixed(1)}V · {snapshot.electricalPowerW.toFixed(0)}W
              </span>
            </span>
            {isOnboard && <GaugeBar pct={batterySocPct} tone={batteryTone} thin />}
          </span>

          {/* Pill 2: Propellant Remaining with embedded progress bar */}
          {showPropellant && (
            <span
              data-testid="energy-pill-propellant"
              title={`干重 ${topology.totalTankDryMassKg.toFixed(2)} kg · 实时减重 ${snapshot.currentTotalMassDeltaKg.toFixed(2)} kg`}
              className={`inline-flex flex-col gap-0.5 rounded-md border px-2 py-1 font-medium ${TONE_CLASS[propellantTone]}`}
            >
              <span className="inline-flex items-center gap-1">
                <Flame className="size-3 shrink-0" />
                <span className="mono">{propellantLabel}</span>
              </span>
              <GaugeBar pct={propellantPct} tone={propellantTone} thin />
            </span>
          )}

          {/* Pill 3: Motor Winding Temp */}
          <span
            data-testid="energy-pill-thermal"
            title={`热阻 R_th = ${topology.thermalResistanceKPerW.toFixed(2)} K/W · 降额系数 ${(
              snapshot.thermalDerateScale * 100
            ).toFixed(0)}%`}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium ${TONE_CLASS[thermalTone]}`}
          >
            <Thermometer className="size-3 shrink-0" />
            <span className="mono">{windingLabel}</span>
          </span>

          {/* Pill 4: Structural Load / Active MECO & Brownout Fault Lamp */}
          <span
            role="status"
            data-testid="energy-pill-status"
            title={
              snapshot.bannerText ??
              `峰值载荷 ${snapshot.peakForceN.toFixed(1)} N / 许用 ${snapshot.frameYieldForceN.toFixed(0)} N`
            }
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-semibold ${TONE_CLASS[statusTone]}`}
          >
            <span className={`size-1.5 shrink-0 rounded-full ${LED_CLASS[statusTone]}`} />
            {snapshot.faultBadgeLabel ? (
              <AlertTriangle className="size-3 shrink-0" />
            ) : (
              <ShieldCheck className="size-3 shrink-0" />
            )}
            <span className="mono">{statusBadgeLabel}</span>
            {faultLampLabel && (
              <span className="mono rounded bg-rose-500/25 px-1 py-0.2 text-[9.5px] uppercase tracking-wider text-rose-100">
                {snapshot.flameout ? "MECO" : snapshot.brownout ? "UVLO" : "FAULT"}
              </span>
            )}
          </span>
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? "收起能量遥测详情" : "展开能量遥测详情"}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded border border-transparent px-1.5 text-[10.5px] text-muted-foreground transition-colors hover:border-border/70 hover:bg-muted/60 hover:text-foreground"
        >
          <span>详情</span>
          {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
        </button>
      </div>

      {expanded && (
        <div
          data-testid="energy-detail-drawer"
          className="mt-2 space-y-1.5 border-t border-border/60 pt-2 text-[10.5px]"
        >
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
              <div className="text-muted-foreground">母线电压 / 瞬时功率</div>
              <div className="mono mt-0.5 font-semibold text-foreground">
                {snapshot.busVoltageV.toFixed(1)}V · {snapshot.electricalPowerW.toFixed(0)}W
              </div>
              <div className="mono text-[10px] text-muted-foreground">
                {isOnboard
                  ? `压降 -${snapshot.voltageSagV.toFixed(2)}V · ${topology.nominalEnergyWh}Wh (${topology.nominalCapacityMah}mAh)`
                  : `24V 台架稳压 · 压降 -${snapshot.voltageSagV.toFixed(2)}V`}
              </div>
            </div>

            {showPropellant ? (
              <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
                <div className="text-muted-foreground">推进剂与实时减重</div>
                <div className="mono mt-0.5 font-semibold text-sky-300">
                  ΔM {snapshot.currentTotalMassDeltaKg.toFixed(2)} kg
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  干重 {topology.totalTankDryMassKg.toFixed(2)}kg · ṁ {(snapshot.massFlowRateKgS * 1000).toFixed(1)}g/s
                </div>
              </div>
            ) : (
              <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
                <div className="text-muted-foreground">动力单元配置</div>
                <div className="mono mt-0.5 font-semibold text-foreground">
                  电机 ×{topology.motorCount} · 电池 ×{topology.batteryCount}
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  持续限流 {topology.maxContinuousCurrentA.toFixed(0)}A · R_int {topology.internalResistanceOhm}Ω
                </div>
              </div>
            )}

            <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
              <div className="text-muted-foreground">绕组热平衡</div>
              <div className="mono mt-0.5 font-semibold text-foreground">
                R_th {topology.thermalResistanceKPerW.toFixed(2)} K/W · 散热器 ×{topology.heatsinkCount}
              </div>
              <div className="mono text-[10px] text-muted-foreground">
                出力系数 {(snapshot.thermalDerateScale * 100).toFixed(0)}% (125°C降额 / 165°C关断)
              </div>
            </div>

            <div className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
              <div className="text-muted-foreground">骨架结构裕度</div>
              <div className="mono mt-0.5 font-semibold text-foreground">
                {snapshot.peakForceN.toFixed(0)} / {snapshot.frameYieldForceN.toFixed(0)} N
              </div>
              <div className="mono text-[10px] text-muted-foreground">
                推力系数 {(snapshot.effectiveThrustScale * 100).toFixed(0)}% · 转矩系数 {(snapshot.effectiveTorqueScale * 100).toFixed(0)}%
              </div>
            </div>
          </div>

          <p
            className={`rounded px-2 py-1 leading-snug ${
              hasCriticalFault
                ? "bg-rose-500/15 text-rose-200"
                : snapshot.bannerText
                  ? "bg-amber-500/12 text-amber-200"
                  : "bg-muted/40 text-muted-foreground"
            }`}
          >
            {snapshot.bannerText ?? topology.powerPromptText}
          </p>
        </div>
      )}
    </section>
  );
}

export default EnergyTelemetryStrip;
