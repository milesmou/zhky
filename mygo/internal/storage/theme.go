package storage

import (
	"errors"
	"os"
	"path/filepath"
)

func validTheme(mode string) bool {
	return mode == "system" || mode == "light" || mode == "dark"
}

func LoadTheme() string {
	data, err := os.ReadFile(filepath.Join(DataDir(), "theme.txt"))
	if err != nil || !validTheme(string(data)) {
		return "system"
	}
	return string(data)
}

func SaveTheme(mode string) error {
	if !validTheme(mode) {
		return errors.New("请选择有效的外观模式")
	}
	if err := os.WriteFile(filepath.Join(DataDir(), "theme.txt"), []byte(mode), 0o600); err != nil {
		return errors.New("无法保存外观设置，请检查本地数据目录的写入权限")
	}
	return nil
}
