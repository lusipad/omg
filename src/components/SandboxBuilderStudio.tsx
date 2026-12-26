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
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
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
import { fitMachinedRover, machinedMountParents, mountMachinedPart } from "@contracts/machined-mount";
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
  findBestSnapTarget,
  listSavedSandboxMachines,
  loadSandboxMachineFromWorkspace,
  placeRootBlockInSandbox,
  REAL_VENDOR_BOM_PRESETS,
  removeAssemblyClosure,
  removeSandboxNode,
  SANDBOX_BLOCKS,
  saveSandboxMachineToWorkspace,
  setAssemblyBaseMobility,
  snapBlockOntoAssembly,
  updateSandboxNode,
  type SandboxChallengeDef,
} from "@contracts/sandbox-challenges";
import { buildL3PmsmCutawayDriveTemplate } from "@contracts/l3-cutaway-templates";
import { type StudioRoute } from "@contracts/studio-navigation";
import { upsertTwinSystem } from "@contracts/system-twin";
import { packageKey } from "@contracts/twin-device";
import { installPackage, parseWorkspace, type TwinWorkspace } from "@contracts/twin-simulation";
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
import "./SandboxBuilderStudio.css";
import SandboxBomDialog from "./SandboxBomDialog";
import { SandboxBlockIcon } from "./SandboxBlockIcon";
import SandboxViewport3D from "./SandboxViewport3D";
import { VisionIntakePanel } from "./VisionIntakePanel";

const MujocoSandboxArena = lazy(() => import("./MujocoSandboxArena"));
const DriveTrainBench = lazy(() => import("./DriveTrainBench"));

export interface SandboxBuilderStudioProps {
  workspace: TwinWorkspace;
  initialChallengeId?: string;
  onSaveWorkspace: (next: TwinWorkspace) => void;
  onPreviewBom: (csv: string, name: string, packages: TwinWorkspace["packages"]) => void;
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
  return {
    stage: initialChallengeId === "free-sandbox" ? "build" : "learn",
    session: { ...createZeroBlankSandbox(), commands: {}, dirty: false, history: [] },
  };
}

export default function SandboxBuilderStudio({
  workspace,
  initialChallengeId,
  onSaveWorkspace,
  onPreviewBom,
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
  const [driveStart, setDriveStart] = useState<"draft" | "library" | "kit" | null>(null);
  const [buildingCnc, setBuildingCnc] = useState(false);
  const [machinedKey, setMachinedKey] = useState("");
  const machinedParts = workspace.packages.filter(part => part.machined);
  const pickedPart = machinedParts.find(part => packageKey(part) === machinedKey) ?? machinedParts.at(-1);
  const mountParents = pickedPart ? machinedMountParents(session) : [];

  // 3D viewport & part editor state
  const [xrayMode, setXrayMode] = useState(false);
  const [explodePct, setExplodePct] = useState(0);
  const [showViewportLabels, setShowViewportLabels] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [preferredParentId, setPreferredParentId] = useState("");
  const [armedItem, setArmedItem] = useState<{ kind: "block" | "module" | "custom"; id: string } | null>(null);
  const [paletteFilter, setPaletteFilter] = useState<PaletteFilter>("all");
  const [paletteQuery, setPaletteQuery] = useState("");
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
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

  const paletteCounts = useMemo(() => {
    const counts: Record<PaletteFilter, number> = {
      all: SANDBOX_BLOCKS.length,
      frame: 0,
      motion: 0,
      actuator: 0,
      sensor: 0,
      modules: MODULE_BLUEPRINTS.length + customModules.length,
    };
    for (const blk of SANDBOX_BLOCKS) {
      counts[blk.category] += 1;
    }
    return counts;
  }, [customModules.length]);

  const normalizedQuery = paletteQuery.trim().toLowerCase();

  const filteredBlocks = useMemo(() => {
    const byCat =
      paletteFilter === "all" || paletteFilter === "modules"
        ? SANDBOX_BLOCKS
        : SANDBOX_BLOCKS.filter((b) => b.category === paletteFilter);
    if (!normalizedQuery) return byCat;
    return byCat.filter(
      (b) =>
        b.name.toLowerCase().includes(normalizedQuery) ||
        b.subtitle.toLowerCase().includes(normalizedQuery) ||
        b.id.toLowerCase().includes(normalizedQuery),
    );
  }, [paletteFilter, normalizedQuery]);

  const filteredCustomModules = useMemo(
    () =>
      normalizedQuery
        ? customModules.filter((m) => m.name.toLowerCase().includes(normalizedQuery))
        : customModules,
    [customModules, normalizedQuery],
  );

  const filteredModuleBlueprints = useMemo(
    () =>
      normalizedQuery
        ? MODULE_BLUEPRINTS.filter(
            (m) =>
              m.name.toLowerCase().includes(normalizedQuery) ||
              m.subtitle.toLowerCase().includes(normalizedQuery),
          )
        : MODULE_BLUEPRINTS,
    [normalizedQuery],
  );

  const hoveredBlock = useMemo(
    () => (hoveredBlockId ? SANDBOX_BLOCKS.find((b) => b.id === hoveredBlockId) ?? null : null),
    [hoveredBlockId],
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
        const res = snapBlockOntoAssembly(session.workspace, session.assembly, item.id, parentNodeId, parentMountId, workspace.packages);
        pushSessionUpdate(res.workspace, res.assembly);
        setSelectedNodeId(res.addedNodeId);
      } else {
        const modData = resolveModuleData({ kind: item.kind, id: item.id });
        if (!modData) throw new Error(`找不到封装模块：${item.id}`);
        const res = snapModuleOntoAssembly(session.workspace, session.assembly, modData, parentNodeId, parentMountId, workspace.packages);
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

  function placeStarterBase(blockId: string, mobility: "fixed" | "free" = "fixed") {
    setError("");
    try {
      const res = placeRootBlockInSandbox(session.workspace, session.assembly, blockId, workspace.packages);
      const nextAsm = mobility === "free" ? setAssemblyBaseMobility(res.assembly, "free") : res.assembly;
      pushSessionUpdate(res.workspace, nextAsm);
      setSelectedNodeId(res.addedNodeId);
      setArmedItem(null);
      setPreferredParentId("");
      setFitToken((n) => n + 1);
      setHoverHint(
        mobility === "free"
          ? "已放置 6-DOF 自由移动底盘 — 接下来从左栏选择电机或轮胎吸附"
          : "已放置第 1 件基准刚体 — 点击左栏任意零件并点 3D 高亮安装面即可吸附",
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "放置基准零件失败。");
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
        const res = placeRootBlockInSandbox(session.workspace, session.assembly, item.id, workspace.packages);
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

  function startBlankCanvas(labId: FromZeroLabId | "" = "", keepTopicId: LearningTopicId | null = null, forCnc = false) {
    lastRoverPreset.current = undefined;
    setError("");
    const zero = createZeroBlankSandbox();
    pushSessionUpdate(zero.workspace, zero.assembly);
    setFromZeroLabId(labId);
    setBuildingCnc(forCnc);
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
    setPaletteQuery("");
    setMobileTab("left");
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
    const template = loadShowcaseData(topic.templateId);
    const resume = session.assembly.id === template.assembly.id;
    const loaded = resume ? session : template;
    let assembly = loaded.assembly;
    if (topicId === "rover" && drivenWheels !== undefined && (!resume || drivenWheels !== lastRoverPreset.current)) {
      for (const [index, wheel] of ROVER_WHEEL_POSITIONS.entries()) {
        assembly = setRoverWheelDrive(loaded.workspace, assembly, wheel.id, index < drivenWheels);
      }
      lastRoverPreset.current = drivenWheels;
    }
    if (!resume || assembly !== loaded.assembly) {
      const nextWorkspace = assembly === loaded.assembly ? loaded.workspace : upsertMechanicalAssembly(loaded.workspace, assembly);
      pushSessionUpdate(nextWorkspace, assembly, resume ? session.commands : assembly.commands);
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
    if (mode === "l3") {
      setLearningStep(4);
      setL3Domain(topic.l3Domain ?? "pmsm");
      setStage("l3");
      return;
    }
    if (stage === "learn" && fromZeroLabId !== topic.labId) handleEnterDissect(topicId);
    setLearningStep(4);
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
      const res = updateSandboxNode(session.workspace, session.assembly, nodeId, patch, workspace.packages);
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

  function handleOpenSaved(assemblyId: string, targetStage: "build" | "simulate", project = workspace) {
    setError("");
    try {
      const loaded = loadSandboxMachineFromWorkspace(project, assemblyId);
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
      setActiveTopicId(null);
      setSelectedNodeId("");
      setPreferredParentId("");
      setArmedItem(null);
      setStage(targetStage);
      setFitToken((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "载入作品失败。");
    }
  }

  function handleFitRover(partKey: string) {
    const draft = session.dirty && session.assembly.nodes.length ? session : undefined;
    const fitted = fitMachinedRover(workspace, partKey, draft);
    onSaveWorkspace(fitted.workspace);
    handleOpenSaved(fitted.savedAssembly.id, "build", fitted.workspace);
    setDriveStart(null);
    setBuildingCnc(false);
    setMachinedKey(partKey);
    setSelectedNodeId(fitted.addedNodeId);
    setMobileTab("right");
    setOutlinerOpen(true);
    setExplodePct(0);
    setXrayMode(false);
    setCaliperMode(false);
    setHoverHint("");
    setSaveFeedback(draft ? "已保存装车作品，原草稿已另存至我的作品" : "已保存装车作品，可查看 BOM 或试车");
  }

  function handleMountPart(parentId?: string) {
    if (!pickedPart) return;
    setError("");
    try {
      const mounted = mountMachinedPart(workspace, packageKey(pickedPart), session, parentId);
      pushSessionUpdate(mounted.workspace, mounted.assembly);
      setArmedItem(null);
      setPreferredParentId("");
      setSelectedNodeId(mounted.addedNodeId);
      setFitToken(n => n + 1);
      setHoverHint(`已装入 ${pickedPart.model} · ${pickedPart.revision}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "成品安装失败，请核对安装面。");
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
      const merged = convertedWs.packages.reduce(installPackage, workspace);
      onSaveWorkspace(upsertTwinSystem(upsertMechanicalAssembly(merged, session.assembly), system));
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
  const selectedDimsMm = selectedPkg?.primitive ? primitiveBoundingBoxMm(selectedPkg.primitive) : undefined;
  const selectedPrimaryLen = selectedPkg?.primitive
    ? getPrimaryLengthMm(
        selectedDimsMm,
        selectedPkg.primitive as unknown as Record<string, unknown>,
      )
    : undefined;
  const selectedControl = selectedSolved
    ? solved.activeControls.find((c) => c.path === selectedSolved.path)
    : undefined;

  const armedItemLabel = useMemo(() => {
    if (!armedItem) return "";
    if (armedItem.kind === "block") {
      return SANDBOX_BLOCKS.find((b) => b.id === armedItem.id)?.name ?? armedItem.id;
    }
    if (armedItem.kind === "module") {
      return MODULE_BLUEPRINTS.find((m) => m.id === armedItem.id)?.name ?? armedItem.id;
    }
    return customModules.find((c) => c.id === armedItem.id)?.name ?? armedItem.id;
  }, [armedItem, customModules]);

  const preferredParentNode = preferredParentId
    ? session.assembly.nodes.find((n) => n.id === preferredParentId)
    : undefined;

  const leadPhysicsSection = physicsModel.sections[0];

  const caliperAnchorNode = caliperAnchorId
    ? session.assembly.nodes.find((n) => n.id === caliperAnchorId)
    : undefined;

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
  const fittedRover = session.assembly.nodes.some(node => node.parent?.node === "top_deck" && node.parent.mount === "top" &&
    session.workspace.packages.some(pkg => pkg.machined && packageKey(pkg) === node.packageKey)) &&
    ROVER_WHEEL_POSITIONS.every(wheel => session.assembly.nodes.some(n => n.id === wheel.id));
  const focusedRoverSim = (roverJourney || fittedRover) && stage === "simulate";
  const focusedPmsmSim = pmsmJourney && stage === "simulate";
  const focusedSimulation = focusedRoverSim || focusedPmsmSim;
  const simpleHeader = stage === "learn" || focusedBuild || focusedSimulation;
  const inFreeBuild = stage === "build" && !focusedBuild;
  const anyModalOpen = libraryOpen || bomOpen || sizingOpen || photoOpen || customCreatorOpen || !!driveStart;

  // Global keyboard shortcuts for CAD free-build studio (Ctrl/Cmd+Z, Esc, Delete/Backspace, R)
  const keyboardHandlersRef = useRef({
    undoBuild,
    deleteNodeById,
    selectedNodeId,
    hasHistory: session.history.length > 0,
    inFreeBuild,
    anyModalOpen,
  });
  keyboardHandlersRef.current = {
    undoBuild,
    deleteNodeById,
    selectedNodeId,
    hasHistory: session.history.length > 0,
    inFreeBuild,
    anyModalOpen,
  };

  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
      );
    };

    const onKey = (e: KeyboardEvent) => {
      const state = keyboardHandlersRef.current;
      if (state.anyModalOpen) return;

      if (e.key === "Escape") {
        setArmedItem(null);
        setPreferredParentId("");
        setCaliperMode(false);
        setCaliperAnchorId("");
        setHoverHint("");
        setError("");
        return;
      }

      if (!state.inFreeBuild) return;

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        if (isEditableTarget(e.target)) return;
        if (state.hasHistory) {
          e.preventDefault();
          state.undoBuild();
        }
        return;
      }

      if (isEditableTarget(e.target)) return;

      if ((e.key === "Delete" || e.key === "Backspace") && state.selectedNodeId) {
        e.preventDefault();
        state.deleteNodeById(state.selectedNodeId);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        setFitToken((n) => n + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (driveStart) return (
    <Suspense fallback={<p role="status" className="studio-loading">正在打开进给装配…</p>}>
      <DriveTrainBench
        project={workspace}
        fromZero={buildingCnc && fromZeroLabId === "lab-motor" && driveStart === "draft"}
        draft={driveStart === "draft" ? session : undefined}
        kit={driveStart === "kit" ? pmsmSelection : undefined}
        onSave={onSaveWorkspace}
        onPreview={onPreviewBom}
        onFitRover={handleFitRover}
        onBack={() => setDriveStart(null)}
        onOpenCnc={id => onNavigate({ view: "workbench", target: `factory:${id}`, contour: "cnc" })}
      />
    </Suspense>
  );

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

        <nav aria-label="造物工作流阶段" className={simpleHeader ? "studio-stage-nav max-[360px]:[&>button>svg]:hidden" : "flex shrink-0 items-center gap-0.5 rounded-md border bg-background/70 p-0.5 max-lg:order-last max-lg:w-full max-lg:justify-center max-sm:[&>button]:flex-1 max-sm:[&>button]:gap-1 max-sm:[&>button]:px-1"}>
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
              if (stage === "learn" && activeTopic && fromZeroLabId !== activeTopic.labId) {
                handleEnterDissect(activeTopic.id);
                return;
              }
              setStage("build");
              setFitToken((n) => n + 1);
            }}
          >
            <Blocks className="size-3.5" /> 自由拼装
            {!simpleHeader && <span className="ml-0.5 hidden rounded bg-background/40 px-1 text-[10px] sm:inline">
              {session.assembly.nodes.length}
            </span>}
          </Button>
          {(stage === "build" || stage === "simulate") && (
            <Button size="sm" variant="ghost" aria-label="物料清单 BOM" title="查看当前装配的物料清单"
              className="h-7 whitespace-nowrap px-2.5 text-xs" onClick={() => { setError(""); setBomOpen(true); }}>
              <Package className="size-3.5 max-sm:hidden" /> BOM
            </Button>
          )}
          <Button
            size="sm"
            aria-current={stage === "simulate" || stage === "l3" ? "page" : undefined}
            variant={stage === "simulate" || stage === "l3" ? "default" : "ghost"}
            className="h-7 whitespace-nowrap px-2.5 text-xs"
            onClick={() => {
              setArmedItem(null);
              if (stage === "learn" && activeTopic) {
                handleEnterTopicVerify(activeTopic.id);
                return;
              }
              setStage("simulate");
            }}
          >
            <Play className="size-3.5" /> 物理仿真
          </Button>
        </nav>

        {/* Primary Cross-Studio Shortcuts & Secondary Tools */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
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
              <span className="hidden sm:inline">疑似干涉</span> ({assemblyAnalysis.interferences.length})
            </Button>
          )}

          <Button
            size="sm"
            variant="ghost"
            aria-label="标准算例"
            title="浏览标准算例库（按工程问题与求解器筛选）"
            className={simpleHeader ? "studio-action gap-1.5" : "h-7 gap-1 whitespace-nowrap px-2 text-xs"}
            onClick={() => onNavigate({ view: "examples" })}
          >
            <Library className="size-3.5 shrink-0 text-primary" />
            <span className="hidden sm:inline">标准算例</span>
            <span className="sm:hidden">算例</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label="专业工程台"
            title="前往多求解器专业工程台（保留当前造物台草稿）"
            className={simpleHeader ? "studio-action gap-1.5 border-primary/35 bg-primary/[0.08] hover:bg-primary/15" : "h-7 gap-1 whitespace-nowrap border-primary/35 bg-primary/[0.08] px-2 text-xs hover:bg-primary/15"}
            onClick={() => onNavigate({ view: "workbench" })}
          >
            <Compass className="size-3.5 shrink-0 text-primary" />
            <span className="hidden md:inline">专业工程台</span>
            <span className="md:hidden">工程台</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant={simpleHeader ? "ghost" : "secondary"} aria-label="进阶工程" title="更多工程工具与保存选项" className={simpleHeader ? "studio-action gap-1" : "h-7 gap-1 whitespace-nowrap px-2 text-xs"}>
                <Wrench className="size-3.5 shrink-0" />
                <span className="hidden lg:inline">{simpleHeader ? "工具箱" : "进阶"}</span>
                <ChevronDown className="size-3.5 shrink-0 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {session.assembly.nodes.length > 0 && stage === "build" && !focusedBuild &&
                <DropdownMenuItem onSelect={() => setDriveStart("draft")}><Zap /> 将当前电机装入直线轴</DropdownMenuItem>}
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
      {activeTopic && fromZeroLabId !== "lab-motor" && stage !== "learn" && !focusedBuild && !focusedSimulation && (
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
        onStartCnc={() => startBlankCanvas("lab-motor", "pmsm", true)}
        onContinueDrive={() => setDriveStart("library")}
        hasDriveMotor={workspace.packages.some(pkg => pkg.motorPhysics?.kind === "motor")}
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
            onBuildAxis={() => setDriveStart("kit")}
            onOpenEditor={() => setPmsmEditorOpen(true)}
            onOpenWorkbench={() => void launchPmsmCncWorkbench()}
          />
        </>
      )}
      {stage === "build" && !focusedBuild && (
        <div
          className="cad-studio-grid"
          data-outliner={outlinerOpen ? "open" : "closed"}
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

          {/* LEFT PANE: Parts Library & Subassemblies */}
          <aside
            aria-label="零件与总成面板"
            className={`surface min-h-0 flex-col gap-2 overflow-hidden p-3 text-xs max-lg:row-start-3 lg:col-start-1 lg:row-start-1 ${
              mobileTab === "left" ? "flex" : "hidden lg:flex"
            }`}
          >
            {/* Search & Custom Part Action */}
            <div className="flex shrink-0 items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label="搜索零件或总成"
                  placeholder="搜索零件、电机、滑台…"
                  className="h-8 pl-8 pr-7 text-xs"
                  value={paletteQuery}
                  onChange={(e) => setPaletteQuery(e.target.value)}
                />
                {paletteQuery && (
                  <button
                    type="button"
                    aria-label="清空零件搜索"
                    onClick={() => setPaletteQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                title="新建自定义参数化三维零件"
                aria-label="自定义几何零件"
                className="h-8 shrink-0 gap-1 border-dashed border-primary/45 px-2 text-xs text-primary hover:bg-primary/10"
                onClick={() => setCustomCreatorOpen(true)}
              >
                <Plus className="size-3.5" />
                <span className="hidden sm:inline lg:hidden xl:inline">自建</span>
              </Button>
            </div>

            {pickedPart && (
              <details className="shrink-0 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-xs">
                <summary className="cursor-pointer font-medium text-primary">加工成品（{machinedParts.length}）</summary>
                <select className="mt-2 h-8 w-full min-w-0 rounded-md border bg-background px-1"
                  aria-label="选择加工成品" value={packageKey(pickedPart)} onChange={e => setMachinedKey(e.target.value)}>
                  {machinedParts.map(part => <option key={packageKey(part)} value={packageKey(part)}>{part.model} · {part.revision}</option>)}
                </select>
                {session.assembly.nodes.length === 0 ? (
                  <Button size="sm" className="mt-2 w-full" onClick={() => handleMountPart()}>放置为基准件</Button>
                ) : (
                  <select className="mt-2 h-8 w-full min-w-0 rounded-md border bg-background px-1"
                    aria-label="加工成品安装面" value="" disabled={!mountParents.length}
                    onChange={e => { if (e.target.value) handleMountPart(e.target.value); }}>
                    <option value="">{mountParents.length ? "选择顶面并安装" : "没有空闲顶面"}</option>
                    {mountParents.map(node => <option key={node.id} value={node.id}>{node.label ?? node.id} · {node.id} / top</option>)}
                  </select>
                )}
              </details>
            )}

            {/* 6 Clean Category Tabs with Counts */}
            <div className="grid shrink-0 grid-cols-6 gap-0.5 rounded-lg border border-border/80 bg-background/60 p-0.5" role="tablist" aria-label="零件分类筛选">
              {FILTER_TABS.map((t) => {
                const active = paletteFilter === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setPaletteFilter(t.id)}
                    className={`flex flex-col items-center justify-center rounded-md px-0.5 py-1 text-[11px] font-medium leading-tight transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-accent/40 hover:text-foreground"
                    }`}
                  >
                    <span className="truncate">{t.label}</span>
                    <span className={`mono text-[9.5px] ${active ? "text-primary-foreground/80" : "opacity-60"}`}>
                      {paletteCounts[t.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            {paletteFilter === "modules" ? (
              <div className="thin-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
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

                {filteredCustomModules.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-emerald-300">我的封装总成（点击待装 · 双击挂载）</p>
                    {filteredCustomModules.map((cm) => {
                      const isArmed = armedItem?.kind === "custom" && armedItem.id === cm.id;
                      return (
                        <div
                          key={cm.id}
                          className={`flex w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                            isArmed
                              ? "border-primary bg-primary/15 ring-1 ring-primary/40"
                              : "border-emerald-500/35 bg-emerald-500/10 hover:border-emerald-400"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (session.assembly.nodes.length === 0) quickAttachItem({ kind: "custom", id: cm.id });
                              else setArmedItem(isArmed ? null : { kind: "custom", id: cm.id });
                            }}
                            onDoubleClick={() => quickAttachItem({ kind: "custom", id: cm.id })}
                            className="flex min-w-0 flex-1 items-center justify-between gap-1 text-left"
                          >
                            <span className="truncate font-medium">{cm.name}</span>
                            <span className="mono shrink-0 text-[10.5px] text-emerald-300">{cm.nodeCount}件</span>
                          </button>
                          <button
                            type="button"
                            className="shrink-0 rounded border border-emerald-400/40 px-1.5 py-0.5 text-[10.5px] text-emerald-200 hover:bg-emerald-500/20"
                            onClick={() => openModuleForEdit({ workspace: cm.workspace, assembly: cm.assembly })}
                          >
                            拆看
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-sky-300">内置标准总成（点击待装 · 双击挂载）</p>
                  {filteredModuleBlueprints.map((m) => {
                    const isArmed = armedItem?.kind === "module" && armedItem.id === m.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                          isArmed
                            ? "border-primary bg-primary/15 ring-1 ring-primary/40"
                            : "border-sky-500/30 bg-sky-500/[0.08] hover:border-sky-400"
                        }`}
                      >
                        <button
                          type="button"
                          title={m.subtitle}
                          onClick={() => {
                            if (session.assembly.nodes.length === 0) quickAttachItem({ kind: "module", id: m.id });
                            else setArmedItem(isArmed ? null : { kind: "module", id: m.id });
                          }}
                          onDoubleClick={() => quickAttachItem({ kind: "module", id: m.id })}
                          className="flex min-w-0 flex-1 items-center justify-between gap-1 text-left"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-foreground">{m.name}</div>
                            <div className="truncate text-[10.5px] text-muted-foreground">{m.subtitle}</div>
                          </div>
                          <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">总成</span>
                        </button>
                        <button
                          type="button"
                          className="shrink-0 rounded border border-sky-400/40 px-1.5 py-0.5 text-[10.5px] text-sky-200 hover:bg-sky-500/20"
                          onClick={() => openModuleForEdit(m.buildFn())}
                        >
                          拆看
                        </button>
                      </div>
                    );
                  })}
                  {filteredCustomModules.length === 0 && filteredModuleBlueprints.length === 0 && (
                    <p className="rounded-lg border border-dashed p-4 text-center text-[11px] text-muted-foreground">
                      没有匹配「{paletteQuery}」的总成模块。
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="thin-scrollbar min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
                {preferredParentNode && (
                  <div className="flex items-center justify-between gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 py-1.5 text-[11px] text-sky-200">
                    <span className="truncate">
                      挂载目标：「{preferredParentNode.label ?? preferredParentNode.id}」
                    </span>
                    <button
                      type="button"
                      className="shrink-0 rounded px-1 text-[10.5px] underline hover:text-white"
                      onClick={() => setPreferredParentId("")}
                    >
                      取消
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
                  <span>点选零件后点 3D 安装面吸附</span>
                  <span>右上角 ＋ 自动吸合</span>
                </div>

                {filteredBlocks.length === 0 ? (
                  <div className="space-y-2 rounded-lg border border-dashed border-border p-4 text-center text-[11px] text-muted-foreground">
                    <p>没有匹配「{paletteQuery}」的零件。</p>
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => { setPaletteQuery(""); setPaletteFilter("all"); }}>
                      显示全部零件
                    </Button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-2">
                    {filteredBlocks.map((blk) => {
                      const isArmed = armedItem?.kind === "block" && armedItem.id === blk.id;
                      const dims = primitiveBoundingBoxMm(blk.spec);
                      return (
                        <div
                          key={blk.id}
                          className="relative"
                          onMouseEnter={() => setHoveredBlockId(blk.id)}
                          onMouseLeave={() => setHoveredBlockId((cur) => (cur === blk.id ? null : cur))}
                        >
                          <button
                            type="button"
                            title={blk.subtitle}
                            data-armed={isArmed ? "true" : "false"}
                            onFocus={() => setHoveredBlockId(blk.id)}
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
                            className="cad-part-card"
                          >
                            {blk.defaultJoint.type !== "fixed" && (
                              <span className="absolute left-1.5 top-1.5 rounded bg-primary/15 px-1 py-0.5 text-[9.5px] font-semibold text-primary">
                                {blk.defaultJoint.type === "slide" ? "滑" : "转"}
                              </span>
                            )}
                            <SandboxBlockIcon shape={blk.spec.shape} finish={blk.spec.finish} blockId={blk.id} className="size-8" />
                            <span className="line-clamp-2 text-[11.5px] font-medium leading-tight text-foreground">{blk.name}</span>
                            <span className="mono text-[9.5px] text-muted-foreground">
                              {Math.round(dims[0])}×{Math.round(dims[1])}×{Math.round(dims[2])}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`直接安装 ${blk.name}`}
                            title="自动寻找最佳安装面并吸合"
                            onClick={() => quickAttachItem({ kind: "block", id: blk.id })}
                            className="absolute right-1.5 top-1.5 rounded-md border border-primary/35 bg-background/90 p-0.5 text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                          >
                            <Plus className="size-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Hover Physical Spec Preview Strip */}
            {hoveredBlock && paletteFilter !== "modules" && (
              <div className="shrink-0 rounded-lg border border-border/80 bg-background/70 px-2.5 py-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-foreground">{hoveredBlock.name}</span>
                  <span className="mono shrink-0 text-[10px] text-primary">
                    {primitiveBoundingBoxMm(hoveredBlock.spec).map((v) => Math.round(v)).join("×")} mm
                  </span>
                </div>
                <p className="mt-0.5 line-clamp-2 leading-snug text-muted-foreground">{hoveredBlock.subtitle}</p>
              </div>
            )}
          </aside>

          {/* CENTER PANE: Unobstructed 3D Viewport with Floating Capsule Toolbar & Snap HUD */}
          <main className="surface relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-lg:row-start-1 lg:col-start-2 lg:row-start-1">
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
              {/* Top Floating HUD Stack: Capsule Toolbar + Armed Snap Banner + Error Recovery */}
              <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-20 flex flex-col items-center gap-2">
                {/* Floating Capsule Toolbar (only shown once at least 1 part exists on canvas) */}
                {session.assembly.nodes.length > 0 && (
                <div
                  role="toolbar"
                  aria-label="三维视口工具栏"
                  className="cad-floating-bar pointer-events-auto"
                >
                  {/* Assembly / Explode Segmented Switch */}
                  <div className="inline-flex items-center rounded-full bg-background/70 p-0.5">
                    <button
                      type="button"
                      data-active={explodePct === 0 ? "true" : "false"}
                      aria-pressed={explodePct === 0}
                      className="cad-pill-btn h-6 px-2.5 text-[11px]"
                      onClick={() => setExplodePct(0)}
                    >
                      总装
                    </button>
                    <button
                      type="button"
                      data-active={explodePct > 0 ? "true" : "false"}
                      aria-pressed={explodePct > 0}
                      className="cad-pill-btn h-6 px-2.5 text-[11px]"
                      onClick={() => setExplodePct((v) => (v > 0 ? v : 50))}
                    >
                      <Layers className="size-3" /> 分解
                    </button>
                  </div>

                  {explodePct > 0 && (
                    <div className="flex items-center gap-1 rounded-full border border-border/80 bg-background/80 px-2 py-0.5">
                      <input
                        type="range"
                        aria-label="调整三维爆炸展开比例"
                        min={5}
                        max={100}
                        step={5}
                        value={explodePct}
                        className="h-3 w-14 accent-primary"
                        onChange={(e) => setExplodePct(Number(e.currentTarget.value))}
                      />
                      <span className="mono w-7 text-right text-[10.5px] font-medium text-primary">{explodePct}%</span>
                    </div>
                  )}

                  <span className="cad-floating-divider" aria-hidden="true" />

                  <button
                    type="button"
                    data-active={xrayMode ? "true" : "false"}
                    aria-pressed={xrayMode}
                    title="开启外壳半透明 X-Ray 透视与载荷矢量"
                    className="cad-pill-btn"
                    onClick={() => setXrayMode((v) => !v)}
                  >
                    <Eye className="size-3.5" />
                    <span className="hidden xl:inline">透视</span>
                  </button>

                  <button
                    type="button"
                    data-active={caliperMode ? "true" : "false"}
                    aria-pressed={caliperMode}
                    title="两点标尺卡尺测距（依次点击 2 个零件）"
                    disabled={session.assembly.nodes.length < 2}
                    className="cad-pill-btn"
                    onClick={() => {
                      setCaliperMode((prev) => {
                        const next = !prev;
                        setCaliperAnchorId(next ? selectedNodeId : "");
                        return next;
                      });
                    }}
                  >
                    <Ruler className="size-3.5" />
                    <span className="hidden xl:inline">卡尺</span>
                  </button>

                  <button
                    type="button"
                    data-active={showViewportLabels ? "true" : "false"}
                    aria-pressed={showViewportLabels}
                    title="显示或隐藏三维零件名称标签"
                    className="cad-pill-btn"
                    onClick={() => setShowViewportLabels((v) => !v)}
                  >
                    <Tag className="size-3.5" />
                    <span className="hidden xl:inline">标签</span>
                  </button>

                  <span className="cad-floating-divider" aria-hidden="true" />

                  <button
                    type="button"
                    title="重置镜头居中视角 (快捷键 R)"
                    aria-label="重置镜头视角"
                    className="cad-pill-btn"
                    onClick={() => setFitToken((n) => n + 1)}
                  >
                    <RotateCcw className="size-3.5" />
                    <span className="hidden 2xl:inline">居中</span>
                    <kbd className="cad-kbd hidden xl:inline-flex">R</kbd>
                  </button>

                  <button
                    type="button"
                    title="撤销上一步装配编辑 (快捷键 Ctrl+Z)"
                    aria-label="撤销"
                    disabled={session.history.length === 0}
                    className="cad-pill-btn"
                    onClick={undoBuild}
                  >
                    <Undo2 className="size-3.5" />
                    <span className="hidden 2xl:inline">撤销</span>
                    {session.history.length > 0 && (
                      <span className="mono rounded-full bg-primary/20 px-1.5 text-[9.5px] font-semibold text-primary">
                        {session.history.length}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    title="清空画布重新开始"
                    aria-label="清空画布"
                    className="cad-pill-btn hover:text-destructive"
                    onClick={() => startBlankCanvas("")}
                  >
                    <Trash2 className="size-3.5" />
                  </button>

                  <button
                    type="button"
                    title={outlinerOpen ? "收起右侧结构与属性栏" : "展开右侧结构与属性栏"}
                    aria-label={outlinerOpen ? "收起右侧结构与属性栏" : "展开右侧结构与属性栏"}
                    className="cad-pill-btn hidden lg:inline-flex"
                    onClick={() => setOutlinerOpen((v) => !v)}
                  >
                    {outlinerOpen ? <PanelRightClose className="size-3.5" /> : <PanelRightOpen className="size-3.5" />}
                  </button>
                </div>
                )}

                {/* Armed Part Snap Guidance Bar */}
                {armedItem && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="cad-snap-banner pointer-events-auto text-xs"
                  >
                    <span className="cad-snap-dot" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-primary">待装：{armedItemLabel}</span>
                      <span className="mx-1.5 text-muted-foreground">·</span>
                      <span className="text-foreground/90">
                        {hoverHint ||
                          (preferredParentNode
                            ? `点击「${preferredParentNode.label ?? preferredParentNode.id}」的蓝色安装面吸附`
                            : "点击高亮安装面即可吸附（或点一键自动吸合）")}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        className="h-6 px-2.5 text-[11px]"
                        onClick={() => quickAttachItem(armedItem)}
                      >
                        <Zap className="size-3" /> 一键吸合
                      </Button>
                      <button
                        type="button"
                        onClick={() => {
                          setArmedItem(null);
                          setPreferredParentId("");
                          setHoverHint("");
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-background/70 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                      >
                        <kbd className="cad-kbd">Esc</kbd>
                        <span>取消</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Caliper or Hover Status Capsule (when not armed) */}
                {!armedItem && (caliperMode || hoverHint) && (
                  <div className="pointer-events-auto flex max-w-xl flex-wrap items-center gap-2 rounded-full border border-white/15 bg-[#11151d]/90 px-3 py-1 text-[11.5px] text-foreground shadow-lg backdrop-blur-md">
                    <span className="truncate">
                      {caliperMode
                        ? caliperResult
                          ? `标尺卡尺：${caliperResult.labelA} ↔ ${caliperResult.labelB} = ${caliperResult.distanceMm} mm`
                          : caliperAnchorNode
                            ? `测距起点「${caliperAnchorNode.label ?? caliperAnchorNode.id}」— 请点击第 2 个零件`
                            : "卡尺模式已开启 — 依次点击 2 个零件测量中心距与夹角"
                        : hoverHint}
                    </span>
                    {caliperMode && (
                      <button
                        type="button"
                        onClick={() => {
                          setCaliperMode(false);
                          setCaliperAnchorId("");
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                      >
                        <kbd className="cad-kbd">Esc</kbd> 退出
                      </button>
                    )}
                  </div>
                )}

                {/* Contextual Inline Error & Recovery Banner */}
                {error && (
                  <div
                    role="alert"
                    className="pointer-events-auto flex max-w-xl flex-wrap items-center gap-2 rounded-xl border border-destructive/55 bg-[#241014]/95 px-3 py-2 text-xs text-rose-100 shadow-xl backdrop-blur-md"
                  >
                    <AlertTriangle className="size-4 shrink-0 text-rose-400" />
                    <span className="min-w-0 flex-1 leading-snug">{error}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {preferredParentId && (
                        <button
                          type="button"
                          onClick={() => {
                            setPreferredParentId("");
                            setError("");
                          }}
                          className="rounded border border-rose-300/35 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25"
                        >
                          改用全局自动吸附
                        </button>
                      )}
                      {armedItem && (
                        <button
                          type="button"
                          onClick={() => {
                            setArmedItem(null);
                            setError("");
                          }}
                          className="rounded border border-white/20 bg-white/10 px-2 py-0.5 text-[11px] hover:bg-white/20"
                        >
                          重选零件
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="关闭错误提示"
                        onClick={() => setError("")}
                        className="rounded p-0.5 text-rose-200/80 hover:text-white"
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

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
                showLabels={showViewportLabels && (explodePct > 0 || Boolean(selectedNodeId))}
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

              {/* Empty Canvas Clear Step-1 Onboarding Guide Card */}
              {session.assembly.nodes.length === 0 && !activeLabEval && (
                <div className="thin-scrollbar absolute inset-0 z-10 flex items-start justify-center overflow-y-auto p-2.5 sm:items-center sm:p-4">
                  <div className="cad-empty-card my-auto space-y-3 p-3.5 text-xs sm:space-y-3.5 sm:p-5">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-primary">
                        <span>第一步</span>
                        <span>·</span>
                        <span>放置基准件建立世界坐标系</span>
                      </div>
                      <h2 className="text-base font-semibold tracking-tight text-foreground">
                        从一件基准结构开始自由拼装
                      </h2>
                      <p className="leading-relaxed text-muted-foreground">
                        选下方任一基准件一键落地，或直接载入代表样机拆改；放置后点选左栏任意积木与 3D 高亮安装面即可吸附。
                      </p>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-3">
                      <button
                        type="button"
                        className="cad-starter-tile"
                        onClick={() => placeStarterBase("beam_2080", "fixed")}
                      >
                        <div className="flex w-full items-center justify-between">
                          <SandboxBlockIcon shape="extrusion_profile" finish="anodized_black" className="size-7" />
                          <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-muted-foreground">固定基座</span>
                        </div>
                        <span className="font-semibold text-foreground">铝型材底座</span>
                        <span className="text-[11px] leading-snug text-muted-foreground">2080 主梁，适合直线轴与龙门架</span>
                      </button>

                      <button
                        type="button"
                        className="cad-starter-tile"
                        onClick={() => placeStarterBase("table_plate", "fixed")}
                      >
                        <div className="flex w-full items-center justify-between">
                          <SandboxBlockIcon shape="plate" finish="aluminum" className="size-7" />
                          <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-muted-foreground">固定平台</span>
                        </div>
                        <span className="font-semibold text-foreground">铝合金工作台</span>
                        <span className="text-[11px] leading-snug text-muted-foreground">200×140 平板，适合机械臂与工装</span>
                      </button>

                      <button
                        type="button"
                        className="cad-starter-tile"
                        onClick={() => placeStarterBase("table_plate", "free")}
                      >
                        <div className="flex w-full items-center justify-between">
                          <SandboxBlockIcon shape="cylinder" finish="rubber_grip" blockId="passive_wheel" className="size-7" />
                          <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">6-DOF 浮基</span>
                        </div>
                        <span className="font-semibold text-foreground">自由浮基底盘</span>
                        <span className="text-[11px] leading-snug text-muted-foreground">可移动底盘，适合爬坡车与飞行器</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/75 pt-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground">或载入样机：</span>
                        <button
                          type="button"
                          onClick={() => handleLoadShowcase("four-wheel-rover", "build")}
                          className="rounded-md border border-border bg-background/70 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary"
                        >
                          四驱爬坡车
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoadShowcase("gantry-mill", "build")}
                          className="rounded-md border border-border bg-background/70 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary"
                        >
                          三轴龙门铣
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoadShowcase("pmsm-cutaway-drive", "build")}
                          className="rounded-md border border-border bg-background/70 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary"
                        >
                          伺服电机剖面
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-[11px]" onClick={() => setCustomCreatorOpen(true)}>
                          <Plus className="size-3" /> 自建几何件
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-primary" onClick={() => setStage("learn")}>
                          样机库 →
                        </Button>
                      </div>
                    </div>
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
                  <div className="pointer-events-auto max-h-[34dvh] w-full max-w-lg overflow-y-auto rounded-lg border border-primary/45 bg-card/95 p-3 text-xs shadow-xl backdrop-blur">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="truncate font-semibold text-foreground">{buildingCnc && fromZeroLabId === "lab-motor" ? "从零造 CNC · 先装电机" : activeLabEval.def.title}</div>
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
                            <Button size="sm" onClick={() => setDriveStart("draft")}>试转并搭直线轴 <ArrowRight /></Button>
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
                        <div className={fromZeroLabId === "lab-motor" ? "flex w-full flex-wrap items-center gap-1.5" : "flex shrink-0 flex-wrap items-center gap-1.5"}>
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
                          {fromZeroLabId === "lab-motor" && nextStep.id === "m5" && (
                            <Button size="sm" onClick={() => setDriveStart("draft")}>试转并搭直线轴 <ArrowRight /></Button>
                          )}
                          {nextStep.action ? (
                            <Button
                              size="sm"
                              variant={fromZeroLabId === "lab-motor" && nextStep.id === "m5" ? "outline" : "default"}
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

          {/* RIGHT PANE: Assembly Tree & Layered Property Inspector */}
          <aside
            aria-label="右栏装配结构与属性"
            className={`surface min-h-0 flex-col gap-2 overflow-hidden p-3 text-xs max-lg:row-start-3 lg:col-start-3 lg:row-start-1 ${
              mobileTab === "right" ? (outlinerOpen ? "flex" : "flex lg:hidden") : outlinerOpen ? "hidden lg:flex" : "hidden"
            }`}
          >
            {/* Header & Inline Mobility Toggle */}
            <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-border/80 pb-2">
              <div className="min-w-0">
                <h2 className="truncate text-xs font-semibold text-foreground">
                  装配结构
                </h2>
                <p className="mono text-[10.5px] text-muted-foreground">
                  {session.assembly.nodes.length} 件 · {physicsModel.totalMassKg.toFixed(physicsModel.machinedMassKg ? 6 : 2)} kg
                </p>
              </div>
              <button
                type="button"
                title="切换底座是固定在地面还是 6-DOF 自由运动"
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  session.assembly.baseMobility === "free"
                    ? "border-primary/60 bg-primary/15 text-primary"
                    : "border-border bg-background/60 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                }`}
                onClick={() =>
                  mutateAssemblyConfig((asm) =>
                    setAssemblyBaseMobility(asm, asm.baseMobility === "free" ? "fixed" : "free"),
                  )
                }
              >
                {session.assembly.baseMobility === "free" ? "自由底盘 · 6-DOF" : "固定基座"}
              </button>
            </div>

            {/* Live Physics Readiness & Engineering Verification Strip */}
            {session.assembly.nodes.length > 0 && leadPhysicsSection && (
              <div
                className={`shrink-0 rounded-lg border px-2.5 py-2 text-[11px] ${
                  leadPhysicsSection.status === "pass"
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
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
            <div className="thin-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {treeRows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border/80 bg-background/35 p-4 text-center text-[11px] text-muted-foreground">
                  尚未放置零件。请先在画布中央放置 1 件基准刚体，再从左栏逐件吸附。
                </div>
              ) : (
                treeRows.map((row) => {
                  const isSel = selectedNodeId === row.id;
                  const isPreferred = preferredParentId === row.id;
                  return (
                    <div
                      key={row.id}
                      className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition-colors ${
                        isSel
                          ? "border-primary/70 bg-primary/15 text-foreground"
                          : isPreferred
                            ? "border-sky-400/60 bg-sky-500/10"
                            : "border-transparent bg-background/45 hover:border-border"
                      }`}
                      style={{ paddingLeft: `${8 + Math.min(row.depth, 5) * 10}px` }}
                    >
                      <button
                        type="button"
                        aria-pressed={isSel}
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
                        <span className="ml-auto shrink-0 text-[10.5px] text-muted-foreground">{row.jointSummary}</span>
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
                })
              )}
            </div>

            {/* Layered Selected Part Inspector */}
            {selectedSolved && selectedRawNode && (
              <div className="thin-scrollbar max-h-[58%] shrink-0 space-y-2.5 overflow-y-auto border-t border-border/80 pt-2.5 pr-0.5 text-xs">
                {/* Layer 1: Identity & Spatial Orientation */}
                <section className="cad-inspector-section space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="size-2 shrink-0 rounded-full bg-primary" />
                        <h3 className="truncate font-semibold text-foreground">{selectedSolved.label}</h3>
                      </div>
                      <div className="mono mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
                        {physicsModel.selectedNodeMath && <span>{selectedPkg?.machined
                          ? `${(physicsModel.selectedNodeMath.massKg * 1000).toFixed(3)} g` : `${physicsModel.selectedNodeMath.massKg} kg`}</span>}
                        {selectedDimsMm && (
                          <span>
                            {Math.round(selectedDimsMm[0])}×{Math.round(selectedDimsMm[1])}×{Math.round(selectedDimsMm[2])} mm
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="关闭零件编辑"
                      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                      onClick={() => setSelectedNodeId("")}
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>

                  {selectedPkg?.machined ? (
                    <div className="space-y-1 text-[11px] leading-relaxed text-muted-foreground">
                      {saveFeedback && <p role="status" className="text-emerald-300 xl:hidden">{saveFeedback}</p>}
                      <p>CNC 加工成品 · 修订 {selectedPkg.revision}。仿真采用加工后的净重、质心和惯量，碰撞按板件外包络计算。修改形状请返回机床重新加工。</p>
                    </div>
                  ) : <>
                  {/* Orientation 90 deg */}
                  <div className="space-y-1">
                    <span className="text-[10.5px] text-muted-foreground">姿态旋转 (90°)</span>
                    <div className="grid grid-cols-3 gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-1 text-[11px]"
                        onClick={() => mutateSelectedNode(selectedRawNode.id, { rotateAxis90: "x" })}
                      >
                        绕 X 90°
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-1 text-[11px]"
                        onClick={() => mutateSelectedNode(selectedRawNode.id, { rotateAxis90: "y" })}
                      >
                        绕 Y 90°
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-1 text-[11px]"
                        onClick={() => mutateSelectedNode(selectedRawNode.id, { rotateAxis90: "z" })}
                      >
                        绕 Z 90°
                      </Button>
                    </div>
                  </div>

                  {/* Fine XYZ Offset */}
                  <div className="space-y-1">
                    <span className="text-[10.5px] text-muted-foreground">安装位微调 (±10 mm)</span>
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
                          className="mono h-6 px-0 text-[10px]"
                          onClick={() => mutateSelectedNode(selectedRawNode.id, { inputOffsetDeltaMm: nudge.d })}
                        >
                          {nudge.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                  </>}
                </section>

                {/* Layer 2: Joint & Drive Control */}
                {selectedPart && !selectedPkg?.machined && (
                  <section className="cad-inspector-section space-y-2">
                    <div className="cad-inspector-heading">
                      <span className="flex items-center gap-1.5">
                        <SlidersHorizontal className="size-3 text-primary" /> 关节与驱动控制
                      </span>
                      <span className="mono text-[10px] text-primary">
                        {selectedPart.joint.type === "fixed"
                          ? "固定副"
                          : selectedPart.joint.type === "slide"
                            ? "直线副"
                            : "回转副"}
                      </span>
                    </div>

                    <select
                      aria-label="运动连接副类型"
                      className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                      value={selectedPart.joint.type}
                      onChange={(e) =>
                        mutateSelectedNode(selectedRawNode.id, { jointType: e.target.value as "fixed" | "slide" | "hinge" })
                      }
                    >
                      <option value="fixed">固定连接（不动）</option>
                      <option value="slide">直线滑动（平动）</option>
                      <option value="hinge">旋转关节（铰链）</option>
                    </select>

                    {selectedPart.joint.type !== "fixed" && (
                      <>
                        <div className="grid grid-cols-2 gap-1.5">
                          <select
                            aria-label="关节运动轴"
                            className="h-7 rounded-md border bg-background px-1.5 text-[11px]"
                            value={
                              Math.abs(selectedPart.joint.axis[0]) > 0.5
                                ? "x"
                                : Math.abs(selectedPart.joint.axis[1]) > 0.5
                                  ? "y"
                                  : "z"
                            }
                            onChange={(e) => mutateSelectedNode(selectedRawNode.id, { jointAxis: e.target.value as AxisDir })}
                          >
                            <option value="x">运动轴：X</option>
                            <option value="y">运动轴：Y</option>
                            <option value="z">运动轴：Z</option>
                          </select>
                          <select
                            aria-label="MuJoCo 驱动模式"
                            className="h-7 rounded-md border bg-background px-1.5 text-[11px]"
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
                          <div className="space-y-1 rounded-lg border border-border/75 bg-background/60 p-2">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-muted-foreground">关节试动预览</span>
                              <div className="flex items-center gap-1.5">
                                <span className="mono font-medium text-primary">
                                  {formatNum(selectedControl.value)} {selectedControl.joint.type === "slide" ? "mm" : "°"}
                                </span>
                                {Math.abs(selectedControl.value) > 0.01 && (
                                  <button
                                    type="button"
                                    className="rounded border border-border px-1 py-0.5 text-[9.5px] text-muted-foreground hover:text-foreground"
                                    onClick={() =>
                                      setSession((prev) => ({
                                        ...prev,
                                        commands: { ...prev.commands, [selectedControl.path]: 0 },
                                      }))
                                    }
                                  >
                                    归零
                                  </button>
                                )}
                              </div>
                            </div>
                            <input
                              type="range"
                              aria-label="关节试动滑块"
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
                          </div>
                        )}

                        <div className="space-y-1.5 rounded-lg border border-border/75 bg-background/50 p-2">
                          <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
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
                              className="mono h-7 w-14 text-[11px]"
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
                      </>
                    )}
                  </section>
                )}

                {/* Layer 3: Geometry & Material Appearance */}
                {selectedPkg?.primitive && !selectedPkg.machined && (
                  <section className="cad-inspector-section space-y-2">
                    <div className="cad-inspector-heading">
                      <span>几何与外观微调</span>
                      {selectedPrimaryLen !== undefined && (
                        <span className="mono text-[10px] text-muted-foreground">主长 {selectedPrimaryLen} mm</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="mono h-7 px-2 text-[11px]"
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
                        className="mono h-7 min-w-0 flex-1 text-xs"
                        placeholder={selectedPrimaryLen ? `${selectedPrimaryLen} mm` : "毫米"}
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
                        应用
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="mono h-7 px-2 text-[11px]"
                        onClick={() =>
                          selectedPrimaryLen &&
                          mutateSelectedNode(selectedRawNode.id, { primaryLengthMm: selectedPrimaryLen + 20 })
                        }
                      >
                        +20
                      </Button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        aria-label="更换表面材质与密度"
                        className="h-7 rounded-md border bg-background px-1.5 text-[11px]"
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
                          className="mono h-7 min-w-0 flex-1 text-[11px]"
                          placeholder="质量 kg"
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

                    {"axis" in selectedPkg.primitive && (
                      <select
                        aria-label="切换零件几何朝向轴"
                        className="h-7 w-full rounded-md border bg-background px-2 text-[11px]"
                        value={selectedPkg.primitive.axis}
                        onChange={(e) => mutateSelectedNode(selectedRawNode.id, { axis: e.target.value as AxisDir })}
                      >
                        <option value="x">零件延伸轴：沿 X 轴</option>
                        <option value="y">零件延伸轴：沿 Y 轴</option>
                        <option value="z">零件延伸轴：沿 Z 轴</option>
                      </select>
                    )}
                  </section>
                )}

                {/* Layer 4: Advanced (Thruster / Real Vendor Part / Subtree Module) */}
                {!selectedPkg?.machined && <details className="cad-inspector-section text-xs">
                  <summary className="cursor-pointer select-none text-[11px] font-semibold text-muted-foreground hover:text-foreground">
                    高级（推力 / 厂商真实件 / 子总成封装）
                  </summary>
                  <div className="mt-2.5 space-y-2">
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        className="mono h-7 min-w-0 flex-1 text-[11px]"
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
                      className="h-7 w-full rounded-md border bg-background px-2 text-[11px]"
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
                </details>}

                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8 w-full justify-between px-3 text-xs"
                  onClick={() => deleteNodeById(selectedRawNode.id)}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Trash2 className="size-3.5" />
                    {selectedRawNode.parent !== null ? "拆掉此零件及下级" : "拆掉根件回到 0 件"}
                  </span>
                  <kbd className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px]">Del</kbd>
                </Button>
              </div>
            )}

            {/* Collapsible Cross-Branch Closures & Spring Connectors */}
            {session.assembly.nodes.length >= 2 && (
              <details
                className="shrink-0 border-t border-border/80 pt-2 text-xs"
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
                        <div key={cl.id} className="flex items-center justify-between gap-1 rounded-md border bg-background/50 px-2 py-1 text-[11px]">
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

            {/* Primary CTA to Simulate Current Build + Shortcut Legend */}
            <div className="mt-auto shrink-0 space-y-2 border-t border-border/80 pt-2">
              <Button
                size="sm"
                className="h-9 w-full text-xs font-semibold"
                disabled={session.assembly.nodes.length === 0}
                onClick={() => {
                  setArmedItem(null);
                  setStage("simulate");
                }}
              >
                <Play className="size-3.5" /> 运行物理仿真 <ArrowRight className="size-3.5" />
              </Button>
              <div className="hidden flex-wrap items-center justify-between gap-1 text-[10px] text-muted-foreground lg:flex">
                <span className="inline-flex items-center gap-1">
                  <kbd className="cad-kbd">Ctrl+Z</kbd> 撤销
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="cad-kbd">Del</kbd> 删除
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="cad-kbd">Esc</kbd> 取消
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="cad-kbd">R</kbd> 居中
                </span>
              </div>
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
        <DialogContent className="max-h-[86dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderOpen className="size-4 text-primary" />
              保存与打开我的机械作品
            </DialogTitle>
            <DialogDescription>
              将当前装配保存到本地工程档案，随时在「自由拼装」继续修改或送入「物理仿真」检验。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            <div className="space-y-2 rounded-xl border border-border/80 bg-background/55 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-foreground">
                  当前装配：{session.assembly.name}
                </span>
                <span className="mono text-muted-foreground">
                  {session.assembly.nodes.length} 件 · {livePhysics.totalMassKg} kg
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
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
              <p className="text-[11px] text-muted-foreground">
                「保存当前」会更新当前作品档案；「另存副本」会新建一条独立记录，不覆盖原版本。
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-foreground">本地已存作品</p>
                <span className="mono rounded-full border border-border bg-background/70 px-2 py-0.5 text-[10.5px] text-muted-foreground">
                  {savedMachines.length} 件
                </span>
              </div>
              {savedMachines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/80 bg-background/35 p-5 text-center text-muted-foreground">
                  <p className="font-medium text-foreground">暂无保存作品</p>
                  <p className="mt-1 text-[11px]">在上方填写名称并点击「保存当前」，即可将当前 3D 装配归档到本地浏览器。</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {savedMachines.map((m) => (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/55 px-3 py-2.5 transition-colors hover:border-primary/40"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-foreground">{m.name}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                          <span className="mono rounded bg-white/[0.06] px-1.5 py-0.5">{m.nodes.length} 个零件</span>
                          <span className="mono rounded bg-white/[0.06] px-1.5 py-0.5">
                            {Object.keys(m.commands).length} 个可动自由度
                          </span>
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5">
                            {m.baseMobility === "free" ? "自由底盘" : "固定基座"}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => handleOpenSaved(m.id, "build")}>
                          拼装
                        </Button>
                        <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => handleOpenSaved(m.id, "simulate")}>
                          <Play className="size-3" /> 仿真
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2"
                          aria-label={`删除 ${m.name}`}
                          onClick={() => onSaveWorkspace(deleteSandboxMachineFromWorkspace(workspace, m.id))}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 3D Assembly Joint Load Envelope & OBB Interference Modal */}
      <Dialog open={sizingOpen} onOpenChange={setSizingOpen}>
        <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Zap className="size-4 text-primary" />
              三维装配工程校核 · 关节轴荷包络与空间干涉
            </DialogTitle>
            <DialogDescription>
              自动递归统计各主动轴的下级携载质量、全行程多姿态转动惯量包络 [J_min, J_max]、重力矩与断电抱闸需求，并执行 15 轴 OBB 空间干涉检测。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            {/* Summary KPI Strip */}
            <div className="cad-kpi-grid">
              <div className="cad-kpi-tile">
                <div className="text-[10.5px] text-muted-foreground">整机估算质量</div>
                <div className="mono mt-1 text-base font-semibold text-foreground">
                  {assemblyAnalysis.totalMassKg.toFixed(assemblyAnalysis.machinedNodePaths?.length ? 6 : 2)} <span className="text-xs font-normal text-muted-foreground">kg</span>
                </div>
              </div>
              <div className="cad-kpi-tile">
                <div className="text-[10.5px] text-muted-foreground">整机质心 (X, Y, Z)</div>
                <div className="mono mt-1 text-xs font-semibold text-foreground">
                  {assemblyAnalysis.comMm.map((v) => v.toFixed(assemblyAnalysis.machinedNodePaths?.length ? 3 : 0)).join(", ")} mm
                </div>
              </div>
              <div className="cad-kpi-tile">
                <div className="text-[10.5px] text-muted-foreground">主动可动关节</div>
                <div className="mono mt-1 text-base font-semibold text-foreground">
                  {assemblyAnalysis.joints.length} <span className="text-xs font-normal text-muted-foreground">轴</span>
                </div>
              </div>
              <div className="cad-kpi-tile">
                <div className="text-[10.5px] text-muted-foreground">包围盒重叠</div>
                <div
                  className={`mono mt-1 text-base font-semibold ${
                    assemblyAnalysis.interferences.length === 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {assemblyAnalysis.interferences.length} 组
                </div>
              </div>
            </div>

            {/* Interference Status Card */}
            {assemblyAnalysis.interferences.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5 text-emerald-200">
                <span className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
                  当前姿态下，参与检测的零件未发现有向包围盒重叠。
                </span>
                <span className="mono rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px]">
                  {session.assembly.nodes.length} 件已检
                </span>
              </div>
            ) : (
              <div className="space-y-2.5 rounded-xl border border-rose-500/45 bg-rose-500/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 font-semibold text-rose-200">
                    <AlertTriangle className="size-4 shrink-0 text-rose-400" />
                    检测到 {assemblyAnalysis.interferences.length} 组非相邻零件的包围盒重叠。空心或嵌套结构可能误报，请结合实际几何形状复核。
                  </p>
                  <span className="text-[11px] text-rose-200/80">点击卡片直达 3D 零件调整偏移</span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {assemblyAnalysis.interferences.map((it) => (
                    <button
                      key={`${it.nodeA}__${it.nodeB}`}
                      type="button"
                      onClick={() => {
                        setSelectedNodeId(it.nodeB);
                        setSizingOpen(false);
                      }}
                      className="flex items-center justify-between gap-2 rounded-lg border border-rose-400/35 bg-background/85 px-3 py-2 text-left transition-colors hover:border-rose-400 hover:bg-background"
                    >
                      <span className="truncate font-medium text-foreground">
                        {it.labelA} ↔ {it.labelB}
                      </span>
                      <span className="mono shrink-0 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-300">
                        包围盒重叠 {it.penetrationMm.toFixed(1)} mm
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Joint Envelope & Servo Sizing Table */}
            {assemblyAnalysis.joints.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border/80 bg-background/35 p-5 text-center text-muted-foreground">
                当前装配尚无主动可动关节（仅含固定结构件）。添加直线滑台、旋转关节或伺服电机后将自动计算轴荷包络。
              </div>
            ) : (
              <div className="max-h-80 overflow-x-auto overflow-y-auto rounded-xl border border-border/80 bg-background/45">
                <table className="w-full min-w-[640px] text-left">
                  <thead className="sticky top-0 border-b bg-card/95 text-[11px] text-muted-foreground backdrop-blur">
                    <tr>
                      <th className="p-2.5 font-semibold">主动关节 / 轴向</th>
                      <th className="p-2.5 font-semibold">下级携载质量</th>
                      <th className="p-2.5 font-semibold">折算惯量包络 (×10⁻⁴ kg·m²)</th>
                      <th className="p-2.5 font-semibold">重力负载 / 抱闸</th>
                      <th className="p-2.5 font-semibold">推荐伺服与减速比</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {assemblyAnalysis.joints.map((j) => {
                      const jMinE4 = j.minReflectedInertiaKgM2 * 1e4;
                      const jMaxE4 = j.maxReflectedInertiaKgM2 * 1e4;
                      const inertiaSpanText =
                        Math.abs(jMaxE4 - jMinE4) < 0.005
                          ? jMaxE4.toFixed(3)
                          : `${jMinE4.toFixed(3)} ~ ${jMaxE4.toFixed(3)}`;
                      const statusBadgeClass =
                        j.recommendation.status === "optimal"
                          ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                          : j.recommendation.status === "acceptable"
                            ? "border-sky-500/35 bg-sky-500/15 text-sky-300"
                            : "border-amber-500/40 bg-amber-500/15 text-amber-300";
                      const statusBadgeLabel =
                        j.recommendation.status === "optimal"
                          ? "匹配良好"
                          : j.recommendation.status === "acceptable"
                            ? "可用"
                            : "建议加大余量";
                      return (
                        <tr key={j.nodeId} className="transition-colors hover:bg-accent/25">
                          <td className="p-2.5">
                            <div className="font-semibold text-foreground">{j.label}</div>
                            <div className="mono mt-0.5 text-[10.5px] text-muted-foreground">
                              {j.jointType === "slide"
                                ? `直线轴 · 导程 ${j.screwLeadMmPerRev ?? 8} mm`
                                : `回转副 · [${j.range[0]}°, ${j.range[1]}°]`}
                            </div>
                          </td>
                          <td className="mono p-2.5 text-[11px]">
                            <span className="font-semibold text-foreground">{j.carriedMassKg.toFixed(assemblyAnalysis.machinedNodePaths?.length ? 6 : 2)} kg</span>
                            <span className="ml-1 text-[10px] text-muted-foreground">({j.carriedNodeIds.length}件)</span>
                          </td>
                          <td className="mono p-2.5 text-[11px]">
                            <div>{inertiaSpanText}</div>
                            {j.currentInertiaRatio !== null && (
                              <div className="mt-0.5 text-[10px] text-sky-300">当前 λ = {j.currentInertiaRatio.toFixed(2)}</div>
                            )}
                          </td>
                          <td className="p-2.5 text-[11px]">
                            <div className="mono font-medium">
                              {j.jointType === "slide"
                                ? `${j.maxGravityForceN.toFixed(1)} N`
                                : `${j.maxGravityTorqueNm.toFixed(3)} N·m`}
                            </div>
                            {j.requiresHoldingBrake ? (
                              <span className="mt-1 inline-block rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                                必配断电抱闸
                              </span>
                            ) : (
                              <span className="text-[10px] text-muted-foreground">常规无抱闸</span>
                            )}
                          </td>
                          <td className="p-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-emerald-300">{j.recommendation.modelLabel}</span>
                              <span className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium ${statusBadgeClass}`}>
                                {statusBadgeLabel}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[10.5px] text-muted-foreground">{j.recommendation.summary}</div>
                            {j.currentMotorNodeId && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="mt-1.5 h-6 px-2 text-[10px]"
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

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 pt-3">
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

      {bomOpen && (
        <SandboxBomDialog
          workspace={session.workspace}
          assembly={session.assembly}
          motorSelection={focusedPmsmBuild || focusedPmsmSim ? pmsmSelection : undefined}
          massKg={physicsModel.totalMassKg}
          costCny={livePhysics.totalCostCny}
          error={error}
          onClose={() => setBomOpen(false)}
          onLocate={(nodeId) => {
            setBomOpen(false);
            setStage("build");
            setRoverEditorOpen(true);
            setPmsmEditorOpen(true);
            setArmedItem(null);
            setPreferredParentId("");
            setSelectedNodeId(nodeId);
            setOutlinerOpen(true);
            setMobileTab("right");
            setCustomWidthInput("");
            setCustomMassInput("");
          }}
          onReplace={(nodeId, vendorPresetId) => mutateSelectedNode(nodeId, { vendorPresetId })}
          onPreview={onPreviewBom}
          onCreateDevice={() => onNavigate({ view: "resources", section: "author" })}
        />
      )}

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
                  undefined,
                  workspace.packages,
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
