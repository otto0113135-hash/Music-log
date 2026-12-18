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
DEFAULT_USERS = ["SaveOurSoul", "YongYong", "Nimu"]
RAW_USERS = os.environ.get("LB_USERS") or os.environ.get("LB_USER") or ""
USERS = []
_seen_users = set()
for _u in DEFAULT_USERS + [u.strip() for u in RAW_USERS.split(",") if u.strip()]:
    if _u and _u.lower() not in _seen_users:
        USERS.append(_u)
        _seen_users.add(_u.lower())
# ==============================================================================

ARCHIVE_FILE = "recap-archive.json"
RAW_CACHE_FILE = "recap-raw-cache.json"
META_CACHE_FILE = "recap-meta-cache.json"

MAX_NEW_META_LOOKUPS = int(os.environ.get("MAX_NEW_META_LOOKUPS", "300"))
MAX_LISTENS_PER_USER = int(os.environ.get("MAX_LISTENS_PER_USER", "50000"))

SESSION = requests.Session()
SESSION.headers.update({"User-Agent": "Music-log-Recap-Archiver/3.1"})

WEEKDAY_KR = ["월", "화", "수", "목", "금", "토", "일"]

TIME_MOOD_ZONES = [
    ("dawn", "새벽", "00~05시", range(0, 6), "🌙 새벽 감성 수집가", "모두가 잠든 고요한 새벽, 음악이 가장 깊은 위로가 되어준 시간"),
    ("morning", "아침", "06~11시", range(6, 12), "🌅 모닝 리듬 메이커", "하루의 시작을 깨우는 첫 비트, 상쾌하게 에너지를 채워준 아침"),
    ("afternoon", "오후", "12~17시", range(12, 18), "☀️ 데이타임 크루저", "분주한 오후의 공기를 나만의 템포로 바꿔준 낮의 플레이리스트"),
    ("night", "저녁·밤", "18~23시", range(18, 24), "🌃 나이트 무드 드리머", "하루의 피로를 내려놓고 내 취향에 온전히 몰입한 밤의 기록"),
]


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
        max_ts = None
        for _ in range(30):
            params = {"count": 100, "min_ts": latest_ts}
            if max_ts:
                params["max_ts"] = max_ts
            try:
                r = SESSION.get(base_url, params=params, timeout=20)
            except Exception as e:
                print(f"  [경고] {username} 증분 조회 네트워크 오류 ({e})")
                break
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
        max_ts = None
        while len(fetched) < MAX_LISTENS_PER_USER:
            params = {"count": 100}
            if max_ts:
                params["max_ts"] = max_ts
            try:
                r = SESSION.get(base_url, params=params, timeout=20)
            except Exception as e:
                print(f"  [경고] {username} 전체 조회 네트워크 오류 ({e})")
                break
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


def lookup_itunes_meta(meta_cache, artist, track, remaining_budget, want_preview=False):
    key = f"{artist.lower().strip()}|||{track.lower().strip()}"
    cached = meta_cache.get(key)
    if cached is not None:
        if not want_preview or "preview" in cached or remaining_budget <= 0:
            return cached, remaining_budget

    if remaining_budget <= 0:
        return cached or {"art": "", "genre": "", "preview": ""}, remaining_budget

    term = f"{artist} {track}".strip()
    art = (cached or {}).get("art") or ""
    genre = (cached or {}).get("genre") or ""
    preview = (cached or {}).get("preview") or ""
    for country in ("KR", "US"):
        try:
            r = SESSION.get(
                "https://itunes.apple.com/search",
                params={"term": term, "media": "music", "entity": "song", "country": country, "limit": 2},
                timeout=8,
            )
            if r.status_code == 200:
                results = r.json().get("results") or []
                if results:
                    first = results[0]
                    art_raw = first.get("artworkUrl100") or ""
                    if art_raw and not art:
                        art = art_raw.replace("100x100bb", "300x300bb")
                    if first.get("primaryGenreName") and not genre:
                        genre = first.get("primaryGenreName") or ""
                    if not preview:
                        for cand in results:
                            if cand.get("previewUrl"):
                                preview = cand["previewUrl"]
                                break
                    if (art or genre) and (not want_preview or preview):
                        break
        except Exception:
            pass
    meta_cache[key] = {"art": art, "genre": genre, "preview": preview}
    time.sleep(0.16)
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


def compute_period_milestones(sorted_asc_listens, period_type):
    if not sorted_asc_listens:
        return []
    if period_type == "weekly":
        play_targets = [25, 50, 100, 200]
    elif period_type == "monthly":
        play_targets = [50, 100, 250, 500, 1000]
    elif period_type == "quarterly":
        play_targets = [100, 300, 500, 1000, 2000, 3000]
    elif period_type == "halfyearly":
        play_targets = [100, 500, 1000, 2000, 3000, 5000]
    else:
        play_targets = [100, 500, 1000, 2500, 5000, 10000, 20000]

    out = []
    target_idx = 0
    cum_ms = 0
    for idx, row in enumerate(sorted_asc_listens, start=1):
        cum_ms += row["d"]
        while target_idx < len(play_targets) and idx >= play_targets[target_idx]:
            dt = datetime.fromtimestamp(row["ts"], tz=KST)
            out.append({
                "kind": "plays",
                "target": play_targets[target_idx],
                "label": f"{play_targets[target_idx]:,}곡 돌파",
                "date": dt.strftime("%Y.%m.%d"),
                "monthDay": f"{dt.month}월 {dt.day}일",
                "track": row["t"],
                "artist": row["a"],
                "cumMinutes": max(1, round(cum_ms / 60000)),
            })
            target_idx += 1
    return out[-5:]


def format_duration_mmss(ms):
    sec = max(1, round(ms / 1000))
    m, s = divmod(sec, 60)
    return f"{m}분 {s:02d}초" if m > 0 else f"{s}초"


def compute_consecutive_repeat(asc_listens):
    if len(asc_listens) < 2:
        return None
    best = None
    cur_key = None
    cur_count = 0
    cur_start_idx = 0
    cur_ms = 0

    for idx, row in enumerate(asc_listens):
        k = (row["a"].lower().strip(), row["t"].lower().strip())
        if k == cur_key:
            cur_count += 1
            cur_ms += row["d"]
        else:
            if cur_count >= 2:
                if best is None or cur_count > best["count"] or (cur_count == best["count"] and cur_ms > best["ms"]):
                    best = {
                        "count": cur_count,
                        "ms": cur_ms,
                        "start_row": asc_listens[cur_start_idx],
                        "end_row": asc_listens[idx - 1],
                    }
            cur_key = k
            cur_count = 1
            cur_start_idx = idx
            cur_ms = row["d"]

    if cur_count >= 2:
        if best is None or cur_count > best["count"] or (cur_count == best["count"] and cur_ms > best["ms"]):
            best = {
                "count": cur_count,
                "ms": cur_ms,
                "start_row": asc_listens[cur_start_idx],
                "end_row": asc_listens[-1],
            }
    return best


def build_monthly_race(
    asc_listens,
    top_artists,
    period_type,
    artist_stats=None,
    resolve_art_fn=None,
    cached_meta_fn=None,
):
    if not asc_listens or not top_artists:
        return None

    visible_count = 10 if period_type == "yearly" else 5
    max_pool = 24 if period_type == "yearly" else 14

    dts = [datetime.fromtimestamp(row["ts"], tz=KST) for row in asc_listens]
    unique_days = sorted({dt.date() for dt in dts})
    unique_weeks = sorted({dt.isocalendar()[:2] for dt in dts})
    unique_months = sorted({(dt.year, dt.month) for dt in dts})

    first_date = unique_days[0]
    last_date = unique_days[-1]
    span_days = (last_date - first_date).days + 1

    # 실제 데이터 기간에 맞춰 자동으로 세밀한 시간 단위 선택 (실제 첫 청취일 ~ 마지막 청취일)
    if period_type == "weekly":
        unit = "date" if len(unique_days) >= 2 else "hour_block"
    elif period_type == "monthly":
        if len(unique_days) >= 2 and len(unique_days) <= 14:
            unit = "date"
        elif len(unique_days) > 14:
            unit = "3day"
        else:
            unit = "hour_block"
    else:
        if len(unique_months) >= 5:
            unit = "month"
        elif len(unique_weeks) >= 4:
            unit = "iso_week"
        elif len(unique_days) >= 2:
            unit = "date" if len(unique_days) <= 16 else "3day"
        else:
            unit = "hour_block"

    # 전체 아티스트별 대소문자 통합 집계 + 스텝별 재생수 집계 (B안 실시간 진입·탈락 후보군용)
    all_step_counts = defaultdict(lambda: defaultdict(int))
    step_tracks = defaultdict(lambda: defaultdict(int))
    step_order_labels = {}
    step_short_labels = {}

    artist_total_plays = defaultdict(int)
    artist_total_ms = defaultdict(int)
    artist_name_votes = defaultdict(lambda: defaultdict(int))
    artist_track_counts = defaultdict(lambda: defaultdict(int))
    artist_caa = {}

    for row, dt in zip(asc_listens, dts):
        if unit == "month":
            sk = f"{dt.year}-{dt.month:02d}"
            slbl = f"{dt.month}월"
            short_lbl = f"{dt.month}월"
        elif unit == "iso_week":
            iso_y, iso_w, _ = dt.isocalendar()
            mon = datetime.fromisocalendar(iso_y, iso_w, 1).date()
            sun = mon + timedelta(days=6)
            sk = f"{iso_y}-W{iso_w:02d}"
            slbl = f"{mon.month}/{mon.day}~{sun.month}/{sun.day}"
            short_lbl = f"{mon.month}.{mon.day}"
        elif unit == "3day":
            bin_idx = (dt.date() - first_date).days // 3
            b_start = first_date + timedelta(days=bin_idx * 3)
            b_end = min(last_date, b_start + timedelta(days=2))
            sk = b_start.strftime("%Y-%m-%d")
            if b_start == b_end:
                slbl = f"{b_start.month}/{b_start.day}"
            elif b_start.month == b_end.month:
                slbl = f"{b_start.month}/{b_start.day}~{b_end.day}"
            else:
                slbl = f"{b_start.month}/{b_start.day}~{b_end.month}/{b_end.day}"
            short_lbl = f"{b_start.month}.{b_start.day}"
        elif unit == "date":
            sk = dt.strftime("%Y-%m-%d")
            slbl = f"{dt.month}/{dt.day}({WEEKDAY_KR[dt.weekday()]})"
            short_lbl = f"{dt.month}.{dt.day}"
        else:
            hb = (dt.hour // 3) * 3
            sk = f"{dt.strftime('%Y-%m-%d')}T{hb:02d}"
            slbl = f"{hb:02d}~{hb + 3:02d}시"
            short_lbl = f"{hb:02d}시"

        step_order_labels[sk] = slbl
        step_short_labels[sk] = short_lbl

        a_raw = row["a"]
        a_low = a_raw.lower()
        all_step_counts[sk][a_low] += 1
        artist_total_plays[a_low] += 1
        artist_total_ms[a_low] += row["d"]
        artist_name_votes[a_low][a_raw] += 1
        artist_track_counts[a_low][row["t"]] += 1
        if a_low not in artist_caa and row.get("ci"):
            artist_caa[a_low] = (row.get("cm") or "", row.get("ci") or "")
        step_tracks[sk][(a_raw, row["t"])] += 1

    ordered_keys = sorted(step_order_labels.keys())
    if len(ordered_keys) < 2:
        return None

    # 기존 top_artists(TOP 5) 정보 맵
    top5_by_low = {a["artist"].lower(): a for a in top_artists}

    # 대소문자별 대표 아티스트명 결정
    canonical_name = {}
    for a_low, votes in artist_name_votes.items():
        if a_low in top5_by_low:
            canonical_name[a_low] = top5_by_low[a_low]["artist"]
        else:
            canonical_name[a_low] = max(votes.items(), key=lambda kv: kv[1])[0]

    # 전체 아티스트 최종 순위 정렬
    final_ranked_lows = sorted(
        artist_total_plays.keys(),
        key=lambda k: (artist_total_plays[k], artist_total_ms[k], k),
        reverse=True,
    )
    final_rank_map = {k: idx + 1 for idx, k in enumerate(final_ranked_lows)}

    # 전체 아티스트 기준 누적 시뮬레이션 -> 단 한 구간이라도 실시간 Top visible_count에 진입한 아티스트 수집
    running_cum = defaultdict(int)
    best_rank_seen = {}
    steps_in_visible = defaultdict(int)
    ever_leader = set()
    step0_visible_set = set()

    for s_idx, sk in enumerate(ordered_keys):
        for a_low, cnt in all_step_counts[sk].items():
            running_cum[a_low] += cnt
        active_sorted = sorted(
            (k for k, v in running_cum.items() if v > 0),
            key=lambda k: (running_cum[k], artist_total_plays[k], artist_total_ms[k]),
            reverse=True,
        )
        top_slice = active_sorted[:visible_count]
        if s_idx == 0:
            step0_visible_set = set(top_slice)
        if top_slice:
            ever_leader.add(top_slice[0])
        for rank_idx, a_low in enumerate(top_slice, start=1):
            steps_in_visible[a_low] += 1
            if a_low not in best_rank_seen or rank_idx < best_rank_seen[a_low]:
                best_rank_seen[a_low] = rank_idx

    # B안 합집합 후보군: 최종 Top visible_count ∪ 기간 중 단 한 번이라도 Top visible_count 진입 아티스트
    final_top_lows = final_ranked_lows[:visible_count]
    final_top_set = set(final_top_lows)
    extra_union_lows = [k for k in best_rank_seen.keys() if k not in final_top_set]

    if len(final_top_lows) + len(extra_union_lows) > max_pool:
        extra_union_lows.sort(
            key=lambda k: (
                best_rank_seen.get(k, 999),
                -steps_in_visible.get(k, 0),
                -artist_total_plays.get(k, 0),
                -artist_total_ms.get(k, 0),
            )
        )
        extra_union_lows = extra_union_lows[: max(0, max_pool - len(final_top_lows))]

    selected_lows = sorted(
        set(final_top_lows) | set(extra_union_lows),
        key=lambda k: (artist_total_plays[k], artist_total_ms[k], k),
        reverse=True,
    )

    if not selected_lows:
        return None

    # 후보군 메타데이터(커버/대표곡/미리듣기) 해석
    contenders_out = []
    low_to_idx = {}
    for idx, a_low in enumerate(selected_lows):
        low_to_idx[a_low] = idx
        disp_name = canonical_name[a_low]
        best_track = (
            max(artist_track_counts[a_low].items(), key=lambda kv: kv[1])[0]
            if artist_track_counts[a_low]
            else ""
        )
        art = ""
        prev_url = ""

        if a_low in top5_by_low:
            t5 = top5_by_low[a_low]
            art = t5.get("artwork") or ""
            prev_url = t5.get("previewUrl") or ""
            if t5.get("topTrack"):
                best_track = t5["topTrack"]
        else:
            cm, ci = artist_caa.get(a_low, ("", ""))
            # 최종 Top visible_count(연간 6~10위) 또는 중간 1위 경험자는 커버+30초 미리듣기까지 확보
            should_lookup = (a_low in final_top_set) or (a_low in ever_leader)
            if should_lookup and resolve_art_fn is not None and best_track:
                art, _, prev_url = resolve_art_fn(disp_name, best_track, cm, ci, want_preview=True)
            else:
                if cached_meta_fn is not None and best_track:
                    art, prev_url = cached_meta_fn(disp_name, best_track)
                if not art and cm and ci:
                    art = f"https://coverartarchive.org/release/{cm}/{ci}-250.jpg"

        contenders_out.append({
            "artist": disp_name,
            "artwork": art,
            "finalPlays": artist_total_plays[a_low],
            "finalRank": final_rank_map.get(a_low, idx + 1),
            "colorIdx": idx,
            "topTrack": best_track,
            "previewUrl": prev_url,
        })

    contender_names = [c["artist"] for c in contenders_out]
    n_contenders = len(contenders_out)
    cum = [0] * n_contenders
    steps = []
    prev_leader = None
    prev_leader_idx = None
    lead_changes = 0
    leader_step_counts = defaultdict(int)

    for sk in ordered_keys:
        sc = [0] * n_contenders
        for a_low, cnt in all_step_counts[sk].items():
            ci = low_to_idx.get(a_low)
            if ci is not None:
                sc[ci] += cnt
        for i in range(n_contenders):
            cum[i] += sc[i]
        best_val = max(cum) if cum else 0
        if best_val > 0:
            tied_indices = [i for i, v in enumerate(cum) if v == best_val]
            # 동률일 때는 기존 선두를 유지해 불필요한 가짜 선두 교체 카운트를 방지
            if prev_leader_idx is not None and prev_leader_idx in tied_indices:
                best_i = prev_leader_idx
            else:
                best_i = tied_indices[0]
        else:
            best_i = 0
        leader_name = contender_names[best_i]
        if prev_leader is not None and leader_name != prev_leader and best_val > 0:
            lead_changes += 1
        if best_val > 0:
            prev_leader = leader_name
            prev_leader_idx = best_i
            leader_step_counts[leader_name] += 1

        # 날짜 단위일 때는 key(YYYY-MM-DD)에서 날짜·요일 라벨을 엄격히 재검증해 불일치 방지
        step_lbl = step_order_labels[sk]
        step_short = step_short_labels[sk]
        if unit == "date":
            try:
                sk_dt = datetime.strptime(sk, "%Y-%m-%d").date()
                step_lbl = f"{sk_dt.month}/{sk_dt.day}({WEEKDAY_KR[sk_dt.weekday()]})"
                step_short = f"{sk_dt.month}.{sk_dt.day}"
            except Exception:
                pass

        # 동률 시 후보군 소속·총 재생수·곡명 순으로 결정론적 1위곡 선택
        if step_tracks[sk]:
            top_tk = max(
                step_tracks[sk].items(),
                key=lambda kv: (
                    kv[1],
                    1 if kv[0][0].lower() in low_to_idx else 0,
                    artist_total_plays.get(kv[0][0].lower(), 0),
                    kv[0][1],
                ),
            )[0]
        else:
            top_tk = ("", "")

        steps.append({
            "key": sk,
            "label": step_lbl,
            "shortLabel": step_short,
            "leader": leader_name,
            "leaderIdx": best_i,
            "leaderPlays": best_val,
            "topTrack": top_tk[1],
            "topTrackArtist": top_tk[0],
            "cumulative": list(cum),
            "stepPlays": list(sc),
        })

    final_winner_low = selected_lows[0]
    final_winner = contender_names[0]
    first_leader = steps[0]["leader"]
    comeback_artist = final_winner if (first_leader != final_winner and lead_changes > 0) else ""
    darkhorse_winner = (final_winner_low not in step0_visible_set) and (len(steps) >= 2)
    eff_visible = min(visible_count, n_contenders)

    return {
        "unit": unit,
        "visibleCount": eff_visible,
        "poolCount": n_contenders,
        "startDate": f"{first_date.month}.{first_date.day}",
        "endDate": f"{last_date.month}.{last_date.day}",
        "spanDays": span_days,
        "contenders": contenders_out,
        "steps": steps,
        "leadChanges": lead_changes,
        "comebackArtist": comeback_artist,
        "darkhorseWinner": darkhorse_winner,
        "dominantWinner": final_winner,
        "dominanceSteps": leader_step_counts.get(final_winner, 0),
    }

def build_period_summary(key, label, sub_label, listens, meta_cache, budget_box, period_type="yearly"):
    total_plays = len(listens)
    total_ms = sum(x["d"] for x in listens)
    total_minutes = max(1, round(total_ms / 60000)) if total_plays > 0 else 0

    asc_listens = sorted(listens, key=lambda x: x["ts"])

    track_stats = defaultdict(lambda: {
        "plays": 0, "ms": 0, "cm": "", "ci": "", "artist": "", "track": "", "album": "",
        "by_day": defaultdict(int), "by_bucket": defaultdict(int),
    })
    artist_stats = defaultdict(lambda: {
        "plays": 0, "ms": 0, "sample_track": "", "cm": "", "ci": "",
        "first_ts": 0, "tracks": defaultdict(int),
    })
    album_stats = defaultdict(lambda: {
        "plays": 0, "ms": 0, "album": "", "artist": "", "cm": "", "ci": "",
        "tracks": defaultdict(int),
    })
    artist_dates = defaultdict(set)
    day_stats = defaultdict(lambda: {
        "plays": 0, "ms": 0, "tracks": defaultdict(int), "hourly": [0] * 24,
    })
    week_stats = defaultdict(lambda: {"plays": 0, "ms": 0, "tracks": defaultdict(int), "iso_y": 0, "iso_w": 0})
    month_buckets = defaultdict(lambda: defaultdict(lambda: {"plays": 0, "ms": 0, "cm": "", "ci": "", "artist": "", "track": ""}))
    month_week_buckets = defaultdict(lambda: defaultdict(lambda: {"plays": 0, "ms": 0, "cm": "", "ci": "", "artist": "", "track": ""}))
    zone_tracks = {z[0]: defaultdict(int) for z in TIME_MOOD_ZONES}
    zone_plays = {z[0]: 0 for z in TIME_MOOD_ZONES}

    date_set = set()
    hourly = [0] * 24
    weekday = [0] * 7

    longest_track_row = None
    shortest_track_row = None

    for row in asc_listens:
        dt = datetime.fromtimestamp(row["ts"], tz=KST)
        dk = dt.strftime("%Y-%m-%d")
        date_set.add(dk)
        hourly[dt.hour] += 1
        weekday[dt.weekday()] += 1

        a = row["a"]
        t = row["t"]
        al = row.get("al") or ""
        d = row["d"]

        if longest_track_row is None or d > longest_track_row["d"]:
            longest_track_row = row
        if d >= 30000 and (shortest_track_row is None or d < shortest_track_row["d"]):
            shortest_track_row = row

        for z_key, _, _, z_hours, _, _ in TIME_MOOD_ZONES:
            if dt.hour in z_hours:
                zone_plays[z_key] += 1
                zone_tracks[z_key][(a, t)] += 1
                break

        if period_type == "weekly":
            b_key = f"{dt.weekday()}_{WEEKDAY_KR[dt.weekday()]}"
        elif period_type == "monthly":
            w_idx = min(5, (dt.day - 1) // 7 + 1)
            b_key = f"{w_idx}_{w_idx}주"
        else:
            b_key = f"{dt.month:02d}_{dt.month}월"

        tk = (a, t)
        ts_entry = track_stats[tk]
        ts_entry["plays"] += 1
        ts_entry["ms"] += d
        ts_entry["artist"] = a
        ts_entry["track"] = t
        if not ts_entry["album"] and al:
            ts_entry["album"] = al
        if not ts_entry["ci"] and row.get("ci"):
            ts_entry["cm"] = row["cm"]
            ts_entry["ci"] = row["ci"]
        ts_entry["by_day"][dk] += 1
        ts_entry["by_bucket"][b_key] += 1

        as_entry = artist_stats[a]
        as_entry["plays"] += 1
        as_entry["ms"] += d
        as_entry["tracks"][t] += 1
        if as_entry["first_ts"] == 0 or row["ts"] < as_entry["first_ts"]:
            as_entry["first_ts"] = row["ts"]
        if not as_entry["sample_track"]:
            as_entry["sample_track"] = t
        if not as_entry["ci"] and row.get("ci"):
            as_entry["cm"] = row["cm"]
            as_entry["ci"] = row["ci"]
        artist_dates[a].add(dk)

        if al:
            alk = (a.lower(), al.lower())
            al_entry = album_stats[alk]
            al_entry["plays"] += 1
            al_entry["ms"] += d
            al_entry["album"] = al
            al_entry["artist"] = a
            al_entry["tracks"][t] += 1
            if not al_entry["ci"] and row.get("ci"):
                al_entry["cm"] = row["cm"]
                al_entry["ci"] = row["ci"]

        ds = day_stats[dk]
        ds["plays"] += 1
        ds["ms"] += d
        ds["tracks"][tk] += 1
        ds["hourly"][dt.hour] += 1

        iso_y, iso_w, _ = dt.isocalendar()
        wk_key = f"{iso_y}-W{iso_w:02d}"
        ws = week_stats[wk_key]
        ws["plays"] += 1
        ws["ms"] += d
        ws["iso_y"] = iso_y
        ws["iso_w"] = iso_w
        ws["tracks"][tk] += 1

        ym_key = f"{dt.year}-{dt.month:02d}"
        mb = month_buckets[ym_key][tk]
        mb["plays"] += 1
        mb["ms"] += d
        mb["artist"] = a
        mb["track"] = t
        if not mb["ci"] and row.get("ci"):
            mb["cm"] = row["cm"]
            mb["ci"] = row["ci"]

        if period_type == "monthly":
            w_idx = min(5, (dt.day - 1) // 7 + 1)
            wb = month_week_buckets[w_idx][tk]
            wb["plays"] += 1
            wb["ms"] += d
            wb["artist"] = a
            wb["track"] = t
            if not wb["ci"] and row.get("ci"):
                wb["cm"] = row["cm"]
                wb["ci"] = row["ci"]

    sorted_dates = sorted(date_set)
    longest_streak = compute_longest_streak(sorted_dates)

    top_n_limit = 10 if period_type == "weekly" else (15 if period_type == "monthly" else 20)
    ranked_tracks = sorted(track_stats.values(), key=lambda x: (x["plays"], x["ms"]), reverse=True)
    top_tracks_raw = ranked_tracks[:top_n_limit]
    top_artists_raw = sorted(artist_stats.items(), key=lambda kv: (kv[1]["plays"], kv[1]["ms"]), reverse=True)[:5]
    top_albums_raw = sorted(album_stats.values(), key=lambda x: (x["plays"], x["ms"]), reverse=True)[:5]

    def resolve_art_and_meta(artist, track, cm="", ci="", want_preview=False):
        meta, budget_box[0] = lookup_itunes_meta(meta_cache, artist, track, budget_box[0], want_preview=want_preview)
        art = meta.get("art") or (f"https://coverartarchive.org/release/{cm}/{ci}-250.jpg" if cm and ci else "")
        return art, meta.get("genre") or "", meta.get("preview") or ""

    def cached_meta_only(artist, track):
        mk = f"{artist.lower().strip()}|||{track.lower().strip()}"
        m = meta_cache.get(mk) or {}
        return m.get("art") or "", m.get("preview") or ""

    if period_type == "weekly":
        bucket_axes = [(f"{i}_{WEEKDAY_KR[i]}", WEEKDAY_KR[i]) for i in range(7)]
    elif period_type == "monthly":
        bucket_axes = [(f"{w}_{w}주", f"{w}주") for w in range(1, 6)]
    else:
        present_months = sorted({int(ym.split("-")[1]) for ym in month_buckets.keys()})
        bucket_axes = [(f"{m:02d}_{m}월", f"{m}월") for m in present_months]

    top_tracks_20 = []
    for idx, item in enumerate(top_tracks_raw):
        want_prev = idx < 5
        art, _, prev_url = resolve_art_and_meta(item["artist"], item["track"], item["cm"], item["ci"], want_preview=want_prev)
        day_items = item["by_day"].items()
        max_day_date, max_day_plays = max(day_items, key=lambda kv: (kv[1], kv[0])) if day_items else ("", 0)
        t_streak = compute_longest_streak(sorted(item["by_day"].keys()))
        buckets = [{"label": lbl, "plays": item["by_bucket"].get(bk, 0)} for bk, lbl in bucket_axes]
        top_tracks_20.append({
            "track": item["track"],
            "artist": item["artist"],
            "album": item["album"],
            "plays": item["plays"],
            "minutes": max(1, round(item["ms"] / 60000)),
            "artwork": art,
            "previewUrl": prev_url,
            "maxDayPlays": max_day_plays,
            "maxDayDate": max_day_date,
            "longestStreakDays": t_streak,
            "buckets": buckets,
        })

    top_tracks = [
        {
            "track": x["track"],
            "artist": x["artist"],
            "album": x["album"],
            "plays": x["plays"],
            "minutes": x["minutes"],
            "artwork": x["artwork"],
            "previewUrl": x["previewUrl"],
            "maxDayPlays": x["maxDayPlays"],
            "maxDayDate": x["maxDayDate"],
            "longestStreakDays": x["longestStreakDays"],
        }
        for x in top_tracks_20[:5]
    ]

    top_artists = []
    for idx, (artist_name, info) in enumerate(top_artists_raw):
        best_track = max(info["tracks"].items(), key=lambda kv: kv[1])[0] if info["tracks"] else info["sample_track"]
        art, _, prev_url = resolve_art_and_meta(artist_name, best_track, info["cm"], info["ci"], want_preview=(idx < 5))
        first_dt = datetime.fromtimestamp(info["first_ts"], tz=KST) if info["first_ts"] else None
        top_artists.append({
            "artist": artist_name,
            "plays": info["plays"],
            "minutes": max(1, round(info["ms"] / 60000)),
            "sharePct": round((info["plays"] / max(1, total_plays)) * 100),
            "artwork": art,
            "topTrack": best_track,
            "previewUrl": prev_url,
            "uniqueTracks": len(info["tracks"]),
            "activeDays": len(artist_dates[artist_name]),
            "firstListenDate": first_dt.strftime("%Y.%m.%d") if first_dt else "",
        })

    top_albums = []
    for idx, al_item in enumerate(top_albums_raw):
        best_t = max(al_item["tracks"].items(), key=lambda kv: kv[1])[0] if al_item["tracks"] else al_item["album"]
        art, _, prev_url = resolve_art_and_meta(al_item["artist"], best_t, al_item["cm"], al_item["ci"], want_preview=(idx < 5))
        top_albums.append({
            "album": al_item["album"],
            "artist": al_item["artist"],
            "plays": al_item["plays"],
            "minutes": max(1, round(al_item["ms"] / 60000)),
            "trackCount": len(al_item["tracks"]),
            "topTrack": best_t,
            "artwork": art,
            "previewUrl": prev_url,
        })

    first_track = None
    last_track = None
    if asc_listens:
        f0 = asc_listens[0]
        fdt = datetime.fromtimestamp(f0["ts"], tz=KST)
        f_art, _, f_prev = resolve_art_and_meta(f0["a"], f0["t"], f0["cm"], f0["ci"], want_preview=True)
        first_track = {
            "track": f0["t"],
            "artist": f0["a"],
            "album": f0.get("al") or "",
            "timestamp": f0["ts"],
            "dateLabel": f"{fdt.year}년 {fdt.month}월 {fdt.day}일",
            "timeLabel": fdt.strftime("%H:%M"),
            "artwork": f_art,
            "previewUrl": f_prev,
        }
        l0 = asc_listens[-1]
        ldt = datetime.fromtimestamp(l0["ts"], tz=KST)
        l_art, _, l_prev = resolve_art_and_meta(l0["a"], l0["t"], l0["cm"], l0["ci"], want_preview=True)
        last_track = {
            "track": l0["t"],
            "artist": l0["a"],
            "album": l0.get("al") or "",
            "timestamp": l0["ts"],
            "dateLabel": f"{ldt.year}년 {ldt.month}월 {ldt.day}일",
            "timeLabel": ldt.strftime("%H:%M"),
            "artwork": l_art,
            "previewUrl": l_prev,
        }

    busiest_day = None
    binge_day = None
    active_days_count = max(1, len(sorted_dates))
    avg_daily_plays = round(total_plays / active_days_count, 1) if total_plays > 0 else 0.0

    if day_stats:
        bd_key, bd_val = max(day_stats.items(), key=lambda kv: (kv[1]["plays"], kv[1]["ms"]))
        bd_dt = datetime.strptime(bd_key, "%Y-%m-%d")
        bd_ranked = sorted(bd_val["tracks"].items(), key=lambda kv: kv[1], reverse=True)
        bd_top_tk, bd_top_cnt = bd_ranked[0]
        bd_art, bd_prev = cached_meta_only(bd_top_tk[0], bd_top_tk[1])
        bd_mins = max(1, round(bd_val["ms"] / 60000))
        bd_peak_h = bd_val["hourly"].index(max(bd_val["hourly"]))
        bd_peak_h_plays = bd_val["hourly"][bd_peak_h]

        busiest_day = {
            "date": bd_key,
            "label": f"{bd_dt.month}월 {bd_dt.day}일 ({WEEKDAY_KR[bd_dt.weekday()]})",
            "plays": bd_val["plays"],
            "minutes": bd_mins,
            "topArtist": bd_top_tk[0],
            "topTrack": bd_top_tk[1],
            "artwork": bd_art,
            "previewUrl": bd_prev,
        }
        binge_day = {
            "date": bd_key,
            "label": busiest_day["label"],
            "plays": bd_val["plays"],
            "minutes": bd_mins,
            "hours": round(bd_mins / 60.0, 1),
            "avgDailyPlays": avg_daily_plays,
            "ratioToAvg": round(bd_val["plays"] / max(0.5, avg_daily_plays), 1),
            "peakHour": bd_peak_h,
            "peakHourPlays": bd_peak_h_plays,
            "uniqueTracks": len(bd_val["tracks"]),
            "topArtist": bd_top_tk[0],
            "topTrack": bd_top_tk[1],
            "topTrackPlays": bd_top_cnt,
            "artwork": bd_art,
            "previewUrl": bd_prev,
            "top3Tracks": [
                {"artist": tk[0], "track": tk[1], "plays": cnt}
                for tk, cnt in bd_ranked[:3]
            ],
        }

    consec_raw = compute_consecutive_repeat(asc_listens)
    consec_obj = None
    if consec_raw:
        sr = consec_raw["start_row"]
        er = consec_raw["end_row"]
        sdt = datetime.fromtimestamp(sr["ts"], tz=KST)
        edt = datetime.fromtimestamp(er["ts"], tz=KST)
        c_art, _, c_prev = resolve_art_and_meta(sr["a"], sr["t"], sr.get("cm", ""), sr.get("ci", ""), want_preview=True)
        consec_obj = {
            "track": sr["t"],
            "artist": sr["a"],
            "count": consec_raw["count"],
            "date": sdt.strftime("%Y-%m-%d"),
            "dateLabel": f"{sdt.month}월 {sdt.day}일 ({WEEKDAY_KR[sdt.weekday()]})",
            "timeRange": f"{sdt.strftime('%H:%M')} ~ {edt.strftime('%H:%M')}",
            "totalMinutes": max(1, round(consec_raw["ms"] / 60000)),
            "artwork": c_art,
            "previewUrl": c_prev,
        }

    single_day_best = None
    for ts_item in ranked_tracks[:50]:
        if ts_item["by_day"]:
            d_date, d_cnt = max(ts_item["by_day"].items(), key=lambda kv: (kv[1], kv[0]))
            if single_day_best is None or d_cnt > single_day_best["plays"]:
                s_dt = datetime.strptime(d_date, "%Y-%m-%d")
                s_art, s_prev = cached_meta_only(ts_item["artist"], ts_item["track"])
                single_day_best = {
                    "track": ts_item["track"],
                    "artist": ts_item["artist"],
                    "plays": d_cnt,
                    "date": d_date,
                    "dateLabel": f"{s_dt.month}월 {s_dt.day}일 ({WEEKDAY_KR[s_dt.weekday()]})",
                    "artwork": s_art,
                    "previewUrl": s_prev,
                }

    repeat_tracks_count = sum(1 for v in track_stats.values() if v["plays"] >= 2)
    one_hit_tracks_count = sum(1 for v in track_stats.values() if v["plays"] == 1)
    repeat_streak = {
        "consecutive": consec_obj,
        "singleDayMax": single_day_best,
        "repeatTracksCount": repeat_tracks_count,
        "oneHitTracksCount": one_hit_tracks_count,
    }

    busiest_week = None
    if week_stats and period_type in ("quarterly", "halfyearly", "yearly"):
        bw_key, bw_val = max(week_stats.items(), key=lambda kv: (kv[1]["plays"], kv[1]["ms"]))
        mon = datetime.fromisocalendar(bw_val["iso_y"], bw_val["iso_w"], 1).date()
        sun = mon + timedelta(days=6)
        bw_top_tk = max(bw_val["tracks"].items(), key=lambda kv: kv[1])[0]
        bw_art, bw_prev = cached_meta_only(bw_top_tk[0], bw_top_tk[1])
        busiest_week = {
            "key": bw_key,
            "label": f"{bw_val['iso_w']}주차",
            "subLabel": f"{mon.strftime('%m.%d')} ~ {sun.strftime('%m.%d')}",
            "plays": bw_val["plays"],
            "minutes": max(1, round(bw_val["ms"] / 60000)),
            "topArtist": bw_top_tk[0],
            "topTrack": bw_top_tk[1],
            "artwork": bw_art,
            "previewUrl": bw_prev,
        }

    zones_out = []
    dom_zone_tuple = TIME_MOOD_ZONES[0]
    dom_zone_plays = -1
    for z_tuple in TIME_MOOD_ZONES:
        z_key, z_lbl, z_range, _, _, _ = z_tuple
        zp = zone_plays[z_key]
        if zp > dom_zone_plays:
            dom_zone_plays = zp
            dom_zone_tuple = z_tuple
        zt_map = zone_tracks[z_key]
        if zt_map:
            z_top_tk, z_top_cnt = max(zt_map.items(), key=lambda kv: kv[1])
            z_art, z_prev = cached_meta_only(z_top_tk[0], z_top_tk[1])
        else:
            z_top_tk, z_top_cnt, z_art, z_prev = ("", ""), 0, "", ""
        zones_out.append({
            "key": z_key,
            "label": z_lbl,
            "range": z_range,
            "plays": zp,
            "pct": round((zp / max(1, total_plays)) * 100),
            "topArtist": z_top_tk[0],
            "topTrack": z_top_tk[1],
            "topTrackPlays": z_top_cnt,
            "artwork": z_art,
            "previewUrl": z_prev,
        })

    weekend_plays = weekday[5] + weekday[6]
    night_owl_plays = sum(hourly[22:24]) + sum(hourly[0:5])
    time_mood = {
        "dominant": dom_zone_tuple[0],
        "dominantLabel": dom_zone_tuple[1],
        "dominantRange": dom_zone_tuple[2],
        "moodTitle": dom_zone_tuple[4],
        "moodPoem": dom_zone_tuple[5],
        "weekendPct": round((weekend_plays / max(1, total_plays)) * 100),
        "weekdayPct": 100 - round((weekend_plays / max(1, total_plays)) * 100),
        "nightOwlPct": round((night_owl_plays / max(1, total_plays)) * 100),
        "zones": zones_out,
    }

    monthly_race = build_monthly_race(
        asc_listens,
        top_artists,
        period_type,
        artist_stats=artist_stats,
        resolve_art_fn=resolve_art_and_meta,
        cached_meta_fn=cached_meta_only,
    )

    avg_track_sec = round((total_ms / max(1, total_plays)) / 1000) if total_plays > 0 else 210
    top_track_share_pct = round((top_tracks[0]["plays"] / max(1, total_plays)) * 100) if top_tracks else 0
    top_artist_conc_pct = sum(a["sharePct"] for a in top_artists[:3]) if top_artists else 0
    tmi_stats = {
        "avgPlaysPerActiveDay": avg_daily_plays,
        "avgTrackSec": avg_track_sec,
        "avgTrackLabel": format_duration_mmss(avg_track_sec * 1000),
        "nightOwlPct": time_mood["nightOwlPct"],
        "weekendPct": time_mood["weekendPct"],
        "oneHitTracksCount": one_hit_tracks_count,
        "oneHitPct": round((one_hit_tracks_count / max(1, len(track_stats))) * 100),
        "topTrackSharePct": top_track_share_pct,
        "top3ArtistsPct": min(100, top_artist_conc_pct),
        "longestTrack": {
            "track": longest_track_row["t"],
            "artist": longest_track_row["a"],
            "seconds": round(longest_track_row["d"] / 1000),
            "durationLabel": format_duration_mmss(longest_track_row["d"]),
        } if longest_track_row else None,
        "shortestTrack": {
            "track": shortest_track_row["t"],
            "artist": shortest_track_row["a"],
            "seconds": round(shortest_track_row["d"] / 1000),
            "durationLabel": format_duration_mmss(shortest_track_row["d"]),
        } if shortest_track_row else None,
    }

    monthly_top_tracks = []
    if period_type in ("quarterly", "halfyearly", "yearly"):
        for ym_key in sorted(month_buckets.keys()):
            best_m = max(month_buckets[ym_key].values(), key=lambda x: (x["plays"], x["ms"]))
            m_num = int(ym_key.split("-")[1])
            m_art, _, m_prev = resolve_art_and_meta(best_m["artist"], best_m["track"], best_m["cm"], best_m["ci"], want_preview=True)
            monthly_top_tracks.append({
                "key": ym_key,
                "month": m_num,
                "label": f"{m_num}월",
                "track": best_m["track"],
                "artist": best_m["artist"],
                "plays": best_m["plays"],
                "minutes": max(1, round(best_m["ms"] / 60000)),
                "artwork": m_art,
                "previewUrl": m_prev,
            })
    elif period_type == "monthly":
        for w_idx in sorted(month_week_buckets.keys()):
            best_w = max(month_week_buckets[w_idx].values(), key=lambda x: (x["plays"], x["ms"]))
            w_art, _, w_prev = resolve_art_and_meta(best_w["artist"], best_w["track"], best_w["cm"], best_w["ci"], want_preview=True)
            monthly_top_tracks.append({
                "key": f"{key}-W{w_idx}",
                "month": w_idx,
                "label": f"{w_idx}주차",
                "track": best_w["track"],
                "artist": best_w["artist"],
                "plays": best_w["plays"],
                "minutes": max(1, round(best_w["ms"] / 60000)),
                "artwork": w_art,
                "previewUrl": w_prev,
            })

    genre_counts = defaultdict(int)
    genre_tracks = defaultdict(lambda: defaultdict(int))
    for item in ranked_tracks[:20]:
        _, _, _ = resolve_art_and_meta(item["artist"], item["track"], item["cm"], item["ci"], want_preview=False)

    total_genre_plays = 0
    for row in listens:
        mk = f"{row['a'].lower().strip()}|||{row['t'].lower().strip()}"
        g = (meta_cache.get(mk) or {}).get("genre") or ""
        if g:
            genre_counts[g] += 1
            genre_tracks[g][(row["a"], row["t"])] += 1
            total_genre_plays += 1

    top_genres = []
    if total_genre_plays > 0:
        for g_name, g_cnt in sorted(genre_counts.items(), key=lambda kv: kv[1], reverse=True)[:5]:
            best_gtk = max(genre_tracks[g_name].items(), key=lambda kv: kv[1])[0] if genre_tracks[g_name] else ("", "")
            g_art, g_prev = cached_meta_only(best_gtk[0], best_gtk[1]) if best_gtk[0] else ("", "")
            top_genres.append({
                "genre": g_name,
                "plays": g_cnt,
                "pct": max(1, round((g_cnt / total_genre_plays) * 100)),
                "sampleArtist": best_gtk[0],
                "sampleTrack": best_gtk[1],
                "artwork": g_art,
                "previewUrl": g_prev,
            })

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
    repeat_rate_pct = max(0, min(100, round((1.0 - (len(track_stats) / max(1, total_plays))) * 100)))
    milestones = compute_period_milestones(asc_listens, period_type)

    return {
        "key": key,
        "periodType": period_type,
        "label": label,
        "subLabel": sub_label,
        "totalMinutes": total_minutes,
        "totalPlays": total_plays,
        "uniqueTracks": len(track_stats),
        "uniqueArtists": len(artist_stats),
        "activeDays": len(sorted_dates),
        "longestStreak": longest_streak,
        "repeatRatePct": repeat_rate_pct,
        "firstTrack": first_track,
        "lastTrack": last_track,
        "busiestDay": busiest_day,
        "bingeDay": binge_day,
        "repeatStreak": repeat_streak,
        "busiestWeek": busiest_week,
        "timeMood": time_mood,
        "monthlyRace": monthly_race,
        "tmiStats": tmi_stats,
        "hourly": hourly,
        "weekday": weekday,
        "milestones": milestones,
        "topTracks": top_tracks,
        "topTracks20": top_tracks_20,
        "topAlbums": top_albums,
        "topArtists": top_artists,
        "topGenres": top_genres,
        "topArtistCalendar": top_artist_cal,
        "monthlyTopTracks": monthly_top_tracks,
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
                "totalMinutes": prev_obj.get("totalMinutes", 0),
                "totalPlays": prev_obj.get("totalPlays", 0),
                "topArtists": prev_obj["topArtists"][:5],
            }
        else:
            period_dict[k]["prev"] = None


QUARTER_RANGES = {
    1: ("01.01", "03.31"),
    2: ("04.01", "06.30"),
    3: ("07.01", "09.30"),
    4: ("10.01", "12.31"),
}

HALF_RANGES = {
    1: ("상반기", "01.01", "06.30"),
    2: ("하반기", "07.01", "12.31"),
}


def build_user_recaps(listens, meta_cache, budget_box):
    by_year = defaultdict(list)
    by_half = defaultdict(list)
    by_quarter = defaultdict(list)
    by_month = defaultdict(list)
    by_week = defaultdict(list)

    for row in listens:
        dt = datetime.fromtimestamp(row["ts"], tz=KST)
        y_key = f"{dt.year}"
        h_num = 1 if dt.month <= 6 else 2
        h_key = f"{dt.year}-H{h_num}"
        q_num = (dt.month - 1) // 3 + 1
        q_key = f"{dt.year}-Q{q_num}"
        m_key = f"{dt.year}-{dt.month:02d}"
        iso_y, iso_w, _ = dt.isocalendar()
        w_key = f"{iso_y}-W{iso_w:02d}"

        by_year[y_key].append(row)
        by_half[h_key].append(row)
        by_quarter[q_key].append(row)
        by_month[m_key].append(row)
        by_week[w_key].append(row)

    yearly = {}
    for k in sorted(by_year.keys(), reverse=True):
        yearly[k] = build_period_summary(
            k, f"{k}년", f"{k}.01.01 ~ {k}.12.31", by_year[k], meta_cache, budget_box, period_type="yearly"
        )

    halfyearly = {}
    for k in sorted(by_half.keys(), reverse=True):
        y_s, h_s = k.split("-H")
        h_name, s_md, e_md = HALF_RANGES[int(h_s)]
        halfyearly[k] = build_period_summary(
            k, f"{y_s}년 {h_name}", f"{y_s}.{s_md} ~ {y_s}.{e_md}", by_half[k], meta_cache, budget_box, period_type="halfyearly"
        )

    quarterly = {}
    for k in sorted(by_quarter.keys(), reverse=True):
        y_s, q_s = k.split("-Q")
        s_md, e_md = QUARTER_RANGES[int(q_s)]
        quarterly[k] = build_period_summary(
            k, f"{y_s}년 {int(q_s)}분기", f"{y_s}.{s_md} ~ {y_s}.{e_md}", by_quarter[k], meta_cache, budget_box, period_type="quarterly"
        )

    monthly = {}
    for k in sorted(by_month.keys(), reverse=True):
        y_s, m_s = k.split("-")
        monthly[k] = build_period_summary(
            k, f"{y_s}년 {int(m_s)}월", f"{y_s}.{m_s}", by_month[k], meta_cache, budget_box, period_type="monthly"
        )

    weekly = {}
    for k in sorted(by_week.keys(), reverse=True):
        iso_y_s, iso_w_s = k.split("-W")
        iso_y, iso_w = int(iso_y_s), int(iso_w_s)
        monday = datetime.fromisocalendar(iso_y, iso_w, 1).date()
        sunday = monday + timedelta(days=6)
        sub = f"{monday.strftime('%m.%d')} ~ {sunday.strftime('%m.%d')}"
        weekly[k] = build_period_summary(
            k, f"{iso_y}년 {iso_w}주차", sub, by_week[k], meta_cache, budget_box, period_type="weekly"
        )

    attach_previous_comparisons(yearly)
    attach_previous_comparisons(halfyearly)
    attach_previous_comparisons(quarterly)
    attach_previous_comparisons(monthly)
    attach_previous_comparisons(weekly)

    return {
        "totalListens": len(listens),
        "yearly": yearly,
        "halfyearly": halfyearly,
        "quarterly": quarterly,
        "monthly": monthly,
        "weekly": weekly,
    }


def main():
    raw_cache = load_json(RAW_CACHE_FILE, {})
    meta_cache = load_json(META_CACHE_FILE, {})
    remaining_total_budget = MAX_NEW_META_LOOKUPS

    archive = {
        "updatedAt": datetime.now(KST).strftime("%Y-%m-%d %H:%M KST"),
        "users": {},
    }

    print(f"=== 리캡 아카이브 대상 사용자 ({len(USERS)}명): {', '.join(USERS)} ===")

    for idx, user in enumerate(USERS):
        remaining_users = len(USERS) - idx
        user_budget = max(1, remaining_total_budget // remaining_users) if remaining_total_budget > 0 else 0
        budget_box = [user_budget]

        print(f"\n=== [{user}] 리캡/랩드 아카이브 갱신 시작 (메타 조회 할당: {user_budget}) ===")
        existing = raw_cache.get(user) or []
        merged = fetch_user_listens_incremental(user, existing)
        raw_cache[user] = merged
        archive["users"][user] = build_user_recaps(merged, meta_cache, budget_box)

        used_budget = user_budget - budget_box[0]
        remaining_total_budget = max(0, remaining_total_budget - used_budget)

        u_data = archive["users"][user]
        print(
            f"  -> 완료: 총 {u_data['totalListens']}곡 | 연간 {len(u_data['yearly'])}개 / 반기 {len(u_data['halfyearly'])}개 / "
            f"분기 {len(u_data['quarterly'])}개 / 월간 {len(u_data['monthly'])}개 / 주간 {len(u_data['weekly'])}개 "
            f"(메타 {used_budget}건 조회)"
        )

    save_json(RAW_CACHE_FILE, raw_cache)
    save_json(META_CACHE_FILE, meta_cache)
    save_json_pretty(ARCHIVE_FILE, archive)
    print(f"\n=== 저장 완료: {ARCHIVE_FILE} (남은 메타 조회 예산: {remaining_total_budget}) ===")


if __name__ == "__main__":
    main()
