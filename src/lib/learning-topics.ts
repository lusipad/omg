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
  readonly badge: string;
  readonly title: string;
  readonly question: string;
  readonly routeSummary: string;
  readonly templateId: ShowcaseTemplateId;
  readonly labId?: FromZeroLabId;
  readonly l3Domain?: L3BenchDomain;
  readonly icon: LucideIcon;
  readonly accentCls: string;
  readonly hotspots: readonly TopicHotspot[];
}

export const LEARNING_TOPICS: readonly LearningTopicDef[] = [
  {
    id: "rocket",
    badge: "空天推进",
    title: "电泵矢量火箭",
    question: "纯喷管为什么推力是 0？无刷电机转速与 TVC 偏角如何决定整箭升空与转弯？",
    routeSummary: "① 推重比微实验 → ② 39件剖面透视 → ③ 从电机从零搭箭 → ④ MuJoCo 点火升空",
    templateId: "reusable-tvc-rocket",
    labId: "lab-rocket",
    l3Domain: "rocket",
    icon: Rocket,
    accentCls: "border-amber-500/35 bg-amber-500/[0.05]",
    hotspots: [
      { nodeId: "gg_turbopump", label: "涡轮泵", note: "高速泵送氧化剂与燃料，决定喷管质量流量 ṁ" },
      { nodeId: "tvc_nozzle", label: "TVC 主喷管", note: "摆动 ±15° 改变推力矢量方向，产生俯仰控制力矩" },
      { nodeId: "slosh_baffle_1", label: "防晃挡板", note: "抑制液氧横向晃动，防止质心周期偏移引起姿态发散" },
      { nodeId: "fin_1", label: "栅格翼", note: "一级返回再入阶段提供气动舵面力矩，精准引导软着陆" },
    ],
  },
  {
    id: "helicopter",
    badge: "旋翼平衡",
    title: "共轴双旋翼直升机",
    question: "单旋翼为什么会让机身疯狂自旋失控？双电机反向耦合怎样精确归零反扭？",
    routeSummary: "① 反扭抵消微实验 → ② 透视双旋翼 → ③ 从零搭共轴飞行器 → ④ MuJoCo 垂直爬升",
    templateId: "rescue-helicopter",
    labId: "lab-coaxial",
    icon: Fan,
    accentCls: "border-sky-500/35 bg-sky-500/[0.05]",
    hotspots: [
      { nodeId: "lower_rotor", label: "下主旋翼", note: "主动高速无刷驱动，按角速度平方 ω² 产生气动升力与反扭" },
      { nodeId: "upper_rotor", label: "上反转旋翼", note: "通过多项式约束严格按 ratio = -1 等速反转，抵消偏航反扭" },
      { nodeId: "swashplate_tilt", label: "周期倾斜盘", note: "倾斜升力矢量形成水平分力，实现机身前飞机动" },
      { nodeId: "engine_deck", label: "动力舱罩", note: "支承双涡轴减速箱并将主旋翼升力传递至机身承力框" },
    ],
  },
  {
    id: "rover",
    badge: "摩擦牵引",
    title: "四驱越障爬坡车",
    question: "轮毂电机力矩与橡胶静摩擦系数，怎样共同决定车辆极限爬坡角度？",
    routeSummary: "① 摩擦锥微实验 → ② 透视四驱底盘 → ③ 从零装轮毂电机 → ④ 10° 坡道实测",
    templateId: "four-wheel-rover",
    labId: "lab-rover",
    icon: Car,
    accentCls: "border-emerald-500/35 bg-emerald-500/[0.05]",
    hotspots: [
      { nodeId: "chassis", label: "自由底盘车架", note: "6-DOF 自由浮基，在 -9.81 m/s² 重力下与地面建立真实接触法向力" },
      { nodeId: "wheel_fl", label: "左前电驱胶胎", note: "轮毂电机施加转矩，通过高摩擦橡胶 (μ=1.35) 输出切向推进力" },
      { nodeId: "wheel_rr", label: "右后电驱胶胎", note: "四轮独立电驱充分利用整车法向载荷，显著提升爬坡极限角" },
    ],
  },
  {
    id: "pmsm",
    badge: "精密伺服",
    title: "永磁同步伺服与滚珠丝杠",
    question: "电机内部磁瓦、绕组温升、母线电压与丝杠背隙，如何共同决定定位精度？",
    routeSummary: "① 机电热背隙微实验 → ② 36件内脏解剖 → ③ 从零手搓无刷电机 → ④ 真物理旋转与20kHz曲线",
    templateId: "pmsm-cutaway-drive",
    labId: "lab-motor",
    l3Domain: "pmsm",
    icon: Zap,
    accentCls: "border-violet-500/35 bg-violet-500/[0.05]",
    hotspots: [
      { nodeId: "stator_core", label: "硅钢定子铁芯", note: "0.35mm 叠片抑制涡流铁损，承载 6 相紫铜绕组励磁磁场" },
      { nodeId: "magnet_n1", label: "N42SH 磁瓦", note: "高温下剩余磁通衰减，直接影响电机转矩常数 K_t" },
      { nodeId: "brake_disc", label: "失电抱闸盘", note: "垂直轴断电瞬间弹簧压紧锁死转轴，防止负载坠落" },
      { nodeId: "ball_nut_flange", label: "滚珠丝杠螺母", note: "将电机旋转转化为直线进给，预压量决定过象限背隙大小" },
    ],
  },
];
