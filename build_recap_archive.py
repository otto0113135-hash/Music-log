import json
import os
import re
import time
import unicodedata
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

MAX_NEW_META_LOOKUPS = int(os.environ.get("MAX_NEW_META_LOOKUPS", "160"))
MAX_LISTENS_PER_USER = int(os.environ.get("MAX_LISTENS_PER_USER", "50000"))

SESSION = requests.Session()
SESSION.headers.update({"User-Agent": "Music-log-Recap-Archiver/2.0"})

WEEKDAY_KR = ["월", "화", "수", "목", "금", "토", "일"]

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
    solo_mbid = extract_solo_artist_mbid(mapping.get("artist_mbids") or info.get("artist_mbids"))
    return {
        "ts": int(item.get("listened_at") or 0),
        "a": (meta.get("artist_name") or "알 수 없음").strip(),
        "t": (meta.get("track_name") or "제목 없음").strip(),
        "al": (meta.get("release_name") or "").strip(),
        "d": int(dur_ms),
        "cm": mapping.get("caa_release_mbid") or "",
        "ci": mapping.get("caa_id") or "",
        "am": solo_mbid,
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


def lookup_itunes_meta(meta_cache, artist, track, remaining_budget, want_preview=False):
    key = f"{artist.lower().strip()}|||{track.lower().strip()}"
    cached = meta_cache.get(key)
    if cached is not None:
        # 기존 캐시에 preview 키가 없으면 want_preview일 때만 예산 내에서 보강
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


def build_period_summary(key, label, sub_label, listens, meta_cache, budget_box, period_type="yearly"):
    total_plays = len(listens)
    total_ms = sum(x["d"] for x in listens)
    total_minutes = max(1, round(total_ms / 60000)) if total_plays > 0 else 0

    # 시간순 오름차순 정렬 (첫 곡, 아티스트 첫 감상일, 마일스톤 계산용)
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
    day_stats = defaultdict(lambda: {"plays": 0, "ms": 0, "tracks": defaultdict(int)})
    week_stats = defaultdict(lambda: {"plays": 0, "ms": 0, "tracks": defaultdict(int), "iso_y": 0, "iso_w": 0})
    month_buckets = defaultdict(lambda: defaultdict(lambda: {"plays": 0, "ms": 0, "cm": "", "ci": "", "artist": "", "track": ""}))
    month_week_buckets = defaultdict(lambda: defaultdict(lambda: {"plays": 0, "ms": 0, "cm": "", "ci": "", "artist": "", "track": ""}))

    date_set = set()
    hourly = [0] * 24
    weekday = [0] * 7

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

        # 버킷 키 (TOP 20 추이 미니 그래프용)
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

        # 앨범 집계 (앨범명이 비어 있으면 곡명으로 대체하지 않고 별도 집계)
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

        # 일별·주별 집계
        ds = day_stats[dk]
        ds["plays"] += 1
        ds["ms"] += d
        ds["tracks"][tk] += 1

        iso_y, iso_w, _ = dt.isocalendar()
        wk_key = f"{iso_y}-W{iso_w:02d}"
        ws = week_stats[wk_key]
        ws["plays"] += 1
        ws["ms"] += d
        ws["iso_y"] = iso_y
        ws["iso_w"] = iso_w
        ws["tracks"][tk] += 1

        # 월별 1위곡(타임머신) 집계
        ym_key = f"{dt.year}-{dt.month:02d}"
        mb = month_buckets[ym_key][tk]
        mb["plays"] += 1
        mb["ms"] += d
        mb["artist"] = a
        mb["track"] = t
        if not mb["ci"] and row.get("ci"):
            mb["cm"] = row["cm"]
            mb["ci"] = row["ci"]

        # 월간 타임머신용 주차별 1위곡 집계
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

    # 기간별 상위 곡 조회 한도 (JSON 경량화 유지)
    top_n_limit = 10 if period_type == "weekly" else (15 if period_type == "monthly" else 20)
    ranked_tracks = sorted(track_stats.values(), key=lambda x: (x["plays"], x["ms"]), reverse=True)
    top_tracks_raw = ranked_tracks[:top_n_limit]
    top_artists_raw = sorted(artist_stats.items(), key=lambda kv: (kv[1]["plays"], kv[1]["ms"]), reverse=True)[:5]
    top_albums_raw = sorted(album_stats.values(), key=lambda x: (x["plays"], x["ms"]), reverse=True)[:5]

    def resolve_art_and_meta(artist, track, cm, ci, want_preview=False):
        meta, budget_box[0] = lookup_itunes_meta(meta_cache, artist, track, budget_box[0], want_preview=want_preview)
        art = meta.get("art") or (f"https://coverartarchive.org/release/{cm}/{ci}-250.jpg" if cm and ci else "")
        return art, meta.get("genre") or "", meta.get("preview") or ""

    # 버킷 축 순서 고정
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

    # 기존 topTracks (상위 5곡 호환 유지)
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

    # 최애 아티스트 TOP 5 (기존 키 유지 + 3D 플립 카드용 상세 스탯 추가)
    top_artists = []
    for idx, (artist_name, info) in enumerate(top_artists_raw):
        best_track = max(info["tracks"].items(), key=lambda kv: kv[1])[0] if info["tracks"] else info["sample_track"]
        art, _, prev_url = resolve_art_and_meta(artist_name, best_track, info["cm"], info["ci"], want_preview=(idx < 3))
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

    # 최애 앨범 TOP 5
    top_albums = []
    for idx, al_item in enumerate(top_albums_raw):
        best_t = max(al_item["tracks"].items(), key=lambda kv: kv[1])[0] if al_item["tracks"] else al_item["album"]
        art, _, prev_url = resolve_art_and_meta(al_item["artist"], best_t, al_item["cm"], al_item["ci"], want_preview=(idx < 3))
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

    # 기간 첫 곡
    first_track = None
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

    # 최다 재생일
    busiest_day = None
    if day_stats:
        bd_key, bd_val = max(day_stats.items(), key=lambda kv: (kv[1]["plays"], kv[1]["ms"]))
        bd_dt = datetime.strptime(bd_key, "%Y-%m-%d")
        bd_top_tk = max(bd_val["tracks"].items(), key=lambda kv: kv[1])[0]
        bd_meta = meta_cache.get(f"{bd_top_tk[0].lower().strip()}|||{bd_top_tk[1].lower().strip()}") or {}
        busiest_day = {
            "date": bd_key,
            "label": f"{bd_dt.month}월 {bd_dt.day}일 ({WEEKDAY_KR[bd_dt.weekday()]})",
            "plays": bd_val["plays"],
            "minutes": max(1, round(bd_val["ms"] / 60000)),
            "topArtist": bd_top_tk[0],
            "topTrack": bd_top_tk[1],
            "artwork": bd_meta.get("art") or "",
            "previewUrl": bd_meta.get("preview") or "",
        }

    # 최다 재생 주간
    busiest_week = None
    if week_stats and period_type in ("quarterly", "halfyearly", "yearly"):
        bw_key, bw_val = max(week_stats.items(), key=lambda kv: (kv[1]["plays"], kv[1]["ms"]))
        mon = datetime.fromisocalendar(bw_val["iso_y"], bw_val["iso_w"], 1).date()
        sun = mon + timedelta(days=6)
        bw_top_tk = max(bw_val["tracks"].items(), key=lambda kv: kv[1])[0]
        bw_meta = meta_cache.get(f"{bw_top_tk[0].lower().strip()}|||{bw_top_tk[1].lower().strip()}") or {}
        busiest_week = {
            "key": bw_key,
            "label": f"{bw_val['iso_w']}주차",
            "subLabel": f"{mon.strftime('%m.%d')} ~ {sun.strftime('%m.%d')}",
            "plays": bw_val["plays"],
            "minutes": max(1, round(bw_val["ms"] / 60000)),
            "topArtist": bw_top_tk[0],
            "topTrack": bw_top_tk[1],
            "artwork": bw_meta.get("art") or "",
            "previewUrl": bw_meta.get("preview") or "",
        }

    # 월별 / 주차별 대표곡 타임머신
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

    # 장르 집계 (캐시에 이미 있는 곡 + 상위 20곡 우선 조회)
    genre_counts = defaultdict(int)
    for item in ranked_tracks[:20]:
        _, _, _ = resolve_art_and_meta(item["artist"], item["track"], item["cm"], item["ci"], want_preview=False)

    total_genre_plays = 0
    for row in listens:
        mk = f"{row['a'].lower().strip()}|||{row['t'].lower().strip()}"
        g = (meta_cache.get(mk) or {}).get("genre") or ""
        if not g and row.get("raw_a") and row["raw_a"] != row["a"]:
            mk_raw = f"{row['raw_a'].lower().strip()}|||{row['t'].lower().strip()}"
            g = (meta_cache.get(mk_raw) or {}).get("genre") or ""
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
        "busiestDay": busiest_day,
        "busiestWeek": busiest_week,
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
    # 가수 이름 통합기 구축 (원본 raw_cache는 변경하지 않고 집계용 사본에만 적용)
    unifier = ArtistUnifier()
    for row in listens:
        unifier.add(row.get("a"), row.get("am") or "")
    unifier.finalize()

    unified_listens = []
    for row in listens:
        raw_a = row.get("a") or "알 수 없음"
        uni_a = unifier.resolve(raw_a) or raw_a
        if uni_a != raw_a:
            unified_listens.append({**row, "a": uni_a, "raw_a": raw_a})
        else:
            unified_listens.append(row)
    listens = unified_listens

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

    # 연간 → 반기 → 분기 → 월간 → 주간 순으로 메타 예산 우선 배분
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
    budget_box = [MAX_NEW_META_LOOKUPS]

    archive = {
        "updatedAt": datetime.now(KST).strftime("%Y-%m-%d %H:%M KST"),
        "users": {},
    }

    for user in USERS:
        print(f"\n=== [{user}] 리캡/랩드 아카이브 갱신 시작 ===")
        existing = raw_cache.get(user) or []
        merged = fetch_user_listens_incremental(user, existing)
        raw_cache[user] = merged
        archive["users"][user] = build_user_recaps(merged, meta_cache, budget_box)
        u_data = archive["users"][user]
        print(
            f"  -> 완료: 연간 {len(u_data['yearly'])}개 / 반기 {len(u_data['halfyearly'])}개 / "
            f"분기 {len(u_data['quarterly'])}개 / 월간 {len(u_data['monthly'])}개 / 주간 {len(u_data['weekly'])}개"
        )

    save_json(RAW_CACHE_FILE, raw_cache)
    save_json(META_CACHE_FILE, meta_cache)
    save_json_pretty(ARCHIVE_FILE, archive)
    print(f"\n=== 저장 완료: {ARCHIVE_FILE} (남은 메타 조회 예산: {budget_box[0]}) ===")


if __name__ == "__main__":
    main()
