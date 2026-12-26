import { useMemo, useRef, useState } from "react";
import { AlertTriangle, Box, CheckCircle2, FileUp, Gauge, PackagePlus, Ruler, Scale } from "lucide-react";
import { estimatePackagePhysicsMassKg } from "@contracts/mujoco-compiler";
import {
  PRIMITIVE_SHAPE_LABELS,
  primitiveBoundingBoxMm,
  primitivePartSchema,
  type AxisDir,
  type ExtrusionSeries,
  type PrimitiveFinish,
  type PrimitivePartSpec,
} from "@contracts/primitive-parts";
import { buildPrimitivePartPackage, type DevicePackage } from "@contracts/twin-device";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sha256Hex } from "@/lib/model-files";
import { writeModels } from "@/lib/model-store";
import { SandboxBlockIcon } from "./SandboxBlockIcon";

type ShapeKind = PrimitivePartSpec["shape"];

export interface PrimitivePartCreatorProps {
  onCreate: (pkg: DevicePackage) => void;
  onCancel?: () => void;
  submitLabel?: string;
}

const FINISH_OPTIONS: Array<{ value: PrimitiveFinish; label: string; swatch: string; densityHint: string }> = [
  { value: "aluminum", label: "铝合金本色", swatch: "#cbd5e1", densityHint: "≈2.7 g/cm³" },
  { value: "anodized_black", label: "黑色阳极氧化", swatch: "#475569", densityHint: "≈2.7 g/cm³" },
  { value: "steel", label: "碳钢 / 不锈钢", swatch: "#94a3b8", densityHint: "≈7.85 g/cm³" },
  { value: "brass", label: "铜合金 / 黄铜", swatch: "#eab308", densityHint: "≈8.5 g/cm³" },
  { value: "spindle_red", label: "主轴红漆", swatch: "#ef4444", densityHint: "≈7.8 g/cm³" },
  { value: "workpiece_alloy", label: "切削毛坯绿", swatch: "#818cf8", densityHint: "≈2.7 g/cm³" },
  { value: "sensor_amber", label: "传感器琥珀色", swatch: "#f59e0b", densityHint: "≈1.4 g/cm³" },
  { value: "rubber_grip", label: "高摩擦橡胶/防滑垫", swatch: "#38bdf8", densityHint: "≈1.2 g/cm³" },
  { value: "aerospace_white", label: "航天白瓷/复合材料", swatch: "#f1f5f9", densityHint: "≈1.8 g/cm³" },
  { value: "pearl_crimson", label: "明珠黛紫红（建筑铝板）", swatch: "#b85270", densityHint: "≈2.7 g/cm³" },
  { value: "concrete_gray", label: "清水混凝土浅灰", swatch: "#9ca3af", densityHint: "≈2.4 g/cm³" },
  { value: "curtain_glass", label: "冰蓝反射玻璃幕墙", swatch: "#78a6c4", densityHint: "≈2.5 g/cm³" },
];

const DEFAULT_NAMES: Record<ShapeKind, string> = {
  box: "实体安装块",
  cylinder: "光轴定位销",
  sphere: "明珠太空球舱",
  cone: "整流罩 / 火箭喷管",
  tube: "空心支撑套筒",
  plate: "带孔滑台板",
  angle_bracket: "L型加强角件",
  extrusion_profile: "铝型材梁柱",
  linear_rail_block: "线性导轨滑块副",
  lead_screw: "滚珠丝杠",
  servo_motor_body: "伺服电机壳体",
  spindle_cutter: "电主轴与铣刀",
  bearing_pillow: "丝杠轴承支座",
  external_mesh: "外部三维零件",
};

const SHORT_SHAPE_LABELS: Record<ShapeKind, string> = {
  box: "长方体",
  cylinder: "圆柱/销轴",
  sphere: "球体",
  cone: "圆锥/喷管",
  tube: "空心管",
  plate: "带孔平板",
  angle_bracket: "L型角件",
  extrusion_profile: "铝型材",
  linear_rail_block: "直线导轨",
  lead_screw: "滚珠丝杠",
  servo_motor_body: "伺服电机",
  spindle_cutter: "电主轴铣刀",
  bearing_pillow: "轴承支座",
  external_mesh: "外部网格",
};

const AXIS_VEC: Record<AxisDir, [number, number, number]> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

function parsePos(raw: string, label: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label}必须填写大于 0 的毫米数值。`);
  if (n > 20_000) throw new Error(`${label}超出单件尺寸上限（20000 mm）。`);
  return n;
}

function estimatePrincipalInertiaE4(
  spec: PrimitivePartSpec,
  massKg: number,
  boundsMm: readonly [number, number, number],
): { ix: number; iy: number; iz: number } {
  const wx = boundsMm[0] * 0.001;
  const wy = boundsMm[1] * 0.001;
  const wz = boundsMm[2] * 0.001;
  let ix = (massKg * (wy * wy + wz * wz)) / 12;
  let iy = (massKg * (wx * wx + wz * wz)) / 12;
  let iz = (massKg * (wx * wx + wy * wy)) / 12;

  if (spec.shape === "sphere") {
    const r = spec.radiusMm * 0.001;
    ix = iy = iz = 0.4 * massKg * r * r;
  } else if (spec.shape === "cylinder") {
    const r = spec.radiusMm * 0.001;
    const l = spec.lengthMm * 0.001;
    const iAxial = 0.5 * massKg * r * r;
    const iTrans = (massKg * (3 * r * r + l * l)) / 12;
    if (spec.axis === "x") {
      ix = iAxial;
      iy = iz = iTrans;
    } else if (spec.axis === "y") {
      iy = iAxial;
      ix = iz = iTrans;
    } else {
      iz = iAxial;
      ix = iy = iTrans;
    }
  } else if (spec.shape === "tube") {
    const ro = spec.outerRadiusMm * 0.001;
    const ri = spec.innerRadiusMm * 0.001;
    const l = spec.lengthMm * 0.001;
    const iAxial = 0.5 * massKg * (ro * ro + ri * ri);
    const iTrans = (massKg * (3 * (ro * ro + ri * ri) + l * l)) / 12;
    if (spec.axis === "x") {
      ix = iAxial;
      iy = iz = iTrans;
    } else if (spec.axis === "y") {
      iy = iAxial;
      ix = iz = iTrans;
    } else {
      iz = iAxial;
      ix = iy = iTrans;
    }
  }

  return {
    ix: ix * 1e4,
    iy: iy * 1e4,
    iz: iz * 1e4,
  };
}

export default function PrimitivePartCreator({
  onCreate,
  onCancel,
  submitLabel = "创建参数化基本件",
}: PrimitivePartCreatorProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  const [shape, setShape] = useState<ShapeKind>("extrusion_profile");
  const [manufacturer, setManufacturer] = useState("标准基本件库");
  const [model, setModel] = useState(DEFAULT_NAMES.extrusion_profile);
  const [revision, setRevision] = useState("P1");
  const [finish, setFinish] = useState<PrimitiveFinish>("anodized_black");
  const [axis, setAxis] = useState<AxisDir>("x");

  // Dimension states (mm)
  const [dimA, setDimA] = useState("300"); // width / length / railLength / bodyDiameter / flange
  const [dimB, setDimB] = useState("80"); // depth / radius / outerRadius / bodyLength / railWidth / legA
  const [dimC, setDimC] = useState("40"); // height / thickness / innerRadius / legB / blockLength
  const [dimD, setDimD] = useState("42"); // blockWidth / shaftLength / leadMm / toolStickout / boreDiameter
  const [dimE, setDimE] = useState("20"); // railHeight / shaftDiameter / toolDiameter / bracketThickness
  const [series, setSeries] = useState<ExtrusionSeries>("2040");

  // Joint settings
  const [jointType, setJointType] = useState<"fixed" | "slide" | "hinge">("fixed");
  const [jointAxis, setJointAxis] = useState<AxisDir>("x");
  const [rangeMin, setRangeMin] = useState("-100");
  const [rangeMax, setRangeMax] = useState("100");

  // Optional Modelica behavior coupling
  const [bindBehavior, setBindBehavior] = useState(false);
  const [massKgText, setMassKgText] = useState("6.5");

  // External mesh upload state
  const [extModelId, setExtModelId] = useState("");
  const [extMeshPath, setExtMeshPath] = useState("");
  const [extUnitScale, setExtUnitScale] = useState("1");

  const [error, setError] = useState("");

  function switchShape(next: ShapeKind) {
    setShape(next);
    setError("");
    setModel(DEFAULT_NAMES[next]);
    if (next === "box") {
      setDimA("120"); setDimB("90"); setDimC("26"); setFinish("aluminum");
    } else if (next === "cylinder") {
      setDimA("220"); setDimB("12"); setFinish("steel");
    } else if (next === "tube") {
      setDimA("180"); setDimB("20"); setDimC("14"); setFinish("steel");
    } else if (next === "plate") {
      setDimA("240"); setDimB("160"); setDimC("14"); setFinish("aluminum");
    } else if (next === "angle_bracket") {
      setDimA("28"); setDimB("75"); setDimC("95"); setDimE("10"); setFinish("steel");
    } else if (next === "extrusion_profile") {
      setSeries("2040"); setDimA("360"); setFinish("anodized_black");
    } else if (next === "linear_rail_block") {
      setDimA("320"); setDimB("15"); setDimC("60"); setDimD("42"); setDimE("20"); setFinish("steel");
    } else if (next === "lead_screw") {
      setDimA("320"); setDimB("12"); setDimD("8"); setFinish("steel");
    } else if (next === "servo_motor_body") {
      setDimA("57"); setDimB("60"); setDimE("8"); setDimD("20"); setFinish("anodized_black");
    } else if (next === "spindle_cutter") {
      setDimA("62"); setDimB("135"); setDimE("10"); setDimD("38"); setFinish("spindle_red");
    } else if (next === "bearing_pillow") {
      setDimA("24"); setDimB("44"); setDimC("36"); setDimD("12"); setFinish("steel");
    } else if (next === "sphere") {
      setDimA("42"); setFinish("pearl_crimson");
    } else if (next === "cone") {
      setDimA("90"); setDimB("32"); setDimC("4"); setFinish("aerospace_white");
    } else {
      setDimA("100"); setDimB("80"); setDimC("60"); setFinish("aluminum");
    }
  }

  async function handleExternalMeshFile(file: File) {
    setError("");
    if (!/\.(?:stl|obj|glb|gltf)$/i.test(file.name)) {
      setError("请选择 .stl、.obj、.glb 或 .gltf 三维零件网格文件。");
      return;
    }
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const id = await sha256Hex(data);
      await writeModels([
        {
          ref: { id, name: file.name, entry: file.name },
          bundle: { entry: file.name, files: [{ path: file.name, data }] },
        },
      ]);
      setExtModelId(id);
      setExtMeshPath(file.name);
      if (model === DEFAULT_NAMES.external_mesh || !model.trim()) {
        setModel(file.name.replace(/\.[^.]+$/, ""));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "读取外部网格失败。");
    }
  }

  function buildValidatedDraft(): {
    spec: PrimitivePartSpec;
    joint: Parameters<typeof buildPrimitivePartPackage>[0]["joint"];
    behavior: Parameters<typeof buildPrimitivePartPackage>[0]["behavior"];
  } {
    if (!model.trim() || !manufacturer.trim() || !revision.trim()) {
      throw new Error("请填写基本件的型号名称、来源系列和修订号。");
    }

    let spec: PrimitivePartSpec;
    switch (shape) {
      case "box":
        spec = { shape, widthMm: parsePos(dimA, "宽度 X"), depthMm: parsePos(dimB, "深度 Y"), heightMm: parsePos(dimC, "高度 Z"), finish };
        break;
      case "cylinder":
        spec = { shape, lengthMm: parsePos(dimA, "长度"), radiusMm: parsePos(dimB, "半径"), axis, finish };
        break;
      case "tube": {
        const outerRadiusMm = parsePos(dimB, "外半径");
        const innerRadiusMm = parsePos(dimC, "内半径");
        if (innerRadiusMm >= outerRadiusMm) {
          throw new Error("空心管内半径必须严格小于外半径。");
        }
        spec = {
          shape,
          lengthMm: parsePos(dimA, "长度"),
          outerRadiusMm,
          innerRadiusMm,
          axis,
          finish,
        };
        break;
      }
      case "plate":
        spec = { shape, widthMm: parsePos(dimA, "宽 X"), depthMm: parsePos(dimB, "深 Y"), thicknessMm: parsePos(dimC, "厚 Z"), finish };
        break;
      case "angle_bracket":
        spec = {
          shape,
          widthMm: parsePos(dimA, "角件宽度"),
          legAMm: parsePos(dimB, "底边长 A"),
          legBMm: parsePos(dimC, "竖边高 B"),
          thicknessMm: parsePos(dimE, "板厚"),
          finish,
        };
        break;
      case "extrusion_profile":
        spec = { shape, series, lengthMm: parsePos(dimA, "型材长度"), axis, finish };
        break;
      case "linear_rail_block":
        spec = {
          shape,
          railLengthMm: parsePos(dimA, "导轨全长"),
          railWidthMm: parsePos(dimB, "导轨宽"),
          blockLengthMm: parsePos(dimC, "滑块长"),
          blockWidthMm: parsePos(dimD, "滑块宽"),
          heightMm: parsePos(dimE, "组合高度"),
          axis,
          finish,
        };
        break;
      case "lead_screw":
        spec = {
          shape,
          lengthMm: parsePos(dimA, "丝杠长度"),
          diameterMm: parsePos(dimB, "公称直径"),
          leadMm: parsePos(dimD, "导程 mm/rev"),
          axis,
          finish,
        };
        break;
      case "servo_motor_body":
        spec = {
          shape,
          flangeMm: parsePos(dimA, "法兰方边长"),
          bodyLengthMm: parsePos(dimB, "机身长度"),
          shaftDiameterMm: parsePos(dimE, "出轴直径"),
          shaftLengthMm: parsePos(dimD, "出轴伸出长"),
          axis,
          finish,
        };
        break;
      case "spindle_cutter":
        spec = {
          shape,
          bodyDiameterMm: parsePos(dimA, "主轴外径"),
          bodyLengthMm: parsePos(dimB, "主轴筒长"),
          toolDiameterMm: parsePos(dimE, "刀具直径"),
          toolStickoutMm: parsePos(dimD, "悬伸刀长"),
          finish,
        };
        break;
      case "bearing_pillow":
        spec = {
          shape,
          widthMm: parsePos(dimA, "厚度"),
          depthMm: parsePos(dimB, "深度"),
          heightMm: parsePos(dimC, "高度"),
          boreDiameterMm: parsePos(dimD, "轴承孔径"),
          axis,
          finish,
        };
        break;
      case "sphere":
        spec = { shape, radiusMm: parsePos(dimA, "球体半径"), finish };
        break;
      case "cone": {
        const rTop = Number(dimC);
        if (!Number.isFinite(rTop) || rTop < 0 || rTop > 20_000) {
          throw new Error("顶半径必须填写大于等于 0 的合理数值。");
        }
        spec = {
          shape,
          lengthMm: parsePos(dimA, "锥体高度"),
          radiusBottomMm: parsePos(dimB, "底面半径"),
          radiusTopMm: rTop,
          axis,
          finish,
        };
        break;
      }
      case "external_mesh":
        if (!extModelId || !extMeshPath) {
          throw new Error("请先上传 .stl / .obj / .glb 三维网格文件。");
        }
        spec = {
          shape,
          modelId: extModelId,
          meshPath: extMeshPath,
          unitScaleMm: parsePos(extUnitScale, "网格单位倍率"),
          approxBoundsMm: [parsePos(dimA, "包络宽 X"), parsePos(dimB, "包络深 Y"), parsePos(dimC, "包络高 Z")],
          finish,
        };
        break;
    }

    const schemaCheck = primitivePartSchema.safeParse(spec);
    if (!schemaCheck.success) {
      throw new Error(schemaCheck.error.issues[0]?.message ?? "几何参数校验未通过。");
    }

    let joint: Parameters<typeof buildPrimitivePartPackage>[0]["joint"] = { type: "fixed" };
    if (jointType !== "fixed") {
      const min = Number(rangeMin);
      const max = Number(rangeMax);
      if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
        throw new Error("关节下限必须小于上限，且均为有限数值。");
      }
      joint =
        jointType === "slide"
          ? { type: "slide", unit: "mm", axis: AXIS_VEC[jointAxis], range: [min, max] }
          : { type: "hinge", unit: "deg", axis: AXIS_VEC[jointAxis], range: [min, max] };
    }

    let behavior: Parameters<typeof buildPrimitivePartPackage>[0]["behavior"];
    if (bindBehavior) {
      if (spec.shape === "lead_screw") behavior = { kind: "lead_screw", leadMmPerRev: spec.leadMm };
      else if (spec.shape === "servo_motor_body") {
        behavior = { kind: "servo_motor", ratedPowerW: 400, ratedTorqueNm: 1.27, ratedSpeedRpm: 3000, rotorInertiaKgM2: 0.000026 };
      } else {
        behavior = { kind: "moving_table", massKg: parsePos(massKgText, "移动质量") };
      }
    }

    return { spec, joint, behavior };
  }

  // Real-time physical preview (dimensions, mass, principal inertia, mount count, live validation)
  const livePreview = useMemo(() => {
    try {
      const draft = buildValidatedDraft();
      const previewPkg = buildPrimitivePartPackage({
        manufacturer: manufacturer.trim() || "标准基本件库",
        model: model.trim() || DEFAULT_NAMES[shape],
        revision: revision.trim() || "P1",
        primitive: draft.spec,
        joint: draft.joint,
        behavior: draft.behavior,
      });
      const boundsMm = primitiveBoundingBoxMm(draft.spec);
      const massKg = estimatePackagePhysicsMassKg(previewPkg);
      const inertiaE4 = estimatePrincipalInertiaE4(draft.spec, massKg, boundsMm);
      const mountCount = previewPkg.mechanics?.kind === "part" ? previewPkg.mechanics.outputs.length : 0;
      const warnings: string[] = [];
      if (draft.spec.shape === "tube" && draft.spec.outerRadiusMm - draft.spec.innerRadiusMm < 1.5) {
        warnings.push("管壁较薄 (<1.5 mm)，请注意结构刚度。");
      }
      if (draft.spec.shape === "angle_bracket" && draft.spec.thicknessMm >= Math.min(draft.spec.legAMm, draft.spec.legBMm) * 0.5) {
        warnings.push("角件壁厚接近支腿长度，建议适当减小板厚。");
      }
      if (draft.spec.shape === "bearing_pillow" && draft.spec.boreDiameterMm >= Math.min(draft.spec.depthMm, draft.spec.heightMm) * 0.85) {
        warnings.push("轴承孔径接近支座外缘尺寸，建议加大支座宽高。");
      }
      if (draft.spec.shape === "linear_rail_block" && draft.spec.blockLengthMm >= draft.spec.railLengthMm) {
        warnings.push("滑块长度已不小于导轨全长，可用行程将受限。");
      }
      return {
        ok: true as const,
        boundsMm,
        massKg,
        inertiaE4,
        mountCount,
        warnings,
      };
    } catch (cause) {
      return {
        ok: false as const,
        message: cause instanceof Error ? cause.message : "请检查当前参数。",
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    shape,
    manufacturer,
    model,
    revision,
    finish,
    axis,
    dimA,
    dimB,
    dimC,
    dimD,
    dimE,
    series,
    jointType,
    jointAxis,
    rangeMin,
    rangeMax,
    bindBehavior,
    massKgText,
    extModelId,
    extMeshPath,
    extUnitScale,
  ]);

  function submit() {
    setError("");
    try {
      const draft = buildValidatedDraft();
      const pkg = buildPrimitivePartPackage({
        manufacturer,
        model,
        revision,
        primitive: draft.spec,
        joint: draft.joint,
        behavior: draft.behavior,
      });
      onCreate(pkg);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建参数化基本件失败。");
    }
  }

  const geometryEntries = Object.entries(PRIMITIVE_SHAPE_LABELS).filter(([, m]) => m.group === "geometry");
  const industrialEntries = Object.entries(PRIMITIVE_SHAPE_LABELS).filter(([, m]) => m.group === "industrial");
  const meshEntries = Object.entries(PRIMITIVE_SHAPE_LABELS).filter(([, m]) => m.group === "mesh");
  const activeShapeMeta = PRIMITIVE_SHAPE_LABELS[shape];
  const activeFinishMeta = FINISH_OPTIONS.find((f) => f.value === finish);

  return (
    <section aria-label="创建参数化三维基本件" className="min-w-0 space-y-3.5 text-xs">
      {/* 1. Intuitive Visual Shape Quick Cards */}
      <div className="space-y-3 rounded-xl border border-border/80 bg-background/45 p-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
            <span>基础几何原语</span>
            <span className="mono text-[10px] opacity-75">{geometryEntries.length} 类</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
            {geometryEntries.map(([id]) => {
              const kind = id as ShapeKind;
              const active = shape === kind;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => switchShape(kind)}
                  className={`flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center transition-colors ${
                    active
                      ? "border-primary bg-primary/15 text-primary shadow-sm ring-1 ring-primary/40"
                      : "border-border/80 bg-background/60 text-foreground/85 hover:border-primary/45 hover:bg-accent/40"
                  }`}
                >
                  <SandboxBlockIcon shape={kind} finish={active ? finish : undefined} className="size-6" />
                  <span className="line-clamp-1 text-[11px] font-medium">{SHORT_SHAPE_LABELS[kind]}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
            <span>标准机械件 &amp; 外部三维网格</span>
            <span className="mono text-[10px] opacity-75">{industrialEntries.length + meshEntries.length} 类</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
            {[...industrialEntries, ...meshEntries].map(([id]) => {
              const kind = id as ShapeKind;
              const active = shape === kind;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => switchShape(kind)}
                  className={`flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center transition-colors ${
                    active
                      ? "border-primary bg-primary/15 text-primary shadow-sm ring-1 ring-primary/40"
                      : "border-border/80 bg-background/60 text-foreground/85 hover:border-primary/45 hover:bg-accent/40"
                  }`}
                >
                  <SandboxBlockIcon shape={kind} finish={active ? finish : undefined} className="size-6" />
                  <span className="line-clamp-1 text-[11px] font-medium">{SHORT_SHAPE_LABELS[kind]}</span>
                </button>
              );
            })}
          </div>
        </div>

        {activeShapeMeta && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/[0.06] px-2.5 py-1.5 text-[11px]">
            <span className="font-medium text-primary">{activeShapeMeta.label}</span>
            <span className="text-muted-foreground">{activeShapeMeta.hint}</span>
          </div>
        )}
      </div>

      {/* 2. Live Physical Estimation & Validation Preview Card */}
      <div
        aria-live="polite"
        className={`rounded-xl border p-3 transition-colors ${
          livePreview.ok
            ? livePreview.warnings.length > 0
              ? "border-amber-500/40 bg-amber-500/[0.06]"
              : "border-emerald-500/35 bg-emerald-500/[0.05]"
            : "border-destructive/45 bg-destructive/[0.08]"
        }`}
      >
        {livePreview.ok ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SandboxBlockIcon shape={shape} finish={finish} className="size-7 rounded-md border border-white/10 bg-background/70 p-1" />
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <span>{model.trim() || DEFAULT_NAMES[shape]}</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      <CheckCircle2 className="size-3" /> 参数合法
                    </span>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {activeFinishMeta?.label ?? finish}（{activeFinishMeta?.densityHint ?? "标准密度"}）· 自动生成 {livePreview.mountCount} 个标准安装面
                  </div>
                </div>
              </div>
              <span className="rounded border border-white/10 bg-background/60 px-2 py-0.5 text-[10px] text-muted-foreground">
                按当前几何与材料密度实时估算
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-border/75 bg-background/65 px-2.5 py-2">
                <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                  <Ruler className="size-3 text-primary" /> 包络尺寸 (X × Y × Z)
                </div>
                <div className="mono mt-1 text-xs font-semibold text-foreground">
                  {livePreview.boundsMm.map((v) => Number(v.toFixed(1))).join(" × ")} mm
                </div>
              </div>

              <div className="rounded-lg border border-border/75 bg-background/65 px-2.5 py-2">
                <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                  <Scale className="size-3 text-primary" /> 估算质量
                </div>
                <div className="mono mt-1 text-xs font-semibold text-foreground">
                  {livePreview.massKg >= 1
                    ? `${livePreview.massKg.toFixed(2)} kg`
                    : `${Math.round(livePreview.massKg * 1000)} g (${livePreview.massKg.toFixed(3)} kg)`}
                </div>
              </div>

              <div className="rounded-lg border border-border/75 bg-background/65 px-2.5 py-2">
                <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                  <Gauge className="size-3 text-primary" /> 主转动惯量 (×10⁻⁴ kg·m²)
                </div>
                <div className="mono mt-1 text-[11px] font-semibold text-foreground">
                  Ix {livePreview.inertiaE4.ix.toFixed(2)} · Iy {livePreview.inertiaE4.iy.toFixed(2)} · Iz {livePreview.inertiaE4.iz.toFixed(2)}
                </div>
              </div>
            </div>

            {livePreview.warnings.length > 0 && (
              <div className="flex flex-col gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                {livePreview.warnings.map((w) => (
                  <div key={w} className="flex items-center gap-1.5">
                    <AlertTriangle className="size-3.5 shrink-0 text-amber-400" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-destructive">
            <AlertTriangle className="size-4 shrink-0" />
            <span>实时参数校验提示：{livePreview.message}</span>
          </div>
        )}
      </div>

      {/* 3. Essential Fields: Name & Material */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label>
          <span className="field-label">零件名称</span>
          <Input className="h-8 text-xs" value={model} onChange={(e) => setModel(e.target.value)} />
        </label>
        <label>
          <span className="field-label">
            <span>表面材质与密度</span>
            {activeFinishMeta && (
              <span className="inline-flex items-center gap-1 text-[10px] font-normal text-muted-foreground">
                <span
                  className="inline-block size-2.5 rounded-full border border-white/25"
                  style={{ backgroundColor: activeFinishMeta.swatch }}
                />
                {activeFinishMeta.densityHint}
              </span>
            )}
          </span>
          <select
            aria-label="表面材质"
            className="h-8 w-full rounded-md border bg-background px-2 text-xs"
            value={finish}
            onChange={(e) => setFinish(e.target.value as PrimitiveFinish)}
          >
            {FINISH_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label} ({f.densityHint})
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* 4. Dynamic Dimension Controls */}
      <div className="grid gap-2 rounded-xl border border-border/80 bg-background/50 p-3 sm:grid-cols-4">
        {shape === "extrusion_profile" && (
          <label>
            <span className="field-label">型材截面规格</span>
            <select
              className="h-8 w-full rounded border bg-background px-2 text-xs"
              value={series}
              onChange={(e) => setSeries(e.target.value as ExtrusionSeries)}
            >
              {(["2020", "2040", "2080", "4040", "4080"] as const).map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
        )}

        {(shape === "cylinder" || shape === "tube" || shape === "cone" || shape === "extrusion_profile" || shape === "linear_rail_block" || shape === "lead_screw" || shape === "servo_motor_body" || shape === "bearing_pillow") && (
          <label>
            <span className="field-label">延伸主轴向</span>
            <select
              className="h-8 w-full rounded border bg-background px-2 text-xs"
              value={axis}
              onChange={(e) => setAxis(e.target.value as AxisDir)}
            >
              <option value="x">X 轴方向</option>
              <option value="y">Y 轴方向</option>
              <option value="z">Z 轴垂直</option>
            </select>
          </label>
        )}

        {shape === "external_mesh" && (
          <div className="space-y-2 border-b pb-2 sm:col-span-4">
            <input
              ref={fileRef}
              type="file"
              accept=".stl,.obj,.glb,.gltf"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void handleExternalMeshFile(file);
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                <FileUp />
                选择 .STL / .OBJ / .GLB 文件
              </Button>
              {extMeshPath && <span className="text-primary">已加载：{extMeshPath}</span>}
              <label className="ml-auto flex items-center gap-1.5">
                <span>单位转毫米倍率</span>
                <Input className="mono h-7 w-20 text-xs" value={extUnitScale} onChange={(e) => setExtUnitScale(e.target.value)} />
              </label>
            </div>
          </div>
        )}

        <label>
          <span className="field-label">
            {shape === "box" || shape === "plate" || shape === "external_mesh" ? "宽 X (mm)"
              : shape === "sphere" ? "球半径 R (mm)"
              : shape === "angle_bracket" ? "角件宽 X (mm)"
              : shape === "linear_rail_block" ? "导轨总长 (mm)"
              : shape === "servo_motor_body" ? "法兰方宽 (mm)"
              : shape === "spindle_cutter" ? "主轴直径 (mm)"
              : shape === "bearing_pillow" ? "座体厚度 (mm)"
              : "长度 (mm)"}
          </span>
          <Input type="number" min="0.1" step="any" className="mono h-8 text-xs" value={dimA} onChange={(e) => setDimA(e.target.value)} />
        </label>

        {shape !== "extrusion_profile" && shape !== "sphere" && (
          <label>
            <span className="field-label">
              {shape === "box" || shape === "plate" || shape === "bearing_pillow" || shape === "external_mesh" ? "深 Y (mm)"
                : shape === "cylinder" ? "半径 (mm)"
                : shape === "cone" ? "底半径 (mm)"
                : shape === "tube" ? "外半径 (mm)"
                : shape === "angle_bracket" ? "底腿长 A (mm)"
                : shape === "linear_rail_block" ? "导轨宽 (mm)"
                : shape === "lead_screw" ? "公称直径 (mm)"
                : shape === "servo_motor_body" ? "机身长度 (mm)"
                : "主轴长度 (mm)"}
            </span>
            <Input type="number" min="0.1" step="any" className="mono h-8 text-xs" value={dimB} onChange={(e) => setDimB(e.target.value)} />
          </label>
        )}

        {(shape === "box" || shape === "tube" || shape === "cone" || shape === "plate" || shape === "angle_bracket" || shape === "linear_rail_block" || shape === "bearing_pillow" || shape === "external_mesh") && (
          <label>
            <span className="field-label">
              {shape === "box" || shape === "bearing_pillow" || shape === "external_mesh" ? "高 Z (mm)"
                : shape === "cone" ? "顶半径 (mm)"
                : shape === "plate" ? "厚度 Z (mm)"
                : shape === "tube" ? "内半径 (mm)"
                : shape === "angle_bracket" ? "立腿高 B (mm)"
                : "滑块长 (mm)"}
            </span>
            <Input type="number" min={shape === "cone" ? "0" : "0.1"} step="any" className="mono h-8 text-xs" value={dimC} onChange={(e) => setDimC(e.target.value)} />
          </label>
        )}

        {(shape === "linear_rail_block" || shape === "lead_screw" || shape === "servo_motor_body" || shape === "spindle_cutter" || shape === "bearing_pillow") && (
          <label>
            <span className="field-label">
              {shape === "lead_screw" ? "导程 (mm/rev)"
                : shape === "servo_motor_body" ? "出轴长 (mm)"
                : shape === "spindle_cutter" ? "刀具伸出 (mm)"
                : shape === "bearing_pillow" ? "内孔径 (mm)"
                : "滑块宽 (mm)"}
            </span>
            <Input type="number" min="0.1" step="any" className="mono h-8 text-xs" value={dimD} onChange={(e) => setDimD(e.target.value)} />
          </label>
        )}

        {(shape === "angle_bracket" || shape === "linear_rail_block" || shape === "servo_motor_body" || shape === "spindle_cutter") && (
          <label>
            <span className="field-label">
              {shape === "angle_bracket" ? "壁厚 (mm)"
                : shape === "servo_motor_body" ? "轴径 (mm)"
                : shape === "spindle_cutter" ? "刀径 (mm)"
                : "组合总高 (mm)"}
            </span>
            <Input type="number" min="0.1" step="any" className="mono h-8 text-xs" value={dimE} onChange={(e) => setDimE(e.target.value)} />
          </label>
        )}
      </div>

      {/* 5. Collapsible Motion Joint Settings */}
      <details className="rounded-xl border border-border/80 bg-background/40 p-2.5 text-xs">
        <summary className="cursor-pointer select-none font-medium text-foreground">
          运动关节（当前：{jointType === "fixed" ? "固定不动" : jointType === "slide" ? "直线滑动" : "旋转关节"}）
        </summary>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-4">
          <label>
            <span className="field-label">关节副类型</span>
            <select
              aria-label="可动关节副类型"
              className="h-8 w-full rounded border bg-background px-2 text-xs"
              value={jointType}
              onChange={(e) => setJointType(e.target.value as "fixed" | "slide" | "hinge")}
            >
              <option value="fixed">固定不动</option>
              <option value="slide">直线滑动 · mm</option>
              <option value="hinge">旋转关节 · °</option>
            </select>
          </label>
          {jointType !== "fixed" && (
            <>
              <label>
                <span className="field-label">运动方向轴</span>
                <select
                  className="h-8 w-full rounded border bg-background px-2 text-xs"
                  value={jointAxis}
                  onChange={(e) => setJointAxis(e.target.value as AxisDir)}
                >
                  <option value="x">X 轴</option>
                  <option value="y">Y 轴</option>
                  <option value="z">Z 轴</option>
                </select>
              </label>
              <label>
                <span className="field-label">下限 ({jointType === "slide" ? "mm" : "°"})</span>
                <Input type="number" className="mono h-8 text-xs" value={rangeMin} onChange={(e) => setRangeMin(e.target.value)} />
              </label>
              <label>
                <span className="field-label">上限 ({jointType === "slide" ? "mm" : "°"})</span>
                <Input type="number" className="mono h-8 text-xs" value={rangeMax} onChange={(e) => setRangeMax(e.target.value)} />
              </label>
            </>
          )}
        </div>
      </details>

      {/* 6. Collapsible Engineering Metadata & Modelica Binding */}
      <details className="rounded-xl border border-border/80 bg-background/40 p-2.5 text-xs">
        <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground">
          高级工程属性（品牌 / 修订 / Modelica 绑定）
        </summary>
        <div className="mt-2.5 space-y-2.5">
          <div className="grid gap-2 sm:grid-cols-2">
            <label>
              <span className="field-label">系列 / 制造方</span>
              <Input className="h-8 text-xs" value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} />
            </label>
            <label>
              <span className="field-label">修订号</span>
              <Input className="h-8 text-xs" value={revision} onChange={(e) => setRevision(e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background/50 px-2.5 py-2">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={bindBehavior}
                onChange={(e) => setBindBehavior(e.target.checked)}
              />
              <span>绑定 Modelica 动力学行为（供闭环仿真复用）</span>
            </label>
            {bindBehavior && shape !== "lead_screw" && shape !== "servo_motor_body" && (
              <label className="flex items-center gap-1.5">
                <span>移动质量 (kg)</span>
                <Input type="number" step="0.1" className="mono h-7 w-20 text-xs" value={massKgText} onChange={(e) => setMassKgText(e.target.value)} />
              </label>
            )}
          </div>
        </div>
      </details>

      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Box className="size-3.5 text-primary" />
        创建后自动生成六面标准安装点，可直接与现有零件吸附拼装。
      </p>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-2 border-t border-border/75 bg-card/95 px-1 py-2.5 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={!livePreview.ok} onClick={submit}>
            <PackagePlus />
            {submitLabel}
          </Button>
          {onCancel && (
            <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
              取消
            </Button>
          )}
        </div>
        {livePreview.ok && (
          <span className="mono text-[11px] text-muted-foreground">
            {livePreview.massKg.toFixed(3)} kg · {livePreview.mountCount} 面
          </span>
        )}
      </div>
    </section>
  );
}
