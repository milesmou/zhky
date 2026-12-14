package main

import (
	"context"
	"encoding/base64"
	"fmt"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"

	"zhky/internal/api"
	"zhky/internal/models"
	"zhky/internal/storage"
)

const healthRecordHashPath = "/#/newnpe/healthRecord"

// FlowCardUpload broadcasts upload progress percentages (0-100) during flow card import.
var FlowCardUpload = mygo.NewEvent[int]("flowcard-upload")

// UpdaterState broadcasts changes to MyGo official updater preferences and check results.
var UpdaterState = mygo.NewEvent[models.UpdaterStatus]("updater-state")

// Backend exposes local storage, native desktop capabilities, remote APIs, and updater controls.
type Backend struct {
	client *api.Client
}

// NewBackend creates a new Backend service instance.
func NewBackend() *Backend {
	return &Backend{client: api.NewClient()}
}

// --- Settings, credentials, history, and logs ---

func (b *Backend) GetSettings() models.Settings {
	return storage.LoadSettings()
}

func (b *Backend) SaveSettings(settings models.Settings) error {
	return storage.SaveSettings(settings)
}

func (b *Backend) GetTheme() string {
	return string(mygo.Theme.Source())
}

func (b *Backend) SetTheme(mode string) error {
	if err := storage.SaveTheme(mode); err != nil {
		return err
	}
	mygo.Theme.SetSource(mygo.ThemeSource(mode))
	return nil
}

func (b *Backend) GetPassword() string {
	return storage.LoadPassword()
}

func (b *Backend) SavePassword(password string) error {
	return storage.SavePassword(password)
}

func (b *Backend) GetHistory() []models.TaskHistoryRow {
	return storage.LoadHistory()
}

func (b *Backend) SaveHistory(rows []models.TaskHistoryRow) error {
	return storage.SaveHistory(rows)
}

func (b *Backend) LogError(message string) {
	storage.AppendLog(message)
}

func (b *Backend) LogErrorDetails(message string) {
	storage.AppendLog(message)
}

func (b *Backend) GetLogPath() string {
	return storage.LogPath()
}

func (b *Backend) GetLocalTime() string {
	return storage.LocalTimeText(false)
}

// --- Filesystem helpers ---

func (b *Backend) ReadBinaryFile(path string) (string, error) {
	data, err := storage.ReadBinary(path)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(data), nil
}

func (b *Backend) WriteBinaryFile(path, base64Content string) error {
	data, err := base64.StdEncoding.DecodeString(base64Content)
	if err != nil {
		return fmt.Errorf("文件内容编码无效：%w", err)
	}
	return storage.WriteBinary(path, data)
}

func (b *Backend) ReadTextFile(path string) (string, error) {
	return storage.ReadText(path)
}

func (b *Backend) WriteTextFile(path, content string) error {
	return storage.WriteText(path, content)
}

func (b *Backend) GetFileMeta(path string) (models.FileMeta, error) {
	return storage.GetFileMeta(path)
}

// --- Native desktop helpers ---

func (b *Backend) ShowNotification(title, body string) error {
	n := mygo.NewNotification(mygo.NotificationOptions{
		Title: title,
		Body:  body,
	})
	return n.Show()
}

func (b *Backend) OpenHealthRecord() error {
	origin := b.client.OriginURL()
	if origin == "" {
		return fmt.Errorf("请先在系统设置中配置 API 服务地址。")
	}
	if err := mygo.Shell.OpenExternal(origin + healthRecordHashPath); err != nil {
		return fmt.Errorf("无法打开健康档案页面：%w", err)
	}
	return nil
}

func (b *Backend) WriteClipboardText(text string) {
	mygo.Clipboard.WriteText(text)
}

func (b *Backend) OpenFileDialog(ctx context.Context, title string, filters []models.DialogFilter) (string, error) {
	mygoFilters := make([]mygo.FileFilter, 0, len(filters))
	for _, f := range filters {
		mygoFilters = append(mygoFilters, mygo.FileFilter{
			Name:       f.Name,
			Extensions: f.Extensions,
		})
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:  mygo.CallerWindow(ctx),
		Title:   title,
		Filters: mygoFilters,
	})
	if err != nil || len(paths) == 0 {
		return "", err
	}
	return paths[0], nil
}

func (b *Backend) SaveFileDialog(ctx context.Context, title, defaultPath string, filters []models.DialogFilter) (string, error) {
	mygoFilters := make([]mygo.FileFilter, 0, len(filters))
	for _, f := range filters {
		mygoFilters = append(mygoFilters, mygo.FileFilter{
			Name:       f.Name,
			Extensions: f.Extensions,
		})
	}
	return mygo.Dialog.Save(mygo.SaveDialogOptions{
		Parent:      mygo.CallerWindow(ctx),
		Title:       title,
		DefaultPath: defaultPath,
		Filters:     mygoFilters,
	})
}

// --- Remote API commands ---

func (b *Backend) Configure(endpoint string) error {
	return b.client.Configure(endpoint)
}

func (b *Backend) Login(ctx context.Context, username, password string) (models.LoginInfo, error) {
	return b.client.Login(ctx, username, password)
}

func (b *Backend) EnsureAuth(ctx context.Context, username, password string) (*models.LoginInfo, error) {
	return b.client.EnsureAuth(ctx, username, password)
}

func (b *Backend) FetchPersonList(ctx context.Context, date, dateType, inquiryState, doctorID string) (map[string]any, error) {
	return b.client.FetchPersonList(ctx, date, dateType, inquiryState, doctorID)
}

func (b *Backend) FetchPerson(ctx context.Context, regCode string) (map[string]any, error) {
	return b.client.FetchPerson(ctx, regCode)
}

func (b *Backend) FetchPersonForCompare(ctx context.Context, regCode string) (models.CompareFetchResult, error) {
	return b.client.FetchPersonForCompare(ctx, regCode)
}

func (b *Backend) CheckSignature(ctx context.Context, regCode, signatureFileID string) (string, error) {
	return b.client.CheckSignature(ctx, regCode, signatureFileID)
}

func (b *Backend) RepairMissingSignatures(
	ctx context.Context,
	path string,
	regCodes []string,
	onProgress *mygo.Channel[models.SignatureRepairProgress],
) ([]models.SignatureRepairResult, error) {
	return b.client.RepairMissingSignatures(ctx, path, regCodes, func(progress models.SignatureRepairProgress) {
		if onProgress != nil {
			_ = onProgress.Send(progress)
		}
	})
}

func (b *Backend) CancelSignatureRepair() {
	b.client.CancelSignatureRepair()
}

func (b *Backend) FetchFlowCardRecords(ctx context.Context, pageSize int) (map[string]any, error) {
	return b.client.FetchFlowCardRecords(ctx, pageSize)
}

func (b *Backend) ImportFlowCard(ctx context.Context, path string) (string, error) {
	return b.client.ImportFlowCard(ctx, path, func(percent int) {
		_ = FlowCardUpload.Broadcast(percent)
	})
}

func (b *Backend) CancelFlowCardImport() {
	b.client.CancelFlowCardImport()
}

// --- MyGo official updater controls ---

func currentUpdaterStatus() models.UpdaterStatus {
	lastCheck := ""
	if t := updater.LastCheck(); !t.IsZero() {
		lastCheck = t.Local().Format("2006-01-02 15:04:05")
	}
	return models.UpdaterStatus{
		CurrentVersion:     mygo.App.Version(),
		Enabled:            mygo.Updater.Enabled(),
		AutomaticChecks:    updater.AutomaticChecks(),
		AutomaticDownloads: updater.AutomaticDownloads(),
		LastCheck:          lastCheck,
		AvailableVersion:   updater.AvailableVersion(),
	}
}

func (b *Backend) GetUpdaterStatus() models.UpdaterStatus {
	return currentUpdaterStatus()
}

func (b *Backend) CheckForUpdates() {
	updater.CheckForUpdates()
}

func (b *Backend) SetAutomaticUpdateChecks(enabled bool) models.UpdaterStatus {
	updater.SetAutomaticChecks(enabled)
	return currentUpdaterStatus()
}

func (b *Backend) SetAutomaticUpdateDownloads(enabled bool) models.UpdaterStatus {
	updater.SetAutomaticDownloads(enabled)
	return currentUpdaterStatus()
}
