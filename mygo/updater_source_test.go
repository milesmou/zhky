package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestMirrorUpdateSourceRouteOrder(t *testing.T) {
	src := newMirrorUpdateSource("milesmou/ZHKY")
	raw := "https://github.com/milesmou/ZHKY/releases/latest/download/update-windows-amd64.json"
	got := src.candidateURLs(raw)

	want := []string{
		"https://gh-proxy.com/" + raw,
		"https://ghproxy.net/" + raw,
		raw,
	}
	if len(got) != len(want) {
		t.Fatalf("expected %d candidates, got %d", len(want), len(got))
	}
	for i := range want {
		if got[i].url != want[i] {
			t.Errorf("candidate[%d]: want %q, got %q", i, want[i], got[i].url)
		}
	}
}

func TestMirrorUpdateSourceFallbackOrderAndHeaderTimeout(t *testing.T) {
	var visited []string

	// Route 1: hangs before sending response headers (should time out)
	route1 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		visited = append(visited, "route1")
		select {
		case <-time.After(500 * time.Millisecond):
		case <-r.Context().Done():
		}
	}))
	defer route1.Close()

	// Route 2: returns 200 HTML error page (should be rejected and fall back)
	route2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		visited = append(visited, "route2")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("<html>proxy error</html>"))
	}))
	defer route2.Close()

	// Route 3: returns valid manifest JSON
	route3 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		visited = append(visited, "route3")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"version":"1.0.1","url":"https://github.com/milesmou/ZHKY/releases/download/v1.0.1/pkg.tar.gz","size":10,"signature":"abc"}`))
	}))
	defer route3.Close()

	routes := []updateRoute{
		{name: "gh-proxy.com", prefix: route1.URL + "/"},
		{name: "ghproxy.net", prefix: route2.URL + "/"},
		{name: "GitHub 直连", prefix: ""},
	}
	src := newMirrorUpdateSourceWithOptions("milesmou/ZHKY", routes, 120*time.Millisecond, route3.Client().Transport)
	src.manifestBase = route3.URL

	rc, err := src.Manifest(context.Background(), false)
	if err != nil {
		t.Fatalf("Manifest failed: %v", err)
	}
	defer rc.Close()

	data, err := io.ReadAll(rc)
	if err != nil {
		t.Fatalf("read manifest: %v", err)
	}
	if !strings.Contains(string(data), `"1.0.1"`) {
		t.Fatalf("unexpected manifest body: %s", string(data))
	}
	if strings.Join(visited, ",") != "route1,route2,route3" {
		t.Fatalf("expected route order route1,route2,route3; got %v", visited)
	}
}

func TestMirrorUpdateSourceSlowBodyAfterFastHeaderSucceeds(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.WriteHeader(http.StatusOK)
		if flusher, ok := w.(http.Flusher); ok {
			flusher.Flush()
		}
		// Body transfer takes longer than headerTimeout, must NOT be canceled.
		time.Sleep(180 * time.Millisecond)
		_, _ = w.Write([]byte("payload-ok"))
	}))
	defer server.Close()

	routes := []updateRoute{{name: "direct", prefix: ""}}
	src := newMirrorUpdateSourceWithOptions("milesmou/ZHKY", routes, 80*time.Millisecond, server.Client().Transport)

	rc, err := src.Open(context.Background(), server.URL+"/pkg.tar.gz")
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer rc.Close()

	body, err := io.ReadAll(rc)
	if err != nil {
		t.Fatalf("reading slow body failed: %v", err)
	}
	if string(body) != "payload-ok" {
		t.Fatalf("unexpected body: %q", string(body))
	}
}
