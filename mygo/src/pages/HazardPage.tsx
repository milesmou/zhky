import { useRef, useState } from "react";
import { api, errorText } from "../api";
import { useApp } from "../appContext";
import { FilePanel, ProgressBar, Metrics, StatusTag, useTaskIndicator, CopyCode, DataTable } from "../components";
import { parseHazardWorkbook } from "../excel";
import type { HazardCheckRow, HazardExcelRow } from "../types";
import {
  distinctIgnoreCase,
  escapeTxt,
  formatDuration,
  formatNow,
} from "../utils";

export default function HazardPage() {
  const { settings, password, setUser, recordHistory, toast, notify, openSettings } = useApp();
  const [fileName, setFileName] = useState("尚未选择 Excel 文件");
  const [fileMeta, setFileMeta] = useState("支持 .xlsx 文件");
  const [rows, setRows] = useState<HazardExcelRow[]>([]);
  const [results, setResults] = useState<HazardCheckRow[]>([]);
  const [running, setRunning] = useState(false);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [detail, setDetail] = useState("等待选择文件");
  const stopped = useRef(false);
  const resultsRef = useRef<HazardCheckRow[]>([]);

  useTaskIndicator("hazard", running);
  const chooseExcel = async (selected: string) => {
    try {
      const meta = await api.getFileMeta(selected);
      const bytes = await api.readBinaryFile(selected);
      const parsed = await parseHazardWorkbook(new Uint8Array(bytes));
      setOnlyIssues(false);
      setDetail("文件已就绪");
      setFileName(meta.name);
      setFileMeta(`共 ${parsed.length} 条数据 · 导入于 ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`);
      setRows(parsed);
      resultsRef.current = [];
      setResults([]);
    } catch (error) {
      await api.logDetails(`Excel 解析失败：${errorText(error)}`);
      notify(`Excel 解析失败：${errorText(error)}`, "warning");
    }
  };

  const start = async () => {
    if (running || rows.length === 0) return;
    if (!settings.username.trim() || !password) {
      notify("请先在系统设置中配置登录账号和密码。", "warning");
      openSettings();
      return;
    }

    const startedAt = Date.now();
    let status = "已完成";
    stopped.current = false;
    setOnlyIssues(false);
    setDetail("正在核对");
    setRunning(true);
    resultsRef.current = [];
    setResults([]);

    try {
      const login = await api.ensureAuth(settings.username, password);
      if (login) setUser(login);

      for (const row of rows) {
        if (stopped.current) break;
        let result: HazardCheckRow;
        try {
          const person = await api.fetchPerson(row.体检编号);
          if (!person?.data) {
            result = {
              status: "失败",
              regCode: row.体检编号,
              name: row.姓名,
              packageName: row.套餐,
              monitoringType: row.监护种类,
              expectedHazards: row.requiredHazards.join("、"),
              existingHazards: "—",
              result: "档案请求失败",
            };
          } else {
            const existing = distinctIgnoreCase(
              (Array.isArray(person.data.regHazardList) ? person.data.regHazardList : [])
                .map((item: Record<string, any>) => String(item?.hazardName ?? "").trim())
                .filter(Boolean),
            );
            const existingKeys = new Set(existing.map((item) => item.toLowerCase()));
            const missing = row.requiredHazards.filter(
              (item) => !existingKeys.has(item.toLowerCase()),
            );
            result = {
              status: missing.length === 0 ? "通过" : "缺少",
              regCode: row.体检编号,
              name: row.姓名.trim() || String(person.data.regName ?? ""),
              packageName: row.套餐,
              monitoringType: row.监护种类,
              expectedHazards: row.requiredHazards.join("、"),
              existingHazards: existing.join("、"),
              result: missing.length === 0 ? "一致" : `缺少：${missing.join("、")}`,
            };
          }
        } catch (error) {
          await api.logDetails(`${row.体检编号} 职业危害核对请求失败：${errorText(error)}`);
          result = {
            status: "失败",
            regCode: row.体检编号,
            name: row.姓名,
            packageName: row.套餐,
            monitoringType: row.监护种类,
            expectedHazards: row.requiredHazards.join("、"),
            existingHazards: "—",
            result: "档案请求失败",
          };
        }
        if (stopped.current) break;
        resultsRef.current = [...resultsRef.current, result];
        setResults(resultsRef.current);
      }
    } catch (error) {
      status = "失败";
      await api.logDetails(`职业危害核对异常：${errorText(error)}`);
      notify(errorText(error), "warning");
    } finally {
      const elapsed = Date.now() - startedAt;
      if (stopped.current) status = "已停止";
      setDetail(status);
      setRunning(false);
      await recordHistory({
        type: "职业危害核对",
        scope: fileName,
        startedAt: formatNow(new Date(startedAt)),
        status,
        total: resultsRef.current.length,
        problems: resultsRef.current.filter((item) => item.status !== "通过").length,
        duration: formatDuration(elapsed),
      });
    }
  };

  const exportResults = async () => {
    try {
      const path = await api.saveFileDialog({
        title: "导出结果",
        defaultPath: "职业危害核对结果.txt",
        filters: [{ name: "TXT 文件", extensions: ["txt"] }],
      });
      if (!path) return;
      const headers = ["状态", "体检编号", "姓名", "套餐", "监护种类", "Excel要求危害", "系统已有危害", "核对结果"];
      const lines = [
        headers,
        ...resultsRef.current.map((row) => [
          row.status,
          row.regCode,
          row.name,
          row.packageName,
          row.monitoringType,
          row.expectedHazards,
          row.existingHazards,
          row.result,
        ]),
      ].map((line) => line.map(escapeTxt).join("\t"));
      await api.writeTextFile(path as string, `${lines.join("\r\n")}\r\n`);
      notify("导出完成。", "success");
    } catch (error) {
      await api.logDetails(`导出职业危害核对结果失败：${errorText(error)}`);
      notify("导出失败，请检查文件是否正在使用或保存位置是否可写。", "warning");
    }
  };

  const passed = results.filter((row) => row.status === "通过").length;
  const progress = rows.length ? results.length * 100 / rows.length : 0;
  const visible = onlyIssues ? results.filter((row) => row.status !== "通过") : results;
  const missing = results.filter((row) => row.status === "缺少").length;

  return (
    <div className="page">
      <FilePanel extension="xlsx" name={fileName} meta={fileMeta} busy={running} onSelect={chooseExcel}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={running || rows.length === 0}
          onClick={start}
        >
          开始核对
        </button>
      </FilePanel>

      <section className="card overview">
        <Metrics items={[
          { label: "导入人数", value: rows.length, tone: "blue" },
          { label: "已核对", value: results.length, tone: "accent-ink" },
          { label: "核对通过", value: passed, tone: "success" },
          { label: "缺少危害", value: missing, tone: "warning" },
          { label: "请求失败", value: results.length - passed - missing, tone: "danger" },
        ]} />
        <div className="task-summary">
          <div className="task-progress">
            <div className="progress-line">
              <span>{detail} · {results.length} / {rows.length}</span>
              <strong>{Math.round(progress)}%</strong>
            </div>
            <ProgressBar value={progress} />
          </div>
          <button className="btn btn-danger compact" disabled={!running || stopped.current}
            onClick={() => { stopped.current = true; setDetail("停止中"); }}>停止</button>
        </div>
      </section>

      <section className="card table-card">
        <div className="table-header">
          <h2>
            核对结果 <span className="muted">显示 {visible.length} / {results.length}</span>
          </h2>
          <button className="btn btn-secondary compact" aria-pressed={onlyIssues} onClick={() => setOnlyIssues(!onlyIssues)}>
            仅看异常
          </button>
          <button type="button" className="btn btn-secondary compact" onClick={exportResults}>
            导出全部
          </button>
        </div>
        <DataTable
          rows={visible}
          rowKey={(row, index) => `${row.regCode}-${index}`}
          emptyText={onlyIssues ? "没有符合条件的记录" : "选择 Excel 文件后开始核对"}
          minWidth={1020}
          columns={[
            { title: "状态", width: "82px", render: (row) => <StatusTag text={row.status} /> },
            {
              title: "体检编号",
              width: "165px",
              render: (row) => <CopyCode code={row.regCode} />,
            },
            { title: "姓名", width: "80px", render: (row) => row.name },
            { title: "套餐", width: "130px", render: (row) => row.packageName },
            { title: "监护种类", width: "90px", render: (row) => row.monitoringType },
            { title: "Excel 要求危害", width: "160px", render: (row) => row.expectedHazards },
            { title: "系统已有危害", width: "160px", render: (row) => row.existingHazards },
            { title: "核对结果", render: (row) => row.result },
          ]}
        />
        <div className="table-footer">
          共 {results.length} 条记录，其中 {results.length - passed} 条需要处理
        </div>
      </section>
    </div>
  );
}
