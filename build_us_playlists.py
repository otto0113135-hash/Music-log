import json
import os
import random
import re
import time
import requests
from bs4 import BeautifulSoup
from ytmusicapi import YTMusic

YEARLY_FILE = "us-yearly.json"
CACHE_FILE = "ytm-cache.json"
OUT_FILE = "us-playlists.json"

# ==============================================================================
# ▼▼▼ [연도 & 곡 수 설정] 여기서 기본 연도 범위를 바로 바꿀 수 있습니다 ▼▼▼
# (GitHub Actions 실행 화면에서 직접 입력하면 그 값이 우선 적용됩니다)
# ==============================================================================
START_YEAR = int(os.environ.get("START_YEAR", "1959"))   # ◀ 시작 연도 (빌보드 연말 Hot 100은 1959년부터)
END_YEAR   = int(os.environ.get("END_YEAR",   "2025"))   # ◀ 끝 연도
MAX_TRACKS = int(os.environ.get("MAX_TRACKS", "50"))     # ◀ 연도당 최대 곡 수 (기본 50)
SKIP_PLAYLISTS = os.environ.get("SKIP_PLAYLISTS", "false").lower() == "true"  # ◀ true면 차트+videoId만 수집
# ==============================================================================
# ▲▲▲ [연도 & 곡 수 설정 끝] ▲▲▲
# ==============================================================================

WIKI_HEADERS = {
    "User-Agent": "MusicLogBot/1.0 (https://github.com/; personal playlist builder)"
}
WEB_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.billboard.com/charts/year-end/",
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


def clean_wiki_text(text):
    text = re.sub(r"\[[^\]]*\]", "", text)
    text = text.replace("\xa0", " ").strip()
    text = re.sub(r"\s+", " ", text)
    return text.strip(' "“”\'')


def extract_playlist_id(url_or_id):
    if not url_or_id:
        return None
    m = re.search(r"[?&]list=([^&]+)", url_or_id)
    return m.group(1) if m else url_or_id


def fetch_billboard_us_wiki(year, max_tracks=50):
    """1차: 영문 위키피디아 Billboard Year-End Hot 100 수집"""
    url = f"https://en.wikipedia.org/wiki/Billboard_Year-End_Hot_100_singles_of_{year}"
    try:
        resp = requests.get(url, headers=WIKI_HEADERS, timeout=20)
        if resp.status_code != 200:
            print(f"  [위키US HTTP {resp.status_code}] {year}년")
            return []
    except Exception as e:
        print(f"  [위키US 오류] {year}년: {e}")
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    tables = soup.find_all("table", class_="wikitable")
    target_table = None
    for tbl in tables:
        header_text = " ".join(th.get_text(" ", strip=True).lower() for th in tbl.find_all("th"))
        has_title = ("title" in header_text) or ("song" in header_text)
        has_artist = ("artist" in header_text) or ("performer" in header_text)
        if has_title and has_artist:
            target_table = tbl
            break

    if not target_table:
        print(f"  [위키US 파싱 실패] {year}년 차트 테이블을 찾지 못함")
        return []

    tracks = []
    pending_rowspans = {}

    for tr in target_table.find_all("tr"):
        cells = tr.find_all(["td", "th"], recursive=False)
        if not cells:
            continue
        if all(c.name == "th" for c in cells):
            continue

        row_vals = []
        col_idx = 0
        cell_iter = iter(cells)
        while True:
            if col_idx in pending_rowspans:
                val, rem = pending_rowspans[col_idx]
                row_vals.append(val)
                if rem <= 1:
                    del pending_rowspans[col_idx]
                else:
                    pending_rowspans[col_idx] = (val, rem - 1)
                col_idx += 1
                continue
            try:
                cell = next(cell_iter)
            except StopIteration:
                break
            val = clean_wiki_text(cell.get_text(" ", strip=True))
            row_vals.append(val)
            rs = cell.get("rowspan")
            if rs and str(rs).isdigit() and int(rs) > 1:
                pending_rowspans[col_idx] = (val, int(rs) - 1)
            col_idx += 1

        if len(row_vals) < 3:
            continue

        rank_str = re.sub(r"[^\d]", "", row_vals[0])
        if not rank_str:
            continue
        rank = int(rank_str)
        title = row_vals[1]
        artist = row_vals[2]
        if not title or not artist:
            continue

        tracks.append({"rank": rank, "track": title, "artist": artist})
        if len(tracks) >= max_tracks:
            break

    return tracks


def fetch_billboard_us_official(year, max_tracks=50):
    """2차 폴백: 빌보드 공식 Year-End Hot 100 페이지 수집"""
    url = f"https://www.billboard.com/charts/year-end/{year}/hot-100-songs/"
    try:
        resp = requests.get(url, headers=WEB_HEADERS, timeout=20)
        if resp.status_code != 200:
            print(f"  [빌보드공식 HTTP {resp.status_code}] {year}년")
            return []
    except Exception as e:
        print(f"  [빌보드공식 오류] {year}년: {e}")
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    tracks = []
    for row in soup.select("div.o-chart-results-list-row-container, ul.o-chart-results-list-row"):
        title_el = row.select_one("h3#title-of-a-story, h3.c-title")
        if not title_el:
            continue
        artist_el = title_el.find_next_sibling("span", class_="c-label")
        if not artist_el:
            parent = title_el.parent
            if parent:
                artist_el = parent.select_one("span.c-label")
        if not artist_el:
            continue
        title = clean_wiki_text(title_el.get_text(" ", strip=True))
        artist = clean_wiki_text(artist_el.get_text(" ", strip=True))
        if not title or not artist:
            continue
        tracks.append({"rank": len(tracks) + 1, "track": title, "artist": artist})
        if len(tracks) >= max_tracks:
            break

    if not tracks:
        page_title = soup.title.get_text(strip=True) if soup.title else "제목없음"
        print(f"  [빌보드공식 파싱 0곡] {year}년 (title='{page_title}', len={len(resp.text)})")
    return tracks


def fetch_billboard_us_year(year, max_tracks=50):
    """미국 빌보드 연간 차트 수집 (위키피디아 1차 -> 빌보드 공식 2차 폴백)"""
    tracks = fetch_billboard_us_wiki(year, max_tracks=max_tracks)
    if len(tracks) >= min(max_tracks, 20):
        return tracks, "Wikipedia (Billboard Year-End)"
    print(f"  -> {year}년 위키피디아 수집 부족({len(tracks)}곡), 빌보드 공식 페이지로 폴백 시도")
    official = fetch_billboard_us_official(year, max_tracks=max_tracks)
    if len(official) > len(tracks):
        return official, "Billboard Official"
    return tracks, "Wikipedia (Billboard Year-End)"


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
    time.sleep(random.uniform(0.8, 1.6))
    return vid


def resolve_track_video_ids(ytm, cache, tracks):
    """각 트랙의 videoId를 채워 넣고(yearly json 반영), 중복 제거된 video_ids 리스트 반환"""
    video_ids = []
    seen = set()
    updated = False
    for t in tracks:
        vid = t.get("videoId")
        if not vid:
            vid = search_video_id(ytm, cache, t.get("artist", ""), t.get("track", ""))
            if vid:
                t["videoId"] = vid
                updated = True
        if vid and vid not in seen:
            seen.add(vid)
            video_ids.append(vid)
    return video_ids, updated


def upgrade_existing_playlist(ytm, pid, title, desc, video_ids, year):
    """기존 재생목록에 부족한 곡을 추가하고 제목/설명을 최신 TOP N으로 갱신"""
    existing_vids = set()
    try:
        pl_detail = ytm.get_playlist(pid, limit=200)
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
    yearly_data = load_json(YEARLY_FILE, {"source": "Billboard Year-End Hot 100 (Wikipedia / Billboard)", "years": {}})
    years_map = yearly_data.setdefault("years", {})

    ytm = YTMusic("browser.json")
    cache = load_json(CACHE_FILE, {})
    playlists_out = load_json(OUT_FILE, {})

    existing_by_title = {}
    existing_by_id = {}
    if not SKIP_PLAYLISTS:
        try:
            for pl in ytm.get_library_playlists(limit=400):
                title = pl.get("title")
                pid = pl.get("playlistId")
                if title and pid:
                    existing_by_title[title] = pid
                    existing_by_id[pid] = title
        except Exception as e:
            print(f"[경고] 기존 재생목록 조회 실패: {e}")

    target_years = [str(y) for y in range(END_YEAR, START_YEAR - 1, -1)]
    mode_label = "차트 + videoId 수집 전용 (재생목록 건너뜀)" if SKIP_PLAYLISTS else "차트 + videoId + 플레이리스트 생성"
    print(f"=== 미국 빌보드 연간 작업 시작 [{mode_label}] ({START_YEAR}~{END_YEAR}, TOP {MAX_TRACKS}, 총 {len(target_years)}개 연도) ===")

    for idx, year in enumerate(target_years, start=1):
        y_int = int(year)
        tracks = years_map.get(year) or []
        prev_track_count = len(tracks)
        tracks_upgraded = False

        # 1) 차트 데이터가 MAX_TRACKS 미만이면 수집/재수집 시도
        if len(tracks) < MAX_TRACKS:
            print(f"[{idx}/{len(target_years)}] {year}년 빌보드 차트 수집 중... (기존 {len(tracks)}곡)")
            fetched, src_name = fetch_billboard_us_year(y_int, max_tracks=MAX_TRACKS)
            if fetched and len(fetched) > prev_track_count:
                years_map[year] = fetched
                tracks = fetched
                tracks_upgraded = True
                save_json(YEARLY_FILE, yearly_data)
                print(f"  -> {src_name}에서 {len(fetched)}곡 수집 완료 (기존 {prev_track_count}곡 -> {len(fetched)}곡)")
                time.sleep(random.uniform(0.8, 1.5))
            elif fetched and not tracks:
                years_map[year] = fetched
                tracks = fetched
                save_json(YEARLY_FILE, yearly_data)
                print(f"  -> {src_name}에서 {len(fetched)}곡 수집 완료")
                time.sleep(random.uniform(0.8, 1.5))

        tracks = tracks[:MAX_TRACKS]
        if not tracks:
            print(f"[{idx}/{len(target_years)}] {year}년 차트 데이터 없음 -> 건너뜀")
            continue

        # 1단계 모드: 재생목록은 만들지 않고 videoId만 수집해서 us-yearly.json & ytm-cache.json에 저장
        if SKIP_PLAYLISTS:
            video_ids, vid_updated = resolve_track_video_ids(ytm, cache, tracks)
            if vid_updated or tracks_upgraded:
                save_json(YEARLY_FILE, yearly_data)
                save_json(CACHE_FILE, cache)
            print(f"[{idx}/{len(target_years)}] {year}년 videoId 수집 완료 ({len(video_ids)}/{len(tracks)}곡 매칭)")
            continue

        title = f"[빌보드] {year}년 연간 TOP {len(tracks)}"
        desc = f"{year}년 미국 Billboard Year-End Hot 100 TOP {len(tracks)}"

        # 2) 이미 생성된 연도인 경우: 제목이 일치하면 건너뛰고, 부족하면 기존 재생목록 자동 업그레이드
        if year in playlists_out and playlists_out[year].startswith("http"):
            old_pid = extract_playlist_id(playlists_out[year])
            old_title = existing_by_id.get(old_pid, "")
            needs_upgrade = tracks_upgraded or (old_title and old_title != title)
            if not needs_upgrade:
                print(f"[{idx}/{len(target_years)}] {year}년 이미 생성됨 ({old_title or title}) -> 건너뜀")
                continue

            print(f"\n[{idx}/{len(target_years)}] {year}년 기존 재생목록 갱신 중 ({old_title or '이전 버전'} -> {title})...")
            video_ids, vid_updated = resolve_track_video_ids(ytm, cache, tracks)
            if vid_updated:
                save_json(YEARLY_FILE, yearly_data)
                save_json(CACHE_FILE, cache)

            if video_ids and old_pid:
                added = upgrade_existing_playlist(ytm, old_pid, title, desc, video_ids, year)
                existing_by_id[old_pid] = title
                save_json(CACHE_FILE, cache)
                print(f"  -> 갱신 완료! (+{added}곡 추가, 총 {len(video_ids)}/{len(tracks)}곡 매칭) {playlists_out[year]}")
                time.sleep(random.uniform(2.5, 4.5))
            continue

        print(f"\n[{idx}/{len(target_years)}] {title} 처리 중...")

        if title in existing_by_title:
            pid = existing_by_title[title]
            playlists_out[year] = f"https://music.youtube.com/playlist?list={pid}"
            save_json(OUT_FILE, playlists_out)
            print(f"  -> 기존 재생목록 발견, 링크 연결 완료 ({pid})")
            continue

        # 같은 연도의 이전 버전 플리가 보관함에 있으면 새로 만들지 않고 업그레이드
        prefix = f"[빌보드] {year}년 연간 TOP "
        matched_old_pid = None
        matched_old_title = ""
        for ex_title, ex_pid in existing_by_title.items():
            if ex_title.startswith(prefix):
                matched_old_pid = ex_pid
                matched_old_title = ex_title
                break

        video_ids, vid_updated = resolve_track_video_ids(ytm, cache, tracks)
        if vid_updated:
            save_json(YEARLY_FILE, yearly_data)
            save_json(CACHE_FILE, cache)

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

        time.sleep(random.uniform(3.0, 5.5))

    save_json(YEARLY_FILE, yearly_data)
    save_json(OUT_FILE, playlists_out)
    save_json(CACHE_FILE, cache)
    if SKIP_PLAYLISTS:
        print(f"\n=== videoId 수집 종료! 총 {len(years_map)}개 연도 저장됨 ===")
    else:
        print(f"\n=== 작업 종료! 총 {len(playlists_out)}개 연도 완료 ===")


if __name__ == "__main__":
    main()
