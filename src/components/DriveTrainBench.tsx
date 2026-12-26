import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ExternalLink, Pencil, Plus, Save } from "lucide-react";
import { CONTOUR_AXES } from "@contracts/cnc-contour";
import { CNC_SLOTS, resolveControl, resolveFixture, resolveFrame, type CncComponents, type CncSlot } from "@contracts/cnc-hardware";
import { getDeviceParts, type DevicePart } from "@contracts/device-composition";
import { buildDriveMotor, DRIVE_MOTOR_FIT, isBuiltMotor } from "@contracts/drive-motor";
import { axisComponents, buildFeedAxis, buildThreeAxisCnc, draftCncParts, feedAxisParts, isBuiltAxis, isFeedAxis, openDriveCnc, requireBuiltCnc, resolveFeedAxis, type AxisChoices, type AxisComponents } from "@contracts/drive-train";
import { componentNames, workshopKind, type WorkshopKind } from "@contracts/machine-parts";
import { deviceIdentity } from "@/lib/device-composition-view";
import type { FactoryLayout } from "@contracts/factory";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { payloadMassKg, resolveServoMotor } from "@contracts/motor-assembly";
import { packageKey, type DevicePackage, type MotorAxisPort } from "@contracts/twin-device";
import { installDeviceDependencies, type TwinWorkspace } from "@contracts/twin-simulation";
import { resolvePmsmFeedAxis, type PmsmPartSelection } from "@/lib/pmsm-feed-journey";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import DriveBom from "./DriveBom";
import DriveTrial from "./DriveTrial";
import PartAssembly from "./PartAssembly";
import CncMachineDiagram from "./CncMachineDiagram";
import MachineConditions from "./MachineConditions";
import MachinedLibrary from "./MachinedLibrary";

type Props = {
  project: TwinWorkspace;
  draft?: { workspace: TwinWorkspace; assembly: MechanicalAssembly };
  kit?: PmsmPartSelection;
  fromZero?: boolean;
  onSave: (next: TwinWorkspace) => void;
  onBack: () => void;
  onOpenCnc: (layoutId: string) => void;
  onFitRover?: (partKey: string) => void;
  onPreview: (csv: string, name: string, packages: DevicePackage[]) => void;
};
type Step = "motor" | "axis" | "cnc";
type Preview = { workspace: TwinWorkspace; rootKey: string; axisPort?: MotorAxisPort }
  & Partial<Pick<ReturnType<typeof openDriveCnc>, "layout" | "choices" | "components" | "hardware" | "contour" | "movingMassKg" | "machining">>;
type Incomplete = { issue: string; pending?: boolean; draft?: { workspace: TwinWorkspace; parts: DevicePart[] } };
type MachinePosition = CncSlot | keyof AxisChoices;
const emptyAxes: AxisChoices = { x: "", y: "", z: "" };
const isMachineSlot = (kind: WorkshopKind): kind is CncSlot => CNC_SLOTS.some(id => id === kind);
const steps = { motor: "电机", axis: "直线轴", cnc: "三轴 CNC" };
const field = "h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm";
const label = (device: DevicePackage) => `${device.model} · ${device.revision}`;

function optionSummary(project: TwinWorkspace, kind: WorkshopKind, pkg: DevicePackage) {
  const key = packageKey(pkg);
  try {
    if (kind === "frame") {
      const frame = resolveFrame(project, key);
      return `${frame.travelMm.join(" × ")} mm · ${frame.stiffnessNPerMm.toFixed(0)} N/mm`;
    }
    if (kind === "fixture") {
      const fixture = resolveFixture(project, key);
      return `${fixture.openingMm - fixture.strokeMm}–${fixture.openingMm} mm · ${fixture.massKg.toFixed(3)} kg · ${fixture.coilV} V`;
    }
    if (kind === "control") {
      const control = resolveControl(project, key);
      return `${control.pulseHz / 1000} kHz · ${control.pulsesPerRev} 脉冲/转 · ${control.voltageV} V`;
    }
  } catch { return "请核对部件修订"; }
  const specs = { screw: ["shaft"], guide: ["rail", "block"], driver: ["supply", "shunt", "controller"], spindle: ["motor", "shaft"] };
  return getDeviceParts(pkg).filter(p => specs[kind].includes(p.id)).map(p => {
    const [, model, revision] = deviceIdentity(p.packageKey);
    return p.id === "motor" ? `${model} ${revision}` : model;
  }).join(" / ");
}

export default function DriveTrainBench({ project, draft, kit: selectedKit, fromZero = false, onBack, onSave, onOpenCnc, onFitRover, onPreview }: Props) {
  const [strict, setStrict] = useState(fromZero);
  const kit = strict ? undefined : selectedKit;
  const motors = project.packages.filter(pkg => pkg.motorPhysics?.kind === "motor" && (!strict || isBuiltMotor(pkg)));
  const axes = project.packages.filter(p => isFeedAxis(p) && (!strict || isBuiltAxis(project, p)));
  const machines = (project.factories ?? []).filter(f => f.resources.length === 1 && f.id.startsWith("drive-cnc-") && f.resources[0].id === "cnc");
  const [step, setStep] = useState<Step>(draft || kit || motors.length ? "motor" : "axis");
  const [building, setBuilding] = useState<WorkshopKind>();
  const [components, setComponents] = useState<AxisComponents>({});
  const [machineParts, setMachineParts] = useState<CncComponents>({});
  const [axisTarget, setAxisTarget] = useState<keyof AxisChoices>("x");
  const [highlight, setHighlight] = useState<MachinePosition>();
  const [model, setModel] = useState("自造无刷电机");
  const [inductance, setInductance] = useState("1");
  const [motorKey, setMotorKey] = useState(() => draft || kit || !motors.length ? "" : packageKey(motors[motors.length - 1]));
  const [lead, setLead] = useState(5);
  const [mass, setMass] = useState(5);
  const [axisKey, setAxisKey] = useState("");
  const [choices, setChoices] = useState<AxisChoices>();
  const [machineId, setMachineId] = useState("");
  const [productKey, setProductKey] = useState("");
  const products = project.packages.filter(p => p.machined);
  const product = products.find(p => packageKey(p) === productKey) ?? products.at(-1);
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { scroll.current?.scrollTo(0, 0); }, [step, building]);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  const preview = useMemo((): Preview | Incomplete => {
    try {
      if (step === "motor") {
        if (motorKey) {
          resolveServoMotor(project, motorKey);
          return { workspace: project, rootKey: motorKey };
        }
        if (draft) {
          const saved = buildDriveMotor(project, draft.workspace, draft.assembly, { model, qInductanceH: Number(inductance) / 1000 });
          return { workspace: saved.workspace, rootKey: saved.motorKey };
        }
        if (!kit) throw new Error("请先拼装或选择一台电机。");
        const selected = resolvePmsmFeedAxis(kit);
        return { workspace: installDeviceDependencies(project, selected.workspace.packages, [selected.motorKey]), rootKey: selected.motorKey };
      }
      if (step === "axis") {
        if (axisKey) {
          const axis = resolveFeedAxis(project, axisKey, 0);
          return { workspace: project, rootKey: axisKey, axisPort: axis.port };
        }
        if (!motorKey) return { issue: "可以先保存部件。请从造物台首页装一台电机，再试跑直线轴。" };
        if (strict) {
          const missing = (["screw", "guide", "driver"] as const).filter(id => !components[id]);
          if (missing.length) return { issue: `待装配：${missing.map(id => componentNames[id]).join("、")}。`,
            pending: true, draft: feedAxisParts(project, motorKey, mass, components) };
        }
        const built = buildFeedAxis(project, motorKey, lead, mass, components);
        return { workspace: built.workspace, rootKey: built.axisKey };
      }
      if (strict && choices) {
        try { requireBuiltCnc(project, choices, machineParts); }
        catch (cause) { return { issue: (cause as Error).message, pending: true }; }
      }
      const machine = choices ? buildThreeAxisCnc(project, choices, undefined, machineParts, machineId) : openDriveCnc(project, machineId);
      return { ...machine, rootKey: machine.cncKey };
    } catch (cause) {
      return { issue: cause instanceof Error ? cause.message : "装配未完成。" };
    }
  }, [step, project, draft, kit, motorKey, model, inductance, axisKey, lead, mass, choices, machineId, components, machineParts, strict]);
  const current = "issue" in preview ? null : preview;
  const root = current?.workspace.packages.find(p => packageKey(p) === current.rootKey);
  const selected = current && step === "motor" ? resolveServoMotor(current.workspace, current.rootKey).parameters : null;
  const port = step === "axis" ? current?.axisPort ?? root?.axisPorts?.[0] : undefined;
  const selectedAxes = current?.choices ?? choices ?? emptyAxes;
  const selectedParts = current?.components ?? machineParts;
  const setupKey = JSON.stringify([current?.rootKey, selectedAxes, motorKey, lead, mass, inductance, components, selectedParts,
    current?.layout?.id, current?.layout?.resources[0].contourRun?.program, current?.layout?.resources[0].machining]);
  const saved = current?.layout ? machines.some(f => f.id === current.layout!.id) : current && project.packages.some(p => packageKey(p) === current.rootKey);
  const canCut = !!current?.layout && CNC_SLOTS.every(id => selectedParts[id]);

  function reveal(region: string) {
    requestAnimationFrame(() => scroll.current?.querySelector(`[aria-label="${region}"]`)?.scrollIntoView({ block: "start" }));
  }

  function clearNotice() {
    setError("");
    setFeedback("");
  }

  function chooseAxis(key: string, destination: "axis" | "cnc" = "axis") {
    clearNotice();
    try {
      const axis = resolveFeedAxis(project, key, 0);
      setAxisKey(key);
      setMotorKey(axis.motorKey);
      setLead(axis.parameters.leadMmPerRev);
      setMass(axis.sources.tableMassKg.contributors?.[0].value ?? axis.parameters.tableMassKg);
      setComponents(axisComponents(project, axis.axis));
      setStep(destination);
    } catch (cause) { setError((cause as Error).message); }
  }

  function openMachine(layout: FactoryLayout) {
    clearNotice();
    try {
      const saved = openDriveCnc(project, layout.id);
      setStrict(saved.fromZero);
      setMachineId(layout.id);
      setChoices(undefined);
      setMachineParts({});
      setHighlight(undefined);
      setAxisTarget("x");
      chooseAxis(saved.choices.x, "cnc");
    } catch (cause) { setError((cause as Error).message); }
  }

  function startMachine() {
    clearNotice();
    setMachineId("");
    setMachineParts({});
    setChoices(emptyAxes);
    setStrict(true);
    setHighlight(undefined);
    setAxisTarget("x");
    if (!motors.some(p => packageKey(p) === motorKey && isBuiltMotor(p))) {
      const motor = motors.find(isBuiltMotor);
      setMotorKey(motor ? packageKey(motor) : "");
    }
    setAxisKey("");
    setComponents({});
  }

  function fitProduct(partKey: string) {
    const key = selectedAxes.x;
    const axis = resolveFeedAxis(project, key, 0);
    chooseAxis(key);
    setAxisKey("");
    setAxisTarget("x");
    setComponents({ ...axisComponents(project, axis.axis), payload: partKey });
    setChoices(selectedAxes);
    setMachineParts(selectedParts);
    setFeedback("已将成品装到 X 轴工作台，试跑后可另存轴修订。");
  }

  function changeAxes(next: AxisChoices) {
    setMachineParts(selectedParts);
    setChoices(next);
  }

  function selectPosition(id: MachinePosition) {
    setHighlight(id);
    const picker = scroll.current?.querySelector<HTMLSelectElement>(`[data-position="${id}"]`);
    picker?.focus({ preventScroll: true });
    picker?.scrollIntoView({ block: "nearest" });
  }

  function advance() {
    if (!current || !root) return;
    clearNotice();
    try {
      const previous = step === "axis" && machineId && !choices ? openDriveCnc(project, machineId) : undefined;
      onSave(current.workspace);
      setFeedback(`已保存 ${label(root)}`);
      if (step === "motor") {
        setMotorKey(current.rootKey);
        setAxisKey("");
        setStep("axis");
      } else if (step === "axis") {
        setAxisKey(current.rootKey);
        const otherAxes = choices ?? previous?.choices ?? (strict ? emptyAxes : { x: current.rootKey, y: current.rootKey, z: current.rootKey });
        setChoices({ ...otherAxes, [axisTarget]: current.rootKey });
        if (previous) setMachineParts(previous.components);
        setHighlight(axisTarget);
        setStep("cnc");
      } else if (current.layout) {
        setMachineId(current.layout.id);
        setChoices(undefined);
        setMachineParts({});
      }
    } catch (cause) { setError((cause as Error).message); }
  }

  function fit(kind: WorkshopKind, key?: string) {
    clearNotice();
    if (isMachineSlot(kind)) {
      setChoices(selectedAxes);
      setMachineParts({ ...selectedParts, [kind]: key });
      setHighlight(kind);
    } else {
      setAxisKey("");
      setComponents({ ...components, [kind]: key });
    }
  }

  const mounted = (kind: WorkshopKind) => isMachineSlot(kind) ? selectedParts[kind] : components[kind];

  if (building) return <PartAssembly project={project} kind={building} fromZero={strict} mountedKey={mounted(building)}
    stockWidthMm={current?.machining?.stock.heightMm} onPreview={onPreview}
    onBack={() => setBuilding(undefined)} onInstall={(next, key) => {
      onSave(next);
      fit(building, key);
      setFeedback(`已保存${componentNames[building]} · ${deviceIdentity(key)[2]}`);
      setBuilding(undefined);
    }} />;

  function partPicker(kind: WorkshopKind, fallback: string) {
    const name = componentNames[kind];
    const value = mounted(kind);
    const options = project.packages.filter(p => {
      if (workshopKind(p) !== kind) return false;
      if (!strict || kind !== "spindle") return true;
      const motor = getDeviceParts(p).find(part => part.id === "motor");
      return motors.some(m => packageKey(m) === motor?.packageKey);
    }).map(pkg => ({ key: packageKey(pkg), revision: pkg.revision, summary: optionSummary(project, kind, pkg) }));
    return <div className="min-w-0">
      <span className="field-label">{name}</span>
      <div className="flex items-center gap-2">
        <select data-position={kind} aria-label={name} className={field} value={value ?? ""} onChange={e => fit(kind, e.target.value || undefined)}>
          <option value="">{strict ? "未安装" : fallback}</option>
          {options.map(option => <option key={option.key} value={option.key}>{option.revision} · {option.summary}</option>)}
        </select>
        <Button size="sm" variant="outline" className="h-10 px-2" aria-label={`从零装配${name}`}
          onClick={() => setBuilding(kind)}><Plus />从零装配</Button>
      </div>
      {value && <p className="mt-1 break-words text-xs text-muted-foreground sm:hidden">{options.find(option => option.key === value)?.summary}</p>}
    </div>;
  }

  const motorOptions = motors.map(m => <option key={packageKey(m)} value={packageKey(m)}>{label(m)} · {m.manufacturer}</option>);
  const axisOptions = axes.map(axis => {
    const port = axis.axisPorts![0];
    const key = getDeviceParts(axis).find(item => item.id === port.motorSlot)?.packageKey;
    const motor = project.packages.find(p => packageKey(p) === key);
    return <option key={packageKey(axis)} value={packageKey(axis)}>
      {axis.revision} · {motor ? label(motor) : "电机缺失"} · {port.leadMmPerRev} mm/转 · 空载移动质量 {Number(port.tableMassKg.toFixed(3))} kg
    </option>;
  });
  const installed = { x: !!selectedAxes.x, y: !!selectedAxes.y, z: !!selectedAxes.z,
    frame: !!selectedParts.frame || !strict, fixture: !!selectedParts.fixture || !strict,
    spindle: !!selectedParts.spindle || !strict, control: !!selectedParts.control || !strict };
  const mountedCount = Object.values(installed).filter(Boolean).length;
  const issue = "issue" in preview ? preview : null;
  const pending = issue?.draft ?? (strict && !current && step === "cnc"
    ? { workspace: project, parts: draftCncParts(selectedAxes, selectedParts) } : undefined);
  const bom = current ? <DriveBom key={setupKey} workspace={current.workspace} rootKey={current.rootKey}
    machining={current.layout?.resources[0].machining} onPreview={onPreview} />
    : pending && pending.parts.length > 0 && <DriveBom key={setupKey} workspace={pending.workspace}
      draft={{ title: steps[step], parts: pending.parts }} onPreview={onPreview} />;

  return <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto">
    <header className="border-b bg-card/70">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-7">
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft />{draft ? "返回电机拼装" : selectedKit ? "返回电机选件" : "返回造物台"}</Button>
        <nav aria-label="进给装配阶段" className="flex w-full items-center gap-1 sm:w-auto">
          {(Object.keys(steps) as Step[]).map((s, i) => <Button key={s} size="sm" className="min-w-0 flex-1 px-2 sm:px-4"
            aria-current={step === s ? "step" : undefined} variant={step === s ? "default" : "ghost"}
            disabled={s === "motor" ? !motors.length && !draft && !kit : s === "axis" ? !motorKey && !!(draft || kit) : !axes.length}
            onClick={() => {
              clearNotice();
              if (s === "axis" && step === "cnc") {
                const id = highlight === "y" || highlight === "z" ? highlight : "x";
                setAxisTarget(id);
                if (selectedAxes[id]) return chooseAxis(selectedAxes[id]);
              }
              if (s === "cnc" && !choices && !machineId) {
                if (strict) setChoices(emptyAxes);
                else if (machines.length) return openMachine(machines[machines.length - 1]);
                else {
                  const key = packageKey(axes[axes.length - 1]);
                  setChoices({ x: key, y: key, z: key });
                }
              }
              setStep(s);
            }}><span className="font-mono text-xs opacity-70">0{i + 1}</span>{steps[s]}</Button>)}
        </nav>
        <span role="status" className="max-w-full break-words text-xs text-emerald-300 empty:hidden sm:empty:block">{feedback}</span>
      </div>
    </header>
    <div className="mx-auto max-w-[1280px] space-y-5 px-4 py-5 sm:px-7 sm:py-8">
      <div className="grid min-w-0 gap-5 lg:grid-cols-[1.1fr_1fr]">
        <section className="surface min-w-0 space-y-4 p-4 sm:p-6" onChange={clearNotice}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">{step === "motor" ? "试转这台电机" : step === "axis" ? "搭一根直线轴" : "组装三轴 CNC 机床"}</h2>
            {step === "cnc" && <Button size="sm" variant="outline" onClick={startMachine}><Plus />新建空白机床</Button>}
          </div>
          {(error || issue && !issue.pending) && <p role="alert" className="break-words rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm">{error || issue?.issue}</p>}
          {strict && <p className="text-xs leading-5 text-muted-foreground">{step === "motor" ? "从零装机 · 保存这台电机后，可在三根进给轴和主轴上复用。" :
            step === "axis" ? "每套轴含工作台、联轴套和 8 枚安装螺栓。" : "从零装机 · 选择已存的自制件，或逐件组装。装齐后即可试跑。"}
            {issue?.pending && <span role="status" className="mt-1 block text-amber-300">{issue.issue}</span>}</p>}
          {step !== "cnc" && <>
            {step === "axis" && axes.length > 0 && <label className="block"><span className="field-label">已存直线轴</span>
              <select aria-label="已存直线轴" className={field} value={axisKey} onChange={e => e.target.value ? chooseAxis(e.target.value) : setAxisKey("")}>
                <option value="">按下方选件装配</option>{axisOptions}
              </select></label>}
            <label className="block"><span className="field-label">电机修订</span>
              <select aria-label="电机修订" className={field} value={motorKey} onChange={e => { setMotorKey(e.target.value); setAxisKey(""); }}>
                {!motors.length && !draft && !kit && <option value="">尚未保存电机</option>}
                {step === "motor" && (draft || kit) && <option value="">{draft ? "当前画布 · 六件自造电机" : "当前伺服选件"}</option>}
                {motorOptions}
              </select>
            </label>
          </>}
          {step === "motor" && draft && !motorKey && <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
            <label><span className="field-label">电机型号</span><Input maxLength={160} value={model} onChange={e => setModel(e.target.value)} /></label>
            <label><span className="field-label">试算 q 轴电感 (mH)</span><Input type="number" min="0" step="0.1" value={inductance} onChange={e => setInductance(e.target.value)} /></label>
          </div>}
          {step === "motor" && root?.motorPhysics?.fit === DRIVE_MOTOR_FIT &&
            <p className="text-xs leading-5 text-muted-foreground">按实心圆柱估算转子惯量，轴承阻尼由额定工况折算。电感与轴颈配合为试算假设，安装前需实测核对。</p>}
          {step === "axis" && <>
            {partPicker("screw", "选用整件丝杠")}
            {partPicker("guide", "教学双轨与滑块")}
            {partPicker("driver", "默认驱动工况")}
            {products.length > 0 && <label className="block min-w-0"><span className="field-label">随台加工件</span>
              <select aria-label="随台加工件" className={field} value={components.payload ?? ""} onChange={e => {
                setComponents({ ...components, payload: e.target.value || undefined }); setAxisKey("");
              }}>
                <option value="">不安装附加件</option>
                {products.map(p => <option key={packageKey(p)} value={packageKey(p)}>
                  {label(p)} · {(payloadMassKg(project, packageKey(p)) * 1000).toFixed(3)} g
                </option>)}
              </select>
            </label>}
            <div className={strict || components.screw ? "" : "grid grid-cols-2 gap-3"}>
            {!strict && !components.screw && <label className="min-w-0"><span className="field-label">丝杠导程</span>
              <select aria-label="丝杠导程" className={field} value={lead} onChange={e => { setLead(Number(e.target.value)); setAxisKey(""); }}>
                {[5, 10].map(n => <option value={n} key={n}>{n} mm/转</option>)}
              </select></label>}
            <label className="min-w-0"><span className="field-label">移动工作台</span>
              <select aria-label="移动工作台" className={field} value={mass} onChange={e => { setMass(Number(e.target.value)); setAxisKey(""); }}>
                {[5, 20].map(n => <option value={n} key={n}>{n} kg</option>)}
              </select></label>
            </div>
          </>}
          {step === "cnc" && <>
            {machines.length > 0 && <label className="block"><span className="field-label">已存机床</span>
              <select aria-label="已存机床" className={field} value={machines.find(f => f.id === current?.layout?.id)?.id ?? ""}
                onChange={e => openMachine(machines.find(f => f.id === e.target.value)!)}>
                <option disabled value="">当前装配</option>{machines.map(f => <option key={f.id} value={f.id}>{f.name} · {f.id}</option>)}
              </select></label>}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">三轴进给</h3>
                {selectedAxes.x && !selectedAxes.y && !selectedAxes.z &&
                  <Button size="sm" variant="outline" onClick={() => changeAxes({ x: selectedAxes.x, y: selectedAxes.x, z: selectedAxes.x })}>Y、Z 复用 X 轴修订</Button>}
              </div>
              {CONTOUR_AXES.map(id => <div key={id} className="flex items-center gap-2">
                <span className="shrink-0 text-sm font-semibold">{id.toUpperCase()} 轴</span>
                <select data-position={id} aria-label={`${id.toUpperCase()} 轴`} className={field} value={selectedAxes[id]}
                  onChange={e => { changeAxes({ ...selectedAxes, [id]: e.target.value }); setHighlight(id); }}>
                  <option value="">选择直线轴</option>{axisOptions}
                </select>
                <Button size="icon" variant="outline" className="size-10 shrink-0" aria-label={`编辑 ${id.toUpperCase()} 轴`}
                  title={`打开 ${id.toUpperCase()} 轴装配`} disabled={!selectedAxes[id]}
                  onClick={() => { setAxisTarget(id); chooseAxis(selectedAxes[id]); }}><Pencil /></Button>
              </div>)}
            </div>
            {partPicker("frame", "教学床身与防护")}
            {partPicker("spindle", "教学主轴组件")}
            {partPicker("fixture", "教学夹具")}
            {partPicker("control", "教学电控")}
            <p className="text-xs leading-5 text-muted-foreground">夹具随 Y 轴工作台移动，主轴随 Z 轴升降，Z 轴理想平衡。带载切削时三轴承受反力，Y 轴随工件去料减重。</p>
          </>}
          {(selected || port) && <dl className="grid grid-cols-2 gap-3 rounded-lg border bg-background/45 p-3 text-xs text-muted-foreground sm:grid-cols-3">
            {(selected ? [
              ["相电阻", `${selected.phaseResistanceOhm} Ω`],
              ["转子惯量", `${selected.rotorInertiaKgM2.toExponential(3)} kg·m²`],
              ["极对数", String(selected.polePairs)],
            ] : [
              ["电压限幅", `${port!.driveVoltageLimitV.toFixed(2)} V`],
              ["电流指令上限", `${port!.driveCurrentLimitA.toFixed(2)} A`],
              ["转速指令上限", `${port!.driveSpeedLimitRpm} rpm`],
            ]).map(([name, value]) => <div key={name}><dt>{name}</dt><dd className="mt-1 font-mono text-sm text-foreground">{value}</dd></div>)}
          </dl>}
          {root && <div className="space-y-2 border-t pt-3 text-xs text-muted-foreground">
            <p className="break-words">{saved ? "已存修订" : "待保存"} · <strong className="text-foreground">{label(root)}</strong></p>
            {port && <p>{port.source}</p>}
          </div>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!current} onClick={advance}><Save />
              {step === "motor" ? "保存电机并搭直线轴" : step === "axis" ? choices || machineId ? `保存直线轴并装入 ${axisTarget.toUpperCase()} 轴` : "保存直线轴并组装 CNC" : "保存 CNC"}
              {step !== "cnc" ? <ArrowRight /> : saved && <Check />}
            </Button>
            {step === "cnc" && current?.layout && saved &&
              <Button variant="outline" onClick={() => { openMachine(current.layout!); onOpenCnc(current.layout!.id); }}>打开专业加工台 <ExternalLink /></Button>}
            {canCut && <Button variant="outline" onClick={() => reveal("刀具与工件")}>装刀与加工 <ArrowRight /></Button>}
            {step === "cnc" && product && <Button variant="ghost" onClick={() => reveal("加工成品库")}>加工成品库</Button>}
          </div>
        </section>
        {step === "cnc" ? <div className="min-w-0 space-y-4">
          <section className="surface space-y-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
              <h3 className="font-semibold">整机装配</h3>
              <span className="text-xs text-muted-foreground">点图定位 · 已装 {mountedCount} / 7</span>
            </div>
            <CncMachineDiagram installed={installed} selected={highlight} onSelect={selectPosition}
              loaded={!!current?.machining} geometry={current?.machining?.geometry} jawThicknessMm={current?.hardware?.fixture?.jawThicknessMm} />
          </section>
          {bom}
        </div> : bom}
      </div>
      {current?.hardware && current.contour && current.movingMassKg &&
        <MachineConditions hardware={current.hardware} profile={current.contour} movingMassKg={current.movingMassKg} />}
      {current && root && <DriveTrial key={setupKey}
        workspace={current.workspace} root={root} layout={current.layout} machining={canCut ? {
          unsaved: !saved, onPreview,
          onApply: (next, layout) => {
            onSave(next);
            setMachineId(layout.id); setChoices(undefined); setMachineParts({});
            setFeedback(layout.resources[0].machining ? "已保存本次刀具和毛坯" : "已卸刀松夹");
            reveal("刀具与工件");
          },
          onFinish: (next, key) => {
            onSave(next); setProductKey(key);
            setFeedback("成品已加入设备库");
            reveal("加工成品库");
          },
        } : undefined} />}
      {step === "cnc" && product && <MachinedLibrary part={product} parts={products} select={setProductKey}
        fitAxis={selectedAxes.x ? fitProduct : undefined} fitRover={onFitRover} />}
    </div>
  </div>;
}
