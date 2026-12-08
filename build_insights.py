import glob
import json
import math
import os
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import requests

KST = timezone(timedelta(hours=9))

USERS_FILE = "users.json"
RAW_CACHE_FILE = "recap-raw-cache.json"
META_CACHE_FILE = "recap-meta-cache.json"
MELON_YEARLY_FILE = "melon-yearly.json"
CHART_STATS_FILE = "chart-stats.json"
HISTORY_DIR = "history"
OUT_FILE = "insights.json"

MAX_ITUNES_LOOKUPS_PER_RUN = 40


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


def norm_text(text):
    if not text:
        return ""
    s = re.sub(r"\(.*?\)|\[.*?\]|（.*?）|【.*?】", " ", str(text).lower())
    return re.sub(r"[^a-z0-9가-힣ぁ-んァ-ヶ一-龥]", "", s)


def get_target_users():
    loaded = load_json(USERS_FILE, None)
    if isinstance(loaded, list) and loaded:
        users = [str(u).strip() for u in loaded if str(u).strip()]
        if users:
            return users
    raw = os.environ.get("LB_USERS") or os.environ.get("LB_USERNAME") or "SaveOurSoul"
    users = [u.strip() for u in raw.split(",") if u.strip()]
    return users or ["SaveOurSoul"]


def extract_listen_record(item):
    # 1) 리스트/튜플 축약 포맷: [ts, artist, track, ...]
    if isinstance(item, (list, tuple)) and len(item) >= 3:
        try:
            ts = int(item[0])
        except Exception:
            ts = 0
        artist = str(item[1] or "").strip()
        track = str(item[2] or "").strip()
        album = str(item[3] or "").strip() if len(item) >= 4 else ""
        if ts > 0 and artist and track:
            return {"ts": ts, "artist": artist, "track": track, "album": album}
        return None

    if not isinstance(item, dict):
        return None

    # 2) 타임스탬프 추출 (다양한 키 이름 지원)
    ts_raw = (
        item.get("listened_at")
        or item.get("ts")
        or item.get("timestamp")
        or item.get("time")
        or (item.get("t") if isinstance(item.get("t"), (int, float)) else 0)
        or 0
    )
    try:
        ts = int(ts_raw)
    except Exception:
        ts = 0
    if ts <= 0:
        return None

    # 3) 아티스트 / 곡명 추출 (표준 ListenBrainz 구조 + 축약 키 구조 모두 지원)
    meta = item.get("track_metadata")
    if isinstance(meta, dict):
        artist = (meta.get("artist_name") or meta.get("artist") or "").strip()
        track = (meta.get("track_name") or meta.get("track") or "").strip()
        album = (meta.get("release_name") or meta.get("album") or "").strip()
    else:
        artist = str(
            item.get("artist")
            or item.get("artist_name")
            or item.get("a")
            or ""
        ).strip()
        track_val = (
            item.get("track")
            or item.get("track_name")
            or item.get("title")
            or item.get("tr")
            or item.get("n")
            or item.get("s")
            or (item.get("t") if isinstance(item.get("t"), str) else "")
            or ""
        )
        track = str(track_val).strip()
        album = str(
            item.get("album")
            or item.get("release_name")
            or item.get("al")
            or ""
        ).strip()

    if not artist or not track:
        return None
    return {"ts": ts, "artist": artist, "track": track, "album": album}


def fetch_listenbrainz_fallback(username, max_listens=1500):
    all_items = []
    max_ts = None
    while len(all_items) < max_listens:
        count = min(500, max_listens - len(all_items))
        params = {"count": count}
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
            all_items.extend(batch)
            last_ts = batch[-1].get("listened_at")
            if not last_ts or len(batch) < 100:
                break
            max_ts = last_ts
        except Exception as e:
            print(f"[경고] ListenBrainz 조회 실패 ({username}): {e}")
            break
    return all_items


def parse_records(raw_list):
    records = []
    seen = set()
    for it in (raw_list or []):
        rec = extract_listen_record(it)
        if not rec:
            continue
        dedup = (rec["ts"], rec["artist"], rec["track"])
        if dedup in seen:
            continue
        seen.add(dedup)
        records.append(rec)
    records.sort(key=lambda x: x["ts"])
    return records


def load_user_listens(username, raw_cache):
    raw_list = None
    if isinstance(raw_cache, dict):
        users_node = raw_cache.get("users") if isinstance(raw_cache.get("users"), dict) else raw_cache
        for k, v in users_node.items():
            if str(k).lower() == username.lower():
                if isinstance(v, list):
                    raw_list = v
                elif isinstance(v, dict):
                    raw_list = v.get("listens") or v.get("items") or v.get("records")
                break

    records = parse_records(raw_list)
    if not records:
        print(f"  - [{username}] 캐시 파싱 결과 0곡 -> ListenBrainz API에서 직접 조회")
        api_raw = fetch_listenbrainz_fallback(username, max_listens=1500)
        records = parse_records(api_raw)

    return records


def build_year_lookup(melon_data, meta_cache):
    track_year = {}
    artist_years = defaultdict(list)

    # 1) 멜론 역대 연간 차트 (1964~2025)
    years_obj = (melon_data or {}).get("years") or {}
    for y_str, tracks in years_obj.items():
        try:
            y = int(y_str)
        except Exception:
            continue
        for t in (tracks or []):
            na = norm_text(t.get("artist"))
            nt = norm_text(t.get("track"))
            if not na or not nt:
                continue
            key = f"{na}|||{nt}"
            if key not in track_year or y < track_year[key]:
                track_year[key] = y
            artist_years[na].append(y)

    # 2) recap-meta-cache.json 발매일/연도 반영
    if isinstance(meta_cache, dict):
        for k, v in meta_cache.items():
            if not isinstance(v, dict):
                continue
            rel = v.get("releaseDate") or v.get("release_date") or v.get("year") or ""
            m = re.search(r"(19\d{2}|20\d{2})", str(rel))
            if not m:
                continue
            y = int(m.group(1))
            if "|||" in str(k):
                parts = str(k).split("|||", 1)
                nk = f"{norm_text(parts[0])}|||{norm_text(parts[1])}"
                if nk not in track_year:
                    track_year[nk] = y
                na = norm_text(parts[0])
                if na:
                    artist_years[na].append(y)

    artist_median = {}
    for na, ys in artist_years.items():
        ys_sorted = sorted(ys)
        artist_median[na] = ys_sorted[len(ys_sorted) // 2]

    return track_year, artist_median


def enrich_years_with_itunes(records, track_year, meta_cache):
    """멜론/캐시에 없는 곡의 발매 연도를 iTunes API로 조회해 recap-meta-cache.json에 누적 저장합니다."""
    if not isinstance(meta_cache, dict):
        return False

    # 많이 들은 곡 우선으로 미매칭 곡 추출
    pair_counts = Counter((rec["artist"], rec["track"]) for rec in records)
    missing = []
    seen_norm = set()

    for (artist, track), _ in pair_counts.most_common():
        na, nt = norm_text(artist), norm_text(track)
        if not na or not nt:
            continue
        nkey = f"{na}|||{nt}"
        if nkey in track_year or nkey in seen_norm:
            continue
        raw_key = f"{artist.lower().strip()}|||{track.lower().strip()}"
        cached_entry = meta_cache.get(raw_key)
        if isinstance(cached_entry, dict) and cached_entry.get("yearChecked"):
            continue
        seen_norm.add(nkey)
        missing.append((artist, track, nkey, raw_key))
        if len(missing) >= MAX_ITUNES_LOOKUPS_PER_RUN:
            break

    if not missing:
        return False

    print(f"  - iTunes 발매 연도 보강 조회 시작: {len(missing)}곡")
    updated = False
    for artist, track, nkey, raw_key in missing:
        clean_a = re.sub(r"\(.*?\)|\[.*?\]", "", artist).strip() or artist
        clean_t = re.sub(r"\(.*?\)|\[.*?\]", "", track).strip() or track
        term = f"{clean_a} {clean_t}".strip()
        year_found = None
        rel_str = ""
        try:
            r = requests.get(
                "https://itunes.apple.com/search",
                params={"term": term, "media": "music", "entity": "song", "limit": 1},
                timeout=8,
            )
            if r.ok:
                results = r.json().get("results") or []
                if results:
                    rel_str = results[0].get("releaseDate") or ""
                    m = re.search(r"(19\d{2}|20\d{2})", rel_str)
                    if m:
                        year_found = int(m.group(1))
        except Exception:
            pass

        entry = meta_cache.get(raw_key)
        if not isinstance(entry, dict):
            entry = {}
        entry["yearChecked"] = True
        if year_found:
            entry["year"] = year_found
            if rel_str and not entry.get("releaseDate"):
                entry["releaseDate"] = rel_str[:10]
            track_year[nkey] = year_found
        meta_cache[raw_key] = entry
        updated = True
        time.sleep(0.25)

    return updated


def compute_music_age(records, track_year, artist_median):
    decade_counts = Counter()
    year_counts = Counter()
    weighted_sum = 0
    matched = 0

    for rec in records:
        na = norm_text(rec["artist"])
        nt = norm_text(rec["track"])
        y = track_year.get(f"{na}|||{nt}")
        if y is None:
            y = artist_median.get(na)
        if y is None:
            continue
        matched += 1
        weighted_sum += y
        year_counts[y] += 1
        decade = f"{(y // 10) * 10}s"
        decade_counts[decade] += 1

    if matched == 0:
        return {
            "avgYear": None,
            "goldenYear": None,
            "goldenDecade": None,
            "matchedPlays": 0,
            "decades": [],
            "comment": "연도 매칭 데이터가 아직 부족합니다.",
        }

    avg_year = round(weighted_sum / matched)
    golden_year = year_counts.most_common(1)[0][0]
    golden_decade = decade_counts.most_common(1)[0][0]
    dec_order = sorted(decade_counts.keys())
    decades_list = [
        {
            "decade": d,
            "label": f"{d[:-1]}년대",
            "count": decade_counts[d],
            "pct": round(decade_counts[d] * 100 / matched),
        }
        for d in dec_order
    ]

    if avg_year <= 1999:
        comment = f"감성은 {avg_year}년 세기말 명곡 시대에 머물러 있어요 📼"
    elif avg_year <= 2009:
        comment = f"싸이월드·MP3 황금기({avg_year}년) 감성이 진하게 배어 있어요 🎧"
    elif avg_year <= 2019:
        comment = f"{avg_year}년대 세련된 명곡과 최신곡을 균형 있게 즐기는 타입 ✨"
    else:
        comment = f"평균 {avg_year}년! 가장 뜨거운 최신 트렌드를 달리는 리스너 🔥"

    return {
        "avgYear": avg_year,
        "goldenYear": golden_year,
        "goldenDecade": f"{golden_decade[:-1]}년대",
        "matchedPlays": matched,
        "decades": decades_list,
        "comment": comment,
    }


def compute_radar_stats(records, chart_track_keys):
    total = len(records)
    if total == 0:
        return {"scores": [], "badge": "🌱 데이터 수집 중", "summary": "기록이 쌓이면 6각형 능력치가 분석됩니다."}

    now_kst = datetime.now(KST)
    cutoff_30d = int((now_kst - timedelta(days=30)).timestamp())

    night_plays = 0
    weekend_plays = 0
    chart_hits = 0
    unique_tracks = set()
    unique_artists = set()
    active_days_30d = set()

    for rec in records:
        dt = datetime.fromtimestamp(rec["ts"], KST)
        if dt.hour >= 22 or dt.hour <= 4:
            night_plays += 1
        if dt.weekday() >= 5:
            weekend_plays += 1
        if rec["ts"] >= cutoff_30d:
            active_days_30d.add(dt.strftime("%Y-%m-%d"))

        na = norm_text(rec["artist"])
        nt = norm_text(rec["track"])
        unique_tracks.add(f"{na}|||{nt}")
        unique_artists.add(na)
        if f"{na}|||{nt}" in chart_track_keys or (len(nt) >= 3 and nt in chart_track_keys):
            chart_hits += 1

    night_score = min(100, round((night_plays / total) * 200))
    repeat_ratio = 1.0 - (len(unique_tracks) / total)
    obsession_score = min(100, max(10, round(repeat_ratio * 135)))
    explorer_score = min(100, max(10, round((len(unique_artists) / math.sqrt(total * 3.2)) * 45)))
    weekend_ratio = weekend_plays / total
    weekend_score = min(100, max(10, round((weekend_ratio / 0.55) * 100)))
    chart_score = min(100, max(5, round((chart_hits / total) * 220)))
    consistency_score = min(100, round((len(active_days_30d) / 30.0) * 100))

    scores = [
        {"key": "night", "label": "야행성", "value": night_score},
        {"key": "obsession", "label": "집착도", "value": obsession_score},
        {"key": "explorer", "label": "탐험력", "value": explorer_score},
        {"key": "weekend", "label": "주말형", "value": weekend_score},
        {"key": "trend", "label": "차트친화", "value": chart_score},
        {"key": "consistency", "label": "성실도", "value": consistency_score},
    ]

    top_stat = max(scores, key=lambda x: x["value"])["key"]
    badge_map = {
        "night": ("🌙 새벽 감성 올빼미", "밤과 새벽 시간에 음악 몰입도가 가장 높아요"),
        "obsession": ("🔁 한 곡 집착 장인", "꽂힌 곡은 끝까지 반복 재생하는 스타일이에요"),
        "explorer": ("🧭 사운드 콜럼버스", "다양한 아티스트와 신곡을 폭넓게 탐색해요"),
        "weekend": ("🎉 주말 폭발 리스너", "평일보다 주말에 음악과 함께하는 시간이 많아요"),
        "trend": ("🔥 차트 트렌드세터", "한·미·일 최신 인기 차트 흐름을 빠르게 챙겨 들어요"),
        "consistency": ("📅 매일 출석 개근상", "하루도 빠짐없이 꾸준히 음악을 듣는 성실파예요"),
    }
    badge, summary = badge_map.get(top_stat, ("🎧 올라운더 리스너", "모든 음악 능력치가 고르게 발달했어요"))

    return {"scores": scores, "badge": badge, "summary": summary}


def compute_artist_journeys(records):
    if not records:
        return []

    now_kst = datetime.now(KST)
    cutoff_30 = int((now_kst - timedelta(days=30)).timestamp())
    cutoff_60 = int((now_kst - timedelta(days=60)).timestamp())

    recent_months = []
    y, m = now_kst.year, now_kst.month
    for _ in range(6):
        recent_months.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    recent_months.reverse()

    by_artist = defaultdict(list)
    artist_display = {}
    for rec in records:
        na = norm_text(rec["artist"])
        if not na:
            continue
        by_artist[na].append(rec["ts"])
        artist_display[na] = rec["artist"]

    top_artists = sorted(by_artist.items(), key=lambda x: -len(x[1]))[:10]
    journeys = []

    for na, ts_list in top_artists:
        ts_list.sort()
        first_ts = ts_list[0]
        last_ts = ts_list[-1]
        first_date = datetime.fromtimestamp(first_ts, KST).strftime("%Y.%m.%d")
        last_date = datetime.fromtimestamp(last_ts, KST).strftime("%Y.%m.%d")

        month_counts = Counter(datetime.fromtimestamp(t, KST).strftime("%Y-%m") for t in ts_list)
        peak_ym, peak_cnt = month_counts.most_common(1)[0]

        recent_30 = sum(1 for t in ts_list if t >= cutoff_30)
        prev_30 = sum(1 for t in ts_list if cutoff_60 <= t < cutoff_30)
        days_since_last = max(0, (int(now_kst.timestamp()) - last_ts) // 86400)

        if first_ts >= cutoff_30:
            status, tone = "🚀 급입덕", "emerald"
        elif recent_30 == 0 and days_since_last >= 21:
            status, tone = "🧊 권태기", "sky"
        elif prev_30 == 0 and recent_30 >= 3:
            status, tone = "🔄 재입덕", "amber"
        elif recent_30 >= prev_30 and recent_30 > 0:
            status, tone = "🔥 현재진행형", "rose"
        else:
            status, tone = "🎧 잔잔한 애정", "slate"

        sparkline = [month_counts.get(ym, 0) for ym in recent_months]
        journeys.append({
            "artist": artist_display[na],
            "total": len(ts_list),
            "firstSeen": first_date,
            "lastSeen": last_date,
            "peakMonth": peak_ym,
            "peakCount": peak_cnt,
            "recent30d": recent_30,
            "prev30d": prev_30,
            "status": status,
            "tone": tone,
            "months": recent_months,
            "sparkline": sparkline,
        })

    return journeys


def compute_routines_and_combos(records):
    if not records:
        return {"openers": {"morning": [], "afternoon": [], "night": []}, "combos": []}

    slot_firsts = {}
    for rec in records:
        dt = datetime.fromtimestamp(rec["ts"], KST)
        h = dt.hour
        if 5 <= h <= 11:
            slot = "morning"
        elif 12 <= h <= 17:
            slot = "afternoon"
        else:
            slot = "night"
        day_key = (dt.strftime("%Y-%m-%d"), slot)
        if day_key not in slot_firsts:
            slot_firsts[day_key] = (rec["artist"], rec["track"])

    slot_counters = {"morning": Counter(), "afternoon": Counter(), "night": Counter()}
    for (_, slot), pair in slot_firsts.items():
        slot_counters[slot][pair] += 1

    openers = {}
    for slot in ("morning", "afternoon", "night"):
        openers[slot] = [
            {"artist": a, "track": t, "count": c}
            for (a, t), c in slot_counters[slot].most_common(3)
        ]

    combo_counter = Counter()
    for i in range(len(records) - 1):
        r1 = records[i]
        r2 = records[i + 1]
        gap = r2["ts"] - r1["ts"]
        if 0 < gap <= 600:
            k1 = (norm_text(r1["artist"]), norm_text(r1["track"]))
            k2 = (norm_text(r2["artist"]), norm_text(r2["track"]))
            if k1 != k2:
                combo_counter[(r1["artist"], r1["track"], r2["artist"], r2["track"])] += 1

    combos = [
        {"fromArtist": a1, "fromTrack": t1, "toArtist": a2, "toTrack": t2, "count": c}
        for (a1, t1, a2, t2), c in combo_counter.most_common(5)
        if c >= 2
    ]

    return {"openers": openers, "combos": combos}


def compute_chart_trends(chart_stats):
    all_meta = {}
    all_days = {}
    for path in sorted(glob.glob(os.path.join(HISTORY_DIR, "*.json"))):
        ydata = load_json(path, {})
        all_meta.update(ydata.get("meta") or {})
        all_days.update(ydata.get("days") or {})

    dates = sorted(all_days.keys())
    movers = {"kr": [], "us": [], "jp": []}
    compare_date = None
    latest_date = dates[-1] if dates else (chart_stats or {}).get("date")

    if len(dates) >= 2:
        latest_dt = datetime.strptime(latest_date, "%Y-%m-%d")
        target_dt = latest_dt - timedelta(days=7)
        past_candidates = [d for d in dates[:-1] if datetime.strptime(d, "%Y-%m-%d") <= target_dt]
        compare_date = past_candidates[-1] if past_candidates else dates[0]

        for code in ("kr", "us", "jp"):
            curr_ids = (all_days.get(latest_date) or {}).get(code) or []
            prev_ids = (all_days.get(compare_date) or {}).get(code) or []
            prev_rank = {vid: i for i, vid in enumerate(prev_ids, start=1)}

            jumps = []
            for rank, vid in enumerate(curr_ids, start=1):
                if vid in prev_rank:
                    delta = prev_rank[vid] - rank
                    if delta >= 3:
                        info = all_meta.get(vid) or {}
                        jumps.append({
                            "videoId": vid,
                            "artist": info.get("a", "알 수 없음"),
                            "track": info.get("t", vid),
                            "rank": rank,
                            "prevRank": prev_rank[vid],
                            "delta": delta,
                        })
            jumps.sort(key=lambda x: (-x["delta"], x["rank"]))
            movers[code] = jumps[:10]

    countries_obj = (chart_stats or {}).get("countries") or {}
    vid_entries = defaultdict(lambda: {"countries": {}, "artist": "", "track": "", "videoId": ""})
    chart_track_keys = set()

    for code in ("kr", "us", "jp"):
        rankings = ((countries_obj.get(code) or {}).get("daily") or {}).get("rankings") or []
        for it in rankings:
            vid = it.get("videoId") or ""
            artist = it.get("artist") or ""
            track = it.get("track") or ""
            rank = it.get("rank") or 999
            na, nt = norm_text(artist), norm_text(track)
            if na and nt:
                chart_track_keys.add(f"{na}|||{nt}")
            if len(nt) >= 3:
                chart_track_keys.add(nt)

            key = vid if vid else f"{na}|||{nt}"
            if not key:
                continue
            rec = vid_entries[key]
            rec["countries"][code] = rank
            if not rec["track"] or code == "kr":
                rec["artist"] = artist
                rec["track"] = track
                rec["videoId"] = vid

    global_hits = []
    for rec in vid_entries.values():
        if len(rec["countries"]) >= 2:
            avg_rank = sum(rec["countries"].values()) / len(rec["countries"])
            global_hits.append({
                "videoId": rec["videoId"],
                "artist": rec["artist"],
                "track": rec["track"],
                "ranks": rec["countries"],
                "countryCount": len(rec["countries"]),
                "avgRank": round(avg_rank, 1),
            })

    global_hits.sort(key=lambda x: (-x["countryCount"], x["avgRank"]))

    return {
        "latestDate": latest_date,
        "compareDate": compare_date,
        "movers": movers,
        "globalHits": global_hits[:15],
    }, chart_track_keys


def main():
    print("=== 음악 심층 인사이트(insights.json) 생성 시작 ===")
    users = get_target_users()
    raw_cache = load_json(RAW_CACHE_FILE, {})
    meta_cache = load_json(META_CACHE_FILE, {})
    melon_data = load_json(MELON_YEARLY_FILE, {})
    chart_stats = load_json(CHART_STATS_FILE, {})

    track_year, artist_median = build_year_lookup(melon_data, meta_cache)
    chart_trends, chart_track_keys = compute_chart_trends(chart_stats)

    out = {
        "updatedAt": datetime.now(KST).strftime("%Y-%m-%d %H:%M KST"),
        "chartTrends": chart_trends,
        "users": {},
    }

    meta_updated = False
    for user in users:
        records = load_user_listens(user, raw_cache)
        print(f"  - [{user}] 총 {len(records)}곡 분석 중...")
        if records:
            if enrich_years_with_itunes(records, track_year, meta_cache):
                meta_updated = True
        out["users"][user] = {
            "totalAnalyzed": len(records),
            "musicAge": compute_music_age(records, track_year, artist_median),
            "radar": compute_radar_stats(records, chart_track_keys),
            "artistJourneys": compute_artist_journeys(records),
            "routines": compute_routines_and_combos(records),
        }

    if meta_updated:
        save_json(META_CACHE_FILE, meta_cache)
        print(f"  - {META_CACHE_FILE} 발매 연도 캐시 갱신 완료")

    save_json(OUT_FILE, out)
    print(f"=== 완료! {OUT_FILE} 저장됨 (유저 {len(out['users'])}명, 글로벌 히트 {len(chart_trends['globalHits'])}곡) ===")


if __name__ == "__main__":
    main()
