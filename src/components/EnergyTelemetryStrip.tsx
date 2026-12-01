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
  readonly className?: string;
}

type PillTone = "emerald" | "sky" | "amber" | "rose" | "slate";

const TONE_CLASS: Record<PillTone, string> = {
  emerald: "border-emerald-500/35 bg-emerald-500/10 text-emerald-200",
  sky: "border-sky-500/35 bg-sky-500/10 text-sky-200",
  amber: "border-amber-500/45 bg-amber-500/12 text-amber-200",
  rose: "border-rose-500/50 bg-rose-500/15 text-rose-200",
  slate: "border-border/70 bg-background/70 text-foreground",
};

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

export function EnergyTelemetryStrip({
  topology,
  snapshot,
  defaultExpanded = false,
  className = "",
}: EnergyTelemetryStripProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const isOnboard = snapshot.powerSourceMode === "onboard_battery";
  const showPropellant = topology.hasPropellantTank || snapshot.hasPropellantTank;

  const batteryLabel = isOnboard
    ? `电量 ${Math.round(snapshot.batterySocPct)}% · ${snapshot.busCurrentA.toFixed(1)}A`
    : `外接稳压源 · ${snapshot.busCurrentA.toFixed(1)}A`;

  const propellantLabel = `推进剂 ${snapshot.propellantRemainingKg.toFixed(2)} kg · ${Math.round(
    snapshot.propellantFraction * 100,
  )}%`;

  const windingLabel = `绕组 ${Math.round(snapshot.windingTempC)}°C`;

  const statusBadgeLabel =
    snapshot.faultBadgeLabel ?? `结构 ${Math.round(snapshot.structuralLoadPct)}% · 正常`;

  const hasCriticalFault =
    snapshot.brownout || snapshot.flameout || snapshot.thermalTrip || snapshot.structuralOverload;

  return (
    <section
      aria-label="能量与热力遥测条"
      className={`shrink-0 rounded-md border bg-background/65 px-2.5 py-1.5 text-[11px] ${
        hasCriticalFault ? "border-rose-500/45" : "border-border/80"
      } ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Pill 1: Battery SoC & Bus Current */}
          <span
            data-testid="energy-pill-power"
            title={topology.powerPromptText}
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium ${TONE_CLASS[batteryPillTone(snapshot)]}`}
          >
            {!isOnboard ? (
              <PlugZap className="size-3 shrink-0" />
            ) : snapshot.brownout || snapshot.batterySocPct <= 20 ? (
              <BatteryWarning className="size-3 shrink-0" />
            ) : (
              <BatteryCharging className="size-3 shrink-0" />
            )}
            <span className="mono">{batteryLabel}</span>
          </span>

          {/* Pill 2: Propellant Remaining (shown when rocket/tank present) */}
          {showPropellant && (
            <span
              data-testid="energy-pill-propellant"
              title={`干重 ${topology.totalTankDryMassKg.toFixed(2)} kg · 实时减重 ${snapshot.currentTotalMassDeltaKg.toFixed(2)} kg`}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium ${TONE_CLASS[propellantPillTone(snapshot)]}`}
            >
              <Flame className="size-3 shrink-0" />
              <span className="mono">{propellantLabel}</span>
            </span>
          )}

          {/* Pill 3: Motor Winding Temp */}
          <span
            data-testid="energy-pill-thermal"
            title={`热阻 R_th = ${topology.thermalResistanceKPerW.toFixed(2)} K/W · 降额系数 ${(
              snapshot.thermalDerateScale * 100
            ).toFixed(0)}%`}
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium ${TONE_CLASS[thermalPillTone(snapshot)]}`}
          >
            <Thermometer className="size-3 shrink-0" />
            <span className="mono">{windingLabel}</span>
          </span>

          {/* Pill 4: Structural Load / Active Fault Badge */}
          <span
            role="status"
            data-testid="energy-pill-status"
            title={snapshot.bannerText ?? `峰值载荷 ${snapshot.peakForceN.toFixed(1)} N / 许用 ${snapshot.frameYieldForceN.toFixed(0)} N`}
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-semibold ${TONE_CLASS[faultOrLoadPillTone(snapshot)]}`}
          >
            {snapshot.faultBadgeLabel ? (
              <AlertTriangle className="size-3 shrink-0" />
            ) : (
              <ShieldCheck className="size-3 shrink-0" />
            )}
            <span className="mono">{statusBadgeLabel}</span>
          </span>
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? "收起能量遥测详情" : "展开能量遥测详情"}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded px-1.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
        >
          <span>详情</span>
          {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
        </button>
      </div>

      {expanded && (
        <div
          data-testid="energy-detail-drawer"
          className="mt-1.5 space-y-1.5 border-t border-border/60 pt-1.5 text-[10.5px]"
        >
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <div className="rounded border border-border/50 bg-background/50 px-2 py-1">
              <div className="text-muted-foreground">母线电压 / 功率</div>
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
              <div className="rounded border border-border/50 bg-background/50 px-2 py-1">
                <div className="text-muted-foreground">推进剂与实时减重</div>
                <div className="mono mt-0.5 font-semibold text-sky-300">
                  ΔM {snapshot.currentTotalMassDeltaKg.toFixed(2)} kg
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  干重 {topology.totalTankDryMassKg.toFixed(2)}kg · ṁ {(snapshot.massFlowRateKgS * 1000).toFixed(1)}g/s
                </div>
              </div>
            ) : (
              <div className="rounded border border-border/50 bg-background/50 px-2 py-1">
                <div className="text-muted-foreground">动力单元配置</div>
                <div className="mono mt-0.5 font-semibold text-foreground">
                  电机 ×{topology.motorCount} · 电池 ×{topology.batteryCount}
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  持续限流 {topology.maxContinuousCurrentA.toFixed(0)}A · R_int {topology.internalResistanceOhm}Ω
                </div>
              </div>
            )}

            <div className="rounded border border-border/50 bg-background/50 px-2 py-1">
              <div className="text-muted-foreground">绕组热平衡</div>
              <div className="mono mt-0.5 font-semibold text-foreground">
                R_th {topology.thermalResistanceKPerW.toFixed(2)} K/W · 散热器 ×{topology.heatsinkCount}
              </div>
              <div className="mono text-[10px] text-muted-foreground">
                出力系数 {(snapshot.thermalDerateScale * 100).toFixed(0)}% (125°C降额 / 165°C关断)
              </div>
            </div>

            <div className="rounded border border-border/50 bg-background/50 px-2 py-1">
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
