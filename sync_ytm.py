import glob
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import requests
from bs4 import BeautifulSoup
from ytmusicapi import YTMusic

LB_USER = os.environ.get("LB_USERNAME", "SaveOurSoul")
CACHE_RECENT_LISTENS = os.environ.get("CACHE_RECENT_LISTENS", "true").lower() == "true"
RECENT_LISTENS_LIMIT = int(os.environ.get("RECENT_LISTENS_LIMIT", "500"))
RECENT_ONLY = os.environ.get("RECENT_ONLY", "false").lower() == "true"

CACHE_FILE = "ytm-cache.json"
ARTIST_CACHE_FILE = "artist-cache.json"
ARTIST_CACHE_TTL_SECONDS = 7 * 86400
PLAYLISTS_FILE = "ytm-playlists.json"
USERS_FILE = "users.json"
LEGACY_HISTORY_FILE = "chart-history.json"
HISTORY_DIR = "history"
STATS_FILE = "chart-stats.json"
TG_SUMMARY_FILE = "tg-summary.txt"
KST = timezone(timedelta(hours=9))

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    )
}

VERSION_TAG_RE = re.compile(
    r"\b("
    r"live|acoustic|remix|inst|instrumental|ver|version|"
    r"remaster|remastered|demo|edit|radio|sped\s*up|slowed|"
    r"reverb|cover|piano|band|orchestra|korean|japanese|english|"
    r"kr|jp|eng|feat|ft|prod|ost|mr|ar"
    r")\b",
    re.IGNORECASE,
)


def load_json(path, default):
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return default


def save_json(path, data, compact=False):
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        if compact:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(data, f, ensure_ascii=False, indent=2)


def normalize_text(text):
    if not text:
        return ""
    s = re.sub(r"\(.*?\)|\[.*?\]|（.*?）|【.*?】", " ", text.lower())
    return re.sub(r"[^a-z0-9가-힣ぁ-んァ-ヶ一-龥]", "", s)


def extract_title_keys(text):
    """괄호·라이브·버전 꼬리표를 제거하고 비교용 핵심 제목 키 집합을 추출합니다."""
    if not text:
        return set()

    raw = re.sub(r"\(.*?\)|\[.*?\]|（.*?）|【.*?】", " ", text.lower())
    raw = re.sub(r"(feat\.|ft\.).*$", "", raw)

    keys = set()
    cleaned_parts = []
    for part in re.split(r"\s*[-/|~·]\s*", raw):
        part_clean = VERSION_TAG_RE.sub(" ", part)
        norm = re.sub(r"[^a-z0-9가-힣ぁ-んァ-ヶ一-龥]", "", part_clean)
        if norm:
            cleaned_parts.append(norm)
            if len(norm) >= 2:
                keys.add(norm)

    if cleaned_parts:
        full_joined = "".join(cleaned_parts)
        if full_joined:
            keys.add(full_joined)

    base = normalize_text(text)
    if base:
        keys.add(base)

    return keys


def is_already_played(artist, title, played_by_artist, played_global):
    cand_keys = extract_title_keys(title)
    if not cand_keys:
        return True

    # 1) 전체 들은 곡과 정확히 일치하는 핵심 키가 있는지 확인
    for ck in cand_keys:
        if len(ck) >= 2 and ck in played_global:
            return True

    # 2) 같은 가수의 들은 곡과 부분 일치(라이브/버전 변형 포함) 확인
    norm_a = normalize_text(artist)
    artist_played = played_by_artist.get(norm_a) or set()
    if artist_played:
        for ck in cand_keys:
            if len(ck) < 2:
                continue
            for pk in artist_played:
                if len(pk) < 2:
                    continue
                if ck == pk or ck in pk or pk in ck:
                    return True

    return False


# ---------------------------------------------------------
# 1. 차트 수집 함수들 (Apple Music / Kworb Spotify / Melon)
# ---------------------------------------------------------
def fetch_apple_music_top100(country):
    if country == "kr" and os.path.exists("kr-chart.json"):
        data = load_json("kr-chart.json", {})
        results = (data.get("feed") or {}).get("results") or []
        if results:
            return [(r.get("artistName", ""), r.get("name", "")) for r in results if r.get("name")]

    url = f"https://rss.applemarketingtools.com/api/v2/{country}/music/most-played/100/songs.json"
    for attempt in range(2):
        try:
            res = requests.get(url, headers=HEADERS, timeout=10)
            res.raise_for_status()
            results = (res.json().get("feed") or {}).get("results") or []
            return [(r.get("artistName", ""), r.get("name", "")) for r in results if r.get("name")]
        except Exception as e:
            print(f"Apple Music ({country}) 수집 실패 ({attempt + 1}/2): {e}")
            if attempt == 0:
                time.sleep(2)
    return []


def fetch_kworb_spotify_top100(country):
    url = f"https://kworb.net/spotify/country/{country}_daily.html"
    try:
        res = requests.get(url, headers=HEADERS, timeout=15)
        res.raise_for_status()
        res.encoding = "utf-8"
        soup = BeautifulSoup(res.text, "html.parser")
        rows = soup.select("table#spotifydaily tbody tr")
        tracks = []
        for row in rows[:100]:
            td = row.select_one("td.text")
            if not td:
                continue
            text = td.get_text(" ", strip=True)
            if " - " in text:
                artist, track = text.split(" - ", 1)
                tracks.append((artist.strip(), track.strip()))
        return tracks
    except Exception as e:
        print(f"Kworb Spotify ({country}) 수집 실패: {e}")
        return []


def fetch_melon_top100():
    url = "https://www.melon.com/chart/index.htm"
    try:
        res = requests.get(url, headers=HEADERS, timeout=15)
        res.raise_for_status()
        soup = BeautifulSoup(res.text, "html.parser")
        rows = soup.select("tr.lst50, tr.lst100")
        tracks = []
        for row in rows[:100]:
            title_el = row.select_one("div.ellipsis.rank01 a")
            artist_el = row.select_one("div.ellipsis.rank02 a")
            if title_el and artist_el:
                tracks.append((artist_el.get_text(strip=True), title_el.get_text(strip=True)))
        return tracks
    except Exception as e:
        print(f"Melon 수집 실패 (해외 IP 차단 가능성): {e}")
        return []


def fetch_all_chart_sources():
    """3개국 × 3개 플랫폼(총 7개 소스) 차트를 병렬로 동시 수집합니다."""
    t0 = time.perf_counter()
    tasks = {
        "melon": (fetch_melon_top100, ()),
        "apple_kr": (fetch_apple_music_top100, ("kr",)),
        "spotify_kr": (fetch_kworb_spotify_top100, ("kr",)),
        "apple_us": (fetch_apple_music_top100, ("us",)),
        "spotify_us": (fetch_kworb_spotify_top100, ("us",)),
        "apple_jp": (fetch_apple_music_top100, ("jp",)),
        "spotify_jp": (fetch_kworb_spotify_top100, ("jp",)),
    }
    results = {}
    with ThreadPoolExecutor(max_workers=len(tasks)) as executor:
        futures = {
            key: executor.submit(fn, *args)
            for key, (fn, args) in tasks.items()
        }
        for key, future in futures.items():
            try:
                results[key] = future.result()
            except Exception as e:
                print(f"차트 병렬 수집 오류 ({key}): {e}")
                results[key] = []

    elapsed = time.perf_counter() - t0
    print(f">>> 전체 차트 소스 병렬 수집 완료 ({elapsed:.2f}초)")
    return results


# ---------------------------------------------------------
# 2. videoId 검색 & 국가별 가중치 합산 & 한·미·일 인기순 믹스
# ---------------------------------------------------------
def _raw_alnum(text):
    if not text:
        return ""
    return re.sub(r"[^a-z0-9가-힣ぁ-んァ-ヶ一-龥]", "", text.lower())


def _result_matches_artist(result, norm_artist):
    """검색 결과의 아티스트명·채널명·제목에 요청한 가수명이 포함되는지 확인합니다."""
    if not norm_artist:
        return True
    r_artists = " ".join(
        (a.get("name") or "") for a in (result.get("artists") or []) if isinstance(a, dict)
    )
    norm_r_artists = normalize_text(r_artists)
    norm_r_title = _raw_alnum(result.get("title") or "")
    if norm_r_artists:
        if norm_artist == norm_r_artists:
            return True
        if len(norm_artist) >= 2 and norm_artist in norm_r_artists:
            return True
        if len(norm_r_artists) >= 2 and norm_r_artists in norm_artist:
            return True
    if norm_r_title and len(norm_artist) >= 2 and norm_artist in norm_r_title:
        return True
    return False


def _result_matches_title(result, track):
    """검색 결과 제목에 요청한 곡 제목의 핵심 키워드가 포함되는지 확인합니다."""
    r_title_raw = _raw_alnum(result.get("title") or "")
    r_title_norm = normalize_text(result.get("title") or "")
    if not r_title_raw:
        return False

    track_keys = extract_title_keys(track)
    # 괄호 안 원제(예: 출항 [抜錨(발묘)])도 비교 후보에 포함
    for chunk in re.split(r"[\s\[\]\(\)（）【】/\-|~·:]+", track or ""):
        c_norm = _raw_alnum(chunk)
        if len(c_norm) >= 2:
            track_keys.add(c_norm)

    for tk in track_keys:
        if not tk:
            continue
        if len(tk) == 1:
            if tk == r_title_norm or tk == r_title_raw:
                return True
        else:
            if tk in r_title_raw or (r_title_norm and len(r_title_norm) >= 2 and r_title_norm in tk):
                return True
    return False


def search_video_id(yt, artist, track, cache):
    key = f"{artist.strip().lower()}|||{track.strip().lower()}"
    if key in cache:
        return cache[key]

    query = f"{artist} {track}".strip()
    norm_artist = normalize_text(artist)
    video_id = None
    songs_results = []
    videos_results = []

    try:
        songs_results = yt.search(query, filter="songs", limit=5) or []
        # 1순위: 공식 음원(songs) 중 가수명 + 곡 제목 모두 일치
        for r in songs_results:
            if r.get("videoId") and _result_matches_artist(r, norm_artist) and _result_matches_title(r, track):
                video_id = r["videoId"]
                break

        # 2순위: 영상(videos) 중 가수명 + 곡 제목 모두 일치 (커버곡 등)
        if not video_id:
            videos_results = yt.search(query, filter="videos", limit=5) or []
            for r in videos_results:
                if r.get("videoId") and _result_matches_artist(r, norm_artist) and _result_matches_title(r, track):
                    video_id = r["videoId"]
                    break

        # 3순위: 가수명이 다르더라도 곡 제목이 일치하는 결과 (영문/한글 가수명 표기 차이 대응)
        if not video_id:
            for r in (songs_results + videos_results):
                if r.get("videoId") and _result_matches_title(r, track):
                    video_id = r["videoId"]
                    break

        # 4순위: 그래도 없으면 첫 번째 유효 결과로 폴백
        if not video_id:
            for r in (songs_results + videos_results):
                if r.get("videoId"):
                    video_id = r["videoId"]
                    break
    except Exception as e:
        print(f"검색 실패 ({query}): {e}")

    cache[key] = video_id
    time.sleep(0.6)
    return video_id


def cache_recent_listens_video_ids(yt, username, cache, limit=100):
    """ListenBrainz 최근 재생곡(기본 100곡) 중 ytm-cache.json에 없는 곡의 videoId를 수집합니다."""
    try:
        res = requests.get(
            f"https://api.listenbrainz.org/1/user/{username}/listens",
            params={"count": limit},
            timeout=20,
        )
        if not res.ok:
            print(f"  - [{username}] 최근 재생곡 조회 실패 (HTTP {res.status_code})")
            return 0
        listens = (res.json().get("payload") or {}).get("listens") or []
    except Exception as e:
        print(f"  - [{username}] 최근 재생곡 조회 오류: {e}")
        return 0

    seen_keys = set()
    added = 0
    for item in listens:
        meta = item.get("track_metadata") or {}
        artist = (meta.get("artist_name") or "").strip()
        track = (meta.get("track_name") or "").strip()
        if not artist or not track:
            continue
        key = f"{artist.lower()}|||{track.lower()}"
        if key in seen_keys:
            continue
        seen_keys.add(key)

        if key not in cache:
            vid = search_video_id(yt, artist, track, cache)
            if vid:
                added += 1

    print(f"  - [{username}] 최근 {len(listens)}곡 확인 (고유 {len(seen_keys)}곡) → 신규 videoId {added}곡 캐싱")
    return added


def build_combined_video_ids(yt, sources, cache, track_meta, limit=100):
    valid_sources = [(name, w, tracks) for name, w, tracks in sources if tracks]
    if not valid_sources:
        return []

    total_weight = sum(w for _, w, _ in valid_sources)
    scores = {}

    for name, w, tracks in valid_sources:
        norm_weight = w / total_weight
        print(f"  - [{name}] 반영: {len(tracks)}곡 (실제 비중 {norm_weight * 100:.1f}%)")
        seen_in_source = set()

        for rank, (artist, track) in enumerate(tracks[:100], start=1):
            vid = search_video_id(yt, artist, track, cache)
            if not vid or vid in seen_in_source:
                continue
            seen_in_source.add(vid)
            if vid not in track_meta:
                track_meta[vid] = {"a": artist.strip(), "t": track.strip()}
            score = (101 - rank) * norm_weight
            scores[vid] = scores.get(vid, 0.0) + score

    ranked = sorted(scores.items(), key=lambda x: -x[1])
    return [vid for vid, _ in ranked[:limit]]


def build_mixed_top50(country_ids_map, limit=50):
    """
    한(25):미(15):일(10) 비율을 10곡 패턴 × 5세트로 교차 배치하여
    처음부터 50번 끝까지 인기순으로 고르게 분산합니다.
    패턴: 한 → 미 → 한 → 일 → 한 → 미 → 한 → 일 → 한 → 미
    """
    pattern = ["kr", "us", "kr", "jp", "kr", "us", "kr", "jp", "kr", "us"]
    cursors = {"kr": 0, "us": 0, "jp": 0}
    mixed = []
    seen = set()

    def pop_next(code):
        ids = country_ids_map.get(code) or []
        idx = cursors.get(code, 0)
        while idx < len(ids):
            vid = ids[idx]
            idx += 1
            if vid not in seen:
                cursors[code] = idx
                seen.add(vid)
                return vid
        cursors[code] = idx
        return None

    for _ in range(5):
        for code in pattern:
            if len(mixed) >= limit:
                break
            vid = pop_next(code)
            if vid:
                mixed.append(vid)

    if len(mixed) < limit:
        for code in ("kr", "us", "jp"):
            while len(mixed) < limit:
                vid = pop_next(code)
                if not vid:
                    break
                mixed.append(vid)

    return mixed[:limit]


# ---------------------------------------------------------
# 3. ListenBrainz 최근 1달 분석 & 맞춤 플레이리스트 2종 생성
# ---------------------------------------------------------
def fetch_listenbrainz_profile(username, days=30, max_listens=1000):
    """
    최근 listens를 최대 1,000곡까지 조회하여
    - 최근 1달(30일) 기준 많이 들은 가수 순위
    - 전체 조회 기간 동안 들은 곡(안 들어본 곡 필터용)
    을 반환합니다.
    """
    all_listens = []
    max_ts = None
    while len(all_listens) < max_listens:
        batch_size = min(500, max_listens - len(all_listens))
        params = {"count": batch_size}
        if max_ts is not None:
            params["max_ts"] = max_ts
        try:
            r = requests.get(
                f"https://api.listenbrainz.org/1/user/{username}/listens",
                params=params,
                timeout=20,
            )
            if not r.ok:
                break
            batch = (r.json().get("payload") or {}).get("listens") or []
            if not batch:
                break
            all_listens.extend(batch)
            last_ts = batch[-1].get("listened_at")
            if not last_ts or len(batch) < 100:
                break
            max_ts = last_ts
        except Exception as e:
            print(f"ListenBrainz 조회 오류: {e}")
            break

    cutoff_ts = int(time.time()) - days * 86400
    monthly_counts = {}
    all_counts = {}
    played_global = set()
    played_by_artist = {}

    for item in all_listens:
        meta = item.get("track_metadata") or {}
        a = (meta.get("artist_name") or "").strip()
        t = (meta.get("track_name") or "").strip()
        ts = item.get("listened_at") or 0
        if not a or not t:
            continue

        all_counts[a] = all_counts.get(a, 0) + 1
        if ts >= cutoff_ts:
            monthly_counts[a] = monthly_counts.get(a, 0) + 1

        t_keys = extract_title_keys(t)
        played_global.update(t_keys)
        norm_a = normalize_text(a)
        if norm_a:
            played_by_artist.setdefault(norm_a, set()).update(t_keys)

    # 최근 1달 기록이 있으면 1달 기준 우선, 부족하면 전체 기록으로 보충
    ranked_monthly = [a for a, _ in sorted(monthly_counts.items(), key=lambda x: -x[1])]
    ranked_all = [a for a, _ in sorted(all_counts.items(), key=lambda x: -x[1])]

    combined_artists = list(ranked_monthly)
    seen_a = set(combined_artists)
    for a in ranked_all:
        if a not in seen_a:
            seen_a.add(a)
            combined_artists.append(a)

    if not combined_artists:
        combined_artists = [
            "IU", "NewJeans", "Billie Eilish", "The Weeknd", "DAY6",
            "aespa", "YOASOBI", "Official HIGE DANdism", "Bruno Mars", "Taylor Swift",
        ]

    print(
        f"\n>>> ListenBrainz({username}) 분석 완료: "
        f"총 {len(all_listens)}곡 로드 / 최근 {days}일 가수 {len(ranked_monthly)}명"
    )
    return combined_artists, played_by_artist, played_global


def fetch_artist_popular_tracks(yt, artist, cache, artist_tracks_cache, min_needed=10):
    """유튜브 뮤직(한국어 설정) 공식 인기곡 + 부족 시 iTunes 보충 (7일 파일 캐시 공유)."""
    now_ts = int(time.time())
    cached = artist_tracks_cache.get(artist)
    if isinstance(cached, dict):
        cached_tracks = cached.get("tracks") or []
        cached_ts = cached.get("ts") or 0
        cached_min = cached.get("min_needed") or 0
        if (now_ts - cached_ts) < ARTIST_CACHE_TTL_SECONDS:
            if len(cached_tracks) >= min_needed or cached_min >= min_needed:
                return cached_tracks
    elif isinstance(cached, list) and len(cached) >= min_needed:
        return cached

    tracks = []
    seen_vids = set()

    # 1순위: 유튜브 뮤직 아티스트 공식 인기곡 (최대 25곡)
    try:
        a_results = yt.search(artist, filter="artists", limit=1)
        time.sleep(0.4)
        if a_results and a_results[0].get("browseId"):
            artist_data = yt.get_artist(a_results[0]["browseId"])
            time.sleep(0.4)
            songs_section = artist_data.get("songs") or {}
            top_tracks = songs_section.get("results") or []

            songs_browse_id = songs_section.get("browseId")
            if songs_browse_id:
                try:
                    pl_data = yt.get_playlist(songs_browse_id, limit=25)
                    if pl_data and pl_data.get("tracks"):
                        top_tracks = pl_data["tracks"]
                    time.sleep(0.4)
                except Exception:
                    pass

            for tr in top_tracks:
                vid = tr.get("videoId")
                title = (tr.get("title") or "").strip()
                if vid and title and vid not in seen_vids:
                    seen_vids.add(vid)
                    tracks.append({"videoId": vid, "title": title, "artist": artist})
    except Exception as e:
        print(f"  - YTM 아티스트 조회 실패 ({artist}): {e}")

    # 2순위 보조: 공식 인기곡이 부족할 때 iTunes (KR → US)에서 보충
    if len(tracks) < min_needed:
        for country in ("KR", "US"):
            if len(tracks) >= min_needed:
                break
            try:
                r = requests.get(
                    "https://itunes.apple.com/search",
                    params={
                        "term": artist,
                        "media": "music",
                        "entity": "song",
                        "country": country,
                        "limit": 20,
                    },
                    timeout=10,
                )
                if not r.ok:
                    continue
                for item in r.json().get("results") or []:
                    t = (item.get("trackName") or "").strip()
                    a = (item.get("artistName") or artist).strip()
                    if not t:
                        continue
                    vid = search_video_id(yt, a, t, cache)
                    if vid and vid not in seen_vids:
                        seen_vids.add(vid)
                        tracks.append({"videoId": vid, "title": t, "artist": a})
                        if len(tracks) >= min_needed:
                            break
            except Exception:
                continue

    artist_tracks_cache[artist] = {
        "ts": now_ts,
        "min_needed": min_needed,
        "tracks": tracks,
    }
    return tracks


def build_personal_unheard_top50(
    yt, ranked_artists, played_by_artist, played_global, cache, artist_tracks_cache,
    top_artists=10, per_artist=5
):
    """1) 최근 1달 많이 들은 가수 Top 10의 안 들은 인기곡 5곡씩 교차 배치 (최대 50곡)."""
    seed_artists = ranked_artists[:top_artists]
    print(f"\n>>> [✨ 내 맞춤 추천 TOP 50 (안 들은 곡)] Top {len(seed_artists)} 가수: {', '.join(seed_artists)}")

    artist_buckets = []
    seen_ids = set()
    seen_title_keys = set()

    for artist in seed_artists:
        candidates = fetch_artist_popular_tracks(yt, artist, cache, artist_tracks_cache, min_needed=12)
        bucket = []

        for tr in candidates:
            vid = tr["videoId"]
            title = tr["title"]
            if vid in seen_ids:
                continue
            if is_already_played(artist, title, played_by_artist, played_global):
                continue

            t_keys = extract_title_keys(title)
            if any(len(k) >= 2 and k in seen_title_keys for k in t_keys):
                continue

            seen_ids.add(vid)
            seen_title_keys.update(k for k in t_keys if len(k) >= 2)
            bucket.append(vid)
            if len(bucket) >= per_artist:
                break

        artist_buckets.append(bucket)
        print(f"  - [{artist}] 안 들은 인기곡 {len(bucket)}곡 선정")

    rec_ids = []
    for round_idx in range(per_artist):
        for bucket in artist_buckets:
            if round_idx < len(bucket):
                rec_ids.append(bucket[round_idx])

    return rec_ids[: top_artists * per_artist]


def build_favorite_artists_top30(
    yt, ranked_artists, cache, artist_tracks_cache, top_artists=30, target_total=30
):
    """2) 최근 1달 많이 들은 가수 Top 30의 인기곡 30곡 교차 배치 (들었던 곡 포함)."""
    seed_artists = ranked_artists[:top_artists]
    print(f"\n>>> [🎧 최근 1달 최애 가수 인기곡 TOP 30] 대상 가수 {len(seed_artists)}명")

    # 가수가 30명 미만이면 라운드당 여러 곡을 뽑아 30곡을 채움
    per_artist_needed = max(1, (target_total + max(1, len(seed_artists)) - 1) // max(1, len(seed_artists)))
    artist_buckets = []
    seen_ids = set()
    seen_title_keys = set()

    for artist in seed_artists:
        candidates = fetch_artist_popular_tracks(
            yt, artist, cache, artist_tracks_cache, min_needed=max(3, per_artist_needed + 2)
        )
        bucket = []

        for tr in candidates:
            vid = tr["videoId"]
            title = tr["title"]
            if vid in seen_ids:
                continue
            t_keys = extract_title_keys(title)
            if any(len(k) >= 2 and k in seen_title_keys for k in t_keys):
                continue

            seen_ids.add(vid)
            seen_title_keys.update(k for k in t_keys if len(k) >= 2)
            bucket.append(vid)
            if len(bucket) >= per_artist_needed:
                break

        artist_buckets.append(bucket)

    fav_ids = []
    for round_idx in range(per_artist_needed):
        for bucket in artist_buckets:
            if len(fav_ids) >= target_total:
                break
            if round_idx < len(bucket):
                fav_ids.append(bucket[round_idx])

    print(f"  - 최종 선정 완료: {len(fav_ids)}곡")
    return fav_ids[:target_total]


# ---------------------------------------------------------
# 4. 영구 차트 아카이브 (연도별 파일 분리) & 기간별/연·월별 통계 생성
# ---------------------------------------------------------
def aggregate_tracks(days, target_dates, code, get_info, limit=50):
    agg = {}
    valid_days = 0
    for d in target_dates:
        vids = (days.get(d) or {}).get(code)
        if not vids:
            continue
        valid_days += 1
        for rank, vid in enumerate(vids[:100], start=1):
            rec = agg.get(vid)
            if not rec:
                rec = {"score": 0, "days": 0, "peak": rank}
                agg[vid] = rec
            rec["score"] += (101 - rank)
            rec["days"] += 1
            if rank < rec["peak"]:
                rec["peak"] = rank

    ranked = sorted(agg.items(), key=lambda x: (-x[1]["score"], x[1]["peak"]))[:limit]
    tracks_out = []
    for idx, (vid, rec) in enumerate(ranked, start=1):
        a, t = get_info(vid)
        tracks_out.append({
            "rank": idx,
            "videoId": vid,
            "artist": a,
            "track": t,
            "score": rec["score"],
            "days": rec["days"],
            "peak": rec["peak"],
        })
    return {"daysCount": valid_days, "tracks": tracks_out}


def update_chart_archive(country_ids_map, track_meta):
    now_kst = datetime.now(KST)
    today_str = now_kst.strftime("%Y-%m-%d")

    os.makedirs(HISTORY_DIR, exist_ok=True)

    all_meta = {}
    all_days = {}

    if os.path.exists(LEGACY_HISTORY_FILE):
        legacy = load_json(LEGACY_HISTORY_FILE, {})
        all_meta.update(legacy.get("meta") or {})
        all_days.update(legacy.get("days") or {})

    for path in sorted(glob.glob(os.path.join(HISTORY_DIR, "*.json"))):
        ydata = load_json(path, {})
        all_meta.update(ydata.get("meta") or {})
        all_days.update(ydata.get("days") or {})

    for vid, info in track_meta.items():
        if info.get("t"):
            all_meta[vid] = info

    today_entry = all_days.get(today_str, {})
    for code in ("kr", "us", "jp"):
        if country_ids_map.get(code):
            today_entry[code] = country_ids_map[code]
    if today_entry:
        all_days[today_str] = today_entry

    years_to_save = {d[:4] for d in all_days.keys()}
    for y in sorted(years_to_save):
        y_days = {d: v for d, v in all_days.items() if d.startswith(f"{y}-")}
        y_vids = set()
        for d_map in y_days.values():
            for vids in d_map.values():
                y_vids.update(vids)
        y_meta = {k: all_meta[k] for k in y_vids if k in all_meta}
        save_json(
            os.path.join(HISTORY_DIR, f"{y}.json"),
            {"meta": y_meta, "days": y_days},
            compact=True,
        )

    all_dates = sorted(all_days.keys())
    prev_dates = [d for d in all_dates if d < today_str]
    prev_date = prev_dates[-1] if prev_dates else None

    available_years = sorted({d[:4] for d in all_dates}, reverse=True)
    available_months = sorted({d[:7] for d in all_dates}, reverse=True)

    def get_info(vid):
        info = all_meta.get(vid) or {}
        return info.get("a", "알 수 없음"), info.get("t", vid)

    period_defs = [
        ("7d", 7),
        ("30d", 30),
        ("90d", 90),
        ("365d", 365),
    ]

    stats = {
        "updatedAt": now_kst.strftime("%Y-%m-%d %H:%M KST"),
        "date": today_str,
        "prevDate": prev_date,
        "totalDays": len(all_dates),
        "availableYears": available_years,
        "availableMonths": available_months,
        "countries": {},
    }

    summary_lines = []
    country_labels = {"kr": "🇰🇷 한국", "us": "🇺🇸 미국", "jp": "🇯🇵 일본"}

    for code in ("kr", "us", "jp"):
        today_ids = (all_days.get(today_str) or {}).get(code) or []
        prev_ids = (all_days.get(prev_date) or {}).get(code) or [] if prev_date else []

        today_rank = {vid: idx for idx, vid in enumerate(today_ids, start=1)}
        prev_rank = {vid: idx for idx, vid in enumerate(prev_ids, start=1)}

        entered = []
        exited = []
        rankings = []
        for vid in today_ids:
            a, t = get_info(vid)
            r = today_rank[vid]
            if not prev_ids:
                delta = None
            elif vid in prev_rank:
                delta = prev_rank[vid] - r
            else:
                delta = "NEW"
            rankings.append({
                "rank": r,
                "videoId": vid,
                "artist": a,
                "track": t,
                "delta": delta,
            })

        if prev_ids:
            for vid in today_ids:
                if vid not in prev_rank:
                    a, t = get_info(vid)
                    entered.append({"videoId": vid, "artist": a, "track": t, "rank": today_rank[vid]})
            for vid in prev_ids:
                if vid not in today_rank:
                    a, t = get_info(vid)
                    exited.append({"videoId": vid, "artist": a, "track": t, "prevRank": prev_rank[vid]})

        periods_out = {}
        for p_key, p_days in period_defs:
            cutoff_str = (now_kst - timedelta(days=p_days - 1)).strftime("%Y-%m-%d")
            target_dates = [d for d in all_dates if d >= cutoff_str]
            periods_out[p_key] = aggregate_tracks(all_days, target_dates, code, get_info, limit=50)

        by_year = {}
        for y in available_years:
            y_dates = [d for d in all_dates if d.startswith(f"{y}-")]
            by_year[y] = aggregate_tracks(all_days, y_dates, code, get_info, limit=50)

        by_month = {}
        for ym in available_months:
            m_dates = [d for d in all_dates if d.startswith(f"{ym}-")]
            by_month[ym] = aggregate_tracks(all_days, m_dates, code, get_info, limit=50)

        stats["countries"][code] = {
            "daily": {
                "entered": entered,
                "exited": exited,
                "rankings": rankings,
            },
            "periods": periods_out,
            "byYear": by_year,
            "byMonth": by_month,
        }

        if prev_ids:
            summary_lines.append(f"{country_labels[code]}: +{len(entered)} / -{len(exited)}")
        else:
            summary_lines.append(f"{country_labels[code]}: 첫 기록 저장 완료 ({len(today_ids)}곡)")

    save_json(STATS_FILE, stats, compact=True)
    with open(TG_SUMMARY_FILE, "w", encoding="utf-8") as f:
        f.write("\n".join(summary_lines))

    print(f"\n>>> 영구 차트 아카이브 저장 완료 (누적 {len(all_dates)}일, {len(available_years)}개 연도)")
    for line in summary_lines:
        print(" ", line)


# ---------------------------------------------------------
# 5. 유튜브 뮤직 재생목록 동기화
# ---------------------------------------------------------
def sync_playlist_by_ids(yt, title, description, target_ids, library_playlists=None):
    print(f"\n=== [{title}] 동기화 시작 ({len(target_ids)}곡) ===")

    if library_playlists is not None:
        playlist_id = library_playlists.get(title)
    else:
        playlists = yt.get_library_playlists(limit=100)
        playlist_id = None
        for pl in playlists:
            if pl.get("title") == title:
                playlist_id = pl.get("playlistId")
                break

    if not playlist_id:
        playlist_id = yt.create_playlist(
            title=title, description=description, privacy_status="PUBLIC"
        )
        if library_playlists is not None:
            library_playlists[title] = playlist_id
        print(f"새 재생목록 생성 완료: {playlist_id}")
        time.sleep(1.0)

    if not target_ids:
        print("검색된 곡이 없어 기존 재생목록을 유지합니다.")
        return f"https://music.youtube.com/playlist?list={playlist_id}"

    pl_data = yt.get_playlist(playlist_id, limit=200)
    current_tracks = pl_data.get("tracks") or []
    current_ids = [t.get("videoId") for t in current_tracks if t.get("videoId")]

    if current_ids == target_ids:
        print("순위 및 곡 변동 없음 (최신 상태)")
        return f"https://music.youtube.com/playlist?list={playlist_id}"

    to_remove = [
        {"videoId": t["videoId"], "setVideoId": t["setVideoId"]}
        for t in current_tracks
        if t.get("videoId") and t.get("setVideoId")
    ]

    if to_remove:
        for i in range(0, len(to_remove), 50):
            yt.remove_playlist_items(playlist_id, to_remove[i : i + 50])
            time.sleep(1.0)
        print(f"기존 목록 비움: {len(to_remove)}곡")

    for i in range(0, len(target_ids), 50):
        yt.add_playlist_items(playlist_id, target_ids[i : i + 50], duplicates=False)
        time.sleep(1.0)
    print(f"순위대로 재등록 완료: {len(target_ids)}곡")

    return f"https://music.youtube.com/playlist?list={playlist_id}"


def sync_telegram_user_commands(users):
    """
    텔레그램 봇 채팅방에서 내 CHAT_ID가 보낸 /add, /del 명령어를 읽어
    users.json 목록을 자동 갱신합니다.
    """
    token = (os.environ.get("TG_BOT_TOKEN") or "").strip()
    chat_id = str(os.environ.get("TG_CHAT_ID") or "").strip()
    if not token or not chat_id:
        return users, []

    changes = []
    try:
        res = requests.get(
            f"https://api.telegram.org/bot{token}/getUpdates",
            params={"timeout": 0},
            timeout=10,
        )
        if not res.ok:
            return users, []
        updates = res.json().get("result") or []
        if not updates:
            return users, []

        max_update_id = None
        for upd in updates:
            uid = upd.get("update_id")
            if uid is not None and (max_update_id is None or uid > max_update_id):
                max_update_id = uid

            msg = upd.get("message") or upd.get("edited_message") or {}
            msg_chat_id = str((msg.get("chat") or {}).get("id") or "")
            if msg_chat_id != chat_id:
                continue

            text = (msg.get("text") or "").strip()
            if not text:
                continue

            parts = text.split(maxsplit=1)
            cmd = parts[0].lower().split("@")[0]
            arg_str = parts[1].strip() if len(parts) > 1 else ""
            if not arg_str:
                continue

            targets = [t.strip() for t in re.split(r"[,\s]+", arg_str) if t.strip()]
            if cmd == "/add":
                for t in targets:
                    if not any(u.lower() == t.lower() for u in users):
                        users.append(t)
                        changes.append(f"+ {t}")
            elif cmd in ("/del", "/remove"):
                for t in targets:
                    before = len(users)
                    users = [u for u in users if u.lower() != t.lower()]
                    if len(users) < before:
                        changes.append(f"- {t}")

        # 처리한 메시지를 텔레그램 대기열에서 확인(ack) 처리
        if max_update_id is not None:
            requests.get(
                f"https://api.telegram.org/bot{token}/getUpdates",
                params={"offset": max_update_id + 1, "timeout": 0},
                timeout=10,
            )
    except Exception as e:
        print(f"텔레그램 명령어 확인 오류 (무시하고 계속): {e}")

    return users, changes


def load_lb_users():
    loaded_users = load_json(USERS_FILE, None)
    if isinstance(loaded_users, list) and loaded_users:
        lb_users = [str(u).strip() for u in loaded_users if str(u).strip()]
    else:
        raw_users = os.environ.get("LB_USERS") or os.environ.get("LB_USERNAME") or LB_USER
        lb_users = []
        for u in raw_users.split(","):
            u_clean = u.strip()
            if u_clean and u_clean not in lb_users:
                lb_users.append(u_clean)
    return lb_users or [LB_USER]


def main():
    # 한국어 설정으로 초기화해 ListenBrainz 한글 제목과 정확히 대조
    yt = YTMusic("browser.json", language="ko")
    cache = load_json(CACHE_FILE, {})

    # 빠른 모드: 차트/재생목록 건너뛰고 최근 들은 노래 videoId만 캐싱
    if RECENT_ONLY:
        lb_users = load_lb_users()
        print(f"\n>>> [최근 재생곡 videoId 전용 모드] 대상 멤버 ({len(lb_users)}명): {', '.join(lb_users)}")
        total_added = 0
        for target_user in lb_users:
            total_added += cache_recent_listens_video_ids(
                yt, target_user, cache, limit=RECENT_LISTENS_LIMIT
            )
            save_json(CACHE_FILE, cache)
        with open(TG_SUMMARY_FILE, "w", encoding="utf-8") as f:
            f.write(f"🎵 최근 들은 노래 {RECENT_LISTENS_LIMIT}곡 videoId 캐싱 완료 (+{total_added}곡 신규 추가)")
        print(f"\n완료! 총 {total_added}곡 신규 캐싱됨")
        return

    artist_tracks_cache = load_json(ARTIST_CACHE_FILE, {})
    if not isinstance(artist_tracks_cache, dict):
        artist_tracks_cache = {}
    playlist_urls = {}
    country_ids_map = {}
    track_meta = {}

    # 보관함 재생목록을 실행당 1회만 조회해 재사용
    library_playlists = {
        pl.get("title"): pl.get("playlistId")
        for pl in (yt.get_library_playlists(limit=100) or [])
        if pl.get("title") and pl.get("playlistId")
    }

    fetched = fetch_all_chart_sources()

    chart_jobs = [
        (
            "kr",
            "🇰🇷 한국 TOP 100",
            "멜론 + Apple Music + Spotify 통합 대한민국 TOP 100 (매일 자동 갱신)",
            [
                ("Melon", 0.50, fetched["melon"]),
                ("Apple Music KR", 0.30, fetched["apple_kr"]),
                ("Spotify KR", 0.20, fetched["spotify_kr"]),
            ],
        ),
        (
            "us",
            "🇺🇸 미국 TOP 100",
            "Apple Music + Spotify 통합 미국 TOP 100 (매일 자동 갱신)",
            [
                ("Apple Music US", 0.40, fetched["apple_us"]),
                ("Spotify US", 0.60, fetched["spotify_us"]),
            ],
        ),
        (
            "jp",
            "🇯🇵 일본 TOP 100",
            "Apple Music + Spotify 통합 일본 TOP 100 (매일 자동 갱신)",
            [
                ("Apple Music JP", 0.50, fetched["apple_jp"]),
                ("Spotify JP", 0.50, fetched["spotify_jp"]),
            ],
        ),
    ]

    for code, title, desc, sources in chart_jobs:
        print(f"\n>>> [{title}] 통합 점수 계산 중...")
        target_ids = build_combined_video_ids(yt, sources, cache, track_meta, limit=100)
        country_ids_map[code] = target_ids
        save_json(CACHE_FILE, cache)
        if not target_ids:
            print(f"[{title}] 가져온 곡이 없어 건너뜁니다.")
            continue
        url = sync_playlist_by_ids(
            yt, title, desc, target_ids, library_playlists=library_playlists
        )
        playlist_urls[title] = url

    update_chart_archive(country_ids_map, track_meta)

    # users.json 로드 + 텔레그램 /add, /del 명령어 반영
    lb_users = load_lb_users()
    lb_users, user_changes = sync_telegram_user_commands(lb_users)
    if not lb_users:
        lb_users = [LB_USER]
    save_json(USERS_FILE, lb_users)
    print(f"\n>>> 등록 멤버 ({len(lb_users)}명): {', '.join(lb_users)}")
    if user_changes:
        print(f"  - 텔레그램 명령어 반영: {', '.join(user_changes)}")

    # 5번: 한·미·일 믹스 TOP 50 (인기순 교차 배치)
    mix_title = "🌏 한·미·일 믹스 TOP 50"
    mix_ids = build_mixed_top50(country_ids_map, limit=50)
    if mix_ids:
        url = sync_playlist_by_ids(
            yt,
            mix_title,
            "한국 25 + 미국 15 + 일본 10 통합 인기순 교차 믹스 (매일 자동 갱신)",
            mix_ids,
            library_playlists=library_playlists,
        )
        playlist_urls[mix_title] = url

    # 사용자별 최근 1달(30일) 기준 맞춤 재생목록 2종 생성 + 최근 재생곡 100곡 videoId 캐싱
    recent_added_total = 0
    for target_user in lb_users:
        if CACHE_RECENT_LISTENS:
            recent_added_total += cache_recent_listens_video_ids(
                yt, target_user, cache, limit=RECENT_LISTENS_LIMIT
            )
            save_json(CACHE_FILE, cache)

        ranked_artists, played_by_artist, played_global = fetch_listenbrainz_profile(
            target_user, days=30, max_listens=1000
        )

        fav_title = f"🎧 내 맞춤 추천 TOP 30 ({target_user})"
        fav_ids = build_favorite_artists_top30(
            yt, ranked_artists, cache, artist_tracks_cache,
            top_artists=30, target_total=30,
        )
        save_json(CACHE_FILE, cache)
        save_json(ARTIST_CACHE_FILE, artist_tracks_cache, compact=True)
        if fav_ids:
            url = sync_playlist_by_ids(
                yt,
                fav_title,
                f"[{target_user}] 최근 1달 많이 들은 가수 Top 30의 대표 인기곡 교차 모음 (매일 자동 갱신)",
                fav_ids,
                library_playlists=library_playlists,
            )
            playlist_urls[fav_title] = url

        unheard_title = f"✨ 안 들어본 노래 TOP 50 ({target_user})"
        unheard_ids = build_personal_unheard_top50(
            yt, ranked_artists, played_by_artist, played_global, cache, artist_tracks_cache,
            top_artists=10, per_artist=5,
        )
        save_json(CACHE_FILE, cache)
        save_json(ARTIST_CACHE_FILE, artist_tracks_cache, compact=True)
        if unheard_ids:
            url = sync_playlist_by_ids(
                yt,
                unheard_title,
                f"[{target_user}] 최근 1달 많이 들은 가수 Top 10의 안 들은 인기곡 5곡씩 교차 모음 (매일 자동 갱신)",
                unheard_ids,
                library_playlists=library_playlists,
            )
            playlist_urls[unheard_title] = url

    save_json(PLAYLISTS_FILE, playlist_urls)

    # 텔레그램 요약 파일에 멤버 현황 및 변경 내역 추가
    try:
        extra_lines = [f"👥 멤버({len(lb_users)}명): {', '.join(lb_users)}"]
        if CACHE_RECENT_LISTENS:
            extra_lines.append(f"🎵 최근 재생곡 캐싱: +{recent_added_total}곡")
        if user_changes:
            extra_lines.append(f"🔄 멤버 변경: {', '.join(user_changes)}")
        with open(TG_SUMMARY_FILE, "a", encoding="utf-8") as f:
            f.write("\n" + "\n".join(extra_lines))
    except Exception:
        pass
    print("\n모든 재생목록 동기화 완료!")
    for name, url in playlist_urls.items():
        print(f"- {name}: {url}")


if __name__ == "__main__":
    main()
