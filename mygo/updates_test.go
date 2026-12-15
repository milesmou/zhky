package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestDisabledUpdaterDoesNotStart(t *testing.T) {
	b := new(Backend)
	b.updates.state.Phase = "dev"
	b.CheckForUpdates()
	b.InstallUpdate()
	if b.updates.cancel != nil || b.GetUpdaterStatus().Phase != "dev" {
		t.Fatal("disabled updater started an operation")
	}
}

func TestUpdatePreferences(t *testing.T) {
	b := new(Backend)
	b.updates.file = filepath.Join(t.TempDir(), "updater.json")
	b.updates.prefs.SkippedVersion = "2.0.0"
	if _, err := b.SetAutomaticUpdateChecks(true); err != nil {
		t.Fatal(err)
	}
	if _, err := b.SetAutomaticUpdateDownloads(true); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(b.updates.file)
	if err != nil {
		t.Fatal(err)
	}
	var persisted updatePreferences
	if err := json.Unmarshal(data, &persisted); err != nil {
		t.Fatal(err)
	}
	if !persisted.AutomaticChecks || !persisted.AutomaticDownloads || persisted.SkippedVersion != "2.0.0" {
		t.Fatal("update preferences not preserved")
	}
	b.updates.file = ""
	if state, err := b.SetAutomaticUpdateChecks(false); err == nil || !state.AutomaticChecks {
		t.Fatal("preference should roll back if saving fails")
	}
}
