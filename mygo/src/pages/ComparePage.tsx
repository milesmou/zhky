import { useRef, useState } from "react";
import { api, errorText } from "../api";
import { useApp } from "../appContext";
import { FilePanel, Metrics, StatusTag, useTaskIndicator, CopyCode, DataTable, ProgressBar, SearchBox } from "../components";
import {
  compareLocalCloud,
  STATUS_ARCHIVE_MISSING,
  STATUS_DIFFERENT,
  STATUS_FAILED,
  STATUS_INQUIRY_UNFINISHED,
  STATUS_NOT_UPLOADED,
} from "../comparator";
import type { CompareRow } from "../types";
import {
  escapeTxt,
  formatDuration,
  formatFileSize,
  formatNow,
  matchesSearch,
  sleep,
} from "../utils";

class CancelledError extends Error {}

interface CompareStats {
  local: number;
  consistent: number;
  notUploaded: number;
  different: number;
  failed: number;
}

const EMPTY_STATS: CompareStats = {
  local: 0,
  consistent: 0,
  notUploaded: 0,
  different: 0,
  failed: 0,
};

export default function ComparePage() {
  const { settings, password, setUser, recordHistory, toast, notify, openSettings } = useApp();
  const [filePath, setFilePath] = useState("");
  const [fileName, setFileName] = useState("尚未选择本地 JSON 文件");
  const [fileMeta, setFileMeta] = useState("请选择本地流转卡导出的 .json 文件");
  const [rows, setRows] = useState<CompareRow[]>([]);
  const [stats, setStats] = useState<CompareStats>(EMPTY_STATS);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressPercent, setProgressPercent] = useState("0%");
  const [progressDetail, setProgressDetail] = useState("等待选择文件");
  const [searchText, setSearchText] = useState("");

  const rowsRef = useRef<CompareRow[]>([]);
  const statsRef = useRef<CompareStats>({ ...EMPTY_STATS });
  const totalRef = useRef(0);
  const cancelledRef = useRef(false);

  useTaskIndicator("compare", running);
  const chooseFile = async (selected: string) => {
    try {
      const meta = await api.getFileMeta(selected);
      setFilePath(selected);
      setSearchText("");
      setFileName(meta.name);
      setFileMeta(`${formatFileSize(meta.size)} · 选择于 ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`);
      rowsRef.current = [];
      statsRef.current = { ...EMPTY_STATS };
      totalRef.current = 0;
      setRows([]);
      setStats({ ...EMPTY_STATS });
      setProgress(0);
      setProgressPercent("0%");
      setProgressDetail("文件已就绪，可以开始对比");
    } catch (error) {
      notify(errorText(error), "warning");
    }
  };

  const start = async () => {
    if (running || !filePath) return;
    if (!settings.username.trim() || !password) {
      notify("请先在系统设置中配置登录账号和密码。", "warning");
      openSettings();
      return;
    }

    const startedAt = Date.now();
    let status = "成功";
    cancelledRef.current = false;
    setRunning(true);
    rowsRef.current = [];
    statsRef.current = { ...EMPTY_STATS };
    setRows([]);
    setStats({ ...EMPTY_STATS });
    setProgress(0);
    setProgressPercent("0%");
    setProgressDetail("正在读取本地 JSON 文件…");

    try {
      const login = await api.ensureAuth(settings.username, password);
      if (login) setUser(login);

      const text = await api.readTextFile(filePath);
      let items: any[];
      try {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) throw new Error("not array");
        items = parsed;
      } catch {
        throw new Error("本地 JSON 文件格式无效，需为流转卡导出的 JSON 数组。");
      }
      if (items.length === 0) {
        throw new Error("本地 JSON 文件中没有可对比的人员数据。");
      }

      totalRef.current = items.length;
      statsRef.current.local = items.length;
      setStats({ ...statsRef.current });

      for (let index = 0; index < items.length; index += 1) {
        if (cancelledRef.current) throw new CancelledError();
        const item = items[index] ?? {};
        const regManage = item.regManage ?? {};
        const regCode = String(regManage.regCode ?? "").trim();
        const regName = String(regManage.regName ?? "").trim();
        const idNo = String(regManage.idNo ?? "").trim();
        let row: CompareRow | null = null;

        if (!regCode) {
          row = {
            status: STATUS_FAILED,
            regCode: "—",
            name: regName || "—",
            idNo,
            difference: "本地记录缺少体检编号，无法与云端匹配",
          };
          statsRef.current.failed += 1;
        } else {
          const fetch = await api.fetchPersonForCompare(regCode);
          if (!fetch.success) {
            row = {
              status: STATUS_FAILED,
              regCode,
              name: regName || "—",
              idNo,
              difference: fetch.error ?? "云端查询失败",
            };
            statsRef.current.failed += 1;
          } else {
            const result = compareLocalCloud(item, fetch.data);
            const displayName = regName || String(fetch.data?.data?.regName ?? "—");
            if (result.status === "一致") {
              statsRef.current.consistent += 1;
            } else if (
              result.status === STATUS_NOT_UPLOADED ||
              result.status === STATUS_ARCHIVE_MISSING
            ) {
              statsRef.current.notUploaded += 1;
              row = {
                status: result.status,
                regCode,
                name: displayName,
                idNo,
                difference: result.difference,
              };
            } else if (
              result.status === STATUS_DIFFERENT ||
              result.status === STATUS_INQUIRY_UNFINISHED
            ) {
              statsRef.current.different += 1;
              row = {
                status: result.status,
                regCode,
                name: displayName,
                idNo,
                difference: result.difference,
              };
            } else {
              statsRef.current.failed += 1;
              row = {
                status: result.status,
                regCode,
                name: displayName,
                idNo,
                difference: result.difference,
              };
            }
          }
        }

        if (cancelledRef.current) throw new CancelledError();
        if (row) {
          rowsRef.current = [...rowsRef.current, row];
          setRows(rowsRef.current);
        }
        const processed = index + 1;
        setStats({ ...statsRef.current });
        const percent = (processed * 100) / items.length;
        setProgress(percent);
        setProgressPercent(`${Math.round(percent)}%`);
        setProgressDetail(
          `正在对比 ${processed} / ${items.length}（${regName || row?.name || "—"}）`,
        );
        await sleep(5);
      }

      if (cancelledRef.current) throw new CancelledError();
      setProgress(100);
      setProgressPercent("100%");
      setProgressDetail(`对比完成，共 ${items.length} 人`);
      toast("本地与云端对比完成");
    } catch (error) {
      if (error instanceof CancelledError) {
        status = "已停止";
        setProgressDetail("对比已取消");
      } else {
        status = "失败";
        setProgressDetail("对比失败");
        await api.logDetails(`本地与云端对比异常：${errorText(error)}`);
        notify(errorText(error), "warning");
      }
    } finally {
      const elapsed = Date.now() - startedAt;
      const problems =
        statsRef.current.notUploaded + statsRef.current.different + statsRef.current.failed;
      try {
        await recordHistory({
          type: "本地与云端对比",
          scope: fileName,
          startedAt: formatNow(new Date(startedAt)),
          status,
          total: totalRef.current,
          problems,
          duration: formatDuration(elapsed),
        });
      } finally {
        setRunning(false);
      }
    }
  };

  const cancel = () => {
    if (!running) return;
    cancelledRef.current = true;
    setProgressDetail("正在取消对比…");
  };

  const exportResults = async () => {
    if (rowsRef.current.length === 0) {
      notify(
        totalRef.current > 0
          ? "本次对比全部一致，没有需要导出的异常记录。"
          : "暂无对比结果，请先选择本地 JSON 文件并开始对比。",
        "warning",
      );
      return;
    }
    try {
      const path = await api.saveFileDialog({
        title: "导出结果",
        defaultPath: "本地与云端对比结果.txt",
        filters: [{ name: "TXT 文件", extensions: ["txt"] }],
      });
      if (!path) return;
      const headers = ["状态", "体检编号", "姓名", "身份证号", "差异说明"];
      const lines = [
        headers,
        ...rowsRef.current.map((row) => [
          row.status,
          row.regCode,
          row.name,
          row.idNo,
          row.difference,
        ]),
      ].map((line) => line.map(escapeTxt).join("\t"));
      await api.writeTextFile(path as string, `${lines.join("\r\n")}\r\n`);
      notify("导出完成。", "success");
    } catch (error) {
      await api.logDetails(`导出本地与云端对比结果失败：${errorText(error)}`);
      notify("导出失败，请检查文件是否正在使用或保存位置是否可写。", "warning");
    }
  };

  const filtered = rows.filter((row) =>
    matchesSearch(searchText, row.regCode, row.name, row.idNo, row.difference),
  );

  return (
    <div className="page">
      <FilePanel extension="json" name={fileName} meta={fileMeta} busy={running} onSelect={chooseFile}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={running || !filePath}
          onClick={start}
        >
          开始对比
        </button>
      </FilePanel>

      <section className="card overview">
        <Metrics items={[
          { label: "本地人数", value: stats.local, tone: "blue" },
          { label: "已上传一致", value: stats.consistent, tone: "success" },
          { label: "未上传", value: stats.notUploaded, tone: "warning" },
          { label: "数据不一致", value: stats.different, tone: "accent-ink" },
          { label: "查询失败", value: stats.failed, tone: "danger" },
        ]} />
        <div className="task-summary">
          <div className="task-progress">
            <div className="progress-line">
              <span title={progressDetail}>{progressDetail}</span>
              <strong>{progressPercent}</strong>
            </div>
            <ProgressBar value={progress} />
          </div>
          <button className="btn btn-danger compact" disabled={!running} onClick={cancel}>停止</button>
        </div>
      </section>

      <section className="card table-card">
        <div className="table-header">
          <h2>
            对比结果 <span className="muted">显示 {filtered.length} / {rows.length}</span>
          </h2>
          <button type="button" className="btn btn-secondary compact" onClick={exportResults}>
            导出全部
          </button>
          <SearchBox
            value={searchText}
            onChange={setSearchText}
            placeholder="搜索体检编号、姓名或差异"
          />
        </div>
        <DataTable
          minWidth={820}
          rows={filtered}
          rowKey={(row, index) => `${row.regCode}-${index}`}
          emptyText={searchText ? "没有符合条件的记录" : stats.local ? "暂无需显示的差异记录" : "选择 JSON 文件后开始对比"}
          columns={[
            { title: "状态", width: "114px", render: (row) => <StatusTag text={row.status} /> },
            {
              title: "体检编号",
              width: "150px",
              render: (row) => <CopyCode code={row.regCode} />,
            },
            { title: "姓名", width: "80px", render: (row) => row.name },
            { title: "身份证号", width: "150px", render: (row) => row.idNo },
            { title: "差异说明", render: (row) => row.difference },
          ]}
        />
        <div className="table-footer">
          共 {stats.local} 人，其中一致 {stats.consistent} 人（不显示）；{stats.notUploaded} 人未上传、
          {stats.different} 人数据不一致、{stats.failed} 人查询失败
        </div>
      </section>
    </div>
  );
}
