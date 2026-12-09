package api

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"zhky/internal/models"
	"zhky/internal/storage"
)

const (
	topOrgID                = "1919717443586097152"
	tokenExpirationCacheKey = "token_expires_at"
	defaultUA               = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"
	queryProperties         = "regTypeList.peTypeName,inqById,inqByName,whenInq,inquiryState,regTypeNames,regTypeList,sexName,state,groupFlag,idNo,regName,regCode,regDate,sex,birthday,age,dictIdType,mobile,createdByName,vipType,regTimes,customerName,contractCode,customerDeptName,empNo,workTypeName,remark,employerEnterpriseName,urgentFlag,isFirst,stateValue,id"
)

type session struct {
	endpoint string
	username string
	password string
	token    string
}

// Client manages authenticated requests, flow card uploads, and signature repairs.
type Client struct {
	mu                    sync.Mutex
	session               session
	cache                 storage.FileCache
	uploadCancel          atomic.Bool
	signatureRepairMu     sync.Mutex
	signatureRepairCancel atomic.Bool
}

// NewClient creates a new API client with default configuration.
func NewClient() *Client {
	return &Client{
		session: session{
			endpoint: models.DefaultSettings().Endpoint,
		},
	}
}

func md5Hex(input string) string {
	sum := md5.Sum([]byte(input))
	return hex.EncodeToString(sum[:])
}

func httpClient(timeout time.Duration) *http.Client {
	return &http.Client{Timeout: timeout}
}

func originFromURL(u *url.URL) string {
	if u == nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

func applyCommonHeaders(req *http.Request) {
	req.Header.Set("Ns-Language", "zh_CN")
	req.Header.Set("Time-Zone", "Asia/Shanghai")
	req.Header.Set("Toporgid", topOrgID)
	if origin := originFromURL(req.URL); origin != "" {
		req.Header.Set("Origin", origin)
		req.Header.Set("Referer", origin+"/")
	}
	req.Header.Set("User-Agent", defaultUA)
}

func applyToken(req *http.Request, token string) {
	req.Header.Set("Authorization", token)
	applyCommonHeaders(req)
}

func (c *Client) clearAuthLocked() {
	c.session.token = ""
	c.cache.Remove("token")
	c.cache.Remove(tokenExpirationCacheKey)
}

func (c *Client) currentToken() (string, string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if strings.TrimSpace(c.session.token) == "" {
		return "", "", errors.New("登录失败：服务未返回有效令牌。")
	}
	return c.session.endpoint, c.session.token, nil
}

func (c *Client) relogin(ctx context.Context) (string, error) {
	c.mu.Lock()
	endpoint := c.session.endpoint
	username := c.session.username
	password := c.session.password
	c.mu.Unlock()

	token, _, _, err := c.doLogin(ctx, endpoint, username, password)
	if err != nil {
		return "", err
	}
	c.mu.Lock()
	c.session.token = token
	c.mu.Unlock()
	return token, nil
}

func getIgnoreCase(m map[string]any, name string) (any, bool) {
	for k, v := range m {
		if strings.EqualFold(k, name) {
			return v, true
		}
	}
	return nil, false
}

func int64Value(v any) (int64, bool) {
	switch val := v.(type) {
	case float64:
		return int64(val), true
	case int64:
		return val, true
	case int:
		return int64(val), true
	case json.Number:
		n, err := val.Int64()
		return n, err == nil
	case string:
		n, err := strconv.ParseInt(strings.TrimSpace(val), 10, 64)
		return n, err == nil
	default:
		return 0, false
	}
}

func unixValueToMillis(v int64) (int64, bool) {
	if v > 100_000_000_000 {
		return v, true
	}
	if v > 1_000_000_000 {
		return v * 1000, true
	}
	return 0, false
}

func parseAbsoluteExpiration(v any) (int64, bool) {
	if n, ok := int64Value(v); ok {
		return unixValueToMillis(n)
	}
	s, ok := v.(string)
	if !ok {
		return 0, false
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UnixMilli(), true
	}
	for _, layout := range []string{"2006-01-02 15:04:05", "2006-01-02T15:04:05"} {
		if t, err := time.ParseInLocation(layout, s, time.UTC); err == nil {
			return t.UnixMilli(), true
		}
	}
	return 0, false
}

func jwtExpiration(token string) (int64, bool) {
	parts := strings.Split(token, ".")
	if len(parts) < 3 {
		return 0, false
	}
	payload := strings.TrimRight(parts[1], "=")
	decoded, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return 0, false
	}
	var m map[string]any
	if err := json.Unmarshal(decoded, &m); err != nil {
		return 0, false
	}
	if exp, ok := int64Value(m["exp"]); ok {
		return exp * 1000, true
	}
	return 0, false
}

func parseExpiration(loginBody map[string]any, token string) (int64, bool) {
	if data, ok := loginBody["data"].(map[string]any); ok {
		for _, name := range []string{
			"expireTime", "expiresAt", "expirationTime", "tokenExpireTime", "tokenExpiresAt",
		} {
			if val, exists := getIgnoreCase(data, name); exists {
				if ms, ok := parseAbsoluteExpiration(val); ok {
					return ms, true
				}
			}
		}

		serverTime := storage.NowMillis()
		if val, exists := getIgnoreCase(data, "serverTime"); exists {
			if n, ok := int64Value(val); ok {
				serverTime = n
			}
		}

		for _, name := range []string{"expiresIn", "expireIn", "tokenExpiresIn"} {
			if val, exists := getIgnoreCase(data, name); exists {
				if secs, ok := int64Value(val); ok && secs > 0 {
					return serverTime + secs*1000, true
				}
			}
		}
		for _, name := range []string{"expiresInMilliseconds", "expireInMilliseconds", "tokenExpiresInMilliseconds"} {
			if val, exists := getIgnoreCase(data, name); exists {
				if ms, ok := int64Value(val); ok && ms > 0 {
					return serverTime + ms, true
				}
			}
		}
	}
	return jwtExpiration(token)
}

func stringField(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if s, ok := m[k].(string); ok && s != "" {
			return s
		}
	}
	return ""
}

func boolField(m map[string]any, key string) (bool, bool) {
	b, ok := m[key].(bool)
	return b, ok
}

func (c *Client) doLogin(ctx context.Context, endpoint, username, password string) (string, models.LoginInfo, int64, error) {
	if strings.TrimSpace(endpoint) == "" {
		return "", models.LoginInfo{}, 0, errors.New("请先在系统设置中配置 API 服务地址。")
	}
	if strings.TrimSpace(username) == "" {
		return "", models.LoginInfo{}, 0, errors.New("请输入登录账号。")
	}
	if password == "" {
		return "", models.LoginInfo{}, 0, errors.New("请输入登录密码。")
	}

	loginURL := endpoint + "/nslogin/login/login"
	payload, _ := json.Marshal(map[string]string{
		"username": username,
		"password": md5Hex(password),
	})
	httpCli := httpClient(20 * time.Second)
	var lastErr string

	for attempt := 0; attempt < 3; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, loginURL, bytes.NewReader(payload))
		if err != nil {
			return "", models.LoginInfo{}, 0, fmt.Errorf("构造登录请求失败：%w", err)
		}
		req.Header.Set("Accept", "application/json, text/plain, */*")
		req.Header.Set("Content-Type", "application/json")
		applyCommonHeaders(req)

		resp, err := httpCli.Do(req)
		if err != nil {
			lastErr = err.Error()
			storage.AppendLog(fmt.Sprintf("登录失败: %s", lastErr))
			continue
		}
		bodyBytes, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			lastErr = fmt.Sprintf("HTTP %d (%s)", resp.StatusCode, resp.Status)
			storage.AppendLog(fmt.Sprintf("登录请求失败 状态码: %s，详细错误: %s", resp.Status, string(bodyBytes)))
			continue
		}

		var value map[string]any
		if err := json.Unmarshal(bodyBytes, &value); err != nil {
			lastErr = fmt.Sprintf("服务返回了无法识别的登录结果：%v", err)
			continue
		}

		success, _ := boolField(value, "success")
		data, _ := value["data"].(map[string]any)
		token := ""
		var userMap map[string]any
		if data != nil {
			if t, ok := data["token"].(string); ok {
				token = strings.TrimSpace(t)
			}
			userMap, _ = data["user"].(map[string]any)
		}

		if success && token != "" && userMap != nil {
			userID := stringField(userMap, "userId", "id")
			userName := stringField(userMap, "userName", "empName")
			exp, hasExp := parseExpiration(value, token)
			c.cache.Set("token", token)
			if hasExp {
				c.cache.Set(tokenExpirationCacheKey, strconv.FormatInt(exp, 10))
			} else {
				c.cache.Remove(tokenExpirationCacheKey)
			}
			return token, models.LoginInfo{UserID: userID, UserName: userName}, exp, nil
		}

		msg := strings.TrimSpace(stringField(value, "msg"))
		if msg == "" {
			msg = "服务未返回登录令牌"
		}
		storage.AppendLog(fmt.Sprintf("登录失败: %s", msg))
		return "", models.LoginInfo{}, 0, fmt.Errorf("登录失败：%s", msg)
	}

	if lastErr == "" {
		lastErr = "未获取到登录令牌"
	}
	return "", models.LoginInfo{}, 0, fmt.Errorf("登录失败：%s", lastErr)
}

func isTokenValid(ctx context.Context, endpoint, token string) (bool, error) {
	httpCli := httpClient(15 * time.Second)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"/nsopm/roleMenu/getUserMenu?isMobile=0&isHidden=0", nil)
	if err != nil {
		return false, fmt.Errorf("登录状态校验失败：%w", err)
	}
	applyToken(req, token)

	resp, err := httpCli.Do(req)
	if err != nil {
		return false, fmt.Errorf("登录状态校验失败：%w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return false, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return false, fmt.Errorf("登录状态校验失败：HTTP %d (%s)", resp.StatusCode, resp.Status)
	}

	bodyBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return false, fmt.Errorf("登录状态校验失败：%w", err)
	}
	var value map[string]any
	if err := json.Unmarshal(bodyBytes, &value); err != nil {
		return false, errors.New("登录状态校验失败：服务返回了无法识别的数据。")
	}
	if ok, exists := boolField(value, "success"); exists && !ok {
		code, _ := int64Value(value["code"])
		if code == 401 || code == 403 {
			return false, nil
		}
		msg := stringField(value, "msg")
		if msg == "" {
			msg = "服务返回未知错误"
		}
		return false, fmt.Errorf("登录状态校验失败：%s", msg)
	}
	return true, nil
}

func dateBounds(dateStr string) (int64, int64, error) {
	t, err := time.ParseInLocation("2006-01-02", dateStr, time.Local)
	if err != nil {
		return 0, 0, errors.New("日期格式必须为 yyyy-MM-dd。")
	}
	startMs := t.UnixMilli()
	return startMs, startMs + 24*60*60*1000, nil
}

// Configure sets and validates the backend API endpoint.
func (c *Client) Configure(endpoint string) error {
	trimmed := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return errors.New("服务地址必须是有效的 HTTP 或 HTTPS 地址。")
	}
	c.mu.Lock()
	c.session.endpoint = trimmed
	c.session.token = ""
	c.mu.Unlock()
	return nil
}

// OriginURL returns the scheme://host origin of the configured API endpoint.
func (c *Client) OriginURL() string {
	c.mu.Lock()
	endpoint := c.session.endpoint
	c.mu.Unlock()
	parsed, err := url.Parse(strings.TrimSpace(endpoint))
	if err != nil {
		return ""
	}
	return originFromURL(parsed)
}

// Login clears existing auth state and signs in with username and password.
func (c *Client) Login(ctx context.Context, username, password string) (models.LoginInfo, error) {
	c.mu.Lock()
	c.session.username = username
	c.session.password = password
	c.clearAuthLocked()
	endpoint := c.session.endpoint
	c.mu.Unlock()

	token, user, _, err := c.doLogin(ctx, endpoint, username, password)
	if err != nil {
		return models.LoginInfo{}, err
	}
	c.mu.Lock()
	c.session.token = token
	c.mu.Unlock()
	return user, nil
}

// EnsureAuth verifies a cached token or performs a fresh login if expired.
func (c *Client) EnsureAuth(ctx context.Context, username, password string) (*models.LoginInfo, error) {
	c.mu.Lock()
	c.session.username = username
	c.session.password = password
	token := strings.TrimSpace(c.session.token)
	if token == "" {
		if cached, ok := c.cache.Get("token"); ok {
			token = strings.TrimSpace(cached)
		}
	}
	var expiration int64
	var hasExp bool
	if expStr, ok := c.cache.Get(tokenExpirationCacheKey); ok {
		if parsed, err := strconv.ParseInt(strings.TrimSpace(expStr), 10, 64); err == nil {
			expiration = parsed
			hasExp = true
		}
	}
	c.session.token = token
	endpoint := c.session.endpoint
	c.mu.Unlock()

	if token != "" {
		if hasExp {
			if storage.NowMillis() < expiration-60_000 {
				return nil, nil
			}
		} else {
			valid, err := isTokenValid(ctx, endpoint, token)
			if err != nil {
				return nil, err
			}
			if valid {
				return nil, nil
			}
		}
		c.mu.Lock()
		c.clearAuthLocked()
		c.mu.Unlock()
	}

	newToken, user, _, err := c.doLogin(ctx, endpoint, username, password)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	c.session.token = newToken
	c.mu.Unlock()
	return &user, nil
}

// FetchPersonList retrieves the list of examinees for a given date.
func (c *Client) FetchPersonList(ctx context.Context, date, dateType, inquiryState, doctorID string) (map[string]any, error) {
	start, end, err := dateBounds(date)
	if err != nil {
		return nil, err
	}
	dateRange := fmt.Sprintf(">=%d,<=%d", start, end)
	body := map[string]any{
		"state":              "",
		"inquiryState":       inquiryState,
		"pageNo":             1,
		"pageSize":           1000,
		"queryPropertiesStr": queryProperties,
		"orderPropertiesStr": "whenCreated desc",
		"inqById":            doctorID,
	}
	if dateType == "registration" {
		body["regDate"] = dateRange
	} else {
		body["whenInq"] = dateRange
	}
	payload, _ := json.Marshal(body)

	httpCli := httpClient(45 * time.Second)
	var lastErr string
	for attempt := 0; attempt < 10; attempt++ {
		endpoint, token, err := c.currentToken()
		if err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint+"/reg/arcManage/getPage", bytes.NewReader(payload))
		if err != nil {
			return nil, fmt.Errorf("构造人员列表请求失败：%w", err)
		}
		req.Header.Set("Content-Type", "application/json")
		applyToken(req, token)

		resp, err := httpCli.Do(req)
		if err != nil {
			lastErr = err.Error()
			continue
		}
		raw, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			if readErr != nil {
				return nil, fmt.Errorf("读取人员列表失败：%w", readErr)
			}
			var result map[string]any
			if err := json.Unmarshal(raw, &result); err != nil {
				return nil, fmt.Errorf("人员列表返回了无法识别的数据：%w", err)
			}
			return result, nil
		}
		if resp.StatusCode == http.StatusUnauthorized {
			if _, err := c.relogin(ctx); err != nil {
				return nil, err
			}
			continue
		}
		lastErr = fmt.Sprintf("HTTP %d (%s)", resp.StatusCode, resp.Status)
	}

	storage.AppendLog(fmt.Sprintf("%s 获取人员列表失败：%s", date, lastErr))
	return nil, fmt.Errorf("获取人员列表失败：%s", lastErr)
}

// FetchPerson retrieves detailed archive information for a single registration code.
func (c *Client) FetchPerson(ctx context.Context, regCode string) (map[string]any, error) {
	formBody := url.Values{"regCode": {regCode}}.Encode()
	httpCli := httpClient(45 * time.Second)
	var lastErr string

	for attempt := 0; attempt < 10; attempt++ {
		endpoint, token, err := c.currentToken()
		if err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint+"/reg/arcManage/getByRegCode", strings.NewReader(formBody))
		if err != nil {
			return nil, fmt.Errorf("构造人员详情请求失败：%w", err)
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		applyToken(req, token)

		resp, err := httpCli.Do(req)
		if err != nil {
			lastErr = err.Error()
			continue
		}
		raw, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			if readErr != nil {
				return nil, fmt.Errorf("读取人员详情失败：%w", readErr)
			}
			var result map[string]any
			if err := json.Unmarshal(raw, &result); err != nil {
				return nil, fmt.Errorf("人员详情返回了无法识别的数据：%w", err)
			}
			return result, nil
		}
		if resp.StatusCode == http.StatusUnauthorized {
			if _, err := c.relogin(ctx); err != nil {
				return nil, err
			}
			continue
		}
		lastErr = fmt.Sprintf("HTTP %d (%s)", resp.StatusCode, resp.Status)
	}

	storage.AppendLog(fmt.Sprintf("%s 获取人员详情失败：%s", regCode, lastErr))
	return nil, fmt.Errorf("获取人员详情失败：%s", lastErr)
}

// FetchPersonForCompare retrieves a person's archive for local-vs-cloud comparison.
func (c *Client) FetchPersonForCompare(ctx context.Context, regCode string) (models.CompareFetchResult, error) {
	formBody := url.Values{"regCode": {regCode}}.Encode()
	httpCli := httpClient(30 * time.Second)
	var lastErr string

	for attempt := 0; attempt < 3; attempt++ {
		endpoint, token, err := c.currentToken()
		if err != nil {
			return models.CompareFetchResult{}, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint+"/reg/arcManage/getByRegCode", strings.NewReader(formBody))
		if err != nil {
			return models.CompareFetchResult{Success: false, Error: err.Error()}, nil
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		applyToken(req, token)

		resp, err := httpCli.Do(req)
		if err != nil {
			lastErr = err.Error()
		} else {
			raw, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				var value any
				if err := json.Unmarshal(raw, &value); err != nil {
					return models.CompareFetchResult{
						Success: false,
						Error:   fmt.Sprintf("服务返回了无法识别的数据：%v", err),
					}, nil
				}
				return models.CompareFetchResult{Success: true, Data: value}, nil
			}
			if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
				if _, err := c.relogin(ctx); err != nil {
					return models.CompareFetchResult{}, err
				}
			} else {
				lastErr = fmt.Sprintf("HTTP %d (%s)", resp.StatusCode, resp.Status)
			}
		}

		if attempt < 2 {
			select {
			case <-ctx.Done():
				return models.CompareFetchResult{Success: false, Error: "已取消"}, nil
			case <-time.After(200 * time.Millisecond):
			}
		}
	}

	storage.AppendLog(fmt.Sprintf("%s 对比查询失败：%s", regCode, lastErr))
	if lastErr == "" {
		lastErr = "请求失败"
	}
	return models.CompareFetchResult{Success: false, Error: lastErr}, nil
}

// CheckSignature verifies whether a signature file exists on the server.
func (c *Client) CheckSignature(ctx context.Context, regCode, signatureFileID string) (string, error) {
	if strings.TrimSpace(signatureFileID) == "" {
		return "missing", nil
	}

	httpCli := httpClient(15 * time.Second)
	for attempt := 0; attempt < 2; attempt++ {
		endpoint, token, err := c.currentToken()
		if err != nil {
			return "", err
		}
		parsed, err := url.Parse(endpoint + "/file/file/getUrl")
		if err != nil {
			return "", fmt.Errorf("签名文件地址无效：%w", err)
		}
		q := parsed.Query()
		q.Set("id", signatureFileID)
		q.Set("config", "{}")
		parsed.RawQuery = q.Encode()

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
		if err != nil {
			return "failed", nil
		}
		applyToken(req, token)

		resp, err := httpCli.Do(req)
		if err != nil {
			storage.AppendLog(fmt.Sprintf("%s 签名文件核验失败：%v", regCode, err))
			if attempt == 0 {
				time.Sleep(150 * time.Millisecond)
				continue
			}
			return "failed", nil
		}
		raw, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			if _, err := c.relogin(ctx); err != nil {
				return "", err
			}
			continue
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			storage.AppendLog(fmt.Sprintf("%s 签名文件核验失败：HTTP %d", regCode, resp.StatusCode))
			return "failed", nil
		}

		var value map[string]any
		if err := json.Unmarshal(raw, &value); err != nil {
			storage.AppendLog(fmt.Sprintf("%s 签名文件核验失败：%v", regCode, err))
			return "failed", nil
		}
		code, _ := int64Value(value["code"])
		if code == 401 || code == 403 {
			if _, err := c.relogin(ctx); err != nil {
				return "", err
			}
			continue
		}
		success, _ := boolField(value, "success")
		msg := strings.TrimSpace(stringField(value, "msg"))
		if !success && code == 998 && msg == "此文件不存在" {
			return "missing_file", nil
		}
		if success && strings.TrimSpace(stringField(value, "data")) != "" {
			return "valid", nil
		}
		storage.AppendLog(fmt.Sprintf("%s 签名文件接口未返回有效的文件地址", regCode))
		return "failed", nil
	}

	return "failed", nil
}

// FetchFlowCardRecords fetches recent external flow card import records.
func (c *Client) FetchFlowCardRecords(ctx context.Context, pageSize int) (map[string]any, error) {
	endpoint, token, err := c.currentToken()
	if err != nil {
		return nil, err
	}
	if pageSize <= 0 {
		pageSize = 10
	}
	payload, _ := json.Marshal(map[string]any{
		"pageNo":             1,
		"pageSize":           pageSize,
		"orderPropertiesStr": "whenCreated desc",
		"queryPropertiesStr": "importFileName,createdByName,whenCreated,importlog,id",
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint+"/reg/outsideImportRecord/getPage", bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("获取流转卡导入记录失败：%w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	applyToken(req, token)

	resp, err := httpClient(30 * time.Second).Do(req)
	if err != nil {
		return nil, fmt.Errorf("获取流转卡导入记录失败：%w", err)
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		c.mu.Lock()
		c.clearAuthLocked()
		c.mu.Unlock()
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("获取流转卡导入记录失败：HTTP %d (%s)", resp.StatusCode, resp.Status)
	}
	var value map[string]any
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, errors.New("获取流转卡导入记录失败：服务返回了无法识别的数据。")
	}
	if ok, _ := boolField(value, "success"); !ok {
		msg := stringField(value, "msg")
		if msg == "" {
			msg = "服务未返回错误原因"
		}
		return nil, fmt.Errorf("获取流转卡导入记录失败：%s", msg)
	}
	return value, nil
}

type uploadProgressReader struct {
	r           io.Reader
	sent        int64
	total       int64
	cancel      *atomic.Bool
	onProgress  func(int)
	lastPercent int
	lastEmit    time.Time
}

func (u *uploadProgressReader) Read(p []byte) (int, error) {
	if u.cancel.Load() {
		return 0, errors.New("已取消")
	}
	n, err := u.r.Read(p)
	if n > 0 {
		u.sent += int64(n)
		if u.sent > u.total {
			u.sent = u.total
		}
		percent := 100
		if u.total > 0 {
			percent = int(u.sent * 100 / u.total)
		}
		if percent != u.lastPercent || (percent == 100 && time.Since(u.lastEmit) > 100*time.Millisecond) {
			u.lastPercent = percent
			u.lastEmit = time.Now()
			if u.onProgress != nil {
				u.onProgress(percent)
			}
		}
	}
	return n, err
}

// ImportFlowCard streams a flow card JSON file to the server with progress and cancellation.
func (c *Client) ImportFlowCard(ctx context.Context, path string, onProgress func(int)) (string, error) {
	endpoint, token, err := c.currentToken()
	if err != nil {
		return "", err
	}
	info, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("读取文件信息失败：%w", err)
	}
	if info.Size() == 0 {
		return "", errors.New("所选文件为空。请选择有效的流转卡 JSON 文件。")
	}
	name := filepath.Base(path)
	if name == "" || name == "." {
		name = "flow-card.json"
	}

	c.uploadCancel.Store(false)
	file, err := os.Open(path)
	if err != nil {
		return "", fmt.Errorf("打开文件失败：%w", err)
	}
	defer file.Close()

	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)
	contentType := mw.FormDataContentType()

	go func() {
		h := make(textproto.MIMEHeader)
		h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename="%s"`, escapeQuotes(name)))
		h.Set("Content-Type", "application/json")
		part, err := mw.CreatePart(h)
		if err != nil {
			_ = pw.CloseWithError(err)
			return
		}
		reader := &uploadProgressReader{
			r:           file,
			total:       info.Size(),
			cancel:      &c.uploadCancel,
			onProgress:  onProgress,
			lastPercent: -1,
			lastEmit:    time.Now(),
		}
		if _, err := io.Copy(part, reader); err != nil {
			_ = pw.CloseWithError(err)
			return
		}
		if err := mw.Close(); err != nil {
			_ = pw.CloseWithError(err)
			return
		}
		_ = pw.Close()
	}()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint+"/reg/externalReg/importJson", pr)
	if err != nil {
		_ = pr.Close()
		return "", fmt.Errorf("构造上传请求失败：%w", err)
	}
	req.Header.Set("Content-Type", contentType)
	applyToken(req, token)

	resp, err := httpClient(15 * time.Minute).Do(req)
	if err != nil {
		if c.uploadCancel.Load() {
			return "", errors.New("已取消")
		}
		return "", fmt.Errorf("流转卡数据导入失败：%w", err)
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		c.mu.Lock()
		c.clearAuthLocked()
		c.mu.Unlock()
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("流转卡数据导入失败：HTTP %d (%s)", resp.StatusCode, resp.Status)
	}

	var value map[string]any
	if err := json.Unmarshal(raw, &value); err != nil {
		return "", errors.New("流转卡数据导入失败：服务返回了无法识别的数据。")
	}
	if ok, _ := boolField(value, "success"); !ok {
		msg := stringField(value, "msg")
		if msg == "" {
			msg = "服务未返回错误原因"
		}
		return "", fmt.Errorf("流转卡数据导入失败：%s", msg)
	}
	if msg := strings.TrimSpace(stringField(value, "msg")); msg != "" {
		return msg, nil
	}
	if data := strings.TrimSpace(stringField(value, "data")); data != "" {
		return data, nil
	}
	return "文件已提交，服务端正在处理。", nil
}

// CancelFlowCardImport cancels an in-progress flow card upload.
func (c *Client) CancelFlowCardImport() {
	c.uploadCancel.Store(true)
}

func escapeQuotes(s string) string {
	return strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s)
}
