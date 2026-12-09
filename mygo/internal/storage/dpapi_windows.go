//go:build windows

package storage

import (
	"fmt"
	"syscall"
	"unsafe"
)

const cryptProtectUIForbidden = 0x1

type dataBlob struct {
	cbData uint32
	pbData *byte
}

var (
	crypt32DLL             = syscall.NewLazyDLL("crypt32.dll")
	procCryptProtectData   = crypt32DLL.NewProc("CryptProtectData")
	procCryptUnprotectData = crypt32DLL.NewProc("CryptUnprotectData")
	kernel32DLL            = syscall.NewLazyDLL("kernel32.dll")
	procLocalFree          = kernel32DLL.NewProc("LocalFree")
)

func newDataBlob(data []byte) *dataBlob {
	if len(data) == 0 {
		return &dataBlob{}
	}
	return &dataBlob{
		cbData: uint32(len(data)),
		pbData: &data[0],
	}
}

func protectDPAPI(data, entropy []byte) ([]byte, error) {
	inBlob := newDataBlob(data)
	entropyBlob := newDataBlob(entropy)
	var outBlob dataBlob

	r1, _, err := procCryptProtectData.Call(
		uintptr(unsafe.Pointer(inBlob)),
		0,
		uintptr(unsafe.Pointer(entropyBlob)),
		0,
		0,
		cryptProtectUIForbidden,
		uintptr(unsafe.Pointer(&outBlob)),
	)
	if r1 == 0 {
		return nil, fmt.Errorf("Windows 凭据加密失败（错误：%v）", err)
	}
	defer procLocalFree.Call(uintptr(unsafe.Pointer(outBlob.pbData)))

	out := make([]byte, outBlob.cbData)
	if outBlob.cbData > 0 {
		copy(out, unsafe.Slice(outBlob.pbData, outBlob.cbData))
	}
	return out, nil
}

func unprotectDPAPI(data, entropy []byte) ([]byte, error) {
	inBlob := newDataBlob(data)
	entropyBlob := newDataBlob(entropy)
	var outBlob dataBlob

	r1, _, err := procCryptUnprotectData.Call(
		uintptr(unsafe.Pointer(inBlob)),
		0,
		uintptr(unsafe.Pointer(entropyBlob)),
		0,
		0,
		cryptProtectUIForbidden,
		uintptr(unsafe.Pointer(&outBlob)),
	)
	if r1 == 0 {
		return nil, fmt.Errorf("Windows 凭据解密失败（错误：%v）", err)
	}
	defer procLocalFree.Call(uintptr(unsafe.Pointer(outBlob.pbData)))

	out := make([]byte, outBlob.cbData)
	if outBlob.cbData > 0 {
		copy(out, unsafe.Slice(outBlob.pbData, outBlob.cbData))
	}
	return out, nil
}
