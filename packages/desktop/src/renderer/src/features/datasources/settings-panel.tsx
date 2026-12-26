import { useState } from "react";

import { Tabs, TabsList, TabsTrigger } from "@holdwell/ui/components/tabs";

import TaskEnvPanel from "../tasks/env-panel";

/** 设置·功能·数据源：页签承载各类数据源配置（当前：数据任务=执行环境变量） */
function DataSourcesPanel() {
  const [tab, setTab] = useState("tasks");

  return (
    // main 为 overflow-hidden：页签固定 + 内容单一滚动区
    <div className="flex h-full min-h-0 flex-col">
      {/* 页签贴内容区顶（无 pt）、靠右对齐 */}
      <div className="shrink-0 px-6 pl-4">
        <Tabs value={tab} onValueChange={setTab} className="flex justify-end">
          <TabsList>
            <TabsTrigger value="tasks">数据任务</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "tasks" ? <TaskEnvPanel /> : null}
      </div>
    </div>
  );
}

export default DataSourcesPanel;