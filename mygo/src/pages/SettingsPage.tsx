import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, errorText, type ThemeMode, type UpdaterStatus } from "../api";
import { useApp } from "../appContext";

const themes = [
  { mode: "system", label: "跟随系统", path: "M3 4h18v13H3z M8 21h8 M12 17v4" },
  { mode: "light", label: "浅色", path: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" },
  { mode: "dark", label: "深色", path: "M21 14A9 9 0 0 1 10 3a9.1 9.1 0 1 0 11 11Z" },
] as const;

const ABOUT = `数据质检功能说明

1. 按选定的问诊时间或登记时间、问诊状态和当前登录账号获取人员档案。
2. 检查月经史、生育史、婚姻史、烟酒史、既往病史、职业史和放射职业史等信息的完整性与数值合理性。
3. 核对工龄、接害工龄、入离职日期、防护措施及放射相关必填项。
4. 对同一人员的多份报告进行月经史、生育史、烟酒史、家族史、过敏史和既往病史一致性检查。

质检结果仅列出发现的异常，可导出为 TXT 报告；抽烟人员可单独导出为 Excel。

职业危害核验功能说明

1. 导入包含体检编号及应配置职业危害的 Excel 文件。
2. 优先从“备注”列读取要求；备注为空时使用“职业危害”列，并自动识别多个危害名称。
3. 通过体检编号获取系统中已登记的职业危害，与 Excel 要求逐项对比。
4. 结果分为“通过”、“缺少”和“失败”，并明确列出系统中尚未登记的危害项。

核验明细可导出为 TXT 结果文件。

流转卡数据导入功能说明

1. 选择从站外系统导出的流转卡 JSON 文件。
2. 点击“开始导入”后，文件将上传到职业健康系统并由服务端处理。
3. 上传后每 3 秒核对一次服务器记录，最长等待 10 分钟。停止监听不会撤销已提交的任务。
4. 导入失败时请根据导入日志修正数据后重新提交。

本地与云端对比功能说明

1. 选择从站外系统导出的本地流转卡 JSON 数组文件（每个元素包含 regManage 与 arcMainManage）。
2. 按体检编号逐人查询云端档案，未查询到记录的人员标记为“未上传”。
3. 云端存在人员但档案主信息为空时标记为“档案缺失”。
4. 对已上传人员比较姓名、身份证号、手机号、单位部门、体检类型、危害因素及各段病史，列出具体差异。
5. 检查云端问诊状态，未完成问诊的人员单独标记为“问诊未完成”。
6. 数据一致的记录不显示、不导出，仅计入“已上传一致”统计。

仅比较业务内容，忽略 id、创建人、时间戳和签名文件编号等服务器生成字段。

历史任务
本机最多保留最近 100 条任务记录。`;

function ThemePicker() {
  const { notify } = useApp();
  const [theme, setTheme] = useState<ThemeMode | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.getTheme().then(setTheme).catch(() => setTheme("system"));
  }, []);

  const changeTheme = async (mode: ThemeMode) => {
    setSaving(true);
    try {
      await api.setTheme(mode);
      setTheme(mode);
    } catch (error) {
      notify("无法切换外观，请重试。", "warning");
      await api.logDetails("切换外观失败：" + errorText(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="theme-heading">
      <h3 className="card-title" id="theme-heading">界面外观</h3>
      <div className="theme-options">
        {themes.map(({ mode, label, path }) => (
          <label key={mode}>
            <input
              type="radio"
              name="theme"
              checked={theme === mode}
              disabled={!theme || saving}
              onChange={() => void changeTheme(mode)}
            />
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path d={path} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {label}
          </label>
        ))}
      </div>
    </section>
  );
}

interface SettingsPageProps {
  updater: UpdaterStatus;
  setUpdater: (status: UpdaterStatus) => void;
  initialTab: string;
  onClose: () => void;
  blocked: boolean;
  taskRunning: boolean;
}

export default function SettingsPage({ taskRunning, updater, setUpdater, initialTab, onClose, blocked }: SettingsPageProps) {
  const [tab, setTab] = useState(initialTab);
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!blocked) closeButton.current?.focus();
  }, [blocked]);

  const {
    settings,
    setSettings,
    password,
    setPassword,
    setUser,
    setServiceStatus,
    notify,
  } = useApp();
  const [endpoint, setEndpoint] = useState(settings.endpoint);
  const [username, setUsername] = useState(settings.username);
  const [passwordInput, setPasswordInput] = useState(password);
  useEffect(() => {
    setEndpoint(settings.endpoint);
  }, [settings.endpoint]);

  useEffect(() => {
    setUsername(settings.username);
  }, [settings.username]);

  useEffect(() => {
    setPasswordInput(password);
  }, [password]);

  const [saving, setSaving] = useState(false);
  const save = async (forceLogin = false) => {
    if (saving || taskRunning) return;
    setSaving(true);
    try {
      await saveAccount(forceLogin);
    } finally {
      setSaving(false);
    }
  };

  const saveAccount = async (forceLogin: boolean) => {
    const trimmedEndpoint = endpoint.trim();
    const trimmed = username.trim();
    const changed =
      trimmedEndpoint !== settings.endpoint ||
      trimmed !== settings.username ||
      passwordInput !== password;
    if (!changed && !forceLogin) {
      notify("设置未发生变化。");
      return;
    }
    try {
      await api.configure(trimmedEndpoint);
    } catch (error) {
      setServiceStatus("服务地址无效");
      notify(`服务地址无效：${errorText(error)}`, "warning");
      return;
    }

    const next = {
      ...settings,
      endpoint: trimmedEndpoint,
      username: trimmed,
      doctorId: changed ? "" : settings.doctorId,
      doctorName: changed ? "" : settings.doctorName,
    };

    setSettings(next);
    setPassword(passwordInput);
    try {
      await api.saveSettings(next);
      await api.savePassword(passwordInput);
    } catch (error) {
      notify(`保存设置失败：${errorText(error)}`, "warning");
      return;
    }

    if (!trimmed || !passwordInput) {
      setUser(null);
      setServiceStatus("未登录");
      notify("设置已保存。", "success");
      return;
    }

    setServiceStatus("正在登录…");
    try {
      const user = await api.login(trimmed, passwordInput);
      const loggedIn = {
        ...next,
        doctorId: user.userId || "",
        doctorName: user.userName || "",
      };
      setUser(user);
      setSettings(loggedIn);
      await api.saveSettings(loggedIn);
      setServiceStatus("登录成功");
      notify("设置已保存并登录成功。", "success");
    } catch (error) {
      setServiceStatus("登录失败");
      await api.logDetails(`设置保存后的登录异常：${errorText(error)}`);
      notify(`设置已保存，但登录失败。\n${errorText(error)}`, "warning");
    }
  };

  const [updateError, setUpdateError] = useState("");
  const [pending, setPending] = useState(false);
  const updateAction = async (action: () => Promise<void | UpdaterStatus>) => {
    if (pending) return;
    setUpdateError("");
    setPending(true);
    try {
      const next = await action();
      if (next) setUpdater(next);
    } catch (error) {
      setUpdateError("更新操作未完成，请稍后重试。");
      await api.logDetails("更新操作失败：" + errorText(error));
    } finally {
      setPending(false);
    }
  };
  const versionLabel = updater.currentVersion ? "v" + updater.currentVersion : "—";
  const phase = updater.phase;
  const busy = ["checking", "downloading", "installing", "stopping"].includes(phase);
  const canCancel = phase === "checking" || phase === "downloading";
  const ready = phase === "ready";
  const summaries: Record<string, string> = {
    loading: "正在读取更新状态…",
    unavailable: "无法读取更新状态，请重新启动应用。",
    dev: "开发版本不支持自动更新，请使用正式版。",
    checking: "正在检查更新…",
    checkFailed: "检查失败，请检查网络连接后重试。",
    latest: "当前已是最新版本",
    available: "发现新版本",
    downloading: "正在下载 " + updater.percent + "%",
    installing: "正在校验签名并安装…",
    installFailed: "更新失败，请检查网络、磁盘空间及安装目录权限后重试。",
    stopping: "正在取消…",
    cancelled: "更新操作已取消",
    ready: taskRunning ? "安装完成，任务结束后可重启。" : "安装完成，重启后生效。",
  };
  const updateSummary = summaries[phase] ?? (updater.enabled ? "可检查新版本" : "更新不可用，请确认安装目录可写。");

  return (
    <div
      className="modal-backdrop settings-backdrop"
      inert={blocked}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="settings-header">
          <h2 id="settings-title">系统设置</h2>
          <button
            type="button"
            className="btn btn-secondary compact"
            onClick={() => notify(`数据质检中心 ${versionLabel}\n\n${ABOUT}`)}
          >
            关于
          </button>
          <button ref={closeButton} type="button" className="settings-close" aria-label="关闭设置" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 3l10 10M13 3 3 13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="settings-tabs">
          {["账号与连接", "外观", "软件更新"].map((name) => (
            <button key={name} type="button" className="btn btn-secondary compact"
              aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>
          ))}
        </div>
        <div className="settings-stack">
          {tab === "外观" && <ThemePicker />}
          <section hidden={tab !== "账号与连接"}>
            <h3 className="card-title">服务连接</h3>
            {taskRunning && <p className="card-hint">任务进行中，结束后可保存连接设置或重新登录。</p>}
            <label className="field">
              <span>API 服务地址</span>
              <input
                className="input"
                value={endpoint}
                placeholder="请输入 API 服务地址，例如 https://example.com/api"
                onChange={(event) => setEndpoint(event.target.value)}
              />
            </label>
            <div className="form-grid">
              <label className="field">
                <span>登录账号</span>
                <input
                  className="input"
                  value={username}
                  placeholder="登录账号"
                  onChange={(event) => setUsername(event.target.value)}
                />
              </label>
              <label className="field">
                <span>登录密码</span>
                <input
                  className="input"
                  type="password"
                  value={passwordInput}
                  placeholder="请输入登录密码"
                  onChange={(event) => setPasswordInput(event.target.value)}
                />
              </label>
            </div>
            <button type="button" className="btn btn-primary settings-save" disabled={saving || taskRunning} onClick={() => void save()}>
              保存设置
            </button>
          </section>

          <section hidden={tab !== "账号与连接"}>
            <div className="update-header">
              <h3 className="card-title">账号信息</h3>
              <button className="btn btn-secondary compact" onClick={() => void save(true)}
                disabled={taskRunning || saving || !username.trim() || !passwordInput || endpoint !== settings.endpoint ||
                  username !== settings.username || passwordInput !== password}>重新登录</button>
            </div>
            <p className="card-hint">账号登录成功后会自动更新问诊医生 ID 和显示名称。</p>
            <div className="form-grid">
              <label className="field">
                <span>医生 ID</span>
                <input className="input" value={settings.doctorId} readOnly />
              </label>
              <label className="field">
                <span>显示名称</span>
                <input className="input" value={settings.doctorName} readOnly />
              </label>
            </div>
          </section>

          <section hidden={tab !== "软件更新"}>
            <div className="update-header">
              <h3 className="card-title">软件更新</h3>
              <div className="update-actions">
                {ready ? (
                  <button className="btn btn-primary compact" disabled={pending || taskRunning}
                    onClick={() => void updateAction(api.restartForUpdate)}>立即重启</button>
                ) : busy ? (
                  <button className="btn btn-secondary compact" disabled={pending || !canCancel}
                    onClick={() => void updateAction(api.cancelUpdate)}>取消</button>
                ) : (
                  <>
                    <button className="btn btn-secondary compact" disabled={pending || !updater.enabled}
                      onClick={() => void updateAction(api.checkForUpdates)}>检查更新</button>
                    {updater.availableVersion && (
                      <button className="btn btn-primary compact" disabled={pending || !updater.enabled}
                        onClick={() => void updateAction(api.installUpdate)}>下载并安装</button>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="update-meta">
              <span>当前版本 {versionLabel}</span>
              {updater.availableVersion && <span className="update-badge">新版本 v{updater.availableVersion}</span>}
              {updater.lastCheck && <span>上次检查 {updater.lastCheck}</span>}
            </div>
            <p className="update-status" role="status">{updateError || updateSummary}</p>
            {phase === "downloading" && <progress aria-label="下载进度" value={updater.percent} max={100} />}
            {updater.notes && <details className="update-notes">
              <summary>更新内容</summary>
              <div>{updater.notes}</div>
            </details>}
            <div className="update-options">
              <label className="update-option">
                <input
                  type="checkbox"
                  checked={updater.automaticChecks}
                  disabled={pending}
                  onChange={(event) => void updateAction(() => api.setAutomaticUpdateChecks(event.target.checked))}
                />
                <span>启动后在后台自动检查更新</span>
              </label>
              <label className="update-option">
                <input
                  type="checkbox"
                  checked={updater.automaticDownloads}
                  disabled={pending}
                  onChange={(event) => void updateAction(() => api.setAutomaticUpdateDownloads(event.target.checked))}
                />
                <span>后台检查发现新版本时自动下载安装，重启后生效</span>
              </label>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
