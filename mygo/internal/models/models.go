package models

// Settings represents persisted application settings.
type Settings struct {
	Endpoint   string `json:"endpoint"`
	Username   string `json:"username"`
	DoctorID   string `json:"doctorId"`
	DoctorName string `json:"doctorName"`
}

// DefaultSettings returns the default application settings.
func DefaultSettings() Settings {
	return Settings{
		Endpoint: "http://zhkytjzx.cn:2765/api",
	}
}

// LoginInfo represents the authenticated user identity.
type LoginInfo struct {
	UserID   string `json:"userId"`
	UserName string `json:"userName"`
}

// FileMeta represents basic metadata for a local file.
type FileMeta struct {
	Name string `json:"name"`
	Size uint64 `json:"size"`
}

// CompareFetchResult represents the fetch result for a single compare query.
type CompareFetchResult struct {
	Success bool   `json:"success"`
	Data    any    `json:"data,omitempty"`
	Error   string `json:"error,omitempty"`
}

// TaskHistoryRow represents one row in the task history list.
type TaskHistoryRow struct {
	Type      string `json:"type"`
	Scope     string `json:"scope"`
	StartedAt string `json:"startedAt"`
	Status    string `json:"status"`
	Total     int    `json:"total"`
	Problems  int    `json:"problems"`
	Duration  string `json:"duration"`
}

// SignatureRepairProgress represents progress updates during signature repair.
type SignatureRepairProgress struct {
	Completed int `json:"completed"`
	Total     int `json:"total"`
}

// SignatureRepairResult represents the repair outcome for one registration code.
type SignatureRepairResult struct {
	RegCode string `json:"regCode"`
	Status  string `json:"status"`
	Message string `json:"message,omitempty"`
}

// DialogFilter represents a file dialog extension filter.
type DialogFilter struct {
	Name       string   `json:"name"`
	Extensions []string `json:"extensions"`
}

// UpdaterStatus represents the current state of the MyGo official updater.
type UpdaterStatus struct {
	Phase              string `json:"phase"`
	Percent            int    `json:"percent"`
	Notes              string `json:"notes"`
	CurrentVersion     string `json:"currentVersion"`
	Enabled            bool   `json:"enabled"`
	AutomaticChecks    bool   `json:"automaticChecks"`
	AutomaticDownloads bool   `json:"automaticDownloads"`
	LastCheck          string `json:"lastCheck"`
	AvailableVersion   string `json:"availableVersion"`
}
