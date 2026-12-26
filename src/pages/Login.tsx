import { Link } from "react-router";
import {
  ArrowRight,
  ArrowUpRight,
  Blocks,
  Cloud,
  FlaskConical,
  FolderInput,
  Library,
  Monitor,
  Package,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import "./Login.css";

function getOAuthUrl() {
  const kimiAuthUrl = import.meta.env.VITE_KIMI_AUTH_URL;
  const appID = import.meta.env.VITE_APP_ID;
  const redirectUri = `${window.location.origin}/api/oauth/callback`;
  const state = btoa(redirectUri);

  const url = new URL(`${kimiAuthUrl}/api/oauth/authorize`);
  url.searchParams.set("client_id", appID);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "profile");
  url.searchParams.set("state", state);

  return url.toString();
}

const FLOW_STEPS = [
  { step: "01", label: "原理", hint: "调变量看后果" },
  { step: "02", label: "拼装", hint: "拆改与吸合装配" },
  { step: "03", label: "仿真", hint: "三维回放与曲线" },
  { step: "04", label: "工程复核", hint: "依据与来源追溯" },
] as const;

const INTENT_ENTRIES = [
  {
    to: "/twin",
    badge: "首次推荐",
    title: "做原理实验",
    summary: "直接打开可动实验台，改一项参数立刻看见受力、位移或曲线变化与依据。",
    cta: "进入造物台",
    icon: FlaskConical,
    primary: true,
  },
  {
    to: "/twin?view=sandbox&level=free-sandbox",
    badge: "从零搭建",
    title: "空白画布自由搭",
    summary: "放置首个基准件并沿安装面吸合，生成 BOM、干涉校验并直接送入物理仿真。",
    cta: "打开空白画布",
    icon: Blocks,
    primary: false,
  },
  {
    to: "/twin?view=examples",
    badge: "问题导向",
    title: "浏览标准算例",
    summary: "按定位响应、末端轨迹、加工偏差与产线节拍挑选算例，在独立工作区试跑。",
    cta: "查看算例库",
    icon: Library,
    primary: false,
  },
  {
    to: "/twin?view=resources",
    badge: "已有资料",
    title: "导入模型与清单",
    summary: "拖入 XML / URDF / JSON / BOM 或规格手册，先核对写入范围再直达装配。",
    cta: "进入导入中心",
    icon: FolderInput,
    primary: false,
  },
] as const;

export default function Login() {
  const cloudAvailable = Boolean(import.meta.env.VITE_KIMI_AUTH_URL && import.meta.env.VITE_APP_ID);

  return (
    <div className="entry">
      <header>
        <div className="studio-brand">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />
          构元
          <span className="studio-brand-caption">工程平台</span>
        </div>
        <div className="flex items-center gap-3">
          {cloudAvailable ? (
            <Button
              variant="outline"
              className="bg-black/30 px-4 text-[13px] backdrop-blur-md"
              onClick={() => {
                window.location.href = getOAuthUrl();
              }}
            >
              <Cloud /> 使用 Kimi 登录云端项目
            </Button>
          ) : (
            <span
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-muted-foreground"
              title="当前环境未配置云端登录，全部造物与仿真能力可在本机离线运行"
            >
              <Monitor size={14} className="text-primary" /> 本机离线工作区
            </span>
          )}
        </div>
      </header>

      <main className="page-enter">
        <img
          className="entry__arm"
          src={`${import.meta.env.BASE_URL}studio/arm.webp`}
          alt=""
          fetchPriority="high"
        />
        <div className="entry__content">
          <p className="entry__label">机械造物与多求解器仿真</p>
          <h1>
            从一个零件，
            <br />
            到一台机器<span>。</span>
          </h1>
          <p className="entry__intro">
            在浏览器里动手改结构、调驱动并运行真实求解。每个结果都能追回工况、公式与部件来源。
          </p>

          <ol className="entry__chain" aria-label="构元工程闭环">
            {FLOW_STEPS.map((item, idx) => (
              <li key={item.step} className="entry__chain-step">
                <span className="mono entry__chain-num">{item.step}</span>
                <span className="entry__chain-label">{item.label}</span>
                <span className="entry__chain-hint">{item.hint}</span>
                {idx < FLOW_STEPS.length - 1 && (
                  <ArrowRight className="entry__chain-arrow" aria-hidden="true" />
                )}
              </li>
            ))}
          </ol>

          <section aria-labelledby="entry-intent-heading" className="entry__matrix-wrap">
            <div className="entry__matrix-head">
              <h2 id="entry-intent-heading">按当前来意进入</h2>
              <span>无需注册即可在浏览器运行本机工程</span>
            </div>
            <div className="entry__matrix">
              {INTENT_ENTRIES.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`entry__card ${item.primary ? "entry__card--primary" : ""}`}
                  >
                    <div className="entry__card-top">
                      <span className="entry__card-icon" aria-hidden="true">
                        <Icon size={18} strokeWidth={1.8} />
                      </span>
                      <span className="entry__card-badge">{item.badge}</span>
                      <ArrowUpRight className="entry__card-arrow" size={16} aria-hidden="true" />
                    </div>
                    <h3 className="entry__card-title">{item.title}</h3>
                    <p className="entry__card-desc">{item.summary}</p>
                    <span className="entry__card-cta">
                      {item.cta}
                      <ArrowRight size={14} aria-hidden="true" />
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        </div>
      </main>

      <nav aria-label="专业工具直达">
        <div className="entry__nav-links">
          <Link to="/twin?view=workbench">
            <Workflow /> 专业求解工作台 <ArrowUpRight />
          </Link>
          <Link to="/twin?view=resources">
            <Package /> 器件与模型库 <ArrowUpRight />
          </Link>
          <Link to="/twin?view=examples">
            <Library /> 标准算例库 <ArrowUpRight />
          </Link>
        </div>
        <span className="entry__nav-note">
          <ShieldCheck size={14} aria-hidden="true" />
          所有初算与仿真均保留工况与适用边界
        </span>
      </nav>
    </div>
  );
}
