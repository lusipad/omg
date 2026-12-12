import { Routes, Route } from 'react-router'
import { lazy, Suspense } from "react";
import { IS_PAGES } from "./const";
import Home from './pages/Home'
import ComponentLibrary from "./pages/ComponentLibrary"
import Login from "./pages/Login"
import ModuleLibrary from "./pages/ModuleLibrary"
import NotFound from "./pages/NotFound"
import ProjectWorkbench from "./pages/ProjectWorkbench"
import ValidationCenter from "./pages/ValidationCenter"

const TwinStudio = lazy(() => import("./pages/TwinStudio"));
const studio = <Suspense fallback={<main role="status" className="studio-loading">正在打开构元工作台…</main>}><TwinStudio /></Suspense>;

export default function App() {
  if (IS_PAGES) return studio;
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/projects/:projectId" element={<ProjectWorkbench />} />
      <Route path="/modules" element={<ModuleLibrary />} />
      <Route path="/components" element={<ComponentLibrary />} />
      <Route path="/twin" element={studio} />
      <Route path="/validation" element={<ValidationCenter />} />
      <Route path="/login" element={<Login />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
