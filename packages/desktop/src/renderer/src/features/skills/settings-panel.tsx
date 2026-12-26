import { useEffect, useState } from "react";

import { FolderOpenIcon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";

import { cleanDispatchError } from "@/lib/dispatch";
import { ClaudeIcon } from "../connectors/claude-icon";

/** 与主进程 skills.ts 的返回结构对应（renderer 不直接 import main 代码） */
interface SkillTargetStatus {
  id: string;
  name: string;
  skillsDir: string;
  targetDir: string;
  installed: boolean;
  bundledAvailable: boolean;
  bundledDir: string;
}

/** 技能设置面板（对齐连接器面板：灰底白卡，卡内标题 14/500 + 描述 14/50%，控制件居右） */
function SkillsPanel() {
  const [skills, setSkills] = useState<SkillTargetStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);

  const refresh = () => {
    void window.holdwell
      ?.dispatch("list_skills")
      .then((r) => setSkills((r as { skills: SkillTargetStatus[] }).skills));
  };
  useEffect(refresh, []);

  const toggle = async (id: string, installed: boolean) => {
    setBusyId(id);
    setError(null);
    try {
      await window.holdwell?.dispatch(
        installed ? "uninstall_skill" : "install_skill",
        { agent: id },
      );
      refresh();
    } catch (e) {
      setError(cleanDispatchError(e));
    } finally {
      setBusyId(null);
    }
  };

  const revealDir = async () => {
    setRevealing(true);
    setError(null);
    try {
      await window.holdwell?.dispatch("reveal_skill_dir");
    } catch (e) {
      setError(cleanDispatchError(e));
    } finally {
      setRevealing(false);
    }
  };

  const bundledReady = skills?.some((s) => s.bundledAvailable) ?? false;

  return (
    // 顶部间距由布局的 48px 固定 header 提供，这里不再设置 padding-top
    <div className="flex flex-col gap-2 px-6 pb-6 pl-4">
      {/* 技能源状态卡：右侧只展示内置技能可用性，无交互控件 */}
      <section className="rounded-xl bg-card px-4 py-3">
        <div className="flex items-center">
          <div className="min-w-0 flex-1">
            <span className="text-sm font-medium leading-normal">
              HoldWell 技能
            </span>
            <div className="text-sm leading-normal text-foreground/50">
              安装后，智能体将获得使用 HoldWell 的技能指引
            </div>
          </div>
          {bundledReady ? (
            <Button
              variant="outline"
              size="icon-sm"
              className="ml-auto"
              disabled={revealing}
              onClick={() => void revealDir()}
              aria-label="打开内置技能目录"
              title="打开内置技能目录"
            >
              <FolderOpenIcon className="size-4" />
            </Button>
          ) : (
            <span className="ml-auto text-sm leading-normal text-destructive">
              未找到内置技能
            </span>
          )}
        </div>
      </section>

      <p className="mt-3 text-sm leading-normal text-foreground/50">智能体</p>

      {skills?.map((s) => {
        const Icon = s.id === "claude_code" ? ClaudeIcon : null;
        return (
          <section
            key={s.id}
            className="flex items-center gap-3 rounded-xl bg-card px-4 py-3"
          >
            {Icon ? <Icon className="size-8 shrink-0" /> : null}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium leading-normal">
                {s.name}
                {s.installed ? (
                  <span className="ml-2 text-sm text-foreground/50">
                    已安装
                  </span>
                ) : null}
              </div>
              <div
                className="mt-0.5 truncate text-sm leading-normal text-foreground/50"
                title={s.targetDir}
              >
                {s.targetDir}
              </div>
            </div>
            {s.installed ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busyId === s.id}
                onClick={() => void toggle(s.id, true)}
                aria-label={`卸载 ${s.name} 技能`}
              >
                卸载
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={!s.bundledAvailable || busyId === s.id}
                onClick={() => void toggle(s.id, false)}
                aria-label={`安装技能到 ${s.name}`}
              >
                安装
              </Button>
            )}
          </section>
        );
      })}

      {error ? (
        <div className="rounded-xl bg-card px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}
    </div>
  );
}

export default SkillsPanel;
