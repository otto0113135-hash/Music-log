import json
import os
import random
import time
import requests
from ytmusicapi import YTMusic

LB_USER = os.environ.get("LB_USERNAME", "SaveOurSoul")
CACHE_FILE = "ytm-cache.json"
PLAYLISTS_FILE = "ytm-playlists.json"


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


def fetch_kr_top100():
    data = load_json("kr-chart.json", {})
    results = (data.get("feed") or {}).get("results") or []
    return [(r.get("artistName", ""), r.get("name", "")) for r in results if r.get("name")]


def fetch_itunes_top100(country):
    url = f"https://itunes.apple.com/{country}/rss/topsongs/limit=100/json"
    res = requests.get(url, timeout=15)
    res.raise_for_status()
    entries = (res.json().get("feed") or {}).get("entry") or []
    return [
        (
            (e.get("im:artist") or {}).get("label", ""),
            (e.get("im:name") or {}).get("label", ""),
        )
        for e in entries
    ]


def fetch_recommendations(username, limit=40):
    # 1) 최근 재생 기록에서 이미 들은 곡과 시드 아티스트 추출
    played = set()
    seed_artists = []
    try:
        r = requests.get(
            f"https://api.listenbrainz.org/1/user/{username}/listens?count=100",
            timeout=15,
        )
        if r.ok:
            listens = (r.json().get("payload") or {}).get("listens") or []
            artist_counts = {}
            for item in listens:
                meta = item.get("track_metadata") or {}
                a = meta.get("artist_name", "")
                t = meta.get("track_name", "")
                if a and t:
                    played.add((a.lower(), t.lower()))
                    artist_counts[a] = artist_counts.get(a, 0) + 1
            seed_artists = [
                a for a, _ in sorted(artist_counts.items(), key=lambda x: -x[1])[:6]
            ]
    except Exception as e:
        print(f"ListenBrainz 조회 오류: {e}")

    if not seed_artists:
        seed_artists = ["IU", "NewJeans", "Billie Eilish", "The Weeknd"]

    recs = []
    seen = set()
    for artist in seed_artists:
        try:
            r = requests.get(
                "https://itunes.apple.com/search",
                params={
                    "term": artist,
                    "media": "music",
                    "entity": "song",
                    "country": "US",
                    "limit": 12,
                },
                timeout=15,
            )
            if not r.ok:
                continue
            added = 0
            for item in r.json().get("results") or []:
                a = item.get("artistName", "")
                t = item.get("trackName", "")
                key = (a.lower(), t.lower())
                if not t or key in seen or key in played:
                    continue
                seen.add(key)
                recs.append((a, t))
                added += 1
                if added >= 7:
                    break
        except Exception:
            continue

    random.shuffle(recs)
    return recs[:limit]


def search_video_id(yt, artist, track, cache):
    key = f"{artist.strip().lower()}|||{track.strip().lower()}"
    if key in cache:
        return cache[key]

    query = f"{artist} {track}".strip()
    video_id = None
    try:
        # 순수 음원(songs) 우선 검색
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
    time.sleep(0.6)  # 과도한 요청 방지 딜레이
    return video_id


def sync_playlist(yt, title, description, tracks, cache):
    print(f"\n=== [{title}] 동기화 시작 ({len(tracks)}곡) ===")

    # 1) 기존 재생목록 찾기 (없으면 공개 상태로 새로 생성)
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

    # 2) 목표 videoId 목록 수집 (1~100위 순서 유지)
    target_ids = []
    seen_ids = set()
    for artist, track in tracks:
        vid = search_video_id(yt, artist, track, cache)
        if vid and vid not in seen_ids:
            seen_ids.add(vid)
            target_ids.append(vid)

    if not target_ids:
        print("검색된 곡이 없어 기존 재생목록을 유지합니다.")
        return f"https://music.youtube.com/playlist?list={playlist_id}"

    # 3) 현재 재생목록과 순서까지 완벽히 같으면 스킵, 다르면 비우고 순서대로 재등록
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

    jobs = [
        ("🇰🇷 한국 TOP 100", "Apple Music 대한민국 실시간 TOP 100 (매일 자동 갱신)", fetch_kr_top100()),
        ("🇺🇸 미국 TOP 100", "iTunes 미국 실시간 TOP 100 (매일 자동 갱신)", fetch_itunes_top100("us")),
        ("🇯🇵 일본 TOP 100", "iTunes 일본 실시간 TOP 100 (매일 자동 갱신)", fetch_itunes_top100("jp")),
        (f"✨ 내 맞춤 추천 ({LB_USER})", "ListenBrainz 취향 기반 자동 추천 (매일 자동 갱신)", fetch_recommendations(LB_USER)),
    ]

    for title, desc, tracks in jobs:
        if not tracks:
            print(f"[{title}] 가져온 곡이 없어 건너뜁니다.")
            continue
        url = sync_playlist(yt, title, desc, tracks, cache)
        playlist_urls[title] = url
        save_json(CACHE_FILE, cache)  # 중간 저장

    save_json(PLAYLISTS_FILE, playlist_urls)
    print("\n모든 재생목록 동기화 완료!")
    for name, url in playlist_urls.items():
        print(f"- {name}: {url}")


if __name__ == "__main__":
    main()
