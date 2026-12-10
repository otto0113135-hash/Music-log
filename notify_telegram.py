"""
[notify_telegram.py] 뮤직로그 텔레그램 알림 스크립트
- 기능 1: 최애 아티스트 신곡 감지 알림 (최근 7일 이내 발매곡)
- 기능 2: 주간 리캡 요약 알림 (매주 월요일 또는 --mode weekly 실행 시)
필요한 GitHub Secrets: TG_TOKEN, TG_CHAT_ID
"""
import argparse
import datetime
import json
import os
import urllib.parse
import urllib.request

BOT_TOKEN = (os.environ.get("TG_TOKEN") or os.environ.get("TELEGRAM_BOT_TOKEN") or "").strip()
CHAT_ID = (os.environ.get("TG_CHAT_ID") or os.environ.get("TELEGRAM_CHAT_ID") or "").strip()
SITE_URL = os.environ.get("MUSIC_LOG_URL", "https://otto0113135-hash.github.io/Music-log/").strip()


def send_telegram(text: str):
    if not BOT_TOKEN or not CHAT_ID:
        print("TG_TOKEN 또는 TG_CHAT_ID가 설정되지 않아 전송을 건너뜁니다.")
        return
    url = f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage"
    payload = json.dumps({
        "chat_id": CHAT_ID,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": False,
    }).encode("utf-8")
    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        print("텔레그램 전송 완료:", resp.status)


def load_json(path: str):
    if not os.path.exists(path):
        return None
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def check_new_releases():
    # insights.json 또는 recap-archive.json에서 최애 아티스트 추출
    artists = []
    insights = load_json("insights.json")
    if isinstance(insights, dict):
        journeys = insights.get("journeys") or insights.get("topArtists") or []
        for item in journeys[:8]:
            name = item.get("artist") or item.get("name") if isinstance(item, dict) else str(item)
            if name and name not in artists:
                artists.append(name)

    if not artists:
        print("최애 아티스트 목록을 찾지 못했습니다.")
        return

    now = datetime.datetime.now(datetime.timezone.utc)
    cutoff = now - datetime.timedelta(days=2)  # 최근 48시간 이내 신곡
    found = []

    for artist in artists[:6]:
        q = urllib.parse.quote(artist)
        url = f"https://itunes.apple.com/search?term={q}&media=music&entity=song&country=KR&limit=10"
        try:
            with urllib.request.urlopen(url, timeout=10) as r:
                data = json.loads(r.read().decode("utf-8"))
            for item in data.get("results", []):
                rel = item.get("releaseDate")
                if not rel:
                    continue
                rel_dt = datetime.datetime.fromisoformat(rel.replace("Z", "+00:00"))
                if rel_dt >= cutoff and artist.lower() in (item.get("artistName", "").lower()):
                    key = f"{item.get('artistName')} - {item.get('trackName')}"
                    if key not in [f[0] for f in found]:
                        found.append((key, rel[:10]))
        except Exception as e:
            print(f"{artist} 조회 실패:", e)

    if found:
        lines = ["📡 <b>최애 아티스트 신곡 알림!</b>\n"]
        for title, date_str in found[:10]:
            lines.append(f"• {title} ({date_str})")
        lines.append(f'\n<a href="{SITE_URL}">🎧 뮤직로그에서 바로 듣기</a>')
        send_telegram("\n".join(lines))
    else:
        print("최근 48시간 이내 최애 아티스트 신곡이 없습니다.")


def send_weekly_recap():
    recap = load_json("recap-archive.json")
    if not isinstance(recap, dict):
        print("recap-archive.json을 찾을 수 없습니다.")
        return

    weekly = recap.get("weekly") or {}
    if isinstance(weekly, dict) and weekly:
        latest_key = sorted(weekly.keys())[-1]
        entry = weekly[latest_key]
    elif isinstance(weekly, list) and weekly:
        entry = weekly[-1]
        latest_key = entry.get("period", "이번 주")
    else:
        print("주간 리캡 데이터가 비어 있습니다.")
        return

    total = entry.get("totalListens") or entry.get("total") or 0
    top_artists = entry.get("topArtists") or []
    top_tracks = entry.get("topTracks") or []

    a1 = top_artists[0].get("name", "-") if top_artists and isinstance(top_artists[0], dict) else "-"
    t1 = top_tracks[0].get("track", "-") if top_tracks and isinstance(top_tracks[0], dict) else "-"

    msg = (
        f"🎬 <b>뮤직로그 주간 결산 ({latest_key})</b>\n\n"
        f"🎵 총 재생 곡수: <b>{total}곡</b>\n"
        f"🎤 최애 아티스트: <b>{a1}</b>\n"
        f"🔥 최애 곡: <b>{t1}</b>\n\n"
        f'<a href="{SITE_URL}">📊 스튜디오에서 리캡 스토리 보기</a>'
    )
    send_telegram(msg)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["auto", "radar", "weekly", "all"], default="auto")
    args = parser.parse_args()

    kst = datetime.timezone(datetime.timedelta(hours=9))
    is_monday = datetime.datetime.now(kst).weekday() == 0

    if args.mode in ("auto", "radar", "all"):
        check_new_releases()
    if args.mode in ("weekly", "all") or (args.mode == "auto" and is_monday):
        send_weekly_recap()
