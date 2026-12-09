import { useEffect, useState } from "react";
import { api, errorText, type UpdaterStatus } from "../api";
import { useApp } from "../appContext";

const INITIAL_UPDATER: UpdaterStatus = {
  currentVersion: "",
  enabled: false,
  automaticChecks: true,
  automaticDownloads: false,
  lastCheck: "",
  availableVersion: "",
};

export default function SettingsPage() {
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
  const [updater, setUpdater] = useState<UpdaterStatus>(INITIAL_UPDATER);

  useEffect(() => {
    setEndpoint(settings.endpoint);
  }, [settings.endpoint]);

  useEffect(() => {
    setUsername(settings.username);
  }, [settings.username]);

  useEffect(() => {
    setPasswordInput(password);
  }, [password]);

  useEffect(() => {
    let disposed = false;
    api
      .getUpdaterStatus()
      .then((status) => {
        if (!disposed) setUpdater(status);
      })
      .catch(() => undefined);
    const unlisten = api.onUpdaterState((status) => {
      if (!disposed) setUpdater(status);
    });
    return () => {
      disposed = true;
      unlisten();
    };
  }, []);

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

  const handleCheckUpdates = async () => {
    try {
      await api.checkForUpdates();
    } catch (error) {
      notify(`检查更新失败：${errorText(error)}`, "warning");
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
    <div className="page">
      <div className="settings-stack">
        <section className="card">
          <h2 className="card-title">服务连接</h2>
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

        <section className="card">
          <h2 className="card-title">账号信息</h2>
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

        <section className="card">
          <div className="update-header">
            <div>
              <h2 className="card-title">软件更新</h2>
              <p className="card-hint">
                使用 MyGo 官方签名更新服务，检查与下载依次尝试 gh-proxy.com、ghproxy.net 与 GitHub 直连（单线路响应头超时 3 秒）。
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary update-check-btn"
              onClick={() => void handleCheckUpdates()}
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
  );
}
