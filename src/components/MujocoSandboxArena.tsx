import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Blocks,
  ChevronLeft,
  ChevronRight,
  Code,
  Compass,
  Cpu,
  Download,
  Flame,
  Gamepad2,
  GitCompareArrows,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Wind,
  X,
  Zap,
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
import "./MujocoSandboxArena.css";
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
  readonly arenaLabel: string;
  readonly mobilityLabel: string;
  readonly pointsM: ReadonlyArray<readonly [number, number, number]>;
  readonly deltaXMm: number;
  readonly deltaZMm: number;
  readonly peakZMm: number;
}

type CabinTabId = "controls" | "sensors" | "energy" | "model";
type PlaybackSpeed = 0.5 | 1 | 2;

const PLAYBACK_SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 2];

function fmtDisplacement(mm: number): string {
  const sign = mm >= 0 ? "+" : "-";
  const abs = Math.abs(mm);
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(2)} m`;
  return `${sign}${abs.toFixed(1)} mm`;
}

function fmtSignedDiff(mm: number): string {
  if (Math.abs(mm) < 0.05) return "0.0 mm";
  return fmtDisplacement(mm);
}

function controlsDiffer(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 1e-4) return true;
  }
  return false;
}

function isInteractiveInputTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName?.toLowerCase();
  return tag === "input" || tag === "select" || tag === "textarea" || Boolean(el.isContentEditable);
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
  const [activeTab, setActiveTab] = useState<CabinTabId>("controls");
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [pressedKeys, setPressedKeys] = useState<string[]>([]);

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
  const [peakJumpNotice, setPeakJumpNotice] = useState<string | null>(null);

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

  const arenaMeta = useMemo(
    () => ARENA_PRESETS.find((a) => a.id === effectiveArena) ?? ARENA_PRESETS[0]!,
    [effectiveArena],
  );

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
        key: focusedTrial
          ? result.xml
          : `${effectiveArena}:${effectiveMobility}:${currentAssembly.id}:${currentAssembly.nodes.length}:${result.xml.length}:${result.stats.equalityCount}`,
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

  // Detect stale batch parameters: sliders modified in batch mode without re-running
  const isBatchStale = useMemo(() => {
    if (controlMode !== "batch" || !compilation.ok || !simState || simState.key !== compilation.key) {
      return false;
    }
    if (manualCtrls === null) return false;
    if (simState.runUsed.sequence && simState.runUsed.sequence.length > 0) return true;
    return controlsDiffer(manualCtrls, simState.runUsed.controls);
  }, [controlMode, compilation, simState, manualCtrls]);

  const resetLiveSession = useCallback(async () => {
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
  }, [compilation]);

  const switchToLiveMode = useCallback(async () => {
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
  }, [compilation]);

  const runWithSettings = useCallback(
    async (nextSettings: ImportedRunSettings) => {
      const engine = engineRef.current;
      if (!compilation.ok || !engine) return;
      setControlMode("batch");
      setStatus("loading");
      setErrorMsg("");
      setPeakJumpNotice(null);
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
    },
    [compilation, focusedTrial],
  );

  // Keyboard listener for Live WASD + Space driving & R reset
  useEffect(() => {
    const keys = pressedKeysRef.current;
    if (controlMode !== "live" || focusedTrial) {
      keys.clear();
      return;
    }
    const syncPressed = () => setPressedKeys(Array.from(keys));
    const onDown = (e: KeyboardEvent) => {
      if (isInteractiveInputTarget(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === "r" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        void resetLiveSession();
        return;
      }
      if (["w", "a", "s", "d", " "].includes(k)) {
        if (k === " ") e.preventDefault();
        if (!keys.has(k)) {
          keys.add(k);
          syncPressed();
        }
      }
    };
    const onUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (keys.delete(k)) {
        syncPressed();
      }
    };
    const onBlur = () => {
      if (keys.size > 0) {
        keys.clear();
        syncPressed();
      }
    };

    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
      keys.clear();
    };
  }, [controlMode, focusedTrial, resetLiveSession]);

  // Keyboard shortcuts for Batch oscilloscope playback (Space / Left / Right / R)
  const totalSamples = simState?.samples.length ?? 0;
  useEffect(() => {
    if (controlMode !== "batch" || focusedTrial || status !== "ready" || totalSamples < 2) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isInteractiveInputTarget(e.target)) return;
      const targetEl = e.target as HTMLElement | null;
      const onCanvas = targetEl instanceof HTMLCanvasElement;
      const onButton = targetEl?.tagName?.toLowerCase() === "button";

      if (e.key === " " && !onButton) {
        e.preventDefault();
        setPlaying((p) => !p);
        return;
      }
      if (e.key === "ArrowLeft" && !onCanvas) {
        e.preventDefault();
        setPlaying(false);
        setFrameIdx((prev) => Math.max(0, prev - 1));
        return;
      }
      if (e.key === "ArrowRight" && !onCanvas) {
        e.preventDefault();
        setPlaying(false);
        setFrameIdx((prev) => Math.min(totalSamples - 1, prev + 1));
        return;
      }
      if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        setFrameIdx(0);
        setPlaying(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controlMode, focusedTrial, status, totalSamples]);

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
      setPeakJumpNotice(null);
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
        setPlaying(!focusedTrial && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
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

  // Batch playback timer with speed control (0.5x / 1x / 2x)
  useEffect(() => {
    if (controlMode !== "batch" || !playing || status !== "ready" || totalSamples < 2) return;
    const intervalMs = Math.max(12, Math.round(32 / playbackSpeed));
    const id = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % totalSamples);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [controlMode, playing, status, totalSamples, playbackSpeed]);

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

  function triggerImpulsePerturbation() {
    perturbFramesRef.current = 12;
    setPerturbRemainFrames(12);
    if (controlMode !== "live") {
      void switchToLiveMode();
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

  const clampedFrameIdx = simState && simState.samples.length > 0
    ? Math.min(frameIdx, simState.samples.length - 1)
    : 0;

  const activeSample =
    controlMode === "live"
      ? liveTrail.at(-1) ?? simState?.info.initial
      : simState && simState.samples.length > 0
        ? simState.samples[clampedFrameIdx]!
        : simState?.info.initial;

  const fallbackEnergySnapshot = useMemo(
    () => (compilation.ok ? createEnergyRuntimeState(compilation.result.energyTopology).lastSnapshot : null),
    [compilation],
  );

  const activeEnergySnapshot = activeSample?.energy ?? fallbackEnergySnapshot;

  const hasEnergyFault = Boolean(
    activeEnergySnapshot &&
      (activeEnergySnapshot.brownout ||
        activeEnergySnapshot.flameout ||
        activeEnergySnapshot.thermalTrip ||
        activeEnergySnapshot.structuralOverload),
  );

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

    let peakZMm = -Infinity;
    let peakZIdx = 0;
    let peakDispMm = -Infinity;
    let peakDispIdx = 0;
    activeSamplesList.forEach((s, i) => {
      const dz = (s.pointM[2] - first.pointM[2]) * 1000;
      if (dz > peakZMm) {
        peakZMm = dz;
        peakZIdx = i;
      }
      const dist = Math.hypot(
        (s.pointM[0] - first.pointM[0]) * 1000,
        (s.pointM[1] - first.pointM[1]) * 1000,
        dz,
      );
      if (dist > peakDispMm) {
        peakDispMm = dist;
        peakDispIdx = i;
      }
    });

    const preferredPeakIdx = peakZMm > 20 ? peakZIdx : peakDispIdx;
    const preferredPeakLabel = peakZMm > 20 ? "最高点 Peak Z" : "峰值位移";
    const preferredPeakValueMm = peakZMm > 20 ? peakZMm : peakDispMm;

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
      peakZIdx,
      peakDispMm,
      peakDispIdx,
      preferredPeakIdx,
      preferredPeakLabel,
      preferredPeakValueMm,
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

  const activeLoopCount = controlWiring.enabled
    ? controlWiring.loops.filter((l) => l.enabled).length
    : 0;

  function triggerBatchRerun(durationOverrideS?: number) {
    if (!compilation.ok) return;
    void runWithSettings({
      durationS: durationOverrideS ?? compilation.result.recommendedRun.durationS,
      controls: sliderValues,
      pointId: compilation.result.recommendedRun.pointId,
      ...(compilation.result.recommendedRun.referencePointId
        ? { referencePointId: compilation.result.recommendedRun.referencePointId }
        : {}),
      ...(controlWiring.enabled && controlWiring.loops.length > 0
        ? { controlWiring, sensorCapabilities: effectiveSensorCapabilities }
        : {}),
    });
  }

  function handleJumpToPeak() {
    if (!telemetry || controlMode !== "batch" || totalSamples < 2) return;
    const targetIdx = Math.min(telemetry.preferredPeakIdx, totalSamples - 1);
    const targetSample = simState?.samples[targetIdx];
    setPlaying(false);
    setFrameIdx(targetIdx);
    setPeakJumpNotice(
      `已定位 ${telemetry.preferredPeakLabel}（${fmtDisplacement(telemetry.preferredPeakValueMm)} · t=${(
        targetSample?.timeS ?? 0
      ).toFixed(2)}s）`,
    );
  }

  function handlePinBaseline() {
    if (activeSamplesList.length < 2 || !telemetry) return;
    const modeTag = controlMode === "live" ? "实时驾驶" : isBatchStale ? "上次批算" : "批算轨迹";
    setBaseline({
      label: `${currentAssembly.name} · ${modeTag}`,
      arenaLabel: arenaMeta.label,
      mobilityLabel: effectiveMobility === "free" ? "6-DOF 自由" : "固定基座",
      pointsM: activeSamplesList.map((s) => [s.pointM[0], s.pointM[1], s.pointM[2]] as const),
      deltaXMm: telemetry.deltaXMm,
      deltaZMm: telemetry.deltaZMm,
      peakZMm: telemetry.peakZMm,
    });
  }

  // Empty Assembly Diagnostic Card
  if (isEmpty) {
    return (
      <div className="surface flex flex-1 items-center justify-center p-6">
        <div className="max-w-lg space-y-4 rounded-xl border border-dashed border-primary/45 bg-[#0e1218]/90 p-6 text-center shadow-lg">
          <div className="mx-auto flex size-11 items-center justify-center rounded-full border border-primary/35 bg-primary/10 text-primary">
            <Blocks className="size-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-foreground">当前画布还没有零件（0 件）</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              缺少可编译的刚体装配结构：至少需要放置 1 个基础零件（或从成品样机库载入火箭、四驱车、机械臂等完整原型），才能编译为 MJCF 并在 MuJoCo WASM 实时物理引擎中求解。
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button size="sm" className="h-9 gap-1.5 px-3 text-xs" onClick={onBackToBuild}>
              <Blocks className="size-3.5" /> 返回拼装放置零件
            </Button>
            <Button size="sm" variant="outline" className="h-9 gap-1.5 px-3 text-xs" onClick={onOpenTemplates}>
              <Compass className="size-3.5" /> 打开成品样机库
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Preserved RoverDriveTrial Focused Branch
  if (focusedTrial) {
    const trial = simState?.key === compilation.key ? simState : null;
    return (
      <RoverDriveTrial
        key={compilation.key}
        compiled={compilation.ok ? compilation.result : undefined}
        model={trial?.info}
        samples={trial?.samples}
        lastRun={trial?.runUsed}
        status={status}
        error={compilation.ok ? errorMsg : compilation.error}
        frame={frameIdx}
        playing={playing}
        fixedBase={effectiveMobility === "fixed"}
        onRun={runWithSettings}
        onRetry={() => setLoadAttempt((n) => n + 1)}
        onTogglePlay={() => setPlaying((on) => !on)}
        onSeek={(index) => {
          setPlaying(false);
          setFrameIdx(index);
        }}
        onBack={onBackToBuild}
        onFullArena={() => setShowFullArena(true)}
      />
    );
  }

  // Solver Status Badge Meta
  const solverBadge = !compilation.ok
    ? {
        label: "编译失败",
        cls: "border-rose-500/50 bg-rose-500/15 text-rose-200",
        dot: "bg-rose-400",
      }
    : status === "error"
      ? {
          label: "求解失败",
          cls: "border-rose-500/50 bg-rose-500/15 text-rose-200",
          dot: "bg-rose-400",
        }
      : status === "loading"
        ? {
            label: "求解加载中",
            cls: "border-sky-500/45 bg-sky-500/15 text-sky-200",
            dot: "bg-sky-400 animate-pulse",
          }
        : controlMode === "live"
          ? {
              label: playing ? "实时运行" : "实时暂停",
              cls: playing
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                : "border-amber-500/45 bg-amber-500/15 text-amber-200",
              dot: playing
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)] animate-pulse"
                : "bg-amber-400",
            }
          : isBatchStale
            ? {
                label: "待重跑",
                cls: "border-amber-500/50 bg-amber-500/15 text-amber-200",
                dot: "bg-amber-400",
              }
            : {
                label: "就绪",
                cls: "border-emerald-500/40 bg-emerald-500/12 text-emerald-200",
                dot: "bg-emerald-400",
              };

  const progressPct = totalSamples > 1 ? (clampedFrameIdx / (totalSamples - 1)) * 100 : 0;
  const peakMarkerPct =
    telemetry && totalSamples > 1 ? (telemetry.preferredPeakIdx / (totalSamples - 1)) * 100 : null;

  return (
    <div className="mujoco-arena">
      {roverFocus && (
        <button
          type="button"
          autoFocus
          className="inline-flex min-h-9 items-center gap-2 self-start px-2 text-sm text-primary hover:underline"
          onClick={() => {
            setControlMode("batch");
            setShowFullArena(false);
          }}
        >
          <ArrowLeft className="size-4" /> 返回轮速试车
        </button>
      )}

      {/* 1. Top Command & Mode Status Bar */}
      <header className="arena-command-bar" aria-label="物理仿真模式与工况状态条">
        <div className="arena-command-bar__left">
          <Button size="sm" variant="outline" className="h-8 gap-1.5 px-2.5 text-xs" onClick={onBackToBuild}>
            <ArrowLeft className="size-3.5" /> 返回拼装
          </Button>
          <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground" onClick={onOpenTemplates}>
            <Compass className="size-3.5" /> 样机库
          </Button>
          <div className="flex min-w-0 items-center gap-1.5 border-l border-border/70 pl-2.5">
            <h2 className="max-w-[14rem] truncate text-xs font-semibold text-foreground sm:text-sm">
              {currentAssembly.name}
            </h2>
            <span className="mono shrink-0 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
              {currentAssembly.nodes.length}件
            </span>
          </div>
        </div>

        {/* Center: Prominent Mode Switcher */}
        <div role="group" aria-label="仿真运行模式" className="arena-mode-switch">
          <button
            type="button"
            data-mode="batch"
            data-active={controlMode === "batch"}
            className="arena-mode-switch__btn"
            onClick={() => setControlMode("batch")}
          >
            <Play className="size-3.5" />
            <span>批算回放模式</span>
          </button>
          <button
            type="button"
            data-mode="live"
            data-active={controlMode === "live"}
            disabled={!compilation.ok || status !== "ready"}
            className="arena-mode-switch__btn"
            onClick={() => void switchToLiveMode()}
          >
            <Gamepad2 className="size-3.5" />
            <span>实时手动驾驶模式</span>
          </button>
        </div>

        {/* Right: Arena + Mobility + Solver Status Pills */}
        <div className="arena-command-bar__right">
          <span
            title={`当前试炼物理场地：${arenaMeta.label}`}
            className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-background/70 px-2.5 py-1 text-[11px] text-muted-foreground"
          >
            <span className="text-foreground/90">{arenaMeta.label}</span>
          </span>
          <span className="mono inline-flex items-center gap-1 rounded-full border border-border/80 bg-background/70 px-2.5 py-1 text-[10.5px] text-muted-foreground">
            <Layers className="size-3 text-primary/80" />
            {effectiveMobility === "free" ? "6-DOF 自由浮基" : "0-DOF 固定基座"}
          </span>
          <span
            role="status"
            className={`mono inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${solverBadge.cls}`}
          >
            <span className={`size-2 rounded-full ${solverBadge.dot}`} />
            {solverBadge.label}
          </span>
        </div>
      </header>

      {/* 2. Main 2-Column Workspace: Wide 3D Stage + Structured Tabbed Right Cabin */}
      <div className="arena-workspace">
        {/* Left/Main 3D Stage */}
        <main className="surface arena-stage" aria-label="3D 物理仿真主视口与时间轴">
          {/* Top KPI & Quick Scene Actions Strip */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            {/* Key Live Metrics */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 rounded-md border border-border/75 bg-background/70 px-2.5 py-1">
                <span className="text-muted-foreground">ΔX</span>
                <span className="mono font-bold text-emerald-300">
                  {telemetry ? fmtDisplacement(telemetry.deltaXMm) : "—"}
                </span>
              </div>
              <div className="flex items-center gap-1.5 rounded-md border border-border/75 bg-background/70 px-2.5 py-1">
                <span className="text-muted-foreground">ΔZ</span>
                <span className="mono font-bold text-sky-300">
                  {telemetry ? fmtDisplacement(telemetry.deltaZMm) : "—"}
                </span>
              </div>
              <div className="flex items-center gap-1.5 rounded-md border border-border/75 bg-background/70 px-2.5 py-1">
                <span className="text-muted-foreground">Peak Z</span>
                <span className="mono font-bold text-amber-300">
                  {telemetry ? fmtDisplacement(telemetry.peakZMm) : "—"}
                </span>
              </div>
              {contactStats && (
                <div
                  className={`mono hidden items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] sm:inline-flex ${
                    contactStats.slipCount > 0
                      ? "border-rose-500/45 bg-rose-500/12 text-rose-200"
                      : "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                  }`}
                >
                  <span>
                    {contactStats.slipCount > 0
                      ? `打滑 ${contactStats.slipCount}/${contactStats.count}`
                      : `抓地 ${contactStats.count}点`}
                  </span>
                  <span className="opacity-75">· ΣFn {contactStats.totalNormalN.toFixed(1)}N</span>
                </div>
              )}
            </div>

            {/* Scene Quick Actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant={showContacts ? "secondary" : "outline"}
                aria-pressed={showContacts}
                className="h-7 px-2 text-[11px]"
                onClick={() => setShowContacts((v) => !v)}
              >
                接触力矢量
              </Button>
              <Button
                size="sm"
                variant={baseline ? "secondary" : "outline"}
                className="h-7 gap-1 px-2 text-[11px]"
                disabled={activeSamplesList.length < 2 || !telemetry}
                onClick={handlePinBaseline}
              >
                <GitCompareArrows className="size-3.5 text-amber-300" />
                {baseline ? "更新对照" : "固定为对照"}
              </Button>
              {baseline && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                  aria-label="清除对比基准"
                  title="清除当前对照"
                  onClick={() => setBaseline(null)}
                >
                  <X className="size-3.5" />
                </Button>
              )}
            </div>
          </div>

          {/* Stale Parameter Credible-State Banner */}
          {isBatchStale && (
            <div
              role="status"
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/12 px-3 py-2 text-xs text-amber-100"
            >
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="size-4 shrink-0 text-amber-300" />
                <span className="leading-snug">
                  <strong>执行器指令已修改（待重跑）</strong>：当前 3D 视图与读数保留上次有效轨迹，避免新旧工况混标。
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  className="h-7 gap-1 px-2.5 text-[11px]"
                  disabled={status === "loading"}
                  onClick={() => triggerBatchRerun()}
                >
                  <Play className="size-3" /> 按新参数重跑
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => setManualCtrls(null)}
                >
                  还原上次参数
                </Button>
              </div>
            </div>
          )}

          {/* Baseline Comparison Highlight Strip */}
          {baseline && telemetry && (
            <div
              role="region"
              aria-label="对照基准差值比较"
              className="shrink-0 rounded-lg border border-amber-500/35 bg-amber-500/[0.07] px-3 py-2 text-xs"
            >
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-amber-200">
                  <GitCompareArrows className="size-3.5 text-amber-300" />
                  <span>对照基准：{baseline.label}</span>
                  <span className="mono hidden rounded bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-normal text-amber-200/90 sm:inline">
                    {baseline.arenaLabel} · {baseline.mobilityLabel}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setBaseline(null)}
                  className="inline-flex items-center gap-1 text-[11px] text-amber-200/80 hover:text-amber-100 hover:underline"
                >
                  <X className="size-3" /> 清除对照
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  {
                    label: "净位移 ΔX 差值",
                    diff: telemetry.deltaXMm - baseline.deltaXMm,
                    base: baseline.deltaXMm,
                  },
                  {
                    label: "净高度 ΔZ 差值",
                    diff: telemetry.deltaZMm - baseline.deltaZMm,
                    base: baseline.deltaZMm,
                  },
                  {
                    label: "峰值高度 ΔPeak Z",
                    diff: telemetry.peakZMm - baseline.peakZMm,
                    base: baseline.peakZMm,
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-md border border-amber-500/25 bg-[#0e1218]/80 px-2 py-1.5"
                  >
                    <div className="truncate text-[10px] text-muted-foreground">{item.label}</div>
                    <div
                      className={`mono mt-0.5 text-xs font-bold ${
                        item.diff > 0.05
                          ? "text-emerald-300"
                          : item.diff < -0.05
                            ? "text-rose-300"
                            : "text-amber-200"
                      }`}
                    >
                      {fmtSignedDiff(item.diff)}
                    </div>
                    <div className="mono text-[9.5px] text-muted-foreground">
                      基准 {fmtDisplacement(item.base)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Actionable Compilation / Runtime Error Diagnostic Card */}
          {(!compilation.ok || (status === "error" && errorMsg)) && (
            <div
              role="alert"
              className="shrink-0 space-y-2.5 rounded-lg border border-rose-500/50 bg-rose-500/10 p-3 text-xs text-rose-100"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-400" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-semibold text-rose-200">
                    {!compilation.ok ? "MJCF 物理模型编译未通过" : "MuJoCo WASM 求解器执行异常"}
                  </div>
                  <p className="break-words text-[11.5px] leading-relaxed text-rose-100/90">
                    {!compilation.ok ? compilation.error : errorMsg}
                  </p>
                  <p className="text-[11px] text-rose-200/75">
                    建议检查：装配是否存在悬空未连接零件、非法质量/几何尺寸，或尝试重试加载物理引擎。
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-[11px]" onClick={onBackToBuild}>
                  <ArrowLeft className="size-3" /> 返回拼装检查
                </Button>
                <Button size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-[11px]" onClick={onOpenTemplates}>
                  <Compass className="size-3" /> 打开样机库
                </Button>
                {compilation.ok && (
                  <Button
                    size="sm"
                    className="h-7 gap-1 px-2.5 text-[11px]"
                    onClick={() => setLoadAttempt((n) => n + 1)}
                  >
                    <RefreshCw className="size-3" /> 重试加载仿真
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* 3D MuJoCo Viewport */}
          <div className="simulation-view arena-stage__viewport">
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
              <div className="flex h-[320px] flex-col items-center justify-center gap-2 rounded-lg border border-border/80 bg-[#0d1117] p-4 text-center text-xs text-muted-foreground sm:h-[385px] lg:h-full">
                {status === "loading" ? (
                  <>
                    <RefreshCw className="size-5 animate-spin text-primary" />
                    <span>正在 Web Worker 中编译 MJCF 并步进 MuJoCo 刚体动力学…</span>
                  </>
                ) : (
                  <span>等待可编译的机械装配模型…</span>
                )}
              </div>
            )}
          </div>

          {/* Oscilloscope-Grade Playback & Timeline Control Bar */}
          {controlMode === "batch" && simState && simState.samples.length > 1 && (
            <div className="arena-timeline" aria-label="示波器级仿真时间轴控制条">
              <div className="arena-timeline__transport">
                <Button
                  size="sm"
                  variant={playing ? "secondary" : "default"}
                  title={playing ? "暂停回放 (Space)" : "开始回放 (Space)"}
                  aria-label={playing ? "暂停回放" : "播放回放"}
                  className="h-7 gap-1 px-2 text-xs"
                  disabled={status !== "ready"}
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  <span className="hidden sm:inline">{playing ? "暂停" : "播放"}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  title="上一帧 (←)"
                  aria-label="单步后退一帧"
                  className="h-7 w-7 p-0"
                  disabled={clampedFrameIdx <= 0}
                  onClick={() => {
                    setPlaying(false);
                    setFrameIdx((prev) => Math.max(0, prev - 1));
                  }}
                >
                  <ChevronLeft className="size-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  title="下一帧 (→)"
                  aria-label="单步前进一帧"
                  className="h-7 w-7 p-0"
                  disabled={clampedFrameIdx >= totalSamples - 1}
                  onClick={() => {
                    setPlaying(false);
                    setFrameIdx((prev) => Math.min(totalSamples - 1, prev + 1));
                  }}
                >
                  <ChevronRight className="size-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  title="重置回放起点 (R)"
                  aria-label="重置回放"
                  className="h-7 w-7 p-0"
                  onClick={() => {
                    setFrameIdx(0);
                    setPlaying(true);
                    setPeakJumpNotice(null);
                  }}
                >
                  <RotateCcw className="size-3.5" />
                </Button>
              </div>

              {/* Scrubber with Peak Marker */}
              <div className="arena-timeline__scrubber-wrap">
                <div className="arena-timeline__track">
                  <div className="arena-timeline__fill" style={{ width: `${progressPct}%` }} />
                  {peakMarkerPct !== null && (
                    <span
                      className="arena-timeline__peak-marker"
                      style={{ left: `${peakMarkerPct}%` }}
                      title={telemetry ? `${telemetry.preferredPeakLabel}` : "峰值帧"}
                    />
                  )}
                </div>
                <input
                  type="range"
                  aria-label="MuJoCo 仿真时间轴"
                  min={0}
                  max={simState.samples.length - 1}
                  value={clampedFrameIdx}
                  className="arena-timeline__range"
                  onChange={(e) => {
                    setPlaying(false);
                    setPeakJumpNotice(null);
                    setFrameIdx(Number(e.currentTarget.value));
                  }}
                />
              </div>

              {/* Timecode + Speed + Peak Jump */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mono text-[11px] font-medium text-foreground">
                  <span className="text-primary">{(activeSample?.timeS ?? 0).toFixed(2)}s</span>
                  <span className="text-muted-foreground">
                    {" "}
                    / {(simState.samples.at(-1)?.timeS ?? 0).toFixed(2)}s
                  </span>
                  <span className="ml-1.5 hidden text-[10px] text-muted-foreground xl:inline">
                    #{clampedFrameIdx + 1}/{totalSamples}
                  </span>
                </span>

                <div role="group" aria-label="回放倍速" className="arena-speed-group mono">
                  {PLAYBACK_SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      data-active={playbackSpeed === spd}
                      aria-pressed={playbackSpeed === spd}
                      onClick={() => setPlaybackSpeed(spd)}
                    >
                      {spd}×
                    </button>
                  ))}
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  title="跳转至轨迹最高点或峰值位移帧"
                  className="h-7 gap-1 border-sky-500/35 bg-sky-500/10 px-2 text-[11px] text-sky-200 hover:bg-sky-500/20"
                  disabled={!telemetry}
                  onClick={handleJumpToPeak}
                >
                  <Target className="size-3.5 text-sky-300" />
                  <span>定位峰值</span>
                </Button>
              </div>

              {peakJumpNotice && (
                <div className="mono w-full border-t border-border/50 pt-1.5 text-[10.5px] text-sky-300">
                  ● {peakJumpNotice}
                </div>
              )}
            </div>
          )}

          {/* Live Mode Transport & Keycap HUD Bar */}
          {controlMode === "live" && (
            <div className="arena-timeline" aria-label="实时手动驾驶控制条">
              <div className="arena-timeline__transport">
                <Button
                  size="sm"
                  variant={playing ? "secondary" : "default"}
                  className="h-7 gap-1 px-2 text-xs"
                  disabled={status !== "ready"}
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  {playing ? "暂停步进" : "继续步进"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  title="重置实时物理场 (R)"
                  className="h-7 gap-1 px-2 text-xs"
                  disabled={!compilation.ok || status === "loading"}
                  onClick={() => void resetLiveSession()}
                >
                  <RotateCcw className="size-3.5" /> 重置世界
                </Button>
                {effectiveMobility === "free" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 border-amber-500/35 bg-amber-500/10 px-2 text-xs text-amber-200 hover:bg-amber-500/20"
                    onClick={triggerImpulsePerturbation}
                  >
                    <Wind className="size-3.5 text-amber-300" />
                    {perturbRemainFrames > 0 ? "侧风冲击中…" : "侧风冲击"}
                  </Button>
                )}
              </div>

              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <div className="flex items-center gap-1" aria-label="实时键盘驾驶指示">
                  {(["w", "a", "s", "d"] as const).map((k) => (
                    <kbd key={k} className="arena-keycap" data-pressed={pressedKeys.includes(k)}>
                      {k.toUpperCase()}
                    </kbd>
                  ))}
                  <kbd className="arena-keycap" data-pressed={pressedKeys.includes(" ")}>
                    SPACE
                  </kbd>
                </div>
                <span className="mono text-[11px] font-semibold text-emerald-300">
                  ● t = {activeSample ? `${activeSample.timeS.toFixed(2)}s` : "0.00s"}
                </span>
              </div>
            </div>
          )}

          {/* Compact Always-Visible Energy Telemetry Strip below Timeline */}
          {compilation.ok && activeEnergySnapshot && (
            <EnergyTelemetryStrip
              topology={compilation.result.energyTopology}
              snapshot={activeEnergySnapshot}
              defaultExpanded={false}
            />
          )}
        </main>

        {/* Right-Hand Structured Tabbed Instrument Cabin */}
        <aside className="surface arena-cabin" aria-label="仿真仪表舱">
          {/* Tab Navigation */}
          <div role="tablist" aria-label="仪表舱标签页" className="arena-cabin__tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "controls"}
              className="arena-cabin__tab"
              onClick={() => setActiveTab("controls")}
            >
              <SlidersHorizontal className="size-4" />
              <span>控制与工况</span>
              {isBatchStale && <span className="arena-cabin__tab-badge bg-amber-400" />}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "sensors"}
              className="arena-cabin__tab"
              onClick={() => setActiveTab("sensors")}
            >
              <Cpu className="size-4" />
              <span>传感器闭环</span>
              {activeLoopCount > 0 && <span className="arena-cabin__tab-badge bg-emerald-400" />}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "energy"}
              className="arena-cabin__tab"
              onClick={() => setActiveTab("energy")}
            >
              <Flame className="size-4" />
              <span>能量推进剂</span>
              {hasEnergyFault && <span className="arena-cabin__tab-badge animate-pulse bg-rose-500" />}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "model"}
              className="arena-cabin__tab"
              onClick={() => setActiveTab("model")}
            >
              <Code className="size-4" />
              <span>模型与导出</span>
            </button>
          </div>

          {/* Tab Body */}
          <div className="arena-cabin__body thin-scrollbar space-y-3 text-xs">
            {/* TAB 1: 控制与工况 */}
            {activeTab === "controls" && (
              <>
                {/* World Arena & Base Mobility */}
                <section className="space-y-2.5 rounded-lg border border-border/75 bg-background/55 p-3">
                  <div className="space-y-1">
                    <label htmlFor="arena-select" className="block text-[11.5px] font-semibold text-foreground">
                      试炼物理场地（g = -9.81 m/s²）
                    </label>
                    <select
                      id="arena-select"
                      aria-label="选择试炼物理场地"
                      className="h-8 w-full rounded-md border border-border/80 bg-background px-2 text-xs"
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
                    <span className="block text-[11.5px] font-semibold text-foreground">基座约束自由度</span>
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
                </section>

                {/* Live Driving & Built-in Stabilizer Quick Controls */}
                {controlMode === "live" && (
                  <section className="space-y-2 rounded-lg border border-emerald-500/35 bg-emerald-500/[0.06] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-200">实时在环驾驶与自稳</span>
                      <span className="mono text-[10px] text-emerald-300/80">WASD + 空格</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      按住 <kbd className="rounded border px-1">W/A/S/D</kbd> 控向或驱动，按{" "}
                      <kbd className="rounded border px-1">空格</kbd> 油门/推力全开，拖动下方滑块即时生效。
                    </p>

                    {(supportsAerialHover || supportsRoverCruise) && (
                      <div className="space-y-2 border-t border-emerald-500/20 pt-2">
                        <Button
                          size="sm"
                          variant={stabilizerMode !== "off" ? "default" : "outline"}
                          className="h-8 w-full justify-between px-2.5 text-[11px]"
                          onClick={() =>
                            setStabilizerMode((prev) =>
                              prev !== "off" ? "off" : supportsAerialHover ? "attitude_hover" : "cruise_speed",
                            )
                          }
                        >
                          <span className="flex items-center gap-1.5">
                            <ShieldCheck className="size-3.5" />
                            {supportsAerialHover ? "IMU 姿态+定高闭环" : "坡道定速巡航 PID"}
                          </span>
                          <span className="mono text-[10px]">{stabilizerMode !== "off" ? "ON" : "OFF"}</span>
                        </Button>
                        {supportsAerialHover && stabilizerMode === "attitude_hover" && (
                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11px] text-muted-foreground">
                              <span>目标悬停高度</span>
                              <span className="mono font-semibold text-primary">{targetAltM.toFixed(2)} m</span>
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
                        className="h-8 w-full gap-1.5 text-[11px]"
                        onClick={triggerImpulsePerturbation}
                      >
                        <Wind className="size-3.5 text-amber-300" />
                        {perturbRemainFrames > 0 ? "正在施加侧向冲击力…" : "施加侧风/横向扰动冲击"}
                      </Button>
                    )}
                  </section>
                )}

                {/* Actuator Command Sliders */}
                {compilation.ok && compilation.result.actuatorMeta.length > 0 && (
                  <section className="space-y-2 rounded-lg border border-border/75 bg-background/55 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        电机与执行器指令 ({compilation.result.actuatorMeta.length})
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
                      <p className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200">
                        正运行 {compilation.result.recommendedRun.sequence.length} 阶段推荐剧本 · 拖动滑块接管指令
                      </p>
                    )}

                    <div className="space-y-1.5">
                      {compilation.result.actuatorMeta.map((act, idx) => {
                        const val = sliderValues[idx] ?? 0;
                        const lastRanVal = simState?.runUsed.controls[idx];
                        const isChanged =
                          isBatchStale &&
                          lastRanVal !== undefined &&
                          Math.abs(val - lastRanVal) > 1e-4;
                        const displayVal =
                          act.unit === "rad"
                            ? `${((val * 180) / Math.PI).toFixed(1)}°`
                            : act.unit === "m"
                              ? `${(val * 1000).toFixed(1)} mm`
                              : act.unit === "N"
                                ? `${val.toFixed(1)} N`
                                : `${val.toFixed(1)} rad/s`;
                        return (
                          <label
                            key={act.name}
                            className={`block space-y-1 rounded-md border p-2 transition-colors ${
                              isChanged
                                ? "border-amber-500/50 bg-amber-500/[0.06]"
                                : "border-border/70 bg-background/70"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                                {isChanged && <span className="size-1.5 shrink-0 rounded-full bg-amber-400" />}
                                <span className="truncate">{act.label}</span>
                              </span>
                              <span className="mono shrink-0 text-[11px] font-semibold text-primary">
                                {displayVal}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={act.range[0]}
                              max={act.range[1]}
                              step={(act.range[1] - act.range[0]) / 80}
                              value={val}
                              className="h-4 w-full cursor-pointer accent-primary"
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
                      <div className="space-y-1.5 pt-1">
                        <Button
                          size="sm"
                          className="h-8 w-full gap-1.5 text-xs"
                          disabled={status === "loading"}
                          onClick={() => triggerBatchRerun()}
                        >
                          <Play className="size-3.5" />
                          {isBatchStale ? "按修改后的滑块重跑轨迹" : "按当前滑块重算轨迹"}
                        </Button>
                        {(compilation.result.energyTopology.hasPropellantTank ||
                          compilation.result.energyTopology.powerSourceMode === "onboard_battery") && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 w-full gap-1 text-[11px]"
                            disabled={status === "loading"}
                            onClick={() => triggerBatchRerun(16)}
                          >
                            <Zap className="size-3 text-amber-300" />
                            全程能量/推进剂耗尽试车 (16s)
                          </Button>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {/* Domain Outcome Verdicts & Contact Summary */}
                {compilation.ok && telemetry && (
                  <section className="space-y-2 rounded-lg border border-border/75 bg-background/55 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-foreground">
                        <Activity className="size-3.5 text-primary" />
                        {isBatchStale ? "上次运行工况摘要" : "本轮仿真结论"}
                      </span>
                      <span className="mono text-[10.5px] text-muted-foreground">
                        {telemetry.durationS.toFixed(2)}s
                      </span>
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
                          : "调高轮毂电机转速或切换实时模式按 WASD 驾驶爬坡。"}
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
                  </section>
                )}
              </>
            )}

            {/* TAB 2: 传感器与闭环 */}
            {activeTab === "sensors" && (
              <>
                {compilation.ok && effectiveSensorCapabilities ? (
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
                    defaultExpanded={true}
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-border/80 bg-background/50 p-4 text-center text-xs text-muted-foreground">
                    模型编译通过后，即可在此配置 6 轴 IMU、激光高度计与编码器 PID 闭环回路。
                  </div>
                )}
              </>
            )}

            {/* TAB 3: 能量与推进剂 */}
            {activeTab === "energy" && (
              <>
                {compilation.ok && activeEnergySnapshot ? (
                  <>
                    <EnergyTelemetryStrip
                      topology={compilation.result.energyTopology}
                      snapshot={activeEnergySnapshot}
                      variant="card"
                      defaultExpanded={true}
                    />

                    {(compilation.result.energyTopology.hasPropellantTank ||
                      compilation.result.energyTopology.powerSourceMode === "onboard_battery") && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 w-full gap-1.5 text-xs"
                        disabled={status === "loading"}
                        onClick={() => triggerBatchRerun(16)}
                      >
                        <Zap className="size-3.5 text-amber-300" />
                        运行 16s 满载耗尽试车（验证 MECO / Brownout）
                      </Button>
                    )}

                    {compilation.result.motorCouplings.length > 0 && (
                      <div className="space-y-1.5 rounded-lg border border-border/75 bg-background/55 p-3">
                        <span className="block font-semibold text-foreground">电机—推进器动力学耦合</span>
                        {compilation.result.motorCouplings.map((mc) => (
                          <div
                            key={`${mc.kind}_${mc.effectorPath}`}
                            className={`rounded-md border px-2.5 py-1.5 text-[11px] ${
                              mc.active
                                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                                : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                            }`}
                          >
                            {mc.active ? (
                              <span>
                                ⚡ {mc.motorLabel} → {mc.effectorLabel}（
                                {mc.kind === "pump_speed" ? "F ∝ ω_pump" : "F ∝ ω²"} · 上限 {mc.maxForceN} N）
                              </span>
                            ) : (
                              <span>⚠️ {mc.effectorLabel} 当前 0 N：{mc.reason}</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-lg border border-dashed border-border/80 bg-background/50 p-4 text-center text-xs text-muted-foreground">
                    暂无可用能源与推进剂遥测数据。
                  </div>
                )}
              </>
            )}

            {/* TAB 4: 模型与导出 */}
            {activeTab === "model" && (
              <>
                <PhysicsModelCard
                  workspace={currentWorkspace}
                  assembly={displayAssembly}
                  compact={false}
                  hideSystemSummary={compilation.ok}
                  {...(compilation.ok
                    ? {
                        compilationStats: {
                          bodyCount: compilation.result.stats.bodyCount,
                          jointCount: compilation.result.stats.jointCount,
                          actuatorCount: compilation.result.actuatorMeta.length,
                          equalityCount: compilation.result.stats.equalityCount,
                          tendonCount: compilation.result.stats.tendonCount,
                          totalMassKg: compilation.result.stats.totalMassKg,
                          contactCount: activeSample?.contacts?.length ?? 0,
                          timestepS: simState?.info.timestepS ?? 0.002,
                        },
                        onInspectXml: () => setXmlOpen(true),
                        onExportXml: handleExportXml,
                      }
                    : {})}
                  {...(simState && simState.info.warnings.length > 0
                    ? { warnings: simState.info.warnings }
                    : {})}
                />
              </>
            )}
          </div>
        </aside>
      </div>

      {/* MJCF XML Source Viewer Dialog */}
      <Dialog open={xmlOpen} onOpenChange={setXmlOpen}>
        <DialogContent className="max-h-[86dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2 pr-6">
              <span>自动编译生成的 MuJoCo MJCF 物理描述源码</span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2 text-xs"
                disabled={!compilation.ok}
                onClick={handleExportXml}
              >
                <Download className="size-3.5" /> 导出 .xml
              </Button>
            </DialogTitle>
            <DialogDescription>
              下方 XML 由前端装配图、质量惯量矩阵、运动副螺旋轴与推力/闭环约束实时编译而成，直接送入 WASM 刚体积分器求解。
            </DialogDescription>
          </DialogHeader>
          <pre className="mono max-h-[60dvh] overflow-auto rounded border bg-[#0c1016] p-3 text-[11px] leading-relaxed text-emerald-200">
            {compilation.ok ? compilation.result.xml : compilation.error}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
