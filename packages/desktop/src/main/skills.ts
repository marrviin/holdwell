import { existsSync } from "node:fs";
import { cp, mkdir, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { app, shell } from "electron";

/**
 * Agent 技能安装：把内置技能目录（打包时随应用分发，见 electron-builder.yml
 * 的 extraResources）复制到各 agent 的技能目录。
 * 当前支持 Claude Code（用户级 ~/.claude/skills/）。
 */

const SKILL_PACKAGE = "holdwell";

const SKILL_TARGETS: Record<string, { name: string; skillsDir: string }> = {
  claude_code: {
    name: "Claude Code",
    skillsDir: join(homedir(), ".claude", "skills"),
  },
};

/** 内置技能源目录：打包读 resources，dev 从 app 根上溯到仓库根 skills/ */
function resolveBundledSkillsDir(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, "skills", SKILL_PACKAGE);
  }
  // dev：appPath = packages/desktop（跨 2 层到仓库根），__dirname 路径仅作兜底
  const candidates = [
    join(app.getAppPath(), "../../skills", SKILL_PACKAGE),
    join(__dirname, "../../../../skills", SKILL_PACKAGE),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
}

function targetDirOf(agent: string): string {
  return join(SKILL_TARGETS[agent].skillsDir, SKILL_PACKAGE);
}

/** 安装判定以 SKILL.md 存在为准（目录被外部动过也能自愈重装） */
function isInstalled(agent: string): boolean {
  return existsSync(join(targetDirOf(agent), "SKILL.md"));
}

function skillTargetStatus(agent: string) {
  const target = SKILL_TARGETS[agent];
  const bundledDir = resolveBundledSkillsDir();
  return {
    id: agent,
    name: target.name,
    skillsDir: target.skillsDir,
    targetDir: targetDirOf(agent),
    installed: isInstalled(agent),
    bundledAvailable: existsSync(join(bundledDir, "SKILL.md")),
    bundledDir,
  };
}

export interface SkillTargetStatus {
  id: string;
  name: string;
  skillsDir: string;
  targetDir: string;
  installed: boolean;
  bundledAvailable: boolean;
  bundledDir: string;
}

export function listSkills(): SkillTargetStatus[] {
  return Object.keys(SKILL_TARGETS).map(skillTargetStatus);
}

/** 已存在的安装先移入技能目录旁的 .trash/（加时间戳防覆盖），可手动找回 */
async function trashTargetDir(agent: string): Promise<string | null> {
  const targetDir = targetDirOf(agent);
  if (!existsSync(targetDir)) return null;
  const trashDir = join(SKILL_TARGETS[agent].skillsDir, ".trash");
  await mkdir(trashDir, { recursive: true });
  // 毫秒级时间戳防同秒内多次操作撞名
  const stamp = new Date().toISOString().replace(/\D/g, "");
  const trashedAs = join(trashDir, `${SKILL_PACKAGE}-${stamp}`);
  await rename(targetDir, trashedAs);
  return trashedAs;
}

export async function installSkill(agent: string): Promise<{
  agent: string;
  targetDir: string;
  backupPath: string | null;
}> {
  const target = SKILL_TARGETS[agent];
  if (!target) throw new Error(`Unknown agent: ${agent}`);
  const status = skillTargetStatus(agent);
  if (!status.bundledAvailable) {
    throw new Error(
      `内置技能源不存在（${status.bundledDir}），请确认应用为完整安装`,
    );
  }
  const backupPath = await trashTargetDir(agent);
  await mkdir(target.skillsDir, { recursive: true });
  await cp(status.bundledDir, status.targetDir, { recursive: true });
  return { agent, targetDir: status.targetDir, backupPath };
}

export async function uninstallSkill(agent: string): Promise<{
  agent: string;
  targetDir: string;
  removed: boolean;
  trashPath: string | null;
}> {
  const target = SKILL_TARGETS[agent];
  if (!target) throw new Error(`Unknown agent: ${agent}`);
  const targetDir = targetDirOf(agent);
  const trashPath = await trashTargetDir(agent);
  return { agent, targetDir, removed: trashPath !== null, trashPath };
}

/** 在 Finder 中打开内置技能源目录（用户可直接查看/编辑技能内容） */
export function revealBundledSkillDir(): { bundledDir: string } {
  const bundledDir = resolveBundledSkillsDir();
  if (!existsSync(bundledDir)) {
    throw new Error(`内置技能源不存在（${bundledDir}）`);
  }
  shell.showItemInFolder(bundledDir);
  return { bundledDir };
}
