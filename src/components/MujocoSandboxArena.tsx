import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Blocks,
  Code,
  Compass,
  Download,
  Gamepad2,
  GitCompareArrows,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Wind,
  X,
} from "lucide-react";
import { createEnergyRuntimeState } from "@contracts/energy-ports";
import type {
  ClosedLoopStabilizerConfig,
  ImportedModelInfo,
  ImportedRunSettings,
  ImportedSample,
} from "@contracts/imported-physics";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import {
  ARENA_PRESETS,
  compileAssemblyToMujoco,
  inferDefaultArenaAndMobility,
  type ArenaPresetId,
} from "@contracts/mujoco-compiler";
import {
  createEmptyControlWiringConfig,
  withVirtualBenchSensor,
  type ControlWiringConfig,
  type MountedSensorCapabilities,
} from "@contracts/sensor-control";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadBlob } from "@/lib/download";
import { loadImportedPhysics, type ImportedPhysics } from "@/lib/imported-physics";
import { EnergyTelemetryStrip } from "./EnergyTelemetryStrip";
import PhysicsModelCard from "./PhysicsModelCard";
import PhysicsScene from "./PhysicsScene";
import RoverDriveTrial from "./RoverDriveTrial";
import { SensorControlPanel } from "./SensorControlPanel";

export interface MujocoSandboxArenaProps {
  roverFocus?: boolean;
  currentWorkspace: TwinWorkspace;
  currentAssembly: MechanicalAssembly;
  onBackToBuild: () => void;
  onOpenTemplates: () => void;
  onChangeBaseMobility?: (mobility: "fixed" | "free") => void;
}

interface LoadedSimState {
  readonly key: string;
  readonly info: ImportedModelInfo;
  readonly samples: ImportedSample[];
  readonly runUsed: ImportedRunSettings;
}

interface BaselineRunSnapshot {
  readonly label: string;
  readonly pointsM: ReadonlyArray<readonly [number, number, number]>;
  readonly deltaXMm: number;
  readonly deltaZMm: number;
  readonly peakZMm: number;
}

function fmtDisplacement(mm: number): string {
  const sign = mm >= 0 ? "+" : "-";
  const abs = Math.abs(mm);
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(2)} m`;
  return `${sign}${abs.toFixed(1)} mm`;
}

export default function MujocoSandboxArena({
  roverFocus = false,
  currentWorkspace,
  currentAssembly,
  onBackToBuild,
  onOpenTemplates,
  onChangeBaseMobility,
}: MujocoSandboxArenaProps) {
  const [showFullArena, setShowFullArena] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const focusedTrial = roverFocus && !showFullArena;
  const [arenaOverride, setArenaOverride] = useState<ArenaPresetId | null>(null);
  const [mobilityOverride, setMobilityOverride] = useState<"fixed" | "free" | null>(null);
  const [manualCtrls, setManualCtrls] = useState<number[] | null>(null);
  const [controlMode, setControlMode] = useState<"batch" | "live">("batch");
  const [stabilizerMode, setStabilizerMode] = useState<ClosedLoopStabilizerConfig["mode"]>("off");
  const [targetAltM, setTargetAltM] = useState(1.1);
  const [controlWiringByAsm, setControlWiringByAsm] = useState<Record<string, ControlWiringConfig>>({});
  const [showContacts, setShowContacts] = useState(true);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [simState, setSimState] = useState<LoadedSimState | null>(null);
  const [liveTrail, setLiveTrail] = useState<ImportedSample[]>([]);
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [focusToken, setFocusToken] = useState(1);
  const [xmlOpen, setXmlOpen] = useState(false);
  const [baseline, setBaseline] = useState<BaselineRunSnapshot | null>(null);
  const [perturbRemainFrames, setPerturbRemainFrames] = useState(0);

  const engineRef = useRef<ImportedPhysics | null>(null);
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const perturbFramesRef = useRef(0);
  const sliderValuesRef = useRef<number[]>([]);
  const stabilizerRef = useRef<ClosedLoopStabilizerConfig>({ mode: "off" });
  const controlWiringRef = useRef<ControlWiringConfig>(createEmptyControlWiringConfig());
  const sensorCapsRef = useRef<MountedSensorCapabilities | undefined>(undefined);

  const isEmpty = currentAssembly.nodes.length === 0;

  const inferredDefaults = useMemo(
    () =>
      isEmpty
        ? { arena: "lab_floor" as ArenaPresetId, baseMobility: "fixed" as const }
        : inferDefaultArenaAndMobility(currentWorkspace, currentAssembly),
    [isEmpty, currentWorkspace, currentAssembly],
  );

  const effectiveArena = focusedTrial ? "flat_ramp" : arenaOverride ?? inferredDefaults.arena;
  const effectiveMobility = mobilityOverride ?? inferredDefaults.baseMobility;

  const displayAssembly = useMemo(
    () =>
      currentAssembly.baseMobility === effectiveMobility
        ? currentAssembly
        : { ...currentAssembly, baseMobility: effectiveMobility },
    [currentAssembly, effectiveMobility],
  );

  const compilation = useMemo(() => {
    if (isEmpty) {
      return { ok: false as const, empty: true as const, key: "empty", error: "" };
    }
    try {
      const result = compileAssemblyToMujoco(currentWorkspace, currentAssembly, {
        arena: effectiveArena,
        baseMobility: effectiveMobility,
      });
      return {
        ok: true as const,
        empty: false as const,
        key: focusedTrial ? result.xml : `${effectiveArena}:${effectiveMobility}:${currentAssembly.id}:${currentAssembly.nodes.length}:${result.xml.length}:${result.stats.equalityCount}`,
        result,
      };
    } catch (cause) {
      return {
        ok: false as const,
        empty: false as const,
        key: `err:${currentAssembly.id}`,
        error: cause instanceof Error ? cause.message : "装配尚未闭环，无法编译为 MuJoCo 物理模型。",
      };
    }
  }, [isEmpty, currentWorkspace, currentAssembly, effectiveArena, effectiveMobility, focusedTrial]);

  const sliderValues = useMemo(() => {
    if (!compilation.ok) return [];
    if (manualCtrls && manualCtrls.length === compilation.result.actuatorMeta.length) {
      return manualCtrls;
    }
    const seq = compilation.result.recommendedRun.sequence;
    if (seq && seq.length > 0) return [...seq.at(-1)!.controls];
    return [...compilation.result.recommendedRun.controls];
  }, [compilation, manualCtrls]);

  useEffect(() => {
    sliderValuesRef.current = sliderValues;
  }, [sliderValues]);

  useEffect(() => {
    stabilizerRef.current = {
      mode: stabilizerMode,
      targetAltitudeM: targetAltM,
      targetSpeedMS: 0.36,
    };
  }, [stabilizerMode, targetAltM]);

  const controlWiring = useMemo(
    () => controlWiringByAsm[currentAssembly.id] ?? createEmptyControlWiringConfig(),
    [controlWiringByAsm, currentAssembly.id],
  );

  const effectiveSensorCapabilities = useMemo(
    () =>
      compilation.ok
        ? withVirtualBenchSensor(
            compilation.result.sensorCapabilities,
            Boolean(controlWiring.virtualBenchSensor),
          )
        : undefined,
    [compilation, controlWiring.virtualBenchSensor],
  );

  useEffect(() => {
    controlWiringRef.current = controlWiring;
    sensorCapsRef.current = effectiveSensorCapabilities;
  }, [controlWiring, effectiveSensorCapabilities]);

  // Keyboard listener for live WASD + Space driving
  useEffect(() => {
    if (controlMode !== "live") {
      pressedKeysRef.current.clear();
      return;
    }
    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      const tag = el?.tagName?.toLowerCase();
      return tag === "input" || tag === "select" || tag === "textarea" || Boolean(el?.isContentEditable);
    };
    const onDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", " "].includes(k)) {
        if (k === " ") e.preventDefault();
        pressedKeysRef.current.add(k);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      pressedKeysRef.current.delete(e.key.toLowerCase());
    };
    const onBlur = () => pressedKeysRef.current.clear();

    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [controlMode]);

  // Spawn Worker and execute initial MuJoCo integration whenever compiled model changes
  useEffect(() => {
    let alive = true;
    const ac = new AbortController();

    queueMicrotask(async () => {
      if (!alive) return;
      if (compilation.empty) {
        engineRef.current?.dispose();
        engineRef.current = null;
        setSimState(null);
        setLiveTrail([]);
        setErrorMsg("");
        setStatus("ready");
        return;
      }
      if (!compilation.ok) {
        setStatus("error");
        setErrorMsg(compilation.error);
        setSimState(null);
        setLiveTrail([]);
        return;
      }

      setStatus("loading");
      setErrorMsg("");
      if (focusedTrial) setSimState(null);
      try {
        const engine = await loadImportedPhysics(compilation.result.bundle, ac.signal);
        if (!alive) {
          engine.dispose();
          return;
        }
        engineRef.current?.dispose();
        engineRef.current = engine;
        const runSettings = compilation.result.recommendedRun;
        const samples = focusedTrial ? [] : await engine.run(runSettings);
        if (!alive) return;
        setSimState({
          key: compilation.key,
          info: engine.info,
          samples,
          runUsed: runSettings,
        });
        setLiveTrail(samples.slice(0, 1));
        setManualCtrls(null);
        setFrameIdx(0);
        setPlaying(!focusedTrial);
        setFocusToken((n) => n + 1);
        setStatus("ready");
      } catch (cause) {
        if (!alive || ac.signal.aborted) return;
        setErrorMsg(cause instanceof Error ? cause.message : "MuJoCo 仿真线程执行失败。");
        setStatus("error");
      }
    });

    return () => {
      alive = false;
      ac.abort();
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [compilation, focusedTrial, loadAttempt]);

  // Batch playback timer
  const totalSamples = simState?.samples.length ?? 0;
  useEffect(() => {
    if (controlMode !== "batch" || !playing || status !== "ready" || totalSamples < 2) return;
    const id = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % totalSamples);
    }, 32);
    return () => window.clearInterval(id);
  }, [controlMode, playing, status, totalSamples]);

  // Real-time In-the-Loop stepping loop
  useEffect(() => {
    if (controlMode !== "live" || status !== "ready" || !compilation.ok || !engineRef.current?.liveStep) {
      return;
    }
    let active = true;
    let rafId = 0;
    const engine = engineRef.current;
    const dt = simState?.info.timestepS ?? 0.002;
    const stepsPerFrame = Math.max(1, Math.min(20, Math.round(0.016 / dt)));
    const recRun = compilation.result.recommendedRun;
    const actMeta = compilation.result.actuatorMeta;
    const massKg = Math.max(0.25, compilation.result.stats.totalMassKg);

    const buildEffectiveLiveControls = (): number[] => {
      const base = [...sliderValuesRef.current];
      const keys = pressedKeysRef.current;
      if (keys.size === 0) return base;

      const fwd = (keys.has("w") ? 1 : 0) - (keys.has("s") ? 1 : 0);
      const turn = (keys.has("a") ? 1 : 0) - (keys.has("d") ? 1 : 0);
      const boost = keys.has(" ");

      actMeta.forEach((act, idx) => {
        const [lo, hi] = act.range;
        if (act.mode === "thrust" && boost) {
          base[idx] = Math.min(hi, lo + 0.85 * (hi - lo));
        } else if (act.mode === "velocity") {
          if (boost && effectiveArena === "launch_complex") {
            const sign = (base[idx] ?? 1) < 0 ? -1 : 1;
            base[idx] = Math.max(lo, Math.min(hi, sign * hi * 0.82));
          } else if (fwd !== 0 || turn !== 0) {
            const isLeft = act.name.toLowerCase().includes("fl") || act.name.toLowerCase().includes("rl") || idx % 2 === 0;
            const omega = fwd * 14 + (isLeft ? -turn * 6 : turn * 6);
            base[idx] = Math.max(lo, Math.min(hi, omega));
          }
        } else if (act.mode === "actuated" && act.unit === "rad" && (fwd !== 0 || turn !== 0)) {
          const span = (hi - lo) * 0.42;
          base[idx] = Math.max(lo, Math.min(hi, (idx % 2 === 0 ? fwd : turn) * span));
        }
      });
      return base;
    };

    const loop = async () => {
      if (!active || !playing) return;
      try {
        let perturbForceWorldN: [number, number, number] | undefined;
        if (perturbFramesRef.current > 0) {
          perturbFramesRef.current -= 1;
          setPerturbRemainFrames(perturbFramesRef.current);
          perturbForceWorldN = [massKg * 3.8, 0, 0];
        }
        const nextSample = await engine.liveStep!({
          steps: stepsPerFrame,
          controls: buildEffectiveLiveControls(),
          pointId: recRun.pointId,
          ...(recRun.referencePointId ? { referencePointId: recRun.referencePointId } : {}),
          ...(perturbForceWorldN ? { perturbForceWorldN } : {}),
          stabilizer: stabilizerRef.current,
          controlWiring: controlWiringRef.current,
          ...(sensorCapsRef.current ? { sensorCapabilities: sensorCapsRef.current } : {}),
        });
        if (!active) return;
        setLiveTrail((prev) => (prev.length >= 240 ? [...prev.slice(-239), nextSample] : [...prev, nextSample]));
      } catch {
        // Ignore transient cancellation on mode switch
      }
      if (active && playing) {
        rafId = window.requestAnimationFrame(() => void loop());
      }
    };

    if (playing) {
      rafId = window.requestAnimationFrame(() => void loop());
    }

    return () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [controlMode, playing, status, compilation, simState?.info.timestepS, effectiveArena]);

  async function switchToLiveMode() {
    if (!compilation.ok || !engineRef.current?.liveReset) return;
    setErrorMsg("");
    try {
      const rec = compilation.result.recommendedRun;
      const initialSample = await engineRef.current.liveReset({
        pointId: rec.pointId,
        ...(rec.referencePointId ? { referencePointId: rec.referencePointId } : {}),
      });
      setLiveTrail([initialSample]);
      setControlMode("live");
      setPlaying(true);
    } catch (cause) {
      setErrorMsg(cause instanceof Error ? cause.message : "切换实时在环模式失败。");
    }
  }

  async function resetLiveSession() {
    if (!compilation.ok || !engineRef.current?.liveReset) return;
    try {
      const rec = compilation.result.recommendedRun;
      const initialSample = await engineRef.current.liveReset({
        pointId: rec.pointId,
        ...(rec.referencePointId ? { referencePointId: rec.referencePointId } : {}),
      });
      perturbFramesRef.current = 0;
      setPerturbRemainFrames(0);
      setLiveTrail([initialSample]);
      setPlaying(true);
    } catch (cause) {
      setErrorMsg(cause instanceof Error ? cause.message : "重置实时物理场失败。");
    }
  }

  function triggerImpulsePerturbation() {
    perturbFramesRef.current = 12;
    setPerturbRemainFrames(12);
    if (controlMode !== "live") {
      void switchToLiveMode();
    }
  }

  async function runWithSettings(nextSettings: ImportedRunSettings) {
    const engine = engineRef.current;
    if (!compilation.ok || !engine) return;
    setControlMode("batch");
    setStatus("loading");
    setErrorMsg("");
    try {
      const samples = await engine.run(nextSettings);
      if (engine !== engineRef.current) return;
      setSimState({
        key: compilation.key,
        info: engine.info,
        samples,
        runUsed: nextSettings,
      });
      setFrameIdx(0);
      setPlaying(!focusedTrial || !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      setStatus("ready");
    } catch (cause) {
      if (engine !== engineRef.current) return;
      setErrorMsg(cause instanceof Error ? cause.message : "物理步进求解失败。");
      setStatus("error");
    }
  }

  function handleExportXml() {
    if (!compilation.ok) return;
    downloadBlob(
      compilation.result.xml,
      `${currentAssembly.id}-${effectiveArena}.xml`,
      "application/xml;charset=utf-8",
    );
  }

  function handleChangeMobility(next: "fixed" | "free") {
    setMobilityOverride(next);
    onChangeBaseMobility?.(next);
  }

  const activeSamplesList = useMemo(
    () => (controlMode === "live" ? liveTrail : (simState?.samples ?? [])),
    [controlMode, liveTrail, simState?.samples],
  );

  const activeSample =
    controlMode === "live"
      ? liveTrail.at(-1) ?? simState?.info.initial
      : simState && simState.samples.length > 0
        ? simState.samples[Math.min(frameIdx, simState.samples.length - 1)]!
        : simState?.info.initial;

  const fallbackEnergySnapshot = useMemo(
    () => (compilation.ok ? createEnergyRuntimeState(compilation.result.energyTopology).lastSnapshot : null),
    [compilation],
  );

  const activeEnergySnapshot = activeSample?.energy ?? fallbackEnergySnapshot;

  const contactStats = useMemo(() => {
    const list = activeSample?.contacts ?? [];
    if (list.length === 0) return null;
    const totalNormalN = list.reduce((sum, c) => sum + c.normalForceN, 0);
    const slipCount = list.filter((c) => c.slipping).length;
    const maxRatio = Math.max(...list.map((c) => c.frictionRatio));
    return { count: list.length, totalNormalN, slipCount, maxRatio };
  }, [activeSample]);

  const telemetry = useMemo(() => {
    if (activeSamplesList.length < 2) return null;
    const first = activeSamplesList[0]!;
    const last = activeSamplesList.at(-1)!;
    const deltaXMm = (last.pointM[0] - first.pointM[0]) * 1000;
    const deltaZMm = (last.pointM[2] - first.pointM[2]) * 1000;
    const peakZMm = Math.max(...activeSamplesList.map((s) => (s.pointM[2] - first.pointM[2]) * 1000));

    let payloadLiftMm: number | null = null;
    let payloadSlideMm: number | null = null;
    if (first.referenceM && last.referenceM) {
      payloadLiftMm = (last.referenceM[2] - first.referenceM[2]) * 1000;
      payloadSlideMm = (last.referenceM[0] - first.referenceM[0]) * 1000;
    }

    return {
      durationS: last.timeS,
      deltaXMm,
      deltaZMm,
      peakZMm,
      payloadLiftMm,
      payloadSlideMm,
    };
  }, [activeSamplesList]);

  const supportsAerialHover =
    compilation.ok &&
    effectiveMobility === "free" &&
    (compilation.result.motorCouplings.length > 0 ||
      compilation.result.actuatorMeta.some((a) => a.mode === "thrust"));

  const supportsRoverCruise =
    compilation.ok &&
    effectiveMobility === "free" &&
    !supportsAerialHover &&
    compilation.result.actuatorMeta.some((a) => a.mode === "velocity");

  if (isEmpty) {
    return (
      <div className="surface flex flex-1 items-center justify-center p-6">
        <div className="max-w-md space-y-3 rounded-lg border border-dashed border-primary/40 bg-background/60 p-6 text-center">
          <h2 className="text-base font-semibold text-foreground">当前画布还没有零件（0 件）</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            放置至少 1 个零件，或者从起点样机库直接载入成品原型，即可编译为 MJCF 并运行真实 MuJoCo 刚体动力学仿真。
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button size="sm" className="h-8 text-xs" onClick={onBackToBuild}>
              <Blocks className="size-3.5" /> ← 去拼装设计放零件
            </Button>
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={onOpenTemplates}>
              <Compass className="size-3.5" /> 浏览成品样机 →
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (focusedTrial) {
    const trial = simState?.key === compilation.key ? simState : null;
    return (
      <RoverDriveTrial key={compilation.key} compiled={compilation.ok ? compilation.result : undefined}
        model={trial?.info} samples={trial?.samples} lastRun={trial?.runUsed}
        status={status} error={compilation.ok ? errorMsg : compilation.error}
        frame={frameIdx} playing={playing} fixedBase={effectiveMobility === "fixed"}
        onRun={runWithSettings} onRetry={() => setLoadAttempt((n) => n + 1)}
        onTogglePlay={() => setPlaying((on) => !on)}
        onSeek={(index) => { setPlaying(false); setFrameIdx(index); }}
        onBack={onBackToBuild} onFullArena={() => setShowFullArena(true)} />
    );
  }

  return (
    <>
    {roverFocus && <button type="button" autoFocus className="inline-flex min-h-9 items-center gap-2 self-start px-2 text-sm text-primary" onClick={() => {
      setControlMode("batch");
      setShowFullArena(false);
    }}><ArrowLeft className="size-4" /> 返回轮速试车</button>}
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto md:grid-cols-2 lg:grid-cols-[16.5rem_minmax(0,1fr)_16.5rem] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden xl:grid-cols-[18.5rem_minmax(0,1fr)_18.5rem]">
      {/* Left Pane: Testbed Environment, Closed-Loop Autopilot & Motor Sliders */}
      <aside
        aria-label="试车控制台"
        className="surface flex min-w-0 flex-col gap-3 p-3 text-xs lg:col-start-1 lg:row-start-1 lg:overflow-y-auto"
      >
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <Button size="sm" variant="outline" className="h-8 px-2 text-xs" onClick={onBackToBuild}>
              <ArrowLeft className="size-3.5" /> 返回拼装
            </Button>
            <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={onOpenTemplates}>
              <Compass className="size-3.5" /> 换其他样机
            </Button>
          </div>

          <div className="rounded-md border bg-background/50 px-2.5 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-semibold text-foreground">{currentAssembly.name}</span>
              <span className="shrink-0 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                {currentAssembly.nodes.length}件
              </span>
            </div>
          </div>

          {/* Batch vs Real-Time Interactive Mode Switcher */}
          <div role="group" aria-label="仿真运行模式" className="grid grid-cols-2 gap-1 rounded-md border bg-background/60 p-0.5">
            <Button
              size="sm"
              variant={controlMode === "batch" ? "default" : "ghost"}
              className="h-7 px-2 text-xs"
              onClick={() => setControlMode("batch")}
            >
              <Play className="size-3" /> 剧本回放
            </Button>
            <Button
              size="sm"
              variant={controlMode === "live" ? "default" : "ghost"}
              className="h-7 px-2 text-xs"
              disabled={status !== "ready"}
              onClick={() => void switchToLiveMode()}
            >
              <Gamepad2 className="size-3.5" /> 实时在环
            </Button>
          </div>

          {controlMode === "live" && (
            <div className="space-y-2 rounded-md border border-primary/35 bg-primary/[0.06] p-2">
              <p className="text-[11px] leading-snug text-muted-foreground">
                键盘 <kbd className="rounded border px-1">W/A/S/D</kbd> 控向/驱动 ·{" "}
                <kbd className="rounded border px-1">空格</kbd> 油门全开 · 拖滑块即时响应
              </p>

              {(supportsAerialHover || supportsRoverCruise) && (
                <div className="space-y-1.5 border-t border-primary/20 pt-1.5">
                  <Button
                    size="sm"
                    variant={stabilizerMode !== "off" ? "default" : "outline"}
                    className="h-7 w-full justify-between px-2 text-[11px]"
                    onClick={() =>
                      setStabilizerMode((prev) =>
                        prev !== "off" ? "off" : supportsAerialHover ? "attitude_hover" : "cruise_speed",
                      )
                    }
                  >
                    <span className="flex items-center gap-1">
                      <ShieldCheck className="size-3.5" />
                      {supportsAerialHover ? "IMU 姿态+定高闭环" : "坡道定速巡航 PID"}
                    </span>
                    <span className="mono text-[10px]">{stabilizerMode !== "off" ? "ON" : "OFF"}</span>
                  </Button>
                  {supportsAerialHover && stabilizerMode === "attitude_hover" && (
                    <label className="block space-y-0.5">
                      <div className="flex justify-between text-[10.5px] text-muted-foreground">
                        <span>目标悬停高度</span>
                        <span className="mono text-primary">{targetAltM.toFixed(2)} m</span>
                      </div>
                      <input
                        type="range"
                        min={0.4}
                        max={2.4}
                        step={0.1}
                        value={targetAltM}
                        className="h-3.5 w-full accent-primary"
                        onChange={(e) => setTargetAltM(Number(e.currentTarget.value))}
                      />
                    </label>
                  )}
                </div>
              )}

              {effectiveMobility === "free" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 w-full text-[11px]"
                  onClick={triggerImpulsePerturbation}
                >
                  <Wind className="size-3.5 text-amber-300" />
                  {perturbRemainFrames > 0 ? "正在施加侧向冲击力…" : "施加侧风/横向扰动冲击"}
                </Button>
              )}
            </div>
          )}

          {/* Layer 3: Mountable Sensor & Closed-Loop PID Wiring Workbench (Progressive Disclosure) */}
          {compilation.ok && effectiveSensorCapabilities && (
            <SensorControlPanel
              capabilities={effectiveSensorCapabilities}
              actuators={compilation.result.actuatorMeta}
              config={controlWiring}
              onChange={(next) => {
                const wasActive = controlWiring.enabled && controlWiring.loops.length > 0;
                const nowActive = next.enabled && next.loops.length > 0;
                setControlWiringByAsm((prev) => ({
                  ...prev,
                  [currentAssembly.id]: next,
                }));
                if (!wasActive && nowActive && controlMode === "batch" && status === "ready") {
                  void switchToLiveMode();
                }
              }}
              telemetry={activeSample?.controlTelemetry}
              observation={activeSample?.sensorObservation ?? null}
              onBackToBuild={onBackToBuild}
              defaultExpanded={false}
            />
          )}
        </div>

        {/* Physical World & Root Mobility */}
        <div className="space-y-2.5 border-t pt-3">
          <div className="space-y-1">
            <label htmlFor="arena-select" className="font-semibold text-foreground">
              试炼物理场地（g = -9.81 m/s²）
            </label>
            <select
              id="arena-select"
              aria-label="选择试炼物理场地"
              className="h-8 w-full rounded-md border bg-background px-2 text-xs"
              value={effectiveArena}
              onChange={(e) => setArenaOverride(e.target.value as ArenaPresetId)}
            >
              {ARENA_PRESETS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <span className="font-semibold text-foreground">底座约束</span>
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                size="sm"
                variant={effectiveMobility === "fixed" ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => handleChangeMobility("fixed")}
              >
                🔩 固定基座
              </Button>
              <Button
                size="sm"
                variant={effectiveMobility === "free" ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => handleChangeMobility("free")}
              >
                🛞 6-DOF 自由
              </Button>
            </div>
          </div>
        </div>

        {/* Motor & Actuator Sliders */}
        {compilation.ok && compilation.result.actuatorMeta.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                电机与执行器 ({compilation.result.actuatorMeta.length})
              </span>
              <button
                type="button"
                className="text-[11px] text-primary hover:underline"
                onClick={() => {
                  setManualCtrls(null);
                  if (controlMode === "batch") {
                    void runWithSettings(compilation.result.recommendedRun);
                  }
                }}
              >
                恢复默认剧本
              </button>
            </div>

            {controlMode === "batch" && compilation.result.recommendedRun.sequence && manualCtrls === null && (
              <p className="text-[11px] text-emerald-300">
                正运行 {compilation.result.recommendedRun.sequence.length} 阶段推荐剧本 · 拖动滑块接管控制
              </p>
            )}

            <div className="space-y-2">
              {compilation.result.actuatorMeta.map((act, idx) => {
                const val = sliderValues[idx] ?? 0;
                const displayVal =
                  act.unit === "rad"
                    ? `${((val * 180) / Math.PI).toFixed(1)}°`
                    : act.unit === "m"
                      ? `${(val * 1000).toFixed(1)} mm`
                      : act.unit === "N"
                        ? `${val.toFixed(1)} N`
                        : `${val.toFixed(1)} rad/s`;
                return (
                  <label key={act.name} className="block space-y-1 rounded-md border bg-background/60 p-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium">{act.label}</span>
                      <span className="mono shrink-0 text-[11px] text-primary">{displayVal}</span>
                    </div>
                    <input
                      type="range"
                      min={act.range[0]}
                      max={act.range[1]}
                      step={(act.range[1] - act.range[0]) / 80}
                      value={val}
                      className="h-4 w-full accent-primary"
                      onChange={(e) => {
                        const num = Number(e.currentTarget.value);
                        setManualCtrls(() => {
                          const next = [...sliderValues];
                          next[idx] = num;
                          return next;
                        });
                      }}
                    />
                  </label>
                );
              })}
            </div>

            {controlMode === "batch" && (
              <div className="space-y-1.5">
                <Button
                  size="sm"
                  className="h-8 w-full text-xs"
                  disabled={status === "loading"}
                  onClick={() =>
                    void runWithSettings({
                      durationS: compilation.result.recommendedRun.durationS,
                      controls: sliderValues,
                      pointId: compilation.result.recommendedRun.pointId,
                      ...(compilation.result.recommendedRun.referencePointId
                        ? { referencePointId: compilation.result.recommendedRun.referencePointId }
                        : {}),
                      ...(controlWiring.enabled && controlWiring.loops.length > 0
                        ? { controlWiring, sensorCapabilities: effectiveSensorCapabilities }
                        : {}),
                    })
                  }
                >
                  <Play /> 按当前滑块重算轨迹
                </Button>
                {(compilation.result.energyTopology.hasPropellantTank ||
                  compilation.result.energyTopology.powerSourceMode === "onboard_battery") && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 w-full text-[11px]"
                    disabled={status === "loading"}
                    onClick={() =>
                      void runWithSettings({
                        durationS: 16,
                        controls: sliderValues,
                        pointId: compilation.result.recommendedRun.pointId,
                        ...(compilation.result.recommendedRun.referencePointId
                          ? { referencePointId: compilation.result.recommendedRun.referencePointId }
                          : {}),
                        ...(controlWiring.enabled && controlWiring.loops.length > 0
                          ? { controlWiring, sensorCapabilities: effectiveSensorCapabilities }
                          : {}),
                      })
                    }
                  >
                    ⚡ 全程能量/推进剂耗尽试车 (16s)
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Center Pane: Live MuJoCo WASM 3D Playback */}
      <main className="surface relative row-start-1 flex min-w-0 flex-col gap-2 p-2.5 md:col-span-2 lg:col-span-1 lg:col-start-2 lg:overflow-hidden">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-foreground">{currentAssembly.name} · MuJoCo 实时求解</h2>
            {controlMode === "live" && (
              <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                ● 在环步进 {activeSample ? `${activeSample.timeS.toFixed(2)}s` : ""}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 max-[380px]:[&>button]:px-1 max-[380px]:[&>button]:gap-1 max-[380px]:[&>button]:text-[11px]">
            <Button
              size="sm"
              variant={showContacts ? "secondary" : "outline"}
              aria-pressed={showContacts}
              className="h-7 px-2 text-xs"
              onClick={() => setShowContacts((v) => !v)}
            >
              接触力矢量
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              disabled={status !== "ready"}
              onClick={() => setPlaying((p) => !p)}
            >
              {playing ? <Pause /> : <Play />}
              {playing ? "暂停" : "播放"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              disabled={!compilation.ok || status === "loading"}
              onClick={() => {
                if (controlMode === "live") {
                  void resetLiveSession();
                } else if (compilation.ok) {
                  void runWithSettings(simState?.runUsed ?? compilation.result.recommendedRun);
                }
              }}
            >
              <RotateCcw /> 重置
            </Button>
            <Button
              size="sm"
              variant={baseline ? "secondary" : "outline"}
              className="h-7 px-2 text-xs"
              disabled={activeSamplesList.length < 2 || !telemetry}
              onClick={() => {
                if (activeSamplesList.length < 2 || !telemetry) return;
                setBaseline({
                  label: `${currentAssembly.name} 基准`,
                  pointsM: activeSamplesList.map((s) => [s.pointM[0], s.pointM[1], s.pointM[2]] as const),
                  deltaXMm: telemetry.deltaXMm,
                  deltaZMm: telemetry.deltaZMm,
                  peakZMm: telemetry.peakZMm,
                });
              }}
            >
              <GitCompareArrows /> {baseline ? "更新基准" : "锁为基准"}
            </Button>
            {baseline && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-1.5 text-xs text-muted-foreground"
                aria-label="清除对比基准"
                onClick={() => setBaseline(null)}
              >
                <X className="size-3.5" />
              </Button>
            )}
          </div>
        </div>

        {compilation.ok && activeEnergySnapshot && (
          <EnergyTelemetryStrip
            topology={compilation.result.energyTopology}
            snapshot={activeEnergySnapshot}
            defaultExpanded={false}
            className="max-lg:order-last"
          />
        )}

        {status === "error" && errorMsg && (
          <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive">
            {errorMsg}
          </div>
        )}

        <div className="simulation-view lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {simState && activeSample ? (
            <PhysicsScene
              key={simState.key}
              geometry={simState.info.geometry}
              sample={activeSample}
              trail={activeSamplesList.length > 0 ? activeSamplesList : [activeSample]}
              ghostPointsM={baseline?.pointsM}
              ghostLabel={baseline?.label}
              showContacts={showContacts}
              title={`${currentAssembly.name} MuJoCo 刚体接触动力学视图`}
              pointName={compilation.ok && effectiveMobility === "free" ? "质心追踪" : "末端观测点"}
              coordinateLabel="MuJoCo 世界坐标"
              unit="mm"
              worktable={false}
              focus={String(focusToken)}
            />
          ) : (
            <div className="flex h-[340px] items-center justify-center rounded-md border bg-background/60 text-xs text-muted-foreground">
              {status === "loading" ? "正在 Web Worker 中编译 MJCF 并步进 MuJoCo 刚体动力学…" : "等待可编译装配…"}
            </div>
          )}
        </div>

        {controlMode === "batch" && simState && simState.samples.length > 1 && (
          <div className="flex shrink-0 items-center gap-2 rounded-md border bg-background/60 px-2.5 py-1.5 text-xs">
            <span className="mono shrink-0 text-[11px] text-primary">
              {(activeSample?.timeS ?? 0).toFixed(2)}s / {(simState.samples.at(-1)?.timeS ?? 0).toFixed(2)}s
            </span>
            <input
              type="range"
              aria-label="MuJoCo 仿真时间轴"
              min={0}
              max={simState.samples.length - 1}
              value={Math.min(frameIdx, simState.samples.length - 1)}
              className="h-4 min-w-0 flex-1 accent-primary"
              onChange={(e) => {
                setPlaying(false);
                setFrameIdx(Number(e.currentTarget.value));
              }}
            />
          </div>
        )}
      </main>

      {/* Right Pane: Hero Telemetry, Contact Force Cone, Physics Equations & MJCF Inspect */}
      <aside
        aria-label="实测表现与物理原理"
        className="surface flex min-w-0 flex-col gap-3 p-3 text-xs lg:col-start-3 lg:row-start-1 lg:overflow-y-auto"
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 font-semibold text-foreground">
              <Activity className="size-3.5 text-primary" />
              仿真运动实测
            </h2>
            {telemetry && (
              <span className="mono text-[11px] text-muted-foreground">{telemetry.durationS.toFixed(2)}s</span>
            )}
          </div>

          {!compilation.ok ? (
            <p className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
              {compilation.error}
            </p>
          ) : (
            <div className="space-y-2">
              {telemetry ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-md border bg-background/60 p-2.5">
                      <div className="text-[11px] text-muted-foreground">净高度变化 ΔZ</div>
                      <div className="mono mt-0.5 text-sm font-bold text-sky-300">
                        {fmtDisplacement(telemetry.deltaZMm)}
                      </div>
                      {baseline && (
                        <div className="mono mt-0.5 text-[10px] text-amber-300">
                          较基准 {fmtDisplacement(telemetry.deltaZMm - baseline.deltaZMm)}
                        </div>
                      )}
                    </div>
                    <div className="rounded-md border bg-background/60 p-2.5">
                      <div className="text-[11px] text-muted-foreground">水平位移 ΔX</div>
                      <div className="mono mt-0.5 text-sm font-bold text-emerald-300">
                        {fmtDisplacement(telemetry.deltaXMm)}
                      </div>
                      {baseline && (
                        <div className="mono mt-0.5 text-[10px] text-amber-300">
                          较基准 {fmtDisplacement(telemetry.deltaXMm - baseline.deltaXMm)}
                        </div>
                      )}
                    </div>
                  </div>

                  {contactStats && (
                    <div
                      className={`rounded-md border px-2.5 py-1.5 text-[11px] ${
                        contactStats.slipCount > 0
                          ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                          : "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-medium">
                        <span>
                          {contactStats.slipCount > 0
                            ? `⚠️ 摩擦锥饱和打滑 (${contactStats.slipCount}/${contactStats.count} 点)`
                            : `🟢 静摩擦抓牢 (${contactStats.count} 接触点)`}
                        </span>
                        <span className="mono">ΣFn = {contactStats.totalNormalN.toFixed(1)} N</span>
                      </div>
                      <div className="mono mt-0.5 text-[10px] opacity-80">
                        切向/摩擦极限比 η_max = {(contactStats.maxRatio * 100).toFixed(0)}%
                      </div>
                    </div>
                  )}

                  {telemetry.payloadLiftMm !== null && (
                    <div
                      className={`rounded-md border px-2.5 py-1.5 text-xs ${
                        telemetry.payloadLiftMm > 35
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                          : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                      }`}
                    >
                      {effectiveArena === "grasp_pedestal"
                        ? telemetry.payloadLiftMm > 35
                          ? `物块静摩擦夹持抬起 ${fmtDisplacement(telemetry.payloadLiftMm)}`
                          : `物块尚未稳定抬离（${fmtDisplacement(telemetry.payloadLiftMm)}）`
                        : `物块水平推距 ${fmtDisplacement(telemetry.payloadSlideMm ?? 0)}`}
                    </div>
                  )}

                  {effectiveArena === "flat_ramp" && effectiveMobility === "free" && (
                    <div
                      className={`rounded-md border px-2.5 py-1.5 text-xs ${
                        telemetry.deltaXMm > 350 && telemetry.deltaZMm > 30
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                          : "border-border bg-background/60 text-muted-foreground"
                      }`}
                    >
                      {telemetry.deltaXMm > 350 && telemetry.deltaZMm > 30
                        ? "电驱四轮沿 10° 坡面摩擦爬升"
                        : "可通过左侧开启轮毂电机驱动或 WASD 驾驶爬坡。"}
                    </div>
                  )}

                  {effectiveArena === "launch_complex" && effectiveMobility === "free" && (
                    <div
                      className={`rounded-md border px-2.5 py-1.5 text-xs ${
                        telemetry.peakZMm > 350
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                          : "border-border bg-background/60 text-muted-foreground"
                      }`}
                    >
                      {Math.abs(telemetry.peakZMm - telemetry.deltaZMm) > 100
                        ? `峰值爬升 +${(telemetry.peakZMm / 1000).toFixed(2)} m · `
                        : ""}
                      {telemetry.peakZMm > 350 ? "电机推力克服重力离台升空" : "推力尚不足以克服自重"}
                    </div>
                  )}

                  {effectiveMobility === "fixed" &&
                    compilation.result.actuatorMeta.filter((a) => a.mode === "velocity").length >= 2 && (
                      <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-200">
                        {compilation.result.actuatorMeta.length} 组回转副按设定角速度同步运行
                      </div>
                    )}
                </>
              ) : (
                <p className="rounded-md border bg-background/50 p-2.5 text-xs text-muted-foreground">
                  {controlMode === "live"
                    ? "已就绪 · 按 W/A/S/D/空格 或开启 IMU 闭环开始实时操控"
                    : "等待仿真积分输出实时位移数据…"}
                </p>
              )}

              {compilation.result.motorCouplings.length > 0 && (
                <div className="space-y-1.5">
                  {compilation.result.motorCouplings.map((mc) => (
                    <div
                      key={`${mc.kind}_${mc.effectorPath}`}
                      className={`rounded-md border px-2.5 py-1.5 text-xs ${
                        mc.active
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                          : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                      }`}
                    >
                      {mc.active ? (
                        <span>
                          ⚡ {mc.motorLabel} → {mc.effectorLabel}（{mc.kind === "pump_speed" ? "F ∝ ω_pump" : "F ∝ ω²"} · 上限 {mc.maxForceN} N）
                        </span>
                      ) : (
                        <span>⚠️ {mc.effectorLabel} 当前 0 N：{mc.reason}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <p className="mono text-[11px] text-muted-foreground">
                编译规模：{compilation.result.stats.bodyCount} 刚体 · {compilation.result.stats.jointCount} 副 ·{" "}
                {compilation.result.stats.totalMassKg.toFixed(2)} kg
                {compilation.result.stats.equalityCount > 0 ? ` · ${compilation.result.stats.equalityCount} 闭环` : ""}
                {compilation.result.stats.tendonCount > 0 ? ` · ${compilation.result.stats.tendonCount} 弹簧` : ""}
              </p>

              {simState && simState.info.warnings.length > 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
                  {simState.info.warnings.join(" ")}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="border-t pt-3">
          <PhysicsModelCard
            workspace={currentWorkspace}
            assembly={displayAssembly}
            compact
            hideSystemSummary
          />
        </div>

        <div className="mt-auto grid grid-cols-2 gap-1.5 border-t pt-2.5">
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-2 text-xs"
            disabled={!compilation.ok}
            onClick={() => setXmlOpen(true)}
          >
            <Code /> 查看 MJCF
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-2 text-xs"
            disabled={!compilation.ok}
            onClick={handleExportXml}
          >
            <Download /> 导出 .xml
          </Button>
        </div>
      </aside>

      <Dialog open={xmlOpen} onOpenChange={setXmlOpen}>
        <DialogContent className="max-h-[86dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>自动编译生成的 MuJoCo MJCF 物理描述源码</DialogTitle>
            <DialogDescription>
              下方 XML 由前端装配图、质量惯量矩阵、运动副螺旋轴与推力/闭环约束实时编译而成，直接送入 WASM 刚体积分器求解。
            </DialogDescription>
          </DialogHeader>
          <pre className="mono max-h-[60dvh] overflow-auto rounded border bg-background/80 p-3 text-[11px] leading-relaxed text-emerald-200">
            {compilation.ok ? compilation.result.xml : compilation.error}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
    </>
  );
}
