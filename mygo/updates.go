package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/egoist/mygo"

	"zhky/internal/models"
)

// Preserve the official updater plugin's existing preferences without starting
// its native window. MyGo still verifies the signed update and installs it.
type updatePreferences struct {
	AutomaticChecks    bool      `json:"automaticChecks"`
	AutomaticDownloads bool      `json:"automaticDownloads"`
	LastCheck          time.Time `json:"lastCheck,omitzero"`
	SkippedVersion     string    `json:"skippedVersion,omitempty"`
}

type updateManager struct {
	mu      sync.Mutex
	file    string
	prefs   updatePreferences
	state   models.UpdaterStatus
	release *mygo.Update
	cancel  context.CancelFunc
	timer   *time.Timer
}

func (u *updateManager) start() {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.state.CurrentVersion = mygo.App.Version()
	u.state.Enabled = mygo.Updater.Enabled()
	u.state.Phase = "idle"
	if mygo.IsDev() {
		u.state.Phase = "dev"
	}
	u.prefs.AutomaticChecks = true
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err == nil {
		u.file = filepath.Join(dir, "updater.json")
		data, readErr := os.ReadFile(u.file)
		prefs := u.prefs
		if readErr == nil && json.Unmarshal(data, &prefs) == nil {
			u.prefs = prefs
		}
		if readErr != nil && !errors.Is(readErr, os.ErrNotExist) {
			u.file = ""
		}
	}
	u.scheduleLocked(5 * time.Second)
}

func (u *updateManager) scheduleLocked(delay time.Duration) {
	if u.timer != nil {
		u.timer.Stop()
	}
	if u.prefs.AutomaticChecks && u.state.Enabled && u.cancel == nil && u.state.Phase != "ready" {
		u.timer = time.AfterFunc(delay, func() { u.begin(true, false) })
	}
}

func (u *updateManager) statusLocked() models.UpdaterStatus {
	s := u.state
	s.AutomaticChecks = u.prefs.AutomaticChecks
	s.AutomaticDownloads = u.prefs.AutomaticDownloads
	if !u.prefs.LastCheck.IsZero() {
		s.LastCheck = u.prefs.LastCheck.Local().Format("2006-01-02 15:04:05")
	}
	return s
}

func (u *updateManager) publishLocked() {
	if err := UpdaterState.Broadcast(u.statusLocked()); err != nil {
		log.Printf("更新状态广播失败：%v", err)
	}
}

func (u *updateManager) saveLocked() error {
	data, err := json.Marshal(u.prefs)
	if err != nil {
		return err
	}
	if u.file == "" {
		return errors.New("无法访问更新设置目录")
	}
	if err := os.MkdirAll(filepath.Dir(u.file), 0700); err != nil {
		return err
	}
	return os.WriteFile(u.file, data, 0600)
}

func (u *updateManager) preference(checks, enabled bool) (models.UpdaterStatus, error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	old := u.prefs
	if checks {
		u.prefs.AutomaticChecks = enabled
	} else {
		u.prefs.AutomaticDownloads = enabled
	}
	if err := u.saveLocked(); err != nil {
		u.prefs = old
		return u.statusLocked(), fmt.Errorf("无法保存更新偏好：%w", err)
	}
	if checks {
		u.scheduleLocked(5 * time.Second)
	}
	return u.statusLocked(), nil
}

func (u *updateManager) begin(auto, install bool) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if !u.state.Enabled || u.cancel != nil || u.state.Phase == "ready" || (auto && !u.prefs.AutomaticChecks) {
		return
	}
	if install && u.release == nil {
		return
	}
	if u.timer != nil {
		u.timer.Stop()
	}
	ctx, cancel := context.WithCancel(context.Background())
	u.cancel = cancel
	u.state.Percent = 0
	if install {
		u.state.Phase = "downloading"
	} else {
		u.state.Phase = "checking"
	}
	u.publishLocked()
	go u.run(ctx, auto, install)
}

func (u *updateManager) run(ctx context.Context, auto, install bool) {
	delay := 24 * time.Hour
	defer func() {
		u.mu.Lock()
		defer u.mu.Unlock()
		u.cancel()
		u.cancel = nil
		u.scheduleLocked(delay)
		u.publishLocked()
	}()
	if !install {
		checkCtx, stop := context.WithTimeout(ctx, time.Minute)
		release, err := mygo.Updater.Check(checkCtx)
		stop()
		u.mu.Lock()
		downloadAfterCheck := false
		switch {
		case ctx.Err() != nil:
			u.state.Phase = "cancelled"
		case err != nil:
			log.Printf("检查更新失败：%v", err)
			u.state.Phase = "checkFailed"
			delay = time.Hour
		default:
			u.prefs.LastCheck = time.Now()
			if err := u.saveLocked(); err != nil {
				log.Printf("保存检查时间失败：%v", err)
			}
			u.release = nil
			u.state.AvailableVersion = ""
			u.state.Notes = ""
			u.state.Phase = "latest"
			if release != nil && auto && release.Version == u.prefs.SkippedVersion {
				u.state.Phase = "idle"
			} else if release != nil {
				u.release = release
				u.state.AvailableVersion = release.Version
				u.state.Notes = release.Notes
				u.state.Phase = "available"
				if auto && u.prefs.AutomaticChecks && u.prefs.AutomaticDownloads {
					u.state.Phase = "downloading"
					u.publishLocked()
					downloadAfterCheck = true
				}
			}
		}
		u.mu.Unlock()
		if !downloadAfterCheck {
			return
		}
	}
	u.mu.Lock()
	release := u.release
	u.mu.Unlock()
	err := release.Install(ctx, func(done, total int64) {
		if total <= 0 {
			return
		}
		u.mu.Lock()
		defer u.mu.Unlock()
		percent := int(100 * done / total)
		if percent != u.state.Percent && ctx.Err() == nil {
			u.state.Percent = percent
			if percent >= 100 {
				u.state.Phase = "installing"
			} else {
				u.state.Phase = "downloading"
			}
			u.publishLocked()
		}
	})
	u.mu.Lock()
	defer u.mu.Unlock()
	switch {
	case err == nil:
		u.state.Phase = "ready"
	case ctx.Err() != nil:
		u.state.Phase = "cancelled"
	default:
		log.Printf("安装更新失败：%v", err)
		u.state.Phase = "installFailed"
	}
}

func (b *Backend) GetUpdaterStatus() models.UpdaterStatus {
	b.updates.mu.Lock()
	defer b.updates.mu.Unlock()
	return b.updates.statusLocked()
}

func (b *Backend) CheckForUpdates() { b.updates.begin(false, false) }

func (b *Backend) InstallUpdate() { b.updates.begin(false, true) }

func (b *Backend) CancelUpdate() {
	u := &b.updates
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.cancel != nil && (u.state.Phase == "checking" || u.state.Phase == "downloading") {
		u.state.Phase = "stopping"
		u.cancel()
		u.publishLocked()
	}
}

func (b *Backend) RestartForUpdate() {
	if b.GetUpdaterStatus().Phase == "ready" {
		mygo.App.Relaunch()
	}
}

func (b *Backend) SetAutomaticUpdateChecks(enabled bool) (models.UpdaterStatus, error) {
	return b.updates.preference(true, enabled)
}

func (b *Backend) SetAutomaticUpdateDownloads(enabled bool) (models.UpdaterStatus, error) {
	return b.updates.preference(false, enabled)
}
