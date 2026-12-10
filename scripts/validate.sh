#!/usr/bin/env bash
set -euo pipefail

echo "=========================================="
echo " Music-log JSON Integrity Validator"
echo "=========================================="

# jq 우선 사용, 없으면 python3 폴백
if command -v jq >/dev/null 2>&1; then
  VALIDATOR="jq"
else
  VALIDATOR="python3"
fi

echo "Validator engine: $VALIDATOR"
echo ""

TOTAL=0
FAILED=0
WARNED=0

# 핵심 JSON 파일 목록 (비어 있으면 안 되는 주요 데이터)
CORE_FILES=(
  "kr-chart.json"
  "chart-stats.json"
  "insights.json"
  "recap-archive.json"
  "users.json"
  "ytm-playlists.json"
  "manifest.json"
)

validate_file() {
  local file="$1"
  TOTAL=$((TOTAL + 1))

  if [ ! -s "$file" ]; then
    echo "[FAIL] $file (파일이 비어 있음)"
    FAILED=$((FAILED + 1))
    return
  fi

  if [ "$VALIDATOR" = "jq" ]; then
    if jq empty "$file" >/dev/null 2>&1; then
      local size
      size=$(wc -c < "$file")
      echo "[OK]   $file (${size} bytes)"
    else
      echo "[FAIL] $file (JSON 문법 오류)"
      FAILED=$((FAILED + 1))
    fi
  else
    if python3 -m json.tool "$file" >/dev/null 2>&1; then
      local size
      size=$(wc -c < "$file")
      echo "[OK]   $file (${size} bytes)"
    else
      echo "[FAIL] $file (JSON 문법 오류)"
      FAILED=$((FAILED + 1))
    fi
  fi
}

# 레포지토리 내 모든 .json 파일 검사 (.git 제외)
while IFS= read -r -d '' json_file; do
  validate_file "$json_file"
done < <(find . -path './.git' -prune -o -name '*.json' -type f -print0 | sort -z)

echo ""
echo "--- 핵심 파일 존재 여부 확인 ---"
for core in "${CORE_FILES[@]}"; do
  if [ ! -f "$core" ]; then
    echo "[WARN] 핵심 파일 누락: $core"
    WARNED=$((WARNED + 1))
  fi
done

echo ""
echo "=========================================="
echo " 검사 완료: 총 ${TOTAL}개 | 실패 ${FAILED}개 | 경고 ${WARNED}개"
echo "=========================================="

if [ "$FAILED" -gt 0 ]; then
  echo "❌ 깨진 JSON 파일이 발견되었습니다."
  exit 1
fi

echo "✅ 모든 JSON 파일이 정상입니다."
exit 0
