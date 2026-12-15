import { useState } from "react";
import { useApp } from "../appContext";
import { DataTable, StatusTag } from "../components";

export default function HistoryPage() {
  const { history, clearHistory, confirm, toast, notify } = useApp();

  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const visible = history.filter((row) => (!type || type === row.type) && (!status || status === row.status));
  const clear = async () => {
    if (!(await confirm("确定清空本机历史任务记录吗？"))) return;
    await clearHistory();
    setType("");
    setStatus("");
    toast("历史任务已清空");
  };

  return (
    <div className="page">
      <section className="card table-card">
        <div className="table-header">
          <h2>历史任务 <span className="muted">{visible.length} / {history.length}</span></h2>
          <select className="input" aria-label="任务类型" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">全部类型</option>
            {[...new Set(history.map((row) => row.type))].map((value) => <option key={value}>{value}</option>)}
          </select>
          <select className="input" aria-label="任务状态" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部状态</option>
            {[...new Set(history.map((row) => row.status))].map((value) => <option key={value}>{value}</option>)}
          </select>
        </div>
        <DataTable
          minWidth={790}
          rows={visible}
          rowKey={(row, index) => `${row.startedAt}-${row.type}-${index}`}
          emptyText="暂无历史任务"
          columns={[
            {
              title: "任务类型", width: "146px", render: (row) => (
                <button className="code-cell" title="查看任务详情" onClick={() => notify([
                  row.type + " · " + row.status, row.scope, "开始时间 " + row.startedAt,
                  "处理数量 " + row.total, "发现问题 " + row.problems, "用时 " + row.duration,
                ].join("\n"))}>{row.type} ›</button>
              ),
            },
            { title: "检查范围 / 文件", render: (row) => row.scope },
            { title: "开始时间", width: "150px", render: (row) => row.startedAt },
            { title: "状态", width: "98px", render: (row) => <StatusTag text={row.status} /> },
            { title: "处理数量", width: "70px", render: (row) => row.total },
            { title: "发现问题", width: "70px", render: (row) => row.problems },
            { title: "用时", width: "90px", render: (row) => row.duration },
          ]}
        />
        <div className="table-footer history-footer">
          <span>最多保留 100 条历史任务</span>
          <button type="button" className="btn btn-secondary compact" onClick={() => void clear()}>
            清空历史
          </button>
        </div>
      </section>
    </div>
  );
}
