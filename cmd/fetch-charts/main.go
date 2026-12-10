package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"sync"
	"time"
)

type ChartTarget struct {
	Code    string
	Label   string
	URL     string
	OutFile string
}

type AppleChartPayload struct {
	Feed struct {
		Results []json.RawMessage `json:"results"`
	} `json:"feed"`
}

var targets = []ChartTarget{
	{
		Code:    "kr",
		Label:   "한국 (KR)",
		URL:     "https://rss.applemarketingtools.com/api/v2/kr/music/most-played/100/songs.json",
		OutFile: "kr-chart.json",
	},
	{
		Code:    "us",
		Label:   "미국 (US)",
		URL:     "https://rss.applemarketingtools.com/api/v2/us/music/most-played/100/songs.json",
		OutFile: "us-chart.json",
	},
	{
		Code:    "jp",
		Label:   "일본 (JP)",
		URL:     "https://rss.applemarketingtools.com/api/v2/jp/music/most-played/100/songs.json",
		OutFile: "jp-chart.json",
	},
}

func fetchWithRetry(client *http.Client, target ChartTarget, maxRetries int) ([]byte, error) {
	var lastErr error

	for attempt := 1; attempt <= maxRetries; attempt++ {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.URL, nil)
		if err != nil {
			cancel()
			return nil, err
		}
		req.Header.Set("User-Agent", "Music-Log-Go-Fetcher/1.0")
		req.Header.Set("Accept", "application/json")

		resp, err := client.Do(req)
		if err != nil {
			cancel()
			lastErr = fmt.Errorf("네트워크 오류: %w", err)
		} else {
			body, readErr := io.ReadAll(resp.Body)
			resp.Body.Close()
			cancel()

			if readErr != nil {
				lastErr = fmt.Errorf("응답 읽기 오류: %w", readErr)
			} else if resp.StatusCode != http.StatusOK {
				lastErr = fmt.Errorf("HTTP 상태 오류: %d", resp.StatusCode)
			} else if !json.Valid(body) {
				lastErr = fmt.Errorf("유효하지 않은 JSON 응답")
			} else {
				var parsed AppleChartPayload
				if unmarshalErr := json.Unmarshal(body, &parsed); unmarshalErr != nil || len(parsed.Feed.Results) == 0 {
					lastErr = fmt.Errorf("차트 결과(feed.results)가 비어 있음")
				} else {
					return body, nil
				}
			}
		}

		if attempt < maxRetries {
			backoff := time.Duration(attempt*2) * time.Second
			fmt.Printf("  [%s] %d차 시도 실패 (%v) -> %v 후 재시도...\n", target.Label, attempt, lastErr, backoff)
			time.Sleep(backoff)
		}
	}

	return nil, lastErr
}

func writeAtomic(path string, data []byte) error {
	tmpPath := path + ".tmp"
	if err := os.WriteFile(tmpPath, data, 0644); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

func main() {
	startAll := time.Now()
	fmt.Println("=== 🚀 Go 병렬 Apple Music TOP 100 차트 수집 시작 ===")

	client := &http.Client{
		Transport: &http.Transport{
			MaxIdleConns:        10,
			IdleConnTimeout:     30 * time.Second,
			TLSHandshakeTimeout: 10 * time.Second,
		},
	}

	var wg sync.WaitGroup
	var mu sync.Mutex
	successCount := 0

	for _, t := range targets {
		wg.Add(1)
		go func(target ChartTarget) {
			defer wg.Done()
			tStart := time.Now()

			data, err := fetchWithRetry(client, target, 3)
			if err != nil {
				fmt.Printf("❌ [%s] 수집 실패 (%v) - 기존 %s 유지\n", target.Label, err, target.OutFile)
				return
			}

			if err := writeAtomic(target.OutFile, data); err != nil {
				fmt.Printf("❌ [%s] 파일 저장 실패 (%v)\n", target.Label, err)
				return
			}

			mu.Lock()
			successCount++
			mu.Unlock()
			fmt.Printf("✅ [%s] %s 갱신 완료 (%.2f초, %d bytes)\n",
				target.Label, target.OutFile, time.Since(tStart).Seconds(), len(data))
		}(t)
	}

	wg.Wait()
	fmt.Printf("=== 완료: %d/%d개국 성공 (총 %.2f초 소요) ===\n",
		successCount, len(targets), time.Since(startAll).Seconds())
}
