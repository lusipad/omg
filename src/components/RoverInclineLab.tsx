import { useId, useState, type CSSProperties } from "react";
import { ArrowRight, Bookmark, ChevronDown, DraftingCompass, Image, SlidersHorizontal, X } from "lucide-react";
import { calculateRoverIncline, roverModel } from "@/lib/rover-incline";
import "./FocusedBench.css";
import "./RoverInclineLab.css";

const { massKg, gravity, torqueNm, radiusM } = roverModel;

const SURFACE_PRESETS = [
  { label: "湿滑泥坡", mu: 0.3 },
  { label: "干燥碎石", mu: 0.45 },
  { label: "橡胶抓地", mu: 1.0 },
] as const;

interface RoverBaseline {
  readonly angle: number;
  readonly driven: number;
  readonly mu: number;
  readonly reserveN: number;
  readonly criticalDeg: number | null;
}

function fmtSigned(val: number, digits = 2): string {
  const cleaned = Math.abs(val) < 10 ** -(digits + 1) ? 0 : val;
  return `${cleaned > 0 ? "+" : ""}${cleaned.toFixed(digits)}`;
}

function Wheel({ x, driven }: { x: number; driven: boolean }) {
  return (
    <g transform={`translate(${x} -44)`}>
      <circle r="43" fill="#252b34" stroke="#0a0d11" strokeWidth="3" />
      {Array.from({ length: 22 }, (_, i) => (
        <path key={i} transform={`rotate(${i * 360 / 22})`} d="M-6 -41 l4 -3 h6 l2 3 -3 4 h-5z" fill="#414a56" stroke="#10141b" strokeWidth="1" />
      ))}
      <circle r="33.5" fill="none" stroke="#737f8e" />
      <circle r="27.5" fill="#cdd4df" stroke="#151a20" strokeWidth="2.5" />
      <circle r="22" fill="#596371" stroke="#343c48" strokeWidth="1.5" />
      {Array.from({ length: 6 }, (_, i) => (
        <g key={i} transform={`rotate(${60 * i})`}>
          <path d="M-4 -19 q4 -2 8 0 l-2 7 h-4z" fill="#1d232f" />
          <circle cy="-24" r="1.3" fill="#262c38" />
        </g>
      ))}
      <circle r="8.5" fill={driven ? "#ff702e" : "#97a2ac"} stroke="#1e242b" strokeWidth="2" />
      <circle r="3.2" fill="#3b4251" />
    </g>
  );
}

function InclineDrawing({ angle, driven }: { angle: number; driven: number }) {
  const hatchId = useId();
  const rad = angle * Math.PI / 180;
  return (
    <figure className="rover-lab__drawing">
      <figcaption>底盘侧视图 · 橙色轮毂为驱动轮</figcaption>
      <svg viewBox="0 0 580 330" role="img" aria-label={`坡度 ${angle} 度时的底盘侧视示意，橙色轮毂表示驱动轮`}>
        <defs>
          <pattern id={hatchId} patternUnits="userSpaceOnUse" width="11" height="11">
            <path d="M-2 10 10 -2 M5 14 14 5" stroke="#8491a3" opacity=".45" />
          </pattern>
        </defs>
        <g transform="translate(293 220)" strokeLinecap="round" strokeLinejoin="round">
          <path d="M-280 0H270" stroke="#929eb1" strokeDasharray="5 6" />
          <g transform={`rotate(${-angle})`}>
            <path d="M-400 0H400v13h-800z" fill={`url(#${hatchId})`} />
            <path d="M-400 0H400" stroke="#bcc6d4" strokeWidth="2" />
            {/* Far wheels and the two box sections of the battery tray. */}
            <g fill="#3e4650" stroke="#161a20" strokeWidth="2">
              <circle cx="-99" cy="-56" r="39" /><circle cx="113" cy="-56" r="39" />
              <path d="M-143 -80 -123 -97H125l18 14 -11 16H-127z" fill="#7b8899" />
              <path d="M-134 -79H136l-8 19H-126z" fill="#303947" />
            </g>
            {/* Faceted bodywork, roof rails, equipment enclosure and vents. */}
            <g stroke="#242c35" strokeWidth="2">
              <path d="M-145 -87 -133 -111 -77 -117 -51 -132H35l30 12 63 6 19 17 -9 12 -239 3z" fill="#c7d1dc" />
              <path d="m-133 -111 13 -10 45 -6 22 -13h88l39 15 55 7 -1 4 -63 -6 -30 -12h-86l-26 15z" fill="#f2f5fc" />
              <path d="m-145 -87 14 -15 53 -6 29 -13h78l33 14 63 5 18 8 -5 9 -239 3z" fill="#fc7035" />
              <path d="m-70 -109 27 -14h64l21 10 -4 21h-99z" fill="#aab7c7" />
              <path d="M-42 -126v-14l8 -6H6l9 6v13 M-33 -146v10H6v-10" fill="none" strokeWidth="3" />
              <path d="M-137 -86h-13v9l10 5 M140 -92h14v13l-15 4" fill="#bec4cf" />
              <path d="M69 -100h41 M69 -96h34 M69 -92h29" stroke="#d7dee8" />
              <path d="M-111 -102h30 M-108 -98h23" stroke="#dee7f3" />
              <path d="M-32 -114h30v10h-30z" fill="#f8fafc" strokeWidth="1.4" />
              <path d="M-28 -109h20" stroke="#737f8e" strokeWidth="1" />
              <path d="M124 -104l12 2 4 6 -13 -2z" fill="#fff7dc" />
            </g>
            {/* Paired suspension links, upper pivots and spring packs. */}
            {[-1, 1].map((side) => (
              <g key={side} transform={`scale(${side} 1)`} strokeLinejoin="round">
                <path d="M22 -72 56 -51 110 -45 69 -62z" stroke="#57677b" strokeWidth="4" fill="#c7ced9" />
                <path d="m54 -86 25 30" stroke="#343f50" strokeWidth="8" />
                <path d="m52 -81 9 -2 -4 8 10 -2 -4 8 10 -2 -3 8 8 -1" fill="none" stroke="#ff7535" strokeWidth="3" />
                <circle cx="22" cy="-72" r="4" fill="#bcc6d4" stroke="#333b45" strokeWidth="1.5" />
              </g>
            ))}
            <Wheel x={-109} driven={driven === 4} /><Wheel x={106} driven={driven >= 2} />
            <path d="M-152 -58q16 -41 48 -40l28 8 8 6 M65 -70q13 -29 42 -29 28 0 44 24" fill="none" stroke="#2a323a" strokeWidth="5" />
            <path d="M-151 -60q15 -40 47 -39l27 8 M67 -72q16 -27 39 -28 28 0 44 24" fill="none" stroke="#c1c9d5" strokeWidth="2" />
          </g>
          {angle > 0 && (
            <path d={`M163 0 A163 163 0 0 0 ${163 * Math.cos(rad)} ${-163 * Math.sin(rad)}`} fill="none" stroke="#ff793e" strokeWidth="2" />
          )}
          <text x={184 * Math.cos(rad / 2)} y={5 - 184 * Math.sin(rad / 2)} fill="#ff965f" stroke="#15191f" strokeWidth="5" paintOrder="stroke" fontFamily="Consolas, monospace" fontSize="16">{angle}°</text>
        </g>
      </svg>
    </figure>
  );
}

function SlopeGauge({ angle }: { angle: number }) {
  const rad = angle * Math.PI / 180;
  return (
    <svg className="rover-lab__gauge" viewBox="0 0 400 210" aria-hidden="true">
      <g transform="translate(14 192)">
        <path d="M-8 0H370" stroke="white" strokeOpacity=".85" strokeDasharray="6 5" />
        <path d={`M0 0H208 A208 208 0 0 0 ${208 * Math.cos(rad)} ${-208 * Math.sin(rad)}Z`} fill="currentColor" opacity=".17" />
        <path d={`M208 0 A208 208 0 0 0 ${208 * Math.cos(rad)} ${-208 * Math.sin(rad)}`} fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M0 0H335" transform={`rotate(${-angle})`} stroke="currentColor" strokeWidth="2" />
        <circle r="4" fill="currentColor" stroke="white" strokeWidth="1.5" />
        <text x={225 * Math.cos(rad / 2)} y={angle < 10 ? -10 - 270 * Math.tan(rad) : 7 - 225 * Math.sin(rad / 2)} fill="white" fontSize="23" fontWeight="600">{angle}°</text>
      </g>
    </svg>
  );
}

export default function RoverInclineLab({ onNext }: { onNext: (drivenWheels: number) => void }) {
  const [angle, setAngle] = useState(10);
  const [diagram, setDiagram] = useState(false);
  const [driven, setDriven] = useState(4);
  const [mu, setMu] = useState(0.45);
  const [pinned, setPinned] = useState<RoverBaseline | null>(null);
  const slopeId = useId();
  const { loadN, frictionN, motorN, availableN, reserveN, criticalDeg } = calculateRoverIncline(angle, driven, mu);
  const reserveText = reserveN !== 0 && Math.abs(reserveN) < 0.1 ? reserveN.toPrecision(2) : reserveN.toFixed(2);
  const verdict = driven === 0 ? "无驱动力" : reserveN < 0 ? "牵引力不足" : reserveN <= loadN * 0.05 ? "接近牵引极限" : "牵引力充足";

  const isSameAsPinned =
    pinned !== null &&
    pinned.angle === angle &&
    pinned.driven === driven &&
    Math.abs(pinned.mu - mu) < 1e-6;

  const baselineChanges: string[] = [];
  if (pinned && !isSameAsPinned) {
    if (pinned.angle !== angle) baselineChanges.push(`坡度 ${pinned.angle}° → ${angle}°`);
    if (Math.abs(pinned.mu - mu) >= 1e-6) baselineChanges.push(`静摩擦 μ ${pinned.mu.toFixed(2)} → ${mu.toFixed(2)}`);
    if (pinned.driven !== driven) baselineChanges.push(`驱动轮 ${pinned.driven} → ${driven} 轮`);
  }

  return (
    <section className="rover-lab" aria-label="爬坡车牵引实验">
      <div className="rover-lab__stage">
        <div className="rover-lab__intro">
          <p className="rover-lab__subject"><span className="studio-stripes" /> 爬坡车实验 <span>/</span> 静力估算</p>
          <h2>这台车能爬多陡？</h2>
          <p className="rover-lab__prompt">调节坡度或路面摩擦，找出牵引力刚好不够的那一刻。</p>
        </div>
        <div className="rover-lab__scene">
          {diagram ? <InclineDrawing angle={angle} driven={driven} /> : <>
            <img src={`${import.meta.env.BASE_URL}studio/rover.webp`} fetchPriority="high" alt="四轮爬坡车越过碎石坡的场景示意" />
            <SlopeGauge angle={angle} />
          </>}
          <div className="rover-lab__views" role="group" aria-label="实验视图">
            <button type="button" aria-pressed={!diagram} onClick={() => setDiagram(false)}><Image size={15} />场景</button>
            <button type="button" aria-pressed={diagram} onClick={() => setDiagram(true)}><DraftingCompass size={15} />原理图</button>
          </div>
        </div>
        <div className="rover-lab__controls">
          <div className="rover-lab__range-title">
            <label htmlFor={slopeId}>坡面倾角</label>
            <output htmlFor={slopeId}>{angle}°</output>
          </div>
          <input id={slopeId} className="focused-slider" type="range" min="0" max="35" step="1" value={angle} aria-valuetext={`${angle} 度`}
            style={{ "--fill": `${angle / 35 * 100}%` } as CSSProperties} onChange={(e) => setAngle(Number(e.target.value))} />
          <div className="rover-lab__limits" aria-hidden="true">{[0, 5, 10, 15, 20, 25, 30, 35].map(tick => <span key={tick}>{tick}°</span>)}</div>

          <div className="rover-lab__presets" role="group" aria-label="路面静摩擦预设与对照">
            {SURFACE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                aria-pressed={Math.abs(mu - preset.mu) < 0.005}
                onClick={() => setMu(preset.mu)}
              >
                {preset.label} <span>μ={preset.mu.toFixed(2)}</span>
              </button>
            ))}
            <button
              type="button"
              className="rover-lab__pin"
              aria-pressed={isSameAsPinned}
              onClick={() => setPinned({ angle, driven, mu, reserveN, criticalDeg })}
            >
              <Bookmark size={12} aria-hidden="true" /> {pinned ? (isSameAsPinned ? "已固定" : "更新对照") : "固定对照"}
            </button>
            {pinned && (
              <button
                type="button"
                className="rover-lab__pin-clear"
                aria-label="取消爬坡对照"
                onClick={() => setPinned(null)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="rover-lab__result" data-caution={driven === 0 || reserveN <= loadN * 0.05}>
            <span className="rover-lab__status" role="status">{verdict}</span>
            <span>牵引余量 <b>{reserveN > 0 ? "+" : ""}{reserveText} N</b></span>
          </div>

          {pinned && (
            <div className="rover-lab__compare" role="region" aria-label="爬坡工况对照差值">
              <div className="rover-lab__compare-row">
                <span>对照：{pinned.angle}° · {pinned.driven} 轮 · μ={pinned.mu.toFixed(2)}</span>
                {isSameAsPinned ? (
                  <em>调坡度或切路面看 Δ 余量</em>
                ) : (
                  <span className="rover-lab__compare-deltas">
                    Δ余量 <b>{fmtSigned(reserveN - pinned.reserveN, 2)} N</b>
                    {criticalDeg !== null && pinned.criticalDeg !== null && Math.abs(criticalDeg - pinned.criticalDeg) > 0.05 && (
                      <> · Δ临界角 <b>{fmtSigned(criticalDeg - pinned.criticalDeg, 1)}°</b></>
                    )}
                  </span>
                )}
              </div>
              {baselineChanges.length > 0 && (
                <p>{baselineChanges.length === 1 ? `唯一改变变量：${baselineChanges[0]}` : `变更条件：${baselineChanges.join("；")}`}</p>
              )}
            </div>
          )}
        </div>
        <div className="rover-lab__actions">
          <button type="button" className="rover-lab__next" onClick={() => onNext(driven)}>拆看底盘 <ArrowRight size={18} aria-hidden="true" /></button>
        </div>
      </div>
      <details className="rover-lab__details">
        <summary><SlidersHorizontal size={15} aria-hidden="true" /> 参数与计算依据 <ChevronDown size={14} aria-hidden="true" /></summary>
        <div className="rover-lab__evidence">
          <div className="rover-lab__settings">
            <fieldset>
              <legend>驱动轮数</legend>
              <div>{[0, 2, 4].map((n) => (
                <button type="button" key={n} aria-pressed={n === driven} onClick={() => setDriven(n)}>{n} 轮</button>
              ))}</div>
            </fieldset>
            <label>轮胎静摩擦系数 <b>μ = {mu.toFixed(2)}</b>
              <input type="range" min="0.2" max="1.35" step="0.05" value={mu} aria-label="轮胎静摩擦系数" onChange={(e) => setMu(Number(e.target.value))} />
            </label>
          </div>
          <div className="rover-lab__basis">
            <p>静力估算采用各轮均载，忽略滚阻与载荷转移。整车质量 {massKg} kg，轮半径 {radiusM * 1000} mm，每个驱动轮的转矩为 {torqueNm} N·m，g = {gravity} m/s²。</p>
            <dl>
              <div><dt>附着上限 μmg cos α × 驱动轮数 / 4</dt><dd>{frictionN.toFixed(2)} N</dd></div>
              <div><dt>电机上限 驱动轮数 × 转矩 / 轮半径</dt><dd>{motorN.toFixed(2)} N</dd></div>
              <div><dt>可用牵引力（取较小值）</dt><dd>{availableN.toFixed(2)} N</dd></div>
              <div><dt>沿坡重力 mg sin α</dt><dd>{loadN.toFixed(2)} N</dd></div>
              <div><dt>零余量临界坡度（取附着与转矩极限中的较小角）</dt><dd>{criticalDeg === null ? "无驱动力" : `≈ ${criticalDeg.toFixed(2)}°`}</dd></div>
            </dl>
            <p>牵引余量等于可用牵引力减去沿坡重力。余量为负表示牵引不足，余量在沿坡重力的 0–5% 之间时提示接近极限。</p>
          </div>
        </div>
      </details>
    </section>
  );
}
