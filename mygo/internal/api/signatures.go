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
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"zhky/internal/models"
	"zhky/internal/storage"
)

const (
	repairStatusRepaired         = "repaired"
	repairStatusAlreadyAvailable = "alreadyAvailable"
	repairStatusFailed           = "failed"
)

var (
	pngHeader = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	pngIHDR   = []byte("IHDR")
	pngIEND   = []byte{0x00, 0x00, 0x00, 0x00, 'I', 'E', 'N', 'D', 0xae, 'B', 0x60, 0x82}
)

type signatureService struct {
	http     *http.Client
	endpoint string
	token    string
}

type sourceEntry struct {
	duplicate bool
	value     map[string]any
}

// RepairMissingSignatures repairs missing cloud signature files from an exported consultation JSON.
func (c *Client) RepairMissingSignatures(
	ctx context.Context,
	path string,
	regCodes []string,
	onProgress func(models.SignatureRepairProgress),
) ([]models.SignatureRepairResult, error) {
	if !c.signatureRepairMu.TryLock() {
		return nil, errors.New("已有签名补传任务正在运行。")
	}
	defer c.signatureRepairMu.Unlock()

	c.signatureRepairCancel.Store(false)

	seen := make(map[string]struct{}, len(regCodes))
	uniqueCodes := make([]string, 0, len(regCodes))
	for _, code := range regCodes {
		if strings.TrimSpace(code) == "" {
			continue
		}
		if _, exists := seen[code]; exists {
			continue
		}
		seen[code] = struct{}{}
		uniqueCodes = append(uniqueCodes, code)
	}

	total := len(uniqueCodes)
	if onProgress != nil {
		onProgress(models.SignatureRepairProgress{Completed: 0, Total: total})
	}

	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, errors.New("无法读取选中的问诊 JSON 文件。")
	}
	content := strings.TrimPrefix(string(raw), "\uFEFF")
	var entries []map[string]any
	if err := json.Unmarshal([]byte(content), &entries); err != nil {
		return nil, errors.New("文件格式无效，请选择站外系统导出的问诊 JSON。")
	}

	sources := make(map[string]*sourceEntry, len(entries))
	for _, entry := range entries {
		regManage, _ := entry["regManage"].(map[string]any)
		if regManage == nil {
			continue
		}
		code, _ := regManage["regCode"].(string)
		if code == "" {
			continue
		}
		if existing, ok := sources[code]; ok {
			existing.duplicate = true
			existing.value = nil
		} else {
			sources[code] = &sourceEntry{value: entry}
		}
	}

	endpoint, token, err := c.currentToken()
	if err != nil {
		return nil, err
	}

	svc := &signatureService{
		http: &http.Client{
			Timeout: 25 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		endpoint: endpoint,
		token:    token,
	}

	results := make([]models.SignatureRepairResult, 0, total)
	for _, code := range uniqueCodes {
		if c.signatureRepairCancel.Load() || ctx.Err() != nil {
			break
		}
		status, canceled, repairErr := svc.repair(ctx, code, sources[code], &c.signatureRepairCancel)
		if canceled {
			break
		}
		var item models.SignatureRepairResult
		if repairErr != nil {
			storage.AppendLog(fmt.Sprintf("%s 签名补传未完成：%v", code, repairErr))
			item = models.SignatureRepairResult{
				RegCode: code,
				Status:  repairStatusFailed,
				Message: repairErr.Error(),
			}
		} else {
			item = models.SignatureRepairResult{
				RegCode: code,
				Status:  status,
			}
		}
		results = append(results, item)
		if onProgress != nil {
			onProgress(models.SignatureRepairProgress{Completed: len(results), Total: total})
		}
	}

	return results, nil
}

// CancelSignatureRepair requests cancellation of an active signature repair task.
func (c *Client) CancelSignatureRepair() {
	c.signatureRepairCancel.Store(true)
}

func extractSourcePNG(src *sourceEntry, currentID string) ([]byte, error) {
	if src == nil {
		return nil, errors.New("问诊 JSON 中没有该体检编号")
	}
	if src.duplicate || src.value == nil {
		return nil, errors.New("问诊 JSON 中该体检编号重复")
	}
	arcMain, _ := src.value["arcMainManage"].(map[string]any)
	localID, _ := arcMain["signatureFileId"].(string)
	if localID != currentID {
		return nil, errors.New("本地签名文件编号与云端档案不一致，请核对问诊导出文件")
	}
	files, _ := src.value["fileBytesMap"].(map[string]any)
	encoded, _ := files[currentID].(string)
	if encoded == "" {
		return nil, errors.New("问诊 JSON 中缺少对应的签名图片")
	}
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(encoded))
	if err != nil {
		return nil, errors.New("问诊 JSON 中的签名图片编码无效")
	}
	if len(data) < 45 ||
		!bytes.HasPrefix(data, pngHeader) ||
		!bytes.Equal(data[12:16], pngIHDR) ||
		!bytes.HasSuffix(data, pngIEND) {
		return nil, errors.New("问诊 JSON 中的签名图片不是完整的 PNG 文件")
	}
	return data, nil
}

func nonEmptyField(m map[string]any, name string) (string, bool) {
	if m == nil {
		return "", false
	}
	s, ok := m[name].(string)
	if !ok || strings.TrimSpace(s) == "" {
		return "", false
	}
	return s, true
}

func isSuccess(m map[string]any) bool {
	ok, _ := m["success"].(bool)
	return ok
}

func (s *signatureService) repair(ctx context.Context, regCode string, src *sourceEntry, cancel *atomic.Bool) (string, bool, error) {
	archive, err := s.archive(ctx, regCode)
	if err != nil {
		return "", false, err
	}
	oldID, ok := nonEmptyField(archive, "signatureFileId")
	if !ok {
		return "", false, errors.New("云端档案未填写签名文件编号")
	}
	available, err := s.fileAvailable(ctx, oldID)
	if err != nil {
		return "", false, err
	}
	if available {
		return repairStatusAlreadyAvailable, false, nil
	}
	pngBytes, err := extractSourcePNG(src, oldID)
	if err != nil {
		return "", false, err
	}
	archiveID, ok := nonEmptyField(archive, "id")
	if !ok {
		return "", false, errors.New("云端档案缺少内部编号")
	}
	orgID, ok := nonEmptyField(archive, "orgId")
	if !ok {
		return "", false, errors.New("云端档案缺少组织编号")
	}
	deptID, ok := nonEmptyField(archive, "deptId")
	if !ok {
		return "", false, errors.New("云端档案缺少科室编号")
	}
	topOrgIDVal, ok := nonEmptyField(archive, "topOrgId")
	if !ok {
		return "", false, errors.New("云端档案缺少顶级组织编号")
	}
	if cancel.Load() {
		return "", true, nil
	}

	// Once an upload starts, finish verifying and linking this record before stopping.
	fileID, err := s.upload(ctx, pngBytes)
	if err != nil {
		return "", false, err
	}
	available, err = s.fileAvailable(ctx, fileID)
	if err != nil {
		return "", false, err
	}
	if !available {
		return "", false, errors.New("上传完成后云端仍找不到新签名文件，未更新档案")
	}

	current, err := s.archive(ctx, regCode)
	if err != nil {
		return "", false, err
	}
	curArchiveID, _ := nonEmptyField(current, "id")
	curSigID, _ := nonEmptyField(current, "signatureFileId")
	if curArchiveID != archiveID {
		return "", false, errors.New("云端档案已变化，请重新质检后再补传")
	}
	if curSigID == fileID {
		return repairStatusRepaired, false, nil
	}
	if curSigID != oldID {
		return "", false, errors.New("云端签名引用已变化，请重新质检后再补传")
	}
	available, err = s.fileAvailable(ctx, oldID)
	if err != nil {
		return "", false, err
	}
	if available {
		return repairStatusAlreadyAvailable, false, nil
	}

	savePayload, _ := json.Marshal(map[string]any{
		"id":              archiveID,
		"signatureFileId": fileID,
		"orgId":           orgID,
		"deptId":          deptID,
		"topOrgId":        topOrgIDVal,
		"objectState":     "2",
	})
	saveReq, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint+"/npearc/arcMain/saveSelective", bytes.NewReader(savePayload))
	if err != nil {
		return "", false, errors.New("关联签名档案失败，请检查网络后重试")
	}
	saveReq.Header.Set("Content-Type", "application/json")
	_, saveErr := s.request("关联签名档案", saveReq)

	// A failed response can still mean the archive update reached the server.
	if updated, err := s.archive(ctx, regCode); err == nil {
		updID, _ := nonEmptyField(updated, "id")
		updSigID, _ := nonEmptyField(updated, "signatureFileId")
		if updID == archiveID && updSigID == fileID {
			return repairStatusRepaired, false, nil
		}
	}
	if saveErr != nil {
		return "", false, saveErr
	}
	return "", false, errors.New("未能确认档案已关联新签名，请重新质检后核对")
}

func (s *signatureService) archive(ctx context.Context, regCode string) (map[string]any, error) {
	form := url.Values{"regCode": {regCode}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint+"/reg/arcManage/getByRegCode", strings.NewReader(form))
	if err != nil {
		return nil, errors.New("读取云端档案失败，请检查网络后重试")
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	body, err := s.request("读取云端档案", req)
	if err != nil {
		return nil, err
	}
	data, _ := body["data"].(map[string]any)
	if data == nil {
		return nil, errors.New("未找到云端档案")
	}
	gotCode, _ := nonEmptyField(data, "regCode")
	if !isSuccess(body) || gotCode != regCode {
		return nil, errors.New("云端未返回该体检编号的有效档案")
	}
	arcMain, _ := data["arcMainManage"].(map[string]any)
	if arcMain == nil {
		return nil, errors.New("云端缺少档案主信息")
	}
	return arcMain, nil
}

func (s *signatureService) fileAvailable(ctx context.Context, id string) (bool, error) {
	parsed, err := url.Parse(s.endpoint + "/file/file/getUrl")
	if err != nil {
		return false, errors.New("核验签名文件失败，请检查网络后重试")
	}
	q := parsed.Query()
	q.Set("id", id)
	q.Set("config", "{}")
	parsed.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return false, errors.New("核验签名文件失败，请检查网络后重试")
	}
	body, err := s.request("核验签名文件", req)
	if err != nil {
		return false, err
	}
	if isSuccess(body) {
		if _, ok := nonEmptyField(body, "data"); ok {
			return true, nil
		}
	}
	okVal, hasSuccess := boolField(body, "success")
	code, _ := int64Value(body["code"])
	msg := strings.TrimSpace(stringField(body, "msg"))
	if hasSuccess && !okVal && code == 998 && msg == "此文件不存在" {
		return false, nil
	}
	return false, errors.New("签名文件状态无法确认，请稍后重试")
}

func encodeUploadPathName(raw string) string {
	var b strings.Builder
	for i := 0; i < len(raw); i++ {
		ch := raw[i]
		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') ||
			strings.IndexByte("-_.!~*'()", ch) >= 0 {
			b.WriteByte(ch)
		} else {
			fmt.Fprintf(&b, "%%%02X", ch)
		}
	}
	return b.String()
}

func (s *signatureService) upload(ctx context.Context, pngBytes []byte) (string, error) {
	sum := md5.Sum(pngBytes)
	md := hex.EncodeToString(sum[:])
	name := md + ".png"

	initURL, err := url.Parse(s.endpoint + "/file/fileManage/getPath")
	if err != nil {
		return "", errors.New("服务地址无效")
	}
	q := initURL.Query()
	q.Set("fileName", name)
	q.Set("originalName", name)
	q.Set("uploadType", "minio")
	q.Set("fileType", "image")
	q.Set("partCount", "1")
	q.Set("fileSize", strconv.Itoa(len(pngBytes)))
	q.Set("contentType", "application/octet-stream")
	q.Set("md", md)
	initURL.RawQuery = q.Encode()

	initReq, err := http.NewRequestWithContext(ctx, http.MethodGet, initURL.String(), nil)
	if err != nil {
		return "", errors.New("申请签名上传地址失败，请检查网络后重试")
	}
	initBody, err := s.request("申请签名上传地址", initReq)
	if err != nil {
		return "", err
	}
	uploadData, _ := initBody["data"].(map[string]any)
	if !isSuccess(initBody) || uploadData == nil {
		return "", errors.New("服务未返回签名上传任务")
	}
	uploadID, ok := nonEmptyField(uploadData, "uploadId")
	if !ok {
		return "", errors.New("服务未返回上传任务编号")
	}
	uploadName, ok := nonEmptyField(uploadData, "uploadPathName")
	if !ok {
		return "", errors.New("服务未返回文件上传路径")
	}
	fileManage, _ := uploadData["fileManage"].(map[string]any)
	id, ok := nonEmptyField(fileManage, "id")
	if !ok {
		return "", errors.New("服务未返回文件编号")
	}
	uploadURLs, _ := uploadData["uploadUrl"].([]any)
	if len(uploadURLs) == 0 {
		return "", errors.New("服务未返回图片上传地址")
	}
	uploadPath, _ := uploadURLs[0].(string)
	if uploadPath == "" {
		return "", errors.New("服务未返回图片上传地址")
	}

	endpointURL, err := url.Parse(s.endpoint)
	if err != nil {
		return "", errors.New("服务地址无效")
	}
	rootURL := &url.URL{Scheme: endpointURL.Scheme, Host: endpointURL.Host, Path: "/"}
	targetURL, err := rootURL.Parse(uploadPath)
	if err != nil {
		return "", errors.New("服务返回的图片上传地址无效")
	}
	sameOrigin := targetURL.Scheme == endpointURL.Scheme && targetURL.Host == endpointURL.Host
	if !sameOrigin && (targetURL.Scheme != "https" || !targetURL.Query().Has("X-Amz-Signature")) {
		return "", errors.New("服务返回的图片上传地址未通过校验")
	}

	putReq, err := http.NewRequestWithContext(ctx, http.MethodPut, targetURL.String(), bytes.NewReader(pngBytes))
	if err != nil {
		return "", errors.New("传输签名图片失败，请重试")
	}
	putReq.Header.Set("Content-Type", "application/octet-stream")
	if sameOrigin {
		applyToken(putReq, s.token)
	}
	putResp, err := s.http.Do(putReq)
	if err != nil {
		return "", errors.New("传输签名图片失败，请重试")
	}
	putResp.Body.Close()
	if putResp.StatusCode < 200 || putResp.StatusCode >= 300 {
		return "", fmt.Errorf("传输签名图片失败（HTTP %d）", putResp.StatusCode)
	}

	encodedName := encodeUploadPathName(uploadName)
	combineURL, err := url.Parse(s.endpoint + "/file/fileManage/combine")
	if err != nil {
		return "", errors.New("完成签名上传失败，请检查网络后重试")
	}
	cq := combineURL.Query()
	cq.Set("uploadId", uploadID)
	cq.Set("fileType", "image")
	cq.Set("partCount", "1")
	cq.Set("uploadPathName", encodedName)
	cq.Set("id", id)
	combineURL.RawQuery = cq.Encode()

	combineReq, err := http.NewRequestWithContext(ctx, http.MethodGet, combineURL.String(), nil)
	if err != nil {
		return "", errors.New("完成签名上传失败，请检查网络后重试")
	}
	completeBody, err := s.request("完成签名上传", combineReq)
	if err != nil {
		return "", err
	}
	fileID, ok := nonEmptyField(completeBody, "data")
	if !isSuccess(completeBody) || !ok {
		return "", errors.New("服务未确认签名上传完成")
	}

	if postFlag, _ := boolField(uploadData, "postHandleFlag"); postFlag {
		form := url.Values{"id": {id}, "overwrite": {"1"}}.Encode()
		postReq, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint+"/file/fileManage/postHandle", strings.NewReader(form))
		if err != nil {
			return "", errors.New("处理签名文件失败，请检查网络后重试")
		}
		postReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		postBody, err := s.request("处理签名文件", postReq)
		if err != nil {
			return "", err
		}
		if !isSuccess(postBody) {
			return "", errors.New("服务未确认签名文件处理完成")
		}
	}

	return fileID, nil
}

func (s *signatureService) request(stage string, req *http.Request) (map[string]any, error) {
	applyToken(req, s.token)
	resp, err := s.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%s失败，请检查网络后重试", stage)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("%s失败（HTTP %d）", stage, resp.StatusCode)
	}
	var value map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&value); err != nil {
		return nil, fmt.Errorf("%s失败，服务返回格式无效", stage)
	}
	return value, nil
}
