import json
import os
import random
import re
import time
import urllib.parse
import requests
from bs4 import BeautifulSoup
from ytmusicapi import YTMusic

YEARLY_FILE = "jp-yearly.json"
CACHE_FILE = "ytm-cache.json"
OUT_FILE = "jp-playlists.json"

# ==============================================================================
# ▼▼▼ [연도 & 곡 수 설정] 여기서 기본 연도 범위를 바로 바꿀 수 있습니다 ▼▼▼
# (GitHub Actions 실행 화면에서 직접 입력하면 그 값이 우선 적용됩니다)
# ==============================================================================
START_YEAR = int(os.environ.get("START_YEAR", "1990"))   # ◀ 시작 연도 (1990~2007 오리콘 / 2008~ 빌보드 재팬)
END_YEAR   = int(os.environ.get("END_YEAR",   "2025"))   # ◀ 끝 연도
MAX_TRACKS = int(os.environ.get("MAX_TRACKS", "50"))     # ◀ 연도당 최대 곡 수 (기본 50)
SKIP_PLAYLISTS = os.environ.get("SKIP_PLAYLISTS", "false").lower() == "true"  # ◀ true면 차트+videoId만 수집
# ==============================================================================
# ▲▲▲ [연도 & 곡 수 설정 끝] ▲▲▲
# ==============================================================================

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ja,en-US;q=0.9,en;q=0.8",
    "Referer": "https://www.billboard-japan.com/charts/",
}
WIKI_HEADERS = {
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


def clean_text(text):
    text = re.sub(r"\[[^\]]*\]", "", text)
    text = text.replace("\xa0", " ").strip()
    return re.sub(r"\s+", " ", text)


def extract_playlist_id(url_or_id):
    if not url_or_id:
        return None
    m = re.search(r"[?&]list=([^&]+)", url_or_id)
    return m.group(1) if m else url_or_id


def fetch_billboard_japan_year(year, max_tracks=50):
    """2008년 이후: 빌보드 재팬 공식 Hot 100 Year-End 수집"""
    url = f"https://www.billboard-japan.com/charts/detail?a=hot100_year&year={year}"
    try:
        resp = requests.get(url, headers=HEADERS, timeout=20)
        if resp.status_code != 200:
            print(f"  [빌보드재팬 HTTP {resp.status_code}] {year}년")
            return []
        resp.encoding = resp.apparent_encoding or "utf-8"
    except Exception as e:
        print(f"  [빌보드재팬 오류] {year}년: {e}")
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    tracks = []

    def add_track(title, artist, rank_num=None):
        title = clean_text(title)
        artist = clean_text(artist)
        if not title or not artist:
            return
        if rank_num is None:
            rank_num = len(tracks) + 1
        tracks.append({"rank": rank_num, "track": title, "artist": artist})

    # 방법 1: 문서 전체에서 musuc_title / music_title 직접 탐색 (table/div/li 무관)
    title_nodes = soup.select("p.musuc_title, p.music_title, .musuc_title, .music_title")
    for t_el in title_nodes:
        container = t_el.find_parent(["tr", "li", "div"])
        artist_el = container.select_one("p.artist_name, a.artist_name, .artist_name") if container else None
        if not artist_el:
            sib = t_el.find_next_sibling(["p", "a", "div", "span"])
            if sib:
                artist_el = sib
        if artist_el:
            rank_num = len(tracks) + 1
            if container:
                r_el = container.select_one("td.rank_td span, td.rank_td, .rank")
                if r_el:
                    digits = re.sub(r"[^\d]", "", r_el.get_text(strip=True))
                    if digits:
                        rank_num = int(digits)
            add_track(t_el.get_text(" ", strip=True), artist_el.get_text(" ", strip=True), rank_num)
            if len(tracks) >= max_tracks:
                return tracks

    # 방법 2: td.name_td 기반 탐색 (곡명 + 아티스트가 같은 셀 안에 있는 구조)
    if not tracks:
        for td in soup.select("td.name_td"):
            parts = [clean_text(p.get_text(" ", strip=True)) for p in td.find_all(["p", "a"], recursive=True)]
            parts = [p for p in parts if p]
            uniq = []
            for p in parts:
                if not uniq or uniq[-1] != p:
                    uniq.append(p)
            if len(uniq) >= 2:
                add_track(uniq[0], uniq[1])
                if len(tracks) >= max_tracks:
                    return tracks

    # 방법 3: 일반 table tr 구조에서 순위(숫자) + 텍스트 셀 추출
    if not tracks:
        for tr in soup.select("table tr"):
            tds = tr.find_all("td")
            if len(tds) < 2:
                continue
            first_digits = re.sub(r"[^\d]", "", tds[0].get_text(strip=True))
            if not first_digits:
                continue
            for td in tds[1:4]:
                lines = [clean_text(x) for x in td.stripped_strings]
                lines = [x for x in lines if x and not x.isdigit()]
                if len(lines) >= 2:
                    add_track(lines[0], lines[1], int(first_digits))
                    break
            if len(tracks) >= max_tracks:
                return tracks

    if not tracks:
        page_title = soup.title.get_text(strip=True) if soup.title else "제목없음"
        tbl_classes = [t.get("class") for t in soup.select("table")[:3]]
        sample_tr = ""
        trs = soup.select("table tr")
        if len(trs) > 1:
            sample_tr = str(trs[1])[:250].replace("\n", " ")
        print(f"  [빌보드재팬 파싱 0곡] {year}년 (title='{page_title}', len={len(resp.text)}, tables={tbl_classes})")
        if sample_tr:
            print(f"  [디버그 tr 샘플] {sample_tr}")

    return tracks


def parse_jp_wiki_line(text):
    """일본어 위키피디아 연간 싱글/차트 리스트 한 줄 파싱"""
    text = clean_text(text)
    text = re.sub(r"^\d+\s*(?:位|\.)?\s*[:：]?\s*", "", text)

    m = re.match(r"^(.+?)\s*[:：]?\s*「([^」]+)」", text)
    if m:
        artist = m.group(1).strip(" :：-・")
        track = m.group(2).strip()
        if artist and track:
            return artist, track

    m = re.match(r"^「([^」]+)」\s*[-/／・:：]?\s*(.+)$", text)
    if m:
        track = m.group(1).strip()
        artist = re.split(r"[\(（\[【]", m.group(2))[0].strip(" :：-・")
        if artist and track:
            return artist, track

    return None, None


def _extract_tracks_from_heading(heading, max_tracks=50):
    """특정 위키 헤딩 아래의 ul/ol/div/table에서 곡 목록 추출"""
    tracks = []
    parent = heading.parent
    cursor = parent if (parent and parent.name == "div" and "mw-heading" in (parent.get("class") or [])) else heading
    heading_level = int(heading.name[1]) if heading.name in ("h2", "h3", "h4") else 3

    for sib in cursor.find_next_siblings():
        sib_classes = sib.get("class") or []
        sib_level = None
        if sib.name in ("h2", "h3", "h4"):
            sib_level = int(sib.name[1])
        elif any(c.startswith("mw-heading") for c in sib_classes):
            for c in sib_classes:
                if c in ("mw-heading2", "mw-heading3", "mw-heading4"):
                    sib_level = int(c[-1])
                    break

        if sib_level is not None:
            if tracks or sib_level <= heading_level:
                break
            continue

        if sib.name in ("ul", "ol"):
            for li in sib.find_all("li", recursive=False):
                artist, track = parse_jp_wiki_line(li.get_text(" ", strip=True))
                if artist and track:
                    tracks.append({"rank": len(tracks) + 1, "track": track, "artist": artist})
                    if len(tracks) >= max_tracks:
                        return tracks
        elif sib.name == "div":
            for li in sib.find_all("li"):
                artist, track = parse_jp_wiki_line(li.get_text(" ", strip=True))
                if artist and track:
                    tracks.append({"rank": len(tracks) + 1, "track": track, "artist": artist})
                    if len(tracks) >= max_tracks:
                        return tracks
        elif sib.name == "table" and "wikitable" in sib_classes:
            for tr in sib.find_all("tr")[1:]:
                tds = [clean_text(td.get_text(" ", strip=True)) for td in tr.find_all(["td", "th"])]
                if len(tds) >= 3 and re.sub(r"[^\d]", "", tds[0]):
                    tracks.append({"rank": len(tracks) + 1, "track": tds[1].strip("「」\" "), "artist": tds[2]})
                    if len(tracks) >= max_tracks:
                        return tracks

    return tracks


def fetch_oricon_wiki_year(year, max_tracks=50, prefer_billboard=False):
    """1990~2007년(및 폴백): 일본어 위키피디아 '{year}年の音楽' 연간 차트 수집"""
    page_title = urllib.parse.quote(f"{year}年の音楽")
    url = f"https://ja.wikipedia.org/wiki/{page_title}"
    try:
        resp = requests.get(url, headers=WIKI_HEADERS, timeout=20)
        if resp.status_code != 200:
            print(f"  [위키재팬 HTTP {resp.status_code}] {year}년")
            return []
    except Exception as e:
        print(f"  [위키재팬 오류] {year}년: {e}")
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    content = soup.select_one("#mw-content-text .mw-parser-output") or soup

    bb_headings = []
    oricon_headings = []
    for h in content.find_all(["h2", "h3", "h4"]):
        htext = h.get_text(" ", strip=True)
        hlow = htext.lower()
        if "アルバム" in htext or "洋楽" in htext or "album" in hlow:
            continue
        if "hot 100" in hlow or ("billboard" in hlow and "streaming" not in hlow and "download" not in hlow):
            bb_headings.append(h)
        elif "シングル" in htext or "オリコン" in htext:
            oricon_headings.append(h)

    candidates = (bb_headings + oricon_headings) if prefer_billboard else (oricon_headings + bb_headings)

    best_tracks = []
    for h in candidates:
        tracks = _extract_tracks_from_heading(h, max_tracks=max_tracks)
        if len(tracks) >= 10:
            return tracks
        if len(tracks) > len(best_tracks):
            best_tracks = tracks

    if not best_tracks:
        print(f"  [위키재팬 파싱 0곡] {year}년 (후보 헤딩 {len(candidates)}개 확인)")
    return best_tracks


def fetch_japan_year(year, max_tracks=50):
    if year >= 2008:
        tracks = fetch_billboard_japan_year(year, max_tracks=max_tracks)
        if len(tracks) >= 10:
            return tracks, "Billboard Japan Hot 100"
        print(f"  -> {year}년 빌보드 재팬 수집 부족({len(tracks)}곡), 위키피디아로 폴백 시도")
        tracks = fetch_oricon_wiki_year(year, max_tracks=max_tracks, prefer_billboard=True)
        return tracks, "Billboard/Oricon (Wikipedia)"
    tracks = fetch_oricon_wiki_year(year, max_tracks=max_tracks, prefer_billboard=False)
    return tracks, "Oricon (Wikipedia)"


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
    """기존 재생목록(예: TOP 25)에 부족한 곡을 추가하고 제목/설명을 TOP 50으로 갱신"""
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
    yearly_data = load_json(YEARLY_FILE, {"source": "Oricon (1990-2007) + Billboard Japan (2008-)", "years": {}})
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
    print(f"=== 일본 연간 작업 시작 [{mode_label}] ({START_YEAR}~{END_YEAR}, TOP {MAX_TRACKS}, 총 {len(target_years)}개 연도) ===")

    for idx, year in enumerate(target_years, start=1):
        y_int = int(year)
        tracks = years_map.get(year) or []
        prev_track_count = len(tracks)
        chart_label = "빌보드재팬" if y_int >= 2008 else "오리콘"
        tracks_upgraded = False

        # 기존 저장 곡 수가 MAX_TRACKS(50곡) 미만이면 재수집 시도 (TOP 25 -> TOP 50 갱신 대응)
        if len(tracks) < MAX_TRACKS:
            print(f"[{idx}/{len(target_years)}] {year}년 일본 차트({chart_label}) 수집 중... (기존 {len(tracks)}곡)")
            fetched, src_name = fetch_japan_year(y_int, max_tracks=MAX_TRACKS)
            if fetched and len(fetched) > prev_track_count:
                years_map[year] = fetched
                tracks = fetched
                tracks_upgraded = True
                save_json(YEARLY_FILE, yearly_data)
                print(f"  -> {src_name}에서 {len(fetched)}곡 수집 완료 (기존 {prev_track_count}곡 -> {len(fetched)}곡)")
                time.sleep(random.uniform(1.0, 1.8))
            elif fetched and not tracks:
                years_map[year] = fetched
                tracks = fetched
                save_json(YEARLY_FILE, yearly_data)
                print(f"  -> {src_name}에서 {len(fetched)}곡 수집 완료")
                time.sleep(random.uniform(1.0, 1.8))

        tracks = tracks[:MAX_TRACKS]
        if not tracks:
            print(f"[{idx}/{len(target_years)}] {year}년 차트 데이터 없음 -> 건너뜀")
            continue

        # 1단계 모드: 재생목록은 만들지 않고 videoId만 수집해서 jp-yearly.json & ytm-cache.json에 저장
        if SKIP_PLAYLISTS:
            video_ids, vid_updated = resolve_track_video_ids(ytm, cache, tracks)
            if vid_updated or tracks_upgraded:
                save_json(YEARLY_FILE, yearly_data)
                save_json(CACHE_FILE, cache)
            print(f"[{idx}/{len(target_years)}] {year}년 videoId 수집 완료 ({len(video_ids)}/{len(tracks)}곡 매칭)")
            continue

        title = f"[일본] {year}년 연간 TOP {len(tracks)}"
        desc = f"{year}년 일본 {chart_label} 연간 차트 TOP {len(tracks)}"

        # 이미 생성된 연도인 경우: 제목이 이미 TOP 50(현재 곡 수)과 일치하면 건너뛰고, 부족하면 기존 재생목록을 업그레이드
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

        video_ids, vid_updated = resolve_track_video_ids(ytm, cache, tracks)
        if vid_updated:
            save_json(YEARLY_FILE, yearly_data)
            save_json(CACHE_FILE, cache)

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
