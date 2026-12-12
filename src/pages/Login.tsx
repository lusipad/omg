import { Link } from "react-router";
import { ArrowRight, ArrowUpRight, Cloud, Library, Monitor, Package, Workflow } from "lucide-react";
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

export default function Login() {
  const cloudAvailable = Boolean(import.meta.env.VITE_KIMI_AUTH_URL && import.meta.env.VITE_APP_ID);
  return (
    <div className="entry">
      <header>
        <div className="studio-brand">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />构元
          <span className="studio-brand-caption">工程平台</span>
        </div>
        {cloudAvailable ? (
          <Button variant="outline" className="bg-black/30 px-4 text-[13px] backdrop-blur-md"
            onClick={() => { window.location.href = getOAuthUrl(); }}>
            <Cloud /> 使用 Kimi 登录云端项目
          </Button>
        ) : (
          <span className="inline-flex items-center gap-2 text-[13px] text-muted-foreground" title="当前环境未配置云端登录">
            <Monitor size={16} /> 本机模式
          </span>
        )}
      </header>
      <main className="page-enter">
        <img className="entry__arm" src={`${import.meta.env.BASE_URL}studio/arm.webp`} alt="" fetchPriority="high" />
        <div className="entry__content">
          <p className="entry__label">机械造物与仿真</p>
          <h1>从一个零件，<br />到一台机器<span>。</span></h1>
          <p className="entry__intro">在浏览器里拼装机械结构，调节驱动参数。<br />运行仿真，用三维回放和曲线观察结果。</p>
          <div className="entry__actions">
            <Button asChild size="lg">
              <Link to="/twin">进入本机造物台 <ArrowRight /></Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/twin?view=examples"><Library /> 浏览标准算例</Link>
            </Button>
          </div>
        </div>
      </main>
      <nav aria-label="专业工具">
        <Link to="/twin?view=resources"><Package /> 器件与模型库 <ArrowUpRight /></Link>
        <Link to="/twin?view=workbench"><Workflow /> 求解工作台 <ArrowUpRight /></Link>
      </nav>
    </div>
  );
}
