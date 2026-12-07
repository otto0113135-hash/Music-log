import json
import os
import random
import time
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


def main():
    melon_data = load_json(MELON_FILE, {})
    years_map = melon_data.get("years", {})
    if not years_map:
        raise RuntimeError(f"{MELON_FILE} 파일이 없거나 비어 있습니다.")

    ytm = YTMusic("browser.json")
    cache = load_json(CACHE_FILE, {})
    playlists_out = load_json(OUT_FILE, {})

    # 기존 보관함 재생목록 조회 (중복 생성 방지)
    existing_by_title = {}
    try:
        for pl in ytm.get_library_playlists(limit=250):
            title = pl.get("title")
            pid = pl.get("playlistId")
            if title and pid:
                existing_by_title[title] = pid
    except Exception as e:
        print(f"[경고] 기존 재생목록 조회 실패: {e}")

    target_years = sorted(
        [y for y in years_map.keys() if START_YEAR <= int(y) <= END_YEAR],
        key=lambda x: int(x),
        reverse=True,
    )

    print(f"=== 멜론 연간 플레이리스트 생성 시작 ({START_YEAR}~{END_YEAR}, 총 {len(target_years)}개 연도) ===")

    for idx, year in enumerate(target_years, start=1):
        if year in playlists_out and playlists_out[year].startswith("http"):
            print(f"[{idx}/{len(target_years)}] {year}년 이미 생성됨 -> 건너뜀")
            continue

        tracks = (years_map.get(year) or [])[:MAX_TRACKS]
        if not tracks:
            continue

        title = f"[멜론] {year}년 연간 TOP {len(tracks)}"
        desc = f"{year}년 멜론 시대별 연간 차트 국내 종합 TOP {len(tracks)}"
        print(f"\n[{idx}/{len(target_years)}] {title} 처리 중...")

        # 이미 같은 이름의 플리가 보관함에 있으면 링크만 기록하고 패스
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
            print(f"  -> 검색된 곡이 없어 건너뜀")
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
