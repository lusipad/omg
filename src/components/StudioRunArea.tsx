import { lazy, Suspense, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Box, Cpu, Factory, FolderInput, Layers, LayoutGrid, Play, Plus, Upload, Workflow } from "lucide-react";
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
  formats: string;
  summary: string;
  icon: typeof Cpu;
  examples: readonly { id: string; tag: string; title: string; desc: string }[];
}[] = [
  {
    id: "modelica",
    name: "Modelica 机电闭环",
    cover: "studio/pmsm.webp",
    compact: "Modelica",
    kernel: "OpenModelica WASM",
    formats: "支持 .twin.json、LinuxCNC .ini / .hal 与示波器 CSV",
    summary: "连接伺服电机、丝杠和限位开关，观察进给位置与转矩变化，再用示波器记录对照仿真曲线。",
    icon: Cpu,
    examples: [
      {
        id: "closed-loop-feed-system",
        tag: "完整闭环与对标",
        title: "跨品牌机电控限位闭环与实测对标",
        desc: "台达伺服 + THK 丝杠 + 常闭限位 + GL10 防抖滤波联合求解，实时联动三维丝杠并支持示波器 CSV 对标。",
      },
      {
        id: "modelica-feed-axis",
        tag: "进给核",
        title: "丝杠直线进给轴",
        desc: "从 BOM 更换丝杠导程或负载工作台，定量分析进给速度、转矩响应与轴向推力。",
      },
      {
        id: "inovance-servo",
        tag: "位置环",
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
    formats: "支持 MJCF .xml、.urdf、.zip 机器人包及 .stl / .glb 网格",
    summary: "导入机器人模型或从零装配机构，逐个查看关节和安装位置，再运行仿真，观察运动轨迹与接触。",
    icon: Box,
    examples: [
      {
        id: "ur5e-pick-place",
        tag: "组合工位",
        title: "UR5e + Robotiq 组合取放工位",
        desc: "从外部物理模型与夹爪构建独立多体工位，运行接触抓取与关节空间轨迹仿真。",
      },
      {
        id: "ur5e",
        tag: "工业机械臂",
        title: "UR5e 六轴工业机械臂",
        desc: "完整 MuJoCo XML + 网格资产物理加载与多自由度动力学交互运行。",
      },
      {
        id: "composable-milo-mill",
        tag: "三维可动 · 爆炸图",
        title: "基本件拼装三轴立式铣床",
        desc: "23 个标准化基本件与耦合滚珠丝杠，支持实时多轴联动、爆炸拆解与拓扑校验。",
      },
    ],
  },
  {
    id: "factory",
    name: "产线节拍与加工单元",
    cover: "studio/mill.webp",
    compact: "产线加工",
    kernel: "离散事件与三轴轮廓插补",
    formats: "支持产线布局 JSON、电机轴配置与 .nc / G 代码加工程序",
    summary: "布置机床和搬运设备，安排上下料工序，回放每一批工件的加工过程，核对刀尖轨迹与轮廓误差。",
    icon: Factory,
    examples: [
      {
        id: "cnc-factory",
        tag: "双产线 · CNC",
        title: "数控加工工厂（双产线）",
        desc: "回放双产线上下料与物流节拍，或进入 CNC-A 选配电机、运行三轴轮廓切削对比。",
      },
      {
        id: "milo-v1-5",
        tag: "G代码切削",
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
      {/* Example Preview Header OR 3-Solver IDE Rail */}
      {route && isExample && (
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <Button size="sm" variant="outline" className="h-8 gap-1 px-2.5 text-xs" asChild>
              <Link to={studioHref({ view: "examples" })}><ArrowLeft className="size-3.5" />返回标准算例库</Link>
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="display-title break-words text-xl font-semibold sm:text-2xl">{example?.name ?? "算例预览"}</h1>
                {example && (
                  <span className="rounded border border-primary/25 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                    {exampleDomain ? domainBadgeLabel(exampleDomain) + " · " : ""}{example.category}
                  </span>
                )}
              </div>
            </div>
          </div>
        </header>
      )}

      {route && !isExample && (
        <div className={showLaunchpad ? "pt-1 sm:pt-3" : "surface space-y-2.5 p-2.5 sm:p-3"}>
          {/* Show full 3-card descriptive switcher only on launchpad; use compact single-row rail when object is active */}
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
                    <span>{engine.name}</span>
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
            <div role="tablist" aria-label="三大求解引擎切换" className="grid grid-cols-3 gap-1.5 sm:gap-3">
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
                    className={`flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border px-1 py-3 text-center transition-colors sm:flex-row sm:gap-2 md:p-4 lg:justify-start lg:gap-3 lg:px-5 ${
                      selected
                        ? "border-primary/55 bg-primary/10 text-primary"
                        : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-5 shrink-0" strokeWidth={1.7} />
                    <span className="text-xs font-semibold sm:hidden">{engine.compact}</span>
                    <span className="hidden font-semibold sm:block">{engine.name}</span>
                    {count > 0 && <span className="mono rounded bg-background/60 px-1.5 text-xs lg:ml-auto">{count}</span>}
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
                      正在新建：{target === "system-new" ? "机电控闭环系统" : target === "assembly-new" ? "直驱丝杠伺服轴" : target === "mechanism-new" ? "三维可动机械装配" : "工厂与生产线"}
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
        <div className="space-y-6 sm:space-y-8">
          <div className="surface relative isolate overflow-hidden rounded-2xl p-5 pt-[41vw] md:p-8 lg:p-11">
            <img src={import.meta.env.BASE_URL + domainMeta.cover} alt=""
              className={`absolute right-0 top-0 -z-10 h-[47vw] w-full object-cover [mask-image:linear-gradient(black_50%,transparent)] md:h-full ${
                activeDomain === "mujoco"
                  ? "object-right-top md:w-auto md:max-w-[62%] md:object-right md:[mask-image:linear-gradient(90deg,transparent,black_48%)]"
                  : "md:w-[58%] md:[mask-image:linear-gradient(90deg,transparent,black_55%)]"
              }`} />
            <div className="space-y-3 md:w-[55%] md:max-w-xl">
              <p className="mono flex items-center gap-2 text-xs font-semibold tracking-wider text-primary"><domainMeta.icon className="size-4" />{domainMeta.kernel}</p>
              <h1 className="display-title text-2xl font-semibold tracking-tight sm:text-3xl lg:text-4xl">{domainMeta.name}</h1>
              <p className="text-balance text-sm leading-6 text-foreground/80 sm:text-[15px] sm:leading-7">{domainMeta.summary}</p>
              <p className="text-xs leading-5 text-muted-foreground">{domainMeta.formats}</p>
            </div>
            <div className="mt-6 flex flex-wrap gap-2 md:max-w-[60%] [&_[data-slot=button]]:h-10 [&_[data-slot=button]]:text-[13px] max-sm:[&_[data-slot=button]]:grow">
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
              <h2 className="text-lg font-semibold">试跑标准算例</h2>
              <Link to={studioHref({ view: "examples" })} className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-primary">查看全部标准算例 <ArrowRight className="size-4" /></Link>
            </div>
            <div className={`grid gap-4 ${domainMeta.examples.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"}`}>
              {domainMeta.examples.map((ex) => (
                <Link
                  key={ex.id}
                  to={studioHref({ view: "workbench", exampleId: ex.id })}
                  className="surface group flex flex-col justify-between gap-5 rounded-xl p-5 transition-colors hover:border-primary/50 hover:bg-accent/60 lg:p-6"
                >
                  <div className="space-y-2">
                    <span className="text-xs font-medium text-primary">{ex.tag}</span>
                    <h3 className="text-base font-semibold">{ex.title}</h3>
                    <p className="text-[13px] leading-6 text-muted-foreground">{ex.desc}</p>
                  </div>
                  <span className="inline-flex items-center gap-2 text-[13px] font-medium group-hover:text-primary">
                    <Play className="size-3.5" />打开算例 <ArrowRight className="ml-auto size-4 text-muted-foreground group-hover:text-primary" />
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
