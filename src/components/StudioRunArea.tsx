import { lazy, Suspense, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Cpu,
  Factory,
  FlaskConical,
  FolderInput,
  Layers,
  LayoutGrid,
  Play,
  Plus,
  ShieldCheck,
  Upload,
  Workflow,
} from "lucide-react";
import { Link } from "react-router";
import { getStudioExample, studioHref, type MotorAxisLocation, type StudioExampleKind, type StudioRoute, type StudioTarget, type StudioTargetOption } from "@contracts/studio-navigation";
import { parseImportCatalog, type ModelRef } from "@contracts/import-catalog";
import { compileAssemblyToMujoco } from "@contracts/mujoco-compiler";
import { parseWorkspace, type TwinWorkspace } from "@contracts/twin-simulation";
import type { FactoryLayout } from "@contracts/factory";
import type { LinearAssembly } from "@contracts/linear-assembly";
import { upsertMechanicalAssembly, type MechanicalAssembly, type MechanicalBundle } from "@contracts/mechanical-assembly";
import type { TwinSystemAssembly } from "@contracts/system-twin";
import { Button } from "@/components/ui/button";
import { describeModel, putModelBundle } from "@/lib/model-files";
import type { IncomingWorkbenchModel, WorkbenchImportOptions } from "@/lib/workbench-import";
import TwinSimulation from "./TwinSimulation";

const Physics = lazy(() => import("./ImportCenterPhysics"));
const Servo = lazy(() => import("./ServoAxisBench"));
const Follower = lazy(() => import("./So101Workbench"));
const Mill = lazy(() => import("./MiloWorkbench"));
const ExampleBench = lazy(() => import("./StudioExampleBench"));
const FactoryBench = lazy(() => import("./FactoryBench"));
const LinearAssemblyBench = lazy(() => import("./LinearAssemblyBench"));
const MechanicalAssemblyBench = lazy(() => import("./MechanicalAssemblyBench"));
const SystemTwinBench = lazy(() => import("./SystemTwinBench"));

type Props = {
  route: Extract<StudioRoute, { view: "workbench" }> | null;
  workspace: TwinWorkspace;
  generation: number;
  openedProject: number;
  bomRevision: number;
  servoChoice: { version: number; driveKey?: string; motorKey?: string };
  target?: StudioTarget;
  targets: StudioTargetOption[];
  incoming: IncomingWorkbenchModel | null;
  onChange: (next: TwinWorkspace) => void;
  onSaveAssembly: (assembly: LinearAssembly) => void;
  onSaveFactory: (layout: FactoryLayout, revised?: TwinWorkspace) => void;
  onSaveSystem: (system: TwinSystemAssembly, revised?: TwinWorkspace) => void;
  onOpenImport: () => void;
  onSaveMechanism: (assembly: MechanicalAssembly, revised?: TwinWorkspace) => void;
  onInstallBundle: (bundle: MechanicalBundle) => void;
  onNavigate: (route: StudioRoute, message?: string, replace?: boolean) => void;
  onApplyExample: (next: TwinWorkspace, target: StudioTarget, name: string, focus?: MotorAxisLocation, contour?: string) => void;
  onImportFile: (file: File, hint?: WorkbenchImportOptions["hint"]) => void;
  onImportText: (text: string, name: string, options?: WorkbenchImportOptions) => void;
};

type SolverDomain = "modelica" | "mujoco" | "factory";

const editorNames: Record<string, string> = {
  wiring: "24V 信号接线与 DI 滤波",
  servo: "伺服单轴阶跃",
  so101: "SO-101 机械臂与 BOM",
  milo: "Milo v1.5 数控切削",
};

const SOLVER_DOMAINS: readonly {
  id: SolverDomain;
  name: string;
  cover: string;
  compact: string;
  kernel: string;
  problemLead: string;
  formats: string;
  summary: string;
  icon: typeof Cpu;
  examples: readonly { id: string; tag: string; question: string; title: string; desc: string }[];
}[] = [
  {
    id: "modelica",
    name: "Modelica 机电闭环",
    cover: "studio/pmsm.webp",
    compact: "Modelica",
    kernel: "OpenModelica WASM",
    problemLead: "看定位响应、负载转矩与限位滤波",
    formats: "支持 .twin.json、LinuxCNC .ini / .hal 与示波器 CSV",
    summary: "连接伺服电机、丝杠和限位开关，观察进给位置与转矩变化，再用示波器记录对照仿真曲线。",
    icon: Cpu,
    examples: [
      {
        id: "closed-loop-feed-system",
        tag: "完整闭环与对标",
        question: "跨品牌换件与限位触发后，闭环定位曲线与实测差多少？",
        title: "跨品牌机电控限位闭环与实测对标",
        desc: "台达伺服 + THK 丝杠 + 常闭限位 + GL10 防抖滤波联合求解，支持示波器 CSV 对标。",
      },
      {
        id: "modelica-feed-axis",
        tag: "进给核",
        question: "换一根导程或滑台质量，推力与转速如何变化？",
        title: "丝杠直线进给轴",
        desc: "从 BOM 更换丝杠导程或负载工作台，定量分析进给速度、转矩响应与轴向推力。",
      },
      {
        id: "inovance-servo",
        tag: "位置环",
        question: "负载变重后，100 ms 时转到了哪里？",
        title: "汇川伺服单轴阶跃",
        desc: "SV660N 驱动器与 MS1 电机匹配验证，调节目标角位移与负载转子惯量比。",
      },
    ],
  },
  {
    id: "mujoco",
    name: "MuJoCo 多体物理",
    cover: "studio/arm.webp",
    compact: "MuJoCo",
    kernel: "MuJoCo WASM",
    problemLead: "看末端轨迹、接触抓取与三维机构联动",
    formats: "支持 MJCF .xml、.urdf、.zip 机器人包及 .stl / .glb 网格",
    summary: "导入机器人模型或从零装配机构，逐个查看关节和安装位置，再运行仿真，观察运动轨迹与接触。",
    icon: Box,
    examples: [
      {
        id: "ur5e-pick-place",
        tag: "组合工位",
        question: "机械臂与夹爪协同取放时，工件接触是否稳定？",
        title: "UR5e + Robotiq 组合取放工位",
        desc: "从外部物理模型与夹爪构建独立多体工位，运行接触抓取与关节空间轨迹仿真。",
      },
      {
        id: "ur5e",
        tag: "工业机械臂",
        question: "从 home 姿态转动关节，工具法兰划出怎样的空间轨迹？",
        title: "UR5e 六轴工业机械臂",
        desc: "完整 MuJoCo XML + 网格资产物理加载与多自由度动力学交互运行。",
      },
      {
        id: "composable-milo-mill",
        tag: "三维可动 · 爆炸图",
        question: "23 个标准化基本件如何联动与爆炸拆解？",
        title: "基本件拼装三轴立式铣床",
        desc: "标准化基本件与耦合滚珠丝杠，支持实时多轴联动、爆炸拆解与拓扑校验。",
      },
    ],
  },
  {
    id: "factory",
    name: "产线节拍与加工单元",
    cover: "studio/mill.webp",
    compact: "产线加工",
    kernel: "离散事件与三轴轮廓插补",
    problemLead: "看整批完工节拍与三轴加工轮廓误差",
    formats: "支持产线布局 JSON、电机轴配置与 .nc / G 代码加工程序",
    summary: "布置机床和搬运设备，安排上下料工序，回放每一批工件的加工过程，核对刀尖轨迹与轮廓误差。",
    icon: Factory,
    examples: [
      {
        id: "cnc-factory",
        tag: "双产线 · CNC",
        question: "更换单机轴电机或排程，整批完工与圆槽误差怎么变？",
        title: "数控加工工厂（双产线）",
        desc: "回放双产线上下料与物流节拍，或进入 CNC-A 选配电机、运行三轴轮廓切削对比。",
      },
      {
        id: "milo-v1-5",
        tag: "G代码切削",
        question: "圆槽加工过程中，刀尖跟随与毛坯切深是否吻合？",
        title: "Milo v1.5 三轴铣削圆槽",
        desc: "核对三轴 DIY 开源铣床 BOM，并对比 G 代码刀尖轨迹与铝坯三维切深移除过程。",
      },
    ],
  },
];

function domainForTarget(target?: StudioTarget): SolverDomain {
  if (!target) return "modelica";
  if (target === "factory-new" || target.startsWith("factory:") || target === "milo") return "factory";
  if (
    target === "incoming" ||
    target === "so101" ||
    target === "mechanism-new" ||
    target.startsWith("model:") ||
    target.startsWith("mechanism:")
  ) {
    return "mujoco";
  }
  return "modelica";
}

function domainForExampleKind(kind: StudioExampleKind): SolverDomain | undefined {
  if (kind === "motion-replay") return undefined;
  if (kind === "factory" || kind === "milo") return "factory";
  if (kind === "physics" || kind === "so101" || kind === "mechanism") return "mujoco";
  return "modelica";
}

function domainBadgeLabel(domain: SolverDomain): string {
  switch (domain) {
    case "modelica": return "Modelica 机电闭环核";
    case "mujoco": return "MuJoCo 多体物理核";
    case "factory": return "产线与加工单元核";
  }
}

function draftTargetLabel(target: StudioTarget): string {
  switch (target) {
    case "system-new": return "新建机电控闭环系统";
    case "assembly-new": return "新建直驱丝杠伺服轴";
    case "mechanism-new": return "新建三维可动机械装配";
    case "factory-new": return "新建工厂与生产线";
    default: return "新建对象";
  }
}

export default function StudioRunArea({
  route,
  workspace,
  generation,
  openedProject,
  bomRevision,
  servoChoice,
  target,
  targets,
  incoming,
  onChange,
  onSaveAssembly,
  onSaveFactory,
  onSaveSystem,
  onOpenImport,
  onSaveMechanism,
  onInstallBundle,
  onNavigate,
  onApplyExample,
  onImportFile,
  onImportText,
}: Props) {
  const isExample = route?.exampleId !== undefined;
  const example = getStudioExample(route?.exampleId);
  const model = target?.startsWith("model:") ? workspace.catalog?.models.find(item => `model:${item.id}` === target) : undefined;
  const assembly = target?.startsWith("assembly:") ? workspace.assemblies?.find(item => `assembly:${item.id}` === target) : undefined;
  const mechanism = target?.startsWith("mechanism:") ? workspace.mechanisms?.find(item => `mechanism:${item.id}` === target) : undefined;
  const factory = target?.startsWith("factory:") ? workspace.factories?.find(item => `factory:${item.id}` === target) : undefined;
  const system = target?.startsWith("system:") ? workspace.systems?.find(item => `system:${item.id}` === target) : undefined;
  const creatingAssembly = target === "assembly-new" || target === "mechanism-new" || target === "factory-new" || target === "system-new";
  const missing = isExample && !example ? "没有找到这个算例。"
    : route?.unavailableTarget !== undefined || (target?.startsWith("model:") && !model) || (target?.startsWith("assembly:") && !assembly) || (target?.startsWith("mechanism:") && !mechanism) || (target?.startsWith("factory:") && !factory) || (target?.startsWith("system:") && !system) ? "当前工程中没有这个对象。"
    : target === "incoming" && !incoming ? "本次预览的模型文件已关闭，请重新选择文件。"
    : undefined;

  const [wiringRevision, setWiringRevision] = useState(0);
  const routeSignature = route ? `${route.view}:${route.exampleId ?? ""}:${route.target ?? ""}:${target ?? ""}` : "inactive";
  const [domainChoice, setDomainChoice] = useState<{ key: string; domain: SolverDomain } | null>(null);

  const options = useMemo(() => {
    const list = targets.filter(item => !["mechanism-new", "assembly-new", "factory-new", "system-new"].includes(item.id));
    if (target && !missing && !creatingAssembly && !list.some(item => item.id === target)) {
      if (target === "incoming") list.push({ id: target, name: "待安装的物理模型" });
      else if (target in editorNames) list.push({ id: target, name: editorNames[target] });
    }
    return list;
  }, [targets, target, missing, creatingAssembly]);

  const domainOptions = useMemo<Record<SolverDomain, StudioTargetOption[]>>(() => {
    const grouped: Record<SolverDomain, StudioTargetOption[]> = { modelica: [], mujoco: [], factory: [] };
    for (const item of options) grouped[domainForTarget(item.id)].push(item);
    return grouped;
  }, [options]);

  const targetDomain = domainForTarget(target);
  const activeOverride = domainChoice?.key === routeSignature ? domainChoice.domain : null;
  const exampleDomain = example && domainForExampleKind(example.kind);
  const activeDomain = exampleDomain ?? activeOverride ?? (target ? targetDomain : "modelica");
  const showLaunchpad = !isExample && !missing && (!target || (activeOverride !== null && activeOverride !== targetDomain));
  const domainItems = domainOptions[activeDomain];
  const domainMeta = SOLVER_DOMAINS.find((d) => d.id === activeDomain) ?? SOLVER_DOMAINS[0]!;
  const currentObjectName = creatingAssembly && target
    ? draftTargetLabel(target)
    : options.find((item) => item.id === target)?.name ?? "工作台对象";

  function handleSelectDomain(nextDomain: SolverDomain) {
    const firstExisting = domainOptions[nextDomain][0];
    if (firstExisting) {
      setDomainChoice(null);
      if (firstExisting.id !== target) {
        onNavigate({ view: "workbench", target: firstExisting.id });
      }
      return;
    }
    setDomainChoice({ key: routeSignature, domain: nextDomain });
  }

  return (
    <section hidden={!route} aria-label="装配与仿真工作区" className="min-w-0 space-y-3.5">
      {/* Isolated Example Trial Context Bar */}
      {route && isExample && (
        <header className="surface space-y-2.5 border-amber-400/30 bg-card/95 p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" className="h-8 gap-1 px-2.5 text-xs" asChild>
                <Link to={studioHref({ view: "examples" })}><ArrowLeft className="size-3.5" />标准算例库</Link>
              </Button>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-400/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                <FlaskConical className="size-3" />
                独立算例试跑
              </span>
              {example && (
                <span className="rounded border border-primary/25 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                  {exampleDomain ? domainBadgeLabel(exampleDomain) + " · " : ""}{example.category}
                </span>
              )}
            </div>
            {options.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => onNavigate({ view: "workbench", target: options[0]!.id })}
              >
                <Workflow className="size-3.5 text-primary" />
                切回当前工程（{options.length} 个对象）
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border/70 pt-2.5">
            <h1 className="display-title break-words text-xl font-semibold sm:text-2xl">{example?.name ?? "算例预览"}</h1>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="size-3.5 shrink-0 text-amber-300" />
              <span>
                写入范围：试跑改动仅保留在当前临时会话，点击「加入当前工程」前不会改动你的本机工程
                {options.length > 0 ? `（当前含 ${options.length} 个对象）` : ""}。
              </span>
            </p>
          </div>
        </header>
      )}

      {/* Workspace Object Context Bar & 3-Solver Rail */}
      {route && !isExample && (
        <div className={showLaunchpad ? "space-y-2.5 pt-1 sm:pt-2" : "surface space-y-2.5 p-3"}>
          {/* Active Object Context Header (when an active object is open) */}
          {!missing && !showLaunchpad && target && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                  <domainMeta.icon className="size-3.5 shrink-0" />
                  {domainBadgeLabel(activeDomain)}
                </span>
                <h1 className="truncate text-sm font-semibold text-foreground sm:text-base" title={currentObjectName}>
                  {currentObjectName}
                </h1>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                  当前工程 · 直接保存
                </span>
              </div>
              {options.length > 1 && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="hidden sm:inline">跨引擎快切</span>
                  <select
                    aria-label="切换工程内其他对象"
                    className="h-7 max-w-[14rem] rounded-md border bg-background px-2 text-xs text-foreground"
                    value={creatingAssembly ? "" : target}
                    onChange={(event) => {
                      const nextId = event.target.value as StudioTarget;
                      if (nextId) {
                        setDomainChoice(null);
                        onNavigate({ view: "workbench", target: nextId });
                      }
                    }}
                  >
                    {creatingAssembly && <option value="">当前正在新建…</option>}
                    {SOLVER_DOMAINS.map((engine) => {
                      const list = domainOptions[engine.id];
                      if (!list.length) return null;
                      return (
                        <optgroup key={engine.id} label={engine.name}>
                          {list.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </select>
                </label>
              )}
            </div>
          )}

          {/* Show full 3-card descriptive switcher on launchpad; compact single-row rail when object is active */}
          {!showLaunchpad && target ? (
            <div role="tablist" aria-label="三大求解引擎切换" className="flex flex-wrap items-center gap-1 rounded-md border bg-background/60 p-0.5">
              {SOLVER_DOMAINS.map((engine) => {
                const Icon = engine.icon;
                const selected = activeDomain === engine.id;
                const count = domainOptions[engine.id].length;
                return (
                  <button
                    key={engine.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => handleSelectDomain(engine.id)}
                    className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span className="sm:hidden">{engine.compact}</span>
                    <span className="hidden sm:inline">{engine.name}</span>
                    {count > 0 && (
                      <span className={`mono rounded px-1 text-[10px] ${selected ? "bg-background/20" : "bg-muted"}`}>
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div role="tablist" aria-label="三大求解引擎切换" className="grid grid-cols-3 gap-2 sm:gap-3">
              {SOLVER_DOMAINS.map((engine) => {
                const Icon = engine.icon;
                const selected = activeDomain === engine.id;
                const count = domainOptions[engine.id].length;
                return (
                  <button
                    key={engine.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => handleSelectDomain(engine.id)}
                    aria-label={engine.name}
                    className={`flex min-w-0 flex-col items-start justify-between gap-1 rounded-xl border p-3 text-left transition-colors sm:p-4 ${
                      selected
                        ? "border-primary/60 bg-primary/10 text-primary shadow-sm"
                        : "bg-card text-muted-foreground hover:border-border hover:bg-accent/50 hover:text-foreground"
                    }`}
                  >
                    <div className="flex w-full items-center gap-2">
                      <Icon className="size-4 shrink-0 sm:size-5" strokeWidth={1.7} />
                      <span className="truncate text-xs font-semibold sm:hidden">{engine.compact}</span>
                      <span className="hidden truncate text-sm font-semibold sm:block">{engine.name}</span>
                      {count > 0 && (
                        <span className="mono ml-auto rounded bg-background/70 px-1.5 py-0.5 text-[11px]">{count}</span>
                      )}
                    </div>
                    <span className="hidden line-clamp-1 text-[11px] text-muted-foreground md:block">
                      {engine.problemLead}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Domain-Scoped Object Bar (shown when an active object or creation draft is open in this solver) */}
          {!missing && !showLaunchpad && target && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {!creatingAssembly && domainItems.length > 0 && (
                  domainItems.length <= 4 ? (
                    <div role="group" aria-label="切换当前引擎对象" className="flex flex-wrap items-center gap-1 rounded-md border bg-background/60 p-0.5">
                      {domainItems.map(item => (
                        <Button
                          key={item.id}
                          size="sm"
                          type="button"
                          variant={item.id === target ? "secondary" : "ghost"}
                          className="h-7 max-w-52 truncate px-2.5 text-xs"
                          onClick={() => {
                            setDomainChoice(null);
                            onNavigate({ view: "workbench", target: item.id });
                          }}
                        >
                          {item.name}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <label className="flex max-w-full items-center gap-2 text-xs text-muted-foreground">
                      <span>当前工程对象</span>
                      <select aria-label="当前工程对象" className="h-8 max-w-64 rounded-md border bg-background px-2 text-xs text-foreground"
                        value={target} onChange={event => {
                          const choice = domainItems.find(item => item.id === event.target.value);
                          if (choice) {
                            setDomainChoice(null);
                            onNavigate({ view: "workbench", target: choice.id });
                          }
                        }}>
                        {domainItems.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                      </select>
                    </label>
                  )
                )}
                {creatingAssembly && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded bg-primary/15 px-2 py-0.5 font-medium text-primary">
                      正在新建：{draftTargetLabel(target)}
                    </span>
                    {domainItems.length > 0 && (
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => {
                        setDomainChoice(null);
                        onNavigate({ view: "workbench", target: domainItems[0]!.id });
                      }}>
                        <ArrowLeft className="size-3" />返回已有对象
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* Solver-Specific Create & Import Controls */}
              <div className="flex flex-wrap items-center gap-1.5">
                {activeDomain === "modelica" && (
                  <>
                    <Button size="sm" variant={target === "system-new" ? "secondary" : "outline"} className="h-7 px-2.5 text-xs"
                      onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench", target: "system-new" }); }}>
                      <Plus className="size-3.5" />新建闭环系统
                    </Button>
                    <Button size="sm" variant={target === "assembly-new" ? "secondary" : "outline"} className="h-7 px-2.5 text-xs"
                      onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench", target: "assembly-new" }); }}>
                      <Plus className="size-3.5" />新建丝杠进给轴
                    </Button>
                  </>
                )}
                {activeDomain === "mujoco" && (
                  <>
                    <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={onOpenImport}>
                      <Upload className="size-3.5" />导入 XML / URDF / ZIP
                    </Button>
                    <Button size="sm" variant={target === "mechanism-new" ? "secondary" : "outline"} className="h-7 px-2.5 text-xs"
                      onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench", target: "mechanism-new" }); }}>
                      <Plus className="size-3.5" />新建三维机构
                    </Button>
                  </>
                )}
                {activeDomain === "factory" && (
                  <>
                    <Button size="sm" variant={target === "factory-new" ? "secondary" : "outline"} className="h-7 px-2.5 text-xs"
                      onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench", target: "factory-new" }); }}>
                      <Plus className="size-3.5" />新建产线布局
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={onOpenImport}>
                      <Upload className="size-3.5" />导入产线 / G 代码
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Missing Target State */}
      {route && missing && (
        <div className="surface space-y-3 p-5">
          <h2 className="text-base font-semibold">未能打开目标工程对象</h2>
          <p className="text-xs text-muted-foreground">{missing}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench" }); }}>返回求解工作台启动台</Button>
            <Button size="sm" variant="outline" asChild><Link to={studioHref({ view: "resources" })}><FolderInput />打开器件与模型库</Link></Button>
            <Button size="sm" variant="ghost" asChild><Link to={studioHref({ view: "examples" })}><LayoutGrid />浏览标准算例库</Link></Button>
          </div>
        </div>
      )}

      {/* Solver-Specific Engine Launchpad */}
      {route && showLaunchpad && (
        <div className="space-y-6">
          <div className="surface relative isolate overflow-hidden rounded-2xl p-5 pt-[38vw] md:p-8 lg:p-10">
            <img src={import.meta.env.BASE_URL + domainMeta.cover} alt=""
              className={`absolute right-0 top-0 -z-10 h-[44vw] w-full object-cover [mask-image:linear-gradient(black_50%,transparent)] md:h-full ${
                activeDomain === "mujoco"
                  ? "object-right-top md:w-auto md:max-w-[60%] md:object-right md:[mask-image:linear-gradient(90deg,transparent,black_48%)]"
                  : "md:w-[56%] md:[mask-image:linear-gradient(90deg,transparent,black_55%)]"
              }`} />
            <div className="space-y-2.5 md:w-[56%] md:max-w-xl">
              <div className="flex flex-wrap items-center gap-2">
                <p className="mono inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider text-primary">
                  <domainMeta.icon className="size-4" />
                  {domainMeta.kernel}
                </p>
                <span className="rounded-full border border-border/80 bg-background/60 px-2.5 py-0.5 text-[11px] text-muted-foreground">
                  {domainMeta.problemLead}
                </span>
              </div>
              <h1 className="display-title text-2xl font-semibold tracking-tight sm:text-3xl">{domainMeta.name}</h1>
              <p className="text-balance text-sm leading-6 text-foreground/80">{domainMeta.summary}</p>
              <p className="mono text-[11px] leading-5 text-muted-foreground">{domainMeta.formats}</p>
            </div>
            <div className="mt-5 flex flex-wrap gap-2 md:max-w-[62%] [&_[data-slot=button]]:h-10 [&_[data-slot=button]]:text-[13px] max-sm:[&_[data-slot=button]]:grow">
              {activeDomain === "modelica" && (
                <>
                  <Button size="sm" onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench", target: "system-new" }); }}>
                    <Plus />新建闭环系统
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench", target: "assembly-new" }); }}>
                    <Workflow />新建丝杠进给轴
                  </Button>
                </>
              )}
              {activeDomain === "mujoco" && (
                <>
                  <Button size="sm" onClick={onOpenImport}>
                    <Upload />导入 MuJoCo XML / URDF / ZIP
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench", target: "mechanism-new" }); }}>
                    <Layers />新建三维机构装配
                  </Button>
                </>
              )}
              {activeDomain === "factory" && (
                <>
                  <Button size="sm" onClick={() => { setDomainChoice(null); onNavigate({ view: "workbench", target: "factory-new" }); }}>
                    <Plus />新建产线与单元布局
                  </Button>
                  <Button size="sm" variant="outline" onClick={onOpenImport}>
                    <Upload />导入产线或 G 代码
                  </Button>
                </>
              )}
              <Button size="sm" variant="ghost" asChild>
                <Link to={studioHref({ view: "resources" })}><FolderInput />前往器件与模型库</Link>
              </Button>
            </div>
          </div>

          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold sm:text-lg">从具体工程问题开始试跑</h2>
                <p className="text-xs text-muted-foreground">独立沙盒运行，确认结果后再按需加入当前工程</p>
              </div>
              <Link to={studioHref({ view: "examples" })} className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-primary">
                查看全部标准算例 <ArrowRight className="size-4" />
              </Link>
            </div>
            <div className={`grid gap-4 ${domainMeta.examples.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"}`}>
              {domainMeta.examples.map((ex) => (
                <Link
                  key={ex.id}
                  to={studioHref({ view: "workbench", exampleId: ex.id })}
                  className="surface-interactive group flex flex-col justify-between gap-4 rounded-xl p-5 lg:p-6"
                >
                  <div className="space-y-2">
                    <span className="inline-block rounded bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                      {ex.tag}
                    </span>
                    <p className="text-sm font-semibold leading-5 text-foreground group-hover:text-primary transition-colors">
                      {ex.question}
                    </p>
                    <h3 className="text-xs font-medium text-foreground/80">{ex.title}</h3>
                    <p className="text-xs leading-5 text-muted-foreground">{ex.desc}</p>
                  </div>
                  <span className="inline-flex items-center gap-2 border-t pt-3 text-xs font-medium group-hover:text-primary">
                    <Play className="size-3.5" />独立试跑算例 <ArrowRight className="ml-auto size-4 text-muted-foreground group-hover:text-primary" />
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Active Bench Canvas */}
      {route && !missing && !showLaunchpad && (
        <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">正在加载求解台…</p>}>
          {example && example.kind !== "physics" && <ExampleBench key={example.id} example={example} workspace={workspace}
            initialStructureId={route.exampleId !== undefined ? route.structure : undefined}
            initialContourId={route.exampleId !== undefined ? route.contour : undefined}
            initialMotorResourceId={route.exampleId !== undefined ? route.motorAxis : undefined} initialMotorAxisId={route.exampleId !== undefined ? route.axis : undefined}
            onApply={(next, destination, focus, contour) => {
              onApplyExample(next, destination, example.name, focus, contour);
              if (destination === "wiring") setWiringRevision(revision => revision + 1);
            }} />}
          {(example?.kind === "physics" || model || (target === "incoming" && incoming)) && <Physics
            key={example ? `example:${example.id}` : `${generation}-${model?.id ?? incoming?.token}`} workspace={workspace} onChange={onChange}
            exampleId={example?.id ?? null} requested={model ?? null} incoming={target === "incoming" ? incoming ?? undefined : undefined}
            onClose={() => onNavigate(example ? { view: "examples" } : { view: "resources", section: "physics" })}
            onInstalled={ref => onNavigate({ view: "workbench", target: `model:${ref.id}` }, `已将“${ref.name}”加入当前工程。`, target === "incoming")} />}
          {target === "servo" && <Servo key={`${generation}-${servoChoice.version}`} workspace={workspace} onChange={onChange} preferred={servoChoice} />}
          {target === "so101" && <Follower key={`${generation}-${bomRevision}`} workspace={workspace} onChange={onChange} onImportFile={onImportFile} onImportText={onImportText} />}
          {target === "milo" && <Mill key={`${generation}-${bomRevision}`} workspace={workspace} onChange={onChange} onImportFile={onImportFile} onImportText={onImportText} />}
          {(target === "assembly-new" || assembly) && <LinearAssemblyBench key={openedProject}
            workspace={workspace} assembly={assembly} onSave={onSaveAssembly} initialPackageKey={route.target === "assembly-new" ? route.part : undefined} />}
          {(target === "factory-new" || factory) && <FactoryBench key={JSON.stringify([openedProject, route.target?.startsWith("factory:") ? route.motorAxis : null,
            route.target?.startsWith("factory:") ? route.axis : null, route.target?.startsWith("factory:") ? route.motorKey : null,
            route.target?.startsWith("factory:") ? route.contour : null])} workspace={workspace} layout={factory} onSave={onSaveFactory} onUpdateLibrary={onChange}
            initialContourId={route.target?.startsWith("factory:") ? route.contour : undefined}
            initialMotorResourceId={route.target?.startsWith("factory:") ? route.motorAxis : undefined}
            initialMotorAxisId={route.target?.startsWith("factory:") ? route.axis : undefined}
            initialMotorKey={route.target?.startsWith("factory:") ? route.motorKey : undefined}
            onImport={onOpenImport} initialPackageKey={route.target === "factory-new" ? route.part : undefined} />}
          {(target === "mechanism-new" || mechanism) && <MechanicalAssemblyBench key={openedProject} workspace={workspace} assembly={mechanism}
            initialPackageKey={route.target === "mechanism-new" ? route.part : undefined} onSave={onSaveMechanism} onInstallBundle={onInstallBundle}
            onSendToMujoco={async (mech) => {
              const baseWs = upsertMechanicalAssembly(parseWorkspace(workspace), mech);
              const compiled = compileAssemblyToMujoco(baseWs, mech);
              const baseRef = await describeModel(compiled.bundle);
              const ref: ModelRef = { ...baseRef, run: compiled.recommendedRun };
              await putModelBundle(ref, compiled.bundle);
              const existingCatalog = baseWs.catalog ?? { models: [], materials: [] };
              const nextWs: TwinWorkspace = {
                ...baseWs,
                catalog: parseImportCatalog(
                  { models: [...existingCatalog.models.filter((m) => m.id !== ref.id), ref], materials: existingCatalog.materials },
                  baseWs.packages,
                ),
              };
              onChange(nextWs);
              onNavigate(
                { view: "workbench", target: `model:${ref.id}` },
                `已将「${mech.name}」编译为 MuJoCo 多体物理模型并切换至仿真工作台。`,
              );
            }} />}
          {(target === "system-new" || system) && <SystemTwinBench key={`${openedProject}-${system?.id ?? "new"}`} workspace={workspace} system={system}
            onSave={onSaveSystem} />}
        </Suspense>
      )}
      <div hidden={target !== "wiring" || showLaunchpad}>
        <TwinSimulation key={`${generation}-${wiringRevision}`} workspace={workspace} onChange={onChange} />
      </div>
    </section>
  );
}
