import { useEffect, useState } from "react";
import { EyeIcon, EyeOffIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import { Input } from "@holdwell/ui/components/input";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";

interface EnvVar {
  key: string;
  value: string;
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** 设置·功能·数据源·数据任务：环境变量配置（注入任务脚本执行环境） */
function TaskEnvPanel() {
  const [vars, setVars] = useState<EnvVar[]>([]);
  const [saved, setSaved] = useState<EnvVar[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [reveal, setReveal] = useState<Record<number, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    dispatch<{ vars: EnvVar[] }>("task_env_list")
      .then((r) => {
        setVars(r.vars);
        setSaved(r.vars);
        setLoaded(true);
      })
      .catch((e) => {
        setError(cleanDispatchError(e));
        setLoaded(true);
      });
  }, []);

  const dirty = JSON.stringify(vars) !== JSON.stringify(saved);
  const keys = vars.map((v) => v.key.trim());
  const invalid =
    keys.some((k) => !KEY_RE.test(k)) ||
    new Set(keys).size !== keys.length;

  const update = (i: number, patch: Partial<EnvVar>) => {
    setVars((vs) => vs.map((v, j) => (j === i ? { ...v, ...patch } : v)));
    setError(null);
    setFlash(false);
  };
  const remove = (i: number) => {
    setVars((vs) => vs.filter((_, j) => j !== i));
    setError(null);
    setFlash(false);
  };
  const add = () => {
    setVars((vs) => [...vs, { key: "", value: "" }]);
    setError(null);
    setFlash(false);
  };
  const save = () => {
    setError(null);
    dispatch<{ vars: EnvVar[] }>("task_env_set", {
      vars: vars.map((v) => ({ key: v.key.trim(), value: v.value })),
    })
      .then((r) => {
        setVars(r.vars);
        setSaved(r.vars);
        setFlash(true);
      })
      .catch((e) => setError(cleanDispatchError(e)));
  };

  return (
    // 顶部间距由布局 48px 固定 header 提供（对齐外观/通用面板）
    <div className="flex flex-col gap-2 px-6 pb-6 pl-4">
      <p className="mt-3 text-sm leading-normal text-foreground/50">环境变量</p>

      <section className="flex flex-col gap-3 rounded-xl bg-card px-4 py-4">
        {error ? <p className="text-xs text-destructive">{error}</p> : null}

        <div className="flex flex-col gap-2">
          {vars.map((v, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                className="w-48 font-mono text-xs"
                placeholder="KEY"
                value={v.key}
                aria-label={`变量名 ${i + 1}`}
                onChange={(e) => update(i, { key: e.target.value })}
              />
              <div className="relative min-w-0 flex-1">
                <Input
                  type={reveal[i] ? "text" : "password"}
                  className="pr-8 font-mono text-xs"
                  placeholder="value"
                  value={v.value}
                  aria-label={`变量值 ${i + 1}`}
                  onChange={(e) => update(i, { value: e.target.value })}
                />
                <button
                  type="button"
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={reveal[i] ? "隐藏值" : "显示值"}
                  onClick={() =>
                    setReveal((r) => ({ ...r, [i]: !r[i] }))
                  }
                >
                  {reveal[i] ? (
                    <EyeOffIcon className="size-4" />
                  ) : (
                    <EyeIcon className="size-4" />
                  )}
                </button>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="删除变量"
                onClick={() => remove(i)}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          {loaded && vars.length === 0 ? (
            <p className="text-xs text-foreground/50">还没有环境变量</p>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={add}>
            <PlusIcon />
            添加变量
          </Button>
          <Button size="sm" disabled={!loaded || !dirty || invalid} onClick={save}>
            保存
          </Button>
          {flash ? <span className="text-xs text-success">已保存</span> : null}
          {invalid ? (
            <span className="text-xs text-destructive">键名非法或重复</span>
          ) : null}
        </div>
      </section>
    </div>
  );
}

export default TaskEnvPanel;