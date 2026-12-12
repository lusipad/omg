import digitalModule from "../examples/GL10-1600END-A03.device.json";
import servoDrive from "../examples/SV660NS2R8I-FS-INT.device.json";
import { hasFeedRole, hasServoRole } from "./device-model-binding";
import { PICK_PLACE_EXAMPLE, ROBOT_EXAMPLES } from "./robot-examples";
import { signalIdSchema } from "./twin-device";
import { isPackageKey } from "./package-identity";
import type { TwinWorkspace } from "./twin-simulation";

export type StudioExampleKind = "wiring" | "servo" | "linear-assembly" | "factory" | "system" | "mechanism" | "so101" | "milo" | "physics" | "motion-replay";
export interface StudioExample {
  id: string;
  name: string;
  category: string;
  description: string;
  kind: StudioExampleKind;
  contourResource?: string;
  /** 站内资源路径相对于部署基址，不以 / 开头。 */
  preview: string;
  source?: string;
  sourceNotes?: string;
  entry?: string;
  download?: string;
  bytes?: number;
  author?: string;
  license?: string;
}

export const modelicaServoProjectPath = "modelica/servo-axis.twin.json";

export const STUDIO_EXAMPLES: readonly StudioExample[] = [
  { id: "plcopen-corner", kind: "motion-replay", name: "PLCopen 过拐角", category: "双轴运动规划",
    description: "回放同一 30° 转角的 Buffered 与 BlendingHigh 指令轨迹，对照拐角偏移和路径速度。",
    preview: "examples/previews/plcopen-corner.png", source: "https://github.com/lusipad/plcopen" },
  { id: "composable-milo-mill", kind: "mechanism", name: "拼装式三轴铣床（基本件·可动·爆炸图）", category: "基本件可动装配",
    description: "完全由 23 个标准化基本件（铝型材、带孔端板、L 角件、线性导轨滑块、耦合滚珠丝杠、电机与电主轴）拼装而成，支持多轴实时联动与层级三维爆炸视图。",
    preview: "examples/previews/milo.webp" },
  { id: "closed-loop-feed-system", kind: "system", name: "跨品牌机电控限位闭环与实测对标", category: "机电控闭环",
    description: "将台达伺服、THK 丝杠、常闭接近开关（-not 反相扇出）与 GL10 防抖滤波连入同一 Modelica 闭环 RuntimeTrace，支持换件、LinuxCNC 导入与实机录波对标。",
    preview: "assemblies/feed-axis/preview.webp", download: "assemblies/closed-loop-axis/project.twin.json",
    source: "https://github.com/lusipad/omg/blob/main/docs/twin-platform-roadmap.md" },
  { id: "cnc-factory", kind: "factory", name: "数控加工工厂", category: "工厂物流", contourResource: "cnc-a",
    description: "回放两条产线的上下料与运输，或进入 CNC-A，用自组电机铣圆槽并比较指令和反馈。",
    preview: "assemblies/cnc-factory/preview.webp", download: "assemblies/cnc-factory/project.twin.json",
    source: "https://github.com/lusipad/omg/blob/main/docs/Modelica工厂.md" },
  { id: "wiring-demo", kind: "wiring", name: "信号接线", category: "数字量输入",
    description: "将可调电压源接入汇川 GL10 输入模块，改变电压并观察 10 ms 滤波后的通道状态。",
    preview: "examples/previews/wiring.webp", source: digitalModule.source.url },
  { id: "inovance-servo", kind: "servo", name: "汇川伺服轴", category: "伺服驱动",
    description: "用 SV660N 驱动器与 MS1 电机组成 Modelica 伺服轴，改变目标角度或负载惯量，比较位置和速度曲线。",
    preview: "examples/previews/servo.webp", source: servoDrive.source.url, download: modelicaServoProjectPath },
  { id: "modelica-feed-axis", kind: "linear-assembly", name: "丝杠直线进给轴", category: "机电传动",
    description: "从 BOM 更换丝杠或工作台，比较相同位移指令下的进给速度、电机转矩与轴向推力。",
    preview: "assemblies/feed-axis/preview.webp", download: "assemblies/feed-axis/project.twin.json",
    source: "https://github.com/lusipad/omg/blob/main/docs/Modelica直线进给轴.md" },
  { id: "so101-follower", kind: "so101", name: "SO-101 从臂", category: "六关节机器人",
    description: "核对从臂采购表，编辑关节关键帧，查看夹爪轨迹和实际关节响应。",
    preview: "models/so101/preview.png", source: "https://github.com/TheRobotStudio/SO-ARM100",
    sourceNotes: "models/so101/SOURCE.md", download: "models/so101/follower-bom.md" },
  { id: "milo-v1-5", kind: "milo", name: "Milo v1.5 三轴铣床", category: "数控加工",
    description: "回放三轴铣削圆形凹槽的过程，对照 G 代码、刀尖轨迹和毛坯切深。",
    preview: "examples/previews/milo.webp", source: "https://millenniummachines.github.io/docs/milo_1.5/",
    sourceNotes: "machines/milo-v1-5/SOURCE.md", download: "machines/milo-v1-5/circular-pocket.nc" },
  { id: "spring-carriage", kind: "physics", name: "弹簧滑台", category: "直线运动",
    description: "改变滑台推力，观察弹簧和阻尼作用下的位置与速度。",
    preview: "examples/previews/spring.webp", entry: "spring-carriage.xml", download: "examples/spring-carriage.xml" },
  { id: PICK_PLACE_EXAMPLE.id, kind: "physics", name: PICK_PLACE_EXAMPLE.name, category: "组合工位",
    description: PICK_PLACE_EXAMPLE.description, preview: `robots/${PICK_PLACE_EXAMPLE.id}/preview.webp`,
    sourceNotes: `workcells/${PICK_PLACE_EXAMPLE.id}/SOURCE.md` },
  ...ROBOT_EXAMPLES.map((robot): StudioExample => ({
    id: robot.id, kind: "physics", name: robot.name, category: robot.category, description: robot.description,
    preview: `robots/${robot.id}/preview.webp`, source: robot.sourceUrl, sourceNotes: `robots/${robot.id}/SOURCE.md`,
    entry: robot.entry, download: `robots/${robot.id}/model.zip?v=${robot.sha256}`, bytes: robot.bytes, author: robot.author, license: robot.license,
  })),
];

export function getStudioExample(id: string | null | undefined): StudioExample | undefined {
  return STUDIO_EXAMPLES.find((item) => item.id === id);
}

export type StudioResourceSection = "device" | "material" | "physics" | "system" | "author";
export type MotorAxisLocation = { resourceId: string; axisId: string };
export type StudioTarget = "wiring" | "servo" | "so101" | "milo" | "incoming" | "assembly-new" | "mechanism-new" | "factory-new" | "system-new"
  | `model:${string}` | `assembly:${string}` | `mechanism:${string}` | `factory:${string}` | `system:${string}`;
export type StudioRoute =
  | { view: "sandbox"; level?: string }
  | { view: "resources"; section?: StudioResourceSection; source?: string; motorPart?: string }
  | { view: "examples" }
  | ({ view: "workbench" } & (
    | { target?: StudioTarget; part?: string; motorAxis?: string; axis?: string; motorKey?: string; contour?: string; exampleId?: never; unavailableTarget?: never }
    | { exampleId: string; structure?: string; motorAxis?: string; axis?: string; contour?: string; target?: never; unavailableTarget?: never }
    | { unavailableTarget: string; target?: never; exampleId?: never }
  ));

export function readStudioRoute(search: string | URLSearchParams, hash = ""): StudioRoute {
  const [query, inlineHash] = typeof search === "string" ? search.split("#", 2) : ["", ""];
  const params = typeof search === "string" ? new URLSearchParams(query) : search;
  const view = params.get("view");
  if ((view === "milo" || (!view && !params.has("robot") && !params.has("section"))) &&
    (hash || inlineHash || "").replace(/^#/, "") === "milo-pocket") {
    return { view: "workbench", exampleId: "milo-v1-5" };
  }
  if (view === "workbench") {
    const exampleId = params.get("example"), target = params.get("target");
    const motorAxis = signalIdSchema.safeParse(params.get("motorAxis"));
    const axis = signalIdSchema.safeParse(params.get("axis"));
    const contour = signalIdSchema.safeParse(params.get("contour"));
    if (exampleId !== null) {
      if (getStudioExample(exampleId)?.kind === "factory" && contour.success) return { view, exampleId, contour: contour.data };
      if (getStudioExample(exampleId)?.kind === "factory" && motorAxis.success) return { view, exampleId, motorAxis: motorAxis.data, ...(axis.success && { axis: axis.data }) };
      const device = signalIdSchema.safeParse(params.get("structure"));
      return getStudioExample(exampleId)?.kind === "factory" && device.success
        ? { view, exampleId, structure: device.data } : { view, exampleId };
    }
    if (target === null) return { view };
    if (target === "wiring" || target === "servo" || target === "so101" || target === "milo" || target === "incoming") return { view, target };
    if (target === "mechanism-new" || target === "assembly-new" || target === "factory-new" || target === "system-new") {
      const part = params.get("part");
      return part ? { view, target, part } : { view, target };
    }
    for (const prefix of ["assembly:", "mechanism:", "factory:", "system:"] as const) {
      if (!target.startsWith(prefix)) continue;
      const id = signalIdSchema.safeParse(target.slice(prefix.length));
      if (id.success && prefix === "factory:" && contour.success) return { view, target: `factory:${id.data}`, contour: contour.data };
      if (id.success && prefix === "factory:" && motorAxis.success) {
        const key = params.get("motorKey");
        return { view, target: `factory:${id.data}`, motorAxis: motorAxis.data, ...(axis.success && { axis: axis.data }), ...(key && isPackageKey(key) && { motorKey: key }) };
      }
      if (id.success) return { view, target: `${prefix}${id.data}` };
    }
    if (/^model:[a-f0-9]{64}$/.test(target)) return { view, target: `model:${target.slice(6)}` };
    return { view, unavailableTarget: target };
  }
  if (view === "sandbox") {
    const level = signalIdSchema.safeParse(params.get("level"));
    return { view: "sandbox", ...(level.success && { level: level.data }) };
  }
  if (view === "examples") return { view };
  if (view === "library") return { view: "resources", section: "author" };
  if (view === "simulation") return { view: "workbench", target: "wiring" };
  if (view === "servo" || view === "so101" || view === "milo") return { view: "workbench", target: view };
  if (!view || view === "import") {
    const robot = params.get("robot");
    if (robot !== null) return { view: "workbench", exampleId: robot };
  }
  if (view === "resources" || view === "import" || !view) {
    const source = view === "resources" ? params.get("source") : null;
    const section = params.get("section");
    const motorPart = params.get("motorPart");
    if (section === "author" && motorPart && isPackageKey(motorPart)) return { view: "resources", section, motorPart, ...(source && { source }) };
    if (section === "device" || section === "material" || section === "physics" || section === "system" || section === "author") {
      return { view: "resources", section, ...(source && { source }) };
    }
    if (source) return { view: "resources", source };
  }
  return { view: "resources" };
}

export function studioHref(route: StudioRoute, hash = ""): string {
  const params = new URLSearchParams({ view: route.view });
  if (route.view === "sandbox" && route.level) params.set("level", route.level);
  if (route.view === "resources" && route.section) params.set("section", route.section);
  if (route.view === "resources" && route.source) params.set("source", route.source);
  if (route.view === "resources" && route.section === "author" && route.motorPart) params.set("motorPart", route.motorPart);
  if (route.view === "workbench") {
    if (route.exampleId !== undefined) {
      params.set("example", route.exampleId);
      if (route.contour && getStudioExample(route.exampleId)?.kind === "factory") params.set("contour", route.contour);
      else if (route.motorAxis) {
        params.set("motorAxis", route.motorAxis);
        if (route.axis) params.set("axis", route.axis);
      }
      else if (route.structure) params.set("structure", route.structure);
    }
    else if (route.target !== undefined) {
      params.set("target", route.target);
      if (route.target.startsWith("factory:") && route.contour) params.set("contour", route.contour);
      else if (route.target.startsWith("factory:") && route.motorAxis) {
        params.set("motorAxis", route.motorAxis);
        if (route.axis) params.set("axis", route.axis);
        if (route.motorKey) params.set("motorKey", route.motorKey);
      }
      if ((route.target === "mechanism-new" || route.target === "assembly-new" || route.target === "factory-new" || route.target === "system-new") && route.part) params.set("part", route.part);
    }
    else if (route.unavailableTarget !== undefined) params.set("target", route.unavailableTarget);
  }
  return "?" + params.toString() + (hash ? "#" + hash.replace(/^#/, "") : "");
}

export function publishedStudioFile(path: string, base: string): string {
  const parts = path.split("/");
  if (parts.length < 2 || !["assemblies", "devices", "examples", "machines", "modelica", "models", "robots", "workcells"].includes(parts[0]) ||
    parts.some(part => !/^[\p{L}\p{N} _().-]+$/u.test(part) || part === "." || part === "..")) {
    throw new Error("分享链接中的站内资料路径无效。可选择本地文件，或粘贴完整资料链接。");
  }
  return new URL(parts.map(encodeURIComponent).join("/"), base).href;
}

export interface StudioTargetOption { id: StudioTarget; name: string }
export function getWorkbenchTargets(workspace: TwinWorkspace): StudioTargetOption[] {
  const targets: StudioTargetOption[] = [];
  const wiring = { id: "wiring", name: "信号接线" } as const, servo = { id: "servo", name: "伺服轴" } as const;
  const milo = { id: "milo", name: "Milo 三轴铣床" } as const;
  if (workspace.instances.length) targets.push(wiring);
  if (workspace.servoAxis) targets.push(servo);
  if (workspace.so101) targets.push({ id: "so101", name: "SO-101 从臂" });
  if (workspace.milo?.assembled.length) targets.push(milo);
  for (const assembly of workspace.mechanisms ?? []) targets.push({ id: `mechanism:${assembly.id}`, name: assembly.name });
  for (const assembly of workspace.assemblies ?? []) targets.push({ id: `assembly:${assembly.id}`, name: assembly.name });
  for (const sys of workspace.systems ?? []) targets.push({ id: `system:${sys.id}`, name: sys.name });
  for (const layout of workspace.factories ?? []) targets.push({ id: `factory:${layout.id}`, name: layout.name });
  for (const model of workspace.catalog?.models ?? []) targets.push({ id: `model:${model.id}`, name: model.name });
  if (workspace.milo && !workspace.milo.assembled.length && (workspace.milo.bom?.length || workspace.milo.program.trim())) targets.push(milo);
  if (!workspace.mechanisms?.length && workspace.packages.some(p => p.mechanics)) targets.push({ id: "mechanism-new", name: "用机械部件新建装配" });
  if (!workspace.assemblies?.length && workspace.packages.some(p => hasFeedRole(p, "screw") || hasFeedRole(p, "table"))) targets.push({ id: "assembly-new", name: "用进给部件新建直线轴" });
  if (!workspace.factories?.length && workspace.packages.some(p => p.factory)) targets.push({ id: "factory-new", name: "用已装设备搭建工厂" });
  if (!workspace.instances.length && workspace.packages.some((p) => !hasServoRole(p, "drive") && !hasServoRole(p, "motor") && p.ports.length > 0)) targets.push(wiring);
  if (!workspace.servoAxis && workspace.packages.some((p) => hasServoRole(p, "drive") || hasServoRole(p, "motor"))) targets.push(servo);
  return targets;
}
