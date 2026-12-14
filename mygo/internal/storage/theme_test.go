package storage

import (
	"os"
	"path/filepath"
	"testing"
)

func TestThemePreference(t *testing.T) {
	t.Setenv("LOCALAPPDATA", t.TempDir())
	if LoadTheme() != "system" {
		t.Fatal("missing preference should follow the system")
	}
	for _, mode := range []string{"dark", "light", "system"} {
		if err := SaveTheme(mode); err != nil || LoadTheme() != mode {
			t.Fatalf("round trip %s: %v", mode, err)
		}
	}
	if SaveTheme("invalid") == nil {
		t.Fatal("invalid preference accepted")
	}
	if err := os.WriteFile(filepath.Join(DataDir(), "theme.txt"), []byte("invalid"), 0o600); err != nil {
		t.Fatal(err)
	}
	if LoadTheme() != "system" {
		t.Fatal("invalid preference should follow the system")
	}
}
