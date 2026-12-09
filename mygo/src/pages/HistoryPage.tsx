import { useApp } from "../appContext";
import { DataTable, PageActions } from "../components";

export default function HistoryPage() {
  const { history, clearHistory, confirm, toast } = useApp();

  const clear = async () => {
    if (!(await confirm("确定清空本机历史任务记录吗？"))) return;
    await clearHistory();
    toast("历史任务已清空");
  };

  return (
    <div className="page">
      <PageActions page="history">
        <button type="button" className="btn btn-secondary compact" onClick={() => void clear()}>
          清空历史
        </button>
      </PageActions>
      <section className="card table-card">
        <DataTable
          rows={history}
          rowKey={(row, index) => `${row.startedAt}-${row.type}-${index}`}
          emptyText="暂无历史任务"
          columns={[
            { title: "任务类型", width: "130px", render: (row) => row.type },
            { title: "检查范围 / 文件", render: (row) => row.scope },
            { title: "开始时间", width: "150px", render: (row) => row.startedAt },
            { title: "状态", width: "66px", render: (row) => row.status },
            { title: "处理数量", width: "70px", render: (row) => row.total },
            { title: "发现问题", width: "70px", render: (row) => row.problems },
            { title: "用时", width: "60px", render: (row) => row.duration },
          ]}
        />
        <div className="table-footer">最多保留 100 条历史任务</div>
      </section>
    </div>
  );
}
