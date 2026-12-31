import { useEffect, useState } from "react";

import appIcon from "../../../../../resources/icon.png";

/** 关于（设置窗口）：展示应用图标、名称与版本号 */
function AboutPanel() {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    void window.holdwell
      ?.appInfo()
      .then((info) => setVersion(info.version))
      .catch(() => setVersion(null));
  }, []);

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6 pb-6">
      <img
        src={appIcon}
        alt="HoldWell"
        draggable={false}
        className="size-20 rounded-2xl shadow-sm"
      />
      <div className="flex flex-col items-center gap-1">
        <div className="text-lg font-semibold leading-normal">HoldWell</div>
        <div className="text-sm leading-normal text-muted-foreground">
          {version ? `版本 v${version}` : "版本读取中…"}
        </div>
      </div>
    </div>
  );
}

export default AboutPanel;
