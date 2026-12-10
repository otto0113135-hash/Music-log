"""
[notify_telegram.py] 뮤직로그 텔레그램 알림 스크립트
- 기능 1: 최애 아티스트 신곡 감지 알림 (insights.json -> users[USER].artistJourneys 기반)
- 기능 2: 주간 리캡 요약 알림 (recap-archive.json -> users[USER].weekly 기반)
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
TARGET_USER = (os.environ.get("LB_USERNAME") or "SaveOurSoul").strip()
SITE_URL = os.environ.get("MUSIC_LOG_URL", "https://otto0113135-hash.github.io/Music-log/").strip()


def send_telegram(text: str, button_text: str = "", button_url: str = ""):
    if not BOT_TOKEN or not CHAT_ID:
        print("TG_TOKEN 또는 TG_CHAT_ID가 설정되지 않아 전송을 건너뜁니다.")
        return
    url = f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage"
    body = {
        "chat_id": CHAT_ID,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    if button_text and button_url:
        body["reply_markup"] = {
            "inline_keyboard": [[{"text": button_text, "url": button_url}]]
        }
    payload = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        print("텔레그램 전송 완료:", resp.status)


def load_json(path: str):
    if not os.path.exists(path):
        return None
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def get_user_section(data: dict):
    if not isinstance(data, dict):
        return None
    users = data.get("users")
    if isinstance(users, dict) and users:
        if TARGET_USER in users:
            return users[TARGET_USER]
        # 기본 사용자가 없으면 첫 번째 사용자 반환
        return next(iter(users.values()))
    return data


def check_new_releases():
    insights = load_json("insights.json")
    user_data = get_user_section(insights)
    artists = []
    if isinstance(user_data, dict):
        journeys = user_data.get("artistJourneys") or user_data.get("journeys") or user_data.get("topArtists") or []
        for item in journeys[:10]:
            name = (item.get("artist") or item.get("name")) if isinstance(item, dict) else str(item)
            if name and name not in artists:
                artists.append(name)

    if not artists:
        print("최애 아티스트 목록을 찾지 못했습니다.")
        return

    print("신곡 체크 대상 아티스트:", ", ".join(artists[:8]))
    now = datetime.datetime.now(datetime.timezone.utc)
    cutoff = now - datetime.timedelta(days=2)  # 최근 48시간 이내 신곡
    found = []

    for artist in artists[:8]:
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
        send_telegram(
            "\n".join(lines),
            button_text="🎧 뮤직로그에서 바로 듣기",
            button_url=f"{SITE_URL.rstrip('/')}/?tab=discover"
        )
    else:
        print("최근 48시간 이내 최애 아티스트 신곡이 없습니다.")


def send_weekly_recap():
    recap = load_json("recap-archive.json")
    user_data = get_user_section(recap)
    if not isinstance(user_data, dict):
        print("recap-archive.json에서 사용자 데이터를 찾을 수 없습니다.")
        return

    weekly = user_data.get("weekly") or {}
    if isinstance(weekly, dict) and weekly:
        latest_key = sorted(weekly.keys())[-1]
        entry = weekly[latest_key]
    elif isinstance(weekly, list) and weekly:
        entry = weekly[-1]
        latest_key = entry.get("key") or entry.get("label") or "이번 주"
    else:
        print("주간 리캡 데이터가 비어 있습니다.")
        return

    label = entry.get("label") or latest_key
    sub_label = entry.get("subLabel") or ""
    period_str = f"{label} ({sub_label})" if sub_label else label

    total_plays = entry.get("totalPlays") or entry.get("totalListens") or entry.get("total") or 0
    total_mins = entry.get("totalMinutes") or 0
    top_artists = entry.get("topArtists") or []
    top_tracks = entry.get("topTracks") or []
    personality = entry.get("personality") or {}

    a1_obj = top_artists[0] if top_artists and isinstance(top_artists[0], dict) else {}
    t1_obj = top_tracks[0] if top_tracks and isinstance(top_tracks[0], dict) else {}

    a1 = a1_obj.get("artist") or a1_obj.get("name") or "-"
    a1_plays = a1_obj.get("plays")
    a1_str = f"{a1} ({a1_plays}회)" if a1_plays else a1

    t1 = t1_obj.get("track") or "-"
    t1_artist = t1_obj.get("artist") or ""
    t1_plays = t1_obj.get("plays")
    t1_str = f"{t1} - {t1_artist}" if t1_artist else t1
    if t1_plays:
        t1_str += f" ({t1_plays}회)"

    p_line = ""
    if personality.get("title"):
        p_emoji = personality.get("emoji") or "✨"
        p_line = f"\n{p_emoji} 이번 주 성향: <b>{personality['title']}</b>"

    time_str = f" · {total_mins}분" if total_mins else ""

    msg = (
        f"🎬 <b>뮤직로그 주간 결산 — {period_str}</b>\n\n"
        f"🎵 총 재생: <b>{total_plays}곡{time_str}</b>\n"
        f"🎤 최애 아티스트: <b>{a1_str}</b>\n"
        f"🔥 최애 곡: <b>{t1_str}</b>"
        f"{p_line}\n\n"
        f"아래 버튼을 눌러 주간 리캡 스토리를 바로 확인해 보세요!"
    )
    recap_url = f"{SITE_URL.rstrip('/')}/?tab=studio&recap=weekly&key={urllib.parse.quote(str(latest_key))}"
    send_telegram(
        msg,
        button_text="🎬 주간 리캡 스토리 바로 보기",
        button_url=recap_url
    )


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
