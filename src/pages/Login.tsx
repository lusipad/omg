import { Link } from "react-router";
import { Blocks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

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
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1.5 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-lg border border-primary/30 bg-primary/10 text-primary">
            <Blocks className="size-5" />
          </div>
          <CardTitle className="text-base">构元 · 机械造物与仿真平台</CardTitle>
          <CardDescription className="text-xs">
            从零拼装机械结构，在浏览器中运行真实刚体与机电仿真。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Button asChild className="w-full" size="lg">
            <Link to="/twin">直接进入本机造物台</Link>
          </Button>
          <Button
            className="w-full"
            size="sm"
            variant="outline"
            onClick={() => {
              window.location.href = getOAuthUrl();
            }}
          >
            使用 Kimi 账号登录（云端项目）
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
