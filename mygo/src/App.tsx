import { useEffect, useRef, useState } from "react";
import { api, errorText } from "./api";
import { AppContext, type ModalKind, type PageId } from "./appContext";
import { initialOf } from "./utils";
import type { LoginInfo, Settings, TaskHistoryRow } from "./types";
import QualityPage from "./pages/QualityPage";
import HazardPage from "./pages/HazardPage";
import FlowCardPage from "./pages/FlowCardPage";
import ComparePage from "./pages/ComparePage";
import HistoryPage from "./pages/HistoryPage";
import SettingsPage from "./pages/SettingsPage";

const DEFAULT_SETTINGS: Settings = {
  endpoint: "http://zhkytjzx.cn:2765/api",
  username: "",
  doctorId: "",
  doctorName: "",
};

const PAGE_TITLES: Record<PageId, string> = {
  quality: "人员档案质检",
  hazard: "职业危害核对",
  flowcard: "流转卡数据导入",
  compare: "本地与云端对比",
  history: "历史任务",
  settings: "系统设置",
};

const PAGE_SUBTITLES: Record<PageId, string> = {
  quality: "按日期核查人员档案的完整性与一致性",
  hazard: "比对 Excel 要求与云端危害登记结果",
  flowcard: "上传流转卡数据并查看最近导入记录",
  compare: "逐项定位本地数据与云端档案差异",
  history: "查看最近执行的任务及处理结果",
  settings: "管理服务连接、登录账号、医生信息与软件更新",
};

const NAV_GROUPS: { label: string; items: { page: PageId; label: string }[] }[] = [
  {
    label: "工作台",
    items: [
      { page: "quality", label: "数据质检" },
      { page: "hazard", label: "职业危害" },
      { page: "flowcard", label: "数据导入" },
      { page: "compare", label: "数据对比" },
    ],
  },
  {
    label: "管理",
    items: [
      { page: "history", label: "历史任务" },
      { page: "settings", label: "系统设置" },
    ],
  },
];

function NavIcon({ page }: { page: PageId }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  switch (page) {
    case "quality":
      return (
        <svg {...common}>
          <rect x="5" y="5" width="14" height="16" rx="3" />
          <path d="M9 3h6v4H9z" />
          <path d="m9 13 2 2 4-4" />
        </svg>
      );
    case "hazard":
      return (
        <svg {...common}>
          <path d="M12 3 5.5 5.7v5.6c0 4.1 2.7 7.4 6.5 9.2 3.8-1.8 6.5-5.1 6.5-9.2V5.7L12 3Z" />
          <path d="m9.2 11.8 1.9 1.9 3.8-3.8" />
        </svg>
      );
    case "flowcard":
      return (
        <svg {...common}>
          <path d="M12 15V4" />
          <path d="m8 8 4-4 4 4" />
          <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
        </svg>
      );
    case "compare":
      return (
        <svg {...common}>
          <path d="M5 8h12" />
          <path d="m14 5 3 3-3 3" />
          <path d="M19 16H7" />
          <path d="m10 13-3 3 3 3" />
        </svg>
      );
    case "history":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      );
    case "settings":
      return (
        <svg {...common}>
          <path d="M4 7h7M15 7h5M4 17h5M13 17h7" />
          <circle cx="13" cy="7" r="2" />
          <circle cx="11" cy="17" r="2" />
        </svg>
      );
  }
}

interface ModalState {
  message: string;
  kind: ModalKind;
  resolve?: (value: boolean) => void;
}

export default function App() {
  const [settingsReady, setSettingsReady] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [password, setPassword] = useState("");
  const [user, setUser] = useState<LoginInfo | null>(null);
  const [serviceStatus, setServiceStatus] = useState("服务配置就绪");
  const [history, setHistory] = useState<TaskHistoryRow[]>([]);
  const [activePage, setActivePage] = useState<PageId>("quality");
  const [pageActionsHost, setPageActionsHost] = useState<HTMLDivElement | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [toastMessage, setToastMessage] = useState("");
  const historyRef = useRef<TaskHistoryRow[]>([]);
  const toastTimer = useRef<number | null>(null);

  const toast = (message: string) => {
    setToastMessage(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMessage(""), 2400);
  };

  const notify = (message: string, kind: ModalKind = "info") => {
    setModal({ message, kind });
  };

  const confirm = (message: string, kind: ModalKind = "question") =>
    new Promise<boolean>((resolve) => {
      setModal({ message, kind, resolve });
    });

  const closeModal = (value: boolean) => {
    const current = modal;
    setModal(null);
    current?.resolve?.(value);
  };

  const recordHistory = async (row: TaskHistoryRow) => {
    const next = [row, ...historyRef.current].slice(0, 100);
    historyRef.current = next;
    setHistory(next);
    try {
      await api.saveHistory(next);
    } catch (error) {
      await api.logError(`保存历史任务失败：${errorText(error)}`);
    }
    if (row.status === "已完成" || row.status === "成功") {
      try {
        await api.showNotification("数据质检中心", `${row.type}已完成`);
      } catch (error) {
        await api.logDetails(`发送系统通知失败：${row.type}，${errorText(error)}`);
      }
    }
  };

  const clearHistory = async () => {
    historyRef.current = [];
    setHistory([]);
    try {
      await api.saveHistory([]);
    } catch (error) {
      await api.logError(`清空历史任务失败：${errorText(error)}`);
    }
  };

  useEffect(() => {
    let disposed = false;
    const load = async () => {
      const [loadedSettings, loadedPassword, loadedHistory] = await Promise.all([
        api.getSettings().catch(() => DEFAULT_SETTINGS),
        api.getPassword().catch(() => ""),
        api.getHistory().catch(() => []),
      ]);
      if (disposed) return;
      setSettings(loadedSettings);
      setPassword(loadedPassword);
      historyRef.current = loadedHistory;
      setHistory(loadedHistory);

      const trimmedEndpoint = loadedSettings.endpoint.trim();
      if (!trimmedEndpoint) {
        setServiceStatus("未配置服务地址");
        if (!disposed) setSettingsReady(true);
        return;
      }

      try {
        await api.configure(trimmedEndpoint);
      } catch (error) {
        setServiceStatus("服务地址无效");
        await api.logError(`服务地址配置失败：${errorText(error)}`);
        return;
      } finally {
        if (!disposed) setSettingsReady(true);
      }

      if (disposed) return;
      if (loadedSettings.username.trim() && loadedPassword) {
        setServiceStatus("正在校验登录状态…");
        try {
          const info = await api.ensureAuth(loadedSettings.username, loadedPassword);
          if (disposed) return;
          setServiceStatus(info ? "已自动重新登录" : "登录状态有效");
          if (info) {
            setUser(info);
            if (info.userId || info.userName) {
              const next = {
                ...loadedSettings,
                doctorId: info.userId || loadedSettings.doctorId,
                doctorName: info.userName || loadedSettings.doctorName,
              };
              setSettings(next);
              await api.saveSettings(next);
            }
          }
        } catch (error) {
          if (disposed) return;
          setServiceStatus("自动登录失败");
          await api.logError(`启动时校验登录状态失败：${errorText(error)}`);
        }
      }
    };
    void load();
    return () => {
      disposed = true;
    };
  }, []);

  const displayName = settings.doctorName.trim() || user?.userName?.trim() || "未登录";
  const displayInitial = initialOf(displayName);
  const loginStatusText = serviceStatus.includes("正在")
    ? "校验中…"
    : serviceStatus.includes("失败")
      ? "登录失败"
      : serviceStatus.includes("无效") || serviceStatus.includes("异常")
        ? "服务异常"
        : serviceStatus.includes("有效") ||
            serviceStatus.includes("成功") ||
            serviceStatus.includes("重新登录")
          ? "已登录"
          : "未登录";
  const loginStatusTone =
    loginStatusText === "登录失败" || loginStatusText === "服务异常"
      ? "warn"
      : loginStatusText === "校验中…"
        ? "pending"
        : loginStatusText === "未登录"
          ? "idle"
          : "";
  const context = {
    settings,
    setSettings,
    password,
    setPassword,
    user,
    setUser,
    serviceStatus,
    setServiceStatus,
    history,
    recordHistory,
    clearHistory,
    toast,
    notify,
    confirm,
    navigate: setActivePage,
    activePage,
    pageActionsHost,
  };

  return (
    <AppContext.Provider value={context}>
      <div className="app" inert={!settingsReady}>
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-mark">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <rect x="6.6" y="3.2" width="11.2" height="14" rx="2.3" fill="#ffffff" fillOpacity="0.32" />
                <rect x="4.6" y="5" width="11.6" height="14.4" rx="2.4" fill="#f7fcfd" />
                <rect x="6.9" y="7.8" width="4.4" height="1.5" rx="0.75" fill="#0e8a99" />
                <rect x="6.9" y="10.8" width="6.8" height="1.35" rx="0.68" fill="#b4d3d9" />
                <rect x="6.9" y="13.4" width="5.2" height="1.35" rx="0.68" fill="#c7dfe3" />
                <circle cx="16.4" cy="16.4" r="4.6" fill="#0f1f2b" />
                <circle cx="16.4" cy="16.4" r="3.6" fill="#14b8c4" />
                <path
                  d="m14.7 16.5 1.2 1.2 2.3-2.4"
                  stroke="#ffffff"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="brand-copy">
              <div className="brand-title">职业健康质检</div>
              <div className="brand-subtitle">OCCUPATIONAL HEALTH</div>
            </div>
          </div>
          <nav className="nav">
            {NAV_GROUPS.map((group) => (
              <div className="nav-group" key={group.label}>
                <div className="nav-label">{group.label}</div>
                {group.items.map((item) => (
                  <button
                    key={item.page}
                    type="button"
                    className={`nav-button ${activePage === item.page ? "active" : ""}`}
                    onClick={() => setActivePage(item.page)}
                  >
                    <span className="nav-icon">
                      <NavIcon page={item.page} />
                    </span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-status">
            <span className={`status-dot ${loginStatusTone}`} />
            <div className="sidebar-status-copy">
              <span className="sidebar-status-label">登录状态</span>
              <span className="sidebar-status-text">{loginStatusText}</span>
            </div>
          </div>
        </aside>

        <div className="main">
          <header className="topbar">
            <div className="topbar-heading">
              <h1>{PAGE_TITLES[activePage]}</h1>
              <p>{PAGE_SUBTITLES[activePage]}</p>
            </div>
            <div className="topbar-actions" ref={setPageActionsHost} />
            <div className="topbar-user">
              <button
                type="button"
                className="btn btn-secondary compact"
                onClick={() =>
                  api
                    .openHealthRecord()
                    .catch((error) => notify(`无法打开健康档案页面。\n${errorText(error)}`, "warning"))
                }
              >
                健康档案
              </button>
              <span className="topbar-divider" />
              <span className="avatar">{displayInitial}</span>
              <span className="user-name">{displayName}</span>
            </div>
          </header>

          <main className="pages">
            <div hidden={activePage !== "quality"}>
              <QualityPage />
            </div>
            <div hidden={activePage !== "hazard"}>
              <HazardPage />
            </div>
            <div hidden={activePage !== "flowcard"}>
              <FlowCardPage active={activePage === "flowcard"} />
            </div>
            <div hidden={activePage !== "compare"}>
              <ComparePage />
            </div>
            <div hidden={activePage !== "history"}>
              <HistoryPage />
            </div>
            <div hidden={activePage !== "settings"}>
              <SettingsPage />
            </div>
          </main>
        </div>
      </div>

      {toastMessage ? <div className="toast">{toastMessage}</div> : null}

      {modal ? (
        <div className="modal-backdrop" onMouseDown={() => closeModal(false)}>
          <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className={`modal-icon ${modal.kind}`}>
              {modal.kind === "warning"
                ? "!"
                : modal.kind === "success"
                  ? "✓"
                  : modal.kind === "question"
                    ? "?"
                    : "i"}
            </div>
            <div className="modal-message">{modal.message}</div>
            <div className="modal-actions">
              {modal.resolve ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => closeModal(false)}
                >
                  取消
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" onClick={() => closeModal(true)}>
                确定
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AppContext.Provider>
  );
}
