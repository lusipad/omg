import { useId, useState, type ReactNode } from "react";
import { MILO_STOCK, type MiloStockState, type StockGeometry } from "@contracts/milo-stock";
import { cutterProfile } from "@/lib/cnc-contour-display";
import { MiloStockFootprint } from "./MiloStockView";

const names = { x: "X 轴", y: "Y 轴", z: "Z 轴", frame: "床身", fixture: "夹具", control: "电控箱", spindle: "主轴" };
type Slot = keyof typeof names;
type Props = {
  installed: Partial<Record<Slot, boolean>>;
  positionMm?: readonly [number, number, number];
  geometry?: StockGeometry;
  frame?: MiloStockState;
  jawThicknessMm?: number;
  loaded?: boolean;
  spindleAngleRad?: number;
  onSelect?: (id: Slot) => void;
  selected?: Slot;
};

// 等轴投影。工件原点在毛坯左前上角，床身中心为机器的平面原点。
const project = (x: number, y: number, z: number) => `${.8660254 * (x + y)},${.5 * (x - y) - z}`;
const move = (x: number, y: number, z: number) => `translate(${project(x, y, z)})`;
const colors = {
  casting: ["#70879c", "#42586c", "#293c50"],
  rail: ["#e2edf4", "#8ca3b5", "#627888"],
  dark: ["#394f62", "#213346", "#142333"],
  mint: ["#91f3dd", "#40c4ad", "#247b72"],
  orange: ["#ffb66c", "#f77939", "#aa4221"],
  stock: ["#ffdb9e", "#ce8851", "#9b5434"],
};

function box(x: number, y: number, z: number, w: number, d: number, h: number, color: keyof typeof colors) {
  const [top, front, side] = colors[color];
  const a = project(x, y, z + h), b = project(x + w, y, z + h);
  const c = project(x + w, y + d, z + h), e = project(x + w, y, z);
  return <g>
    <polygon points={`${a} ${b} ${e} ${project(x, y, z)}`} fill={front} />
    <polygon points={`${b} ${c} ${project(x + w, y + d, z)} ${e}`} fill={side} />
    <polygon points={`${a} ${b} ${c} ${project(x, y + d, z + h)}`} fill={top} />
  </g>;
}

function cylinder(z: number, height: number, r: number, fill: string, cap = false) {
  const rx = Math.sqrt(1.5) * r, ry = Math.SQRT1_2 * r;
  return <g transform={move(0, 0, z)}>
    <path d={`M${-rx} ${-height}V0a${rx} ${ry} 0 0 0 ${2 * rx} 0V${-height}a${rx} ${ry} 0 0 1 ${-2 * rx} 0Z`} fill={fill} />
    {cap && <ellipse cy={-height} rx={rx} ry={ry} fill="#a5bbc9" />}
  </g>;
}

export default function CncMachineDiagram({ installed, positionMm = [0, 0, 5], geometry = MILO_STOCK, frame, jawThicknessMm = 10,
  loaded = true, spindleAngleRad, onSelect, selected }: Props) {
  const uid = useId();
  const [hover, setHover] = useState<Slot>();
  const [focus, setFocus] = useState<Slot>();
  const active = hover ?? focus ?? selected;
  const { widthMm: w, heightMm: d, thicknessMm: h, toolDiameterMm } = geometry;
  const { radius, fluteMm, shankRadius, stickoutMm } = cutterProfile(toolDiameterMm);
  const jawHeight = Math.min(h, 8), baseDepth = Math.max(80, d + 2 * jawThicknessMm);
  const [x, y, z] = positionMm;
  const toolX = x - w / 2, tableY = d / 2 - y, surface = 46 + h;
  const overStock = loaded && installed.fixture && installed.spindle && x >= 0 && x <= w && y >= 0 && y <= d;
  const hiddenTip = overStock ? Math.max(0, Math.min(-z, h, stickoutMm)) : 0;
  const shankStart = Math.max(fluteMm, hiddenTip);
  const metal = `url(#${uid}-metal)`;
  const label = (id: Slot) => `${names[id]}，${installed[id] ? "已装配" : "待装配"}`;
  const pointer = (id: Slot) => onSelect && {
    className: "cursor-pointer outline-none", onClick: () => onSelect(id),
    onPointerEnter: () => setHover(id), onPointerLeave: () => setHover(undefined),
  };

  function part(id: Slot, body: ReactNode) {
    const lit = active === id;
    return <g stroke={lit ? "#ffb168" : installed[id] ? "#101f2e" : "#98bed1"} strokeWidth={lit ? 1.5 : .85}
      strokeDasharray={installed[id] ? undefined : "4 3"} fillOpacity={installed[id] ? 1 : .2}
      opacity={installed[id] || lit ? 1 : .55} aria-hidden="true" {...pointer(id)}>
      <title>{label(id)}</title>
      {body}
    </g>;
  }

  function tag(id: Slot, left: number, top: number, anchor: string) {
    const lit = id === active, width = id === "control" ? 84 : 66;
    const ink = lit ? "#ffa463" : installed[id] ? "#72e6cc" : "#94adbe";
    return <g transform={`translate(${left} ${top})`}>
      <g transform={`translate(${249 - left} ${278 - top})`} pointerEvents="none">
        <path d={`M${anchor} L${left - 249 + width / 2},${top - 278}`} fill="none" stroke={ink} strokeWidth={lit ? 2 : 1}
          strokeDasharray={installed[id] ? undefined : "4 4"} opacity={lit ? 1 : .65} />
        <circle transform={`translate(${anchor})`} r={lit ? 4.5 : 3.5} fill={ink} stroke="#101821" strokeWidth={1.5} />
      </g>
      <g {...pointer(id)} {...onSelect && {
        role: "button", tabIndex: 0, "aria-pressed": selected === id, "aria-label": label(id),
        onFocus: () => { setHover(undefined); setFocus(id); }, onBlur: () => setFocus(undefined),
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) onSelect(id); }
        },
      }}>
        <rect y={-16} width={width} height={32} rx={6} fill={lit ? "#482b1d" : "#101d27"} stroke={ink}
          strokeOpacity={lit ? 1 : .5} strokeDasharray={installed[id] ? undefined : "4 3"} />
        <text x={width / 2} y={6} textAnchor="middle" fontSize={17} fontWeight={600} fill={ink}>{names[id]}</text>
      </g>
    </g>;
  }

  return <svg viewBox="0 0 560 408" className="block h-auto w-full rounded-xl" role={onSelect ? "group" : "img"}
    aria-label="三轴 CNC 装配示意图" strokeLinejoin="round">
    <defs>
      <radialGradient id={`${uid}-bg`}><stop stopColor="#1c3341" /><stop offset="1" stopColor="#0b131c" /></radialGradient>
      <linearGradient id={`${uid}-metal`}>
        <stop stopColor="#688599" /><stop offset=".34" stopColor="#eef7fb" /><stop offset=".68" stopColor="#a6bdca" /><stop offset="1" stopColor="#42596e" />
      </linearGradient>
      <pattern id={`${uid}-grid`} width="34.64" height="20" patternUnits="userSpaceOnUse">
        <path d="M0 0L34.64 20M0 20L34.64 0" stroke="#79b2cc" strokeOpacity=".12" fill="none" />
      </pattern>
    </defs>
    <rect width="560" height="408" fill={`url(#${uid}-bg)`} />
    <rect width="560" height="408" fill={`url(#${uid}-grid)`} />
    <g transform="translate(249 278)">
      {part("frame", <>
        <path d="M-185 -3L6 109L188 5L-6 -106Z" fill="#030911" stroke="#030911" strokeWidth="10" opacity=".6" />
        {[-103, 87].flatMap(px => [-91, 75].map(py =>
          <g key={px + ":" + py}>{box(px, py, 0, 16, 16, 6, "dark")}</g>))}
        {box(-112, -100, 6, 224, 200, 13, "casting")}
        {box(-107, -101, 10, 214, 1, 3, "dark")}
        {[-92, -66, 66, 92].map(px => <g key={px}>
          {[-85, -58, -31, -4, 77].map(py => <ellipse key={py} transform={move(px, py, 19)} rx="2.7" ry="1.6" fill="#27394a" />)}
        </g>)}
        {[-106, 78].map(px => <g key={px}>
          {box(px - 4, 16, 19, 36, 46, 10, "dark")}
          {box(px, 22, 29, 28, 34, 126, "casting")}
          {box(px + 5, 21, 35, 18, 1, 90, "dark")}
          {box(px + 10, 20, 35, 8, 2, 90, "casting")}
        </g>)}
      </>)}
      {part("y", <>
        {[-42, 34].map(px => <g key={px}>
          {box(px, -95, 19, 8, 190, 6, "rail")}
          {[-84, -56, -28, 0, 28, 56, 84].map(py => <ellipse key={py} transform={move(px + 4, py, 25)} rx="1.9" ry="1" fill="#213346" />)}
        </g>)}
        {box(-3, -101, 20, 6, 196, 5, "mint")}
        {Array.from({ length: 26 }, (_, i) => <path key={i} d={`M${project(-3, i * 7 - 90, 25)}l8 1`} stroke="#15655a" />)}
        {box(-11, -114, 14, 22, 22, 18, "dark")}
        {box(-11, -116, 14, 22, 3, 18, "orange")}
        <g transform={move(0, tableY, 0)}>
          {box(-53, -36, 25, 106, 72, 7, "dark")}
          {box(-65, -45, 32, 130, 90, 9, "rail")}
          {[-40, -20, 0, 20, 40].map(py => <path key={py} d={`M${project(-65, py, 41)}L${project(65, py, 41)}`} stroke="#354858" strokeWidth="2" />)}
        </g>
      </>)}
      {part("fixture", <g transform={move(0, tableY, 0)}>
        {box(-55, -baseDepth / 2, 41, 110, baseDepth, 5, "casting")}
        {loaded && box(-w / 2, -d / 2, 46, w, d, h, "stock")}
        {frame && <g transform={`${move(-w / 2, -d / 2, surface)} matrix(.8660254 .5 .8660254 -.5 0 0)`}>
          <MiloStockFootprint frame={frame} />
        </g>}
        {overStock && <g transform={move(toolX, -tableY, surface)}>
          <path d={`M${project(-x, 0, 0)}L${project(w - x, 0, 0)}M${project(0, -y, 0)}L${project(0, d - y, 0)}`}
            fill="none" stroke="#754328" strokeWidth=".75" strokeDasharray="3 3" />
          <ellipse rx={Math.sqrt(1.5) * radius} ry={Math.SQRT1_2 * radius} fill={z <= 0 ? "#f97316" : "#915839"} stroke="#fa732b" />
        </g>}
        {[-d / 2 - jawThicknessMm, d / 2].map(py => <g key={py}>
          {box(-w / 2, py, 46, w, jawThicknessMm, jawHeight, "dark")}
          {[-24, 24].map(px => <ellipse key={px} transform={move(px, py + jawThicknessMm / 2, 46 + jawHeight)} rx="3" ry="1.8" fill="#8faabc" />)}
        </g>)}
      </g>)}
      {part("x", <>
        {box(-112, 23, 130, 224, 34, 34, "casting")}
        {box(-107, 35, 164, 214, 9, 2, "dark")}
        {box(-112, 21, 143, 224, 2, 6, "dark")}
        {[134, 155].map(pz => <g key={pz}>
          {box(-110, 17, pz, 220, 6, 5, "rail")}
          {[-100, -75, -50, -25, 0, 25, 50, 75, 100].map(px => <circle key={px} transform={move(px, 17, pz + 2.5)} r="1.25" fill="#213346" />)}
        </g>)}
        {box(112, 26, 135, 22, 25, 24, "dark")}
        {[140, 145, 150, 155].map(pz => <path key={pz} d={`M${project(114, 26, pz)}l15 9`} stroke="#728ba2" strokeWidth="1.6" />)}
        {box(134, 26, 135, 4, 25, 24, "orange")}
        {box(toolX - 22, 9, 126, 44, 8, 41, "mint")}
      </>)}
      {part("z", <g transform={move(toolX, 0, 0)}>
        {box(-17, 3, 94, 34, 7, 99, "dark")}
        {[-15, 11].map(px => <g key={px}>{box(px, 1, 97, 4, 4, 94, "rail")}</g>)}
        {box(-10, -3, 193, 20, 20, 17, "casting")}
        {box(-10, -3, 210, 20, 20, 3, "orange")}
        {box(-16, -6, surface + 49 + z, 32, 8, 48, "orange")}
      </g>)}
      {part("spindle", <g transform={move(toolX, 0, surface + z)}>
        {loaded && hiddenTip < fluteMm && cylinder(hiddenTip, fluteMm - hiddenTip, radius, metal)}
        {loaded && [3, 6].map(pz => pz > hiddenTip && <path key={pz} d={`M${-radius} ${-Math.max(hiddenTip, pz - 3)}L${radius} ${-pz}`} stroke="#465668" />)}
        {loaded && shankStart < stickoutMm && cylinder(shankStart, stickoutMm - shankStart, shankRadius, metal)}
        {cylinder(stickoutMm, 28 - stickoutMm, 7, "#536e80")}
        {cylinder(28, 57, 12, metal)}
        {[39, 71].map(pz => <g key={pz}>{cylinder(pz, 6, 13, "#273849")}</g>)}
        {cylinder(85, 9, 12, "#fc873e", true)}
        {cylinder(94, 3, 8, "#415368", true)}
        {spindleAngleRad !== undefined && <path fill="none" stroke="#243547" strokeWidth="2"
          d={`M0 -97L${project(7 * Math.cos(spindleAngleRad), 7 * Math.sin(spindleAngleRad), 97)}`} />}
      </g>)}
      {part("control", <g transform={move(140, 56, 0)}>
        {box(2, 2, 0, 45, 43, 6, "dark")}
        {box(0, 0, 6, 49, 47, 105, "casting")}
        {box(3, -2, 11, 43, 2, 95, "dark")}
        {box(9, -3, 75, 31, 1, 21, "mint")}
        <path d="M7 -81l5 3 3 -3 4 8 3 -4 3 5 4 2" fill="none" stroke="#134c4b" strokeWidth="1.7" />
        {[84, 89, 94, 99].map(pz => <path key={pz} d={`M${project(49, 10, pz)}l23 -13.3`} stroke="#112132" strokeWidth="2" />)}
        {["#65e6be", "#ff8244"].map((fill, i) => <circle key={fill} transform={move(14 + i * 18, -4, 65)} r="3.5" fill={fill} />)}
        {[20, 25, 30, 35, 40].map(pz => <path key={pz} d={`M${project(10, -2, pz)}L${project(39, -2, pz)}`} stroke="#668097" strokeWidth="2" />)}
      </g>)}
    </g>
    {tag("x", 53, 52, project(-96, 18, 147))}
    {tag("spindle", 21, 135, project(toolX - 10, -5, surface + z + 54))}
    {tag("fixture", 18, 213, project(-w / 2, tableY - d / 2 - 5, 52))}
    {tag("frame", 24, 304, project(-95, -100, 13))}
    {tag("y", 132, 368, project(0, -116, 24))}
    {tag("z", 423, 51, project(toolX + 14, 3, 181))}
    {tag("control", 456, 175, project(162, 77, 111))}
  </svg>;
}
