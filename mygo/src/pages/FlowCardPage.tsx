import { useEffect, useRef, useState } from "react";
import { api, errorText, mapFlowCardRecords } from "../api";
import { useApp } from "../appContext";
import { DataTable, ProgressBar, PageActions } from "../components";
import type { FlowCardRecordRow } from "../types";
import {
  formatDuration,
  formatFileSize,
  formatNow,
} from "../utils";

export default function FlowCardPage({ active }: { active: boolean }) {
  const { settings, password, setUser, recordHistory, toast, notify, navigate } = useApp();
  const [filePath, setFilePath] = useState("");
  const [fileName, setFileName] = useState("尚未选择 JSON 文件");
  const [fileMeta, setFileMeta] = useState("请选择流转卡导出的 .json 文件");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressPercent, setProgressPercent] = useState("0%");
  const [progressDetail, setProgressDetail] = useState("等待选择文件");
  const [records, setRecords] = useState<FlowCardRecordRow[]>([]);
  const [total, setTotal] = useState(0);
  const [footer, setFooter] = useState("尚无导入记录");
  const [loading, setLoading] = useState(false);
  const runningRef = useRef(false);
  const loadingRef = useRef(false);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);

  const chooseFile = async () => {
    try {
      const selected = await api.openFileDialog({
        title: "选择流转卡 JSON 文件",
        filters: [{ name: "JSON 文件", extensions: ["json"] }],
      });
      if (!selected) return;
      const meta = await api.getFileMeta(selected);
      setFilePath(selected);
      setFileName(meta.name);
      setFileMeta(`${formatFileSize(meta.size)} · 选择于 ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`);
      setProgress(0);
      setProgressPercent("0%");
      setProgressDetail("文件已就绪，可以开始导入");
    } catch (error) {
      notify(errorText(error), "warning");
    }
  };

  const addLocalRecord = (status: string, name: string, log: string, at: Date) => {
    const row: FlowCardRecordRow = {
      fileName: name,
      importedBy: settings.doctorName || "未登录",
      importedAt: formatNow(at),
      importLog: `${status}：${log}`,
    };
    setRecords((previous) => [row, ...previous].slice(0, 10));
    setTotal((previous) => previous + 1);
  };

  const refresh = async () => {
    if (loadingRef.current || runningRef.current) return;
    if (!settings.username.trim() || !password) {
      setFooter("请先在系统设置中配置登录账号和密码");
      return;
    }
    loadingRef.current = true;
    setLoading(true);
    setFooter("正在从服务器读取导入记录…");
    try {
      const login = await api.ensureAuth(settings.username, password);
      if (login) setUser(login);
      const response = await api.fetchFlowCardRecords(10);
      const mapped = mapFlowCardRecords(response);
      setRecords(mapped.rows);
      setTotal(mapped.total);
      setFooter(`服务器共 ${mapped.total} 条，仅显示最近 ${mapped.rows.length} 条导入记录`);
    } catch (error) {
      setFooter("服务器导入记录读取失败");
      await api.logDetails(`读取服务器流转卡导入记录异常：${errorText(error)}`);
      notify(errorText(error), "warning");
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };
  refreshRef.current = refresh;

  useEffect(() => {
    if (active) void refreshRef.current();
  }, [active]);

  useEffect(() => {
    const unlisten = api.onFlowCardUpload((payload) => {
      const value = Math.max(0, Math.min(100, Number(payload) || 0));
      setProgress(value);
      setProgressPercent(`${Math.round(value)}%`);
      setProgressDetail(
        value >= 100 ? "文件上传完成，正在等待服务端处理…" : "正在上传流转卡数据…",
      );
    });
    return () => {
      unlisten();
    };
  }, []);

  const start = async () => {
    if (running || !filePath) return;
    if (!settings.username.trim() || !password) {
      notify("请先在系统设置中配置登录账号和密码。", "warning");
      navigate("settings");
      return;
    }

    const startedAt = new Date();
    const startedAtMs = startedAt.getTime();
    const currentFileName = fileName;
    let status = "成功";
    runningRef.current = true;
    setRunning(true);
    setProgress(0);
    setProgressPercent("0%");
    setProgressDetail("正在校验登录状态…");

    try {
      const login = await api.ensureAuth(settings.username, password);
      if (login) setUser(login);
      setProgressDetail("正在上传流转卡数据…");
      const importLog = await api.importFlowCard(filePath);
      setProgress(100);
      setProgressPercent("100%");
      setProgressDetail("导入请求处理成功");
      addLocalRecord("成功", currentFileName, importLog, startedAt);
      toast("流转卡数据导入成功");
    } catch (error) {
      const message = errorText(error);
      if (message.includes("已取消")) {
        status = "已取消";
        setProgressDetail("导入已取消");
        addLocalRecord("已取消", currentFileName, "用户取消了本次导入", startedAt);
      } else {
        status = "失败";
        setProgressDetail("导入失败");
        addLocalRecord("失败", currentFileName, message, startedAt);
        await api.logDetails(`流转卡数据导入异常：${message}`);
        notify(message, "warning");
      }
    } finally {
      const elapsed = Date.now() - startedAtMs;
      try {
        await recordHistory({
          type: "流转卡数据导入",
          scope: currentFileName,
          startedAt: formatNow(startedAt),
          status,
          total: 1,
          problems: status === "失败" ? 1 : 0,
          duration: formatDuration(elapsed),
        });
      } finally {
        runningRef.current = false;
        setRunning(false);
        if (active) void refreshRef.current();
      }
    }
  };

  const cancel = async () => {
    if (!running) return;
    setProgressDetail("正在取消导入…");
    await api.cancelFlowCardImport().catch(() => undefined);
  };

  return (
    <div className="page">
      <PageActions page="flowcard">
        <button
          type="button"
          className="btn btn-secondary compact"
          onClick={() =>
            notify(
              "流转卡数据导入功能说明\n\n" +
                "1. 选择从站外系统导出的流转卡 JSON 文件。\n" +
                "2. 点击“开始导入”后，文件将上传到职业健康系统并由服务端处理。\n" +
                "3. 上传过程中可以取消任务；处理结果会显示在本页导入记录中。\n" +
                "4. 导入失败时请根据导入日志修正数据后重新提交。",
            )
          }
        >
          关于
        </button>
      </PageActions>

      <section className="card file-card">
        <div className="file-icon blue">{"{ }"}</div>
        <div className="file-info">
          <div className="file-name">{fileName}</div>
          <div className="file-meta">{fileMeta}</div>
        </div>
        <button type="button" className="btn btn-secondary" disabled={running} onClick={chooseFile}>
          选择 JSON
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={running || !filePath}
          onClick={start}
        >
          开始导入
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={!running}
          onClick={cancel}
        >
          取消导入
        </button>
      </section>

      <section className="card">
        <div className="progress-line">
          <span>{progressDetail}</span>
          <strong>{progressPercent}</strong>
        </div>
        <ProgressBar value={progress} />
      </section>

      <section className="card table-card">
        <div className="table-header">
          <h2>导入记录</h2>
          <button
            type="button"
            className="btn btn-secondary compact"
            disabled={running || loading}
            onClick={() => void refresh()}
          >
            刷新记录
          </button>
        </div>
        <DataTable
          rows={records}
          rowKey={(row, index) => `${row.fileName}-${row.importedAt}-${index}`}
          emptyText="尚无导入记录"
          columns={[
            {
              title: "导入文件名称",
              width: "32%",
              render: (row) => <span className="cell-ellipsis">{row.fileName}</span>,
            },
            {
              title: "导入人",
              width: "16%",
              render: (row) => <span className="cell-ellipsis">{row.importedBy}</span>,
            },
            {
              title: "导入时间",
              width: "16%",
              render: (row) => <span className="cell-ellipsis">{row.importedAt}</span>,
            },
            {
              title: "导入日志",
              render: (row) => <span className="cell-ellipsis">{row.importLog}</span>,
            },
          ]}
        />
        <div className="table-footer">{footer}</div>
      </section>
    </div>
  );
}
