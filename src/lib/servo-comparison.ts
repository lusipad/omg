import type { ServoAxisResult } from "@contracts/servo-axis";

export type ServoSample = ServoAxisResult["samples"][number];
export type ServoSolverKind = "modelica" | "legacy";

export type ServoRunCondition = {
  driveKey: string;
  driveLabel: string;
  driveRevision: string;
  motorKey: string;
  motorLabel: string;
  motorRevision: string;
  targetDeg: number;
  loadInertiaRatio: number;
  solver: ServoSolverKind;
  solverLabel: string;
  modelId: string;
  modelVersion: string;
};

export type ServoRunSnapshot = {
  id: string;
  condition: ServoRunCondition;
  result: ServoAxisResult;
  filename: string;
};

export type AlignedBaselinePoint = {
  aligned: boolean;
  exact: boolean;
  outOfRange: boolean;
  timeOffsetMs: number;
  baselineEndMs: number;
  sample: ServoSample | null;
};

export type MergedServoPoint = {
  timeMs: number;
  positionDeg?: number;
  speedRpm?: number;
  baselinePositionDeg?: number;
  baselineSpeedRpm?: number;
};

/**
 * Archived OpenModelica native DASSL reference values from docs/Modelica伺服轴.md.
 * Strictly for traceability in the evidence drawer — never used as live browser readouts.
 */
export const INOVANCE_DASSL_ARCHIVE = [
  { label: "+90° · 惯量比 1×", targetDeg: 90, loadInertiaRatio: 1, timeMs: 100, positionDeg: 62.2403, speedRpm: 78.3803 },
  { label: "+90° · 惯量比 5×", targetDeg: 90, loadInertiaRatio: 5, timeMs: 100, positionDeg: 46.9177, speedRpm: 103.5139 },
  { label: "−45° · 惯量比 1×", targetDeg: -45, loadInertiaRatio: 1, timeMs: 100, positionDeg: -31.1202, speedRpm: -39.1902 },
] as const;

export const INOVANCE_DASSL_DELTA_1X_TO_5X_DEG = -15.32;

const numberFmt = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 5, useGrouping: false });

export function formatServoNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const magnitude = Math.abs(value);
  if (magnitude > 0 && (magnitude < 0.001 || magnitude > 1e7)) return value.toExponential(2);
  return numberFmt.format(value === 0 ? 0 : value);
}

export function formatSignedDelta(delta: number, unit: string, digits = 2): string {
  if (!Number.isFinite(delta)) return "—";
  const rounded = Number(delta.toFixed(digits));
  if (rounded === 0) return `0${unit}`;
  const sign = rounded > 0 ? "+" : "−";
  return `${sign}${Math.abs(rounded).toFixed(digits)}${unit}`;
}

export function formatRatioBadge(ratio: number): string {
  if (!Number.isFinite(ratio)) return "—";
  if (ratio === 0) return "空载 (0×)";
  return `${formatServoNumber(ratio)}×`;
}

export function formatConditionCompact(c: Pick<ServoRunCondition, "targetDeg" | "loadInertiaRatio">): string {
  return `目标 ${formatServoNumber(c.targetDeg)}° · 惯量比 ${formatRatioBadge(c.loadInertiaRatio)}`;
}

export function describeConditionDiff(
  from: Pick<ServoRunCondition, "driveKey" | "driveLabel" | "motorKey" | "motorLabel" | "targetDeg" | "loadInertiaRatio" | "solver" | "solverLabel">,
  to: Pick<ServoRunCondition, "driveKey" | "driveLabel" | "motorKey" | "motorLabel" | "targetDeg" | "loadInertiaRatio" | "solver" | "solverLabel">,
): { items: string[]; onlyLoadChanged: boolean; extraChanges: string[] } {
  const items: string[] = [];
  const extraChanges: string[] = [];

  if (from.loadInertiaRatio !== to.loadInertiaRatio) {
    items.push(`惯量比 ${formatRatioBadge(from.loadInertiaRatio)} → ${formatRatioBadge(to.loadInertiaRatio)}`);
  }
  if (from.targetDeg !== to.targetDeg) {
    const text = `目标角 ${formatServoNumber(from.targetDeg)}° → ${formatServoNumber(to.targetDeg)}°`;
    items.push(text);
    extraChanges.push(text);
  }
  if (from.solver !== to.solver) {
    const text = `求解模型 ${from.solverLabel} → ${to.solverLabel}`;
    items.push(text);
    extraChanges.push(text);
  }
  if (from.motorKey !== to.motorKey) {
    const text = `电机 ${from.motorLabel} → ${to.motorLabel}`;
    items.push(text);
    extraChanges.push(text);
  }
  if (from.driveKey !== to.driveKey) {
    const text = `驱动器 ${from.driveLabel} → ${to.driveLabel}`;
    items.push(text);
    extraChanges.push(text);
  }

  return {
    items,
    onlyLoadChanged: items.length === 1 && extraChanges.length === 0,
    extraChanges,
  };
}

export function findPeakSpeedIndex(samples: readonly ServoSample[]): number {
  let bestIndex = 0;
  let bestAbs = -1;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i].speedRpm);
    if (abs > bestAbs) {
      bestAbs = abs;
      bestIndex = i;
    }
  }
  return bestIndex;
}

export function alignBaselineSample(
  baselineSamples: readonly ServoSample[],
  timeMs: number,
): AlignedBaselinePoint {
  if (!baselineSamples.length) {
    return { aligned: false, exact: false, outOfRange: true, timeOffsetMs: 0, baselineEndMs: 0, sample: null };
  }
  const startMs = baselineSamples[0].timeMs;
  const endMs = baselineSamples[baselineSamples.length - 1].timeMs;

  if (timeMs < startMs - 0.5 || timeMs > endMs + 0.5) {
    return { aligned: false, exact: false, outOfRange: true, timeOffsetMs: timeMs - endMs, baselineEndMs: endMs, sample: null };
  }

  let low = 0;
  let high = baselineSamples.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (baselineSamples[mid].timeMs < timeMs) low = mid + 1;
    else high = mid;
  }

  const candidate =
    low > 0 && timeMs - baselineSamples[low - 1].timeMs < baselineSamples[low].timeMs - timeMs
      ? baselineSamples[low - 1]
      : baselineSamples[low];

  const offset = candidate.timeMs - timeMs;
  if (Math.abs(offset) <= 0.5) {
    return { aligned: true, exact: true, outOfRange: false, timeOffsetMs: 0, baselineEndMs: endMs, sample: candidate };
  }

  // Within range but timestamp falls between ticks (e.g. an endpoint tick): linearly interpolate
  const rightIdx = baselineSamples[low].timeMs >= timeMs ? low : Math.min(baselineSamples.length - 1, low + 1);
  const leftIdx = Math.max(0, rightIdx - 1);
  const left = baselineSamples[leftIdx];
  const right = baselineSamples[rightIdx];
  const span = right.timeMs - left.timeMs;
  if (span > 0 && timeMs >= left.timeMs && timeMs <= right.timeMs) {
    const alpha = (timeMs - left.timeMs) / span;
    return {
      aligned: true,
      exact: false,
      outOfRange: false,
      timeOffsetMs: offset,
      baselineEndMs: endMs,
      sample: {
        timeMs,
        positionDeg: left.positionDeg + (right.positionDeg - left.positionDeg) * alpha,
        speedRpm: left.speedRpm + (right.speedRpm - left.speedRpm) * alpha,
      },
    };
  }

  return { aligned: true, exact: false, outOfRange: false, timeOffsetMs: offset, baselineEndMs: endMs, sample: candidate };
}

export function mergeServoChartSeries(
  current: readonly ServoSample[],
  baseline?: readonly ServoSample[],
): MergedServoPoint[] {
  if (!baseline || !baseline.length) {
    return current.map((s) => ({ timeMs: s.timeMs, positionDeg: s.positionDeg, speedRpm: s.speedRpm }));
  }

  const byTime = new Map<number, MergedServoPoint>();
  for (const s of current) {
    byTime.set(s.timeMs, { timeMs: s.timeMs, positionDeg: s.positionDeg, speedRpm: s.speedRpm });
  }
  for (const b of baseline) {
    const existing = byTime.get(b.timeMs);
    if (existing) {
      existing.baselinePositionDeg = b.positionDeg;
      existing.baselineSpeedRpm = b.speedRpm;
    } else {
      byTime.set(b.timeMs, {
        timeMs: b.timeMs,
        baselinePositionDeg: b.positionDeg,
        baselineSpeedRpm: b.speedRpm,
      });
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.timeMs - b.timeMs);
}

export function buildSingleServoCsv(samples: readonly ServoSample[], targetDeg: number): string {
  const rows = [
    "time_ms,target_deg,position_deg,speed_rpm",
    ...samples.map((s) => [s.timeMs, targetDeg, s.positionDeg, s.speedRpm].join(",")),
  ];
  return "\uFEFF" + rows.join("\r\n") + "\r\n";
}

export function buildComparisonServoCsv(current: ServoRunSnapshot, baseline: ServoRunSnapshot): string {
  const merged = mergeServoChartSeries(current.result.samples, baseline.result.samples);
  const header = [
    "time_ms",
    "current_target_deg",
    "current_load_ratio",
    "current_position_deg",
    "current_speed_rpm",
    "baseline_target_deg",
    "baseline_load_ratio",
    "baseline_position_deg",
    "baseline_speed_rpm",
    "delta_position_deg",
    "delta_speed_rpm",
  ].join(",");

  const rows = merged.map((pt) => {
    const curPos = pt.positionDeg;
    const curSpd = pt.speedRpm;
    const basePos = pt.baselinePositionDeg;
    const baseSpd = pt.baselineSpeedRpm;
    const dPos = curPos !== undefined && basePos !== undefined ? curPos - basePos : "";
    const dSpd = curSpd !== undefined && baseSpd !== undefined ? curSpd - baseSpd : "";
    return [
      pt.timeMs,
      current.condition.targetDeg,
      current.condition.loadInertiaRatio,
      curPos ?? "",
      curSpd ?? "",
      baseline.condition.targetDeg,
      baseline.condition.loadInertiaRatio,
      basePos ?? "",
      baseSpd ?? "",
      dPos,
      dSpd,
    ].join(",");
  });

  return "\uFEFF" + [header, ...rows].join("\r\n") + "\r\n";
}
