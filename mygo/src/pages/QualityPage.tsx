import { useEffect, useRef, useState } from "react";
import DateField from "../DateField";
import { api, errorText } from "../api";
import { useApp } from "../appContext";
import { Metrics, StatusTag, useTaskIndicator, CopyCode, DataTable, ProgressBar } from "../components";
import { buildSmokingWorkbook, selectSmokingPeople } from "../excel";
import { checkMultiReports, checkPerson, formatQualityReport } from "../quality";
import type {
  CachedQualityPerson,
  PersonDataResponse,
  PersonSummary,
  ValidationIssue,
} from "../types";
import {
  addDays,
  isValidDate,
  formatDuration,
  formatNow,
  sleep,
  today,
} from "../utils";

type TaskState = "idle" | "running" | "paused" | "stopping" | "repair-setup" | "repairing" | "repair-stopping";

class CancelledError extends Error {}

const QUICK_DATES: [string, number][] = [
  ["今天", 0],
  ["昨天", -1],
  ["近3天", -2],
  ["近5天", -4],
  ["近7天", -6],
  ["近15天", -14],
];

export default function QualityPage() {
  const {
    settings,
    setSettings,
    password,
    setUser,
    setServiceStatus,
    recordHistory,
    toast,
    notify,
    confirm,
    openSettings,
  } = useApp();

  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState(today());
  const [dateType, setDateType] = useState("inquiry");
  const [inquiryState, setInquiryState] = useState("1");
  const [taskState, setTaskState] = useState<TaskState>("idle");
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [progress, setProgress] = useState(0);
  const [progressPercent, setProgressPercent] = useState("0%");
  const [progressDetail, setProgressDetail] = useState("尚未运行");
  const [taskDay, setTaskDay] = useState(today());
  const [loaded, setLoaded] = useState(0);
  useTaskIndicator("quality", taskState !== "idle");
  const [failures, setFailures] = useState(0);

  const peopleRef = useRef<CachedQualityPerson[]>([]);
  const issuesRef = useRef<ValidationIssue[]>([]);
  const loadedRef = useRef(0);
  const cancelledRef = useRef(false);
  const repairActiveRef = useRef(false);
  const pauseRef = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null);

  useEffect(() => () => {
    if (repairActiveRef.current) void api.cancelSignatureRepair().catch(() => undefined);
  }, []);

  const waitIfPaused = async () => {
    if (pauseRef.current) await pauseRef.current.promise;
  };

  const releasePause = () => {
    const current = pauseRef.current;
    pauseRef.current = null;
    current?.resolve();
  };

  const checkCancelled = () => {
    if (cancelledRef.current) throw new CancelledError();
  };

  const addIssues = (items: ValidationIssue[]) => {
    if (items.length === 0) return;
    issuesRef.current = [...issuesRef.current, ...items];
    setIssues(issuesRef.current);
  };

  const togglePause = () => {
    if (taskState === "paused") {
      releasePause();
      setTaskState("running");
      return;
    }
    if (taskState === "running") {
      let resolve: () => void = () => undefined;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      pauseRef.current = { promise, resolve };
      setTaskState("paused");
    }
  };

  const stop = () => {
    if (taskState === "repairing") {
      cancelledRef.current = true;
      setTaskState("repair-stopping");
      setProgressDetail("停止中，正在确认当前签名…");
      void api.cancelSignatureRepair().catch(() => {
        cancelledRef.current = false;
        setTaskState((state) => state === "repair-stopping" ? "repairing" : state);
        notify("停止签名补传失败，请重试。", "warning");
      });
      return;
    }
    if (taskState !== "running" && taskState !== "paused") return;
    cancelledRef.current = true;
    releasePause();
    setTaskState("stopping");
  };

  const missingSignatureCodes = new Set(
    issues.filter((issue) => issue.signatureFileMissing && issue.regCode).map((issue) => issue.regCode),
  );

  const repairSignatures = async () => {
    if (taskState !== "idle" || missingSignatureCodes.size === 0) return;
    const regCodes = [...missingSignatureCodes];
    setTaskState("repair-setup");
    try {
      const path = await api.openFileDialog({
        title: "选择包含签名的问诊 JSON",
        filters: [{ name: "问诊 JSON", extensions: ["json"] }],
      });
      if (!path || !(await confirm(
        `本次质检有 ${regCodes.length} 人的云端签名文件缺失。确定从所选问诊 JSON 匹配图片并补传吗？`,
      ))) return;

      cancelledRef.current = false;
      setTaskDay(today());
      setProgress(0);
      setProgressPercent("0%");
      setProgressDetail("正在准备签名补传…");
      const login = await api.ensureAuth(settings.username, password);
      if (login) setUser(login);
      repairActiveRef.current = true;
      const results = await api.repairMissingSignatures(path, regCodes, ({ completed, total }) => {
        setTaskState((state) => state === "repair-setup" ? "repairing" : state);
        const percent = Math.round((completed / total) * 100);
        setProgress(percent);
        setProgressPercent(`${percent}%`);
        if (!cancelledRef.current) setProgressDetail(`签名补传进度 ${completed} / ${total}`);
      });
      const failed = results.filter((row) => row.status === "failed");
      const repaired = results.filter((row) => row.status === "repaired").length;
      const resolvedCodes = new Set(results.filter((row) => row.status !== "failed").map((row) => row.regCode));
      issuesRef.current = issuesRef.current.filter((row) => !row.signatureFileMissing || !resolvedCodes.has(row.regCode));
      setIssues(issuesRef.current);
      const pending = regCodes.length - results.length;
      const summary = `已补传 ${repaired} 人，已存在 ${resolvedCodes.size - repaired} 人，未完成 ${failed.length + pending} 人`;
      setProgressDetail(pending ? `已停止，${summary}` : summary);
      if (failed.length > 0) {
        const details = failed.slice(0, 5).map((row) => `${row.regCode}　${row.message ?? "补传失败"}`);
        if (failed.length > details.length) details.push("更多失败详情请查看日志。");
        notify([summary, ...details].join("\n"), "warning");
      } else {
        toast(summary);
      }
    } catch (error) {
      setProgressDetail("签名补传未完成");
      await api.logDetails(`签名补传任务异常：${errorText(error)}`);
      notify(errorText(error), "warning");
    } finally {
      repairActiveRef.current = false;
      cancelledRef.current = false;
      setTaskState("idle");
    }
  };

  const start = async () => {
    if (taskState !== "idle") return;
    if (!isValidDate(startDate) || !isValidDate(endDate)) {
      notify("请选择有效的起止日期，或按 YYYY-MM-DD 格式输入。", "warning");
      return;
    }
    if (endDate < startDate || endDate > today()) {
      notify("结束日期不能早于开始日期，也不能晚于今天。", "warning");
      return;
    }
    if (!settings.username.trim() || !settings.doctorId.trim()) {
      notify("请先在系统设置中配置账号并完成登录。", "warning");
      openSettings();
      return;
    }

    const startedAt = Date.now();
    const scope = `${dateType === "registration" ? "登记时间" : "问诊时间"}：${startDate} 至 ${endDate}`;
    let status = "已完成";

    cancelledRef.current = false;
    setTaskState("running");
    setProgress(0);
    setProgressPercent("0%");
    setProgressDetail("正在连接服务…");
    issuesRef.current = [];
    setIssues([]);
    peopleRef.current = [];
    loadedRef.current = 0;
    setLoaded(0);
    setFailures(0);
    setTaskDay(startDate);

    try {
      let doctorId = settings.doctorId;
      const login = await api.ensureAuth(settings.username, password);
      if (login) {
        setUser(login);
        if (login.userId || login.userName) {
          doctorId = login.userId || doctorId;
          const next = {
            ...settings,
            doctorId: login.userId || settings.doctorId,
            doctorName: login.userName || settings.doctorName,
          };
          setSettings(next);
          await api.saveSettings(next);
        }
      }

      for (let day = startDate; day <= endDate; day = addDays(day, 1)) {
        checkCancelled();
        setTaskDay(day);
        const list = await api.fetchPersonList(
          day,
          dateType,
          inquiryState,
          doctorId,
        );
        if (!list.success || !Array.isArray(list.data)) {
          setFailures((count) => count + 1);
          const message = list.msg?.trim() || "服务未返回有效的列表数据";
          await api.logError(`${day} 获取人员列表返回异常: ${message}`);
          continue;
        }

        const people = list.data as PersonSummary[];
        const archives = new Map<string, PersonDataResponse[]>();
        for (let index = 0; index < people.length; index += 1) {
          checkCancelled();
          await waitIfPaused();
          checkCancelled();

          const person = people[index];
          const regCode = String(person.regCode ?? "");
          await sleep(10);

          let detail: PersonDataResponse | null = null;
          try {
            detail = await api.fetchPerson(regCode);
          } catch (error) {
            setFailures((count) => count + 1);
            await api.logError(`${day} ${regCode} 获取人员详情失败：${errorText(error)}`);
          }

          peopleRef.current.push({ checkDate: day, summary: person, detail });

          if (detail?.data) {
            loadedRef.current += 1;
            setLoaded(loadedRef.current);

            let signature = "valid";
            if (detail.data.arcMainManage) {
              try {
                signature = await api.checkSignature(
                  regCode,
                  String(detail.data.arcMainManage.signatureFileId ?? ""),
                );
              } catch (error) {
                signature = "failed";
                await api.logDetails(`${regCode} 签名文件核验失败：${errorText(error)}`);
              }
            }

            const result = checkPerson(detail, person, day, signature);
            addIssues(result.issues);
            if (result.idNo) {
              const group = archives.get(result.idNo) ?? [];
              group.push(detail);
              archives.set(result.idNo, group);
            }
          } else if (detail) {
            setFailures((count) => count + 1);
            await api.logError(`获取人员详情失败: ${regCode} 返回的数据为空`);
          }

          const percent = people.length === 0 ? 0 : ((index + 1) * 100) / people.length;
          setProgress(percent);
          setProgressPercent(`${Math.round(percent)}%`);
          setProgressDetail(`当前日期进度 ${index + 1} / ${people.length}`);
        }

        addIssues(checkMultiReports(archives, day));
      }

      setProgress(100);
      setProgressPercent("100%");
      setProgressDetail(`已完成 ${loadedRef.current} 人`);
    } catch (error) {
      releasePause();
      if (error instanceof CancelledError) {
        status = "已停止";
        setProgressDetail(`已停止，完成 ${loadedRef.current} 人`);
      } else {
        status = "失败";
        setFailures((count) => count + 1);
        setProgressDetail("质检任务失败");
        await api.logDetails(`质检任务异常：${errorText(error)}`);
        notify(errorText(error), "warning");
      }
    } finally {
      releasePause();
      const elapsed = Date.now() - startedAt;
      try {
        await recordHistory({
          type: "人员档案质检",
          scope,
          startedAt: formatNow(new Date(startedAt)),
          status,
          total: loadedRef.current,
          problems: issuesRef.current.length,
          duration: formatDuration(elapsed),
        });
      } finally {
        cancelledRef.current = false;
        setTaskState("idle");
      }
    }
  };

  const exportIssues = async () => {
    try {
      const path = await api.saveFileDialog({
        title: "导出结果",
        defaultPath: "人员档案质检报告.txt",
        filters: [{ name: "TXT 文件", extensions: ["txt"] }],
      });
      if (!path) return;
      await api.writeTextFile(path as string, formatQualityReport(issuesRef.current));
      notify("导出完成。", "success");
    } catch (error) {
      await api.logDetails(`导出人员档案质检报告失败：${errorText(error)}`);
      notify("导出失败，请检查文件是否正在使用或保存位置是否可写。", "warning");
    }
  };

  const exportSmoking = async () => {
    if (taskState !== "idle") {
      notify("请等待本次质检结束后再导出。", "warning");
      return;
    }
    if (peopleRef.current.length === 0) {
      notify("暂无质检人员数据，请先运行质检。", "warning");
      return;
    }
    const rows = selectSmokingPeople(peopleRef.current);
    if (rows.length === 0) {
      notify("本次质检数据中没有抽烟人员。", "warning");
      return;
    }
    try {
      const path = await api.saveFileDialog({
        title: "导出抽烟人员信息",
        defaultPath: "抽烟人员信息.xlsx",
        filters: [{ name: "Excel 工作簿", extensions: ["xlsx"] }],
      });
      if (!path) return;
      const bytes = await buildSmokingWorkbook(rows);
      await api.writeBinaryFile(path as string, Array.from(bytes));
      toast(`已导出 ${rows.length} 名抽烟人员`);
    } catch (error) {
      await api.logDetails(`导出抽烟人员信息失败：${errorText(error)}`);
      notify("导出失败，请检查文件是否正在使用或保存位置是否可写。", "warning");
    }
  };

  const affectedCount = new Set(
    issues.filter((issue) => issue.regCode && issue.regCode !== "—").map((issue) => issue.regCode),
  ).size;
  const passed = Math.max(0, loaded - affectedCount);

  const baseDate = today();
  const preset = QUICK_DATES.find(([, offset]) =>
    startDate === addDays(baseDate, offset) && endDate === (offset === -1 ? startDate : baseDate),
  );

  return (
    <div className="page">
      <section className="card">
        <fieldset className="quality-filters" disabled={taskState !== "idle"}>
          <select
            className="input"
            aria-label="快捷日期"
            title="快捷日期"
            value={preset?.[1] ?? ""}
            onChange={(event) => {
              const offset = Number(event.target.value);
              const base = today();
              setStartDate(addDays(base, offset));
              setEndDate(offset === -1 ? addDays(base, -1) : base);
            }}
          >
            <option value="" disabled>自定义</option>
            {QUICK_DATES.map(([label, offset]) => <option key={offset} value={offset}>{label}</option>)}
          </select>
          <DateField label="开始日期" value={startDate} onChange={setStartDate} />
          <span className="muted">至</span>
          <DateField label="结束日期" value={endDate} onChange={setEndDate} />
          <select className="input" aria-label="时间类型" title="时间类型"
            value={dateType} onChange={(event) => setDateType(event.target.value)}>
            <option value="inquiry">问诊时间</option>
            <option value="registration">登记时间</option>
          </select>
          <select className="input" aria-label="问诊状态" title="问诊状态"
            value={inquiryState} onChange={(event) => setInquiryState(event.target.value)}>
            <option value="1">已问诊</option>
            <option value="0">未问诊</option>
          </select>
          <button
            type="button"
            className="btn btn-primary start-quality"
            disabled={taskState !== "idle"}
            onClick={start}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
              <path d="M2 1 11 6 2 11Z" />
            </svg>
            开始质检
          </button>
        </fieldset>
      </section>

      <section className="card overview" aria-label="质检统计与进度">
        <Metrics items={[
          { label: "检查人数", value: loaded, tone: "blue" },
          { label: "已通过", value: passed, tone: "success" },
          { label: "发现异常", value: issues.length, tone: "warning" },
          { label: "请求失败", value: failures, tone: "danger" },
        ]} />
        <div className="task-summary">
          <div className="task-day">
            <span>当前任务</span>
            <time dateTime={taskDay}>{taskDay}</time>
          </div>
          <div className="task-progress">
            <div className="progress-line">
              <span title={progressDetail}>{taskState === "paused" ? "已暂停 · " : ""}{progressDetail}</span>
              <strong>{progressPercent}</strong>
            </div>
            <ProgressBar value={progress} />
          </div>
          <div className="task-actions">
            <button
              type="button"
              className="btn btn-secondary compact"
              disabled={taskState !== "running" && taskState !== "paused"}
              onClick={togglePause}
            >
              {taskState === "paused" ? "继续" : "暂停"}
            </button>
            <button
              type="button"
              className="btn btn-danger compact"
              disabled={taskState !== "running" && taskState !== "paused" && taskState !== "repairing"}
              onClick={stop}
            >
              停止
            </button>
          </div>
        </div>
      </section>

      <section className="card table-card">
        <div className="table-header">
          <h2>
            质检结果 <span className="muted">异常 {issues.length}</span>
          </h2>
          <button
            type="button"
            className="btn btn-secondary compact"
            disabled={taskState !== "idle" || missingSignatureCodes.size === 0}
            onClick={repairSignatures}
          >
            补传缺失签名
          </button>
          <button type="button" className="btn btn-secondary compact" onClick={exportIssues}>
            导出异常
          </button>
          <button className="btn btn-secondary compact" popoverTarget="quality-extra">更多 ▾</button>
          <div id="quality-extra" popover="auto" className="extra-actions">
            <button type="button" className="btn btn-secondary compact"
              popoverTarget="quality-extra" popoverTargetAction="hide" onClick={exportSmoking}>
              导出抽烟人员
            </button>
          </div>
        </div>
        <DataTable
          minWidth={800}
          rows={issues}
          rowKey={(row, index) => `${row.regCode}-${row.description}-${index}`}
          emptyText={loaded ? "暂无异常记录" : "选择日期后开始质检"}
          columns={[
            {
              title: "体检编号",
              width: "170px",
              render: (row) => <CopyCode code={row.regCode} />,
            },
            { title: "姓名", width: "80px", render: (row) => row.name },
            { title: "体检类型", width: "100px", render: (row) => row.examType },
            { title: "异常项目", width: "110px", render: (row) => <StatusTag text={row.category} /> },
            { title: "问题描述", render: (row) => row.description },
            { title: "检查日期", width: "100px", render: (row) => row.checkDate },
          ]}
        />
        <div className="table-footer">
          共 {issues.length} 条异常，涉及 {affectedCount} 人 · 请求失败 {failures} 次
        </div>
      </section>
    </div>
  );
}
