import json
import os
import random
import re
import time
import requests
from ytmusicapi import YTMusic

MELON_FILE = "melon-yearly.json"
CACHE_FILE = "ytm-cache.json"
OUT_FILE = "melon-playlists.json"

# ==============================================================================
# ▼▼▼ [연도 & 곡 수 설정] 여기서 기본 연도 범위를 바로 바꿀 수 있습니다 ▼▼▼
# (GitHub Actions 실행 화면에서 직접 입력하면 그 값이 우선 적용됩니다)
# ==============================================================================
START_YEAR = int(os.environ.get("START_YEAR", "1964"))   # ◀ 시작 연도 (예: 2020 또는 1964)
END_YEAR   = int(os.environ.get("END_YEAR",   "2025"))   # ◀ 끝 연도   (예: 2025)
MAX_TRACKS = int(os.environ.get("MAX_TRACKS", "100"))    # ◀ 연도당 최대 곡 수 (기본 100)
# ==============================================================================
# ▲▲▲ [연도 & 곡 수 설정 끝] ▲▲▲
# ==============================================================================

MELON_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
    "Referer": "https://www.melon.com/chart/age/index.htm",
}


def load_json(path, default):
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return default


def save_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def clean_html_text(text):
    text = re.sub(r"<[^>]+>", " ", text)
    text = (
        text.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", '"')
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .replace("\xa0", " ")
    )
    return re.sub(r"\s+", " ", text).strip()


def extract_playlist_id(url_or_id):
    if not url_or_id:
        return None
    m = re.search(r"[?&]list=([^&]+)", url_or_id)
    return m.group(1) if m else url_or_id


def fetch_melon_year_fallback(year, max_tracks=100):
    """melon-yearly.json에 해당 연도가 없을 때만 시도하는 보조 수집기 (bs4 미사용)"""
    decade = (year // 10) * 10
    url = (
        "https://www.melon.com/chart/age/list.htm"
        f"?idx=1&chartType=YE&chartGenre=KPOP&chartDate={year}&moved=Y"
    )
    try:
        resp = requests.get(url, headers=MELON_HEADERS, timeout=15)
        if resp.status_code != 200:
            print(f"  [멜론 보조수집 HTTP {resp.status_code}] {year}년 (PC에서 melon-yearly.json 갱신 필요)")
            return []
        html = resp.text
    except Exception as e:
        print(f"  [멜론 보조수집 오류] {year}년: {e}")
        return []

    tracks = []
    # 멜론 시대별 차트 행(tr) 단위 파싱 (bs4 없이 정규식 처리)
    for row_m in re.finditer(r"<tr[^>]*class=\"[^\"]*lst(?:50|100)[^\"]*\"[^>]*>(.*?)</tr>", html, re.S):
        row_html = row_m.group(1)
        title_m = re.search(r"class=\"ellipsis rank01\"[^>]*>(.*?)</div>", row_html, re.S)
        artist_m = re.search(r"class=\"ellipsis rank02\"[^>]*>(.*?)</div>", row_html, re.S)
        if not title_m or not artist_m:
            continue
        title = clean_html_text(title_m.group(1))
        # rank02 안에는 checkEllipsis 중복 span이 있어 앞쪽 a 태그들만 추출
        artist_links = re.findall(r"<a[^>]*>(.*?)</a>", artist_m.group(1), re.S)
        if artist_links:
            seen_a = []
            for a in artist_links:
                a_clean = clean_html_text(a)
                if a_clean and a_clean not in seen_a:
                    seen_a.append(a_clean)
            artist = ", ".join(seen_a)
        else:
            artist = clean_html_text(artist_m.group(1))
        if not title or not artist:
            continue
        tracks.append({"rank": len(tracks) + 1, "track": title, "artist": artist})
        if len(tracks) >= max_tracks:
            break

    if not tracks:
        print(f"  [멜론 보조수집 0곡] {year}년 (차단 또는 구조 변경 - PC에서 melon-yearly.json 갱신 권장)")
    return tracks


def search_video_id(ytm, cache, artist, track):
    key = f"{artist.strip().lower()}|||{track.strip().lower()}"
    if key in cache:
        return cache[key] or None

    query = f"{artist} {track}".strip()
    vid = None
    try:
        results = ytm.search(query, filter="songs", limit=3)
        if results:
            vid = results[0].get("videoId")
        if not vid:
            results = ytm.search(query, filter="videos", limit=2)
            if results:
                vid = results[0].get("videoId")
    except Exception as e:
        print(f"  [검색 오류] {query}: {e}")
        time.sleep(3)
        return None

    cache[key] = vid or ""
    # 차단 방지 랜덤 대기 (캐시 미스일 때만)
    time.sleep(random.uniform(0.8, 1.6))
    return vid


def upgrade_existing_playlist(ytm, pid, title, desc, video_ids, year):
    """기존 재생목록에 부족한 곡을 추가하고 제목/설명을 최신 TOP N으로 갱신"""
    existing_vids = set()
    try:
        pl_detail = ytm.get_playlist(pid, limit=300)
        for item in pl_detail.get("tracks") or []:
            v = item.get("videoId")
            if v:
                existing_vids.add(v)
    except Exception as e:
        print(f"  [기존 곡 조회 오류] {year}년 ({pid}): {e}")

    new_vids = [v for v in video_ids if v not in existing_vids]
    added_count = 0
    for i in range(0, len(new_vids), 50):
        chunk = new_vids[i : i + 50]
        try:
            ytm.add_playlist_items(pid, chunk, duplicates=False)
            added_count += len(chunk)
            time.sleep(random.uniform(1.5, 2.5))
        except Exception as e:
            print(f"  [추가 오류] {year}년 ({i+1}~{i+len(chunk)}): {e}")
            time.sleep(4)

    try:
        ytm.edit_playlist(pid, title=title, description=desc)
    except Exception as e:
        print(f"  [제목 수정 오류] {year}년 ({pid}): {e}")

    return added_count


def main():
    melon_data = load_json(MELON_FILE, {"source": "Melon Yearly Chart", "years": {}})
    years_map = melon_data.setdefault("years", {})
    if not years_map:
        print(f"[안내] {MELON_FILE} 파일이 없거나 비어 있어 보조 수집을 시도합니다.")

    ytm = YTMusic("browser.json")
    cache = load_json(CACHE_FILE, {})
    playlists_out = load_json(OUT_FILE, {})

    # 기존 보관함 재생목록 조회 (중복 생성 방지 및 자동 업그레이드 확인용)
    existing_by_title = {}
    existing_by_id = {}
    try:
        for pl in ytm.get_library_playlists(limit=400):
            title = pl.get("title")
            pid = pl.get("playlistId")
            if title and pid:
                existing_by_title[title] = pid
                existing_by_id[pid] = title
    except Exception as e:
        print(f"[경고] 기존 재생목록 조회 실패: {e}")

    # 요청 범위 내 연도 목록 (melon-yearly.json에 있는 연도 + 요청 범위 전체 최신순)
    target_years = [str(y) for y in range(END_YEAR, START_YEAR - 1, -1)]
    print(f"=== 멜론 연간 플레이리스트 생성 시작 ({START_YEAR}~{END_YEAR}, TOP {MAX_TRACKS}, 총 {len(target_years)}개 연도) ===")

    for idx, year in enumerate(target_years, start=1):
        y_int = int(year)
        tracks = years_map.get(year) or []
        prev_track_count = len(tracks)
        tracks_upgraded = False

        # melon-yearly.json에 해당 연도가 없거나 부족하면 보조 수집 시도
        if len(tracks) < MAX_TRACKS:
            if not tracks:
                print(f"[{idx}/{len(target_years)}] {year}년 멜론 데이터 없음 -> 보조 수집 시도 중...")
                fetched = fetch_melon_year_fallback(y_int, max_tracks=MAX_TRACKS)
                if fetched and len(fetched) > prev_track_count:
                    years_map[year] = fetched
                    tracks = fetched
                    tracks_upgraded = True
                    save_json(MELON_FILE, melon_data)
                    print(f"  -> 멜론 보조수집으로 {len(fetched)}곡 확보 완료")
                    time.sleep(random.uniform(1.0, 1.8))

        tracks = tracks[:MAX_TRACKS]
        if not tracks:
            print(f"[{idx}/{len(target_years)}] {year}년 차트 데이터 없음 -> 건너뜀")
            continue

        title = f"[멜론] {year}년 연간 TOP {len(tracks)}"
        desc = f"{year}년 멜론 시대별 연간 차트 국내 종합 TOP {len(tracks)}"

        # 이미 생성된 연도인 경우: 제목이 일치하면 건너뛰고, 곡 수가 늘었거나 제목이 다르면 기존 재생목록 업그레이드
        if year in playlists_out and playlists_out[year].startswith("http"):
            old_pid = extract_playlist_id(playlists_out[year])
            old_title = existing_by_id.get(old_pid, "")
            needs_upgrade = tracks_upgraded or (old_title and old_title != title)
            if not needs_upgrade:
                print(f"[{idx}/{len(target_years)}] {year}년 이미 생성됨 ({old_title or title}) -> 건너뜀")
                continue

            print(f"\n[{idx}/{len(target_years)}] {year}년 기존 재생목록 갱신 중 ({old_title or '이전 버전'} -> {title})...")
            video_ids = []
            seen = set()
            for t in tracks:
                vid = search_video_id(ytm, cache, t.get("artist", ""), t.get("track", ""))
                if vid and vid not in seen:
                    seen.add(vid)
                    video_ids.append(vid)

            if video_ids and old_pid:
                added = upgrade_existing_playlist(ytm, old_pid, title, desc, video_ids, year)
                existing_by_id[old_pid] = title
                save_json(CACHE_FILE, cache)
                print(f"  -> 갱신 완료! (+{added}곡 추가, 총 {len(video_ids)}/{len(tracks)}곡 매칭) {playlists_out[year]}")
                time.sleep(random.uniform(2.5, 4.5))
            continue

        print(f"\n[{idx}/{len(target_years)}] {title} 처리 중...")

        # 이미 같은 이름의 플리가 보관함에 있으면 링크만 기록하고 패스
        if title in existing_by_title:
            pid = existing_by_title[title]
            playlists_out[year] = f"https://music.youtube.com/playlist?list={pid}"
            save_json(OUT_FILE, playlists_out)
            print(f"  -> 기존 재생목록 발견, 링크 연결 완료 ({pid})")
            continue

        # 같은 연도의 이전 버전 플리(예: TOP 50 -> TOP 100)가 보관함에 있으면 새로 만들지 않고 업그레이드
        prefix = f"[멜론] {year}년 연간 TOP "
        matched_old_pid = None
        matched_old_title = ""
        for ex_title, ex_pid in existing_by_title.items():
            if ex_title.startswith(prefix):
                matched_old_pid = ex_pid
                matched_old_title = ex_title
                break

        video_ids = []
        seen = set()
        for t in tracks:
            vid = search_video_id(ytm, cache, t.get("artist", ""), t.get("track", ""))
            if vid and vid not in seen:
                seen.add(vid)
                video_ids.append(vid)

        if not video_ids:
            print("  -> 검색된 곡이 없어 건너뜀")
            continue

        if matched_old_pid:
            print(f"  -> 이전 버전 재생목록 발견 ({matched_old_title}), 업그레이드 진행...")
            added = upgrade_existing_playlist(ytm, matched_old_pid, title, desc, video_ids, year)
            playlists_out[year] = f"https://music.youtube.com/playlist?list={matched_old_pid}"
            existing_by_id[matched_old_pid] = title
            save_json(OUT_FILE, playlists_out)
            save_json(CACHE_FILE, cache)
            print(f"  -> 업그레이드 완료! (+{added}곡 추가, 총 {len(video_ids)}/{len(tracks)}곡 매칭) {playlists_out[year]}")
            time.sleep(random.uniform(2.5, 4.5))
            continue

        # 빈 플레이리스트 생성 후 50곡씩 나눠서 추가 (API 오류 방지)
        pid = ytm.create_playlist(title=title, description=desc, privacy_status="UNLISTED")
        if not isinstance(pid, str):
            print(f"  [오류] {year}년 플레이리스트 생성 실패: {pid}")
            time.sleep(5)
            continue

        for i in range(0, len(video_ids), 50):
            chunk = video_ids[i : i + 50]
            try:
                ytm.add_playlist_items(pid, chunk, duplicates=False)
                time.sleep(random.uniform(1.5, 2.5))
            except Exception as e:
                print(f"  [추가 오류] {year}년 ({i+1}~{i+len(chunk)}): {e}")
                time.sleep(4)

        playlists_out[year] = f"https://music.youtube.com/playlist?list={pid}"
        existing_by_id[pid] = title
        save_json(OUT_FILE, playlists_out)
        save_json(CACHE_FILE, cache)
        print(f"  -> 완료! ({len(video_ids)}/{len(tracks)}곡 매칭) https://music.youtube.com/playlist?list={pid}")

        # 연도별 생성 사이 차단 방지 대기
        time.sleep(random.uniform(3.0, 5.5))

    save_json(OUT_FILE, playlists_out)
    save_json(CACHE_FILE, cache)
    print(f"\n=== 작업 종료! 총 {len(playlists_out)}개 연도 완료 ===")


if __name__ == "__main__":
    main()
