import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  FlaskConical,
  Plus,
  Trash2,
} from "lucide-react";
import {
  ACTUATOR_PATTERN_LABELS,
  SENSOR_METRICS,
  SENSOR_METRIC_CATALOG,
  buildRecommendedControlPresets,
  matchActuatorsForLoop,
  withVirtualBenchSensor,
  type ActuatorSemanticPattern,
  type ControlActuatorDescriptor,
  type ControlWiringConfig,
  type LoopLiveTelemetry,
  type MountedSensorCapabilities,
  type PidControlLoop,
  type SensorChannelCapability,
  type SensorMetric,
  type SensorObservation,
} from "@contracts/sensor-control";
import { Button } from "@/components/ui/button";

export interface SensorControlPanelProps {
  readonly capabilities: MountedSensorCapabilities;
  readonly actuators: readonly ControlActuatorDescriptor[];
  readonly config: ControlWiringConfig;
  readonly onChange: (next: ControlWiringConfig) => void;
  readonly telemetry?: readonly LoopLiveTelemetry[];
  readonly observation?: SensorObservation | null;
  readonly onBackToBuild?: () => void;
  readonly defaultExpanded?: boolean;
  readonly className?: string;
}

const MULTI_PATTERN_OPTIONS: readonly ActuatorSemanticPattern[] = [
  "all_velocity",
  "all_thrust",
  "coaxial_collective",
  "coaxial_yaw_diff",
  "pitch_gimbal",
  "roll_gimbal",
];

function fmtSigned(value: number, digits = 2): string {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-6) return (0).toFixed(digits);
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
}

function fmtVal(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return "0.00";
  return value.toFixed(digits);
}

function encodeActuatorSelectValue(loop: PidControlLoop): string {
  if (loop.actuatorPattern && loop.actuatorPattern !== "single") {
    return `pattern:${loop.actuatorPattern}`;
  }
  return `idx:${Math.max(0, loop.actuatorIndex)}`;
}

function statusPillMeta(
  loop: PidControlLoop,
  configEnabled: boolean,
  live: LoopLiveTelemetry | undefined,
  sensorOnline: boolean,
): { text: string; cls: string } {
  if (!configEnabled || !loop.enabled || live?.status === "disabled") {
    return {
      text: "已停用",
      cls: "border-border bg-muted/40 text-muted-foreground",
    };
  }
  if (!sensorOnline || live?.status === "sensor_missing") {
    return {
      text: "盲飞离线",
      cls: "border-rose-500/45 bg-rose-500/15 text-rose-200",
    };
  }
  if (live?.status === "saturated") {
    return {
      text: "限幅饱和",
      cls: "border-amber-500/45 bg-amber-500/15 text-amber-200",
    };
  }
  return {
    text: "闭环在线",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  };
}

function renderSensorBadge(ch: SensorChannelCapability) {
  if (ch.online && ch.hasPhysicalHardware) {
    return (
      <span
        key={ch.kind}
        title={ch.statusLabel}
        className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-200"
      >
        <CheckCircle2 className="size-3 shrink-0 text-emerald-400" />
        {ch.badgeText}
      </span>
    );
  }
  if (ch.online && ch.source === "virtual_bench_sensor") {
    return (
      <span
        key={ch.kind}
        title={ch.statusLabel}
        className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-200"
      >
        <FlaskConical className="size-3 shrink-0 text-sky-300" />
        {ch.badgeText}
      </span>
    );
  }
  return (
    <span
      key={ch.kind}
      title={ch.statusLabel}
      className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] text-amber-200"
    >
      <AlertTriangle className="size-3 shrink-0 text-amber-300" />
      {ch.badgeText}
    </span>
  );
}

export function SensorControlPanel({
  capabilities,
  actuators,
  config,
  onChange,
  telemetry,
  observation,
  onBackToBuild,
  defaultExpanded = true,
  className = "",
}: SensorControlPanelProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const effectiveCapabilities = useMemo(
    () => withVirtualBenchSensor(capabilities, Boolean(config.virtualBenchSensor)),
    [capabilities, config.virtualBenchSensor],
  );

  const presets = useMemo(
    () => buildRecommendedControlPresets(actuators, effectiveCapabilities),
    [actuators, effectiveCapabilities],
  );

  const telemetryByLoopId = useMemo(() => {
    const map = new Map<string, LoopLiveTelemetry>();
    for (const item of telemetry ?? []) {
      map.set(item.loopId, item);
    }
    return map;
  }, [telemetry]);

  const activeOnlineCount = useMemo(() => {
    if (!config.enabled) return 0;
    return config.loops.filter((loop) => {
      if (!loop.enabled) return false;
      const hw = SENSOR_METRIC_CATALOG[loop.sensorMetric].hardwareKind;
      if (hw === "imu") return effectiveCapabilities.hasImu;
      if (hw === "altimeter") return effectiveCapabilities.hasAltimeter;
      return effectiveCapabilities.hasEncoder;
    }).length;
  }, [config.enabled, config.loops, effectiveCapabilities]);

  const hasMissingPhysicalSensor =
    !capabilities.imu.hasPhysicalHardware ||
    !capabilities.altimeter.hasPhysicalHardware ||
    !capabilities.encoder.hasPhysicalHardware;

  function updateLoop(loopId: string, updater: (prev: PidControlLoop) => PidControlLoop) {
    const nextLoops = config.loops.map((item) => (item.id === loopId ? updater(item) : item));
    const { presetId: _droppedPreset, ...rest } = config;
    void _droppedPreset;
    onChange({
      ...rest,
      loops: nextLoops,
    });
  }

  function handleAddLoop() {
    const defaultMetric: SensorMetric =
      effectiveCapabilities.availableMetrics[0] ?? "pitch_deg";
    const meta = SENSOR_METRIC_CATALOG[defaultMetric];
    const defaultActIdx = actuators.length > 0 ? 0 : -1;
    let idx = config.loops.length + 1;
    while (config.loops.some((l) => l.id === `pid_loop_${idx}`)) {
      idx += 1;
    }
    const actLabel = actuators[0]?.label ?? actuators[0]?.name ?? "执行器 #1";
    const bindings = matchActuatorsForLoop(
      { actuatorIndex: defaultActIdx, sign: 1, actuatorPattern: "single" },
      actuators,
    );
    const created: PidControlLoop = {
      id: `pid_loop_${idx}`,
      enabled: true,
      label: `${meta.shortLabel} → ${actLabel}`,
      sensorMetric: defaultMetric,
      setpoint: meta.defaultSetpoint,
      kp: defaultMetric === "pitch_deg" || defaultMetric === "roll_deg" ? 0.05 : 4.0,
      ki: defaultMetric === "pitch_deg" || defaultMetric === "roll_deg" ? 0.005 : 1.0,
      kd: defaultMetric === "pitch_deg" || defaultMetric === "roll_deg" ? 0.015 : 0.8,
      actuatorIndex: defaultActIdx,
      actuatorPattern: "single",
      ...(bindings.length > 0 ? { actuatorBindings: [...bindings] } : {}),
      sign: defaultMetric === "pitch_deg" || defaultMetric === "roll_deg" ? -1 : 1,
      integralLimit: 10,
    };

    onChange({
      ...config,
      enabled: true,
      loops: [...config.loops, created],
    });
  }

  function handleRemoveLoop(loopId: string) {
    onChange({
      ...config,
      loops: config.loops.filter((l) => l.id !== loopId),
    });
  }

  return (
    <section
      aria-label="神经闭环控制工作台"
      className={`rounded-md border border-primary/30 bg-background/60 p-2.5 text-xs ${className}`.trim()}
    >
      {/* Header bar */}
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold text-foreground hover:text-primary"
        >
          {expanded ? (
            <ChevronDown className="size-3.5 shrink-0 text-primary" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <Cpu className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">神经闭环控制 · 传感器 → PID → 执行器</span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {config.loops.length > 0 && (
            <span
              className={`mono rounded px-1.5 py-0.5 text-[10px] font-medium ${
                config.enabled && activeOnlineCount > 0
                  ? "bg-emerald-500/15 text-emerald-300"
                  : config.enabled
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {config.enabled ? `${activeOnlineCount}/${config.loops.length}路` : "OFF"}
            </span>
          )}
          <Button
            size="sm"
            variant={config.enabled ? "default" : "outline"}
            className="h-6 px-2 text-[10.5px]"
            onClick={() => {
              if (!config.enabled && config.loops.length === 0 && presets.length > 0) {
                const preferred = presets.find((p) => p.recommended) ?? presets[0]!;
                onChange({
                  ...preferred.config,
                  ...(config.virtualBenchSensor ? { virtualBenchSensor: true } : {}),
                });
                setExpanded(true);
                return;
              }
              onChange({ ...config, enabled: !config.enabled });
            }}
          >
            {config.enabled ? "闭环 ON" : "闭环 OFF"}
          </Button>
        </div>
      </div>

      {!expanded ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10.5px] text-muted-foreground">
          <span>{effectiveCapabilities.summaryStatusLabel}</span>
          <span>·</span>
          <span>
            {config.loops.length === 0
              ? "点击展开选择一键闭环预设或自建 PID 通道"
              : `已配 ${config.loops.length} 条控制回路`}
          </span>
        </div>
      ) : (
        <div className="mt-2.5 space-y-2.5 border-t border-border/60 pt-2.5">
          {/* Mounted Sensor Hardware Badges */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                传感状态：{effectiveCapabilities.summaryStatusLabel}
              </span>
              <div className="flex items-center gap-1.5">
                {hasMissingPhysicalSensor && (
                  <button
                    type="button"
                    title="未装实体传感器时临时开启虚拟台架观测信号用于调参测试"
                    onClick={() =>
                      onChange({
                        ...config,
                        virtualBenchSensor: !config.virtualBenchSensor,
                      })
                    }
                    className={`rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                      config.virtualBenchSensor
                        ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                        : "border-border bg-background/80 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {config.virtualBenchSensor ? "台架虚拟传感: 开" : "借用台架传感"}
                  </button>
                )}
                {hasMissingPhysicalSensor && onBackToBuild && (
                  <button
                    type="button"
                    onClick={onBackToBuild}
                    className="text-[10.5px] text-primary hover:underline"
                  >
                    去加装传感器
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1">
              {renderSensorBadge(effectiveCapabilities.imu)}
              {renderSensorBadge(effectiveCapabilities.altimeter)}
              {renderSensorBadge(effectiveCapabilities.encoder)}
            </div>
          </div>

          {/* 1-Click Starter Presets */}
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-muted-foreground">
              一键神经闭环预设
            </span>
            <div className="flex flex-wrap gap-1">
              {presets.map((preset) => {
                const isSelected = config.presetId === preset.id && config.enabled;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={`${preset.title}：${preset.summary}`}
                    onClick={() =>
                      onChange({
                        ...preset.config,
                        ...(config.virtualBenchSensor ? { virtualBenchSensor: true } : {}),
                      })
                    }
                    className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      isSelected
                        ? "border-primary bg-primary/20 text-primary"
                        : preset.recommended
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                          : "border-border bg-background/80 text-foreground hover:border-primary/50"
                    }`}
                  >
                    {preset.title}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active PID Loop Rows */}
          <div className="space-y-2">
            {config.loops.length === 0 ? (
              <p className="rounded border border-dashed bg-background/40 p-2 text-[11px] text-muted-foreground">
                暂未配置闭环回路。点击上方一键预设，或点下方「+ 新增闭环通道」将传感器指标连入 PID 执行器。
              </p>
            ) : (
              config.loops.map((loop) => {
                const meta = SENSOR_METRIC_CATALOG[loop.sensorMetric];
                const hw = meta.hardwareKind;
                const sensorOnline =
                  hw === "imu"
                    ? effectiveCapabilities.hasImu
                    : hw === "altimeter"
                      ? effectiveCapabilities.hasAltimeter
                      : effectiveCapabilities.hasEncoder;
                const live = telemetryByLoopId.get(loop.id);
                const pill = statusPillMeta(loop, config.enabled, live, sensorOnline);
                const measuredVal = live ? live.measured : observation ? observation[loop.sensorMetric] : null;
                const diagnosticMsg =
                  live?.diagnostic ?? (!sensorOnline && config.enabled && loop.enabled ? meta.missingDiagnostic : undefined);

                return (
                  <div
                    key={loop.id}
                    className="space-y-1.5 rounded-md border bg-background/75 p-2"
                  >
                    {/* Row 1: Toggle, Label, Status, Delete */}
                    <div className="flex items-center justify-between gap-1.5">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={loop.enabled}
                          onChange={(e) =>
                            updateLoop(loop.id, (prev) => ({
                              ...prev,
                              enabled: e.currentTarget.checked,
                            }))
                          }
                          className="accent-primary"
                        />
                        <span className="truncate text-[11.5px] font-semibold text-foreground">
                          {loop.label}
                        </span>
                      </label>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className={`rounded border px-1.5 py-0.2 text-[10px] ${pill.cls}`}>
                          {pill.text}
                        </span>
                        <button
                          type="button"
                          aria-label={`删除闭环通道 ${loop.label}`}
                          onClick={() => handleRemoveLoop(loop.id)}
                          className="rounded p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    </div>

                    {/* Row 2: [传感器指标] -> [目标执行器] + Polarity */}
                    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-1">
                      <select
                        aria-label={`${loop.label} 传感器指标`}
                        value={loop.sensorMetric}
                        onChange={(e) => {
                          const nextMetric = e.currentTarget.value as SensorMetric;
                          const nextMeta = SENSOR_METRIC_CATALOG[nextMetric];
                          updateLoop(loop.id, (prev) => ({
                            ...prev,
                            sensorMetric: nextMetric,
                            setpoint: nextMeta.defaultSetpoint,
                            label: `${nextMeta.shortLabel} → 闭环控制`,
                          }));
                        }}
                        className="h-6 min-w-0 rounded border bg-background px-1 text-[11px]"
                      >
                        {SENSOR_METRICS.map((m) => (
                          <option key={m} value={m}>
                            {SENSOR_METRIC_CATALOG[m].shortLabel} ({SENSOR_METRIC_CATALOG[m].unit})
                          </option>
                        ))}
                      </select>

                      <span className="text-[10px] text-muted-foreground">→</span>

                      <select
                        aria-label={`${loop.label} 目标执行器`}
                        value={encodeActuatorSelectValue(loop)}
                        onChange={(e) => {
                          const rawVal = e.currentTarget.value;
                          if (rawVal.startsWith("pattern:")) {
                            const pat = rawVal.slice("pattern:".length) as ActuatorSemanticPattern;
                            const bindings = matchActuatorsForLoop(
                              {
                                actuatorIndex: loop.actuatorIndex,
                                sign: loop.sign,
                                actuatorPattern: pat,
                              },
                              actuators,
                            );
                            updateLoop(loop.id, (prev) => ({
                              ...prev,
                              actuatorPattern: pat,
                              actuatorIndex: bindings[0]?.actuatorIndex ?? prev.actuatorIndex,
                              actuatorBindings: [...bindings],
                            }));
                          } else {
                            const actIdx = Number(rawVal.slice("idx:".length));
                            updateLoop(loop.id, (prev) => ({
                              ...prev,
                              actuatorPattern: "single",
                              actuatorIndex: actIdx,
                              actuatorBindings:
                                actIdx >= 0 ? [{ actuatorIndex: actIdx, sign: prev.sign }] : [],
                            }));
                          }
                        }}
                        className="h-6 min-w-0 rounded border bg-background px-1 text-[11px]"
                      >
                        {actuators.length === 0 && <option value="idx:0">暂无执行器</option>}
                        {actuators.map((act, idx) => (
                          <option key={`${act.name}_${idx}`} value={`idx:${idx}`}>
                            #{idx + 1} {act.label ?? act.name} ({act.unit})
                          </option>
                        ))}
                        {actuators.length > 0 && (
                          <optgroup label="多执行器协同映射">
                            {MULTI_PATTERN_OPTIONS.map((pat) => (
                              <option key={pat} value={`pattern:${pat}`}>
                                {ACTUATOR_PATTERN_LABELS[pat]}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>

                      <button
                        type="button"
                        title="切换执行器反馈极性 (+1 正向 / -1 反向)"
                        onClick={() =>
                          updateLoop(loop.id, (prev) => {
                            const nextSign: 1 | -1 = prev.sign === 1 ? -1 : 1;
                            const bindings = matchActuatorsForLoop(
                              {
                                actuatorIndex: prev.actuatorIndex,
                                sign: nextSign,
                                actuatorPattern: prev.actuatorPattern,
                              },
                              actuators,
                            );
                            return {
                              ...prev,
                              sign: nextSign,
                              ...(bindings.length > 0 ? { actuatorBindings: [...bindings] } : {}),
                            };
                          })
                        }
                        className="mono h-6 rounded border bg-background px-1.5 text-[10.5px] font-semibold text-primary hover:bg-primary/10"
                      >
                        {loop.sign > 0 ? "+1" : "-1"}
                      </button>
                    </div>

                    {/* Row 3: [目标值 Setpoint] -> [Kp / Ki / Kd] -> [基准 Trim] */}
                    <div className="grid grid-cols-5 gap-1">
                      <label className="block">
                        <span className="block truncate text-[9.5px] text-muted-foreground">
                          目标({meta.unit})
                        </span>
                        <input
                          type="number"
                          aria-label={`${loop.label} 目标值 Setpoint`}
                          step={meta.setpointStep}
                          value={loop.setpoint}
                          onChange={(e) => {
                            const v = Number(e.currentTarget.value);
                            if (Number.isFinite(v)) {
                              updateLoop(loop.id, (prev) => ({ ...prev, setpoint: v }));
                            }
                          }}
                          className="mono h-6 w-full rounded border bg-background px-1 text-[11px]"
                        />
                      </label>

                      <label className="block">
                        <span className="block text-[9.5px] text-muted-foreground">Kp</span>
                        <input
                          type="number"
                          aria-label={`${loop.label} Kp`}
                          min={0}
                          step={0.05}
                          value={loop.kp}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.currentTarget.value));
                            if (Number.isFinite(v)) {
                              updateLoop(loop.id, (prev) => ({ ...prev, kp: v }));
                            }
                          }}
                          className="mono h-6 w-full rounded border bg-background px-1 text-[11px]"
                        />
                      </label>

                      <label className="block">
                        <span className="block text-[9.5px] text-muted-foreground">Ki</span>
                        <input
                          type="number"
                          aria-label={`${loop.label} Ki`}
                          min={0}
                          step={0.02}
                          value={loop.ki}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.currentTarget.value));
                            if (Number.isFinite(v)) {
                              updateLoop(loop.id, (prev) => ({ ...prev, ki: v }));
                            }
                          }}
                          className="mono h-6 w-full rounded border bg-background px-1 text-[11px]"
                        />
                      </label>

                      <label className="block">
                        <span className="block text-[9.5px] text-muted-foreground">Kd</span>
                        <input
                          type="number"
                          aria-label={`${loop.label} Kd`}
                          min={0}
                          step={0.02}
                          value={loop.kd}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.currentTarget.value));
                            if (Number.isFinite(v)) {
                              updateLoop(loop.id, (prev) => ({ ...prev, kd: v }));
                            }
                          }}
                          className="mono h-6 w-full rounded border bg-background px-1 text-[11px]"
                        />
                      </label>

                      <label className="block">
                        <span className="block truncate text-[9.5px] text-muted-foreground">
                          前馈Trim
                        </span>
                        <input
                          type="number"
                          aria-label={`${loop.label} 前馈基准`}
                          step={0.5}
                          placeholder="跟随滑块"
                          value={loop.trimBase ?? ""}
                          onChange={(e) => {
                            const raw = e.currentTarget.value.trim();
                            if (raw === "") {
                              updateLoop(loop.id, (prev) => {
                                const { trimBase: _omitted, ...rest } = prev;
                                void _omitted;
                                return rest;
                              });
                              return;
                            }
                            const v = Number(raw);
                            if (Number.isFinite(v)) {
                              updateLoop(loop.id, (prev) => ({ ...prev, trimBase: v }));
                            }
                          }}
                          className="mono h-6 w-full rounded border bg-background px-1 text-[11px]"
                        />
                      </label>
                    </div>

                    {/* Row 4: Live Micro-Readout (实测值 vs 目标值 / 输出修正) */}
                    {diagnosticMsg ? (
                      <div
                        role="status"
                        className="rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10.5px] text-rose-200"
                      >
                        ⚠️ {diagnosticMsg}（输出修正 0）
                      </div>
                    ) : measuredVal !== null ? (
                      <div className="mono flex flex-wrap items-center justify-between gap-1 rounded border border-border/70 bg-background/60 px-2 py-1 text-[10.5px]">
                        <span className="text-muted-foreground">
                          实测 <strong className="text-sky-300">{fmtVal(measuredVal)}</strong> vs 目标{" "}
                          <strong className="text-foreground">{fmtVal(loop.setpoint)}</strong>{" "}
                          {meta.unit}
                        </span>
                        <span className="text-emerald-300">
                          输出修正 {fmtSigned(live?.outputDelta ?? 0)}
                        </span>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}

            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 w-full text-[11px]"
              onClick={handleAddLoop}
            >
              <Plus className="size-3.5" /> 新增闭环通道
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

export default SensorControlPanel;
