import { useRef, useState } from "react";
import { api, errorText } from "../api";
import { useApp } from "../appContext";
import { CopyCode, DataTable, SearchBox, StatCard, PageActions } from "../components";
import { parseHazardWorkbook } from "../excel";
import type { HazardCheckRow, HazardExcelRow } from "../types";
import {
  distinctIgnoreCase,
  escapeTxt,
  formatDuration,
  formatFileSize,
  formatNow,
  matchesSearch,
} from "../utils";

export default function HazardPage() {
  const { settings, password, setUser, recordHistory, toast, notify, openSettings } = useApp();
  const [filePath, setFilePath] = useState("");
  const [fileName, setFileName] = useState("尚未选择 Excel 文件");
  const [fileMeta, setFileMeta] = useState("支持 .xlsx 文件");
  const [rows, setRows] = useState<HazardExcelRow[]>([]);
  const [results, setResults] = useState<HazardCheckRow[]>([]);
  const [running, setRunning] = useState(false);
  const [searchText, setSearchText] = useState("");
  const resultsRef = useRef<HazardCheckRow[]>([]);

  const chooseExcel = async () => {
    try {
      const selected = await api.openFileDialog({
        title: "选择职业危害 Excel",
        filters: [{ name: "Excel 工作簿", extensions: ["xlsx"] }],
      });
      if (!selected) return;
      const meta = await api.getFileMeta(selected);
      const bytes = await api.readBinaryFile(selected);
      const parsed = await parseHazardWorkbook(new Uint8Array(bytes));
      setFilePath(selected);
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
    setRunning(true);
    resultsRef.current = [];
    setResults([]);

    try {
      const login = await api.ensureAuth(settings.username, password);
      if (login) setUser(login);

      for (const row of rows) {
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
        resultsRef.current = [...resultsRef.current, result];
        setResults(resultsRef.current);
      }
    } catch (error) {
      status = "失败";
      await api.logDetails(`职业危害核对异常：${errorText(error)}`);
      notify(errorText(error), "warning");
    } finally {
      const elapsed = Date.now() - startedAt;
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
  const missing = results.filter((row) => row.status === "缺少").length;
  const filtered = results.filter((row) =>
    matchesSearch(searchText, row.regCode, row.name, row.result),
  );

  return (
    <div className="page">
      <PageActions page="hazard">
        <button type="button" className="btn btn-secondary compact" onClick={exportResults}>
          导出结果
        </button>
        <button
          type="button"
          className="btn btn-secondary compact"
          onClick={() =>
            notify(
              "职业危害核验功能说明\n\n" +
                "1. 导入包含体检编号及应配置职业危害的 Excel 文件。\n" +
                "2. 优先从“备注”列读取要求；备注为空时使用“职业危害”列，并自动识别多个危害名称。\n" +
                "3. 通过体检编号获取系统中已登记的职业危害，与 Excel 要求逐项对比。\n" +
                "4. 结果分为“通过”、“缺少”和“失败”，并明确列出系统中尚未登记的危害项。\n\n" +
                "核验明细可导出为 TXT 结果文件。",
            )
          }
        >
          关于
        </button>
      </PageActions>

      <section className="card file-card">
        <div className="file-icon green">X</div>
        <div className="file-info">
          <div className="file-name">{fileName}</div>
          <div className="file-meta">{fileMeta}</div>
        </div>
        <button type="button" className="btn btn-secondary" onClick={chooseExcel}>
          选择 Excel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={running || rows.length === 0}
          onClick={start}
        >
          开始核对
        </button>
      </section>

      <div className="stat-grid">
        <StatCard label="导入人数" value={rows.length} accent="var(--ink)" glyph="▦" />
        <StatCard label="已核对" value={results.length} accent="var(--blue)" glyph="◎" />
        <StatCard label="核对通过" value={passed} accent="var(--success)" glyph="✓" />
        <StatCard label="缺少危害" value={missing} accent="var(--warning)" glyph="!" />
      </div>

      <section className="card table-card">
        <div className="table-header">
          <h2>
            核对结果 <span className="muted">全部 {results.length} · 缺少危害 {missing}</span>
          </h2>
          <SearchBox
            value={searchText}
            onChange={setSearchText}
            placeholder="搜索体检编号、姓名或危害"
          />
        </div>
        <DataTable
          rows={filtered}
          rowKey={(row, index) => `${row.regCode}-${index}`}
          emptyText="暂无核对结果"
          minWidth={1020}
          columns={[
            { title: "状态", width: "64px", render: (row) => row.status },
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
          共 {results.length} 条记录，其中 {missing} 条需要处理
        </div>
      </section>
    </div>
  );
}
