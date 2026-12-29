/**
 * 数据任务定时调度器：30s tick，领取到期调度（claimDueSchedules 先推进 next_run_at 再返回
 * 任务 id），复用 runTask 触发——单飞/日志/超时/停止由执行器保证。
 * 应用退出期间不执行；重启后过期的调度补跑一次（catchUp=false 可关）。设计见 docs/tasks.md。
 */
import { claimDueSchedules, runTask } from "./tasks";

const TICK_MS = 30_000;

let timer: NodeJS.Timeout | null = null;

function tick(): void {
  let due: string[];
  try {
    due = claimDueSchedules();
  } catch (e) {
    console.error("[task-scheduler] 领取到期调度失败:", e);
    return;
  }
  for (const id of due) {
    try {
      const r = runTask(id, "schedule");
      console.log(
        `[task-scheduler] ${id} 定时触发 runId=${r.runId}${r.alreadyRunning ? "（已在运行，单飞跳过）" : ""}`,
      );
    } catch (e) {
      // 领取与触发之间任务被停用/删除等：跳过本轮，下个 tick 重新评估
      console.error(`[task-scheduler] ${id} 触发失败:`, e);
    }
  }
}

export function initTaskScheduler(): void {
  if (timer) return;
  tick(); // 启动即 tick：补跑退出期间错过的调度（next_run_at 已过期）
  timer = setInterval(tick, TICK_MS);
  timer.unref(); // 不阻止应用退出
}

export function shutdownTaskScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
