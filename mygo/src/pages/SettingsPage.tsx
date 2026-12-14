import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, errorText, type ThemeMode, type UpdaterStatus } from "../api";
import { useApp } from "../appContext";

const themes = [
  { mode: "system", label: "跟随系统", path: "M3 4h18v13H3z M8 21h8 M12 17v4" },
  { mode: "light", label: "浅色", path: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" },
  { mode: "dark", label: "深色", path: "M21 14A9 9 0 0 1 10 3a9.1 9.1 0 1 0 11 11Z" },
] as const;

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
  onCheckUpdates: () => void;
  onClose: () => void;
  blocked: boolean;
}

export default function SettingsPage({ updater, setUpdater, onCheckUpdates, onClose, blocked }: SettingsPageProps) {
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

  const save = async () => {
    const trimmedEndpoint = endpoint.trim();
    const trimmed = username.trim();
    try {
      await api.configure(trimmedEndpoint);
    } catch (error) {
      setServiceStatus("服务地址无效");
      notify(`服务地址无效：${errorText(error)}`, "warning");
      return;
    }

    const changed =
      trimmedEndpoint !== settings.endpoint ||
      trimmed !== settings.username ||
      passwordInput !== password;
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

    if (!changed) {
      notify("设置已保存。", "success");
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

  const toggleAutomaticChecks = async (checked: boolean) => {
    try {
      const next = await api.setAutomaticUpdateChecks(checked);
      setUpdater(next);
    } catch (error) {
      notify(`保存更新偏好失败：${errorText(error)}`, "warning");
    }
  };

  const toggleAutomaticDownloads = async (checked: boolean) => {
    try {
      const next = await api.setAutomaticUpdateDownloads(checked);
      setUpdater(next);
    } catch (error) {
      notify(`保存更新偏好失败：${errorText(error)}`, "warning");
    }
  };

  const versionLabel = updater.currentVersion ? `v${updater.currentVersion}` : "—";
  const updateSummary = updater.availableVersion
    ? `发现新版本 v${updater.availableVersion}`
    : updater.enabled
      ? "当前已是最新版本"
      : "开发构建或只读目录暂不启用自动更新";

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
          <button ref={closeButton} type="button" className="settings-close" aria-label="关闭设置" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 3l10 10M13 3 3 13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="settings-stack">
          <ThemePicker />
          <section>
            <h3 className="card-title">服务连接</h3>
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
            <button type="button" className="btn btn-primary settings-save" onClick={save}>
              保存设置
            </button>
          </section>

          <section>
            <h3 className="card-title">账号信息</h3>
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

          <section>
            <div className="update-header">
              <h3 className="card-title">软件更新</h3>
              <button
                type="button"
                className="btn btn-secondary update-check-btn"
                onClick={onCheckUpdates}
              >
                检查更新
              </button>
            </div>
            <div className="update-meta">
              <span>当前版本：{versionLabel}</span>
              <span className={updater.availableVersion ? "update-badge" : "update-status"}>
                {updateSummary}
              </span>
              {updater.lastCheck ? <span>上次检查：{updater.lastCheck}</span> : null}
            </div>
            <div className="update-options">
              <label className="update-option">
                <input
                  type="checkbox"
                  checked={updater.automaticChecks}
                  onChange={(event) => void toggleAutomaticChecks(event.target.checked)}
                />
                <span>启动后在后台自动检查更新</span>
              </label>
              <label className="update-option">
                <input
                  type="checkbox"
                  checked={updater.automaticDownloads}
                  onChange={(event) => void toggleAutomaticDownloads(event.target.checked)}
                />
                <span>发现新版本时自动下载并在下次启动时安装</span>
              </label>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
