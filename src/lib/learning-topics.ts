import { Car, Fan, Rocket, Zap, type LucideIcon } from "lucide-react";
import type { FromZeroLabId } from "@contracts/physics-explainer";
import type { UniversalArchetypeId } from "@contracts/universal-archetypes";
import type { L3BenchDomain } from "@/components/L3MultiphysicsBench";

export type LearningTopicId = "rocket" | "helicopter" | "rover" | "pmsm";
export type ShowcaseTemplateId = UniversalArchetypeId | "gantry-mill" | "pmsm-cutaway-drive";

export interface TopicHotspot {
  readonly nodeId: string;
  readonly label: string;
  readonly note: string;
}

export interface LearningTopicDef {
  readonly id: LearningTopicId;
  readonly title: string;
  readonly domainLabel: string;
  readonly shortQuestion: string;
  readonly question: string;
  readonly controllableVars: string;
  readonly observableOutputs: string;
  readonly solverTag: string;
  readonly dissectLabel: string;
  readonly templateId: ShowcaseTemplateId;
  readonly labId?: FromZeroLabId;
  readonly l3Domain?: L3BenchDomain;
  readonly icon: LucideIcon;
  readonly hotspots: readonly TopicHotspot[];
}

export const LEARNING_TOPICS: readonly LearningTopicDef[] = [
  {
    id: "rocket",
    title: "电泵矢量火箭",
    domainLabel: "推力与姿态转向",
    shortQuestion: "纯喷管为什么推力是 0？",
    question: "纯喷管为什么推力是 0？无刷电机转速与 TVC 偏角如何决定整箭升空与俯仰力矩？",
    controllableVars: "叶轮耦合 · 电机转速 ω · TVC 摆角 δ",
    observableOutputs: "推力 F · 推重比 T/W · 俯仰力矩 M_y",
    solverTag: "MuJoCo 刚体 + L3",
    dissectLabel: "拆看火箭",
    templateId: "reusable-tvc-rocket",
    labId: "lab-rocket",
    l3Domain: "rocket",
    icon: Rocket,
    hotspots: [
      { nodeId: "gg_turbopump", label: "涡轮泵", note: "高速泵送氧化剂与燃料，决定喷管质量流量 ṁ" },
      { nodeId: "tvc_nozzle", label: "TVC 主喷管", note: "摆动 ±15° 改变推力矢量方向，产生俯仰控制力矩" },
      { nodeId: "slosh_baffle_1", label: "防晃挡板", note: "抑制推进剂横向晃动，减小质心偏移对姿态的干扰" },
      { nodeId: "fin_1", label: "栅格翼", note: "返回再入阶段提供气动舵面力矩，参与姿态配平" },
    ],
  },
  {
    id: "helicopter",
    title: "共轴双旋翼直升机",
    domainLabel: "升力与反扭抵消",
    shortQuestion: "单旋翼为什么会让机身自旋失控？",
    question: "单旋翼为什么会让机身自旋失控？双电机反向耦合怎样归零净偏航反扭？",
    controllableVars: "单/双旋翼构型 · 旋翼转速 ω",
    observableOutputs: "总升力 F_lift · 升重比 · 净偏航反扭 Στ",
    solverTag: "MuJoCo 耦合约束",
    dissectLabel: "拆看旋翼",
    templateId: "rescue-helicopter",
    labId: "lab-coaxial",
    icon: Fan,
    hotspots: [
      { nodeId: "lower_rotor", label: "下主旋翼", note: "主动无刷驱动，按角速度平方 ω² 产生气动升力与反扭" },
      { nodeId: "upper_rotor", label: "上反转旋翼", note: "通过多项式约束按 ratio = -1 等速反转，抵消偏航反扭" },
      { nodeId: "swashplate_tilt", label: "周期倾斜盘", note: "倾斜升力矢量形成水平分力，实现机身前飞机动" },
      { nodeId: "engine_deck", label: "动力舱罩", note: "支承双涡轴减速箱并将主旋翼升力传递至机身承力框" },
    ],
  },
  {
    id: "rover",
    title: "四驱越障爬坡车",
    domainLabel: "静力牵引与轮速",
    shortQuestion: "这台车能爬多陡？",
    question: "驱动轮数、轮毂电机转矩与静摩擦系数，怎样共同决定静力爬坡极限？",
    controllableVars: "坡面倾角 α · 驱动轮数 · 静摩擦 μ",
    observableOutputs: "牵引余量 · 附着/转矩上限 · 临界坡度",
    solverTag: "MuJoCo 接触仿真",
    dissectLabel: "拆看底盘",
    templateId: "four-wheel-rover",
    labId: "lab-rover",
    icon: Car,
    hotspots: [
      { nodeId: "chassis", label: "自由底盘车架", note: "6-DOF 自由浮基，在 -9.81 m/s² 重力下与地面建立接触法向力" },
      { nodeId: "wheel_fl", label: "左前电驱胶胎", note: "轮毂电机施加转矩，通过高摩擦橡胶 (μ=1.35) 输出切向推进力" },
      { nodeId: "wheel_rr", label: "右后电驱胶胎", note: "四轮独立电驱充分利用整车法向载荷，提升爬坡临界角" },
    ],
  },
  {
    id: "pmsm",
    title: "永磁同步伺服与滚珠丝杠",
    domainLabel: "换向空程与阶跃",
    shortQuestion: "换向时会差多少？",
    question: "丝杠轴向背隙怎样形成换向空程？更换定子、转子或轴承后，100 ms 阶跃位移差多少？",
    controllableVars: "丝杠背隙 Δx₀ · 导程 · 定转子/轴承选件",
    observableOutputs: "估算换向空程 μm · 轴空转角 · 100 ms 位移",
    solverTag: "OpenModelica WASM",
    dissectLabel: "装电机选件",
    templateId: "pmsm-cutaway-drive",
    labId: "lab-motor",
    l3Domain: "pmsm",
    icon: Zap,
    hotspots: [
      { nodeId: "stator_core", label: "硅钢定子铁芯", note: "0.35mm 叠片抑制涡流铁损，承载 6 相紫铜绕组励磁磁场" },
      { nodeId: "magnet_n1", label: "N42SH 磁瓦", note: "提供永磁励磁磁通，直接影响电机转矩常数 K_t" },
      { nodeId: "brake_disc", label: "失电抱闸盘", note: "断电瞬间弹簧压紧锁死转轴，防止垂直轴负载坠落" },
      { nodeId: "ball_nut_flange", label: "滚珠丝杠螺母", note: "将电机旋转转化为直线进给，轴向间隙决定换向空程" },
    ],
  },
];
