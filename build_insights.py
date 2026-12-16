import glob
import json
import math
import os
import re
import sqlite3
import time
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import requests

KST = timezone(timedelta(hours=9))

USERS_FILE = "users.json"
RAW_CACHE_FILE = "recap-raw-cache.json"
META_CACHE_FILE = "recap-meta-cache.json"
MELON_YEARLY_FILE = "melon-yearly.json"
US_YEARLY_FILE = "us-yearly.json"
JP_YEARLY_FILE = "jp-yearly.json"
CHART_STATS_FILE = "chart-stats.json"
DIARY_FILE = "music-diary.json"
HISTORY_DIR = "history"
OUT_FILE = "insights.json"
SQL_QUERIES_FILE = os.path.join("queries", "insights.sql")

MAX_ITUNES_LOOKUPS_PER_RUN = 40

# 동탄 기준 좌표 (Open-Meteo 무료 API, 키 불필요)
WEATHER_LAT = 37.2006
WEATHER_LON = 127.0736

SHIFT_KEYWORDS = ["데이", "오피스", "스윙", "GY"]

# =====================================================================
# 🎤 가수 이름 표기 통합 엔진 (프론트엔드 core.js / home.js 3대 규칙 동기화)
#   1) 괄호 병기(한글(영문) / 영문(한글)) 자동 매핑 (feat, cover, 커버, ai, & 등 제외)
#   2) 대소문자/공백 정규화 + 한/영 별칭 사전(Alias Map)
#   3) ListenBrainz 단독 artist_mbids 기준 병합 (합작 다중 MBID 제외)
# =====================================================================
PAREN_BILINGUAL_RE = re.compile(r"^(.+?)\s*[\(（]([^()（）]+)[\)）]\s*$")
PAREN_INNER_EXCLUDE_RE = re.compile(
    r"(?:\b(?:feat|ft|featuring|cover|ai|with|prod|ver|version|remix|live|inst|instrumental|mr|ost|vs)\b"
    r"|커버|피처링|버전|리믹스|라이브|연주|반주|[&,/+×])",
    re.IGNORECASE,
)
ARTIST_COLLAB_EXCLUDE_RE = re.compile(
    r"(?:\b(?:feat|ft|featuring|cover|ai|with|prod)\b|커버|피처링|[&/+×])",
    re.IGNORECASE,
)
HAS_NON_LATIN_RE = re.compile(r"[가-힣ぁ-んァ-ヶ一-龥]")
HAS_LATIN_RE = re.compile(r"[a-zA-Z]")

ARTIST_ALIAS_GROUPS = [
    ("가비엔제이", ["가비엔제이", "Gavy NJ", "GavyNJ"]),
    ("아이유", ["아이유", "IU"]),
    ("방탄소년단", ["방탄소년단", "BTS"]),
    ("블랙핑크", ["블랙핑크", "BLACKPINK"]),
    ("트와이스", ["트와이스", "TWICE"]),
    ("뉴진스", ["뉴진스", "NewJeans"]),
    ("에스파", ["에스파", "aespa"]),
    ("아이브", ["아이브", "IVE"]),
    ("르세라핌", ["르세라핌", "LE SSERAFIM"]),
    ("데이식스", ["데이식스", "DAY6"]),
    ("AKMU", ["AKMU", "악뮤", "악동뮤지션"]),
    ("태연", ["태연", "TAEYEON"]),
    ("빅뱅", ["빅뱅", "BIGBANG"]),
    ("엑소", ["엑소", "EXO"]),
    ("세븐틴", ["세븐틴", "SEVENTEEN"]),
    ("레드벨벳", ["레드벨벳", "Red Velvet"]),
    ("볼빨간사춘기", ["볼빨간사춘기", "BOL4"]),
    ("다비치", ["다비치", "DAVICHI"]),
    ("SG워너비", ["SG워너비", "SG Wannabe"]),
    ("바이브", ["바이브", "VIBE"]),
    ("엠씨더맥스", ["엠씨더맥스", "M.C the MAX", "MC The Max"]),
    ("버즈", ["버즈", "BUZZ"]),
    ("넬", ["넬", "NELL"]),
    ("잔나비", ["잔나비", "JANNABI"]),
    ("10CM", ["10CM", "십센치"]),
    ("헤이즈", ["헤이즈", "Heize"]),
    ("크러쉬", ["크러쉬", "Crush"]),
    ("딘", ["딘", "DEAN"]),
    ("지코", ["지코", "ZICO"]),
    ("싸이", ["싸이", "PSY"]),
    ("에픽하이", ["에픽하이", "Epik High"]),
    ("성시경", ["성시경", "Sung Si Kyung"]),
    ("박효신", ["박효신", "Park Hyo Shin"]),
    ("임영웅", ["임영웅", "Lim Young Woong"]),
    ("폴킴", ["폴킴", "Paul Kim"]),
    ("이무진", ["이무진", "Lee Mujin"]),
    ("남규리", ["남규리", "Nam Gyuri", "Nam Gyu Ri"]),
    ("씨야", ["씨야", "SeeYa"]),
    ("윤하", ["윤하", "YOUNHA"]),
    ("에일리", ["에일리", "Ailee"]),
    ("백예린", ["백예린", "Yerin Baek", "Baek Yerin"]),
    ("백지영", ["백지영", "Baek Z Young", "Baek Ji Young"]),
    ("거미", ["거미", "Gummy"]),
    ("린", ["린", "LYn"]),
    ("케이윌", ["케이윌", "K.will"]),
    ("이하이", ["이하이", "LeeHi", "Lee Hi"]),
    ("선미", ["선미", "SUNMI"]),
    ("청하", ["청하", "CHUNG HA", "Chungha"]),
    ("화사", ["화사", "HWASA"]),
    ("제니", ["제니", "JENNIE"]),
    ("로제", ["로제", "ROSÉ", "ROSE"]),
    ("리사", ["리사", "LISA"]),
    ("지수", ["지수", "JISOO"]),
    ("정국", ["정국", "Jung Kook", "Jungkook"]),
    ("지민", ["지민", "Jimin"]),
    ("지드래곤", ["지드래곤", "G-DRAGON", "GD"]),
    ("태양", ["태양", "TAEYANG"]),
    ("박재범", ["박재범", "Jay Park"]),
    ("다이나믹듀오", ["다이나믹듀오", "Dynamicduo", "Dynamic Duo"]),
    ("리쌍", ["리쌍", "Leessang"]),
    ("멜로망스", ["멜로망스", "MeloMance"]),
    ("어반자카파", ["어반자카파", "Urban Zakapa"]),
    ("브라운아이드소울", ["브라운아이드소울", "Brown Eyed Soul"]),
    ("브라운아이드걸스", ["브라운아이드걸스", "Brown Eyed Girls"]),
    ("노을", ["노을", "Noel"]),
    ("소녀시대", ["소녀시대", "Girls' Generation", "SNSD"]),
    ("샤이니", ["샤이니", "SHINee"]),
    ("슈퍼주니어", ["슈퍼주니어", "SUPER JUNIOR"]),
    ("동방신기", ["동방신기", "TVXQ!"]),
    ("마마무", ["마마무", "MAMAMOO"]),
    ("오마이걸", ["오마이걸", "OH MY GIRL"]),
    ("여자친구", ["여자친구", "GFRIEND"]),
    ("프로미스나인", ["프로미스나인", "fromis_9"]),
    ("비투비", ["비투비", "BTOB"]),
    ("위너", ["위너", "WINNER"]),
    ("몬스타엑스", ["몬스타엑스", "MONSTA X"]),
    ("있지", ["있지", "ITZY"]),
    ("엔믹스", ["엔믹스", "NMIXX"]),
    ("스트레이키즈", ["스트레이키즈", "Stray Kids"]),
    ("투모로우바이투게더", ["투모로우바이투게더", "TOMORROW X TOGETHER"]),
    ("엔하이픈", ["엔하이픈", "ENHYPEN"]),
    ("아일릿", ["아일릿", "ILLIT"]),
    ("베이비몬스터", ["베이비몬스터", "BABYMONSTER"]),
    ("키스오브라이프", ["키스오브라이프", "KISS OF LIFE"]),
    ("라이즈", ["라이즈", "RIIZE"]),
    ("투어스", ["투어스", "TWS"]),
    ("보이넥스트도어", ["보이넥스트도어", "BOYNEXTDOOR"]),
    ("제로베이스원", ["제로베이스원", "ZEROBASEONE", "ZB1"]),
    ("플레이브", ["플레이브", "PLAVE"]),
    ("실리카겔", ["실리카겔", "Silica Gel"]),
    ("혁오", ["혁오", "HYUKOH"]),
    ("카더가든", ["카더가든", "Car, the garden", "Car the garden"]),
    ("비비", ["비비", "BIBI"]),
    ("창모", ["창모", "CHANGMO"]),
    ("기리보이", ["기리보이", "Giriboy"]),
    ("로꼬", ["로꼬", "Loco"]),
    ("아카네 리제", ["아카네 리제", "아카네리제", "AKANE LIZE", "아카네 리제 AKANE LIZE"]),
    ("Billie Eilish", ["Billie Eilish", "빌리 아일리시", "빌리아일리시"]),
    ("YOASOBI", ["YOASOBI", "요아소비"]),
    ("Kenshi Yonezu", ["Kenshi Yonezu", "요네즈 켄시", "요네즈켄시", "米津玄師"]),
    ("Official HIGE DANdism", ["Official HIGE DANdism", "오피셜히게단디즘", "Official髭男dism"]),
    ("Aimyon", ["Aimyon", "아이묭", "あいみょん"]),
    ("Ado", ["Ado", "아도"]),
    ("Mrs. GREEN APPLE", ["Mrs. GREEN APPLE", "미세스 그린 애플", "미세스그린애플"]),
    ("Vaundy", ["Vaundy", "바운디"]),
    ("King Gnu", ["King Gnu", "킹누"]),
    ("back number", ["back number", "백넘버"]),
    ("RADWIMPS", ["RADWIMPS", "래드윔프스"]),
]


def artist_norm_key(name):
    if not name:
        return ""
    s = unicodedata.normalize("NFKC", str(name)).strip().lower()
    cleaned = re.sub(r"[^a-z0-9가-힣ぁ-んァ-ヶ一-龥]", "", s)
    return cleaned if cleaned else s


def parse_bilingual_paren(name):
    """규칙 1: 괄호 병기(한글(영문) / 영문(한글)) 파싱. feat/cover/커버/ai/& 등 제외."""
    if not name:
        return None
    s = str(name).strip()
    m = PAREN_BILINGUAL_RE.match(s)
    if not m:
        return None
    outer = m.group(1).strip()
    inner = m.group(2).strip()
    if not outer or not inner:
        return None
    if ARTIST_COLLAB_EXCLUDE_RE.search(outer) or PAREN_INNER_EXCLUDE_RE.search(inner):
        return None
    outer_nl, outer_lat = bool(HAS_NON_LATIN_RE.search(outer)), bool(HAS_LATIN_RE.search(outer))
    inner_nl, inner_lat = bool(HAS_NON_LATIN_RE.search(inner)), bool(HAS_LATIN_RE.search(inner))
    if (outer_nl and inner_lat) or (outer_lat and inner_nl):
        return outer, inner
    return None


def extract_solo_artist_mbid(mbids_raw):
    """규칙 3: ListenBrainz artist_mbids가 단독(1개)일 때만 반환, 합작 다중 MBID 제외."""
    if isinstance(mbids_raw, str):
        s = mbids_raw.strip()
        return s if s else ""
    if isinstance(mbids_raw, (list, tuple)):
        valid = [str(x).strip() for x in mbids_raw if str(x or "").strip()]
        if len(valid) == 1:
            return valid[0]
    return ""


class ArtistUnifier:
    def __init__(self):
        self.parent = {}
        self.clean_candidates = defaultdict(lambda: defaultdict(int))
        self.mbid_keys = defaultdict(set)
        self.canonical_by_root = {}
        self._finalized = False

        # 규칙 2: 한/영 별칭 사전 등록
        for _, aliases in ARTIST_ALIAS_GROUPS:
            keys = [artist_norm_key(a) for a in aliases if artist_norm_key(a)]
            for k in keys:
                self._ensure(k)
            for k in keys[1:]:
                self._union(keys[0], k)

    def _ensure(self, k):
        if k not in self.parent:
            self.parent[k] = k

    def _find(self, k):
        self._ensure(k)
        root = k
        while self.parent[root] != root:
            root = self.parent[root]
        while self.parent[k] != root:
            nxt = self.parent[k]
            self.parent[k] = root
            k = nxt
        return root

    def _union(self, a, b):
        if not a or not b:
            return
        ra, rb = self._find(a), self._find(b)
        if ra != rb:
            self.parent[rb] = ra

    def add(self, artist_name, artist_mbid=""):
        name = str(artist_name or "").strip()
        if not name:
            return
        self._finalized = False
        k_full = artist_norm_key(name)
        if not k_full:
            return
        self._ensure(k_full)

        # 규칙 1: 괄호 병기(한글(영문)) 자동 매핑
        parsed = parse_bilingual_paren(name)
        if parsed:
            outer, inner = parsed
            k_outer = artist_norm_key(outer)
            k_inner = artist_norm_key(inner)
            if k_outer:
                self._union(k_full, k_outer)
            if k_inner:
                self._union(k_full, k_inner)
            self.clean_candidates[k_full][outer] += 1
        else:
            self.clean_candidates[k_full][name] += 1

        # 규칙 3: 단독 artist_mbids 기준 병합 (합작 다중 MBID 및 콜라보/커버 표기 제외)
        solo_mbid = extract_solo_artist_mbid(artist_mbid)
        if solo_mbid and not ARTIST_COLLAB_EXCLUDE_RE.search(name):
            self.mbid_keys[solo_mbid].add(k_full)

    def finalize(self):
        for _, keys in self.mbid_keys.items():
            k_list = list(keys)
            for k in k_list[1:]:
                self._union(k_list[0], k)

        cluster_cands = defaultdict(lambda: defaultdict(int))
        for k, cand_map in self.clean_candidates.items():
            root = self._find(k)
            for disp, cnt in cand_map.items():
                cluster_cands[root][disp] += cnt

        self.canonical_by_root = {}
        for root, cand_map in cluster_cands.items():
            best_disp = max(
                cand_map.items(),
                key=lambda kv: (
                    0 if PAREN_BILINGUAL_RE.match(kv[0]) else 1,
                    kv[1],
                    1 if HAS_NON_LATIN_RE.search(kv[0]) else 0,
                    -len(kv[0]),
                ),
            )[0]
            self.canonical_by_root[root] = best_disp
        self._finalized = True
        return self

    def resolve(self, artist_name):
        name = str(artist_name or "").strip()
        if not name:
            return name
        if not self._finalized:
            self.finalize()
        k_full = artist_norm_key(name)
        if k_full in self.parent:
            root = self._find(k_full)
            if root in self.canonical_by_root:
                return self.canonical_by_root[root]
        parsed = parse_bilingual_paren(name)
        if parsed:
            outer, inner = parsed
            for part in (outer, inner):
                kp = artist_norm_key(part)
                if kp in self.parent:
                    root = self._find(kp)
                    if root in self.canonical_by_root:
                        return self.canonical_by_root[root]
            return outer
        return name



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
    if isinstance(item, (list, tuple)) and len(item) >= 3:
        try:
            ts = int(item[0])
        except Exception:
            ts = 0
        artist = str(item[1] or "").strip()
        track = str(item[2] or "").strip()
        album = str(item[3] or "").strip() if len(item) >= 4 else ""
        if ts > 0 and artist and track:
            return {"ts": ts, "artist": artist, "track": track, "album": album, "artist_mbid": ""}
        return None

    if not isinstance(item, dict):
        return None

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

    meta = item.get("track_metadata")
    artist_mbid = ""
    if isinstance(meta, dict):
        artist = (meta.get("artist_name") or meta.get("artist") or "").strip()
        track = (meta.get("track_name") or meta.get("track") or "").strip()
        album = (meta.get("release_name") or meta.get("album") or "").strip()
        mapping = meta.get("mbid_mapping") or {}
        add_info = meta.get("additional_info") or {}
        artist_mbid = extract_solo_artist_mbid(
            mapping.get("artist_mbids") or add_info.get("artist_mbids")
        )
    else:
        artist = str(item.get("artist") or item.get("artist_name") or item.get("a") or "").strip()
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
        album = str(item.get("album") or item.get("release_name") or item.get("al") or "").strip()
        artist_mbid = extract_solo_artist_mbid(
            item.get("am") or item.get("artist_mbid") or item.get("artist_mbids")
        )

    if not artist or not track:
        return None
    return {"ts": ts, "artist": artist, "track": track, "album": album, "artist_mbid": artist_mbid}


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


# =====================================================================
# 🌤️ 무료 날씨 (Open-Meteo, API 키 불필요) & 🏭 교대근무 iCal 파서
# =====================================================================
def classify_wmo_weather(code):
    try:
        c = int(code)
    except Exception:
        return "맑음", "☀️"
    if c in (0, 1):
        return "맑음", "☀️"
    if c in (2, 3, 45, 48):
        return "흐림", "☁️"
    if c in (71, 73, 75, 77, 85, 86):
        return "눈", "❄️"
    return "비", "🌧️"


def update_weather_diary(diary):
    weather_map = diary.setdefault("weather", {})
    try:
        url = (
            f"https://api.open-meteo.com/v1/forecast"
            f"?latitude={WEATHER_LAT}&longitude={WEATHER_LON}"
            f"&daily=weather_code,temperature_2m_max,temperature_2m_min"
            f"&timezone=Asia%2FSeoul&past_days=2&forecast_days=1"
        )
        r = requests.get(url, timeout=12)
        if not r.ok:
            return
        daily = r.json().get("daily") or {}
        dates = daily.get("time") or []
        codes = daily.get("weather_code") or []
        tmax = daily.get("temperature_2m_max") or []
        tmin = daily.get("temperature_2m_min") or []
        for i, d_str in enumerate(dates):
            code = codes[i] if i < len(codes) else 0
            label, emoji = classify_wmo_weather(code)
            hi = tmax[i] if i < len(tmax) and tmax[i] is not None else 0
            lo = tmin[i] if i < len(tmin) and tmin[i] is not None else 0
            weather_map[d_str] = {
                "code": int(code) if code is not None else 0,
                "label": label,
                "emoji": emoji,
                "temp": round((hi + lo) / 2, 1),
            }
        print(f"  - 날씨 기록 업데이트 완료 (누적 {len(weather_map)}일)")
    except Exception as e:
        print(f"  - [경고] Open-Meteo 날씨 조회 실패: {e}")


def parse_ical_date(val):
    m = re.search(r"(\d{4})(\d{2})(\d{2})", str(val or ""))
    if not m:
        return None
    try:
        return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), tzinfo=KST).date()
    except Exception:
        return None


def update_shifts_diary(diary):
    ical_url = (os.environ.get("SHIFT_ICAL_URL") or "").strip()
    if not ical_url:
        return
    shifts_map = diary.setdefault("shifts", {})
    try:
        r = requests.get(ical_url, timeout=20)
        if not r.ok:
            print(f"  - [경고] 교대근무 iCal 응답 오류 ({r.status_code})")
            return
        # iCal 줄바꿈 언폴딩 (RFC 5545)
        raw_text = re.sub(r"\r?\n[ \t]", "", r.text)
        vevents = re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", raw_text, flags=re.S)
        added = 0
        for ev in vevents:
            sum_m = re.search(r"^SUMMARY(?:;[^:]*)?:(.*)$", ev, flags=re.M)
            if not sum_m:
                continue
            summary = sum_m.group(1).strip()
            matched_shift = None
            for kw in SHIFT_KEYWORDS:
                if kw in summary:
                    matched_shift = kw
                    break
            if not matched_shift:
                continue

            st_m = re.search(r"^DTSTART(?:;[^:]*)?:(.*)$", ev, flags=re.M)
            en_m = re.search(r"^DTEND(?:;[^:]*)?:(.*)$", ev, flags=re.M)
            if not st_m:
                continue
            st_raw = st_m.group(1).strip()
            st_date = parse_ical_date(st_raw)
            if not st_date:
                continue
            en_date = parse_ical_date(en_m.group(1).strip()) if en_m else st_date
            if en_date and "T" not in st_raw and en_date > st_date:
                en_date = en_date - timedelta(days=1)
            if not en_date or en_date < st_date:
                en_date = st_date

            cur = st_date
            span_limit = 0
            while cur <= en_date and span_limit < 31:
                shifts_map[cur.strftime("%Y-%m-%d")] = matched_shift
                cur += timedelta(days=1)
                span_limit += 1
                added += 1
        print(f"  - 교대근무 캘린더 파싱 완료 (총 {len(shifts_map)}일 기록됨)")
    except Exception as e:
        print(f"  - [경고] 교대근무 iCal 파싱 실패: {e}")


# =====================================================================
# 연도 매칭 & iTunes 자동 보강
# =====================================================================
def build_year_lookup(melon_data, meta_cache, unifier=None):
    track_year = {}
    artist_years = defaultdict(list)

    def _norm_a(a_raw):
        return norm_text(unifier.resolve(a_raw) if unifier else a_raw)

    years_obj = (melon_data or {}).get("years") or {}
    for y_str, tracks in years_obj.items():
        try:
            y = int(y_str)
        except Exception:
            continue
        for t in (tracks or []):
            na = _norm_a(t.get("artist"))
            nt = norm_text(t.get("track"))
            if not na or not nt:
                continue
            key = f"{na}|||{nt}"
            if key not in track_year or y < track_year[key]:
                track_year[key] = y
            artist_years[na].append(y)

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
                na = _norm_a(parts[0])
                nk = f"{na}|||{norm_text(parts[1])}"
                if nk not in track_year:
                    track_year[nk] = y
                if na:
                    artist_years[na].append(y)

    artist_median = {}
    for na, ys in artist_years.items():
        ys_sorted = sorted(ys)
        artist_median[na] = ys_sorted[len(ys_sorted) // 2]

    return track_year, artist_median


def enrich_years_with_itunes(records, track_year, meta_cache):
    if not isinstance(meta_cache, dict):
        return False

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
        art_url = ""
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
                    art_url = (results[0].get("artworkUrl100") or "").replace("100x100bb", "300x300bb")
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
        if art_url and not entry.get("artwork"):
            entry["artwork"] = art_url
        meta_cache[raw_key] = entry
        updated = True
        time.sleep(0.25)

    return updated


# =====================================================================
# 기존 4종 + 신규 6종 + 다이어리(날씨/교대근무/순위히스토리) 분석
# =====================================================================
def compute_music_age(records, track_year, artist_median):
    decade_counts = Counter()
    year_counts = Counter()
    weighted_sum = 0
    matched = 0

    for rec in records:
        na, nt = norm_text(rec["artist"]), norm_text(rec["track"])
        y = track_year.get(f"{na}|||{nt}")
        if y is None:
            y = artist_median.get(na)
        if y is None:
            continue
        matched += 1
        weighted_sum += y
        year_counts[y] += 1
        decade_counts[f"{(y // 10) * 10}s"] += 1

    if matched == 0:
        return {"avgYear": None, "goldenYear": None, "goldenDecade": None, "matchedPlays": 0, "decades": [], "comment": "연도 매칭 데이터가 아직 부족합니다."}

    avg_year = round(weighted_sum / matched)
    golden_year = year_counts.most_common(1)[0][0]
    golden_decade = decade_counts.most_common(1)[0][0]
    decades_list = [
        {"decade": d, "label": f"{d[:-1]}년대", "count": decade_counts[d], "pct": round(decade_counts[d] * 100 / matched)}
        for d in sorted(decade_counts.keys())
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
    night_plays = weekend_plays = chart_hits = 0
    unique_tracks, unique_artists, active_days_30d = set(), set(), set()

    for rec in records:
        dt = datetime.fromtimestamp(rec["ts"], KST)
        if dt.hour >= 22 or dt.hour <= 4:
            night_plays += 1
        if dt.weekday() >= 5:
            weekend_plays += 1
        if rec["ts"] >= cutoff_30d:
            active_days_30d.add(dt.strftime("%Y-%m-%d"))
        na, nt = norm_text(rec["artist"]), norm_text(rec["track"])
        unique_tracks.add(f"{na}|||{nt}")
        unique_artists.add(na)
        if f"{na}|||{nt}" in chart_track_keys or (len(nt) >= 3 and nt in chart_track_keys):
            chart_hits += 1

    scores = [
        {"key": "night", "label": "야행성", "value": min(100, round((night_plays / total) * 200))},
        {"key": "obsession", "label": "집착도", "value": min(100, max(10, round((1.0 - len(unique_tracks) / total) * 135)))},
        {"key": "explorer", "label": "탐험력", "value": min(100, max(10, round((len(unique_artists) / math.sqrt(total * 3.2)) * 45)))},
        {"key": "weekend", "label": "주말형", "value": min(100, max(10, round(((weekend_plays / total) / 0.55) * 100)))},
        {"key": "trend", "label": "차트친화", "value": min(100, max(5, round((chart_hits / total) * 220)))},
        {"key": "consistency", "label": "성실도", "value": min(100, round((len(active_days_30d) / 30.0) * 100))},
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

    journeys = []
    for na, ts_list in sorted(by_artist.items(), key=lambda x: -len(x[1]))[:10]:
        ts_list.sort()
        first_ts, last_ts = ts_list[0], ts_list[-1]
        month_counts = Counter(datetime.fromtimestamp(t, KST).strftime("%Y-%m") for t in ts_list)
        peak_ym, peak_cnt = month_counts.most_common(1)[0]
        recent_30 = sum(1 for t in ts_list if t >= cutoff_30)
        prev_30 = sum(1 for t in ts_list if cutoff_60 <= t < cutoff_30)
        days_since = max(0, (int(now_kst.timestamp()) - last_ts) // 86400)

        if first_ts >= cutoff_30:
            status, tone = "🚀 급입덕", "emerald"
        elif recent_30 == 0 and days_since >= 21:
            status, tone = "🧊 권태기", "sky"
        elif prev_30 == 0 and recent_30 >= 3:
            status, tone = "🔄 재입덕", "amber"
        elif recent_30 >= prev_30 and recent_30 > 0:
            status, tone = "🔥 현재진행형", "rose"
        else:
            status, tone = "🎧 잔잔한 애정", "slate"

        journeys.append({
            "artist": artist_display[na],
            "total": len(ts_list),
            "firstSeen": datetime.fromtimestamp(first_ts, KST).strftime("%Y.%m.%d"),
            "lastSeen": datetime.fromtimestamp(last_ts, KST).strftime("%Y.%m.%d"),
            "peakMonth": peak_ym,
            "peakCount": peak_cnt,
            "recent30d": recent_30,
            "prev30d": prev_30,
            "status": status,
            "tone": tone,
            "months": recent_months,
            "sparkline": [month_counts.get(ym, 0) for ym in recent_months],
        })
    return journeys


def compute_routines_and_combos(records):
    if not records:
        return {"openers": {"morning": [], "afternoon": [], "night": []}, "combos": []}

    slot_firsts = {}
    for rec in records:
        dt = datetime.fromtimestamp(rec["ts"], KST)
        slot = "morning" if 5 <= dt.hour <= 11 else ("afternoon" if 12 <= dt.hour <= 17 else "night")
        day_key = (dt.strftime("%Y-%m-%d"), slot)
        if day_key not in slot_firsts:
            slot_firsts[day_key] = (rec["artist"], rec["track"])

    slot_counters = {"morning": Counter(), "afternoon": Counter(), "night": Counter()}
    for (_, slot), pair in slot_firsts.items():
        slot_counters[slot][pair] += 1

    openers = {
        slot: [{"artist": a, "track": t, "count": c} for (a, t), c in slot_counters[slot].most_common(3)]
        for slot in ("morning", "afternoon", "night")
    }

    combo_counter = Counter()
    for i in range(len(records) - 1):
        r1, r2 = records[i], records[i + 1]
        if 0 < (r2["ts"] - r1["ts"]) <= 600:
            if (norm_text(r1["artist"]), norm_text(r1["track"])) != (norm_text(r2["artist"]), norm_text(r2["track"])):
                combo_counter[(r1["artist"], r1["track"], r2["artist"], r2["track"])] += 1

    combos = [
        {"fromArtist": a1, "fromTrack": t1, "toArtist": a2, "toTrack": t2, "count": c}
        for (a1, t1, a2, t2), c in combo_counter.most_common(5) if c >= 2
    ]
    return {"openers": openers, "combos": combos}


# 2번: 🏆 음악 업적 & 뱃지 도감
def compute_achievements(records, music_age, hipster_data):
    total = len(records)
    dawn_cnt = sum(1 for r in records if 2 <= datetime.fromtimestamp(r["ts"], KST).hour <= 4)
    artist_counts = Counter(norm_text(r["artist"]) for r in records if norm_text(r["artist"]))
    track_counts = Counter(f"{norm_text(r['artist'])}|||{norm_text(r['track'])}" for r in records)
    max_artist = artist_counts.most_common(1)[0][1] if artist_counts else 0
    max_track = track_counts.most_common(1)[0][1] if track_counts else 0
    unique_artists = len(artist_counts)
    decades_cnt = len((music_age or {}).get("decades") or [])
    hipster_pct = (hipster_data or {}).get("hipsterPct") or 0

    # 최장 연속 스트릭 계산
    days = sorted({datetime.fromtimestamp(r["ts"], KST).date() for r in records})
    best_streak = cur_streak = 0
    prev_d = None
    for d in days:
        if prev_d and (d - prev_d).days == 1:
            cur_streak += 1
        else:
            cur_streak = 1
        best_streak = max(best_streak, cur_streak)
        prev_d = d

    # 최장 마라톤 세션 (15분 이내 연속 재생)
    best_session = cur_session = 1 if records else 0
    for i in range(1, len(records)):
        if (records[i]["ts"] - records[i - 1]["ts"]) <= 900:
            cur_session += 1
            best_session = max(best_session, cur_session)
        else:
            cur_session = 1

    defs = [
        ("🌙", "새벽 감성러", "새벽 2~4시 15곡 이상 감상", dawn_cnt, 15),
        ("🔥", "한 우물 장인", "한 아티스트 50회 이상 재생", max_artist, 50),
        ("🔁", "리플레이 파괴자", "한 곡 20회 이상 반복 재생", max_track, 20),
        ("🧭", "사운드 탐험가", "서로 다른 아티스트 100명 달성", unique_artists, 100),
        ("📅", "음악 개근왕", "14일 연속 스트릭 달성", best_streak, 14),
        ("⚡", "마라톤 리스너", "쉬지 않고 25곡 연속 감상", best_session, 25),
        ("🕰️", "타임슬립 여행자", "4개 이상 연대 음악 섭렵", decades_cnt, 4),
        ("🕶️", "숨은 명곡 발굴가", "힙스터 지수 50% 이상", hipster_pct, 50),
        ("💎", "1,000곡 클럽", "누적 분석 1,000곡 돌파", total, 1000),
    ]
    items = []
    unlocked = 0
    for icon, title, desc, cur, target in defs:
        done = cur >= target
        if done:
            unlocked += 1
        items.append({
            "icon": icon,
            "title": title,
            "desc": desc,
            "current": cur,
            "target": target,
            "pct": min(100, round(cur * 100 / max(1, target))),
            "unlocked": done,
        })
    return {"unlocked": unlocked, "total": len(items), "items": items}


# 5번: 🆚 대중픽 vs 힙스터 지수
def compute_hipster_index(records, melon_track_keys, chart_track_keys):
    total = len(records)
    if total == 0:
        return {"mainstreamPct": 0, "hipsterPct": 0, "verdict": "데이터 수집 중", "hiddenGems": []}

    mainstream_hits = 0
    hidden_counter = Counter()
    display_map = {}

    for rec in records:
        na, nt = norm_text(rec["artist"]), norm_text(rec["track"])
        k = f"{na}|||{nt}"
        is_hit = (k in melon_track_keys) or (k in chart_track_keys) or (len(nt) >= 3 and nt in chart_track_keys)
        if is_hit:
            mainstream_hits += 1
        else:
            hidden_counter[k] += 1
            display_map[k] = (rec["artist"], rec["track"])

    mainstream_pct = round(mainstream_hits * 100 / total)
    hipster_pct = 100 - mainstream_pct

    if hipster_pct >= 75:
        verdict = "🕶️ 독보적 디깅 마스터 (홍대병 상위 1%)"
    elif hipster_pct >= 50:
        verdict = "🎧 나만의 숨은 명곡 콜렉터"
    elif hipster_pct >= 25:
        verdict = "⚖️ 대중성과 취향의 황금 밸런스"
    else:
        verdict = "🔥 차트 정복 대중픽 리스너"

    hidden_gems = [
        {"artist": display_map[k][0], "track": display_map[k][1], "count": c}
        for k, c in hidden_counter.most_common(6)
    ]
    return {"mainstreamPct": mainstream_pct, "hipsterPct": hipster_pct, "verdict": verdict, "hiddenGems": hidden_gems}


# 7번: 🌸 계절별 내 음악 취향
def compute_seasonal_taste(records):
    buckets = {"spring": [], "summer": [], "autumn": [], "winter": []}
    for rec in records:
        m = datetime.fromtimestamp(rec["ts"], KST).month
        if m in (3, 4, 5):
            buckets["spring"].append(rec)
        elif m in (6, 7, 8):
            buckets["summer"].append(rec)
        elif m in (9, 10, 11):
            buckets["autumn"].append(rec)
        else:
            buckets["winter"].append(rec)

    meta = [
        ("spring", "🌸 봄", "3~5월"),
        ("summer", "🌊 여름", "6~8월"),
        ("autumn", "🍁 가을", "9~11월"),
        ("winter", "❄️ 겨울", "12~2월"),
    ]
    out = []
    for key, label, months in meta:
        recs = buckets[key]
        t_cnt = Counter((r["artist"], r["track"]) for r in recs)
        a_cnt = Counter(r["artist"] for r in recs)
        out.append({
            "key": key,
            "label": label,
            "months": months,
            "total": len(recs),
            "topArtist": a_cnt.most_common(1)[0][0] if a_cnt else "",
            "topTracks": [{"artist": a, "track": t, "count": c} for (a, t), c in t_cnt.most_common(3)],
        })
    return out


# 8번: 💤 생활 리듬 & 🏭 교대근무 출퇴근 음악 패턴 (영구 누적)
SHIFT_COMMUTE_META = {
    "데이": {"icon": "☀️", "inWindow": "04~07시", "outWindow": "14~19시"},
    "오피스": {"icon": "💼", "inWindow": "04~07시", "outWindow": "14~19시"},
    "스윙": {"icon": "🌆", "inWindow": "12~14시", "outWindow": "22~24시"},
    "GY": {"icon": "🌙", "inWindow": "20~22시", "outWindow": "06~08시"},
}


def classify_commute_record(rec, shifts_map):
    """재생 시각(KST)과 근무표(shifts_map)를 대조해 (근무명, 'in'|'out', 근무기준일) 반환"""
    dt = datetime.fromtimestamp(rec["ts"], KST)
    h = dt.hour
    d_str = dt.strftime("%Y-%m-%d")
    yesterday_str = (dt.date() - timedelta(days=1)).strftime("%Y-%m-%d")

    today_shift = shifts_map.get(d_str)
    yesterday_shift = shifts_map.get(yesterday_str)

    # 데이 / 오피스: 당일 04~07시 출근, 당일 14~19시 퇴근
    if today_shift in ("데이", "오피스"):
        if 4 <= h < 7:
            return today_shift, "in", d_str
        if 14 <= h < 19:
            return today_shift, "out", d_str

    # 스윙: 당일 12~14시 출근, 당일 22~24시 퇴근
    if today_shift == "스윙":
        if 12 <= h < 14:
            return "스윙", "in", d_str
        if 22 <= h < 24:
            return "스윙", "out", d_str

    # GY: 당일 20~22시 출근, 다음날 06~08시 퇴근 (근무 기준일은 출근 당일)
    if today_shift == "GY" and 20 <= h < 22:
        return "GY", "in", d_str
    if yesterday_shift == "GY" and 6 <= h < 8:
        return "GY", "out", yesterday_str

    return None, None, None


def update_and_compute_commute_insights(diary, username, records, shifts_map, unifier=None):
    """출퇴근 음악 로그를 music-diary.json에 영구 누적하고 출근 vs 퇴근 / 근무별 인사이트 산출"""
    commute_root = diary.setdefault("commuteLogs", {})
    stored = commute_root.get(username)
    if not isinstance(stored, list):
        stored = []

    merged = {}
    for item in stored:
        if isinstance(item, dict) and item.get("ts") and item.get("artist") and item.get("track"):
            # 기존에 잘못 분류된 GY 로그가 있으면 최신 로직으로 재검증
            if shifts_map and item.get("shift") == "GY":
                s_name, direction, shift_date = classify_commute_record(item, shifts_map)
                if not s_name:
                    continue
                item = {**item, "shift": s_name, "dir": direction, "date": shift_date}
            if unifier:
                uni_a = unifier.resolve(item["artist"])
                if uni_a != item["artist"]:
                    item = {**item, "artist": uni_a}
            key = (int(item["ts"]), item["artist"], item["track"])
            merged[key] = item

    if shifts_map:
        for rec in records:
            s_name, direction, shift_date = classify_commute_record(rec, shifts_map)
            if not s_name:
                continue
            key = (int(rec["ts"]), rec["artist"], rec["track"])
            merged[key] = {
                "ts": int(rec["ts"]),
                "date": shift_date,
                "shift": s_name,
                "dir": direction,
                "artist": rec["artist"],
                "track": rec["track"],
            }

    all_logs = sorted(merged.values(), key=lambda x: x["ts"])
    commute_root[username] = all_logs

    if not all_logs:
        return {
            "total": 0,
            "totalIn": 0,
            "totalOut": 0,
            "inPct": 50,
            "outPct": 50,
            "summary": "근무 캘린더와 출퇴근 시간대 기록이 쌓이면 자동으로 분석됩니다.",
            "overall": {"in": {}, "out": {}, "onlyIn": [], "onlyOut": []},
            "byShift": [],
        }

    in_logs = [x for x in all_logs if x.get("dir") == "in"]
    out_logs = [x for x in all_logs if x.get("dir") == "out"]

    def summarize_bucket(bucket, top_n=5):
        t_cnt = Counter((x["artist"], x["track"]) for x in bucket)
        a_cnt = Counter(x["artist"] for x in bucket)
        days = {x["date"] for x in bucket if x.get("date")}
        # 해당 출근/퇴근 세션의 첫 곡(오프닝 단골곡)
        first_by_session = {}
        for x in bucket:
            skey = (x.get("date"), x.get("shift"), x.get("dir"))
            if skey not in first_by_session:
                first_by_session[skey] = (x["artist"], x["track"])
        opener_cnt = Counter(first_by_session.values())
        top_opener = None
        if opener_cnt:
            (oa, ot), oc = opener_cnt.most_common(1)[0]
            top_opener = {"artist": oa, "track": ot, "count": oc}

        return {
            "total": len(bucket),
            "days": len(days),
            "topTracks": [{"artist": a, "track": t, "count": c} for (a, t), c in t_cnt.most_common(top_n)],
            "topArtists": [{"artist": a, "count": c} for a, c in a_cnt.most_common(3)],
            "topOpener": top_opener,
        }

    # 출근 전용곡(각성곡) vs 퇴근 전용곡(힐링곡)
    in_track_cnt = Counter((x["artist"], x["track"]) for x in in_logs)
    out_track_cnt = Counter((x["artist"], x["track"]) for x in out_logs)

    only_in = []
    for pair, c_in in in_track_cnt.most_common(40):
        c_out = out_track_cnt.get(pair, 0)
        if c_in >= 2 and (c_in / (c_in + c_out)) >= 0.75:
            only_in.append({"artist": pair[0], "track": pair[1], "inCount": c_in, "outCount": c_out})
        if len(only_in) >= 3:
            break

    only_out = []
    for pair, c_out in out_track_cnt.most_common(40):
        c_in = in_track_cnt.get(pair, 0)
        if c_out >= 2 and (c_out / (c_in + c_out)) >= 0.75:
            only_out.append({"artist": pair[0], "track": pair[1], "inCount": c_in, "outCount": c_out})
        if len(only_out) >= 3:
            break

    total_c = len(all_logs)
    total_in = len(in_logs)
    total_out = len(out_logs)
    in_pct = round(total_in * 100 / max(1, total_c))
    out_pct = 100 - in_pct

    if total_in == 0 and total_out > 0:
        summary = "퇴근길 해방감과 함께 음악을 몰아 듣는 스타일이에요 🏠"
    elif total_out == 0 and total_in > 0:
        summary = "출근길 텐션업에 음악을 집중 활용하는 스타일이에요 ⚡"
    elif out_pct >= 62:
        summary = f"출근길보다 퇴근길에 {round(total_out / max(1, total_in), 1)}배 더 들어요 — 퇴근 텐션 폭발형! 🎉"
    elif in_pct >= 62:
        summary = f"퇴근길보다 출근길에 {round(total_in / max(1, total_out), 1)}배 더 들어요 — 출근 각성 부스터형! ⚡"
    else:
        summary = f"출근({in_pct}%)과 퇴근({out_pct}%) 모두 균형 있게 음악과 함께해요 🚗"

    by_shift = []
    for s_name in SHIFT_KEYWORDS:
        meta = SHIFT_COMMUTE_META.get(s_name, {"icon": "🏭", "inWindow": "", "outWindow": ""})
        s_in = [x for x in in_logs if x.get("shift") == s_name]
        s_out = [x for x in out_logs if x.get("shift") == s_name]
        s_days = {x["date"] for x in (s_in + s_out) if x.get("date")}
        by_shift.append({
            "shift": s_name,
            "icon": meta["icon"],
            "inWindow": meta["inWindow"],
            "outWindow": meta["outWindow"],
            "total": len(s_in) + len(s_out),
            "days": len(s_days),
            "in": summarize_bucket(s_in, top_n=3),
            "out": summarize_bucket(s_out, top_n=3),
        })

    # 오늘/내일 근무 브리핑
    now_kst = datetime.now(KST)
    today_str = now_kst.strftime("%Y-%m-%d")
    tomorrow_str = (now_kst.date() + timedelta(days=1)).strftime("%Y-%m-%d")
    today_shift = (shifts_map or {}).get(today_str) or "휴무"
    tomorrow_shift = (shifts_map or {}).get(tomorrow_str) or "휴무"
    today_meta = SHIFT_COMMUTE_META.get(today_shift, {"icon": "🛋️", "inWindow": "", "outWindow": ""})

    today_rec_in = None
    today_rec_out = None
    for s_obj in by_shift:
        if s_obj["shift"] == today_shift:
            if s_obj["in"]["topTracks"]:
                today_rec_in = s_obj["in"]["topTracks"][0]
            if s_obj["out"]["topTracks"]:
                today_rec_out = s_obj["out"]["topTracks"][0]
            break

    # 근무일 vs 휴무일 비교 (캘린더에 등록된 날짜 범위 내의 재생 기록 기준)
    work_vs_off = None
    if shifts_map and records:
        shift_dates = sorted(shifts_map.keys())
        min_sd, max_sd = shift_dates[0], shift_dates[-1]
        work_recs, off_recs = [], []
        work_days, off_days = set(), set()
        for rec in records:
            rd = datetime.fromtimestamp(rec["ts"], KST).strftime("%Y-%m-%d")
            if rd < min_sd or rd > max_sd:
                continue
            if rd in shifts_map:
                work_recs.append(rec)
                work_days.add(rd)
            else:
                off_recs.append(rec)
                off_days.add(rd)

        if work_recs or off_recs:
            w_avg = round(len(work_recs) / max(1, len(work_days)), 1) if work_days else 0
            o_avg = round(len(off_recs) / max(1, len(off_days)), 1) if off_days else 0
            w_top_a = Counter(r["artist"] for r in work_recs).most_common(1)[0][0] if work_recs else "-"
            o_top_a = Counter(r["artist"] for r in off_recs).most_common(1)[0][0] if off_recs else "-"
            work_vs_off = {
                "workDays": len(work_days),
                "workTotal": len(work_recs),
                "workAvg": w_avg,
                "workTopArtist": w_top_a,
                "offDays": len(off_days),
                "offTotal": len(off_recs),
                "offAvg": o_avg,
                "offTopArtist": o_top_a,
            }

    return {
        "total": total_c,
        "totalIn": total_in,
        "totalOut": total_out,
        "inPct": in_pct,
        "outPct": out_pct,
        "summary": summary,
        "todayBrief": {
            "today": today_shift,
            "todayIcon": today_meta["icon"],
            "inWindow": today_meta["inWindow"],
            "outWindow": today_meta["outWindow"],
            "tomorrow": tomorrow_shift,
            "recIn": today_rec_in,
            "recOut": today_rec_out,
        },
        "workVsOff": work_vs_off,
        "overall": {
            "in": summarize_bucket(in_logs, top_n=5),
            "out": summarize_bucket(out_logs, top_n=5),
            "onlyIn": only_in,
            "onlyOut": only_out,
        },
        "byShift": by_shift,
    }


def compute_life_and_shift_rhythm(records, shifts_map, include_shifts=False, diary=None, username="", unifier=None):
    now_kst = datetime.now(KST)
    cutoff_30 = int((now_kst - timedelta(days=30)).timestamp())
    by_day = defaultdict(list)

    for rec in records:
        if rec["ts"] >= cutoff_30:
            dt = datetime.fromtimestamp(rec["ts"], KST)
            by_day[dt.strftime("%Y-%m-%d")].append(dt)

    first_mins, last_mins = [], []
    for dts in by_day.values():
        dts.sort()
        first_mins.append(dts[0].hour * 60 + dts[0].minute)
        last_mins.append(dts[-1].hour * 60 + dts[-1].minute)

    def fmt_min(m_val):
        m_int = int(round(m_val)) % 1440
        return f"{m_int // 60:02d}:{m_int % 60:02d}"

    life_rhythm = {
        "daysSampled": len(by_day),
        "avgFirstTime": fmt_min(sum(first_mins) / len(first_mins)) if first_mins else "-",
        "avgLastTime": fmt_min(sum(last_mins) / len(last_mins)) if last_mins else "-",
        "avgDailyPlays": round(sum(len(v) for v in by_day.values()) / max(1, len(by_day)), 1) if by_day else 0,
    }

    shift_music = []
    commute_insights = None
    if include_shifts:
        if diary is not None:
            commute_insights = update_and_compute_commute_insights(diary, username, records, shifts_map or {}, unifier=unifier)
        if shifts_map:
            shift_buckets = defaultdict(list)
            shift_days = defaultdict(set)
            for rec in records:
                d_str = datetime.fromtimestamp(rec["ts"], KST).strftime("%Y-%m-%d")
                s_name = shifts_map.get(d_str)
                if s_name:
                    shift_buckets[s_name].append(rec)
                    shift_days[s_name].add(d_str)

            for s_name in SHIFT_KEYWORDS:
                recs = shift_buckets.get(s_name) or []
                if not recs:
                    continue
                t_cnt = Counter((r["artist"], r["track"]) for r in recs)
                a_cnt = Counter(r["artist"] for r in recs)
                top_t = t_cnt.most_common(1)[0]
                shift_music.append({
                    "shift": s_name,
                    "days": len(shift_days[s_name]),
                    "total": len(recs),
                    "avgPerDay": round(len(recs) / max(1, len(shift_days[s_name])), 1),
                    "topArtist": a_cnt.most_common(1)[0][0] if a_cnt else "",
                    "topTrack": top_t[0][1],
                    "topTrackArtist": top_t[0][0],
                    "topTrackCount": top_t[1],
                })

    return life_rhythm, shift_music, commute_insights


# 9번: 📅 타임캡슐 ("N개월 전 / 작년 오늘의 나")
def compute_time_capsule(records):
    if not records:
        return []
    today = datetime.now(KST).date()
    targets = [
        ("1주 전 오늘", today - timedelta(days=7)),
        ("1개월 전 오늘", today - timedelta(days=30)),
        ("3개월 전 오늘", today - timedelta(days=90)),
        ("6개월 전 오늘", today - timedelta(days=180)),
        ("1년 전 오늘", today - timedelta(days=365)),
    ]
    by_date = defaultdict(list)
    for rec in records:
        d = datetime.fromtimestamp(rec["ts"], KST).date()
        by_date[d].append(rec)

    capsules = []
    for label, target_d in targets:
        # 정확히 그날 우선, 없으면 ±1일 탐색
        hits = by_date.get(target_d) or by_date.get(target_d - timedelta(days=1)) or by_date.get(target_d + timedelta(days=1)) or []
        if not hits:
            continue
        t_cnt = Counter((r["artist"], r["track"]) for r in hits)
        capsules.append({
            "label": label,
            "date": datetime.fromtimestamp(hits[0]["ts"], KST).strftime("%Y.%m.%d"),
            "total": len(hits),
            "tracks": [{"artist": a, "track": t, "count": c} for (a, t), c in t_cnt.most_common(3)],
        })
    return capsules


# 10번: 🎮 이상형 월드컵 후보 32곡
def compute_worldcup_pool(records, meta_cache):
    pair_cnt = Counter((r["artist"], r["track"]) for r in records)
    raw_artist_by_pair = {}
    for r in records:
        pk = (r["artist"], r["track"])
        if pk not in raw_artist_by_pair and r.get("raw_artist"):
            raw_artist_by_pair[pk] = r["raw_artist"]
    pool = []
    for (artist, track), count in pair_cnt.most_common(32):
        raw_key = f"{artist.lower().strip()}|||{track.lower().strip()}"
        m = meta_cache.get(raw_key) if isinstance(meta_cache, dict) else None
        if not isinstance(m, dict) and (artist, track) in raw_artist_by_pair and isinstance(meta_cache, dict):
            fb_key = f"{raw_artist_by_pair[(artist, track)].lower().strip()}|||{track.lower().strip()}"
            m = meta_cache.get(fb_key)
        art = (m.get("artwork") or m.get("artworkUrl") or m.get("art") or "") if isinstance(m, dict) else ""
        pool.append({"artist": artist, "track": track, "count": count, "artwork": art})
    return pool


# 🌤️ 날씨별 음악 매칭
def compute_weather_music(records, weather_map):
    if not records or not weather_map:
        return []
    by_w = defaultdict(list)
    emoji_map = {"맑음": "☀️", "흐림": "☁️", "비": "🌧️", "눈": "❄️"}
    for rec in records:
        d_str = datetime.fromtimestamp(rec["ts"], KST).strftime("%Y-%m-%d")
        w = weather_map.get(d_str)
        if w and w.get("label"):
            by_w[w["label"]].append(rec)

    out = []
    for label in ("맑음", "흐림", "비", "눈"):
        recs = by_w.get(label) or []
        if not recs:
            continue
        t_cnt = Counter((r["artist"], r["track"]) for r in recs)
        out.append({
            "label": label,
            "emoji": emoji_map.get(label, "🌤️"),
            "total": len(recs),
            "topTracks": [{"artist": a, "track": t, "count": c} for (a, t), c in t_cnt.most_common(3)],
        })
    return out


# 📈 주간 내 차트 순위 히스토리 스냅샷 업데이트
def update_rank_history(diary, username, records):
    now_kst = datetime.now(KST)
    iso_y, iso_w, _ = now_kst.isocalendar()
    week_key = f"{iso_y}-W{iso_w:02d}"
    cutoff_7 = int((now_kst - timedelta(days=7)).timestamp())
    recent_7 = [r for r in records if r["ts"] >= cutoff_7]

    rh_users = diary.setdefault("rankHistory", {})
    u_hist = rh_users.setdefault(username, {})
    if recent_7:
        top_a = [a for a, _ in Counter(r["artist"] for r in recent_7).most_common(5)]
        top_t = [f"{t} — {a}" for (a, t), _ in Counter((r["artist"], r["track"]) for r in recent_7).most_common(5)]
        u_hist[week_key] = {"date": now_kst.strftime("%Y-%m-%d"), "artists": top_a, "tracks": top_t}

    # 최근 6주 요약 반환
    weeks = sorted(u_hist.keys())[-6:]
    return [{"week": w, **u_hist[w]} for w in weeks]


def compute_chart_trends(chart_stats, unifier=None):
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
                            "videoId": vid, "artist": info.get("a", "알 수 없음"),
                            "track": info.get("t", vid), "rank": rank, "prevRank": prev_rank[vid], "delta": delta,
                        })
            jumps.sort(key=lambda x: (-x["delta"], x["rank"]))
            movers[code] = jumps[:10]

    countries_obj = (chart_stats or {}).get("countries") or {}
    vid_entries = defaultdict(lambda: {"countries": {}, "artist": "", "track": "", "videoId": ""})
    chart_track_keys = set()

    for code in ("kr", "us", "jp"):
        rankings = ((countries_obj.get(code) or {}).get("daily") or {}).get("rankings") or []
        for it in rankings:
            vid, artist, track, rank = it.get("videoId") or "", it.get("artist") or "", it.get("track") or "", it.get("rank") or 999
            na, nt = norm_text(unifier.resolve(artist) if unifier else artist), norm_text(track)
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
                rec["artist"], rec["track"], rec["videoId"] = artist, track, vid

    global_hits = []
    for rec in vid_entries.values():
        if len(rec["countries"]) >= 2:
            avg_rank = sum(rec["countries"].values()) / len(rec["countries"])
            global_hits.append({
                "videoId": rec["videoId"], "artist": rec["artist"], "track": rec["track"],
                "ranks": rec["countries"], "countryCount": len(rec["countries"]), "avgRank": round(avg_rank, 1),
            })
    global_hits.sort(key=lambda x: (-x["countryCount"], x["avgRank"]))

    return {
        "latestDate": latest_date, "compareDate": compare_date,
        "movers": movers, "globalHits": global_hits[:15],
    }, chart_track_keys



# =====================================================================
# 🗄️ SQLite 심층 통계 엔진 (queries/insights.sql 실행)
# - 한·미·일 3국 통합 도감, 찐팬 vs 원히트원더, 무한반복/몰아듣기,
#   차트 선구안 판독기, 친구 음악 궁합 JOIN, 요일별/최다재생 분석
# =====================================================================
def load_named_sql_queries(path):
    if not os.path.exists(path):
        return {}
    queries = {}
    cur_name = None
    buf = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            stripped = line.strip()
            if stripped.startswith("-- name:"):
                if cur_name and buf:
                    queries[cur_name] = "\n".join(buf).strip()
                cur_name = stripped.split(":", 1)[1].strip()
                buf = []
            elif cur_name is not None:
                buf.append(line.rstrip("\n"))
        if cur_name and buf:
            queries[cur_name] = "\n".join(buf).strip()
    return queries


def extract_yearly_rows(country_code, data, unifier=None):
    rows = []
    if not isinstance(data, dict):
        return rows
    years_obj = data.get("years") if isinstance(data.get("years"), dict) else data
    for y_str, tracks in years_obj.items():
        if not str(y_str).isdigit() or not isinstance(tracks, list):
            continue
        y = int(y_str)
        for idx, t in enumerate(tracks, start=1):
            if not isinstance(t, dict):
                continue
            artist = str(t.get("artist") or t.get("artist_name") or "").strip()
            track = str(t.get("track") or t.get("title") or t.get("song") or "").strip()
            na = norm_text(unifier.resolve(artist) if unifier else artist)
            nt = norm_text(track)
            if not na or not nt:
                continue
            try:
                rank = int(t.get("rank") or idx)
            except Exception:
                rank = idx
            rows.append((country_code, y, rank, artist, track, na, nt))
    return rows


def extract_chart_first_seen_rows(history_dir=HISTORY_DIR, unifier=None):
    first_seen = {}
    all_meta = {}
    all_days = {}
    for path in sorted(glob.glob(os.path.join(history_dir, "*.json"))):
        ydata = load_json(path, {})
        all_meta.update(ydata.get("meta") or {})
        all_days.update(ydata.get("days") or {})

    for date_str in sorted(all_days.keys()):
        day_obj = all_days.get(date_str) or {}
        for code in ("kr", "us", "jp"):
            for vid in (day_obj.get(code) or []):
                info = all_meta.get(vid) or {}
                artist = str(info.get("a") or "").strip()
                track = str(info.get("t") or "").strip()
                na = norm_text(unifier.resolve(artist) if unifier else artist)
                nt = norm_text(track)
                if not na or not nt:
                    continue
                key = (na, nt)
                if key not in first_seen:
                    first_seen[key] = (na, nt, artist, track, date_str, code)
    return list(first_seen.values())


def compute_all_sql_analytics(user_records_map, melon_data, us_data=None, jp_data=None, sql_path=SQL_QUERIES_FILE, history_dir=HISTORY_DIR, unifier=None):
    queries = load_named_sql_queries(sql_path)
    if not queries or not user_records_map:
        return {}

    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    results = {}
    try:
        cur = conn.cursor()
        cur.executescript("""
            CREATE TABLE listens (
                username TEXT,
                ts INTEGER,
                date_str TEXT,
                hour INTEGER,
                weekday INTEGER,
                artist TEXT,
                track TEXT,
                norm_artist TEXT,
                norm_track TEXT
            );
            CREATE TABLE yearly_charts (
                country TEXT,
                year INTEGER,
                rank INTEGER,
                artist TEXT,
                track TEXT,
                norm_artist TEXT,
                norm_track TEXT
            );
            CREATE TABLE chart_first_seen (
                norm_artist TEXT,
                norm_track TEXT,
                artist TEXT,
                track TEXT,
                first_date TEXT,
                country TEXT
            );
            CREATE INDEX idx_listens_user_ts ON listens(username, ts);
            CREATE INDEX idx_listens_user_norm ON listens(username, norm_artist, norm_track);
            CREATE INDEX idx_listens_user_date ON listens(username, date_str);
            CREATE INDEX idx_yearly_country_norm ON yearly_charts(country, norm_artist, norm_track);
            CREATE INDEX idx_yearly_country_year ON yearly_charts(country, year);
            CREATE INDEX idx_chart_first_norm ON chart_first_seen(norm_artist, norm_track);
        """)

        listen_rows = []
        for uname, records in user_records_map.items():
            for r in (records or []):
                dt = datetime.fromtimestamp(r["ts"], KST)
                listen_rows.append((
                    uname,
                    r["ts"],
                    dt.strftime("%Y-%m-%d"),
                    dt.hour,
                    dt.weekday(),  # 0=월 ~ 6=일
                    r["artist"],
                    r["track"],
                    norm_text(r["artist"]),
                    norm_text(r["track"]),
                ))
        if listen_rows:
            cur.executemany("INSERT INTO listens VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", listen_rows)

        yearly_rows = []
        yearly_rows.extend(extract_yearly_rows("kr", melon_data, unifier=unifier))
        yearly_rows.extend(extract_yearly_rows("us", us_data, unifier=unifier))
        yearly_rows.extend(extract_yearly_rows("jp", jp_data, unifier=unifier))
        if yearly_rows:
            cur.executemany("INSERT INTO yearly_charts VALUES (?, ?, ?, ?, ?, ?, ?)", yearly_rows)

        chart_first_rows = extract_chart_first_seen_rows(history_dir, unifier=unifier)
        if chart_first_rows:
            cur.executemany("INSERT INTO chart_first_seen VALUES (?, ?, ?, ?, ?, ?)", chart_first_rows)

        country_meta = {
            "kr": {"label": "한국 멜론", "flag": "🇰🇷"},
            "us": {"label": "미국 빌보드", "flag": "🇺🇸"},
            "jp": {"label": "일본 연간", "flag": "🇯🇵"},
        }
        day_names = ["월", "화", "수", "목", "금", "토", "일"]

        for uname, records in user_records_map.items():
            if not records:
                results[uname] = None
                continue
            params = {"user": uname}
            u_out = {}

            if "pokedex_by_country" in queries:
                rows = cur.execute(queries["pokedex_by_country"], params).fetchall()
                by_c = {r["country"]: r for r in rows}
                country_list = []
                for code in ("kr", "us", "jp"):
                    if code in by_c:
                        r = by_c[code]
                        country_list.append({
                            "country": code,
                            "flag": country_meta[code]["flag"],
                            "label": country_meta[code]["label"],
                            "matched": int(r["unique_matched"] or 0),
                            "total": int(r["total_unique"] or 0),
                            "pct": float(r["pct"] or 0),
                        })
                u_out["pokedexByCountry"] = country_list

            if "melon_pokedex_summary" in queries:
                row = cur.execute(queries["melon_pokedex_summary"], params).fetchone()
                if row:
                    u_out["melonPokedexSummary"] = {
                        "collectedEntries": int(row["collected_entries"] or 0),
                        "uniqueTracks": int(row["unique_tracks"] or 0),
                        "totalEntries": int(row["total_entries"] or 0),
                    }

            if "melon_pokedex_by_year" in queries:
                rows = cur.execute(queries["melon_pokedex_by_year"], params).fetchall()
                u_out["melonPokedexTopYears"] = [
                    {
                        "year": int(r["year"]),
                        "matched": int(r["matched_tracks"]),
                        "total": int(r["year_total"]),
                        "pct": float(r["pct"] or 0),
                    }
                    for r in rows
                ]

            if "top_marathon_days" in queries:
                rows = cur.execute(queries["top_marathon_days"], params).fetchall()
                u_out["topMarathonDays"] = [
                    {
                        "date": r["date_str"],
                        "plays": int(r["plays"]),
                        "uniqueArtists": int(r["unique_artists"]),
                        "topArtist": r["top_artist"],
                    }
                    for r in rows
                ]

            if "weekday_pattern" in queries:
                rows = cur.execute(queries["weekday_pattern"], params).fetchall()
                by_wd = {int(r["weekday"]): r for r in rows}
                u_out["weekdayPattern"] = [
                    {
                        "weekday": wd,
                        "label": day_names[wd],
                        "totalPlays": int(by_wd[wd]["total_plays"]) if wd in by_wd else 0,
                        "activeDays": int(by_wd[wd]["active_days"]) if wd in by_wd else 0,
                        "avgPlays": float(by_wd[wd]["avg_plays"]) if wd in by_wd else 0.0,
                    }
                    for wd in range(7)
                ]

            if "true_fan_artists" in queries:
                rows = cur.execute(queries["true_fan_artists"], params).fetchall()
                u_out["trueFanArtists"] = [
                    {
                        "artist": r["artist"],
                        "totalPlays": int(r["total_plays"]),
                        "uniqueTracks": int(r["unique_tracks"]),
                        "avgPerTrack": float(r["avg_per_track"] or 0),
                    }
                    for r in rows
                ]

            if "one_hit_wonder_artists" in queries:
                rows = cur.execute(queries["one_hit_wonder_artists"], params).fetchall()
                u_out["oneHitWonders"] = [
                    {
                        "artist": r["artist"],
                        "totalPlays": int(r["total_plays"]),
                        "uniqueTracks": int(r["unique_tracks"]),
                        "topTrack": r["top_track"],
                        "topTrackPlays": int(r["top_track_plays"]),
                        "concentrationPct": int(round(float(r["concentration_pct"] or 0))),
                    }
                    for r in rows
                ]

            if "longest_repeat_streak" in queries:
                row = cur.execute(queries["longest_repeat_streak"], params).fetchone()
                u_out["longestRepeat"] = (
                    {
                        "artist": row["artist"],
                        "track": row["track"],
                        "count": int(row["repeat_count"]),
                        "date": row["date_str"],
                    }
                    if row else None
                )

            if "longest_binge_session" in queries:
                row = cur.execute(queries["longest_binge_session"], params).fetchone()
                u_out["longestSession"] = (
                    {
                        "date": row["date_str"],
                        "tracks": int(row["track_count"]),
                        "minutes": int(round(float(row["duration_min"] or 0))),
                    }
                    if row else None
                )

            if "early_bird_chart_picks" in queries:
                rows = cur.execute(queries["early_bird_chart_picks"], params).fetchall()
                u_out["earlyBirdPicks"] = [
                    {
                        "artist": r["artist"],
                        "track": r["track"],
                        "firstListened": r["first_listened"],
                        "firstCharted": r["first_charted"],
                        "country": r["country"],
                        "daysAhead": int(r["days_ahead"] or 0),
                        "plays": int(r["play_count"] or 0),
                    }
                    for r in rows
                ]

            if "friend_compatibility" in queries and len(user_records_map) >= 2:
                rows = cur.execute(queries["friend_compatibility"], params).fetchall()
                compat_list = []
                for r in rows:
                    shared_top = None
                    if "friend_shared_top_track" in queries:
                        st_row = cur.execute(
                            queries["friend_shared_top_track"],
                            {"user": uname, "friend": r["friend"]},
                        ).fetchone()
                        if st_row:
                            shared_top = {
                                "artist": st_row["artist"],
                                "track": st_row["track"],
                                "plays": int(st_row["combined_plays"]),
                            }
                    compat_list.append({
                        "friend": r["friend"],
                        "sharedArtists": int(r["shared_artists"] or 0),
                        "sharedTracks": int(r["shared_tracks"] or 0),
                        "matchPct": float(r["match_pct"] or 0),
                        "sharedTopTrack": shared_top,
                    })
                u_out["friendCompatibility"] = compat_list
            else:
                u_out["friendCompatibility"] = []

            results[uname] = u_out

        return results
    except Exception as e:
        print(f"  - [경고] SQL 심층 통계 실행 실패: {e}")
        return {}
    finally:
        conn.close()


def main():
    print("=== 음악 심층 인사이트 & 다이어리(insights.json / music-diary.json) 생성 시작 ===")
    users = get_target_users()
    shift_owner = (os.environ.get("SHIFT_USER") or "SaveOurSoul").strip().lower()

    raw_cache = load_json(RAW_CACHE_FILE, {})
    meta_cache = load_json(META_CACHE_FILE, {})
    melon_data = load_json(MELON_YEARLY_FILE, {})
    us_data = load_json(US_YEARLY_FILE, {})
    jp_data = load_json(JP_YEARLY_FILE, {})
    chart_stats = load_json(CHART_STATS_FILE, {})
    diary = load_json(DIARY_FILE, {"weather": {}, "shifts": {}, "rankHistory": {}})

    # 매일 날씨(무료 Open-Meteo) & 교대근무(Secret SHIFT_ICAL_URL) 누적
    update_weather_diary(diary)
    update_shifts_diary(diary)

    # 전체 유저 기록 로드 후 가수 이름 통합기(3대 규칙) 구축 및 적용
    user_records_map = {user: load_user_listens(user, raw_cache) for user in users}
    unifier = ArtistUnifier()
    for records in user_records_map.values():
        for rec in records:
            unifier.add(rec["artist"], rec.get("artist_mbid") or "")
    unifier.finalize()

    for user, records in user_records_map.items():
        for rec in records:
            raw_a = rec["artist"]
            uni_a = unifier.resolve(raw_a) or raw_a
            if uni_a != raw_a:
                rec["raw_artist"] = raw_a
                rec["artist"] = uni_a

    track_year, artist_median = build_year_lookup(melon_data, meta_cache, unifier=unifier)
    melon_track_keys = set(track_year.keys())
    chart_trends, chart_track_keys = compute_chart_trends(chart_stats, unifier=unifier)

    today_str = datetime.now(KST).strftime("%Y-%m-%d")
    out = {
        "updatedAt": datetime.now(KST).strftime("%Y-%m-%d %H:%M KST"),
        "todayWeather": (diary.get("weather") or {}).get(today_str),
        "chartTrends": chart_trends,
        "users": {},
    }

    sql_analytics_map = compute_all_sql_analytics(user_records_map, melon_data, us_data, jp_data, unifier=unifier)

    meta_updated = False
    for user in users:
        records = user_records_map.get(user) or []
        print(f"  - [{user}] 총 {len(records)}곡 분석 중...")
        if records:
            if enrich_years_with_itunes(records, track_year, meta_cache):
                meta_updated = True

        music_age = compute_music_age(records, track_year, artist_median)
        hipster = compute_hipster_index(records, melon_track_keys, chart_track_keys)
        life_rhythm, shift_music, commute_insights = compute_life_and_shift_rhythm(
            records,
            diary.get("shifts") or {},
            include_shifts=(user.lower() == shift_owner),
            diary=diary,
            username=user,
            unifier=unifier,
        )
        rank_hist = update_rank_history(diary, user, records)

        out["users"][user] = {
            "totalAnalyzed": len(records),
            "musicAge": music_age,
            "radar": compute_radar_stats(records, chart_track_keys),
            "artistJourneys": compute_artist_journeys(records),
            "routines": compute_routines_and_combos(records),
            "achievements": compute_achievements(records, music_age, hipster),
            "hipster": hipster,
            "seasons": compute_seasonal_taste(records),
            "lifeRhythm": life_rhythm,
            "shiftMusic": shift_music,
            "commuteInsights": commute_insights,
            "timeCapsule": compute_time_capsule(records),
            "weatherMusic": compute_weather_music(records, diary.get("weather") or {}),
            "rankHistory": rank_hist,
            "worldcupPool": compute_worldcup_pool(records, meta_cache),
            "sqlAnalytics": sql_analytics_map.get(user),
        }

    if meta_updated:
        save_json(META_CACHE_FILE, meta_cache)
        print(f"  - {META_CACHE_FILE} 발매 연도/커버 캐시 갱신 완료")

    save_json(DIARY_FILE, diary)
    save_json(OUT_FILE, out)
    print(f"=== 완료! {OUT_FILE} & {DIARY_FILE} 저장됨 ===")


if __name__ == "__main__":
    main()
