import { useEffect, useRef, useState } from "react";
import { api, errorText, type UpdaterStatus } from "./api";
import { AppContext, type ModalKind, type PageId } from "./appContext";
import { initialOf } from "./utils";
import type { LoginInfo, Settings, TaskHistoryRow } from "./types";
import QualityPage from "./pages/QualityPage";
import HazardPage from "./pages/HazardPage";
import FlowCardPage from "./pages/FlowCardPage";
import ComparePage from "./pages/ComparePage";
import HistoryPage from "./pages/HistoryPage";
import SettingsPage from "./pages/SettingsPage";

const INITIAL_UPDATER: UpdaterStatus = {
  currentVersion: "",
  enabled: false,
  automaticChecks: true,
  automaticDownloads: false,
  lastCheck: "",
  availableVersion: "",
};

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
};

const PAGE_SUBTITLES: Record<PageId, string> = {
  quality: "按日期核查人员档案的完整性与一致性",
  hazard: "比对 Excel 要求与云端危害登记结果",
  flowcard: "上传流转卡数据并查看最近导入记录",
  compare: "逐项定位本地数据与云端档案差异",
  history: "查看最近执行的任务及处理结果",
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
    ],
  },
];

function NavIcon({ page }: { page: PageId | "settings" }) {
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
          <path d="M10 2h4l.7 2.7 2.2 1.3 2.7-.8 2 3.5-2 2v2.6l2 2-2 3.5-2.7-.8-2.2 1.3L14 22h-4l-.7-2.7L7.1 18l-2.7.8-2-3.5 2-2v-2.6l-2-2 2-3.5 2.7.8 2.2-1.3Z" />
          <circle cx="12" cy="12" r="3.4" />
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsTrigger = useRef<HTMLElement | null>(null);
  const openSettings = () => {
    settingsTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSettingsOpen(true);
  };

  useEffect(() => {
    if (!settingsOpen) {
      settingsTrigger.current?.focus();
      settingsTrigger.current = null;
    }
  }, [settingsOpen]);

  const [activePage, setActivePage] = useState<PageId>("quality");
  const [pageActionsHost, setPageActionsHost] = useState<HTMLDivElement | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [toastMessage, setToastMessage] = useState("");
  const historyRef = useRef<TaskHistoryRow[]>([]);
  const toastTimer = useRef<number | null>(null);

  const [updater, setUpdater] = useState<UpdaterStatus>(INITIAL_UPDATER);

  useEffect(() => {
    let pending = true;
    const unlisten = api.onUpdaterState((status) => {
      pending = false;
      setUpdater(status);
    });
    api.getUpdaterStatus()
      .then((status) => {
        if (pending) setUpdater(status);
      })
      .catch(() => undefined);
    return () => {
      pending = false;
      unlisten();
    };
  }, []);

  const toast = (message: string) => {
    setToastMessage(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMessage(""), 2400);
  };

  const notify = (message: string, kind: ModalKind = "info") => {
    setModal({ message, kind });
  };

  const handleCheckUpdates = async () => {
    try {
      await api.checkForUpdates();
    } catch (error) {
      notify(`检查更新失败：${errorText(error)}`, "warning");
    }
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
    openSettings,
    activePage,
    pageActionsHost,
  };

  return (
    <AppContext.Provider value={context}>
      <header className="titlebar">
        <img src={new URL("../resources/app-icon.svg", import.meta.url).href} alt="" width="18" height="18" draggable={false} />
        <span className="titlebar-title">{document.title}</span>
        {updater.availableVersion && (
          <button
            type="button"
            className="titlebar-update"
            title="查看软件更新"
            disabled={settingsOpen || !!modal}
            onClick={handleCheckUpdates}
          >
            新版本 v{updater.availableVersion}
          </button>
        )}
        <button
          type="button"
          className="titlebar-settings"
          title="系统设置"
          aria-label="系统设置"
          aria-haspopup="dialog"
          disabled={!settingsReady || settingsOpen || !!modal}
          onClick={openSettings}
        >
          <NavIcon page="settings" />
        </button>
      </header>
      <div className="app" inert={!settingsReady || settingsOpen}>
        <aside className="sidebar">
          <nav className="nav" aria-label="主导航">
            {NAV_GROUPS.map((group) => (
              <div className="nav-group" key={group.label}>
                <div className="nav-label">{group.label}</div>
                {group.items.map((item) => (
                  <button
                    key={item.page}
                    type="button"
                    className={`nav-button ${activePage === item.page ? "active" : ""}`}
                    aria-current={activePage === item.page ? "page" : undefined}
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
          </main>
        </div>
      </div>

      {settingsOpen && (
        <SettingsPage
          updater={updater}
          setUpdater={setUpdater}
          onCheckUpdates={handleCheckUpdates}
          onClose={() => setSettingsOpen(false)}
          blocked={!!modal}
        />
      )}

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
              <button autoFocus type="button" className="btn btn-primary" onClick={() => closeModal(true)}>
                确定
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AppContext.Provider>
  );
}
