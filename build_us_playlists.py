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
# ==============================================================================
# ▲▲▲ [연도 & 곡 수 설정 끝] ▲▲▲
# ==============================================================================

HEADERS = {
    "User-Agent": "MusicLogBot/1.0 (https://github.com/; personal playlist builder)"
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


def fetch_billboard_us_year(year, max_tracks=50):
    url = f"https://en.wikipedia.org/wiki/Billboard_Year-End_Hot_100_singles_of_{year}"
    try:
        resp = requests.get(url, headers=HEADERS, timeout=20)
        if resp.status_code != 200:
            print(f"  [수집 실패] {year}년 HTTP {resp.status_code}")
            return []
    except Exception as e:
        print(f"  [수집 오류] {year}년: {e}")
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    tables = soup.find_all("table", class_="wikitable")
    target_table = None
    for tbl in tables:
        header_text = " ".join(th.get_text(" ", strip=True).lower() for th in tbl.find_all("th"))
        if "title" in header_text and "artist" in header_text:
            target_table = tbl
            break

    if not target_table:
        print(f"  [파싱 실패] {year}년 차트 테이블을 찾지 못함")
        return []

    tracks = []
    # rowspan 처리를 위한 상태 유지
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


def main():
    yearly_data = load_json(YEARLY_FILE, {"source": "Billboard Year-End Hot 100 (Wikipedia)", "years": {}})
    years_map = yearly_data.setdefault("years", {})

    ytm = YTMusic("browser.json")
    cache = load_json(CACHE_FILE, {})
    playlists_out = load_json(OUT_FILE, {})

    existing_by_title = {}
    try:
        for pl in ytm.get_library_playlists(limit=400):
            title = pl.get("title")
            pid = pl.get("playlistId")
            if title and pid:
                existing_by_title[title] = pid
    except Exception as e:
        print(f"[경고] 기존 재생목록 조회 실패: {e}")

    target_years = [str(y) for y in range(END_YEAR, START_YEAR - 1, -1)]
    print(f"=== 미국 빌보드 연간 플레이리스트 생성 시작 ({START_YEAR}~{END_YEAR}, TOP {MAX_TRACKS}, 총 {len(target_years)}개 연도) ===")

    for idx, year in enumerate(target_years, start=1):
        # 1) 차트 데이터가 없으면 위키피디아에서 바로 수집
        tracks = years_map.get(year) or []
        if len(tracks) < MAX_TRACKS:
            print(f"[{idx}/{len(target_years)}] {year}년 빌보드 차트 수집 중...")
            fetched = fetch_billboard_us_year(int(year), max_tracks=MAX_TRACKS)
            if fetched:
                years_map[year] = fetched
                tracks = fetched
                save_json(YEARLY_FILE, yearly_data)
                time.sleep(random.uniform(0.8, 1.5))

        tracks = tracks[:MAX_TRACKS]
        if not tracks:
            print(f"[{idx}/{len(target_years)}] {year}년 차트 데이터 없음 -> 건너뜀")
            continue

        # 2) 이미 플레이리스트가 생성되어 있으면 건너뜀
        if year in playlists_out and playlists_out[year].startswith("http"):
            print(f"[{idx}/{len(target_years)}] {year}년 이미 생성됨 -> 건너뜀")
            continue

        title = f"[빌보드] {year}년 연간 TOP {len(tracks)}"
        desc = f"{year}년 미국 Billboard Year-End Hot 100 TOP {len(tracks)}"
        print(f"\n[{idx}/{len(target_years)}] {title} 처리 중...")

        if title in existing_by_title:
            pid = existing_by_title[title]
            playlists_out[year] = f"https://music.youtube.com/playlist?list={pid}"
            save_json(OUT_FILE, playlists_out)
            print(f"  -> 기존 재생목록 발견, 링크 연결 완료 ({pid})")
            continue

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
        save_json(OUT_FILE, playlists_out)
        save_json(CACHE_FILE, cache)
        print(f"  -> 완료! ({len(video_ids)}/{len(tracks)}곡 매칭) https://music.youtube.com/playlist?list={pid}")

        time.sleep(random.uniform(3.0, 5.5))

    save_json(YEARLY_FILE, yearly_data)
    save_json(OUT_FILE, playlists_out)
    save_json(CACHE_FILE, cache)
    print(f"\n=== 작업 종료! 총 {len(playlists_out)}개 연도 완료 ===")


if __name__ == "__main__":
    main()
