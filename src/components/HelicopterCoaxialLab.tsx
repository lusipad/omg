import { useId, useState, type CSSProperties } from "react";
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  DraftingCompass,
  Image,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import "./FocusedBench.css";
import "./PrincipleToPracticeHub.css";

const HELI_MODEL = {
  massKg: 1.65,
  gravity: 9.81,
  kLift: 0.042,
  kDrag: 0.0045,
  climbTwThreshold: 1.15,
} as const;

interface HelicopterMetrics {
  readonly counterCoupled: boolean;
  readonly omegaRotor: number;
  readonly weightN: number;
  readonly singleLiftN: number;
  readonly liftN: number;
  readonly dragTorqueLowerNm: number;
  readonly dragTorqueUpperNm: number;
  readonly netYawTorqueNm: number;
  readonly twRatio: number;
  readonly yawUnstable: boolean;
  readonly stableClimb: boolean;
}

function evaluateHelicopter(counterCoupled: boolean, omegaRotor: number): HelicopterMetrics {
  const { massKg, gravity, kLift, kDrag, climbTwThreshold } = HELI_MODEL;
  const weightN = massKg * gravity;
  const omegaSq = omegaRotor * omegaRotor;
  const singleLiftN = kLift * omegaSq;
  const liftN = (counterCoupled ? 2 : 1) * singleLiftN;
  const dragTorqueLowerNm = kDrag * omegaSq;
  const dragTorqueUpperNm = counterCoupled ? -dragTorqueLowerNm : 0;
  const netYawTorqueNm = dragTorqueLowerNm + dragTorqueUpperNm;
  const twRatio = weightN > 0 ? liftN / weightN : 0;
  const yawUnstable = !counterCoupled && omegaRotor > 0;
  const stableClimb = counterCoupled && twRatio > climbTwThreshold;

  return {
    counterCoupled,
    omegaRotor,
    weightN,
    singleLiftN,
    liftN,
    dragTorqueLowerNm,
    dragTorqueUpperNm,
    netYawTorqueNm,
    twRatio,
    yawUnstable,
    stableClimb,
  };
}

function fmtSigned(value: number, digits = 2): string {
  const rounded = Math.abs(value) < 10 ** -(digits + 1) ? 0 : value;
  const text = rounded.toFixed(digits);
  return rounded > 0 ? `+${text}` : text;
}

function describeHeliChanges(base: HelicopterMetrics, cur: HelicopterMetrics): string[] {
  const changes: string[] = [];
  if (base.counterCoupled !== cur.counterCoupled) {
    changes.push(`旋翼构型 ${base.counterCoupled ? "共轴反转" : "单旋翼"} → ${cur.counterCoupled ? "共轴反转" : "单旋翼"}`);
  }
  if (base.omegaRotor !== cur.omegaRotor) {
    changes.push(`旋翼转速 ${base.omegaRotor} → ${cur.omegaRotor} rad/s`);
  }
  return changes;
}

function HelicopterSceneHud({ metrics }: { metrics: HelicopterMetrics }) {
  const { counterCoupled, liftN, twRatio, netYawTorqueNm, yawUnstable, stableClimb } = metrics;
  const liftPct = Math.min(1, twRatio / 4);
  const arcLen = Math.PI * 48;

  return (
    <div className="principle-lab__hud" aria-hidden="true">
      <div className="principle-lab__hud-badges">
        <span className="principle-lab__pill" data-state={stableClimb ? "ok" : yawUnstable ? "danger" : "warn"}>
          {yawUnstable
            ? `未抵消反扭 ${netYawTorqueNm.toFixed(2)} N·m · 机身自旋`
            : stableClimb
              ? "反扭归零 · 稳态垂直爬升"
              : metrics.omegaRotor === 0
                ? "旋翼停转 · 地面待命"
                : "升力低于起飞门槛"}
        </span>
      </div>

      <svg className="principle-lab__gauge" viewBox="0 0 264 132">
        <rect x="4" y="4" width="256" height="124" rx="12" fill="#0d1117d6" stroke="#ffffff26" />
        {/* Left: Lift / Weight Gauge */}
        <g transform="translate(72 90)">
          <path d="M -48 0 A 48 48 0 0 1 48 0" fill="none" stroke="#2c3442" strokeWidth="7" strokeLinecap="round" />
          <path
            d="M -48 0 A 48 48 0 0 1 48 0"
            fill="none"
            stroke={stableClimb ? "#34d399" : yawUnstable ? "#fb7185" : "#ff8247"}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${arcLen * liftPct} ${arcLen}`}
          />
          <text y="-14" textAnchor="middle" fill="#f8fafc" fontFamily="Consolas, monospace" fontSize="17" fontWeight="700">
            {twRatio.toFixed(2)}
          </text>
          <text y="16" textAnchor="middle" fill="#9ca3af" fontSize="10">
            升重比 T/W
          </text>
        </g>

        {/* Right: Coaxial Rotor Yaw Balance Indicator */}
        <g transform="translate(194 52)">
          {/* Lower rotor ring */}
          <circle r="27" fill="none" stroke="#38bdf8" strokeWidth="2.4" strokeDasharray="34 10" />
          {/* Upper counter-rotor ring */}
          <circle
            r="18"
            fill="none"
            stroke={counterCoupled ? "#34d399" : "#fb7185"}
            strokeWidth="2.2"
            strokeDasharray={counterCoupled ? "24 8" : "4 5"}
            opacity={counterCoupled ? 1 : 0.7}
          />
          <text y="4" textAnchor="middle" fill={netYawTorqueNm === 0 ? "#6ee7b7" : "#fda4af"} fontFamily="Consolas, monospace" fontSize="10.5" fontWeight="700">
            {netYawTorqueNm === 0 ? "Στ = 0" : "自旋!"}
          </text>
          <text y="48" textAnchor="middle" fill="#e2e8f0" fontFamily="Consolas, monospace" fontSize="11" fontWeight="600">
            升力 {liftN.toFixed(1)} N
          </text>
          <text y="62" textAnchor="middle" fill={netYawTorqueNm === 0 ? "#6ee7b7" : "#fda4af"} fontFamily="Consolas, monospace" fontSize="10">
            Στ {netYawTorqueNm.toFixed(2)} N·m
          </text>
        </g>
      </svg>
    </div>
  );
}

function HelicopterSchematic({ metrics }: { metrics: HelicopterMetrics }) {
  const { counterCoupled, omegaRotor, liftN, weightN, netYawTorqueNm, dragTorqueLowerNm, yawUnstable, stableClimb } =
    metrics;
  const climbOffset = stableClimb ? Math.min(34, (metrics.twRatio - 1) * 14) : 0;
  const liftArrowLen = Math.min(92, (liftN / 66) * 92);
  const rotorDiscSpan = 104;

  return (
    <div className="principle-lab__schematic">
      <figcaption>共轴双旋翼升力与反扭抵消示意 · ratio = -1</figcaption>
      <svg
        viewBox="0 0 580 370"
        role="img"
        aria-label={`共轴双旋翼直升机原理图：${counterCoupled ? "共轴反转" : "单旋翼"}，转速 ${omegaRotor} rad/s，总升力 ${liftN.toFixed(1)} 牛，净偏航反扭 ${netYawTorqueNm.toFixed(2)} 牛米`}
      >
        {/* Ground datum */}
        <line x1="36" y1="316" x2="544" y2="316" stroke="#64748b" strokeDasharray="6 5" />
        <text x="538" y="310" textAnchor="end" fill="#94a3b8" fontSize="11">
          停机坪基准面 z = 0
        </text>

        {/* Coaxial Mast & Fuselage */}
        <g transform={`translate(285 ${234 - climbOffset})`} strokeLinecap="round" strokeLinejoin="round">
          {/* Concentric mast: outer shaft + inner shaft */}
          <rect x="-6" y="-76" width="12" height="58" rx="2" fill="#475569" stroke="#94a3b8" strokeWidth="1.2" />
          <rect x="-3" y="-114" width="6" height="40" rx="1.5" fill="#94a3b8" stroke="#cbd5e1" strokeWidth="1" />

          {/* Upper Counter-Rotor Disc (-ω) */}
          <g transform="translate(0 -106)">
            {counterCoupled ? (
              <>
                <ellipse cx="0" cy="0" rx={rotorDiscSpan} ry="9" fill="#10b981" fillOpacity="0.16" stroke="#34d399" strokeWidth="1.8" />
                <rect x={-rotorDiscSpan} y="-3" width={rotorDiscSpan * 2} height="6" rx="3" fill="#34d399" />
                <circle r="6" fill="#0f172a" stroke="#6ee7b7" strokeWidth="2" />
                {/* Counter-rotation direction arc (-ω) */}
                <path d="M 52 -16 A 58 14 0 0 0 -52 -16" fill="none" stroke="#6ee7b7" strokeWidth="2" />
                <polygon points="-52,-16 -42,-22 -42,-11" fill="#6ee7b7" />
                <text x={rotorDiscSpan + 12} y="4" fill="#6ee7b7" fontFamily="Consolas, monospace" fontSize="11" fontWeight="600">
                  上桨 (-ω)
                </text>
                <text x={rotorDiscSpan + 12} y="18" fill="#94a3b8" fontFamily="Consolas, monospace" fontSize="10">
                  τ₂ = {fmtSigned(metrics.dragTorqueUpperNm, 2)} N·m
                </text>
              </>
            ) : (
              <>
                <ellipse
                  cx="0"
                  cy="0"
                  rx={rotorDiscSpan}
                  ry="8"
                  fill="none"
                  stroke="#64748b"
                  strokeDasharray="6 5"
                  strokeWidth="1.4"
                />
                <text x={rotorDiscSpan + 12} y="4" fill="#94a3b8" fontSize="11">
                  上桨未耦合
                </text>
              </>
            )}
          </g>

          {/* Lower Main Rotor Disc (+ω) */}
          <g transform="translate(0 -66)">
            <ellipse cx="0" cy="0" rx={rotorDiscSpan + 8} ry="10" fill="#0ea5e9" fillOpacity="0.16" stroke="#38bdf8" strokeWidth="1.8" />
            <rect x={-(rotorDiscSpan + 8)} y="-3" width={(rotorDiscSpan + 8) * 2} height="6" rx="3" fill="#38bdf8" />
            <circle r="6.5" fill="#0f172a" stroke="#7dd3fc" strokeWidth="2" />
            {/* Rotation direction arc (+ω) */}
            <path d="M -54 17 A 62 14 0 0 0 54 17" fill="none" stroke="#7dd3fc" strokeWidth="2" />
            <polygon points="54,17 44,12 44,22" fill="#7dd3fc" />
            <text x={rotorDiscSpan + 16} y="4" fill="#7dd3fc" fontFamily="Consolas, monospace" fontSize="11" fontWeight="600">
              下桨 (+ω)
            </text>
            <text x={rotorDiscSpan + 16} y="18" fill="#94a3b8" fontFamily="Consolas, monospace" fontSize="10">
              τ₁ = +{dragTorqueLowerNm.toFixed(2)} N·m
            </text>
          </g>

          {/* Engine deck */}
          <path d="M -26 -24 H 34 L 44 -12 H -34 Z" fill="#334155" stroke="#94a3b8" strokeWidth="1.4" />

          {/* Tail boom & twin vertical fins */}
          <path d="M 40 -8 L 122 -12 L 122 -2 L 42 12 Z" fill="#64748b" stroke="#94a3b8" strokeWidth="1.3" />
          <path d="M 114 -24 L 128 -24 L 134 -6 L 128 8 L 114 8 L 120 -6 Z" fill="#475569" stroke="#cbd5e1" strokeWidth="1.3" />

          {/* Main fuselage cabin + cockpit glass */}
          <path
            d="M -68 12 C -74 -12 -52 -20 -26 -20 H 40 C 48 -14 50 10 42 24 H -52 C -62 24 -66 20 -68 12 Z"
            fill="#cbd5e1"
            stroke="#475569"
            strokeWidth="1.8"
          />
          <path d="M -62 4 C -63 -10 -46 -15 -28 -15 H -14 V 6 H -62 Z" fill="#1e293b" stroke="#38bdf8" strokeWidth="1.2" />
          <rect x="-4" y="-11" width="32" height="17" rx="3" fill="#334155" stroke="#64748b" strokeWidth="1" />
          <path d="M -52 15 H 42" stroke="#ff7438" strokeWidth="4" />

          {/* Landing skids */}
          <path d="M -32 24 L -38 44 M 22 24 L 28 44" stroke="#64748b" strokeWidth="3" />
          <path d="M -62 44 H 46" stroke="#94a3b8" strokeWidth="3.5" />
          <path d="M -62 44 Q -70 44 -72 36" fill="none" stroke="#94a3b8" strokeWidth="3.2" />

          {/* Yaw Spin-out Warning Arc when single rotor */}
          {yawUnstable && (
            <g transform="translate(-8 54)">
              <path
                d="M -72 -6 A 76 20 0 1 0 72 -6"
                fill="none"
                stroke="#fb7185"
                strokeWidth="2.8"
                strokeDasharray="6 4"
              />
              <polygon points="72,-6 61,-13 64,-1" fill="#fb7185" />
              <text y="28" textAnchor="middle" fill="#fda4af" fontFamily="Consolas, monospace" fontSize="11.5" fontWeight="700">
                未抵消偏航反扭 Στ = +{netYawTorqueNm.toFixed(2)} N·m（机身反向自旋）
              </text>
            </g>
          )}

          {/* Balanced Yaw Badge when counter-coupled */}
          {counterCoupled && omegaRotor > 0 && (
            <g transform="translate(-8 68)">
              <rect x="-82" y="-12" width="164" height="22" rx="11" fill="#064e3b" fillOpacity="0.6" stroke="#34d399" strokeWidth="1" />
              <text y="3" textAnchor="middle" fill="#6ee7b7" fontFamily="Consolas, monospace" fontSize="10.5" fontWeight="600">
                τ₁ + τ₂ = 0.00 N·m · 航向锁稳
              </text>
            </g>
          )}
        </g>

        {/* Left Vector: Total Aerodynamic Lift */}
        <g transform="translate(88 242)">
          {liftArrowLen > 3 ? (
            <>
              <line x1="0" y1="0" x2="0" y2={-liftArrowLen} stroke="#34d399" strokeWidth="3.5" strokeLinecap="round" />
              <polygon points={`-6,${-liftArrowLen} 6,${-liftArrowLen} 0,${-liftArrowLen - 11}`} fill="#34d399" />
            </>
          ) : (
            <circle r="5" fill="#475569" stroke="#94a3b8" />
          )}
          <text x="0" y="20" textAnchor="middle" fill={liftN > 0 ? "#6ee7b7" : "#94a3b8"} fontFamily="Consolas, monospace" fontSize="12" fontWeight="600">
            总升力 {liftN.toFixed(1)} N
          </text>
          <text x="0" y="36" textAnchor="middle" fill="#94a3b8" fontFamily="Consolas, monospace" fontSize="10.5">
            ∝ {counterCoupled ? "2" : "1"}·k_F·ω²
          </text>
        </g>

        {/* Right Vector: Gravity */}
        <g transform="translate(494 186)">
          <line x1="0" y1="0" x2="0" y2="44" stroke="#fb7185" strokeWidth="3" strokeLinecap="round" />
          <polygon points="-5.5,44 5.5,44 0,54" fill="#fb7185" />
          <text x="0" y="72" textAnchor="middle" fill="#fda4af" fontFamily="Consolas, monospace" fontSize="12" fontWeight="600">
            重力 {weightN.toFixed(1)} N
          </text>
          <text x="0" y="88" textAnchor="middle" fill="#94a3b8" fontFamily="Consolas, monospace" fontSize="10.5">
            T/W = {metrics.twRatio.toFixed(2)}
          </text>
        </g>
      </svg>
    </div>
  );
}

export default function HelicopterCoaxialLab({ onNext }: { onNext: () => void }) {
  const [diagram, setDiagram] = useState(false);
  const [counterCoupled, setCounterCoupled] = useState(true);
  const [omegaRotor, setOmegaRotor] = useState(22);
  const [pinned, setPinned] = useState<HelicopterMetrics | null>(null);

  const omegaId = useId();
  const current = evaluateHelicopter(counterCoupled, omegaRotor);

  const isSameAsPinned =
    pinned !== null &&
    pinned.counterCoupled === current.counterCoupled &&
    pinned.omegaRotor === current.omegaRotor;
  const diffChanges = pinned && !isSameAsPinned ? describeHeliChanges(pinned, current) : [];

  const verdict = current.yawUnstable
    ? "偏航反扭未抵消 · 机身自旋失控"
    : current.stableClimb
      ? "反扭归零 · 稳态垂直爬升"
      : omegaRotor === 0
        ? "旋翼停转 · 地面待命"
        : "升力不足 · 请调高转速";

  const hoverOmega = Math.sqrt(current.weightN / ((counterCoupled ? 2 : 1) * HELI_MODEL.kLift));

  return (
    <section className="focused-bench principle-lab" aria-label="共轴双旋翼直升机原理实验">
      <div className="focused-bench__intro">
        <p className="focused-bench__kicker">
          共轴双旋翼实验 <span>/</span> 升力与偏航反扭
        </p>
        <h2>单旋翼为什么会让机身自旋失控？</h2>
        <p>切换单旋翼与共轴反转，拖动旋翼转速，观察平方律气动升力与净偏航反扭矩的变化。</p>
      </div>

      <figure className="focused-bench__scene principle-lab__scene">
        {diagram ? (
          <HelicopterSchematic metrics={current} />
        ) : (
          <div className="principle-lab__photo-wrap">
            <img
              src={`${import.meta.env.BASE_URL}studio/helicopter.webp`}
              alt="共轴双旋翼救援直升机结构示意"
            />
            <HelicopterSceneHud metrics={current} />
          </div>
        )}
        <div className="principle-lab__views" role="group" aria-label="实验视图">
          <button type="button" aria-pressed={!diagram} onClick={() => setDiagram(false)}>
            <Image size={15} /> 场景
          </button>
          <button type="button" aria-pressed={diagram} onClick={() => setDiagram(true)}>
            <DraftingCompass size={15} /> 原理图
          </button>
        </div>
      </figure>

      <div className="focused-bench__controls principle-lab__controls">
        {/* 1. Rotor Configuration Switch */}
        <div className="principle-lab__toggle-row">
          <div className="principle-lab__toggle-meta">
            <span>上旋翼反向耦合（ratio = -1）</span>
            <small>{counterCoupled ? "上下双桨等速反向旋转，气动反扭成对抵消" : "仅保留下桨驱动，无尾桨或反向桨抵消反扭"}</small>
          </div>
          <div className="principle-lab__segmented" role="group" aria-label="旋翼构型">
            <button
              type="button"
              aria-pressed={!counterCoupled}
              data-danger={!counterCoupled}
              onClick={() => setCounterCoupled(false)}
            >
              单旋翼
            </button>
            <button type="button" aria-pressed={counterCoupled} onClick={() => setCounterCoupled(true)}>
              共轴反转
            </button>
          </div>
        </div>

        {/* 2. Rotor Speed Slider */}
        <div className="principle-lab__slider-group">
          <div className="principle-lab__range-title">
            <label htmlFor={omegaId}>旋翼无刷电机转速 ω</label>
            <output htmlFor={omegaId}>
              {omegaRotor}
              <small>rad/s</small>
            </output>
          </div>
          <input
            id={omegaId}
            className="focused-slider"
            type="range"
            min="0"
            max="28"
            step="1"
            value={omegaRotor}
            aria-valuetext={`${omegaRotor} 弧度每秒`}
            style={{ "--fill": `${(omegaRotor / 28) * 100}%` } as CSSProperties}
            onChange={(e) => setOmegaRotor(Number(e.target.value))}
          />
          <div className="principle-lab__limits" aria-hidden="true">
            <span>0</span>
            <span>7</span>
            <span>14</span>
            <span>21</span>
            <span>28 rad/s</span>
          </div>
        </div>

        {/* Readout Strip + Pin Baseline */}
        <div className="principle-lab__result" data-caution={!current.stableClimb}>
          <div className="principle-lab__result-top">
            <span className="principle-lab__status" role="status">
              {verdict}
            </span>
            <div className="principle-lab__pin-actions">
              <button
                type="button"
                className="principle-lab__pin-btn"
                aria-pressed={isSameAsPinned}
                onClick={() => setPinned(current)}
              >
                <Bookmark size={13} /> {pinned ? (isSameAsPinned ? "已固定为对照" : "更新对照") : "固定为对照"}
              </button>
              {pinned && (
                <button
                  type="button"
                  className="principle-lab__clear-btn"
                  aria-label="取消对照"
                  onClick={() => setPinned(null)}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          <dl className="principle-lab__metrics principle-lab__metrics--3">
            <div>
              <dt>气动总升力 F_lift</dt>
              <dd>{current.liftN.toFixed(1)} N</dd>
            </div>
            <div>
              <dt>升重比 T/W</dt>
              <dd data-highlight={current.twRatio > HELI_MODEL.climbTwThreshold ? "ok" : "warn"}>
                {current.twRatio.toFixed(2)}
              </dd>
            </div>
            <div>
              <dt>净偏航反扭 Στ_drag</dt>
              <dd data-highlight={current.netYawTorqueNm === 0 ? "ok" : "danger"}>
                {current.netYawTorqueNm === 0 ? "0.00 N·m" : `+${current.netYawTorqueNm.toFixed(2)} N·m`}
              </dd>
            </div>
          </dl>

          {pinned && (
            <div className="principle-lab__compare" role="region" aria-label="工况对照差值">
              <div className="principle-lab__compare-head">
                <span>
                  对照基准：{pinned.counterCoupled ? "共轴反转" : "单旋翼"} · {pinned.omegaRotor} rad/s
                </span>
                {isSameAsPinned && <em>切换单/双旋翼或调整转速即可查看 Δ 差值</em>}
              </div>
              {!isSameAsPinned && (
                <>
                  <div className="principle-lab__compare-deltas">
                    <span>
                      ΔF_lift <b>{fmtSigned(current.liftN - pinned.liftN, 1)} N</b>
                    </span>
                    <span>
                      ΔT/W <b>{fmtSigned(current.twRatio - pinned.twRatio, 2)}</b>
                    </span>
                    <span>
                      ΔΣτ_drag <b>{fmtSigned(current.netYawTorqueNm - pinned.netYawTorqueNm, 2)} N·m</b>
                    </span>
                  </div>
                  <p className="principle-lab__compare-vars">
                    {diffChanges.length === 1 ? `唯一改变变量：${diffChanges[0]}` : `变更条件：${diffChanges.join("；")}`}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="focused-bench__actions">
        <Button type="button" size="lg" className="focused-bench__run" onClick={onNext}>
          拆看旋翼结构 <ArrowRight size={16} aria-hidden="true" />
        </Button>
        <p className="principle-lab__handoff-note">
          进入三维模型检查上下共轴旋翼、多项式耦合约束（ratio = -1）与周期倾斜盘，随后运行 MuJoCo 飞行验证。
        </p>
      </div>

      <details className="focused-bench__details">
        <summary>
          <SlidersHorizontal size={15} aria-hidden="true" /> 参数与计算依据{" "}
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="focused-bench__evidence">
          <div className="space-y-2">
            <p>
              本页按准稳态悬停平方律模型估算气动升力与阻转力矩，忽略上下桨盘下洗流干扰、地面效应与前飞倾斜周期变距；用于直观对比单旋翼与共轴反转在航向力矩平衡上的本质差异。
            </p>
            <p className="mono rounded border bg-background/70 p-2.5 text-xs text-sky-300">
              F_lift = N_rotor · k_F · ω²
              <br />
              ω₂ = −ω₁ ⇒ Στ_drag = τ_drag,1 + τ_drag,2 = +k_M ω₁² − k_M ω₁² = 0
            </p>
            <p>
              稳态垂直爬升需同时满足航向力矩归零（Στ_drag = 0）与升重比裕度 T/W &gt; {HELI_MODEL.climbTwThreshold}。
            </p>
          </div>
          <dl>
            <div>
              <dt>整机质量 / 重力</dt>
              <dd>
                {HELI_MODEL.massKg.toFixed(2)} kg · {current.weightN.toFixed(2)} N
              </dd>
            </div>
            <div>
              <dt>单桨气动升力系数 k_F</dt>
              <dd>{HELI_MODEL.kLift.toFixed(3)} N·s²/rad²</dd>
            </div>
            <div>
              <dt>单桨偏航反扭系数 k_M</dt>
              <dd>{HELI_MODEL.kDrag.toFixed(4)} N·m·s²/rad²</dd>
            </div>
            <div>
              <dt>下桨反扭 τ₁ / 上桨补偿 τ₂</dt>
              <dd>
                +{current.dragTorqueLowerNm.toFixed(2)} / {fmtSigned(current.dragTorqueUpperNm, 2)} N·m
              </dd>
            </div>
            <div>
              <dt>当前构型悬停临界转速 (T/W = 1)</dt>
              <dd>≈ {hoverOmega.toFixed(1)} rad/s</dd>
            </div>
          </dl>
        </div>
      </details>
    </section>
  );
}
