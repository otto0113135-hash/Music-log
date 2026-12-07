import json
import os
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
import requests

KST = timezone(timedelta(hours=9))

# ==============================================================================
# ▼▼▼ [사용자 설정] 리캡을 아카이빙할 ListenBrainz 아이디 (쉼표로 여러 명 가능) ▼▼▼
# ==============================================================================
RAW_USERS = os.environ.get("LB_USERS") or os.environ.get("LB_USER") or "SaveOurSoul"
USERS = [u.strip() for u in RAW_USERS.split(",") if u.strip()]
# ==============================================================================

ARCHIVE_FILE = "recap-archive.json"
RAW_CACHE_FILE = "recap-raw-cache.json"
META_CACHE_FILE = "recap-meta-cache.json"

MAX_NEW_META_LOOKUPS = int(os.environ.get("MAX_NEW_META_LOOKUPS", "120"))
MAX_LISTENS_PER_USER = int(os.environ.get("MAX_LISTENS_PER_USER", "50000"))

SESSION = requests.Session()
SESSION.headers.update({"User-Agent": "Music-log-Recap-Archiver/1.0"})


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
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))


def save_json_pretty(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def compact_listen(item):
    meta = item.get("track_metadata") or {}
    info = meta.get("additional_info") or {}
    mapping = meta.get("mbid_mapping") or {}
    dur_ms = info.get("duration_ms")
    if not dur_ms and info.get("duration"):
        try:
            dur_ms = int(float(info["duration"]) * 1000)
        except Exception:
            dur_ms = 210000
    if not dur_ms or dur_ms <= 0 or dur_ms > 1800000:
        dur_ms = 210000
    return {
        "ts": int(item.get("listened_at") or 0),
        "a": (meta.get("artist_name") or "알 수 없음").strip(),
        "t": (meta.get("track_name") or "제목 없음").strip(),
        "al": (meta.get("release_name") or "").strip(),
        "d": int(dur_ms),
        "cm": mapping.get("caa_release_mbid") or "",
        "ci": mapping.get("caa_id") or "",
    }


def fetch_user_listens_incremental(username, existing_listens):
    base_url = f"https://api.listenbrainz.org/1/user/{requests.utils.quote(username)}/listens"
    existing_map = {}
    latest_ts = 0
    for row in existing_listens:
        ts = int(row.get("ts") or 0)
        if ts > latest_ts:
            latest_ts = ts
        existing_map[(ts, row.get("a", ""), row.get("t", ""))] = row

    fetched = []
    if latest_ts > 0:
        # 증분 수집: 마지막 기록 이후 새 곡만 가져오기
        max_ts = None
        for _ in range(30):
            params = {"count": 100, "min_ts": latest_ts}
            if max_ts:
                params["max_ts"] = max_ts
            r = SESSION.get(base_url, params=params, timeout=20)
            if r.status_code != 200:
                print(f"  [경고] {username} 증분 조회 실패 ({r.status_code})")
                break
            batch = (r.json().get("payload") or {}).get("listens") or []
            if not batch:
                break
            fetched.extend(batch)
            oldest_in_batch = min(int(x.get("listened_at") or 0) for x in batch)
            if len(batch) < 100 or oldest_in_batch <= latest_ts:
                break
            max_ts = oldest_in_batch
            time.sleep(0.35)
        print(f"  -> {username}: 증분 수집 {len(fetched)}곡 추가 확인")
    else:
        # 최초 전체 수집
        max_ts = None
        while len(fetched) < MAX_LISTENS_PER_USER:
            params = {"count": 100}
            if max_ts:
                params["max_ts"] = max_ts
            r = SESSION.get(base_url, params=params, timeout=20)
            if r.status_code != 200:
                print(f"  [경고] {username} 전체 조회 중단 ({r.status_code})")
                break
            batch = (r.json().get("payload") or {}).get("listens") or []
            if not batch:
                break
            fetched.extend(batch)
            oldest_in_batch = min(int(x.get("listened_at") or 0) for x in batch)
            if len(batch) < 100 or (max_ts is not None and oldest_in_batch >= max_ts):
                break
            max_ts = oldest_in_batch
            time.sleep(0.35)
        print(f"  -> {username}: 최초 전체 수집 {len(fetched)}곡 완료")

    for raw in fetched:
        c = compact_listen(raw)
        if c["ts"] > 0:
            existing_map[(c["ts"], c["a"], c["t"])] = c

    merged = sorted(existing_map.values(), key=lambda x: x["ts"], reverse=True)
    return merged


def lookup_itunes_meta(meta_cache, artist, track, remaining_budget):
    key = f"{artist.lower().strip()}|||{track.lower().strip()}"
    if key in meta_cache:
        return meta_cache[key], remaining_budget
    if remaining_budget <= 0:
        return {"art": "", "genre": ""}, remaining_budget

    term = f"{artist} {track}".strip()
    art = ""
    genre = ""
    for country in ("KR", "US"):
        try:
            r = SESSION.get(
                "https://itunes.apple.com/search",
                params={"term": term, "media": "music", "entity": "song", "country": country, "limit": 1},
                timeout=8,
            )
            if r.status_code == 200:
                results = r.json().get("results") or []
                if results:
                    first = results[0]
                    art_raw = first.get("artworkUrl100") or ""
                    if art_raw:
                        art = art_raw.replace("100x100bb", "300x300bb")
                    genre = first.get("primaryGenreName") or ""
                    if art or genre:
                        break
        except Exception:
            pass
    meta_cache[key] = {"art": art, "genre": genre}
    time.sleep(0.18)
    return meta_cache[key], remaining_budget - 1


def compute_longest_streak(date_keys_sorted):
    if not date_keys_sorted:
        return 0
    best = 1
    cur = 1
    prev_d = datetime.strptime(date_keys_sorted[0], "%Y-%m-%d").date()
    for dk in date_keys_sorted[1:]:
        d = datetime.strptime(dk, "%Y-%m-%d").date()
        if (d - prev_d).days == 1:
            cur += 1
            if cur > best:
                best = cur
        else:
            cur = 1
        prev_d = d
    return best


ENERGY_HIGH_KEYWORDS = (
    "k-pop", "pop", "rock", "hip-hop", "hip hop", "rap", "dance",
    "electronic", "j-pop", "metal", "punk", "anime", "alternative", "edm",
)
ENERGY_LOW_KEYWORDS = (
    "ballad", "발라드", "acoustic", "folk", "포크", "classical", "jazz",
    "r&b", "soul", "ambient", "indie", "인디", "ost", "soundtrack", "chill",
)

MATRIX_PROFILES = {
    (0, 0): ("느긋한 탐색형", "잔잔한 무드 속 새로운 음악을 찾아 떠나는 감성 탐험가", "🦜"),
    (0, 1): ("균형 잡힌 탐색형", "장르를 넘나들며 신선한 사운드를 발굴하는 리스너", "🦆"),
    (0, 2): ("역동적인 탐색형", "에너지 넘치는 신곡을 누구보다 빠르게 찾아 듣는 트렌드세터", "🐉"),
    (1, 0): ("느긋한 밸런스형", "편안한 애청곡과 새로운 잔잔한 곡을 조화롭게 즐겨요", "🐶"),
    (1, 1): ("올라운더 리스너", "템포도 취향도 완벽한 황금 비율로 즐기는 음악가", "🦖"),
    (1, 2): ("역동적인 밸런스형", "신나는 리듬 위에서 익숙함과 새로움을 함께 즐겨요", "🐬"),
    (2, 0): ("느긋한 일관형", "마음이 편해지는 최애곡을 오래오래 아껴 듣는 타입", "🐢"),
    (2, 1): ("감성적인 일관형", "꽂힌 명곡을 깊게 음미하며 반복 재생하는 장인", "🐼"),
    (2, 2): ("역동적인 일관형", "빠른 음악 · 반복 감상! 에너지 넘치는 최애곡을 무한 반복해요", "🐱"),
}


def compute_personality(total_plays, unique_tracks, top_genres, hourly_counts):
    diversity = (unique_tracks / total_plays) if total_plays > 0 else 0.5
    if diversity >= 0.72:
        row, y_label = 0, "탐색형"
    elif diversity >= 0.42:
        row, y_label = 1, "중간"
    else:
        row, y_label = 2, "일관형"

    hi_score = 0.0
    lo_score = 0.0
    for g in top_genres:
        gl = g["genre"].lower()
        weight = g["plays"]
        if any(k in gl for k in ENERGY_HIGH_KEYWORDS):
            hi_score += weight
        elif any(k in gl for k in ENERGY_LOW_KEYWORDS):
            lo_score += weight
        else:
            hi_score += weight * 0.5
            lo_score += weight * 0.5

    if hi_score + lo_score > 0:
        energy = hi_score / (hi_score + lo_score)
    else:
        # 장르 데이터가 아직 없을 때는 낮/저녁 vs 새벽 시간대로 추정
        night_plays = sum(hourly_counts[0:6]) + sum(hourly_counts[22:24])
        energy = 1.0 - (night_plays / max(1, total_plays)) * 0.6

    if energy >= 0.60:
        col, x_label = 2, "역동적"
    elif energy >= 0.40:
        col, x_label = 1, "중간"
    else:
        col, x_label = 0, "느긋함"

    title, desc, emoji = MATRIX_PROFILES[(row, col)]
    return {
        "row": row,
        "col": col,
        "yLabel": y_label,
        "xLabel": x_label,
        "title": title,
        "desc": desc,
        "emoji": emoji,
        "diversityPct": round(diversity * 100),
    }


def build_period_summary(key, label, sub_label, listens, meta_cache, budget_box):
    total_plays = len(listens)
    total_ms = sum(x["d"] for x in listens)
    total_minutes = max(1, round(total_ms / 60000)) if total_plays > 0 else 0

    track_stats = defaultdict(lambda: {"plays": 0, "ms": 0, "cm": "", "ci": "", "artist": "", "track": ""})
    artist_stats = defaultdict(lambda: {"plays": 0, "ms": 0, "sample_track": "", "cm": "", "ci": ""})
    artist_dates = defaultdict(set)
    date_set = set()
    hourly = [0] * 24

    for row in listens:
        dt = datetime.fromtimestamp(row["ts"], tz=KST)
        dk = dt.strftime("%Y-%m-%d")
        date_set.add(dk)
        hourly[dt.hour] += 1

        a = row["a"]
        t = row["t"]
        d = row["d"]
        tk = (a, t)
        ts_entry = track_stats[tk]
        ts_entry["plays"] += 1
        ts_entry["ms"] += d
        ts_entry["artist"] = a
        ts_entry["track"] = t
        if not ts_entry["ci"] and row.get("ci"):
            ts_entry["cm"] = row["cm"]
            ts_entry["ci"] = row["ci"]

        as_entry = artist_stats[a]
        as_entry["plays"] += 1
        as_entry["ms"] += d
        if not as_entry["sample_track"]:
            as_entry["sample_track"] = t
        if not as_entry["ci"] and row.get("ci"):
            as_entry["cm"] = row["cm"]
            as_entry["ci"] = row["ci"]
        artist_dates[a].add(dk)

    sorted_dates = sorted(date_set)
    longest_streak = compute_longest_streak(sorted_dates)

    top_tracks_raw = sorted(track_stats.values(), key=lambda x: (x["plays"], x["ms"]), reverse=True)[:5]
    top_artists_raw = sorted(artist_stats.items(), key=lambda kv: (kv[1]["plays"], kv[1]["ms"]), reverse=True)[:5]

    def resolve_art_and_genre(artist, track, cm, ci):
        meta, budget_box[0] = lookup_itunes_meta(meta_cache, artist, track, budget_box[0])
        art = meta.get("art") or (f"https://coverartarchive.org/release/{cm}/{ci}-250.jpg" if cm and ci else "")
        return art, meta.get("genre") or ""

    top_tracks = []
    for item in top_tracks_raw:
        art, _ = resolve_art_and_genre(item["artist"], item["track"], item["cm"], item["ci"])
        top_tracks.append({
            "track": item["track"],
            "artist": item["artist"],
            "plays": item["plays"],
            "minutes": max(1, round(item["ms"] / 60000)),
            "artwork": art,
        })

    top_artists = []
    for artist_name, info in top_artists_raw:
        art, _ = resolve_art_and_genre(artist_name, info["sample_track"], info["cm"], info["ci"])
        top_artists.append({
            "artist": artist_name,
            "plays": info["plays"],
            "minutes": max(1, round(info["ms"] / 60000)),
            "sharePct": round((info["plays"] / max(1, total_plays)) * 100),
            "artwork": art,
        })

    # 장르 집계 (캐시에 이미 있는 곡 + 상위 20곡 우선 조회)
    genre_counts = defaultdict(int)
    top_20_tracks = sorted(track_stats.values(), key=lambda x: x["plays"], reverse=True)[:20]
    for item in top_20_tracks:
        _, _ = resolve_art_and_genre(item["artist"], item["track"], item["cm"], item["ci"])

    total_genre_plays = 0
    for row in listens:
        mk = f"{row['a'].lower().strip()}|||{row['t'].lower().strip()}"
        g = (meta_cache.get(mk) or {}).get("genre") or ""
        if g:
            genre_counts[g] += 1
            total_genre_plays += 1

    top_genres = []
    if total_genre_plays > 0:
        for g_name, g_cnt in sorted(genre_counts.items(), key=lambda kv: kv[1], reverse=True)[:5]:
            top_genres.append({
                "genre": g_name,
                "plays": g_cnt,
                "pct": max(1, round((g_cnt / total_genre_plays) * 100)),
            })

    # 최애 아티스트 1위 감상 달력 (월별 감상한 일자 배열)
    top_artist_cal = None
    if top_artists:
        a1 = top_artists[0]["artist"]
        a1_dates = sorted(artist_dates[a1])
        months_map = defaultdict(list)
        for dk in a1_dates:
            y_s, m_s, d_s = dk.split("-")
            ym_key = f"{y_s}-{int(m_s)}"
            months_map[ym_key].append(int(d_s))
        top_artist_cal = {
            "artist": a1,
            "artwork": top_artists[0]["artwork"],
            "totalDays": len(a1_dates),
            "months": dict(months_map),
        }

    personality = compute_personality(total_plays, len(track_stats), top_genres, hourly)

    return {
        "key": key,
        "label": label,
        "subLabel": sub_label,
        "totalMinutes": total_minutes,
        "totalPlays": total_plays,
        "uniqueTracks": len(track_stats),
        "uniqueArtists": len(artist_stats),
        "activeDays": len(sorted_dates),
        "longestStreak": longest_streak,
        "topTracks": top_tracks,
        "topArtists": top_artists,
        "topGenres": top_genres,
        "topArtistCalendar": top_artist_cal,
        "personality": personality,
    }


def attach_previous_comparisons(period_dict):
    ordered_keys = sorted(period_dict.keys())
    for idx, k in enumerate(ordered_keys):
        if idx > 0:
            prev_k = ordered_keys[idx - 1]
            prev_obj = period_dict[prev_k]
            period_dict[k]["prev"] = {
                "key": prev_k,
                "label": prev_obj["label"],
                "topArtists": prev_obj["topArtists"][:5],
            }
        else:
            period_dict[k]["prev"] = None


def build_user_recaps(listens, meta_cache, budget_box):
    by_year = defaultdict(list)
    by_month = defaultdict(list)
    by_week = defaultdict(list)

    for row in listens:
        dt = datetime.fromtimestamp(row["ts"], tz=KST)
        y_key = f"{dt.year}"
        m_key = f"{dt.year}-{dt.month:02d}"
        iso_y, iso_w, _ = dt.isocalendar()
        w_key = f"{iso_y}-W{iso_w:02d}"

        by_year[y_key].append(row)
        by_month[m_key].append(row)
        by_week[w_key].append(row)

    yearly = {}
    for k in sorted(by_year.keys(), reverse=True):
        yearly[k] = build_period_summary(k, f"{k}년", f"{k}.01.01 ~ {k}.12.31", by_year[k], meta_cache, budget_box)

    monthly = {}
    for k in sorted(by_month.keys(), reverse=True):
        y_s, m_s = k.split("-")
        monthly[k] = build_period_summary(k, f"{y_s}년 {int(m_s)}월", f"{y_s}.{m_s}", by_month[k], meta_cache, budget_box)

    weekly = {}
    for k in sorted(by_week.keys(), reverse=True):
        iso_y_s, iso_w_s = k.split("-W")
        iso_y, iso_w = int(iso_y_s), int(iso_w_s)
        monday = datetime.fromisocalendar(iso_y, iso_w, 1).date()
        sunday = monday + timedelta(days=6)
        sub = f"{monday.strftime('%m.%d')} ~ {sunday.strftime('%m.%d')}"
        weekly[k] = build_period_summary(k, f"{iso_y}년 {iso_w}주차", sub, by_week[k], meta_cache, budget_box)

    attach_previous_comparisons(yearly)
    attach_previous_comparisons(monthly)
    attach_previous_comparisons(weekly)

    return {
        "totalListens": len(listens),
        "yearly": yearly,
        "monthly": monthly,
        "weekly": weekly,
    }


def main():
    raw_cache = load_json(RAW_CACHE_FILE, {})
    meta_cache = load_json(META_CACHE_FILE, {})
    budget_box = [MAX_NEW_META_LOOKUPS]

    archive = {
        "updatedAt": datetime.now(KST).strftime("%Y-%m-%d %H:%M KST"),
        "users": {},
    }

    for user in USERS:
        print(f"\n=== [{user}] 리캡 아카이브 갱신 시작 ===")
        existing = raw_cache.get(user) or []
        merged = fetch_user_listens_incremental(user, existing)
        raw_cache[user] = merged
        archive["users"][user] = build_user_recaps(merged, meta_cache, budget_box)
        u_data = archive["users"][user]
        print(
            f"  -> 완료: 연간 {len(u_data['yearly'])}개 / 월간 {len(u_data['monthly'])}개 / 주간 {len(u_data['weekly'])}개"
        )

    save_json(RAW_CACHE_FILE, raw_cache)
    save_json(META_CACHE_FILE, meta_cache)
    save_json_pretty(ARCHIVE_FILE, archive)
    print(f"\n=== 저장 완료: {ARCHIVE_FILE} (남은 메타 조회 예산: {budget_box[0]}) ===")


if __name__ == "__main__":
    main()
