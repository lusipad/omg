import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Blocks,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  Download,
  Eye,
  FlaskConical,
  FolderOpen,
  Info,
  Layers,
  Library,
  Link2,
  Package,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  RotateCcw,
  Ruler,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import {
  analyzeAssemblyEngineering,
  formatAssemblyKinematicsCppHeader,
  measureAssemblyCaliper,
} from "@contracts/assembly-analysis";
import { solveArticulatedAssembly } from "@contracts/articulated-kinematics";
import { parseImportCatalog, type ModelRef } from "@contracts/import-catalog";
import {
  analyzeMachinePhysics,
  buildGantryMillTemplate,
  encapsulateSubtreeModule,
  encapsulateUserModule,
  MODULE_BLUEPRINTS,
  snapModuleOntoAssembly,
  type CustomModuleRecord,
} from "@contracts/machine-evolution";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { upsertMechanicalAssembly } from "@contracts/mechanical-assembly";
import {
  deriveEmergentMotorPhysics,
  encapsulateMotorAsDevicePackage,
} from "@contracts/motor-from-zero";
import { compileAssemblyToMujoco } from "@contracts/mujoco-compiler";
import {
  deriveAssemblyPhysicsModel,
  evaluateFromZeroLab,
  type FromZeroLabAction,
  type FromZeroLabId,
} from "@contracts/physics-explainer";
import { primitiveBoundingBoxMm, type AxisDir, type PrimitiveFinish } from "@contracts/primitive-parts";
import {
  addAssemblyClosure,
  attachCustomPackageToSandbox,
  buildAssemblyTreeRows,
  convertSandboxToSystemTwin,
  createChallengeStarter,
  createZeroBlankSandbox,
  deleteSandboxMachineFromWorkspace,
  extractSandboxBomSummary,
  findBestSnapTarget,
  listSavedSandboxMachines,
  loadSandboxMachineFromWorkspace,
  placeRootBlockInSandbox,
  REAL_VENDOR_BOM_PRESETS,
  removeAssemblyClosure,
  removeSandboxNode,
  SANDBOX_BLOCKS,
  sandboxBomToCsv,
  saveSandboxMachineToWorkspace,
  setAssemblyBaseMobility,
  snapBlockOntoAssembly,
  updateSandboxNode,
  type SandboxChallengeDef,
} from "@contracts/sandbox-challenges";
import { buildL3PmsmCutawayDriveTemplate } from "@contracts/l3-cutaway-templates";
import { type StudioRoute } from "@contracts/studio-navigation";
import { packageKey } from "@contracts/twin-device";
import { parseWorkspace, type TwinWorkspace } from "@contracts/twin-simulation";
import { buildReusableRocketTemplate, loadUniversalArchetype } from "@contracts/universal-archetypes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { IS_PAGES } from "@/const";
import { downloadBlob } from "@/lib/download";
import { describeModel, putModelBundle } from "@/lib/model-files";
import {
  LEARNING_TOPICS,
  type LearningTopicId,
  type ShowcaseTemplateId,
} from "@/lib/learning-topics";
import L3MultiphysicsBench, { type L3BenchDomain } from "./L3MultiphysicsBench";
import PrincipleToPracticeHub from "./PrincipleToPracticeHub";
import RoverChassisBench from "./RoverChassisBench";
import ServoFeedTrial from "./ServoFeedTrial";
import ServoMotorBench from "./ServoMotorBench";
import {
  DEFAULT_PMSM_SELECTION,
  EDU_CNC_X_AXIS_SPEC,
  installCustomMotorIntoCncWorkspace,
  pmsmRevisionTag,
  type PmsmPartSelection,
  type PmsmTrialSnapshot,
} from "@/lib/pmsm-feed-journey";
import { ROVER_WHEEL_POSITIONS, setRoverWheelDrive } from "@/lib/rover-wheel-drive";
import PrimitivePartCreator from "./PrimitivePartCreator";
import { SandboxBlockIcon } from "./SandboxBlockIcon";
import SandboxViewport3D from "./SandboxViewport3D";
import { VisionIntakePanel } from "./VisionIntakePanel";

const MujocoSandboxArena = lazy(() => import("./MujocoSandboxArena"));

export interface SandboxBuilderStudioProps {
  workspace: TwinWorkspace;
  initialChallengeId?: string;
  onSaveWorkspace: (next: TwinWorkspace) => void;
  onNavigate: (route: StudioRoute, message?: string) => void;
}

type StudioStage = "learn" | "build" | "simulate" | "l3";
type PaletteFilter = "all" | "frame" | "motion" | "actuator" | "sensor" | "modules";

interface MachineEditorSession {
  workspace: TwinWorkspace;
  assembly: MechanicalAssembly;
  commands: Record<string, number>;
  dirty: boolean;
  history: Array<{ workspace: TwinWorkspace; assembly: MechanicalAssembly }>;
}

const CUSTOM_MODULES_KEY = "gouyuan.custom_modules.v1";

const LEGACY_CHALLENGE_IDS: ReadonlySet<string> = new Set([
  "level-1-axis",
  "level-2-xy-stage",
  "level-3-cnc-mill",
  "level-4-robot-arm",
]);

const FILTER_TABS: ReadonlyArray<{ id: PaletteFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "frame", label: "骨架" },
  { id: "motion", label: "关节" },
  { id: "actuator", label: "动力" },
  { id: "sensor", label: "传感" },
  { id: "modules", label: "总成" },
];

const FINISH_EDIT_OPTIONS: Array<{ value: PrimitiveFinish; label: string }> = [
  { value: "aluminum", label: "铝合金本色" },
  { value: "anodized_black", label: "黑色阳极氧化" },
  { value: "steel", label: "碳钢 / 不锈钢" },
  { value: "brass", label: "铜合金" },
  { value: "spindle_red", label: "工业红漆" },
  { value: "workpiece_alloy", label: "毛坯灰绿" },
  { value: "sensor_amber", label: "传感琥珀色" },
  { value: "rubber_grip", label: "高摩擦橡胶" },
  { value: "aerospace_white", label: "航天白色复合" },
  { value: "pearl_crimson", label: "黛紫红金属板" },
  { value: "concrete_gray", label: "清水混凝土灰" },
  { value: "curtain_glass", label: "冰蓝玻璃幕墙" },
];

const formatNum = (v: number) => Number(v.toFixed(1)).toString();

function readCustomModules(): CustomModuleRecord[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_MODULES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomModuleRecord[]) : [];
  } catch {
    return [];
  }
}

function writeCustomModules(mods: readonly CustomModuleRecord[]): void {
  try {
    window.localStorage.setItem(CUSTOM_MODULES_KEY, JSON.stringify(mods));
  } catch {
    // ignore storage quota errors
  }
}

function getPrimaryLengthMm(
  bbox?: ReturnType<typeof primitiveBoundingBoxMm>,
  rawSpec?: Record<string, unknown>,
): number | undefined {
  if (!rawSpec) return bbox?.[0];
  if (typeof rawSpec.lengthMm === "number") return rawSpec.lengthMm;
  if (typeof rawSpec.railLengthMm === "number") return rawSpec.railLengthMm;
  if (typeof rawSpec.widthMm === "number") return rawSpec.widthMm;
  if (typeof rawSpec.bodyLengthMm === "number") return rawSpec.bodyLengthMm;
  return bbox?.[0];
}

function makeInitialSession(initialChallengeId?: string): { stage: StudioStage; session: MachineEditorSession } {
  if (initialChallengeId === "free-sandbox") {
    const zero = createZeroBlankSandbox();
    return {
      stage: "build",
      session: { workspace: zero.workspace, assembly: zero.assembly, commands: {}, dirty: false, history: [] },
    };
  }
  if (initialChallengeId && LEGACY_CHALLENGE_IDS.has(initialChallengeId)) {
    const starter = createChallengeStarter(initialChallengeId as SandboxChallengeDef["id"]);
    return {
      stage: "build",
      session: {
        workspace: starter.workspace,
        assembly: starter.assembly,
        commands: { ...starter.assembly.commands },
        dirty: false,
        history: [],
      },
    };
  }
  const preset = loadUniversalArchetype("four-wheel-rover");
  return {
    stage: "learn",
    session: {
      workspace: preset.workspace,
      assembly: preset.assembly,
      commands: { ...preset.assembly.commands },
      dirty: false,
      history: [],
    },
  };
}

export default function SandboxBuilderStudio({
  workspace,
  initialChallengeId,
  onSaveWorkspace,
  onNavigate,
}: SandboxBuilderStudioProps) {
  const initialState = useMemo(() => makeInitialSession(initialChallengeId), [initialChallengeId]);

  const [stage, setStage] = useState<StudioStage>(initialState.stage);
  const [activeTopicId, setActiveTopicId] = useState<LearningTopicId | null>(null);
  const [learningStep, setLearningStep] = useState<1 | 2 | 3 | 4>(1);
  const [roverEditorOpen, setRoverEditorOpen] = useState(false);
  const lastRoverPreset = useRef<number | undefined>(undefined);
  const [pmsmEditorOpen, setPmsmEditorOpen] = useState(false);
  const [pmsmSelection, setPmsmSelection] = useState<PmsmPartSelection>(DEFAULT_PMSM_SELECTION);
  const [pmsmTargetMm, setPmsmTargetMm] = useState(10);
  const [pmsmLastRun, setPmsmLastRun] = useState<PmsmTrialSnapshot | null>(null);
  const [pmsmBaseline, setPmsmBaseline] = useState<PmsmTrialSnapshot | null>(null);
  const [pmsmWorkbenchBusy, setPmsmWorkbenchBusy] = useState(false);
  const [l3Domain, setL3Domain] = useState<L3BenchDomain>("pmsm");
  const [session, setSession] = useState<MachineEditorSession>(initialState.session);
  const [customModules, setCustomModules] = useState<CustomModuleRecord[]>(readCustomModules);
  const [encapsulateDraft, setEncapsulateDraft] = useState("");

  // Guided lab state
  const [fromZeroLabId, setFromZeroLabId] = useState<FromZeroLabId | "">("");
  const [labEngineModuleId, setLabEngineModuleId] = useState("");
  const [labMotorModuleSaved, setLabMotorModuleSaved] = useState(false);

  // 3D viewport & part editor state
  const [xrayMode, setXrayMode] = useState(false);
  const [explodePct, setExplodePct] = useState(0);
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [preferredParentId, setPreferredParentId] = useState("");
  const [armedItem, setArmedItem] = useState<{ kind: "block" | "module" | "custom"; id: string } | null>(null);
  const [paletteFilter, setPaletteFilter] = useState<PaletteFilter>("all");
  const [hoverHint, setHoverHint] = useState("");
  const [outlinerOpen, setOutlinerOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<"left" | "right">("left");
  const [fitToken, setFitToken] = useState(1);

  // Selected part secondary drafts
  const [customWidthInput, setCustomWidthInput] = useState("");
  const [customMassInput, setCustomMassInput] = useState("");
  const [thrusterDraftN, setThrusterDraftN] = useState("");
  const [coupleTargetDraft, setCoupleTargetDraft] = useState("");
  const [coupleRatioDraft, setCoupleRatioDraft] = useState("-1");

  // Closure builder drafts
  const [closureNodeA, setClosureNodeA] = useState("");
  const [closureNodeB, setClosureNodeB] = useState("");
  const [closureKind, setClosureKind] = useState<"connect" | "weld" | "spring">("connect");

  // Modals & transient feedback
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [bomOpen, setBomOpen] = useState(false);
  const [sizingOpen, setSizingOpen] = useState(false);
  const [caliperMode, setCaliperMode] = useState(false);
  const [caliperAnchorId, setCaliperAnchorId] = useState("");
  const [photoOpen, setPhotoOpen] = useState(false);
  const [customCreatorOpen, setCustomCreatorOpen] = useState(false);
  const [saveNameDraft, setSaveNameDraft] = useState("");
  const [saveFeedback, setSaveFeedback] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    writeCustomModules(customModules);
  }, [customModules]);

  useEffect(() => {
    if (!saveFeedback) return;
    const timer = window.setTimeout(() => setSaveFeedback(""), 2400);
    return () => window.clearTimeout(timer);
  }, [saveFeedback]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setArmedItem(null);
        setPreferredParentId("");
        setHoverHint("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const solved = useMemo(
    () =>
      solveArticulatedAssembly(session.workspace, session.assembly, {
        commandOverrides: session.commands,
        explodeFactor: explodePct / 100,
      }),
    [session.workspace, session.assembly, session.commands, explodePct],
  );

  const treeRows = useMemo(
    () => buildAssemblyTreeRows(session.workspace, session.assembly, solved),
    [session.workspace, session.assembly, solved],
  );

  const bomRows = useMemo(
    () => extractSandboxBomSummary(session.workspace, session.assembly),
    [session.workspace, session.assembly],
  );

  const savedMachines = useMemo(() => listSavedSandboxMachines(workspace), [workspace]);

  const livePhysics = useMemo(
    () => analyzeMachinePhysics(session.workspace, session.assembly),
    [session.workspace, session.assembly],
  );

  const physicsModel = useMemo(
    () => deriveAssemblyPhysicsModel(session.workspace, session.assembly, selectedNodeId),
    [session.workspace, session.assembly, selectedNodeId],
  );

  const assemblyAnalysis = useMemo(
    () => analyzeAssemblyEngineering(session.workspace, session.assembly, session.commands),
    [session.workspace, session.assembly, session.commands],
  );

  const interferingNodeIds = useMemo(
    () => Array.from(new Set(assemblyAnalysis.interferences.flatMap((it) => [it.nodeA, it.nodeB]))),
    [assemblyAnalysis.interferences],
  );

  const caliperResult = useMemo(
    () =>
      caliperMode && caliperAnchorId && selectedNodeId && caliperAnchorId !== selectedNodeId
        ? measureAssemblyCaliper(session.workspace, session.assembly, caliperAnchorId, selectedNodeId, {
            commands: session.commands,
          })
        : null,
    [caliperMode, caliperAnchorId, selectedNodeId, session.workspace, session.assembly, session.commands],
  );

  const caliperOverlay = useMemo(
    () =>
      caliperResult
        ? {
            pointAMm: caliperResult.pointAMm,
            pointBMm: caliperResult.pointBMm,
            labelText: `📏 ${caliperResult.distanceMm} mm (ΔX ${caliperResult.deltaMm[0]} · ΔY ${caliperResult.deltaMm[1]} · ΔZ ${caliperResult.deltaMm[2]} · ∠${caliperResult.normalAngleDeg}°)`,
          }
        : null,
    [caliperResult],
  );

  const activeLabEval = useMemo(
    () =>
      fromZeroLabId
        ? evaluateFromZeroLab(fromZeroLabId, session.workspace, session.assembly, physicsModel, {
            engineModuleSaved: Boolean(labEngineModuleId),
            engineModuleId: labEngineModuleId || undefined,
            motorModuleSaved: labMotorModuleSaved,
          })
        : null,
    [fromZeroLabId, session.workspace, session.assembly, physicsModel, labEngineModuleId, labMotorModuleSaved],
  );

  const userCustomMotorModules = useMemo(() => {
    let zMod: CustomModuleRecord | undefined;
    let yMod: CustomModuleRecord | undefined;
    for (const cm of customModules) {
      const m = deriveEmergentMotorPhysics(cm.workspace, cm.assembly);
      if (!m.operational) continue;
      if (Math.abs(m.rotorJointAxis?.[1] ?? 0) > 0.5) {
        if (!yMod) yMod = cm;
      } else if (!zMod) {
        zMod = cm;
      }
    }
    return { zMod, yMod };
  }, [customModules]);

  const filteredBlocks = useMemo(
    () =>
      paletteFilter === "all" || paletteFilter === "modules"
        ? SANDBOX_BLOCKS
        : SANDBOX_BLOCKS.filter((b) => b.category === paletteFilter),
    [paletteFilter],
  );

  const physicsHighlight = useMemo(
    () => ({
      overloadedNodeIds: livePhysics.overloadedNodeIds,
      columnDeflectionUm: livePhysics.columnDeflectionUm,
      cuttingForceN: livePhysics.cuttingForceN,
      thrustForceN: livePhysics.thrustForceN,
      hasSpindle: livePhysics.hasSpindle,
    }),
    [livePhysics],
  );

  const pushSessionUpdate = useCallback((nextWorkspace: TwinWorkspace, nextAssembly: MechanicalAssembly, commands = nextAssembly.commands) => {
    setSession((prev) => ({
      workspace: nextWorkspace,
      assembly: nextAssembly,
      commands: { ...commands },
      dirty: true,
      history: [...prev.history.slice(-15), { workspace: prev.workspace, assembly: prev.assembly }],
    }));
  }, []);

  function resolveModuleData(item: { kind: "module" | "custom"; id: string }) {
    return item.kind === "module"
      ? MODULE_BLUEPRINTS.find((m) => m.id === item.id)?.buildFn()
      : (() => {
          const cm = customModules.find((c) => c.id === item.id);
          return cm ? { workspace: cm.workspace, assembly: cm.assembly } : undefined;
        })();
  }

  function inferModuleProbeBlockId(modData: { workspace: TwinWorkspace; assembly: MechanicalAssembly }): string {
    const modPkgs = new Map(modData.workspace.packages.map((p) => [packageKey(p), p]));
    if (modData.assembly.nodes.some((n) => n.thruster?.coupleMode === "pump_speed" || n.thruster?.coupleMode === "direct")) {
      return "laval_nozzle";
    }
    if (modData.assembly.nodes.some((n) => n.thruster?.coupleMode === "rotor_aero")) {
      return "bldc_motor";
    }
    if (modData.assembly.nodes.some((n) => modPkgs.get(n.packageKey)?.primitive?.finish === "rubber_grip")) {
      return "hub_motor_y";
    }
    const emergentMotor = deriveEmergentMotorPhysics(modData.workspace, modData.assembly);
    if (emergentMotor.atomCount > 0) {
      return Math.abs(emergentMotor.rotorJointAxis?.[1] ?? 0) > 0.5 ? "hub_motor_y" : "bldc_motor";
    }
    return "table_plate";
  }

  function openModuleForEdit(modData: { workspace: TwinWorkspace; assembly: MechanicalAssembly }) {
    setError("");
    pushSessionUpdate(modData.workspace, modData.assembly);
    setSelectedNodeId("");
    setPreferredParentId("");
    setArmedItem(null);
    setFitToken((n) => n + 1);
    setHoverHint(`已拆开总成「${modData.assembly.name}」逐件编辑`);
  }

  function applyModularInsert(
    item: { kind: "block" | "module" | "custom"; id: string },
    parentNodeId: string,
    parentMountId: string,
  ) {
    setError("");
    try {
      if (item.kind === "block") {
        const res = snapBlockOntoAssembly(session.workspace, session.assembly, item.id, parentNodeId, parentMountId);
        pushSessionUpdate(res.workspace, res.assembly);
        setSelectedNodeId(res.addedNodeId);
      } else {
        const modData = resolveModuleData({ kind: item.kind, id: item.id });
        if (!modData) throw new Error(`找不到封装模块：${item.id}`);
        const res = snapModuleOntoAssembly(session.workspace, session.assembly, modData, parentNodeId, parentMountId);
        pushSessionUpdate(res.workspace, res.assembly);
        setSelectedNodeId(res.outputNodeId);
      }
      setArmedItem(null);
      setPreferredParentId("");
      setHoverHint("");
      setCustomWidthInput("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "装配吸附失败，请检查安装面。");
    }
  }

  function quickAttachItem(item: { kind: "block" | "module" | "custom"; id: string }, overrideParentId?: string) {
    setError("");
    if (session.assembly.nodes.length === 0) {
      if (item.kind === "module" || item.kind === "custom") {
        const modData = resolveModuleData({ kind: item.kind, id: item.id });
        if (!modData) {
          setError(`找不到封装模块：${item.id}`);
          return;
        }
        openModuleForEdit(modData);
        return;
      }
      try {
        const res = placeRootBlockInSandbox(session.workspace, session.assembly, item.id);
        pushSessionUpdate(res.workspace, res.assembly);
        setSelectedNodeId(res.addedNodeId);
        setArmedItem(null);
        setFitToken((n) => n + 1);
        setHoverHint("已放置第 1 件基准刚体并建立根坐标系");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "放置根零件失败。");
      }
      return;
    }

    const hintParent = overrideParentId ?? (preferredParentId || undefined);
    const probeBlockId =
      item.kind === "block"
        ? item.id
        : (() => {
            const modData = resolveModuleData({ kind: item.kind, id: item.id });
            return modData ? inferModuleProbeBlockId(modData) : "table_plate";
          })();
    const best = findBestSnapTarget(session.workspace, session.assembly, probeBlockId, hintParent);
    if (!best) {
      setError("当前没有合适的空闲安装面，请在右侧结构树点 + 指定父零件。");
      return;
    }
    applyModularInsert(item, best.parentNodeId, best.parentMountId);
    setHoverHint(`已吸合到「${best.parentLabel}」的 ${best.mountLabel}`);
  }

  function loadShowcaseData(id: ShowcaseTemplateId) {
    return id === "gantry-mill"
      ? buildGantryMillTemplate()
      : id === "pmsm-cutaway-drive"
        ? buildL3PmsmCutawayDriveTemplate()
        : loadUniversalArchetype(id);
  }

  function startBlankCanvas(labId: FromZeroLabId | "" = "", keepTopicId: LearningTopicId | null = null) {
    lastRoverPreset.current = undefined;
    setError("");
    const zero = createZeroBlankSandbox();
    pushSessionUpdate(zero.workspace, zero.assembly);
    setFromZeroLabId(labId);
    setLabEngineModuleId("");
    setLabMotorModuleSaved(false);
    setActiveTopicId(keepTopicId);
    if (keepTopicId) setLearningStep(3);
    setArmedItem(null);
    setSelectedNodeId("");
    setPreferredParentId("");
    setExplodePct(0);
    setXrayMode(false);
    setPaletteFilter("all");
    setHoverHint("");
    setStage("build");
    setFitToken((n) => n + 1);
  }

  function handleLoadShowcase(id: ShowcaseTemplateId, targetStage: "build" | "simulate") {
    lastRoverPreset.current = undefined;
    setError("");
    const loaded = loadShowcaseData(id);
    pushSessionUpdate(loaded.workspace, loaded.assembly);
    setFromZeroLabId("");
    setLabEngineModuleId("");
    setLabMotorModuleSaved(false);
    setActiveTopicId(null);
    setArmedItem(null);
    setSelectedNodeId("");
    setPreferredParentId("");
    const isCutaway = id === "pmsm-cutaway-drive" && targetStage === "build";
    setExplodePct(isCutaway ? 36 : 0);
    setXrayMode(isCutaway);
    setHoverHint(
      isCutaway
        ? "已开启 X-Ray 外壳半透明透视与 36% 爆炸拆解 — 可逐件点击检视铜绕组、磁瓦、抱闸与光学码盘"
        : "",
    );
    setStage(targetStage);
    setFitToken((n) => n + 1);
  }

  function handleSelectTopic(topicId: LearningTopicId | null) {
    setError("");
    setArmedItem(null);
    setActiveTopicId(topicId);
    setLearningStep(1);
    setStage("learn");
  }

  function handleEnterDissect(topicId: LearningTopicId, drivenWheels?: number) {
    const topic = LEARNING_TOPICS.find((t) => t.id === topicId);
    if (!topic) return;
    setError("");
    const resumeRover = topicId === "rover" && session.assembly.id === "archetype-four-wheel-rover";
    const resumePmsm = topicId === "pmsm" && session.assembly.id === "l3-pmsm-cutaway-drive";
    const resumeFocused = resumeRover || resumePmsm;
    const loaded = resumeFocused ? session : loadShowcaseData(topic.templateId);
    let assembly = loaded.assembly;
    if (topicId === "rover" && drivenWheels !== undefined && (!resumeRover || drivenWheels !== lastRoverPreset.current)) {
      for (const [index, wheel] of ROVER_WHEEL_POSITIONS.entries()) {
        assembly = setRoverWheelDrive(loaded.workspace, assembly, wheel.id, index < drivenWheels);
      }
      lastRoverPreset.current = drivenWheels;
    }
    if (!resumeFocused || assembly !== loaded.assembly) {
      const nextWorkspace = assembly === loaded.assembly ? loaded.workspace : upsertMechanicalAssembly(loaded.workspace, assembly);
      pushSessionUpdate(nextWorkspace, assembly, resumeFocused ? session.commands : assembly.commands);
    }
    setRoverEditorOpen(false);
    setPmsmEditorOpen(false);
    setFromZeroLabId("");
    setLabEngineModuleId("");
    setActiveTopicId(topicId);
    setLearningStep(2);
    setArmedItem(null);
    setPreferredParentId("");
    setXrayMode(topicId !== "rover");
    setExplodePct(topicId === "rover" || topicId === "pmsm" ? 0 : 38);
    const firstSpot = topic.hotspots[0];
    setSelectedNodeId(
      topicId === "rover" ? "wheel_fl" : topicId === "pmsm" ? "rotor_shaft" : firstSpot?.nodeId ?? "",
    );
    setHoverHint(topicId !== "rover" && topicId !== "pmsm" && firstSpot ? `${firstSpot.label}：${firstSpot.note}` : "");
    setStage("build");
    setFitToken((n) => n + 1);
  }

  function handleEnterGuidedBuild(topicId: LearningTopicId) {
    const topic = LEARNING_TOPICS.find((t) => t.id === topicId);
    if (!topic) return;
    if (topic.labId) {
      startBlankCanvas(topic.labId, topicId);
      return;
    }
    setError("");
    const loaded = loadShowcaseData(topic.templateId);
    pushSessionUpdate(loaded.workspace, loaded.assembly);
    setFromZeroLabId("");
    setLabEngineModuleId("");
    setActiveTopicId(topicId);
    setLearningStep(3);
    setArmedItem(null);
    setPreferredParentId("");
    setXrayMode(true);
    setExplodePct(20);
    setSelectedNodeId(topic.hotspots[topic.hotspots.length - 1]?.nodeId ?? "");
    setHoverHint("可点选右栏零件修改尺寸、材质或关节属性，准备就绪后进入「④ 真物理验收」");
    setStage("build");
    setFitToken((n) => n + 1);
  }

  function handleEnterTopicVerify(topicId: LearningTopicId, mode?: "mujoco" | "l3") {
    const topic = LEARNING_TOPICS.find((t) => t.id === topicId);
    if (!topic) return;
    setError("");
    setArmedItem(null);
    setActiveTopicId(topicId);
    setLearningStep(4);
    const builtCustomMotorInLab =
      topicId === "pmsm" && fromZeroLabId === "lab-motor" && session.assembly.nodes.length > 0;
    if (mode === "l3") {
      setL3Domain(topic.l3Domain ?? "pmsm");
      setStage("l3");
      return;
    }
    if (topicId === "pmsm" && !builtCustomMotorInLab && session.assembly.id !== "l3-pmsm-cutaway-drive") {
      const loaded = loadShowcaseData(topic.templateId);
      pushSessionUpdate(loaded.workspace, loaded.assembly);
    } else if (session.assembly.nodes.length === 0) {
      const loaded = loadShowcaseData(topic.templateId);
      pushSessionUpdate(loaded.workspace, loaded.assembly);
    }
    setStage("simulate");
  }

  function handleInspectL3Cutaway(domain: L3BenchDomain) {
    setError("");
    const loaded =
      domain === "pmsm" ? buildL3PmsmCutawayDriveTemplate() : buildReusableRocketTemplate();
    pushSessionUpdate(loaded.workspace, loaded.assembly);
    setFromZeroLabId("");
    setLabEngineModuleId("");
    setArmedItem(null);
    setSelectedNodeId("");
    setPreferredParentId("");
    setXrayMode(true);
    setExplodePct(38);
    setHoverHint(
      domain === "pmsm"
        ? "X-Ray 透视解剖：铝合金机壳已半透明化，内部硅钢叠片、6相紫铜绕组、N42SH磁瓦、抱闸与23-bit码盘清晰可见"
        : "X-Ray 透视解剖：箭体蒙皮与整流罩已半透明化，内部共底隔框、环形防晃挡板、COPV氦气球瓶、液氧下导流管与MVac真空喷管清晰可见",
    );
    setStage("build");
    setFitToken((n) => n + 1);
  }

  function handleSimulateL3Mujoco(domain: L3BenchDomain) {
    setError("");
    const loaded =
      domain === "pmsm" ? buildL3PmsmCutawayDriveTemplate() : buildReusableRocketTemplate();
    pushSessionUpdate(loaded.workspace, loaded.assembly);
    setFromZeroLabId("");
    setLabEngineModuleId("");
    setArmedItem(null);
    setSelectedNodeId("");
    setPreferredParentId("");
    setXrayMode(false);
    setExplodePct(0);
    setStage("simulate");
    setFitToken((n) => n + 1);
  }

  function handleLabEncapsulateEngine() {
    setError("");
    try {
      const rec = encapsulateUserModule(session.workspace, session.assembly, "自造电泵矢量发动机总成");
      setCustomModules((prev) => [rec, ...prev.slice(0, 15)]);
      setLabEngineModuleId(rec.id);
      const zero = createZeroBlankSandbox();
      pushSessionUpdate(zero.workspace, zero.assembly);
      setArmedItem(null);
      setSelectedNodeId("");
      setPreferredParentId("");
      setFitToken((n) => n + 1);
      setSaveFeedback(`已封装「${rec.name}」，请放置贮箱并挂载该总成！`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "封装发动机总成失败。");
    }
  }

  function handleLabEncapsulateMotor() {
    setError("");
    try {
      const encapZ = encapsulateMotorAsDevicePackage(session.workspace, session.assembly, {
        model: "自造高速无刷电机 (Z轴总成)",
        shaftAxis: "z",
      });
      const encapY = encapsulateMotorAsDevicePackage(session.workspace, session.assembly, {
        model: "自造无刷轮毂电机 (Y轴总成)",
        shaftAxis: "y",
      });
      const innerZ =
        encapZ.motorPackage.mechanics?.kind === "assembly"
          ? encapZ.motorPackage.mechanics.assembly
          : session.assembly;
      const innerY =
        encapY.motorPackage.mechanics?.kind === "assembly"
          ? encapY.motorPackage.mechanics.assembly
          : session.assembly;
      const modZ = encapsulateUserModule(encapZ.workspace, innerZ, "自造高速无刷电机 (Z轴动力源)");
      const modY = encapsulateUserModule(encapY.workspace, innerY, "自造无刷轮毂电机 (Y轴轮驱)");
      setCustomModules((prev) => [
        modZ,
        modY,
        ...prev.filter((m) => m.name !== modZ.name && m.name !== modY.name).slice(0, 14),
      ]);
      setLabMotorModuleSaved(true);
      pushSessionUpdate(encapZ.workspace, session.assembly);
      setArmedItem(null);
      setSaveFeedback("已封装自造无刷电机模块（含 Z 轴电泵/旋翼版与 Y 轴车轮版）！");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "封装无刷电机模块失败。");
    }
  }

  function handleAutoCoupleCounterRotor() {
    const motors = session.assembly.nodes.filter((n) => {
      const pkg = session.workspace.packages.find((p) => packageKey(p) === n.packageKey);
      const j = pkg?.mechanics?.kind === "part" ? pkg.mechanics.joint : undefined;
      return j?.type === "hinge" && Math.abs(j.axis[2]) > 0.5;
    });
    if (motors.length < 2) return;
    mutateSelectedNode(motors[1]!.id, { coupledTo: { path: motors[0]!.id, ratio: -1 } });
  }

  function handleLabStepAction(action: FromZeroLabAction) {
    if (action.kind === "block") {
      quickAttachItem({ kind: "block", id: action.blockId });
    } else if (action.kind === "set_free") {
      mutateAssemblyConfig((asm) => setAssemblyBaseMobility(asm, "free"));
    } else if (action.kind === "encapsulate_motor") {
      handleLabEncapsulateMotor();
    } else if (action.kind === "encapsulate_engine") {
      if (fromZeroLabId === "lab-motor") {
        handleLabEncapsulateMotor();
      } else {
        handleLabEncapsulateEngine();
      }
    } else if (action.kind === "attach_module") {
      const isCustom = customModules.some((c) => c.id === action.moduleId);
      quickAttachItem({ kind: isCustom ? "custom" : "module", id: action.moduleId });
    } else {
      handleAutoCoupleCounterRotor();
    }
  }

  function undoBuild() {
    setSession((prev) => {
      const last = prev.history.at(-1);
      if (!last) return prev;
      return {
        workspace: last.workspace,
        assembly: last.assembly,
        commands: { ...last.assembly.commands },
        dirty: true,
        history: prev.history.slice(0, -1),
      };
    });
    setSelectedNodeId("");
    setPreferredParentId("");
    setArmedItem(null);
    setHoverHint("");
  }

  function mutateSelectedNode(nodeId: string, patch: Parameters<typeof updateSandboxNode>[3]) {
    setError("");
    try {
      const res = updateSandboxNode(session.workspace, session.assembly, nodeId, patch);
      setSession((prev) => ({
        ...prev,
        workspace: res.workspace,
        assembly: res.assembly,
        dirty: true,
        history: [...prev.history.slice(-15), { workspace: prev.workspace, assembly: prev.assembly }],
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "修改零件参数失败。");
    }
  }

  function mutateAssemblyConfig(updater: (asm: MechanicalAssembly) => MechanicalAssembly) {
    setError("");
    try {
      const nextAsm = updater(session.assembly);
      setSession((prev) => ({
        ...prev,
        assembly: nextAsm,
        dirty: true,
        history: [...prev.history.slice(-15), { workspace: prev.workspace, assembly: prev.assembly }],
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "修改装配物理设置失败。");
    }
  }

  function deleteNodeById(nodeId: string) {
    setError("");
    try {
      const nextAsm = removeSandboxNode(session.workspace, session.assembly, nodeId);
      pushSessionUpdate(session.workspace, nextAsm);
      if (selectedNodeId === nodeId) setSelectedNodeId("");
      if (preferredParentId === nodeId) setPreferredParentId("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "删除零件失败。");
    }
  }

  function handleSaveCurrentMachine(options?: { asNewCopy?: boolean; customName?: string }) {
    setError("");
    try {
      const res = saveSandboxMachineToWorkspace(workspace, session.workspace, session.assembly, options);
      onSaveWorkspace(res.workspace);
      setSession((prev) => ({ ...prev, assembly: res.savedAssembly, dirty: false }));
      setSaveFeedback(`已保存「${res.savedAssembly.name}」`);
      setSaveNameDraft("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存机器失败。");
    }
  }

  function handleOpenSaved(assemblyId: string, targetStage: "build" | "simulate") {
    setError("");
    try {
      const loaded = loadSandboxMachineFromWorkspace(workspace, assemblyId);
      lastRoverPreset.current = undefined;
      setSession({
        workspace: loaded.workspace,
        assembly: loaded.assembly,
        commands: { ...loaded.assembly.commands },
        dirty: false,
        history: [],
      });
      setFromZeroLabId("");
      setLabEngineModuleId("");
      setLibraryOpen(false);
      setSelectedNodeId("");
      setPreferredParentId("");
      setArmedItem(null);
      setStage(targetStage);
      setFitToken((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "载入作品失败。");
    }
  }

  function handleEncapsulateAsModule() {
    setError("");
    try {
      const rec = encapsulateUserModule(
        session.workspace,
        session.assembly,
        encapsulateDraft || session.assembly.name,
      );
      setCustomModules((prev) => [rec, ...prev.slice(0, 15)]);
      setEncapsulateDraft("");
      setSaveFeedback(`已封装模块「${rec.name}」`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "封装模块失败。");
    }
  }

  function launchClosedLoopTwin() {
    setError("");
    try {
      const { workspace: convertedWs, system } = convertSandboxToSystemTwin(session.workspace, session.assembly);
      const merged = upsertMechanicalAssembly(convertedWs, session.assembly);
      const finalWs: TwinWorkspace = {
        ...workspace,
        ...merged,
        packages: [
          ...workspace.packages.filter((p) => !merged.packages.some((mp) => packageKey(mp) === packageKey(p))),
          ...merged.packages,
        ],
        systems: [...(workspace.systems ?? []).filter((s) => s.id !== system.id), system],
      };
      onSaveWorkspace(finalWs);
      setBomOpen(false);
      onNavigate({ view: "workbench", target: `system:${system.id}` }, `已生成闭环仿真系统「${system.name}」。`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "转换 Modelica 闭环系统失败。");
    }
  }

  async function launchPmsmCncWorkbench() {
    if (pmsmWorkbenchBusy) return;
    setError("");
    setPmsmWorkbenchBusy(true);
    try {
      const hasExistingCncA = Boolean(
        workspace.factories?.some((f) =>
          f.resources.some((r) => {
            if (r.id !== "cnc-a") return false;
            const pkg = workspace.packages.find((p) => packageKey(p) === r.packageKey);
            return pkg?.axisPorts?.some((port) => port.id === "x" && port.fit === EDU_CNC_X_AXIS_SPEC.fit);
          }),
        ),
      );
      let factoryTemplateWs = workspace;
      if (!hasExistingCncA) {
        const { loadStudioExample } = await import("@/lib/studio-example-workspace");
        const ac = new AbortController();
        const loaded = await loadStudioExample("factory", ac.signal, "assemblies/cnc-factory/project.twin.json");
        factoryTemplateWs = loaded.workspace;
      }
      const installed = installCustomMotorIntoCncWorkspace(
        workspace,
        factoryTemplateWs,
        pmsmSelection,
        pmsmTargetMm,
      );
      onSaveWorkspace(installed.workspace);
      onNavigate(
        {
          view: "workbench",
          target: `factory:${installed.layout.id}`,
          motorAxis: "cnc-a",
          axis: "x",
        },
        `已将自组电机「EDU-40 @ ${pmsmRevisionTag(pmsmSelection)}」装入 CNC-A 的 X 轴，可直接复算或继续三轴圆槽加工。`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "装入 CNC-A 专业工作台失败。");
    } finally {
      setPmsmWorkbenchBusy(false);
    }
  }

  async function launchMujocoPro() {
    setError("");
    try {
      const compiled = compileAssemblyToMujoco(session.workspace, session.assembly);
      const baseRef = await describeModel(compiled.bundle);
      const ref: ModelRef = { ...baseRef, run: compiled.recommendedRun };
      await putModelBundle(ref, compiled.bundle);
      const baseWs = parseWorkspace(workspace);
      const existingCatalog = baseWs.catalog ?? { models: [], materials: [] };
      const finalWs: TwinWorkspace = {
        ...baseWs,
        catalog: parseImportCatalog(
          {
            models: [...existingCatalog.models.filter((m) => m.id !== ref.id), ref],
            materials: existingCatalog.materials,
          },
          baseWs.packages,
        ),
      };
      onSaveWorkspace(finalWs);
      setBomOpen(false);
      onNavigate({ view: "workbench", target: `model:${ref.id}` }, `已载入专业台 MuJoCo 求解器「${session.assembly.name}」。`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "送入 MuJoCo 多体求解台失败。");
    }
  }

  const selectedSolved = solved.nodes.find((n) => n.path === selectedNodeId);
  const selectedRawNode = session.assembly.nodes.find((n) => n.id === selectedNodeId);
  const selectedPkg = selectedRawNode
    ? session.workspace.packages.find((p) => packageKey(p) === selectedRawNode.packageKey)
    : undefined;
  const selectedPart = selectedPkg?.mechanics?.kind === "part" ? selectedPkg.mechanics : undefined;
  const selectedPrimaryLen = selectedPkg?.primitive
    ? getPrimaryLengthMm(
        primitiveBoundingBoxMm(selectedPkg.primitive),
        selectedPkg.primitive as unknown as Record<string, unknown>,
      )
    : undefined;
  const selectedControl = selectedSolved
    ? solved.activeControls.find((c) => c.path === selectedSolved.path)
    : undefined;

  const preferredParentNode = preferredParentId
    ? session.assembly.nodes.find((n) => n.id === preferredParentId)
    : undefined;

  const leadPhysicsSection = physicsModel.sections[0];

  const caliperAnchorNode = caliperAnchorId
    ? session.assembly.nodes.find((n) => n.id === caliperAnchorId)
    : undefined;

  const viewportHudText = armedItem
    ? preferredParentNode
      ? `点击「${preferredParentNode.label ?? preferredParentNode.id}」的蓝色球吸附`
      : "点击 3D 青色球吸附（或点击右栏 + 号）"
    : caliperMode
      ? caliperResult
        ? `卡尺：${caliperResult.labelA} ↔ ${caliperResult.labelB} = ${caliperResult.distanceMm} mm`
        : caliperAnchorNode
          ? `起点「${caliperAnchorNode.label ?? caliperAnchorNode.id}」— 点击第 2 个零件测距`
          : "卡尺已开启 — 依次点击 2 个零件测距"
      : hoverHint;

  const activeTopic = useMemo(
    () => (activeTopicId ? LEARNING_TOPICS.find((t) => t.id === activeTopicId) ?? null : null),
    [activeTopicId],
  );
  const roverJourney = activeTopicId === "rover" && session.assembly.id === "archetype-four-wheel-rover";
  const pmsmJourney =
    activeTopicId === "pmsm" && !fromZeroLabId && session.assembly.id === "l3-pmsm-cutaway-drive";
  const focusedRoverBuild = roverJourney && stage === "build" && !roverEditorOpen;
  const focusedPmsmBuild = pmsmJourney && stage === "build" && !pmsmEditorOpen;
  const focusedBuild = focusedRoverBuild || focusedPmsmBuild;
  const focusedRoverSim = roverJourney && stage === "simulate";
  const focusedPmsmSim = pmsmJourney && stage === "simulate";
  const focusedSimulation = focusedRoverSim || focusedPmsmSim;
  const simpleHeader = stage === "learn" || focusedBuild || focusedSimulation;

  return (
    <div className={`flex h-full min-h-0 flex-1 flex-col overflow-hidden ${simpleHeader ? "" : "gap-2 p-2 sm:p-2.5"}`}>
      <header className={simpleHeader ? "studio-masthead" : "surface flex shrink-0 flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 lg:flex-nowrap"}>
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <h1 className={simpleHeader ? "studio-brand" : "flex shrink-0 items-center gap-1.5 text-sm font-semibold"}>
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} className={simpleHeader ? undefined : "size-5"} alt="" />
            <span>构元</span>
            {simpleHeader && <span className="studio-brand-caption">机械造物台</span>}
          </h1>
          {!simpleHeader && (
            <Button
              size="sm"
              variant="outline"
              className="hidden h-7 max-w-[8rem] gap-1 px-2 text-xs sm:inline-flex lg:max-w-[13rem]"
              onClick={() => {
                setSaveNameDraft(session.assembly.name);
                setLibraryOpen(true);
              }}
            >
              <FolderOpen className="size-3.5 shrink-0 text-primary" />
              <span className="truncate">{session.assembly.name}</span>
            </Button>
          )}
        </div>

        <nav aria-label="造物工作流阶段" className={simpleHeader ? "studio-stage-nav" : "flex shrink-0 items-center gap-0.5 rounded-md border bg-background/70 p-0.5 max-lg:order-last max-lg:w-full max-lg:justify-center max-sm:[&>button]:flex-1 max-sm:[&>button]:gap-1 max-sm:[&>button]:px-1"}>
          <Button
            size="sm"
            aria-current={stage === "learn" ? "page" : undefined}
            variant={stage === "learn" ? "default" : "ghost"}
            className="h-7 whitespace-nowrap px-2.5 text-xs"
            onClick={() => {
              setArmedItem(null);
              setStage("learn");
            }}
          >
            <FlaskConical className="size-3.5" /> 原理实验
          </Button>
          <Button
            size="sm"
            aria-label="自由拼装"
            aria-current={stage === "build" ? "page" : undefined}
            variant={stage === "build" ? "default" : "ghost"}
            className="h-7 whitespace-nowrap px-2.5 text-xs"
            onClick={() => {
              setArmedItem(null);
              if (stage === "learn" && activeTopicId === "pmsm" && session.assembly.id !== "l3-pmsm-cutaway-drive") {
                handleEnterDissect("pmsm");
                return;
              }
              setStage("build");
              setFitToken((n) => n + 1);
            }}
          >
            <Blocks className="size-3.5" /> 自由拼装
            {!simpleHeader && <span className="ml-0.5 rounded bg-background/40 px-1 text-[10px]">
              {session.assembly.nodes.length}
            </span>}
          </Button>
          <Button
            size="sm"
            aria-current={stage === "simulate" || stage === "l3" ? "page" : undefined}
            variant={stage === "simulate" || stage === "l3" ? "default" : "ghost"}
            className="h-7 whitespace-nowrap px-2.5 text-xs"
            onClick={() => {
              setArmedItem(null);
              if (stage === "learn" && activeTopicId === "pmsm" && session.assembly.id !== "l3-pmsm-cutaway-drive") {
                handleEnterTopicVerify("pmsm");
                return;
              }
              setStage("simulate");
            }}
          >
            <Play className="size-3.5" /> 物理仿真
          </Button>
        </nav>

        {/* Clean Secondary Actions */}
        <div className="flex shrink-0 items-center gap-1">
          {saveFeedback && (
            <span className="hidden items-center gap-1 rounded bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-300 xl:inline-flex">
              <Check className="size-3" /> {saveFeedback}
            </span>
          )}
          {!simpleHeader && assemblyAnalysis.interferences.length > 0 && (
            <Button
              size="sm"
              variant="destructive"
              className="h-7 whitespace-nowrap px-2 text-xs"
              onClick={() => setSizingOpen(true)}
            >
              <AlertTriangle className="size-3.5" />
              干涉 ({assemblyAnalysis.interferences.length})
            </Button>
          )}
          {!simpleHeader && (
            <Button size="sm" variant="outline" className="h-7 whitespace-nowrap px-2 text-xs" onClick={() => setBomOpen(true)}>
              <Package className="size-3.5" />
              {session.assembly.nodes.length > 0 ? `BOM ¥${livePhysics.totalCostCny}` : "BOM"}
            </Button>
          )}

          {simpleHeader && (
            <Button size="sm" variant="ghost" className="studio-action" onClick={() => onNavigate({ view: "examples" })}>
              <Library /> 算例库
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant={simpleHeader ? "outline" : "secondary"} aria-label="进阶工程" className={simpleHeader ? "studio-action" : "h-7 whitespace-nowrap px-2 text-xs"}>
                <Wrench className="size-3.5" /> {simpleHeader ? "进阶工程" : "进阶"}
                {simpleHeader && <ChevronDown className="size-3.5" />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {(focusedBuild || focusedSimulation) && <DropdownMenuItem onSelect={() => setBomOpen(true)}><Package /> 查看材料清单</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => handleSaveCurrentMachine()} disabled={session.assembly.nodes.length === 0}>
                <Save /> 保存当前作品到本地
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setSizingOpen(true)} disabled={session.assembly.nodes.length === 0}>
                <Zap /> 选型校核与空间干涉 ({assemblyAnalysis.joints.length}轴)
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  setSaveNameDraft(session.assembly.name);
                  setLibraryOpen(true);
                }}
              >
                <FolderOpen /> 我的已存作品 ({savedMachines.length})
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>L3 多物理场曲线实验室</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() => {
                  setL3Domain("pmsm");
                  setActiveTopicId("pmsm");
                  setLearningStep(4);
                  setStage("l3");
                }}
              >
                <Zap /> 伺服电机机电热与背隙曲线
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  setL3Domain("rocket");
                  setActiveTopicId("rocket");
                  setLearningStep(4);
                  setStage("l3");
                }}
              >
                <Sparkles /> 两级液体火箭跨声速与回收曲线
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>专业多求解器工作台</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => void launchMujocoPro()} disabled={session.assembly.nodes.length === 0}>
                <Play /> 送入专业 MuJoCo 求解台
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={launchClosedLoopTwin} disabled={session.assembly.nodes.length === 0}>
                <Sparkles /> 送入 Modelica 机电闭环台
              </DropdownMenuItem>
              {!IS_PAGES && (
                <DropdownMenuItem onSelect={() => setPhotoOpen(true)}>
                  <Camera /> 拍照识别实物铭牌入库
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onNavigate({ view: "workbench" })}>
                <Compass /> 求解工作台
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onNavigate({ view: "resources" })}>
                <Package /> 器件与模型库
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onNavigate({ view: "examples" })}>
                <Library /> 标准算例库
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Active 4-Step Learning Progress Strip (shown across Steps ②, ③, ④) */}
      {activeTopic && stage !== "learn" && !focusedBuild && !focusedSimulation && (
        <div
          aria-label="当前原理到实操路线进度"
          className="surface flex shrink-0 flex-wrap items-center justify-between gap-2 border-primary/35 bg-primary/[0.07] px-3 py-1.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 font-semibold text-foreground">{activeTopic.title}</span>
            <button
              type="button"
              onClick={() => handleSelectTopic(activeTopic.id)}
              className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              ① 原理
            </button>
            <span className="text-muted-foreground">→</span>
            <button
              type="button"
              onClick={() =>
                roverJourney
                  ? setRoverEditorOpen(false)
                  : pmsmJourney
                    ? setPmsmEditorOpen(false)
                    : handleEnterDissect(activeTopic.id)
              }
              className={`rounded px-1.5 py-0.5 text-[11px] ${
                learningStep === 2 && stage === "build"
                  ? "bg-primary font-semibold text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {roverJourney ? "返回底盘拼装" : pmsmJourney ? "返回电机选件" : "② 拆真机"}
            </button>
            <span className="text-muted-foreground">→</span>
            <button
              type="button"
              onClick={() => handleEnterGuidedBuild(activeTopic.id)}
              className={`rounded px-1.5 py-0.5 text-[11px] ${
                learningStep === 3 && stage === "build"
                  ? "bg-primary font-semibold text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              ③ 亲手搭
            </button>
            <span className="text-muted-foreground">→</span>
            <button
              type="button"
              onClick={() => handleEnterTopicVerify(activeTopic.id)}
              className={`rounded px-1.5 py-0.5 text-[11px] ${
                stage === "simulate" || stage === "l3"
                  ? "bg-primary font-semibold text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              ④ 验收
            </button>
          </div>

          {/* Step ② Interactive 3D Dissect Hotspot Pills */}
          {learningStep === 2 && stage === "build" && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] text-muted-foreground">核心部件聚焦：</span>
              {activeTopic.hotspots.map((spot) => (
                <button
                  key={spot.nodeId}
                  type="button"
                  onClick={() => {
                    setSelectedNodeId(spot.nodeId);
                    setHoverHint(`${spot.label}：${spot.note}`);
                  }}
                  className={`rounded border px-2 py-0.5 text-[11px] transition-colors ${
                    selectedNodeId === spot.nodeId
                      ? "border-primary bg-primary/20 font-medium text-primary"
                      : "border-border bg-background/60 text-foreground/85 hover:border-primary/40"
                  }`}
                >
                  {spot.label}
                </button>
              ))}
            </div>
          )}

          {/* Contextual Next Step CTA */}
          <div className="flex shrink-0 items-center gap-1.5">
            {learningStep === 2 && stage === "build" && (
              <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => handleEnterGuidedBuild(activeTopic.id)}>
                {activeTopic.labId ? "去 ③ 从零亲手搭" : "去 ③ 拆改参数"} <ArrowRight className="size-3" />
              </Button>
            )}
            {learningStep === 3 && stage === "build" && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => handleEnterTopicVerify(activeTopic.id)}
              >
                去 ④ 真物理验收 <ArrowRight className="size-3" />
              </Button>
            )}
            {stage === "simulate" && activeTopic.l3Domain && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => handleEnterTopicVerify(activeTopic.id, "l3")}
              >
                <Zap className="size-3 text-amber-400" /> 深入 L3 多物理场曲线 →
              </Button>
            )}
            {stage === "l3" && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => handleEnterTopicVerify(activeTopic.id, "mujoco")}
              >
                {activeTopic.id === "pmsm" && !fromZeroLabId ? "← 返回阶跃试跑" : "← 切回 MuJoCo 3D"}
              </Button>
            )}
            <button
              type="button"
              aria-label="退出原理路线"
              title="退出路线引导，进入自由模式"
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => setActiveTopicId(null)}
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Stage 1: Principle-to-Practice Learning Hub & Interactive Micro-Labs */}
      <PrincipleToPracticeHub
        visible={stage === "learn"}
        activeTopicId={activeTopicId}
        savedMachines={savedMachines}
        onSelectTopic={handleSelectTopic}
        onEnterDissect={handleEnterDissect}
        onEnterGuidedBuild={handleEnterGuidedBuild}
        onEnterVerify={handleEnterTopicVerify}
        onStartBlank={() => startBlankCanvas("")}
        onLoadShowcase={handleLoadShowcase}
        onOpenSaved={handleOpenSaved}
        onDeleteSaved={(id) => onSaveWorkspace(deleteSandboxMachineFromWorkspace(workspace, id))}
      />

      {/* Stage 2: Focused Build Workbenches (Rover / PMSM) */}
      {focusedRoverBuild && (
        <>
          {error && <p role="alert" className="px-4 text-sm text-destructive">{error}</p>}
          <RoverChassisBench
            workspace={session.workspace} assembly={session.assembly} commands={session.commands}
            selectedNodeId={selectedNodeId} onSelectNode={setSelectedNodeId}
            onSetWheelDrive={(id, enabled) => {
              const next = setRoverWheelDrive(session.workspace, session.assembly, id, enabled);
              if (next !== session.assembly) pushSessionUpdate(upsertMechanicalAssembly(session.workspace, next), next, session.commands);
            }}
            onSimulate={() => handleEnterTopicVerify("rover")}
            onOpenEditor={() => setRoverEditorOpen(true)}
          />
        </>
      )}
      {focusedPmsmBuild && (
        <>
          {error && <p role="alert" className="px-4 text-sm text-destructive">{error}</p>}
          <ServoMotorBench
            workspace={session.workspace}
            assembly={session.assembly}
            commands={session.commands}
            selectedNodeId={selectedNodeId}
            selection={pmsmSelection}
            workbenchBusy={pmsmWorkbenchBusy}
            onSelectNode={setSelectedNodeId}
            onChangeSelection={setPmsmSelection}
            onSimulate={() => handleEnterTopicVerify("pmsm")}
            onOpenEditor={() => setPmsmEditorOpen(true)}
            onOpenWorkbench={() => void launchPmsmCncWorkbench()}
          />
        </>
      )}
      {stage === "build" && !focusedBuild && (
        <div
          className={`grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-hidden max-lg:grid-rows-[min(44dvh,52%)_auto_minmax(0,1fr)] ${
            outlinerOpen
              ? "lg:grid-cols-[16.5rem_minmax(0,1fr)_16.5rem] xl:grid-cols-[18.5rem_minmax(0,1fr)_18.5rem]"
              : "lg:grid-cols-[16.5rem_minmax(0,1fr)] xl:grid-cols-[18.5rem_minmax(0,1fr)]"
          }`}
        >
          <div className="flex shrink-0 gap-1.5 lg:hidden" role="tablist" aria-label="移动端面板切换">
            <Button
              size="sm"
              role="tab"
              aria-selected={mobileTab === "left"}
              variant={mobileTab === "left" ? "default" : "outline"}
              className="h-8 flex-1 text-xs"
              onClick={() => setMobileTab("left")}
            >
              零件与总成
            </Button>
            <Button
              size="sm"
              role="tab"
              aria-selected={mobileTab === "right"}
              variant={mobileTab === "right" ? "default" : "outline"}
              className="h-8 flex-1 text-xs"
              onClick={() => setMobileTab("right")}
            >
              结构与属性 ({session.assembly.nodes.length})
            </Button>
          </div>

          {/* LEFT PANE: Parts & Subassemblies */}
          <aside
            aria-label="零件与总成面板"
            className={`surface min-h-0 flex-col gap-2 overflow-hidden p-3 text-xs max-lg:row-start-3 lg:col-start-1 lg:row-start-1 ${
              mobileTab === "left" ? "flex" : "hidden lg:flex"
            }`}
          >
            {/* 6 Clean Category Tabs */}
            <div className="grid shrink-0 grid-cols-6 gap-0.5 rounded-md border bg-background/60 p-0.5" role="tablist">
              {FILTER_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={paletteFilter === t.id}
                  onClick={() => setPaletteFilter(t.id)}
                  className={`truncate rounded px-1 py-1 text-[11px] font-medium transition-colors ${
                    paletteFilter === t.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {paletteFilter === "modules" ? (
              <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
                <div className="flex gap-1.5">
                  <Input
                    className="h-8 min-w-0 flex-1 text-xs"
                    aria-label="封装模块名称"
                    placeholder="为当前构型命名封装…"
                    value={encapsulateDraft}
                    onChange={(e) => setEncapsulateDraft(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-8 shrink-0 px-2.5 text-xs"
                    disabled={session.assembly.nodes.length === 0}
                    onClick={handleEncapsulateAsModule}
                  >
                    封装
                  </Button>
                </div>

                {customModules.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-emerald-300">我的封装总成（双击挂载）</p>
                    {customModules.map((cm) => (
                      <div
                        key={cm.id}
                        className="flex w-full items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1.5 text-xs hover:border-emerald-400"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (session.assembly.nodes.length === 0) quickAttachItem({ kind: "custom", id: cm.id });
                            else setArmedItem({ kind: "custom", id: cm.id });
                          }}
                          onDoubleClick={() => quickAttachItem({ kind: "custom", id: cm.id })}
                          className="flex min-w-0 flex-1 items-center justify-between gap-1 text-left"
                        >
                          <span className="truncate font-medium">{cm.name}</span>
                          <span className="shrink-0 text-[11px] text-emerald-300">{cm.nodeCount}件</span>
                        </button>
                        <button
                          type="button"
                          className="shrink-0 rounded border border-emerald-400/40 px-1.5 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-500/20"
                          onClick={() => openModuleForEdit({ workspace: cm.workspace, assembly: cm.assembly })}
                        >
                          拆看
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-sky-300">内置标准总成（双击挂载）</p>
                  {MODULE_BLUEPRINTS.map((m) => (
                    <div
                      key={m.id}
                      className="flex w-full items-center gap-1.5 rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-1.5 text-xs hover:border-sky-400"
                    >
                      <button
                        type="button"
                        title={m.subtitle}
                        onClick={() => {
                          if (session.assembly.nodes.length === 0) quickAttachItem({ kind: "module", id: m.id });
                          else setArmedItem({ kind: "module", id: m.id });
                        }}
                        onDoubleClick={() => quickAttachItem({ kind: "module", id: m.id })}
                        className="flex min-w-0 flex-1 items-center justify-between gap-1 text-left"
                      >
                        <span className="truncate font-medium">{m.name}</span>
                        <span className="shrink-0 text-[11px] text-sky-300">总成</span>
                      </button>
                      <button
                        type="button"
                        className="shrink-0 rounded border border-sky-400/40 px-1.5 py-0.5 text-[11px] text-sky-200 hover:bg-sky-500/20"
                        onClick={() => openModuleForEdit(m.buildFn())}
                      >
                        拆看
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
                {preferredParentNode && (
                  <div className="flex items-center justify-between gap-1.5 rounded-md border border-sky-400/50 bg-sky-500/15 px-2 py-1.5 text-[11px] text-sky-200">
                    <span className="truncate">
                      装到：「{preferredParentNode.label ?? preferredParentNode.id}」
                    </span>
                    <button
                      type="button"
                      className="shrink-0 rounded px-1 text-[10px] underline hover:text-white"
                      onClick={() => setPreferredParentId("")}
                    >
                      取消
                    </button>
                  </div>
                )}

                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 w-full border-dashed border-primary/40 text-xs text-primary hover:bg-primary/10"
                  onClick={() => setCustomCreatorOpen(true)}
                >
                  <Plus /> 自定义几何零件
                </Button>
                <p className="text-[11px] text-muted-foreground">点击选安装球 · 右上角 ＋ 直接吸合</p>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
                  {filteredBlocks.map((blk) => {
                    const isArmed = armedItem?.kind === "block" && armedItem.id === blk.id;
                    return (
                      <div key={blk.id} className="relative">
                        <button
                          type="button"
                          title={blk.subtitle}
                          onClick={() => {
                            if (session.assembly.nodes.length === 0) {
                              quickAttachItem({ kind: "block", id: blk.id });
                            } else if (preferredParentId) {
                              quickAttachItem({ kind: "block", id: blk.id }, preferredParentId);
                            } else {
                              setArmedItem(isArmed ? null : { kind: "block", id: blk.id });
                            }
                          }}
                          onDoubleClick={() => quickAttachItem({ kind: "block", id: blk.id })}
                          className={`flex h-full w-full flex-col items-center gap-1.5 rounded-md border p-2.5 text-center transition-colors ${
                            isArmed
                              ? "border-primary bg-primary/15 ring-1 ring-primary"
                              : "bg-background/50 hover:border-primary/40 hover:bg-accent/40"
                          }`}
                        >
                          {blk.defaultJoint.type !== "fixed" && (
                            <span className="absolute left-1.5 top-1.5 rounded bg-muted px-1 text-[10px] text-primary">
                              {blk.defaultJoint.type === "slide" ? "滑" : "转"}
                            </span>
                          )}
                          <SandboxBlockIcon shape={blk.spec.shape} finish={blk.spec.finish} blockId={blk.id} className="size-8" />
                          <span className="line-clamp-2 text-xs font-medium leading-tight">{blk.name}</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`直接安装 ${blk.name}`}
                          title="自动寻找安装面并吸合"
                          onClick={() => quickAttachItem({ kind: "block", id: blk.id })}
                          className="absolute right-1 top-1 rounded border border-primary/30 bg-background/85 p-0.5 text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                        >
                          <Plus className="size-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {error && (
              <p role="alert" className="shrink-0 rounded border border-destructive/40 bg-destructive/10 p-2 text-[11px] text-destructive">
                {error}
              </p>
            )}
          </aside>

          {/* CENTER PANE: Docked Toolbar + Unobstructed 3D Viewport */}
          <main className="surface flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-lg:row-start-1 lg:col-start-2 lg:row-start-1">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b px-2 py-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {session.history.length > 0 && (
                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={undoBuild}>
                    <Undo2 className="size-3.5" /> 撤销
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={explodePct > 0 ? "default" : "outline"}
                  className="h-7 px-2 text-xs"
                  onClick={() => setExplodePct((v) => (v > 0 ? 0 : 55))}
                >
                  <Layers className="size-3.5" /> 爆炸
                </Button>
                {explodePct > 0 && (
                  <div className="flex items-center gap-1 rounded border bg-background/60 px-1.5 py-0.5">
                    <input
                      type="range"
                      aria-label="调整三维爆炸展开比例"
                      min={0}
                      max={100}
                      step={5}
                      value={explodePct}
                      className="h-3 w-16 accent-primary"
                      onChange={(e) => setExplodePct(Number(e.currentTarget.value))}
                    />
                    <span className="mono text-[10px] text-primary">{explodePct}%</span>
                  </div>
                )}
                <Button
                  size="sm"
                  variant={xrayMode ? "default" : "outline"}
                  className="h-7 px-2 text-xs"
                  onClick={() => setXrayMode((v) => !v)}
                >
                  <Eye className="size-3.5" /> 透视
                </Button>
                <Button
                  size="sm"
                  variant={caliperMode ? "default" : "outline"}
                  className="h-7 px-2 text-xs"
                  disabled={session.assembly.nodes.length < 2}
                  onClick={() => {
                    setCaliperMode((prev) => {
                      const next = !prev;
                      setCaliperAnchorId(next ? selectedNodeId : "");
                      return next;
                    });
                  }}
                >
                  <Ruler className="size-3.5" /> 卡尺
                </Button>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setFitToken((n) => n + 1)}>
                  <RotateCcw className="size-3.5" /> 居中
                </Button>
                {session.assembly.nodes.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                    onClick={() => startBlankCanvas("")}
                  >
                    <Trash2 className="size-3.5" /> 清空
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="hidden h-7 px-2 text-xs lg:inline-flex"
                  aria-label={outlinerOpen ? "收起右侧结构与属性栏" : "展开右侧结构与属性栏"}
                  onClick={() => setOutlinerOpen((v) => !v)}
                >
                  {outlinerOpen ? <PanelRightClose className="size-3.5" /> : <PanelRightOpen className="size-3.5" />}
                </Button>
              </div>
            </div>

            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
              {viewportHudText && (
                <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-10 flex justify-center">
                  <div className="pointer-events-auto flex min-w-0 max-w-xl flex-wrap items-center gap-1.5 rounded-xl border border-primary/35 bg-card/95 px-3 py-1 text-xs text-foreground shadow-md backdrop-blur">
                    <span className="truncate">{viewportHudText}</span>
                    {armedItem && (
                      <>
                        <Button size="sm" className="h-5 px-2 text-[10px]" onClick={() => quickAttachItem(armedItem)}>
                          <Zap className="size-3" /> 一键吸上
                        </Button>
                        <button
                          type="button"
                          className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted"
                          onClick={() => {
                            setArmedItem(null);
                            setPreferredParentId("");
                            setHoverHint("");
                          }}
                        >
                          取消
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <SandboxViewport3D
                workspace={session.workspace}
                assembly={session.assembly}
                mode={explodePct > 0 ? "explode" : "build"}
                armedBlockId={armedItem?.kind === "block" ? armedItem.id : armedItem ? "table_plate" : null}
                selectedNodeId={selectedNodeId}
                preferredParentId={preferredParentId}
                commands={session.commands}
                explodePct={explodePct}
                subtreeOnly={false}
                showLeaders={explodePct > 0}
                showLabels={explodePct > 0 || Boolean(selectedNodeId)}
                worldTargets={[]}
                fitRequestToken={fitToken}
                onSelectNode={(id) => {
                  if (caliperMode) {
                    if (!caliperAnchorId || (caliperAnchorId && selectedNodeId && caliperAnchorId !== selectedNodeId)) {
                      setCaliperAnchorId(id);
                      setSelectedNodeId("");
                      return;
                    }
                  }
                  setSelectedNodeId(id);
                  setCustomWidthInput("");
                  setCustomMassInput("");
                  setThrusterDraftN("");
                  setCoupleTargetDraft("");
                }}
                onSnapBlock={(parentNodeId, parentMountId) => {
                  if (armedItem) applyModularInsert(armedItem, parentNodeId, parentMountId);
                }}
                onHoverSnapChange={setHoverHint}
                xrayMode={xrayMode}
                physicsHighlight={physicsHighlight}
                interferingNodeIds={interferingNodeIds}
                caliperOverlay={caliperOverlay}
              />

            {/* Empty Canvas Helpful Overlay */}
            {session.assembly.nodes.length === 0 && !activeLabEval && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
                <div className="pointer-events-auto max-w-sm space-y-2 rounded-lg border border-dashed border-primary/50 bg-card/95 px-4 py-3 text-center text-xs text-foreground shadow-lg backdrop-blur">
                  <p className="font-semibold text-primary">空白画布（0 件）</p>
                  <p className="leading-relaxed text-muted-foreground">
                    选择一个零件放到画布上，或打开样机库，从现有结构开始改装。
                  </p>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setStage("learn")}>
                    <Sparkles className="size-3.5" /> 打开原理路线与样机库 →
                  </Button>
                </div>
              </div>
            )}

            {/* Floating Bottom Step Guide Card (only when a Guided From-Zero Lab is active) */}
            {activeLabEval && (() => {
              const doneCount = activeLabEval.steps.filter((s) => s.done).length;
              const totalCount = activeLabEval.steps.length;
              const nextStep = activeLabEval.steps.find((s) => !s.done);
              return (
                <div className="pointer-events-none absolute inset-x-3 bottom-10 z-20 flex justify-center">
                  <div className="pointer-events-auto w-full max-w-lg rounded-lg border border-primary/45 bg-card/95 p-3 text-xs shadow-xl backdrop-blur">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="truncate font-semibold text-foreground">{activeLabEval.def.title}</div>
                        {activeLabEval.phaseLabel && (
                          <div className="inline-block max-w-full truncate rounded bg-primary/20 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                            {activeLabEval.phaseLabel}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                        <span className="mono font-semibold text-primary">
                          {doneCount}/{totalCount}
                        </span>
                        <button
                          type="button"
                          aria-label="退出分步引导"
                          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          onClick={() => setFromZeroLabId("")}
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    </div>

                    {activeLabEval.readyForSim ? (
                      <div className="mt-2 space-y-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2.5">
                        <p className="font-medium text-emerald-200">所有装配与物理判据已通过！</p>
                        <Button
                          size="sm"
                          className="h-8 w-full text-xs"
                          onClick={() => {
                            setArmedItem(null);
                            if (activeTopicId) setLearningStep(4);
                            setStage("simulate");
                          }}
                        >
                          <Play className="size-3.5" /> 进入物理仿真检验 →
                        </Button>
                        {fromZeroLabId === "lab-motor" && (
                          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-emerald-500/25 pt-2 text-[11px]">
                            <span className="text-emerald-200/85">将自造电机投入整机：</span>
                            <div className="flex flex-wrap gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[11px]"
                                onClick={() => startBlankCanvas("lab-rocket", "rocket")}
                              >
                                去搭火箭 →
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[11px]"
                                onClick={() => startBlankCanvas("lab-coaxial", "helicopter")}
                              >
                                去搭直升机 →
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[11px]"
                                onClick={() => startBlankCanvas("lab-rover", "rover")}
                              >
                                去搭爬坡车 →
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : nextStep ? (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/60 px-2.5 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-foreground">下一步：{nextStep.title}</p>
                          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{nextStep.hint}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {(nextStep.id === "e2" || (nextStep.id === "c2" && nextStep.suggestedBlockId === "bldc_motor")) &&
                            userCustomMotorModules.zMod && (
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-8 text-xs"
                                onClick={() =>
                                  quickAttachItem({ kind: "custom", id: userCustomMotorModules.zMod!.id })
                                }
                              >
                                +挂自造无刷电机
                              </Button>
                            )}
                          {nextStep.id === "r3" && userCustomMotorModules.yMod && (
                            <Button
                              size="sm"
                              variant="secondary"
                              className="h-8 text-xs"
                              onClick={() => {
                                quickAttachItem({ kind: "custom", id: userCustomMotorModules.yMod!.id });
                              }}
                            >
                              +挂自造轮毂电机
                            </Button>
                          )}
                          {nextStep.action ? (
                            <Button
                              size="sm"
                              className="h-8 shrink-0 text-xs"
                              onClick={() => handleLabStepAction(nextStep.action!)}
                            >
                              {nextStep.action.label}
                            </Button>
                          ) : nextStep.suggestedBlockId ? (
                            <Button
                              size="sm"
                              className="h-8 shrink-0 text-xs"
                              onClick={() => quickAttachItem({ kind: "block", id: nextStep.suggestedBlockId! })}
                            >
                              +放置
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    <details className="mt-2 text-[11px]">
                      <summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">
                        查看全部步骤 ({doneCount}/{totalCount}) · {activeLabEval.def.goalEquation}
                      </summary>
                      <div className="mt-1.5 space-y-1 border-t pt-1.5">
                        {activeLabEval.steps.map((st) => (
                          <div key={st.id} className="flex items-center justify-between gap-2">
                            <span className={st.done ? "text-emerald-300" : "text-muted-foreground"}>
                              {st.done ? "✓" : "○"} {st.title}
                            </span>
                            {!st.done && st.action && (
                              <button
                                type="button"
                                className="shrink-0 rounded bg-primary/20 px-1.5 py-0.5 text-[11px] text-primary hover:bg-primary/30"
                                onClick={() => handleLabStepAction(st.action!)}
                              >
                                {st.action.label}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </details>
                  </div>
                </div>
              );
            })()}
            </div>
          </main>

          {/* RIGHT PANE: Unified Structure & Inspector (No Sub-Tabs) */}
          <aside
            aria-label="右栏装配结构与属性"
            className={`surface min-h-0 flex-col gap-2 overflow-hidden p-3 text-xs max-lg:row-start-3 lg:col-start-3 lg:row-start-1 ${
              mobileTab === "right" ? (outlinerOpen ? "flex" : "flex lg:hidden") : outlinerOpen ? "hidden lg:flex" : "hidden"
            }`}
          >
            {/* Header & Inline Mobility Toggle */}
            <div className="flex shrink-0 items-center justify-between gap-1.5 border-b pb-1.5">
              <h2 className="truncate text-xs font-semibold text-foreground">
                装配结构 ({session.assembly.nodes.length}件 · {physicsModel.totalMassKg.toFixed(2)}kg)
              </h2>
              <button
                type="button"
                title="切换底座是固定在地面还是 6-DOF 自由运动"
                className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-medium ${
                  session.assembly.baseMobility === "free"
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                }`}
                onClick={() =>
                  mutateAssemblyConfig((asm) =>
                    setAssemblyBaseMobility(asm, asm.baseMobility === "free" ? "fixed" : "free"),
                  )
                }
              >
                {session.assembly.baseMobility === "free" ? "🛞 自由底盘" : "🔩 固定基座"}
              </button>
            </div>

            {/* 1-Line Live Physics Readiness & Engineering Verification Strip */}
            {session.assembly.nodes.length > 0 && leadPhysicsSection && (
              <div
                className={`shrink-0 rounded-md border px-2.5 py-1.5 text-[11px] ${
                  leadPhysicsSection.status === "pass"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : leadPhysicsSection.status === "warn"
                      ? "border-amber-500/45 bg-amber-500/10 text-amber-200"
                      : "border-border bg-background/50 text-muted-foreground"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 font-medium">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {leadPhysicsSection.status === "pass" ? (
                      <CheckCircle2 className="size-3.5 shrink-0 text-emerald-400" />
                    ) : leadPhysicsSection.status === "warn" ? (
                      <AlertTriangle className="size-3.5 shrink-0 text-amber-300" />
                    ) : (
                      <Info className="size-3.5 shrink-0 text-sky-300" />
                    )}
                    <span className="truncate">{leadPhysicsSection.title}</span>
                  </div>
                  {(assemblyAnalysis.joints.length > 0 || assemblyAnalysis.interferences.length > 0) && (
                    <button
                      type="button"
                      className="shrink-0 rounded border border-current/25 px-1.5 py-0.5 text-[10px] hover:bg-background/40"
                      onClick={() => setSizingOpen(true)}
                    >
                      选型校核
                    </button>
                  )}
                </div>
                {leadPhysicsSection.status === "warn" && (
                  <p className="mt-1 leading-snug text-amber-200/90">{leadPhysicsSection.explanation}</p>
                )}
              </div>
            )}

            {/* Assembly Hierarchy Tree */}
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {treeRows.map((row) => {
                const isSel = selectedNodeId === row.id;
                return (
                  <div
                    key={row.id}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 transition-colors ${
                      isSel
                        ? "border-primary bg-primary/15 text-foreground"
                        : preferredParentId === row.id
                          ? "border-sky-400/60 bg-sky-500/10"
                          : "border-transparent bg-background/40 hover:border-border"
                    }`}
                    style={{ paddingLeft: `${8 + Math.min(row.depth, 5) * 10}px` }}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      onClick={() => {
                        setSelectedNodeId(row.id);
                        setCustomWidthInput("");
                      }}
                    >
                      <SandboxBlockIcon shape={row.shape} finish={row.finish} className="size-4 shrink-0" />
                      <span className="truncate text-xs font-medium">{row.label}</span>
                      {row.isOutputTip && (
                        <span className="shrink-0 rounded bg-orange-500/20 px-1 text-[10px] text-orange-300">端</span>
                      )}
                      <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{row.jointSummary}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`在 ${row.label} 下挂载新零件`}
                      title="指定将下一个零件装到这个零件上"
                      className="shrink-0 rounded p-1 text-muted-foreground hover:bg-primary/20 hover:text-primary"
                      onClick={() => {
                        setPreferredParentId(row.id);
                        setSelectedNodeId(row.id);
                        setMobileTab("left");
                      }}
                    >
                      <Plus className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`拆除 ${row.label}`}
                      className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/20 hover:text-destructive"
                      onClick={() => deleteNodeById(row.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Unified Selected Part Inspector + Inline Joint Slider */}
            {selectedSolved && selectedRawNode && (
              <div className="max-h-[52%] shrink-0 space-y-2 overflow-y-auto border-t pt-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-primary">
                    {selectedSolved.label}
                    {physicsModel.selectedNodeMath ? ` (${physicsModel.selectedNodeMath.massKg}kg)` : ""}
                  </span>
                  <button type="button" aria-label="关闭零件编辑" onClick={() => setSelectedNodeId("")}>
                    <X className="size-3.5 text-muted-foreground hover:text-foreground" />
                  </button>
                </div>

                {selectedPkg?.primitive && (
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      disabled={(selectedPrimaryLen ?? 40) <= 30}
                      onClick={() =>
                        selectedPrimaryLen &&
                        mutateSelectedNode(selectedRawNode.id, { primaryLengthMm: Math.max(15, selectedPrimaryLen - 20) })
                      }
                    >
                      -20
                    </Button>
                    <Input
                      type="number"
                      className="h-7 min-w-0 flex-1 text-xs"
                      placeholder={selectedPrimaryLen ? `${selectedPrimaryLen}mm` : "毫米"}
                      value={customWidthInput}
                      onChange={(e) => setCustomWidthInput(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => {
                        const v = Number(customWidthInput);
                        if (v > 0) mutateSelectedNode(selectedRawNode.id, { primaryLengthMm: v });
                      }}
                    >
                      改
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={() =>
                        selectedPrimaryLen &&
                        mutateSelectedNode(selectedRawNode.id, { primaryLengthMm: selectedPrimaryLen + 20 })
                      }
                    >
                      +20
                    </Button>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-1 text-[11px]"
                    onClick={() => mutateSelectedNode(selectedRawNode.id, { rotateAxis90: "x" })}
                  >
                    绕X 90°
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-1 text-[11px]"
                    onClick={() => mutateSelectedNode(selectedRawNode.id, { rotateAxis90: "y" })}
                  >
                    绕Y 90°
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-1 text-[11px]"
                    onClick={() => mutateSelectedNode(selectedRawNode.id, { rotateAxis90: "z" })}
                  >
                    绕Z 90°
                  </Button>
                </div>

                {selectedPart && (
                  <select
                    aria-label="运动连接副类型"
                    className="h-7 w-full rounded border bg-background px-2 text-xs"
                    value={selectedPart.joint.type}
                    onChange={(e) =>
                      mutateSelectedNode(selectedRawNode.id, { jointType: e.target.value as "fixed" | "slide" | "hinge" })
                    }
                  >
                    <option value="fixed">固定连接（不动）</option>
                    <option value="slide">直线滑动（平动）</option>
                    <option value="hinge">旋转关节（铰链）</option>
                  </select>
                )}

                {selectedPart && selectedPart.joint.type !== "fixed" && (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        aria-label="关节运动轴"
                        className="h-7 rounded border bg-background px-1.5 text-xs"
                        value={
                          Math.abs(selectedPart.joint.axis[0]) > 0.5
                            ? "x"
                            : Math.abs(selectedPart.joint.axis[1]) > 0.5
                              ? "y"
                              : "z"
                        }
                        onChange={(e) => mutateSelectedNode(selectedRawNode.id, { jointAxis: e.target.value as AxisDir })}
                      >
                        <option value="x">轴：X</option>
                        <option value="y">轴：Y</option>
                        <option value="z">轴：Z</option>
                      </select>
                      <select
                        aria-label="MuJoCo 驱动模式"
                        className="h-7 rounded border bg-background px-1.5 text-xs"
                        value={selectedRawNode.jointMode ?? "actuated"}
                        onChange={(e) =>
                          mutateSelectedNode(selectedRawNode.id, {
                            jointMode: e.target.value as "actuated" | "passive" | "velocity",
                          })
                        }
                      >
                        <option value="actuated">伺服位置</option>
                        {selectedPart.joint.type === "hinge" && <option value="velocity">连续转速</option>}
                        <option value="passive">无源随动</option>
                      </select>
                    </div>

                    {selectedControl && (
                      <label className="block space-y-1 rounded border bg-background/50 p-2">
                        <div className="flex justify-between gap-2 text-[11px]">
                          <span className="text-muted-foreground">关节试动预览</span>
                          <span className="mono text-primary">
                            {formatNum(selectedControl.value)} {selectedControl.joint.type === "slide" ? "mm" : "°"}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={selectedControl.joint.range[0]}
                          max={selectedControl.joint.range[1]}
                          step={selectedControl.joint.type === "slide" ? 0.5 : 1}
                          value={selectedControl.value}
                          className="h-3.5 w-full accent-primary"
                          onChange={(e) => {
                            const val = Number(e.currentTarget.value);
                            setSession((prev) => ({
                              ...prev,
                              commands: { ...prev.commands, [selectedControl.path]: val },
                            }));
                          }}
                        />
                      </label>
                    )}
                  </>
                )}

                <details className="rounded border bg-background/40 p-2 text-xs">
                  <summary className="cursor-pointer select-none text-[11px] font-medium text-muted-foreground hover:text-foreground">
                    更多设置（耦合 / 偏移 / 材质 / 推力 / 品牌）
                  </summary>
                  <div className="mt-2 space-y-2">
                    {selectedPart && selectedPart.joint.type !== "fixed" && (
                      <div className="space-y-1 rounded border bg-background/50 p-1.5">
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>联动跟转（主从传动比）</span>
                          {selectedRawNode.coupledTo && (
                            <button
                              type="button"
                              className="text-destructive hover:underline"
                              onClick={() => mutateSelectedNode(selectedRawNode.id, { coupledTo: null })}
                            >
                              解除耦合
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <select
                            aria-label="耦合主关节"
                            className="h-7 min-w-0 flex-1 rounded border bg-background px-1.5 text-[11px]"
                            value={coupleTargetDraft || selectedRawNode.coupledTo?.path || ""}
                            onChange={(e) => setCoupleTargetDraft(e.target.value)}
                          >
                            <option value="">主关节…</option>
                            {session.assembly.nodes
                              .filter((n) => n.id !== selectedRawNode.id && n.parent !== undefined)
                              .map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.label ?? n.id}
                                </option>
                              ))}
                          </select>
                          <Input
                            type="number"
                            step="0.5"
                            className="h-7 w-14 text-[11px]"
                            aria-label="耦合传动比"
                            value={coupleRatioDraft}
                            onChange={(e) => setCoupleRatioDraft(e.target.value)}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            disabled={!(coupleTargetDraft || selectedRawNode.coupledTo?.path)}
                            onClick={() => {
                              const targetPath = coupleTargetDraft || selectedRawNode.coupledTo?.path || "";
                              const ratio = Number(coupleRatioDraft);
                              if (targetPath && Number.isFinite(ratio)) {
                                mutateSelectedNode(selectedRawNode.id, { coupledTo: { path: targetPath, ratio } });
                              }
                            }}
                          >
                            耦合
                          </Button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-6 gap-1">
                      {(
                        [
                          { label: "-X", d: [-10, 0, 0] as const },
                          { label: "+X", d: [10, 0, 0] as const },
                          { label: "-Y", d: [0, -10, 0] as const },
                          { label: "+Y", d: [0, 10, 0] as const },
                          { label: "-Z", d: [0, 0, -10] as const },
                          { label: "+Z", d: [0, 0, 10] as const },
                        ] as const
                      ).map((nudge) => (
                        <Button
                          key={nudge.label}
                          size="sm"
                          variant="outline"
                          className="h-6 px-0 text-[10px]"
                          onClick={() => mutateSelectedNode(selectedRawNode.id, { inputOffsetDeltaMm: nudge.d })}
                        >
                          {nudge.label}
                        </Button>
                      ))}
                    </div>

                    {selectedPkg?.primitive && (
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          aria-label="更换表面材质与密度"
                          className="h-7 rounded border bg-background px-1.5 text-[11px]"
                          value={selectedPkg.primitive.finish ?? "aluminum"}
                          onChange={(e) => mutateSelectedNode(selectedRawNode.id, { finish: e.target.value as PrimitiveFinish })}
                        >
                          {FINISH_EDIT_OPTIONS.map((f) => (
                            <option key={f.value} value={f.value}>{f.label}</option>
                          ))}
                        </select>
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            step="0.1"
                            className="h-7 min-w-0 flex-1 text-[11px]"
                            placeholder="质量kg"
                            value={customMassInput}
                            onChange={(e) => setCustomMassInput(e.target.value)}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-1.5 text-[11px]"
                            onClick={() => {
                              const kg = Number(customMassInput);
                              if (kg > 0) mutateSelectedNode(selectedRawNode.id, { massKg: kg });
                            }}
                          >
                            定重
                          </Button>
                        </div>
                      </div>
                    )}

                    {selectedPkg?.primitive && "axis" in selectedPkg.primitive && (
                      <select
                        aria-label="切换零件几何朝向轴"
                        className="h-7 w-full rounded border bg-background px-2 text-[11px]"
                        value={selectedPkg.primitive.axis}
                        onChange={(e) => mutateSelectedNode(selectedRawNode.id, { axis: e.target.value as AxisDir })}
                      >
                        <option value="x">零件朝向：沿 X 轴</option>
                        <option value="y">零件朝向：沿 Y 轴</option>
                        <option value="z">零件朝向：沿 Z 轴</option>
                      </select>
                    )}

                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        className="h-7 min-w-0 flex-1 text-[11px]"
                        aria-label="局部轴向推力 N"
                        placeholder={selectedRawNode.thruster ? `推力 ${selectedRawNode.thruster.maxForceN} N` : "设局部推力 N"}
                        value={thrusterDraftN}
                        onChange={(e) => setThrusterDraftN(e.target.value)}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => {
                          const f = Number(thrusterDraftN);
                          if (f > 0) mutateSelectedNode(selectedRawNode.id, { thrusterMaxForceN: f });
                        }}
                      >
                        设推力
                      </Button>
                      {selectedRawNode.thruster && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-1.5 text-[11px] text-destructive"
                          onClick={() => mutateSelectedNode(selectedRawNode.id, { thrusterMaxForceN: null })}
                        >
                          移除
                        </Button>
                      )}
                    </div>

                    <select
                      aria-label="更换为真实厂商零件型号"
                      className="h-7 w-full rounded border bg-background px-2 text-[11px]"
                      value=""
                      onChange={(e) => e.target.value && mutateSelectedNode(selectedRawNode.id, { vendorPresetId: e.target.value })}
                    >
                      <option value="">换现实品牌：{selectedPkg?.manufacturer} · {selectedPkg?.model}</option>
                      {REAL_VENDOR_BOM_PRESETS.map((v) => (
                        <option key={v.id} value={v.id}>换为 {v.label}</option>
                      ))}
                    </select>

                    {session.assembly.nodes.some((n) => n.parent?.node === selectedRawNode.id) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 w-full text-[11px]"
                        onClick={() => {
                          setError("");
                          try {
                            const rec = encapsulateSubtreeModule(
                              session.workspace,
                              session.assembly,
                              selectedRawNode.id,
                              `${selectedRawNode.label ?? selectedRawNode.id} 子总成`,
                            );
                            setCustomModules((prev) => [rec, ...prev.slice(0, 15)]);
                            setSaveFeedback(`已将分支封装为可复用模块「${rec.name}」`);
                          } catch (cause) {
                            setError(cause instanceof Error ? cause.message : "封装分支子总成失败。");
                          }
                        }}
                      >
                        <Package className="size-3.5" /> 封装此组件及下级为子总成
                      </Button>
                    )}
                  </div>
                </details>

                <Button size="sm" variant="destructive" className="h-7 w-full text-xs" onClick={() => deleteNodeById(selectedRawNode.id)}>
                  <Trash2 /> {selectedRawNode.parent !== null ? "拆掉此零件及下级" : "拆掉根件回到 0 件"}
                </Button>
              </div>
            )}

            {/* Collapsible Cross-Branch Closures & Spring Connectors */}
            {session.assembly.nodes.length >= 2 && (
              <details
                className="shrink-0 border-t pt-2 text-xs"
                open={(session.assembly.closures?.length ?? 0) > 0}
              >
                <summary className="flex cursor-pointer select-none items-center justify-between text-[11px] font-semibold text-muted-foreground hover:text-foreground">
                  <span className="flex items-center gap-1.5">
                    <Link2 className="size-3.5 text-primary" /> 跨分支闭环与弹簧 ({session.assembly.closures?.length ?? 0})
                  </span>
                </summary>
                <div className="mt-2 space-y-1.5">
                  {(session.assembly.closures?.length ?? 0) > 0 && (
                    <div className="space-y-1">
                      {session.assembly.closures!.map((cl) => (
                        <div key={cl.id} className="flex items-center justify-between gap-1 rounded border bg-background/50 px-2 py-1 text-[11px]">
                          <span className="truncate">
                            {cl.kind ?? "connect"} · {cl.nodeA} ↔ {cl.nodeB}
                          </span>
                          <button
                            type="button"
                            aria-label={`移除闭环约束 ${cl.id}`}
                            className="shrink-0 text-muted-foreground hover:text-destructive"
                            onClick={() => mutateAssemblyConfig((asm) => removeAssemblyClosure(asm, cl.id))}
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1">
                    <select
                      aria-label="闭环端点 A"
                      className="h-7 min-w-0 flex-1 rounded border bg-background px-1.5 text-[11px]"
                      value={closureNodeA}
                      onChange={(e) => setClosureNodeA(e.target.value)}
                    >
                      <option value="">节点A…</option>
                      {session.assembly.nodes.map((n) => (
                        <option key={n.id} value={n.id}>{n.label ?? n.id}</option>
                      ))}
                    </select>
                    <select
                      aria-label="闭环端点 B"
                      className="h-7 min-w-0 flex-1 rounded border bg-background px-1.5 text-[11px]"
                      value={closureNodeB}
                      onChange={(e) => setClosureNodeB(e.target.value)}
                    >
                      <option value="">节点B…</option>
                      {session.assembly.nodes.map((n) => (
                        <option key={n.id} value={n.id}>{n.label ?? n.id}</option>
                      ))}
                    </select>
                    <select
                      aria-label="闭环类型"
                      className="h-7 rounded border bg-background px-1.5 text-[11px]"
                      value={closureKind}
                      onChange={(e) => setClosureKind(e.target.value as "connect" | "weld" | "spring")}
                    >
                      <option value="connect">销铰</option>
                      <option value="weld">固焊</option>
                      <option value="spring">弹簧</option>
                    </select>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      disabled={!closureNodeA || !closureNodeB || closureNodeA === closureNodeB}
                      onClick={() => {
                        mutateAssemblyConfig((asm) =>
                          addAssemblyClosure(asm, {
                            kind: closureKind,
                            nodeA: closureNodeA,
                            mountA: "center",
                            nodeB: closureNodeB,
                            mountB: "center",
                            ...(closureKind === "spring" ? { stiffnessNpm: 320, dampingNsPm: 8 } : {}),
                          }),
                        );
                        setClosureNodeA("");
                        setClosureNodeB("");
                      }}
                    >
                      ＋连
                    </Button>
                  </div>
                </div>
              </details>
            )}

            {/* Primary CTA to Simulate Current Build */}
            <div className="mt-auto shrink-0 border-t pt-2">
              <Button
                size="sm"
                className="h-8 w-full text-xs"
                disabled={session.assembly.nodes.length === 0}
                onClick={() => {
                  setArmedItem(null);
                  setStage("simulate");
                }}
              >
                <Play className="size-3.5" /> 运行物理仿真 <ArrowRight className="size-3.5" />
              </Button>
            </div>
          </aside>
        </div>
      )}

      {/* Stage 3: Focused PMSM Modelica Trial OR MuJoCo Physics Simulation */}
      {stage === "simulate" && focusedPmsmSim && (
        <>
          {error && <p role="alert" className="px-4 text-sm text-destructive">{error}</p>}
          <ServoFeedTrial
            selection={pmsmSelection}
            targetMm={pmsmTargetMm}
            lastRun={pmsmLastRun}
            baseline={pmsmBaseline}
            workbenchBusy={pmsmWorkbenchBusy}
            onChangeTargetMm={setPmsmTargetMm}
            onRunComplete={setPmsmLastRun}
            onPinBaseline={setPmsmBaseline}
            onBack={() => {
              setPmsmEditorOpen(false);
              setStage("build");
            }}
            onOpenWorkbench={() => void launchPmsmCncWorkbench()}
            onOpenL3={() => handleEnterTopicVerify("pmsm", "l3")}
          />
        </>
      )}
      {stage === "simulate" && !focusedPmsmSim && (
        <Suspense
          fallback={
            <div className="surface flex flex-1 items-center justify-center text-xs text-muted-foreground">
              正在加载 MuJoCo 刚体物理环境…
            </div>
          }
        >
          <MujocoSandboxArena
            key={session.assembly.id}
            roverFocus={focusedRoverSim}
            currentWorkspace={session.workspace}
            currentAssembly={session.assembly}
            onBackToBuild={() => {
              setStage("build");
              setFitToken((n) => n + 1);
            }}
            onOpenTemplates={() => handleSelectTopic(null)}
            onChangeBaseMobility={(mob) =>
              mutateAssemblyConfig((asm) => setAssemblyBaseMobility(asm, mob))
            }
          />
        </Suspense>
      )}

      {/* Stage 4: L3 Industrial Multi-Physics Coupled Workbench */}
      {stage === "l3" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
          {!activeTopic && (
            <div className="surface flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-xs">
              <span className="font-medium text-foreground">L3 多物理场曲线实验室</span>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => handleSelectTopic(null)}>
                  ← 返回原理路线
                </Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setStage("build")}>
                  去自由拼装
                </Button>
              </div>
            </div>
          )}
          <L3MultiphysicsBench
            key={l3Domain}
            initialDomain={l3Domain}
            onInspect3DCutaway={handleInspectL3Cutaway}
            onSimulate3DMujoco={handleSimulateL3Mujoco}
          />
        </div>
      )}

      {/* Saved Works Library Modal */}
      <Dialog open={libraryOpen} onOpenChange={setLibraryOpen}>
        <DialogContent className="max-h-[86dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>保存与打开我的机械作品</DialogTitle>
            <DialogDescription>
              将当前装配保存到本地工程档案，随时在「拼装设计」继续修改或送入「物理仿真」检验。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 rounded border bg-background/60 p-2.5">
              <Input
                className="h-8 min-w-44 flex-1 text-xs"
                aria-label="保存的机器名称"
                value={saveNameDraft}
                onChange={(e) => setSaveNameDraft(e.target.value)}
                placeholder="填写作品名称（如：双电机向量实验箭）"
              />
              <Button
                size="sm"
                disabled={session.assembly.nodes.length === 0}
                onClick={() => handleSaveCurrentMachine({ customName: saveNameDraft })}
              >
                <Save /> 保存当前
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={session.assembly.nodes.length === 0}
                onClick={() => handleSaveCurrentMachine({ asNewCopy: true, customName: saveNameDraft })}
              >
                另存副本
              </Button>
            </div>

            <div className="space-y-1.5">
              <p className="font-semibold text-foreground">已保存作品（{savedMachines.length}件）</p>
              {savedMachines.length === 0 ? (
                <p className="rounded border border-dashed p-4 text-center text-muted-foreground">
                  暂无保存作品。在拼装设计中点击「进阶工程 → 保存当前作品」即可收录在此。
                </p>
              ) : (
                savedMachines.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 rounded border bg-background/60 p-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{m.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {m.nodes.length} 个零件 · {Object.keys(m.commands).length} 个可动自由度
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => handleOpenSaved(m.id, "build")}>
                        拼装
                      </Button>
                      <Button size="sm" onClick={() => handleOpenSaved(m.id, "simulate")}>
                        仿真
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`删除 ${m.name}`}
                        onClick={() => onSaveWorkspace(deleteSandboxMachineFromWorkspace(workspace, m.id))}
                      >
                        <Trash2 className="size-3.5 text-destructive" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 3D Assembly Joint Load Envelope & OBB Interference Modal */}
      <Dialog open={sizingOpen} onOpenChange={setSizingOpen}>
        <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>
              三维装配工程校核 · 关节轴荷包络与空间干涉（整机 {assemblyAnalysis.totalMassKg.toFixed(2)} kg · 质心{" "}
              {assemblyAnalysis.comMm.map((v) => v.toFixed(0)).join(", ")} mm）
            </DialogTitle>
            <DialogDescription>
              自动递归统计各主动轴的下级携载质量、全行程多姿态转动惯量包络 [J_min, J_max]、重力矩与断电抱闸需求，并执行 15 轴 OBB 空间干涉检测。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 text-xs">
            {/* Interference Status Card */}
            {assemblyAnalysis.interferences.length === 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-emerald-200">
                <span className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="size-4 shrink-0" />
                  三维有向包围盒（OBB SAT）自检通过：当前姿态无零件空间干涉穿透
                </span>
                <span className="mono text-[11px] opacity-80">{session.assembly.nodes.length} 件已检</span>
              </div>
            ) : (
              <div className="space-y-2 rounded-md border border-rose-500/45 bg-rose-500/10 p-3">
                <p className="flex items-center gap-1.5 font-semibold text-rose-200">
                  <AlertTriangle className="size-4 shrink-0" />
                  检测到 {assemblyAnalysis.interferences.length} 组非相邻刚体空间干涉（已在 3D 视口标红）
                </p>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {assemblyAnalysis.interferences.map((it) => (
                    <button
                      key={`${it.nodeA}__${it.nodeB}`}
                      type="button"
                      onClick={() => {
                        setSelectedNodeId(it.nodeB);
                        setSizingOpen(false);
                      }}
                      className="flex items-center justify-between gap-2 rounded border border-rose-400/30 bg-background/80 px-2.5 py-1.5 text-left hover:border-rose-400"
                    >
                      <span className="truncate font-medium text-foreground">
                        {it.labelA} ↔ {it.labelB}
                      </span>
                      <span className="mono shrink-0 text-[11px] text-rose-300">穿透 {it.penetrationMm.toFixed(1)} mm</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Joint Envelope & Servo Sizing Table */}
            {assemblyAnalysis.joints.length === 0 ? (
              <p className="rounded border border-dashed p-4 text-center text-muted-foreground">
                当前装配尚无主动可动关节（仅含固定结构件）。添加直线滑台、旋转关节或伺服电机后将自动计算轴荷包络。
              </p>
            ) : (
              <div className="max-h-80 overflow-y-auto rounded border">
                <table className="w-full text-left">
                  <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="p-2">主动关节 / 轴向</th>
                      <th className="p-2">下级携载质量</th>
                      <th className="p-2">折算惯量包络 (×10⁻⁴ kg·m²)</th>
                      <th className="p-2">重力负载 / 抱闸</th>
                      <th className="p-2">推荐伺服与减速比</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {assemblyAnalysis.joints.map((j) => {
                      const jMinE4 = j.minReflectedInertiaKgM2 * 1e4;
                      const jMaxE4 = j.maxReflectedInertiaKgM2 * 1e4;
                      const inertiaSpanText =
                        Math.abs(jMaxE4 - jMinE4) < 0.005
                          ? jMaxE4.toFixed(3)
                          : `${jMinE4.toFixed(3)} ~ ${jMaxE4.toFixed(3)}`;
                      return (
                        <tr key={j.nodeId}>
                          <td className="p-2">
                            <div className="font-medium text-foreground">{j.label}</div>
                            <div className="mono text-[10px] text-muted-foreground">
                              {j.jointType === "slide"
                                ? `直线轴 · 导程 ${j.screwLeadMmPerRev ?? 8} mm`
                                : `回转副 · [${j.range[0]}°, ${j.range[1]}°]`}
                            </div>
                          </td>
                          <td className="mono p-2 text-[11px]">
                            <span className="font-semibold text-foreground">{j.carriedMassKg.toFixed(2)} kg</span>
                            <span className="ml-1 text-[10px] text-muted-foreground">({j.carriedNodeIds.length}件)</span>
                          </td>
                          <td className="mono p-2 text-[11px]">
                            <div>{inertiaSpanText}</div>
                            {j.currentInertiaRatio !== null && (
                              <div className="text-[10px] text-sky-300">当前 λ = {j.currentInertiaRatio.toFixed(2)}</div>
                            )}
                          </td>
                          <td className="p-2 text-[11px]">
                            <div className="mono">
                              {j.jointType === "slide"
                                ? `${j.maxGravityForceN.toFixed(1)} N`
                                : `${j.maxGravityTorqueNm.toFixed(3)} N·m`}
                            </div>
                            {j.requiresHoldingBrake ? (
                              <span className="inline-block rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                                必配断电抱闸
                              </span>
                            ) : (
                              <span className="text-[10px] text-muted-foreground">常规无抱闸</span>
                            )}
                          </td>
                          <td className="p-2">
                            <div className="font-medium text-emerald-300">{j.recommendation.modelLabel}</div>
                            <div className="text-[10px] text-muted-foreground">{j.recommendation.summary}</div>
                            {j.currentMotorNodeId && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="mt-1 h-6 px-2 text-[10px]"
                                onClick={() =>
                                  mutateSelectedNode(j.currentMotorNodeId!, {
                                    vendorPresetId: j.recommendation.presetId,
                                  })
                                }
                              >
                                套用至关联电机
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                disabled={assemblyAnalysis.joints.length === 0}
                onClick={() =>
                  downloadBlob(
                    formatAssemblyKinematicsCppHeader(session.assembly, assemblyAnalysis),
                    `${session.assembly.id}_kinematics_envelope.hpp`,
                    "text/x-c++hdr;charset=utf-8",
                  )
                }
              >
                <Download /> 导出 C++20 运动学与轴荷头文件 (.hpp)
              </Button>
              <Button
                size="sm"
                disabled={session.assembly.nodes.length === 0}
                onClick={() => {
                  setSizingOpen(false);
                  launchClosedLoopTwin();
                }}
              >
                <Sparkles /> 带真实轴荷转入多轴 Modelica 闭环台 →
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Hardware BOM Modal */}
      <Dialog open={bomOpen} onOpenChange={setBomOpen}>
        <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>现实采购 BOM 清单（预估总价 ¥{livePhysics.totalCostCny} · 整机 {livePhysics.totalMassKg} kg）</DialogTitle>
            <DialogDescription>
              支持将当前零件更换为真实厂商标准型号，或导出为 CSV 采购清单。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="max-h-72 overflow-y-auto rounded border">
              <table className="w-full text-left">
                <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="p-2">品牌 / 型号</th>
                    <th className="p-2">类别</th>
                    <th className="p-2">包络尺寸</th>
                    <th className="p-2 text-right">用量</th>
                    <th className="p-2">真实件映射 / 状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {bomRows.map((row) => (
                    <tr key={row.packageKey}>
                      <td className="p-2">
                        <div className="font-medium">{row.model}</div>
                        <div className="text-[10px] text-muted-foreground">{row.manufacturer}</div>
                      </td>
                      <td className="p-2 text-muted-foreground">{row.shapeLabel}</td>
                      <td className="mono p-2 text-[11px]">{row.dimensionsText}</td>
                      <td className="mono p-2 text-right">×{row.quantity}</td>
                      <td className="p-2">
                        {row.suggestedPresetCategory ? (
                          <select
                            aria-label={`替换 ${row.model} 为真实厂商件`}
                            className="h-7 max-w-44 rounded border bg-background px-1.5 text-[11px]"
                            value=""
                            onChange={(e) => {
                              const presetId = e.target.value;
                              const firstNodeId = row.nodeIds[0];
                              if (presetId && firstNodeId) mutateSelectedNode(firstNodeId, { vendorPresetId: presetId });
                            }}
                          >
                            <option value="">{row.hasRealBehavior ? "已绑定物理型号 · 可换" : "选真实品牌…"}</option>
                            {REAL_VENDOR_BOM_PRESETS.filter((p) => p.category === row.suggestedPresetCategory).map((v) => (
                              <option key={v.id} value={v.id}>{v.label}</option>
                            ))}
                          </select>
                        ) : (
                          <span className={row.hasRealBehavior ? "text-emerald-400" : "text-muted-foreground"}>
                            {row.hasRealBehavior ? "带质量/惯量行为" : "标准结构基本件"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                disabled={bomRows.length === 0}
                onClick={() => downloadBlob(sandboxBomToCsv(bomRows), `${session.assembly.name}-bom.csv`, "text/csv;charset=utf-8")}
              >
                <Download /> 导出采购 BOM CSV
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setBomOpen(false);
                  onNavigate({ view: "resources", section: "author" });
                }}
              >
                去器件库录入自定义规格 →
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Photo Nameplate Vision Intake Modal */}
      {!IS_PAGES && (
        <Dialog open={photoOpen} onOpenChange={setPhotoOpen}>
          <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>拍照识别实物铭牌入库</DialogTitle>
              <DialogDescription>
                上传电机、丝杠或机械设备照片，解析为真实物理组件参数并加入工作区资产库。
              </DialogDescription>
            </DialogHeader>
            <VisionIntakePanel
              workspace={workspace}
              onApply={(nextWs, opts) => {
                onSaveWorkspace(nextWs);
                if (opts?.openTarget) {
                  setPhotoOpen(false);
                  onNavigate({ view: "workbench", target: opts.openTarget });
                }
              }}
            />
          </DialogContent>
        </Dialog>
      )}

      {/* Custom Parametric Primitive Creator Modal */}
      <Dialog open={customCreatorOpen} onOpenChange={setCustomCreatorOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>新建自定义参数化几何零件</DialogTitle>
            <DialogDescription>
              从 13 类几何原语与 12 种材料涂装创建部件；若当前画布为空，将作为第 1 件基准刚体放置。
            </DialogDescription>
          </DialogHeader>
          <PrimitivePartCreator
            submitLabel={session.assembly.nodes.length === 0 ? "放置为第 1 件基准刚体" : "创建并吸附到当前装配"}
            onCancel={() => setCustomCreatorOpen(false)}
            onCreate={(pkg) => {
              setError("");
              try {
                const res = attachCustomPackageToSandbox(
                  session.workspace,
                  session.assembly,
                  pkg,
                  preferredParentId || undefined,
                );
                pushSessionUpdate(res.workspace, res.assembly);
                setSelectedNodeId(res.addedNodeId);
                setPreferredParentId("");
                setCustomCreatorOpen(false);
                setFitToken((n) => n + 1);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "自定义零件插入失败。");
              }
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
