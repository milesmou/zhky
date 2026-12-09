//go:build windows

package main

import (
	"syscall"
	"unsafe"
)

var (
	dwmapiDLL            = syscall.NewLazyDLL("dwmapi.dll")
	procDwmSetWindowAttr = dwmapiDLL.NewProc("DwmSetWindowAttribute")
)

func applyTitleBarTheme(hwnd uintptr) {
	if hwnd == 0 {
		return
	}
	var (
		lightMode int32  = 0
		caption   uint32 = 0x00f5f8f4 // BGR matching --surface
		text      uint32 = 0x002d3016 // BGR matching --ink
		border    uint32 = 0x00d3d9cc // BGR matching --border
	)
	_, _, _ = procDwmSetWindowAttr.Call(hwnd, 20, uintptr(unsafe.Pointer(&lightMode)), 4)
	_, _, _ = procDwmSetWindowAttr.Call(hwnd, 35, uintptr(unsafe.Pointer(&caption)), 4)
	_, _, _ = procDwmSetWindowAttr.Call(hwnd, 36, uintptr(unsafe.Pointer(&text)), 4)
	_, _, _ = procDwmSetWindowAttr.Call(hwnd, 34, uintptr(unsafe.Pointer(&border)), 4)
}
