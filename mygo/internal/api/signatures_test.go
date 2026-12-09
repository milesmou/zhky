package api

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const testPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jxZ0AAAAASUVORK5CYII="

func mockArchive(sig string) map[string]any {
	return map[string]any{
		"success": true,
		"data": map[string]any{
			"regCode": "12345",
			"arcMainManage": map[string]any{
				"id":              "archive-1",
				"orgId":           "org-1",
				"deptId":          "dept-1",
				"topOrgId":        "top-1",
				"signatureFileId": sig,
			},
		},
	}
}

func TestExtractSourcePNG(t *testing.T) {
	expected, err := base64.StdEncoding.DecodeString(testPNG)
	if err != nil {
		t.Fatal(err)
	}
	src := &sourceEntry{
		value: map[string]any{
			"arcMainManage": map[string]any{"signatureFileId": "old"},
			"fileBytesMap":  map[string]any{"old": testPNG},
		},
	}
	got, err := extractSourcePNG(src, "old")
	if err != nil {
		t.Fatalf("expected valid PNG, got error: %v", err)
	}
	if !bytes.Equal(got, expected) {
		t.Fatalf("decoded PNG bytes mismatch")
	}
	if _, err := extractSourcePNG(src, "different"); err == nil {
		t.Fatalf("expected mismatch signatureFileId to fail")
	}
	if _, err := extractSourcePNG(&sourceEntry{duplicate: true}, "old"); err == nil {
		t.Fatalf("expected duplicate entry to fail")
	}
	if _, err := extractSourcePNG(nil, "old"); err == nil {
		t.Fatalf("expected nil source to fail")
	}
	invalid := &sourceEntry{
		value: map[string]any{
			"arcMainManage": map[string]any{"signatureFileId": "old"},
			"fileBytesMap":  map[string]any{"old": "WA=="},
		},
	}
	if _, err := extractSourcePNG(invalid, "old"); err == nil {
		t.Fatalf("expected non-PNG bytes to fail")
	}
}

func TestSignatureRepairFlow(t *testing.T) {
	expectedPNG, err := base64.StdEncoding.DecodeString(testPNG)
	if err != nil {
		t.Fatal(err)
	}
	sum := md5.Sum(expectedPNG)
	expectedMD := hex.EncodeToString(sum[:])

	missing := map[string]any{"success": false, "code": 998, "msg": "此文件不存在"}
	available := map[string]any{"success": true, "data": "/signed.png"}

	type step struct {
		method string
		prefix string
		body   any
	}
	steps := []step{
		{http.MethodPost, "/api/reg/arcManage/getByRegCode", mockArchive("old")},
		{http.MethodGet, "/api/file/file/getUrl", missing},
		{http.MethodGet, "/api/file/fileManage/getPath", map[string]any{
			"success": true,
			"data": map[string]any{
				"uploadId":       "job-1",
				"uploadPathName": "a/b.png",
				"uploadUrl":      []any{"/store/part"},
				"fileManage":     map[string]any{"id": "new"},
				"postHandleFlag": false,
			},
		}},
		{http.MethodPut, "/store/part", nil},
		{http.MethodGet, "/api/file/fileManage/combine", map[string]any{"success": true, "data": "new"}},
		{http.MethodGet, "/api/file/file/getUrl", available},
		{http.MethodPost, "/api/reg/arcManage/getByRegCode", mockArchive("old")},
		{http.MethodGet, "/api/file/file/getUrl", missing},
		{http.MethodPost, "/api/npearc/arcMain/saveSelective", map[string]any{"success": true, "data": nil}},
		{http.MethodPost, "/api/reg/arcManage/getByRegCode", mockArchive("new")},
		{http.MethodPost, "/api/reg/arcManage/getByRegCode", mockArchive("new")},
		{http.MethodGet, "/api/file/file/getUrl", available},
	}

	stepIdx := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if stepIdx >= len(steps) {
			t.Errorf("unexpected extra request: %s %s", r.Method, r.URL.RequestURI())
			http.Error(w, "unexpected", http.StatusBadRequest)
			return
		}
		st := steps[stepIdx]
		stepIdx++

		if r.Method != st.method || !strings.HasPrefix(r.URL.Path, st.prefix) {
			t.Errorf("step %d: expected %s %s, got %s %s", stepIdx, st.method, st.prefix, r.Method, r.URL.Path)
		}

		bodyBytes, _ := io.ReadAll(r.Body)
		switch {
		case strings.Contains(r.URL.Path, "getPath"):
			if r.URL.Query().Get("partCount") != "1" {
				t.Errorf("expected partCount=1")
			}
			if r.URL.Query().Get("md") != expectedMD {
				t.Errorf("expected md=%s, got %s", expectedMD, r.URL.Query().Get("md"))
			}
		case strings.Contains(r.URL.Path, "combine"):
			if !strings.Contains(r.URL.RawQuery, "uploadPathName=a%252Fb.png") {
				t.Errorf("expected double-encoded uploadPathName, got rawQuery=%s", r.URL.RawQuery)
			}
		case r.Method == http.MethodPut:
			if !bytes.Equal(bodyBytes, expectedPNG) {
				t.Errorf("uploaded PNG body mismatch")
			}
		case strings.Contains(r.URL.Path, "saveSelective"):
			var got map[string]any
			if err := json.Unmarshal(bodyBytes, &got); err != nil {
				t.Errorf("invalid saveSelective json: %v", err)
			}
			if got["id"] != "archive-1" || got["signatureFileId"] != "new" || got["objectState"] != "2" {
				t.Errorf("unexpected saveSelective payload: %v", got)
			}
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(st.body)
	}))
	defer server.Close()

	svc := &signatureService{
		http:     &http.Client{Timeout: 3 * time.Second},
		endpoint: server.URL + "/api",
		token:    "test-session",
	}
	src := &sourceEntry{
		value: map[string]any{
			"arcMainManage": map[string]any{"signatureFileId": "old"},
			"fileBytesMap":  map[string]any{"old": testPNG},
		},
	}
	var cancel atomic.Bool

	status, canceled, err := svc.repair(context.Background(), "12345", src, &cancel)
	if err != nil || canceled || status != repairStatusRepaired {
		t.Fatalf("first repair: status=%q canceled=%v err=%v", status, canceled, err)
	}
	status, canceled, err = svc.repair(context.Background(), "12345", src, &cancel)
	if err != nil || canceled || status != repairStatusAlreadyAvailable {
		t.Fatalf("second repair: status=%q canceled=%v err=%v", status, canceled, err)
	}
	if stepIdx != len(steps) {
		t.Fatalf("expected %d steps, executed %d", len(steps), stepIdx)
	}
}
