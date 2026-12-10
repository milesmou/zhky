package storage

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"zhky/internal/models"
)

var (
	passwordEntropy = []byte("ZHKY.LoginPassword.v1")
	logMu           sync.Mutex
)

// DataDir returns the per-user application data directory and ensures it exists.
func DataDir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		if configDir, err := os.UserConfigDir(); err == nil && configDir != "" {
			base = configDir
		} else {
			base = "."
		}
	}
	dir := filepath.Join(base, "ZHKY")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func settingsPath() string    { return filepath.Join(DataDir(), "settings.json") }
func historyPath() string     { return filepath.Join(DataDir(), "history.json") }
func credentialsPath() string { return filepath.Join(DataDir(), "credentials.dat") }

// LogPath returns the absolute path to the application log file.
func LogPath() string {
	return filepath.Join(DataDir(), "log.txt")
}

// InitLog truncates or creates log.txt on startup.
func InitLog() {
	if err := os.WriteFile(LogPath(), nil, 0o644); err != nil {
		fmt.Fprintf(os.Stderr, "初始化日志失败：%v\n", err)
	}
}

// AppendLog writes a timestamped log line to log.txt.
func AppendLog(message string) {
	logMu.Lock()
	defer logMu.Unlock()

	line := fmt.Sprintf("%s  %s\r\n", LocalTimeText(false), message)
	f, err := os.OpenFile(LogPath(), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.WriteString(line)
}

// LocalTimeText returns the current local date or datetime string.
func LocalTimeText(dateOnly bool) string {
	now := time.Now()
	if dateOnly {
		return now.Format("2006-01-02")
	}
	return now.Format("2006-01-02 15:04:05")
}

// NowMillis returns the current Unix timestamp in milliseconds.
func NowMillis() int64 {
	return time.Now().UnixMilli()
}

// LoadSettings reads settings.json, falling back to safe defaults on error.
func LoadSettings() models.Settings {
	defaults := models.DefaultSettings()
	data, err := os.ReadFile(settingsPath())
	if err != nil {
		return defaults
	}
	var raw map[string]any
	if err := json.Unmarshal(data, &raw); err != nil || raw == nil {
		return defaults
	}
	endpoint, ok := pickText(raw, "Endpoint", "endpoint")
	if !ok {
		endpoint = defaults.Endpoint
	}
	username, _ := pickText(raw, "Username", "username")
	doctorID, _ := pickText(raw, "DoctorId", "doctorId")
	doctorName, _ := pickText(raw, "DoctorName", "doctorName")
	return models.Settings{
		Endpoint:   endpoint,
		Username:   username,
		DoctorID:   doctorID,
		DoctorName: doctorName,
	}
}

// SaveSettings persists settings.json using PascalCase keys for compatibility.
func SaveSettings(settings models.Settings) error {
	payload := struct {
		Endpoint   string `json:"Endpoint"`
		Username   string `json:"Username"`
		DoctorID   string `json:"DoctorId"`
		DoctorName string `json:"DoctorName"`
	}{
		Endpoint:   settings.Endpoint,
		Username:   settings.Username,
		DoctorID:   settings.DoctorID,
		DoctorName: settings.DoctorName,
	}
	data, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(settingsPath(), data, 0o644); err != nil {
		return fmt.Errorf("保存设置失败：%w", err)
	}
	return nil
}

// LoadHistory reads history.json, returning an empty slice on error.
func LoadHistory() []models.TaskHistoryRow {
	data, err := os.ReadFile(historyPath())
	if err != nil {
		return []models.TaskHistoryRow{}
	}
	var raw []map[string]any
	if err := json.Unmarshal(data, &raw); err != nil {
		return []models.TaskHistoryRow{}
	}
	rows := make([]models.TaskHistoryRow, 0, len(raw))
	for _, item := range raw {
		taskType, _ := pickText(item, "Type", "type")
		scope, _ := pickText(item, "Scope", "scope")
		startedAt, _ := pickText(item, "StartedAt", "startedAt")
		status, _ := pickText(item, "Status", "status")
		duration, _ := pickText(item, "Duration", "duration")
		rows = append(rows, models.TaskHistoryRow{
			Type:      taskType,
			Scope:     scope,
			StartedAt: startedAt,
			Status:    status,
			Total:     pickNumber(item, "Total", "total"),
			Problems:  pickNumber(item, "Problems", "problems"),
			Duration:  duration,
		})
	}
	return rows
}

// SaveHistory persists up to 100 recent history rows.
func SaveHistory(rows []models.TaskHistoryRow) error {
	limit := len(rows)
	if limit > 100 {
		limit = 100
	}
	type persistedRow struct {
		Type      string `json:"Type"`
		Scope     string `json:"Scope"`
		StartedAt string `json:"StartedAt"`
		Status    string `json:"Status"`
		Total     int    `json:"Total"`
		Problems  int    `json:"Problems"`
		Duration  string `json:"Duration"`
	}
	out := make([]persistedRow, 0, limit)
	for _, row := range rows[:limit] {
		out = append(out, persistedRow{
			Type:      row.Type,
			Scope:     row.Scope,
			StartedAt: row.StartedAt,
			Status:    row.Status,
			Total:     row.Total,
			Problems:  row.Problems,
			Duration:  row.Duration,
		})
	}
	data, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(historyPath(), data, 0o644); err != nil {
		return fmt.Errorf("保存历史任务失败：%w", err)
	}
	return nil
}

func pickText(m map[string]any, names ...string) (string, bool) {
	for _, name := range names {
		if val, ok := m[name]; ok {
			if s, ok := val.(string); ok {
				return s, true
			}
		}
	}
	return "", false
}

func pickNumber(m map[string]any, names ...string) int {
	for _, name := range names {
		if val, ok := m[name]; ok {
			switch n := val.(type) {
			case float64:
				return int(n)
			case int:
				return n
			case int64:
				return int(n)
			}
		}
	}
	return 0
}

// LoadPassword decrypts credentials.dat using Windows DPAPI.
func LoadPassword() string {
	data, err := os.ReadFile(credentialsPath())
	if err != nil || len(data) == 0 {
		return ""
	}
	plain, err := unprotectDPAPI(data, passwordEntropy)
	if err != nil || !utf8.Valid(plain) {
		return ""
	}
	return string(plain)
}

// SavePassword encrypts and stores the password using Windows DPAPI.
func SavePassword(password string) error {
	path := credentialsPath()
	if password == "" {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("删除凭据失败：%w", err)
		}
		return nil
	}
	encrypted, err := protectDPAPI([]byte(password), passwordEntropy)
	if err != nil {
		return err
	}
	if err := os.WriteFile(path, encrypted, 0o600); err != nil {
		return fmt.Errorf("保存凭据失败：%w", err)
	}
	return nil
}

// FileCache provides SHA1-keyed file caching in %LOCALAPPDATA%\ZHKY\LocalCache.
type FileCache struct{}

func (FileCache) pathFor(key string) string {
	sum := sha1.Sum([]byte(key))
	name := strings.ToUpper(hex.EncodeToString(sum[:]))
	return filepath.Join(DataDir(), "LocalCache", name+".dat")
}

func (c FileCache) Set(key, value string) {
	path := c.pathFor(key)
	_ = os.MkdirAll(filepath.Dir(path), 0o755)
	if err := os.WriteFile(path, []byte(value), 0o600); err != nil {
		AppendLog(fmt.Sprintf("缓存写入失败: %v", err))
	}
}

func (c FileCache) Get(key string) (string, bool) {
	data, err := os.ReadFile(c.pathFor(key))
	if err != nil {
		return "", false
	}
	return string(data), true
}

func (c FileCache) Remove(key string) {
	path := c.pathFor(key)
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		AppendLog(fmt.Sprintf("缓存删除失败: %v", err))
	}
}

// ReadBinary reads a file as raw bytes.
func ReadBinary(path string) ([]byte, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("读取文件失败：%w", err)
	}
	return data, nil
}

// WriteBinary writes raw bytes to a file.
func WriteBinary(path string, bytes []byte) error {
	if err := os.WriteFile(path, bytes, 0o644); err != nil {
		return fmt.Errorf("写入文件失败：%w", err)
	}
	return nil
}

// ReadText reads a UTF-8 text file, stripping a leading BOM if present.
func ReadText(path string) (string, error) {
	data, err := ReadBinary(path)
	if err != nil {
		return "", err
	}
	if !utf8.Valid(data) {
		return "", errors.New("文件不是有效的 UTF-8 文本。")
	}
	return strings.TrimPrefix(string(data), "\uFEFF"), nil
}

// WriteText writes a UTF-8 text file.
func WriteText(path, content string) error {
	return WriteBinary(path, []byte(content))
}

// GetFileMeta returns file name and size, rejecting empty files.
func GetFileMeta(path string) (models.FileMeta, error) {
	info, err := os.Stat(path)
	if err != nil {
		return models.FileMeta{}, fmt.Errorf("读取文件信息失败：%w", err)
	}
	if info.Size() == 0 {
		return models.FileMeta{}, errors.New("所选文件为空。")
	}
	return models.FileMeta{
		Name: filepath.Base(path),
		Size: uint64(info.Size()),
	}, nil
}
