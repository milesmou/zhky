import { useEffect, useRef, useState } from "react";
import { api, errorText, mapFlowCardRecords } from "../api";
import { watchImport } from "../flowImport";
import { useApp } from "../appContext";
import { FilePanel, useTaskIndicator, DataTable, ProgressBar } from "../components";
import type { FlowCardRecordRow } from "../types";
import {
  formatDuration,
  formatFileSize,
  formatNow,
} from "../utils";

export default function FlowCardPage({ active }: { active: boolean }) {
  const { settings, password, user, setUser, recordHistory, toast, notify, openSettings } = useApp();
  const [filePath, setFilePath] = useState("");
  const [fileName, setFileName] = useState("尚未选择 JSON 文件");
  const [fileMeta, setFileMeta] = useState("请选择流转卡导出的 .json 文件");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressPercent, setProgressPercent] = useState("0%");
  const [progressDetail, setProgressDetail] = useState("等待选择文件");
  const [records, setRecords] = useState<FlowCardRecordRow[]>([]);
  const [stage, setStage] = useState<"ready" | "upload" | "waiting" | "成功" | "失败" | "待确认" | "已取消">("ready");
  const [stopping, setStopping] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const uploading = useRef(false);
  const activeRef = useRef(active);
  useEffect(() => { activeRef.current = active; }, [active]);
  useEffect(() => {
    if (!running) return;
    const startTime = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startTime) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const [footer, setFooter] = useState("尚无导入记录");
  const [loading, setLoading] = useState(false);
  const runningRef = useRef(false);
  const loadingRef = useRef(false);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);

  useTaskIndicator("flowcard", running);
  const chooseFile = async (selected: string) => {
    try {
      const meta = await api.getFileMeta(selected);
      setFilePath(selected);
      setStage("ready");
      setSeconds(0);
      setFileName(meta.name);
      setFileMeta(`${formatFileSize(meta.size)} · 选择于 ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`);
      setProgress(0);
      setProgressPercent("0%");
      setProgressDetail("文件已就绪，可以开始导入");
    } catch (error) {
      notify(errorText(error), "warning");
    }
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
      if (!uploading.current || controller.current?.signal.aborted) return;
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
    if (runningRef.current || loadingRef.current || !filePath) return;
    if (!settings.username.trim() || !password) {
      notify("请先在系统设置中配置登录账号和密码。", "warning");
      openSettings();
      return;
    }

    const startedAt = new Date();
    const startedAtMs = startedAt.getTime();
    const currentFileName = fileName;
    let status: "成功" | "失败" | "待确认" | "已取消" = "待确认";
    const attempt = new AbortController();
    controller.current = attempt;
    const { signal } = attempt;
    let submitted = false;
    setStopping(false);
    setStage("upload");
    setSeconds(0);
    runningRef.current = true;
    setRunning(true);
    setProgress(0);
    setProgressPercent("0%");
    setProgressDetail("正在校验登录状态…");

    try {
      const login = await api.ensureAuth(settings.username, password);
      if (login) setUser(login);
      signal.throwIfAborted();
      setProgressDetail("正在核对已有导入记录…");
      const baseline = await api.fetchFlowCardRecords(50);
      if (!Array.isArray(baseline.data)) throw new Error("暂时无法核对导入记录，请稍后重试。");
      const before = mapFlowCardRecords(baseline);
      if (before.rows.some((row) => !row.id) || (!before.rows.length && before.total > 0)) {
        throw new Error("服务器未返回有效记录标识，请刷新记录后重试。");
      }
      const previous = new Set(before.rows.map((row) => row.id));
      signal.throwIfAborted();
      setProgressDetail("正在上传流转卡数据…");
      uploading.current = true;
      await api.importFlowCard(filePath);
      uploading.current = false;
      submitted = true;
      setStage("waiting");
      setProgress(100);
      setProgressPercent("已上传");
      setProgressDetail("文件已提交，正在等待服务器确认…");
      let retries = 0;
      status = await watchImport(async () => {
        try {
          const mapped = mapFlowCardRecords(await api.fetchFlowCardRecords(50));
          if (signal.aborted || controller.current !== attempt) return [];
          setRecords(mapped.rows.slice(0, 10));
          setFooter("服务器共 " + mapped.total + " 条，显示最近 " + Math.min(mapped.rows.length, 10) + " 条导入记录");
          setProgressDetail("文件已提交，正在等待服务器确认…");
          retries = 0;
          return mapped.rows;
        } catch (error) {
          if (!signal.aborted && controller.current === attempt) {
            setProgressDetail("暂时无法读取导入记录，正在重试…");
            if (++retries === 1) await api.logDetails("查询导入结果失败：" + errorText(error));
          }
          return [];
        }
      }, previous, currentFileName, login?.userName || user?.userName || settings.doctorName, signal);
      if (status === "成功") {
        setProgressDetail("服务器已确认导入成功");
        toast("流转卡数据导入成功");
      } else if (status === "失败") {
        setProgressDetail("导入失败，请查看导入日志");
        notify("服务器报告导入失败，请查看导入记录中的日志。", "warning");
      } else {
        const message = signal.aborted ? "已停止监听，服务器仍可能继续处理" : "无法确认导入结果，请核对服务器记录后再决定是否重试";
        setProgressDetail(message);
        toast(message);
      }
    } catch (error) {
      const message = errorText(error);
      if (signal.aborted || message.includes("已取消")) {
        status = submitted ? "待确认" : "已取消";
        setProgressDetail(submitted ? "已停止监听，请核对服务器记录" : "已取消上传");
      } else {
        status = submitted ? "待确认" : "失败";
        setProgressDetail(submitted ? "结果待确认" : "提交未完成");
        await api.logDetails("流转卡导入异常：" + message);
        notify(message, "warning");
      }
    } finally {
      uploading.current = false;
      controller.current = null;
      setStage(status);
      setStopping(false);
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
        if (activeRef.current && !submitted) void refreshRef.current();
      }
    }
  };

  const cancel = async () => {
    if (!controller.current || controller.current.signal.aborted) return;
    setProgressDetail(stage === "waiting" ? "正在停止监听…" : "正在取消上传…");
    setStopping(true);
    controller.current.abort();
    if (uploading.current) {
      try {
        await api.cancelFlowCardImport();
      } catch (error) {
        await api.logDetails("取消上传失败：" + errorText(error));
        notify("未能取消上传，请核对服务器记录。", "warning");
      }
    }
  };

  return (
    <div className="page">
      <FilePanel extension="json" name={fileName} meta={fileMeta} busy={running} onSelect={chooseFile}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={running || loading || !filePath}
          onClick={start}
        >
          开始导入
        </button>
      </FilePanel>

      <section className="card overview">
        <div className="import-steps">
          <span className={stage === "upload" ? "current" : progress === 100 ? "done" : ""}>1　文件上传</span>
          <span className={stage === "waiting" ? "current" : stage === "成功" ? "done" : ""}>2　服务端处理</span>
          <span className={stage === "成功" ? "done" : stage === "失败" ? "failed" : ""}>
            3　{["ready", "upload", "waiting"].includes(stage) ? "确认结果" : stage}
          </span>
        </div>
        <div className="task-summary">
          <div className="task-progress">
            <div className="progress-line">
              <span title={progressDetail}>{progressDetail} · {seconds} 秒</span>
              <strong>{progressPercent}</strong>
            </div>
            <ProgressBar value={progress} />
          </div>
          <button type="button" className="btn btn-danger compact" disabled={!running || stopping} onClick={cancel}>
            {stage === "waiting" ? "停止监听" : "取消上传"}
          </button>
        </div>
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
          rowKey={(row, index) => row.id || String(index)}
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
