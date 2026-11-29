import { parseMechanicalAssembly, type MechanicalAssembly } from "./mechanical-assembly";
import { buildPrimitivePartPackage, packageKey } from "./twin-device";
import { emptyWorkspace, installPackage, type TwinWorkspace } from "./twin-simulation";

const Q_ID: [number, number, number, number] = [1, 0, 0, 0];

/**
 * L3 工业永磁同步伺服电机（10极12槽）+ 滚珠丝杠双导轨直线模组 —— 三维内部解剖总成
 *
 * 外壳与机座标注为 `layer:skeleton`，在 3D 视口开启「透视力流 (X-Ray)」时自动变为 22% 半透明玻璃态；
 * 内部硅钢定子冲片、6 相集中绕组紫铜线圈、PT1000 测温探头、表贴式汝铁硼转子磁钢、前角接触/后深沟球轴承、
 * 失电电磁抱闸（励磁轭 + 摩擦片）、23-bit 光学编码器码盘与读数头、双膜片弹性联轴器及丝杠螺母副保持清晰实体高亮，
 * 并支持 0~100% 径向+轴向四级爆炸拆解与运动联动（转子磁钢、码盘、联轴器、丝杠随工作台同步旋转）。
 */
export function buildL3PmsmCutawayDriveTemplate(): { workspace: TwinWorkspace; assembly: MechanicalAssembly } {
  const coilAngles = [0, 1, 2, 3, 4, 5].map((k) => (k * Math.PI) / 3);
  const coilPhaseNames = ["U+ 相集中绕组铜线圈", "V+ 相集中绕组铜线圈", "W+ 相集中绕组铜线圈", "U- 相集中绕组铜线圈", "V- 相集中绕组铜线圈", "W- 相集中绕组铜线圈"] as const;
  const coilRadiusMm = 25.5;

  // 1. 精密铸铁一体基座床身 (Z = [-9, +9], 中心 Z = 0)
  const pkgBed = buildPrimitivePartPackage({
    manufacturer: "构元智造",
    model: "一体研磨精密进给基座",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: {
      shape: "plate",
      widthMm: 480,
      depthMm: 148,
      thicknessMm: 18,
      cornerRadiusMm: 8,
      holeDiameterMm: 6.5,
      holeInsetMm: 14,
      finish: "anodized_black",
    },
    extraOutputs: [
      // 电机轴心位于 Z = +48 mm (距基座顶面 39 mm)
      { id: "motor_flange_mount", positionMm: [-126, 0, 48], quatWxyz: Q_ID },
      { id: "stator_shell_mount", positionMm: [-178, 0, 48], quatWxyz: Q_ID },
      { id: "stator_core_mount", positionMm: [-168, 0, 48], quatWxyz: Q_ID },
      { id: "rotor_shaft_mount", positionMm: [-168, 0, 48], quatWxyz: Q_ID },
      { id: "front_bearing_mount", positionMm: [-136, 0, 48], quatWxyz: Q_ID },
      { id: "rear_bearing_mount", positionMm: [-200, 0, 48], quatWxyz: Q_ID },
      { id: "brake_yoke_mount", positionMm: [-212, 0, 48], quatWxyz: Q_ID },
      { id: "encoder_head_mount", positionMm: [-229, 0, 69.5], quatWxyz: Q_ID },
      { id: "encoder_cover_mount", positionMm: [-232, 0, 48], quatWxyz: Q_ID },
      { id: "bk12_mount", positionMm: [-82, 0, 9], quatWxyz: Q_ID },
      { id: "bf12_mount", positionMm: [204, 0, 9], quatWxyz: Q_ID },
      { id: "screw_mount", positionMm: [60, 0, 48], quatWxyz: Q_ID },
      { id: "rail_py_mount", positionMm: [60, 48, 9], quatWxyz: Q_ID },
      { id: "rail_ny_mount", positionMm: [60, -48, 9], quatWxyz: Q_ID },
      { id: "scale_mount", positionMm: [60, -71, 16], quatWxyz: Q_ID },
    ],
  });

  // 2. 电机前端止口安装法兰与散热铝壳 (skeleton: 透视模式下自动半透明)
  const pkgMotorFlange = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "60法兰前端带止口安装端盖",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: { shape: "bearing_pillow", widthMm: 12, depthMm: 76, heightMm: 76, boreDiameterMm: 22, axis: "x", finish: "anodized_black" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgStatorHousing = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "挤压铝合金定子机壳套筒",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: { shape: "tube", outerRadiusMm: 38, innerRadiusMm: 33.5, lengthMm: 86, axis: "x", finish: "anodized_black" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
    extraOutputs: [
      { id: "fin_top", positionMm: [0, 0, 40.5], quatWxyz: Q_ID },
      { id: "fin_py", positionMm: [0, 40.5, 0], quatWxyz: Q_ID },
      { id: "fin_ny", positionMm: [0, -40.5, 0], quatWxyz: Q_ID },
      { id: "plug_pwr", positionMm: [16, 22, 41], quatWxyz: Q_ID },
      { id: "plug_enc", positionMm: [-20, -22, 41], quatWxyz: Q_ID },
    ],
  });

  const pkgCoolingFinH = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "轴向散热筋片 (顶)",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: { shape: "box", widthMm: 84, depthMm: 22, heightMm: 3.5, finish: "anodized_black" },
  });

  const pkgCoolingFinV = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "轴向散热筋片 (侧)",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: { shape: "box", widthMm: 84, depthMm: 3.5, heightMm: 22, finish: "anodized_black" },
  });

  const pkgAviationPlug = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "M16 防水航空插座",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: { shape: "cylinder", radiusMm: 7.5, lengthMm: 16, axis: "z", finish: "aluminum" },
  });

  const pkgEncoderCover = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "编码器防尘屏蔽尾罩",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: { shape: "tube", outerRadiusMm: 37, innerRadiusMm: 33, lengthMm: 22, axis: "x", finish: "spindle_red" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  // 3. 电机内部定子电磁铁芯、六组集中绕组紫铜线圈与 PT1000 铂热电阻 (actuator: 透视模式下实体高亮)
  const pkgStatorCore = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "0.35mm 无取向硅钢叠片定子铁芯",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "tube", outerRadiusMm: 32.5, innerRadiusMm: 20.5, lengthMm: 50, axis: "x", finish: "steel" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
    extraOutputs: [
      ...coilAngles.map((phi, idx) => ({
        id: `coil_slot_${idx + 1}`,
        positionMm: [0, Number((coilRadiusMm * Math.cos(phi)).toFixed(2)), Number((coilRadiusMm * Math.sin(phi)).toFixed(2))] as [number, number, number],
        quatWxyz: Q_ID,
      })),
      { id: "pt1000_slot", positionMm: [14, 18, 18], quatWxyz: Q_ID },
    ],
  });

  const pkgCopperCoil = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "H级漆包紫铜集中绕组线圈",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "cylinder", radiusMm: 5.2, lengthMm: 58, axis: "x", finish: "brass" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgPt1000Sensor = buildPrimitivePartPackage({
    manufacturer: "构元传感",
    model: "PT1000 绕组埋置热敏探头",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "cylinder", radiusMm: 2.2, lengthMm: 20, axis: "x", finish: "sensor_amber" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  // 4. 前后精密轴承、电磁失电抱闸定子轭与 23-bit 光学读数头
  const pkgFrontBearing = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "7001C 前角接触球轴承",
    revision: "L3-PMSM",
    locator: "layer:transmission",
    primitive: { shape: "tube", outerRadiusMm: 18, innerRadiusMm: 7.5, lengthMm: 9, axis: "x", finish: "steel" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgRearBearing = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "6000Z 后深沟球轴承",
    revision: "L3-PMSM",
    locator: "layer:transmission",
    primitive: { shape: "tube", outerRadiusMm: 16, innerRadiusMm: 7.5, lengthMm: 8, axis: "x", finish: "steel" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgBrakeYoke = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "24V 失电永磁抱闸励磁定子轭",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "tube", outerRadiusMm: 26, innerRadiusMm: 11, lengthMm: 10, axis: "x", finish: "spindle_red" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgEncoderHead = buildPrimitivePartPackage({
    manufacturer: "构元传感",
    model: "23-bit BiSS-C 光电扫描读数头",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "box", widthMm: 8, depthMm: 12, heightMm: 7, finish: "sensor_amber" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  // 5. 电机转子主轴总成 (hinge 旋转副，随滑台耦合同步旋转，携带转子铁芯、4极组 N42SH 磁瓦、抱闸摩擦盘、玻璃码盘、双膜片联轴器)
  const pkgRotorShaft = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "40Cr 调质精密转子阶梯轴",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "cylinder", radiusMm: 6.5, lengthMm: 132, axis: "x", finish: "steel" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
    joint: { type: "hinge", axis: [1, 0, 0], unit: "deg", range: [-36000, 36000] },
    behavior: {
      kind: "servo_motor",
      ratedPowerW: 400,
      ratedTorqueNm: 1.27,
      ratedSpeedRpm: 3000,
      rotorInertiaKgM2: 0.000026,
      motorRatedCurrentA: 2.8,
    },
    extraOutputs: [
      { id: "rotor_core_seat", positionMm: [0, 0, 0], quatWxyz: Q_ID },
      { id: "mag_zp", positionMm: [0, 0, 16], quatWxyz: Q_ID },
      { id: "mag_zn", positionMm: [0, 0, -16], quatWxyz: Q_ID },
      { id: "mag_yp", positionMm: [0, 16, 0], quatWxyz: Q_ID },
      { id: "mag_yn", positionMm: [0, -16, 0], quatWxyz: Q_ID },
      { id: "brake_disc_seat", positionMm: [-51, 0, 0], quatWxyz: Q_ID },
      { id: "codewheel_seat", positionMm: [-61, 0, 0], quatWxyz: Q_ID },
      { id: "coupling_seat", positionMm: [64, 0, 0], quatWxyz: Q_ID },
    ],
  });

  const pkgRotorCore = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "转子导磁轭铁芯",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "tube", outerRadiusMm: 14.5, innerRadiusMm: 6.8, lengthMm: 46, axis: "x", finish: "steel" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgMagnetZ = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "N42SH 耐高温钕铁硼表贴磁钢 (极弧)",
    revision: "L3-PMSM-Z",
    locator: "layer:actuator",
    primitive: { shape: "box", widthMm: 44, depthMm: 9, heightMm: 3.0, finish: "pearl_crimson" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgMagnetY = buildPrimitivePartPackage({
    manufacturer: "构元伺服",
    model: "N42SH 耐高温钕铁硼表贴磁钢 (侧弧)",
    revision: "L3-PMSM-Y",
    locator: "layer:actuator",
    primitive: { shape: "box", widthMm: 44, depthMm: 3.0, heightMm: 9, finish: "aerospace_white" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgBrakeDisc = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "抱闸高摩擦系数电枢圆盘",
    revision: "L3-PMSM",
    locator: "layer:transmission",
    primitive: { shape: "tube", outerRadiusMm: 22, innerRadiusMm: 7, lengthMm: 3.6, axis: "x", finish: "brass" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgCodewheel = buildPrimitivePartPackage({
    manufacturer: "构元传感",
    model: "23-bit 绝对式刻线光学玻璃码盘",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "tube", outerRadiusMm: 16.5, innerRadiusMm: 6.8, lengthMm: 2.0, axis: "x", finish: "curtain_glass" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgCoupling = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "零背隙不锈钢双膜片弹性联轴器",
    revision: "L3-PMSM",
    locator: "layer:transmission",
    primitive: { shape: "tube", outerRadiusMm: 16, innerRadiusMm: 7.5, lengthMm: 26, axis: "x", finish: "aluminum" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  // 6. 滚珠丝杠支撑座、C5 研磨丝杠、双平行导轨副、螺母座、工作台与全闭环光栅尺
  const pkgBk12 = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "BK12 角接触固定端丝杠支座",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: { shape: "bearing_pillow", widthMm: 22, depthMm: 50, heightMm: 54, boreDiameterMm: 16.5, axis: "x", finish: "anodized_black" },
    input: { positionMm: [0, 0, -27], quatWxyz: Q_ID },
  });

  const pkgBf12 = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "BF12 游动端丝杠支座",
    revision: "L3-PMSM",
    locator: "layer:skeleton",
    primitive: { shape: "bearing_pillow", widthMm: 18, depthMm: 48, heightMm: 54, boreDiameterMm: 16.5, axis: "x", finish: "anodized_black" },
    input: { positionMm: [0, 0, -27], quatWxyz: Q_ID },
  });

  const pkgBallScrew = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "1610 C5级研磨滚珠丝杠 (导程10mm)",
    revision: "L3-PMSM",
    locator: "layer:transmission",
    primitive: { shape: "lead_screw", diameterMm: 16, lengthMm: 264, leadMm: 10, axis: "x", finish: "steel" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
    joint: { type: "hinge", axis: [1, 0, 0], unit: "deg", range: [-36000, 36000] },
    behavior: { kind: "lead_screw", leadMmPerRev: 10 },
  });

  const pkgGuideRail = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "HGH20 重预压四列滚珠直线导轨",
    revision: "L3-PMSM",
    locator: "layer:guide",
    primitive: {
      shape: "linear_rail_block",
      railLengthMm: 268,
      railWidthMm: 18,
      blockLengthMm: 62,
      blockWidthMm: 36,
      heightMm: 24,
      axis: "x",
      finish: "steel",
    },
  });

  const pkgCarriage = buildPrimitivePartPackage({
    manufacturer: "构元智造",
    model: "精密铝合金移动滑台鞍座",
    revision: "L3-PMSM",
    locator: "layer:guide",
    primitive: {
      shape: "plate",
      widthMm: 108,
      depthMm: 136,
      thicknessMm: 14,
      cornerRadiusMm: 6,
      holeDiameterMm: 6,
      holeInsetMm: 14,
      finish: "aluminum",
    },
    // rail_py_mount 中心位于 Y = +48, carriage_top 在 Z = +33; 将滑台底面拉齐到 Z = +66 且居中回 Y = 0
    input: { positionMm: [0, 48, -40], quatWxyz: Q_ID },
    joint: { type: "slide", axis: [1, 0, 0], unit: "mm", range: [-72, 72] },
    behavior: { kind: "moving_table", massKg: 14.0 },
    extraOutputs: [
      { id: "nut_housing_seat", positionMm: [0, 0, -13], quatWxyz: Q_ID },
      { id: "scale_reader_seat", positionMm: [0, -69, -45], quatWxyz: Q_ID },
    ],
  });

  const pkgNutFlange = buildPrimitivePartPackage({
    manufacturer: "构元传动",
    model: "双螺母预压滚珠丝杠螺母副 (含反向间隙检测点)",
    revision: "L3-PMSM",
    locator: "layer:transmission",
    primitive: { shape: "tube", outerRadiusMm: 18, innerRadiusMm: 11.6, lengthMm: 34, axis: "x", finish: "brass" },
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
  });

  const pkgLinearScale = buildPrimitivePartPackage({
    manufacturer: "构元传感",
    model: "0.05μm 全闭环玻璃光栅尺尺身",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "box", widthMm: 256, depthMm: 6, heightMm: 12, finish: "aluminum" },
  });

  const pkgScaleReadhead = buildPrimitivePartPackage({
    manufacturer: "构元传感",
    model: "全闭环光栅尺扫描读数头",
    revision: "L3-PMSM",
    locator: "layer:actuator",
    primitive: { shape: "box", widthMm: 24, depthMm: 8, heightMm: 12, finish: "sensor_amber" },
  });

  const pkgs = [
    pkgBed,
    pkgMotorFlange,
    pkgStatorHousing,
    pkgCoolingFinH,
    pkgCoolingFinV,
    pkgAviationPlug,
    pkgEncoderCover,
    pkgStatorCore,
    pkgCopperCoil,
    pkgPt1000Sensor,
    pkgFrontBearing,
    pkgRearBearing,
    pkgBrakeYoke,
    pkgEncoderHead,
    pkgRotorShaft,
    pkgRotorCore,
    pkgMagnetZ,
    pkgMagnetY,
    pkgBrakeDisc,
    pkgCodewheel,
    pkgCoupling,
    pkgBk12,
    pkgBf12,
    pkgBallScrew,
    pkgGuideRail,
    pkgCarriage,
    pkgNutFlange,
    pkgLinearScale,
    pkgScaleReadhead,
  ];

  const ws = pkgs.reduce(installPackage, emptyWorkspace());

  const assembly = parseMechanicalAssembly({
    schemaVersion: 1,
    kind: "mechanical-assembly",
    id: "l3-pmsm-cutaway-drive",
    name: "L3 永磁同步伺服电机与滚珠丝杠内部解剖模组",
    baseMobility: "fixed",
    nodes: [
      { id: "drive_bed", label: "精密研磨进给基座", packageKey: packageKey(pkgBed), parent: null, explodeStep: 0 },
      { id: "motor_flange", label: "60法兰前端安装端盖", packageKey: packageKey(pkgMotorFlange), parent: { node: "drive_bed", mount: "motor_flange_mount" }, explodeStep: 1, explodeVectorMm: [0, 0, 55] },
      { id: "stator_housing", label: "铝合金定子机壳套筒", packageKey: packageKey(pkgStatorHousing), parent: { node: "drive_bed", mount: "stator_shell_mount" }, explodeStep: 1, explodeVectorMm: [0, 0, 95] },
      { id: "fin_top", label: "顶部散热筋片", packageKey: packageKey(pkgCoolingFinH), parent: { node: "stator_housing", mount: "fin_top" }, explodeStep: 1, explodeVectorMm: [0, 0, 125] },
      { id: "fin_py", label: "前侧散热筋片 +Y", packageKey: packageKey(pkgCoolingFinV), parent: { node: "stator_housing", mount: "fin_py" }, explodeStep: 1, explodeVectorMm: [0, 55, 95] },
      { id: "fin_ny", label: "后侧散热筋片 -Y", packageKey: packageKey(pkgCoolingFinV), parent: { node: "stator_housing", mount: "fin_ny" }, explodeStep: 1, explodeVectorMm: [0, -55, 95] },
      { id: "plug_power", label: "U/V/W 动力航空插头", packageKey: packageKey(pkgAviationPlug), parent: { node: "stator_housing", mount: "plug_pwr" }, explodeStep: 2, explodeVectorMm: [0, 20, 138] },
      { id: "plug_encoder", label: "23-bit 编码器航空插头", packageKey: packageKey(pkgAviationPlug), parent: { node: "stator_housing", mount: "plug_enc" }, explodeStep: 2, explodeVectorMm: [0, -20, 138] },
      { id: "encoder_cover", label: "编码器防尘屏蔽尾罩", packageKey: packageKey(pkgEncoderCover), parent: { node: "drive_bed", mount: "encoder_cover_mount" }, explodeStep: 4, explodeVectorMm: [-95, 0, 0] },

      // 定子内部铁芯与六相集中绕组铜线圈
      { id: "stator_core", label: "0.35mm 硅钢叠片定子铁芯", packageKey: packageKey(pkgStatorCore), parent: { node: "drive_bed", mount: "stator_core_mount" }, explodeStep: 2, explodeVectorMm: [0, 0, 48] },
      ...coilAngles.map((phi, idx) => ({
        id: `stator_coil_${idx + 1}`,
        label: coilPhaseNames[idx]!,
        packageKey: packageKey(pkgCopperCoil),
        parent: { node: "stator_core", mount: `coil_slot_${idx + 1}` },
        explodeStep: 2,
        explodeVectorMm: [
          0,
          Number((44 * Math.cos(phi)).toFixed(1)),
          Number((48 + 44 * Math.sin(phi)).toFixed(1)),
        ] as [number, number, number],
      })),
      { id: "pt1000_probe", label: "PT1000 绕组测温探头", packageKey: packageKey(pkgPt1000Sensor), parent: { node: "stator_core", mount: "pt1000_slot" }, explodeStep: 3, explodeVectorMm: [0, 48, 86] },

      // 轴承、抱闸定子轭与光电读数头
      { id: "front_bearing", label: "7001C 前角接触球轴承", packageKey: packageKey(pkgFrontBearing), parent: { node: "drive_bed", mount: "front_bearing_mount" }, explodeStep: 2, explodeVectorMm: [24, 0, 24] },
      { id: "rear_bearing", label: "6000Z 后深沟球轴承", packageKey: packageKey(pkgRearBearing), parent: { node: "drive_bed", mount: "rear_bearing_mount" }, explodeStep: 3, explodeVectorMm: [-36, 0, 24] },
      { id: "brake_yoke", label: "24V 失电抱闸励磁定子", packageKey: packageKey(pkgBrakeYoke), parent: { node: "drive_bed", mount: "brake_yoke_mount" }, explodeStep: 3, explodeVectorMm: [-56, 0, -28] },
      { id: "encoder_readhead", label: "23-bit 光电扫描读数头", packageKey: packageKey(pkgEncoderHead), parent: { node: "drive_bed", mount: "encoder_head_mount" }, explodeStep: 4, explodeVectorMm: [-78, 0, 46] },

      // 转子主轴及随轴高速旋转的转子铁芯、4极磁钢、抱闸摩擦盘、玻璃码盘、双膜片联轴器
      {
        id: "rotor_shaft",
        label: "转子阶梯主轴",
        packageKey: packageKey(pkgRotorShaft),
        parent: { node: "drive_bed", mount: "rotor_shaft_mount" },
        coupledTo: { path: "worktable_carriage", ratio: 36 },
        explodeStep: 2,
        explodeVectorMm: [-28, 0, 0],
      },
      { id: "rotor_core", label: "转子导磁铁芯", packageKey: packageKey(pkgRotorCore), parent: { node: "rotor_shaft", mount: "rotor_core_seat" }, explodeStep: 2, explodeVectorMm: [-28, 0, -22] },
      { id: "magnet_n1", label: "N42SH 钕铁硼磁瓦 N极", packageKey: packageKey(pkgMagnetZ), parent: { node: "rotor_shaft", mount: "mag_zp" }, explodeStep: 3, explodeVectorMm: [-28, 0, 26] },
      { id: "magnet_s1", label: "N42SH 钕铁硼磁瓦 S极", packageKey: packageKey(pkgMagnetZ), parent: { node: "rotor_shaft", mount: "mag_zn" }, explodeStep: 3, explodeVectorMm: [-28, 0, -36] },
      { id: "magnet_n2", label: "N42SH 钕铁硼磁瓦 +Y极", packageKey: packageKey(pkgMagnetY), parent: { node: "rotor_shaft", mount: "mag_yp" }, explodeStep: 3, explodeVectorMm: [-28, 28, 0] },
      { id: "magnet_s2", label: "N42SH 钕铁硼磁瓦 -Y极", packageKey: packageKey(pkgMagnetY), parent: { node: "rotor_shaft", mount: "mag_yn" }, explodeStep: 3, explodeVectorMm: [-28, -28, 0] },
      { id: "brake_disc", label: "抱闸电枢摩擦盘", packageKey: packageKey(pkgBrakeDisc), parent: { node: "rotor_shaft", mount: "brake_disc_seat" }, explodeStep: 3, explodeVectorMm: [-66, 0, 18] },
      { id: "encoder_codewheel", label: "23-bit 刻线玻璃码盘", packageKey: packageKey(pkgCodewheel), parent: { node: "rotor_shaft", mount: "codewheel_seat" }, explodeStep: 4, explodeVectorMm: [-82, 0, 0] },
      { id: "diaphragm_coupling", label: "双膜片零背隙联轴器", packageKey: packageKey(pkgCoupling), parent: { node: "rotor_shaft", mount: "coupling_seat" }, explodeStep: 2, explodeVectorMm: [14, 0, 42] },

      // 丝杠支座、滚珠丝杠、双直线导轨与全闭环工作台
      { id: "bk12_pillow", label: "BK12 固定端支座", packageKey: packageKey(pkgBk12), parent: { node: "drive_bed", mount: "bk12_mount" }, explodeStep: 1, explodeVectorMm: [0, 0, 28] },
      { id: "bf12_pillow", label: "BF12 游动端支座", packageKey: packageKey(pkgBf12), parent: { node: "drive_bed", mount: "bf12_mount" }, explodeStep: 1, explodeVectorMm: [32, 0, 28] },
      {
        id: "ball_screw_1610",
        label: "1610 研磨滚珠丝杠",
        packageKey: packageKey(pkgBallScrew),
        parent: { node: "drive_bed", mount: "screw_mount" },
        coupledTo: { path: "worktable_carriage", ratio: 36 },
        explodeStep: 2,
        explodeVectorMm: [0, 0, 42],
      },
      { id: "guide_rail_py", label: "前侧直线导轨副 +Y", packageKey: packageKey(pkgGuideRail), parent: { node: "drive_bed", mount: "rail_py_mount" }, explodeStep: 1, explodeVectorMm: [0, 28, 22] },
      { id: "guide_rail_ny", label: "后侧直线导轨副 -Y", packageKey: packageKey(pkgGuideRail), parent: { node: "drive_bed", mount: "rail_ny_mount" }, explodeStep: 1, explodeVectorMm: [0, -28, 22] },
      {
        id: "worktable_carriage",
        label: "精密铝合金移动滑台",
        packageKey: packageKey(pkgCarriage),
        parent: { node: "guide_rail_py", mount: "carriage_top" },
        jointMode: "actuated",
        explodeStep: 3,
        explodeVectorMm: [0, 0, 88],
      },
      { id: "ball_nut_flange", label: "双螺母预压滚珠螺母副", packageKey: packageKey(pkgNutFlange), parent: { node: "worktable_carriage", mount: "nut_housing_seat" }, explodeStep: 3, explodeVectorMm: [0, 0, 62] },
      { id: "linear_glass_scale", label: "0.05μm 全闭环光栅尺", packageKey: packageKey(pkgLinearScale), parent: { node: "drive_bed", mount: "scale_mount" }, explodeStep: 2, explodeVectorMm: [0, -42, 12] },
      { id: "scale_readhead", label: "全闭环光栅尺读数头", packageKey: packageKey(pkgScaleReadhead), parent: { node: "worktable_carriage", mount: "scale_reader_seat" }, explodeStep: 3, explodeVectorMm: [0, -48, 72] },
    ],
    output: { node: "worktable_carriage", mount: "top" },
    commands: { worktable_carriage: 0 },
  });

  return { workspace: { ...ws, mechanisms: [assembly] }, assembly };
}
