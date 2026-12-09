package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo/netproxy"

	"zhky/internal/storage"
)

const (
	defaultUpdaterHeaderTimeout = 3 * time.Second
	maxManifestSize             = 1 << 20 // 1 MiB, matching MyGo's updater limit
)

type updateRoute struct {
	name   string
	prefix string // empty means direct connection
}

var defaultUpdateRoutes = []updateRoute{
	{name: "gh-proxy.com", prefix: "https://gh-proxy.com/"},
	{name: "ghproxy.net", prefix: "https://ghproxy.net/"},
	{name: "GitHub 直连", prefix: ""},
}

// mirrorUpdateSource implements mygo.UpdateSource with ordered proxy fallback
// and a per-route response header timeout.
type mirrorUpdateSource struct {
	repo          string
	routes        []updateRoute
	headerTimeout time.Duration
	client        *http.Client
	manifestBase  string // optional override for tests
}

func newMirrorUpdateSource(repo string) *mirrorUpdateSource {
	return newMirrorUpdateSourceWithOptions(repo, defaultUpdateRoutes, defaultUpdaterHeaderTimeout, nil)
}

func newMirrorUpdateSourceWithOptions(
	repo string,
	routes []updateRoute,
	headerTimeout time.Duration,
	transport http.RoundTripper,
) *mirrorUpdateSource {
	if headerTimeout <= 0 {
		headerTimeout = defaultUpdaterHeaderTimeout
	}
	if transport == nil {
		tr := netproxy.Transport().Clone()
		tr.DialContext = (&net.Dialer{
			Timeout:   headerTimeout,
			KeepAlive: 30 * time.Second,
		}).DialContext
		tr.TLSHandshakeTimeout = headerTimeout
		tr.ResponseHeaderTimeout = headerTimeout
		transport = tr
	}
	cli := &http.Client{
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("重定向次数过多")
			}
			if req.URL.Scheme != "https" && !isLoopbackHost(req.URL.Hostname()) {
				return errors.New("拒绝跳转到非 HTTPS 地址")
			}
			return nil
		},
	}
	return &mirrorUpdateSource{
		repo:          strings.Trim(repo, "/"),
		routes:        routes,
		headerTimeout: headerTimeout,
		client:        cli,
	}
}

func isLoopbackHost(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func (s *mirrorUpdateSource) manifestURL() string {
	file := fmt.Sprintf("update-%s-%s.json", runtime.GOOS, runtime.GOARCH)
	if s.manifestBase != "" {
		return strings.TrimRight(s.manifestBase, "/") + "/" + file
	}
	return fmt.Sprintf("https://github.com/%s/releases/latest/download/%s", s.repo, file)
}

func (s *mirrorUpdateSource) candidateURLs(rawURL string) []struct {
	name string
	url  string
} {
	parsed, err := url.Parse(rawURL)
	useMirrors := err == nil && (parsed.Host == "github.com" || parsed.Host == "objects.githubusercontent.com")
	if !useMirrors && s.manifestBase != "" {
		useMirrors = true
	}

	out := make([]struct {
		name string
		url  string
	}, 0, len(s.routes))

	if !useMirrors {
		out = append(out, struct {
			name string
			url  string
		}{name: "直连", url: rawURL})
		return out
	}

	for _, r := range s.routes {
		target := rawURL
		if r.prefix != "" {
			target = r.prefix + rawURL
		}
		out = append(out, struct {
			name string
			url  string
		}{name: r.name, url: target})
	}
	return out
}

func (s *mirrorUpdateSource) Manifest(ctx context.Context, _ bool) (io.ReadCloser, error) {
	return s.fetchWithFallback(ctx, s.manifestURL(), true)
}

func (s *mirrorUpdateSource) Open(ctx context.Context, targetURL string) (io.ReadCloser, error) {
	return s.fetchWithFallback(ctx, targetURL, false)
}

func (s *mirrorUpdateSource) fetchWithFallback(ctx context.Context, rawURL string, validateJSON bool) (io.ReadCloser, error) {
	candidates := s.candidateURLs(rawURL)
	errs := make([]string, 0, len(candidates))

	for _, c := range candidates {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		body, err := s.tryRoute(ctx, c.url, validateJSON)
		if err == nil {
			return body, nil
		}
		msg := fmt.Sprintf("%s: %v", c.name, err)
		errs = append(errs, msg)
		storage.AppendLog(fmt.Sprintf("更新线路尝试失败 (%s): %v", c.name, err))
	}

	return nil, fmt.Errorf("所有更新线路均不可用（%s）", strings.Join(errs, "；"))
}

func (s *mirrorUpdateSource) tryRoute(ctx context.Context, targetURL string, validateJSON bool) (io.ReadCloser, error) {
	attemptCtx, cancelAttempt := context.WithCancel(ctx)
	var headerTimedOut atomic.Bool
	timer := time.AfterFunc(s.headerTimeout, func() {
		headerTimedOut.Store(true)
		cancelAttempt()
	})

	req, err := http.NewRequestWithContext(attemptCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		timer.Stop()
		cancelAttempt()
		return nil, err
	}
	req.Header.Set("User-Agent", "ZHKY-Updater/1.0")

	resp, err := s.client.Do(req)
	timer.Stop()
	if err != nil {
		cancelAttempt()
		if headerTimedOut.Load() && ctx.Err() == nil {
			return nil, fmt.Errorf("等待响应头超时（>%s）", s.headerTimeout)
		}
		return nil, err
	}

	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		cancelAttempt()
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if strings.Contains(contentType, "text/html") {
		resp.Body.Close()
		cancelAttempt()
		return nil, errors.New("返回了非预期的 HTML 页面")
	}

	if validateJSON {
		defer resp.Body.Close()
		defer cancelAttempt()
		data, err := io.ReadAll(io.LimitReader(resp.Body, maxManifestSize+1))
		if err != nil {
			return nil, fmt.Errorf("读取更新清单失败：%w", err)
		}
		if len(data) > maxManifestSize {
			return nil, errors.New("更新清单体积超过限制")
		}
		if !json.Valid(data) {
			return nil, errors.New("更新清单不是有效的 JSON")
		}
		return io.NopCloser(bytes.NewReader(data)), nil
	}

	return &cancelOnCloseReadCloser{
		ReadCloser: resp.Body,
		cancel:     cancelAttempt,
	}, nil
}

type cancelOnCloseReadCloser struct {
	io.ReadCloser
	cancel context.CancelFunc
}

func (c *cancelOnCloseReadCloser) Close() error {
	err := c.ReadCloser.Close()
	c.cancel()
	return err
}
