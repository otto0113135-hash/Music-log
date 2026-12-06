import json
import os
import random
import re
import time
import requests
from bs4 import BeautifulSoup
from ytmusicapi import YTMusic

LB_USER = os.environ.get("LB_USERNAME", "SaveOurSoul")
CACHE_FILE = "ytm-cache.json"
PLAYLISTS_FILE = "ytm-playlists.json"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    )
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


def normalize_title(text):
    """괄호, 특수문자, 공백을 제거해 이미 들은 곡 판별 정확도를 높입니다."""
    if not text:
        return ""
    s = re.sub(r"\(.*?\)|\[.*?\]", "", text.lower())
    s = re.sub(r"[^a-z0-9가-힣ぁ-んァ-ヶ一-龥]", "", s)
    return s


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
    for attempt in range(3):
        try:
            res = requests.get(url, headers=HEADERS, timeout=25)
            res.raise_for_status()
            results = (res.json().get("feed") or {}).get("results") or []
            return [(r.get("artistName", ""), r.get("name", "")) for r in results if r.get("name")]
        except Exception as e:
            print(f"Apple Music ({country}) 수집 실패 ({attempt + 1}/3): {e}")
            time.sleep(3)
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


# ---------------------------------------------------------
# 2. videoId 검색 & 국가별 가중치 합산 & 한·미·일 믹스
# ---------------------------------------------------------
def search_video_id(yt, artist, track, cache):
    key = f"{artist.strip().lower()}|||{track.strip().lower()}"
    if key in cache:
        return cache[key]

    query = f"{artist} {track}".strip()
    video_id = None
    try:
        results = yt.search(query, filter="songs", limit=3)
        if not results:
            results = yt.search(query, filter="videos", limit=2)
        for r in results:
            if r.get("videoId"):
                video_id = r["videoId"]
                break
    except Exception as e:
        print(f"검색 실패 ({query}): {e}")

    cache[key] = video_id
    time.sleep(0.6)
    return video_id


def build_combined_video_ids(yt, sources, cache, limit=100):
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
            score = (101 - rank) * norm_weight
            scores[vid] = scores.get(vid, 0.0) + score

    ranked = sorted(scores.items(), key=lambda x: -x[1])
    return [vid for vid, _ in ranked[:limit]]


def build_mixed_top50(country_ids_map, quotas):
    mixed = []
    seen = set()

    for code, quota in quotas:
        added = 0
        for vid in country_ids_map.get(code, []):
            if vid not in seen:
                seen.add(vid)
                mixed.append(vid)
                added += 1
                if added >= quota:
                    break

    random.shuffle(mixed)
    return mixed


# ---------------------------------------------------------
# 3. 내 맞춤 추천 TOP 50 (많이 들은 가수 Top 10 × 안 들은 인기곡 5곡)
# ---------------------------------------------------------
def build_personal_top50(yt, username, cache, top_artists=10, per_artist=5):
    print(f"\n>>> [✨ 내 맞춤 추천 TOP 50] ListenBrainz({username}) 분석 중...")
    played_titles = set()
    artist_counts = {}

    # 1) ListenBrainz 최근 500곡 조회
    try:
        r = requests.get(
            f"https://api.listenbrainz.org/1/user/{username}/listens?count=500",
            timeout=20,
        )
        if r.ok:
            listens = (r.json().get("payload") or {}).get("listens") or []
            for item in listens:
                meta = item.get("track_metadata") or {}
                a = (meta.get("artist_name") or "").strip()
                t = (meta.get("track_name") or "").strip()
                if a and t:
                    played_titles.add(normalize_title(t))
                    artist_counts[a] = artist_counts.get(a, 0) + 1
    except Exception as e:
        print(f"ListenBrainz 조회 오류: {e}")

    seed_artists = [
        a for a, _ in sorted(artist_counts.items(), key=lambda x: -x[1])[:top_artists]
    ]
    if not seed_artists:
        seed_artists = [
            "IU", "NewJeans", "Billie Eilish", "The Weeknd", "DAY6",
            "aespa", "YOASOBI", "Official HIGE DANdism", "Bruno Mars", "Taylor Swift",
        ]

    print(f"  - 선정된 Top {len(seed_artists)} 가수: {', '.join(seed_artists)}")

    rec_ids = []
    seen_ids = set()
    seen_titles = set()

    for artist in seed_artists:
        added = 0

        # 2-1) 1순위: 유튜브 뮤직 아티스트 공식 인기곡 조회
        try:
            a_results = yt.search(artist, filter="artists", limit=1)
            time.sleep(0.5)
            if a_results and a_results[0].get("browseId"):
                artist_data = yt.get_artist(a_results[0]["browseId"])
                time.sleep(0.5)
                songs_section = artist_data.get("songs") or {}
                top_tracks = songs_section.get("results") or []

                # 공식 인기곡 전체 목록(browseId)이 있으면 최대 25곡까지 확장 조회
                songs_browse_id = songs_section.get("browseId")
                if songs_browse_id:
                    try:
                        pl_data = yt.get_playlist(songs_browse_id, limit=25)
                        if pl_data and pl_data.get("tracks"):
                            top_tracks = pl_data["tracks"]
                        time.sleep(0.5)
                    except Exception:
                        pass

                for tr in top_tracks:
                    vid = tr.get("videoId")
                    title = tr.get("title") or ""
                    norm_t = normalize_title(title)
                    if (
                        not vid
                        or vid in seen_ids
                        or not norm_t
                        or norm_t in played_titles
                        or norm_t in seen_titles
                    ):
                        continue
                    seen_ids.add(vid)
                    seen_titles.add(norm_t)
                    rec_ids.append(vid)
                    added += 1
                    if added >= per_artist:
                        break
        except Exception as e:
            print(f"  - YTM 아티스트 조회 실패 ({artist}): {e}")

        # 2-2) 2순위 보조: 5곡 미만일 경우 iTunes (KR → US)에서 추가 보충
        if added < per_artist:
            for country in ("KR", "US"):
                if added >= per_artist:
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
                        timeout=15,
                    )
                    if not r.ok:
                        continue
                    for item in r.json().get("results") or []:
                        t = item.get("trackName") or ""
                        a = item.get("artistName") or artist
                        norm_t = normalize_title(t)
                        if not norm_t or norm_t in played_titles or norm_t in seen_titles:
                            continue
                        vid = search_video_id(yt, a, t, cache)
                        if not vid or vid in seen_ids:
                            continue
                        seen_ids.add(vid)
                        seen_titles.add(norm_t)
                        rec_ids.append(vid)
                        added += 1
                        if added >= per_artist:
                            break
                except Exception:
                    continue

        print(f"  - [{artist}] 안 들은 인기곡 {added}곡 추가")

    random.shuffle(rec_ids)
    return rec_ids[: top_artists * per_artist]


# ---------------------------------------------------------
# 4. 유튜브 뮤직 재생목록 동기화
# ---------------------------------------------------------
def sync_playlist_by_ids(yt, title, description, target_ids):
    print(f"\n=== [{title}] 동기화 시작 ({len(target_ids)}곡) ===")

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


def main():
    yt = YTMusic("browser.json")
    cache = load_json(CACHE_FILE, {})
    playlist_urls = load_json(PLAYLISTS_FILE, {})
    country_ids_map = {}

    # 1) 국가별 통합 차트 TOP 100 (3개)
    chart_jobs = [
        (
            "kr",
            "🇰🇷 한국 TOP 100",
            "멜론 + Apple Music + Spotify 통합 대한민국 TOP 100 (매일 자동 갱신)",
            [
                ("Melon", 0.50, fetch_melon_top100()),
                ("Apple Music KR", 0.30, fetch_apple_music_top100("kr")),
                ("Spotify KR", 0.20, fetch_kworb_spotify_top100("kr")),
            ],
        ),
        (
            "us",
            "🇺🇸 미국 TOP 100",
            "Apple Music + Spotify 통합 미국 TOP 100 (매일 자동 갱신)",
            [
                ("Apple Music US", 0.40, fetch_apple_music_top100("us")),
                ("Spotify US", 0.60, fetch_kworb_spotify_top100("us")),
            ],
        ),
        (
            "jp",
            "🇯🇵 일본 TOP 100",
            "Apple Music + Spotify 통합 일본 TOP 100 (매일 자동 갱신)",
            [
                ("Apple Music JP", 0.50, fetch_apple_music_top100("jp")),
                ("Spotify JP", 0.50, fetch_kworb_spotify_top100("jp")),
            ],
        ),
    ]

    for code, title, desc, sources in chart_jobs:
        print(f"\n>>> [{title}] 통합 점수 계산 중...")
        target_ids = build_combined_video_ids(yt, sources, cache, limit=100)
        country_ids_map[code] = target_ids
        save_json(CACHE_FILE, cache)
        if not target_ids:
            print(f"[{title}] 가져온 곡이 없어 건너뜁니다.")
            continue
        url = sync_playlist_by_ids(yt, title, desc, target_ids)
        playlist_urls[title] = url

    # 2) 한·미·일 믹스 TOP 50 (1개)
    mix_title = "🌏 한·미·일 믹스 TOP 50"
    mix_ids = build_mixed_top50(country_ids_map, [("kr", 25), ("us", 15), ("jp", 10)])
    if mix_ids:
        url = sync_playlist_by_ids(
            yt,
            mix_title,
            "한국 25 + 미국 15 + 일본 10 통합 랜덤 믹스 (매일 자동 갱신)",
            mix_ids,
        )
        playlist_urls[mix_title] = url

    # 3) 내 맞춤 추천 TOP 50 (1개)
    rec_title = f"✨ 내 맞춤 추천 TOP 50 ({LB_USER})"
    rec_ids = build_personal_top50(yt, LB_USER, cache, top_artists=10, per_artist=5)
    save_json(CACHE_FILE, cache)

    if rec_ids:
        url = sync_playlist_by_ids(
            yt,
            rec_title,
            "많이 들은 가수 Top 10의 안 들은 인기곡 Top 5 모음 (매일 자동 갱신)",
            rec_ids,
        )
        playlist_urls[rec_title] = url

    save_json(PLAYLISTS_FILE, playlist_urls)
    print("\n모든 재생목록 동기화 완료!")
    for name, url in playlist_urls.items():
        print(f"- {name}: {url}")


if __name__ == "__main__":
    main()
