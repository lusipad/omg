/**
 * ModuleScene — 参数化三维示意组件（命令式 Three.js + OrbitControls）。
 *
 * 依据模块类型与配置参数实时构建三类机电模块的示意模型：
 *  - linear_axis  丝杠直线进给轴：床身 / 导轨 / 丝杠 / 滑台
 *  - rotary_joint 伺服减速旋转关节：基座 / 关节 / 连杆 / 法兰
 *  - drive_wheel  电机减速驱动轮：电机 / 减速器 / 轮毂 / 轮胎
 *
 * 注意：模型仅按配置做视觉比例缩放，用于方案沟通，非制造级 CAD。
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { AlertTriangle, Box, Grid3x3, Loader2, Move3d, Pause, Play, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

export type ModuleKey = "linear_axis" | "rotary_joint" | "drive_wheel";

export interface ModuleSceneProps {
  moduleKey: ModuleKey;
  configuration: Record<string, number>;
  instanceName?: string;
  className?: string;
}

const ACCENT = 0xff7438;
const ACCENT_CSS = "hsl(var(--primary))";
const BG_COLOR = "#101318";
const DPR_CAP = 2;

const MODULE_LABEL: Record<ModuleKey, string> = {
  linear_axis: "丝杠直线进给轴",
  rotary_joint: "伺服减速旋转关节",
  drive_wheel: "电机减速驱动轮",
};

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function cfgNum(configuration: Record<string, number>, key: string, fallback: number): number {
  const v = configuration[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function fmtNum(v: number, digits = 2): string {
  return String(Number(v.toFixed(digits)));
}

/** 汇总某模块在 HTML 面板中展示的关键尺寸（仅展示，不重复计算逻辑）。 */
function specLines(moduleKey: ModuleKey, c: Record<string, number>): Array<{ label: string; value: string }> {
  switch (moduleKey) {
    case "linear_axis":
      return [
        { label: "有效行程", value: `${fmtNum(cfgNum(c, "travelMm", 500), 0)} mm` },
        { label: "丝杠导程", value: `${fmtNum(cfgNum(c, "leadMm", 10), 1)} mm/rev` },
        { label: "最大速度", value: `${fmtNum(cfgNum(c, "maxSpeedMmS", 250), 0)} mm/s` },
      ];
    case "rotary_joint":
      return [
        { label: "等效负载", value: `${fmtNum(cfgNum(c, "loadKg", 12), 1)} kg` },
        { label: "质心半径", value: `${fmtNum(cfgNum(c, "centerOfMassM", 0.45), 2)} m` },
        { label: "减速比", value: `${fmtNum(cfgNum(c, "gearRatio", 80), 0)} : 1` },
      ];
    case "drive_wheel":
      return [
        { label: "轮半径", value: `${fmtNum(cfgNum(c, "wheelRadiusM", 0.1), 3)} m` },
        { label: "最高车速", value: `${fmtNum(cfgNum(c, "maxSpeedMS", 1.2), 1)} m/s` },
        { label: "减速比", value: `${fmtNum(cfgNum(c, "gearRatio", 30), 0)} : 1` },
      ];
  }
}

// ---------------------------------------------------------------------------
// 构建上下文：统一登记可释放资源与可做线框切换的材质
// ---------------------------------------------------------------------------

interface BuildContext {
  disposables: Array<{ dispose(): void }>;
  paintables: THREE.MeshStandardMaterial[];
  track<T extends { dispose(): void }>(res: T): T;
  mat(color: number, opts?: { metalness?: number; roughness?: number; emissive?: number }): THREE.MeshStandardMaterial;
}

function createBuildContext(): BuildContext {
  const disposables: Array<{ dispose(): void }> = [];
  const paintables: THREE.MeshStandardMaterial[] = [];
  const track = <T extends { dispose(): void }>(res: T): T => {
    disposables.push(res);
    return res;
  };
  const mat: BuildContext["mat"] = (color, opts = {}) => {
    const m = new THREE.MeshStandardMaterial({
      color,
      metalness: opts.metalness ?? 0.35,
      roughness: opts.roughness ?? 0.55,
      emissive: opts.emissive ?? 0x000000,
    });
    paintables.push(m);
    disposables.push(m);
    return m;
  };
  return { disposables, paintables, track, mat };
}

type Axis = "x" | "y" | "z";

function box(ctx: BuildContext, w: number, h: number, d: number, material: THREE.Material): THREE.Mesh {
  const geo = ctx.track(new THREE.BoxGeometry(w, h, d));
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function cyl(
  ctx: BuildContext,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  material: THREE.Material,
  axis: Axis = "y",
  segments = 40,
): THREE.Mesh {
  const geo = ctx.track(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments));
  if (axis === "x") geo.rotateZ(Math.PI / 2);
  if (axis === "z") geo.rotateX(Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 简洁尺寸线：主线 + 两端刻度，返回中点锚点供 HTML 标签跟随。 */
function makeDimension(
  ctx: BuildContext,
  from: THREE.Vector3,
  to: THREE.Vector3,
): { object: THREE.LineSegments; anchor: THREE.Object3D } {
  const dir = to.clone().sub(from).normalize();
  const perp = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0));
  if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1);
  perp.normalize().multiplyScalar(0.07);
  const pts = [
    from.clone(), to.clone(),
    from.clone().sub(perp), from.clone().add(perp),
    to.clone().sub(perp), to.clone().add(perp),
  ];
  const geo = ctx.track(new THREE.BufferGeometry().setFromPoints(pts));
  const material = ctx.track(new THREE.LineBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.9 }));
  const object = new THREE.LineSegments(geo, material);
  const anchor = new THREE.Object3D();
  anchor.position.copy(from).lerp(to, 0.5);
  return { object, anchor };
}

interface BuiltModule {
  root: THREE.Group;
  /** t 为运动累计时间（暂停时冻结），dt 为帧间隔，playing 表示是否在播放。 */
  animate: (t: number, dt: number, playing: boolean) => void;
  labelAnchor: THREE.Object3D;
  labelText: string;
}

// ---------------------------------------------------------------------------
// 三类参数化模型构建
// ---------------------------------------------------------------------------

function buildLinearAxis(ctx: BuildContext, c: Record<string, number>): BuiltModule {
  const travelMm = THREE.MathUtils.clamp(cfgNum(c, "travelMm", 500), 10, 10000);
  const leadMm = THREE.MathUtils.clamp(cfgNum(c, "leadMm", 10), 0.5, 100);
  const len = THREE.MathUtils.clamp(travelMm / 1000, 0.4, 3.6);

  const root = new THREE.Group();
  const bedMat = ctx.mat(0x465463, { metalness: 0.45, roughness: 0.5 });
  const steelMat = ctx.mat(0x8a97a6, { metalness: 0.65, roughness: 0.35 });
  const screwMat = ctx.mat(0xb8c4d0, { metalness: 0.8, roughness: 0.25 });
  const accentMat = ctx.mat(ACCENT, { metalness: 0.25, roughness: 0.4, emissive: 0x481700 });

  const bed = box(ctx, len + 0.7, 0.2, 0.95, bedMat);
  bed.position.y = 0.34;
  root.add(bed);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const foot = box(ctx, 0.2, 0.24, 0.2, bedMat);
      foot.position.set(sx * (len / 2 + 0.2), 0.12, sz * 0.32);
      root.add(foot);
    }
  }

  for (const sz of [-1, 1]) {
    const rail = box(ctx, len + 0.3, 0.09, 0.13, steelMat);
    rail.position.set(0, 0.485, sz * 0.28);
    root.add(rail);
  }

  const screw = cyl(ctx, 0.055, 0.055, len, screwMat, "x");
  screw.position.set(0, 0.53, 0);
  root.add(screw);
  for (const sx of [-1, 1]) {
    const support = box(ctx, 0.16, 0.26, 0.32, bedMat);
    support.position.set(sx * (len / 2 + 0.12), 0.57, 0);
    root.add(support);
  }
  const motor = cyl(ctx, 0.14, 0.14, 0.3, bedMat, "x");
  motor.position.set(-(len / 2 + 0.36), 0.53, 0);
  root.add(motor);
  const motorRing = cyl(ctx, 0.15, 0.15, 0.04, accentMat, "x");
  motorRing.position.set(-(len / 2 + 0.22), 0.53, 0);
  root.add(motorRing);

  const table = new THREE.Group();
  const plate = box(ctx, 0.55, 0.09, 0.78, accentMat);
  plate.position.y = 0.655;
  table.add(plate);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const slider = box(ctx, 0.2, 0.08, 0.16, steelMat);
      slider.position.set(sx * 0.18, 0.57, sz * 0.28);
      table.add(slider);
    }
  }
  const nut = box(ctx, 0.18, 0.15, 0.18, screwMat);
  nut.position.set(0, 0.53, 0);
  table.add(nut);
  root.add(table);

  const dim = makeDimension(
    ctx,
    new THREE.Vector3(-len / 2, 0.5, 0.62),
    new THREE.Vector3(len / 2, 0.5, 0.62),
  );
  root.add(dim.object, dim.anchor);

  const amplitude = Math.max(len / 2 - 0.42, 0.05);
  const period = 4;
  const animate: BuiltModule["animate"] = (t) => {
    const x = amplitude * Math.sin((t * Math.PI * 2) / period);
    table.position.x = x;
    const revolutions = (x * (travelMm / len)) / leadMm;
    screw.rotation.x = revolutions * Math.PI * 2;
    motor.rotation.x = screw.rotation.x;
  };

  return {
    root,
    animate,
    labelAnchor: dim.anchor,
    labelText: `有效行程 ${fmtNum(travelMm, 0)} mm`,
  };
}

function buildRotaryJoint(ctx: BuildContext, c: Record<string, number>): BuiltModule {
  const comM = THREE.MathUtils.clamp(cfgNum(c, "centerOfMassM", 0.45), 0.01, 5);
  const loadKg = THREE.MathUtils.clamp(cfgNum(c, "loadKg", 12), 0.01, 2000);
  const gearRatio = THREE.MathUtils.clamp(cfgNum(c, "gearRatio", 80), 1, 1000);
  const armLen = THREE.MathUtils.clamp(comM * 1.6, 0.5, 2.4);
  const visRatio = Math.min(Math.max(gearRatio, 2), 10);

  const root = new THREE.Group();
  const baseMat = ctx.mat(0x2b3442, { metalness: 0.5, roughness: 0.5 });
  const housingMat = ctx.mat(0x8a97a6, { metalness: 0.65, roughness: 0.35 });
  const accentMat = ctx.mat(ACCENT, { metalness: 0.25, roughness: 0.4, emissive: 0x481700 });
  const payloadMat = ctx.mat(0xd8b36a, { metalness: 0.2, roughness: 0.6 });

  const base = cyl(ctx, 0.62, 0.7, 0.18, baseMat);
  base.position.y = 0.09;
  root.add(base);
  const pedestal = cyl(ctx, 0.42, 0.5, 0.35, baseMat);
  pedestal.position.y = 0.355;
  root.add(pedestal);

  const yaw = new THREE.Group();
  yaw.position.y = 0.53;
  root.add(yaw);

  const housing = cyl(ctx, 0.36, 0.4, 0.42, housingMat);
  housing.position.y = 0.21;
  yaw.add(housing);
  const jointRing = ctx.track(new THREE.TorusGeometry(0.37, 0.03, 16, 48));
  const ring = new THREE.Mesh(jointRing, accentMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.42;
  ring.castShadow = true;
  yaw.add(ring);

  const motor = cyl(ctx, 0.16, 0.16, 0.42, baseMat, "z");
  motor.position.set(0, 0.21, -0.58);
  yaw.add(motor);
  const motorShaft = cyl(ctx, 0.05, 0.05, 0.1, accentMat, "z");
  motorShaft.position.set(0, 0.21, -0.82);
  yaw.add(motorShaft);

  const armGroup = new THREE.Group();
  armGroup.position.y = 0.5;
  yaw.add(armGroup);
  const arm = box(ctx, armLen, 0.16, 0.22, housingMat);
  arm.position.set(armLen / 2, 0.08, 0);
  armGroup.add(arm);

  const flange = cyl(ctx, 0.17, 0.17, 0.1, accentMat);
  flange.position.set(armLen, 0.08, 0);
  armGroup.add(flange);
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    const bolt = cyl(ctx, 0.018, 0.018, 0.12, baseMat, "y", 12);
    bolt.position.set(armLen + Math.cos(a) * 0.12, 0.08, Math.sin(a) * 0.12);
    armGroup.add(bolt);
  }
  const payloadSize = THREE.MathUtils.clamp(0.12 + Math.cbrt(loadKg) * 0.05, 0.15, 0.45);
  const payload = box(ctx, payloadSize, payloadSize, payloadSize, payloadMat);
  payload.position.set(armLen, 0.08 + 0.05 + payloadSize / 2, 0);
  armGroup.add(payload);

  const dim = makeDimension(
    ctx,
    new THREE.Vector3(0, 0.28, 0.42),
    new THREE.Vector3(armLen, 0.28, 0.42),
  );
  yaw.add(dim.object, dim.anchor);

  let shaftAngle = 0;
  const animate: BuiltModule["animate"] = (t, dt, playing) => {
    yaw.rotation.y = THREE.MathUtils.degToRad(75) * Math.sin((t * Math.PI * 2) / 5);
    if (playing) shaftAngle += dt * visRatio * 1.6;
    motorShaft.rotation.z = shaftAngle;
  };

  return {
    root,
    animate,
    labelAnchor: dim.anchor,
    labelText: `质心半径 ${fmtNum(comM, 2)} m`,
  };
}

function buildDriveWheel(ctx: BuildContext, c: Record<string, number>): BuiltModule {
  const wheelRadiusM = THREE.MathUtils.clamp(cfgNum(c, "wheelRadiusM", 0.1), 0.01, 2);
  const gearRatio = THREE.MathUtils.clamp(cfgNum(c, "gearRatio", 30), 1, 1000);
  const wheelR = THREE.MathUtils.clamp(wheelRadiusM * 6, 0.5, 1.7);
  const width = wheelR * 0.5;
  const visRatio = Math.min(Math.max(gearRatio, 2), 10);

  const root = new THREE.Group();
  const rubberMat = ctx.mat(0x1a1f26, { metalness: 0.05, roughness: 0.9 });
  const steelMat = ctx.mat(0x8a97a6, { metalness: 0.65, roughness: 0.35 });
  const baseMat = ctx.mat(0x2b3442, { metalness: 0.5, roughness: 0.5 });
  const accentMat = ctx.mat(ACCENT, { metalness: 0.25, roughness: 0.4, emissive: 0x481700 });

  const wheel = new THREE.Group();
  wheel.position.y = wheelR;
  root.add(wheel);

  const tire = cyl(ctx, wheelR, wheelR, width, rubberMat, "z", 56);
  wheel.add(tire);
  for (let i = 0; i < 18; i += 1) {
    const a = (i / 18) * Math.PI * 2;
    const tread = box(ctx, wheelR * 0.24, 0.05, width * 1.04, rubberMat);
    tread.position.set(Math.cos(a) * (wheelR + 0.01), Math.sin(a) * (wheelR + 0.01), 0);
    tread.rotation.z = a + Math.PI / 2;
    wheel.add(tread);
  }
  const rim = cyl(ctx, wheelR * 0.55, wheelR * 0.55, width * 0.82, steelMat, "z");
  wheel.add(rim);
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2;
    const spoke = box(ctx, wheelR * 0.5, wheelR * 0.1, width * 0.86, steelMat);
    spoke.position.set(Math.cos(a) * wheelR * 0.28, Math.sin(a) * wheelR * 0.28, 0);
    spoke.rotation.z = a;
    wheel.add(spoke);
  }
  const hubCap = cyl(ctx, wheelR * 0.18, wheelR * 0.18, width * 0.92, accentMat, "z");
  wheel.add(hubCap);

  const gearbox = box(ctx, wheelR * 0.7, wheelR * 0.7, 0.4, baseMat);
  gearbox.position.set(0, wheelR, width / 2 + 0.24);
  root.add(gearbox);
  const motor = cyl(ctx, wheelR * 0.3, wheelR * 0.3, wheelR * 0.75, steelMat, "z");
  motor.position.set(0, wheelR, width / 2 + 0.44 + wheelR * 0.375);
  root.add(motor);
  const motorShaft = cyl(ctx, wheelR * 0.08, wheelR * 0.08, 0.12, accentMat, "z");
  motorShaft.position.set(0, wheelR, width / 2 + 0.5 + wheelR * 0.75);
  root.add(motorShaft);

  for (const sz of [-1, 1]) {
    const armLink = box(ctx, wheelR * 1.1, 0.08, 0.12, baseMat);
    armLink.position.set(0, wheelR + wheelR * 0.55, sz * (width / 2 - 0.02));
    armLink.rotation.z = 0.45;
    root.add(armLink);
  }
  const chassis = box(ctx, wheelR * 1.7, 0.09, width + 0.5, baseMat);
  chassis.position.y = wheelR * 2 + 0.42;
  root.add(chassis);

  const dim = makeDimension(
    ctx,
    new THREE.Vector3(wheelR + 0.45, 0, -width / 2 - 0.15),
    new THREE.Vector3(wheelR + 0.45, wheelR, -width / 2 - 0.15),
  );
  root.add(dim.object, dim.anchor);

  let wheelAngle = 0;
  let shaftAngle = 0;
  const animate: BuiltModule["animate"] = (_t, dt, playing) => {
    if (playing) {
      wheelAngle += dt * 1.4;
      shaftAngle += dt * 1.4 * visRatio;
    }
    wheel.rotation.z = -wheelAngle;
    motorShaft.rotation.z = -shaftAngle;
  };

  return {
    root,
    animate,
    labelAnchor: dim.anchor,
    labelText: `轮半径 ${fmtNum(wheelRadiusM, 3)} m`,
  };
}

function buildModule(moduleKey: ModuleKey, ctx: BuildContext, c: Record<string, number>): BuiltModule {
  switch (moduleKey) {
    case "linear_axis":
      return buildLinearAxis(ctx, c);
    case "rotary_joint":
      return buildRotaryJoint(ctx, c);
    case "drive_wheel":
      return buildDriveWheel(ctx, c);
  }
}

// ---------------------------------------------------------------------------
// React 组件
// ---------------------------------------------------------------------------

/** 暴露给按钮控件的会话句柄（不触发 React 重渲染）。 */
interface SceneSession {
  setPlaying(next: boolean): void;
  setWireframe(next: boolean): void;
  resetView(): void;
}

export default function ModuleScene({ moduleKey, configuration, instanceName, className }: ModuleSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<SceneSession | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(() => !prefersReducedMotion());
  const [isWireframe, setIsWireframe] = useState(false);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [justReset, setJustReset] = useState(false);

  const configKey = JSON.stringify(configuration ?? {});
  const sceneKey = `${moduleKey}:${configKey}`;
  const isReady = readyKey === sceneKey && !webglError;

  const isPlayingRef = useRef(isPlaying);
  const isWireframeRef = useRef(isWireframe);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    isWireframeRef.current = isWireframe;
  }, [isWireframe]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let active = true;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      queueMicrotask(() => {
        if (active) {
          setWebglError("当前浏览器或设备无法初始化 WebGL，三维示意预览不可用；参数与工程计算结果不受影响。");
        }
      });
      return () => {
        active = false;
      };
    }

    renderer.setClearColor(BG_COLOR);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BG_COLOR);
    scene.fog = new THREE.Fog(BG_COLOR, 14, 30);

    const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotate = false;
    controls.minDistance = 0.8;
    controls.maxDistance = 24;
    controls.maxPolarAngle = Math.PI * 0.52;

    const onControlStart = () => {
      if (active) setHasInteracted(true);
    };
    controls.addEventListener("start", onControlStart);

    const ctx = createBuildContext();
    const hemi = new THREE.HemisphereLight(0xdfeaf5, 0x1a2230, 1.1);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 1.9);
    key.position.set(5, 8, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -6;
    key.shadow.camera.right = 6;
    key.shadow.camera.top = 6;
    key.shadow.camera.bottom = -6;
    key.shadow.bias = -0.0004;
    scene.add(key);
    const rim = new THREE.DirectionalLight(ACCENT, 0.35);
    rim.position.set(-6, 3, -5);
    scene.add(rim);

    const grid = new THREE.GridHelper(24, 48, 0x737b89, 0x373d47);
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.35;
    ctx.track(gridMat);
    ctx.track(grid.geometry);
    scene.add(grid);
    const shadowPlane = new THREE.Mesh(
      ctx.track(new THREE.PlaneGeometry(24, 24)),
      ctx.track(new THREE.ShadowMaterial({ opacity: 0.35 })),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    const built = buildModule(moduleKey, ctx, configuration ?? {});
    for (const m of ctx.paintables) m.wireframe = isWireframeRef.current;
    scene.add(built.root);

    const bounds = new THREE.Box3().setFromObject(built.root);
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const homeTarget = sphere.center.clone().add(new THREE.Vector3(0, sphere.radius * 0.1, 0));
    const homePosition = homeTarget
      .clone()
      .add(new THREE.Vector3(1.1, 0.75, 1.5).normalize().multiplyScalar(sphere.radius * 2.2 + 0.9));
    camera.position.copy(homePosition);
    controls.target.copy(homeTarget);
    controls.update();

    const labelEl = labelRef.current;
    if (labelEl) labelEl.textContent = built.labelText;
    const proj = new THREE.Vector3();
    const updateLabel = () => {
      if (!labelEl) return;
      built.labelAnchor.getWorldPosition(proj);
      proj.project(camera);
      if (proj.z > 1 || proj.z < -1) {
        labelEl.style.display = "none";
        return;
      }
      labelEl.style.display = "block";
      labelEl.style.left = `${(proj.x * 0.5 + 0.5) * mount.clientWidth}px`;
      labelEl.style.top = `${(-proj.y * 0.5 + 0.5) * mount.clientHeight}px`;
    };

    const resize = () => {
      const w = mount.clientWidth || 1;
      const h = mount.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
      renderer.setSize(w, h, false);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(mount);
    resize();

    let playing = isPlayingRef.current;
    let motionTime = 0;
    let rafId = 0;
    let firstFrameNotified = false;
    const clock = new THREE.Clock();
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(clock.getDelta(), 0.05);
      if (playing) motionTime += dt;
      built.animate(motionTime, dt, playing);
      controls.update();
      updateLabel();
      renderer.render(scene, camera);
      if (!firstFrameNotified && active) {
        firstFrameNotified = true;
        setWebglError(null);
        setReadyKey(sceneKey);
      }
    };
    tick();

    sessionRef.current = {
      setPlaying(next) {
        playing = next;
      },
      setWireframe(next) {
        for (const m of ctx.paintables) m.wireframe = next;
      },
      resetView() {
        camera.position.copy(homePosition);
        controls.target.copy(homeTarget);
        controls.update();
      },
    };

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      observer.disconnect();
      controls.removeEventListener("start", onControlStart);
      controls.dispose();
      sessionRef.current = null;
      for (const d of ctx.disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
    // configuration 以序列化结果作为依赖，避免父组件内联对象导致频繁重建
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleKey, configKey]);

  const togglePlay = () => {
    const next = !isPlaying;
    sessionRef.current?.setPlaying(next);
    setIsPlaying(next);
  };
  const toggleWireframe = () => {
    const next = !isWireframe;
    sessionRef.current?.setWireframe(next);
    setIsWireframe(next);
  };
  const resetView = () => {
    sessionRef.current?.resetView();
    setJustReset(true);
    window.setTimeout(() => setJustReset(false), 900);
  };

  const title = `${MODULE_LABEL[moduleKey]}${instanceName ? ` · ${instanceName}` : ""}`;
  const specs = specLines(moduleKey, configuration ?? {});

  return (
    <div
      className={cn("engineering-grid relative w-full min-h-[320px] overflow-hidden", className)}
      style={{ backgroundColor: BG_COLOR }}
    >
      {webglError ? (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center"
        >
          <div className="max-w-md space-y-3 rounded-xl border border-border/80 bg-card/90 p-5 shadow-lg">
            <div className="mx-auto grid h-10 w-10 place-items-center rounded-lg border border-amber-400/35 bg-amber-500/12 text-amber-300">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="text-sm font-semibold text-foreground">{title}</div>
            <p className="text-xs leading-5 text-muted-foreground">{webglError}</p>
            <dl className="grid grid-cols-3 gap-2 border-t border-border/70 pt-3 text-left">
              {specs.map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="truncate text-[10px] text-muted-foreground">{item.label}</dt>
                  <dd className="mono mt-0.5 truncate text-xs font-medium tabular-nums text-foreground">{item.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      ) : (
        <>
          <div ref={mountRef} className="absolute inset-0" />

          {/* 加载占位层 */}
          {!isReady && (
            <div
              role="status"
              aria-label="正在初始化三维示意模型"
              className="engineering-grid absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-[#101318]/92 backdrop-blur-[2px]"
            >
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <div className="text-xs font-medium text-foreground">{title}</div>
              <p className="text-[11px] text-muted-foreground">正在构建参数化三维示意模型…</p>
            </div>
          )}

          {/* 跟随尺寸线的 HTML 标签 */}
          <div
            ref={labelRef}
            className="mono pointer-events-none absolute left-0 top-0 hidden whitespace-nowrap rounded border border-primary/45 bg-background/85 px-2 py-0.5 text-[11px] leading-4 tabular-nums"
            style={{
              transform: "translate(-50%, -160%)",
              color: ACCENT_CSS,
            }}
          />

          {/* 左上角规格信息面板 */}
          <div className="pointer-events-none absolute left-3 top-3 z-10 max-w-[calc(100%-24px)] rounded-lg border border-slate-400/20 bg-background/80 px-3 py-2 text-foreground shadow-md backdrop-blur-md">
            <div className="mb-1.5 truncate text-xs font-semibold text-primary">{title}</div>
            <dl className="space-y-0.5 text-[11px] leading-4">
              {specs.map((item) => (
                <div key={item.label} className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted-foreground">{item.label}</dt>
                  <dd className="mono font-medium tabular-nums text-foreground">{item.value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-1.5 border-t border-border/60 pt-1 text-[10px] text-muted-foreground">
              参数化示意模型 · 非制造级 CAD
            </div>
          </div>

          {/* 左下角互动提示徽标 */}
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute bottom-3 left-3 z-10 hidden items-center gap-1.5 rounded-full border border-slate-400/20 bg-background/75 px-2.5 py-1 text-[10px] text-muted-foreground backdrop-blur-md transition-opacity duration-300 sm:inline-flex",
              hasInteracted ? "opacity-55" : "opacity-95",
            )}
          >
            <Move3d className="h-3 w-3 shrink-0 text-primary" />
            <span>左键旋转 · 滚轮缩放 · 右键平移</span>
          </div>

          {/* 右下角控件栏：播放/暂停、镜头复位、线框/实体 */}
          <div className="absolute bottom-3 right-3 z-10 flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-pressed={isPlaying}
              className="inline-flex items-center gap-1.5 rounded-md border border-input bg-card/90 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur-md transition-colors hover:border-primary/45 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5 text-primary" /> : <Play className="h-3.5 w-3.5 text-primary" />}
              <span>{isPlaying ? "暂停运动" : "播放运动"}</span>
            </button>
            <button
              type="button"
              onClick={resetView}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium shadow-sm backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                justReset
                  ? "border-primary/50 bg-primary/20 text-primary"
                  : "border-input bg-card/90 text-foreground hover:border-primary/45 hover:bg-card",
              )}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>复位视角</span>
            </button>
            <button
              type="button"
              onClick={toggleWireframe}
              aria-pressed={isWireframe}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium shadow-sm backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isWireframe
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-input bg-card/90 text-foreground hover:border-primary/45 hover:bg-card",
              )}
            >
              {isWireframe ? <Box className="h-3.5 w-3.5" /> : <Grid3x3 className="h-3.5 w-3.5" />}
              <span>{isWireframe ? "实体显示" : "线框显示"}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
