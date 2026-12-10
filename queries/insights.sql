-- ============================================================================
-- Music-log SQL Deep Analytics Queries (SQLite)
-- build_insights.py 에서 로드하여 인메모리 SQLite DB로 실행됩니다.
-- ============================================================================

-- name: pokedex_by_country
SELECT
    y.country,
    COUNT(DISTINCT y.norm_artist || '|||' || y.norm_track) AS unique_matched,
    (SELECT COUNT(DISTINCT y2.norm_artist || '|||' || y2.norm_track)
       FROM yearly_charts y2
      WHERE y2.country = y.country) AS total_unique,
    ROUND(
        COUNT(DISTINCT y.norm_artist || '|||' || y.norm_track) * 100.0 /
        MAX(1, (SELECT COUNT(DISTINCT y2.norm_artist || '|||' || y2.norm_track)
                  FROM yearly_charts y2
                 WHERE y2.country = y.country)),
        1
    ) AS pct
FROM yearly_charts y
INNER JOIN (
    SELECT DISTINCT norm_artist, norm_track
    FROM listens
    WHERE username = :user AND norm_artist != '' AND norm_track != ''
) l
  ON y.norm_artist = l.norm_artist
 AND y.norm_track = l.norm_track
GROUP BY y.country;

-- name: melon_pokedex_summary
SELECT
    COUNT(DISTINCT y.year || '|||' || y.norm_artist || '|||' || y.norm_track) AS collected_entries,
    COUNT(DISTINCT y.norm_artist || '|||' || y.norm_track) AS unique_tracks,
    (SELECT COUNT(*) FROM yearly_charts WHERE country = 'kr') AS total_entries
FROM yearly_charts y
INNER JOIN (
    SELECT DISTINCT norm_artist, norm_track
    FROM listens
    WHERE username = :user AND norm_artist != '' AND norm_track != ''
) l
  ON y.norm_artist = l.norm_artist
 AND y.norm_track = l.norm_track
WHERE y.country = 'kr';

-- name: melon_pokedex_by_year
SELECT
    y.year,
    COUNT(DISTINCT y.norm_artist || '|||' || y.norm_track) AS matched_tracks,
    (SELECT COUNT(*) FROM yearly_charts y2 WHERE y2.country = 'kr' AND y2.year = y.year) AS year_total,
    ROUND(
        COUNT(DISTINCT y.norm_artist || '|||' || y.norm_track) * 100.0 /
        MAX(1, (SELECT COUNT(*) FROM yearly_charts y2 WHERE y2.country = 'kr' AND y2.year = y.year)),
        1
    ) AS pct
FROM yearly_charts y
INNER JOIN (
    SELECT DISTINCT norm_artist, norm_track
    FROM listens
    WHERE username = :user AND norm_artist != '' AND norm_track != ''
) l
  ON y.norm_artist = l.norm_artist
 AND y.norm_track = l.norm_track
WHERE y.country = 'kr'
GROUP BY y.year
ORDER BY matched_tracks DESC, y.year DESC
LIMIT 6;

-- name: top_marathon_days
WITH day_counts AS (
    SELECT
        date_str,
        COUNT(*) AS plays,
        COUNT(DISTINCT norm_artist) AS unique_artists
    FROM listens
    WHERE username = :user
    GROUP BY date_str
),
day_top_artist AS (
    SELECT
        date_str,
        artist,
        COUNT(*) AS artist_plays,
        ROW_NUMBER() OVER (PARTITION BY date_str ORDER BY COUNT(*) DESC, artist ASC) AS rn
    FROM listens
    WHERE username = :user
    GROUP BY date_str, artist
)
SELECT
    dc.date_str,
    dc.plays,
    dc.unique_artists,
    COALESCE(dta.artist, '') AS top_artist
FROM day_counts dc
LEFT JOIN day_top_artist dta
  ON dc.date_str = dta.date_str AND dta.rn = 1
ORDER BY dc.plays DESC, dc.date_str DESC
LIMIT 5;

-- name: weekday_pattern
SELECT
    weekday,
    COUNT(*) AS total_plays,
    COUNT(DISTINCT date_str) AS active_days,
    ROUND(COUNT(*) * 1.0 / MAX(1, COUNT(DISTINCT date_str)), 1) AS avg_plays
FROM listens
WHERE username = :user
GROUP BY weekday
ORDER BY weekday ASC;

-- name: true_fan_artists
SELECT
    MAX(artist) AS artist,
    COUNT(*) AS total_plays,
    COUNT(DISTINCT norm_track) AS unique_tracks,
    ROUND(COUNT(*) * 1.0 / MAX(1, COUNT(DISTINCT norm_track)), 1) AS avg_per_track
FROM listens
WHERE username = :user AND norm_artist != '' AND norm_track != ''
GROUP BY norm_artist
HAVING COUNT(DISTINCT norm_track) >= 5 AND COUNT(*) >= 10
ORDER BY unique_tracks DESC, total_plays DESC
LIMIT 4;

-- name: one_hit_wonder_artists
WITH artist_totals AS (
    SELECT
        norm_artist,
        MAX(artist) AS artist,
        COUNT(*) AS total_plays,
        COUNT(DISTINCT norm_track) AS unique_tracks
    FROM listens
    WHERE username = :user AND norm_artist != '' AND norm_track != ''
    GROUP BY norm_artist
    HAVING COUNT(*) >= 5
),
top_track_per_artist AS (
    SELECT
        norm_artist,
        MAX(track) AS top_track,
        COUNT(*) AS top_track_plays,
        ROW_NUMBER() OVER (PARTITION BY norm_artist ORDER BY COUNT(*) DESC, MAX(track) ASC) AS rn
    FROM listens
    WHERE username = :user AND norm_artist != '' AND norm_track != ''
    GROUP BY norm_artist, norm_track
)
SELECT
    a.artist,
    a.total_plays,
    a.unique_tracks,
    t.top_track,
    t.top_track_plays,
    ROUND(t.top_track_plays * 100.0 / a.total_plays, 0) AS concentration_pct
FROM artist_totals a
INNER JOIN top_track_per_artist t
  ON a.norm_artist = t.norm_artist AND t.rn = 1
WHERE (t.top_track_plays * 1.0 / a.total_plays) >= 0.80
  AND a.unique_tracks <= 2
ORDER BY a.total_plays DESC
LIMIT 4;

-- name: longest_repeat_streak
WITH ordered AS (
    SELECT
        ts,
        date_str,
        artist,
        track,
        norm_artist,
        norm_track,
        LAG(norm_artist) OVER (ORDER BY ts) AS prev_a,
        LAG(norm_track) OVER (ORDER BY ts) AS prev_t,
        LAG(ts) OVER (ORDER BY ts) AS prev_ts
    FROM listens
    WHERE username = :user
),
flags AS (
    SELECT
        *,
        CASE
            WHEN norm_artist = prev_a
             AND norm_track = prev_t
             AND (ts - prev_ts) <= 1200 THEN 0
            ELSE 1
        END AS is_new
    FROM ordered
),
grouped AS (
    SELECT
        *,
        SUM(is_new) OVER (ORDER BY ts ROWS UNBOUNDED PRECEDING) AS grp
    FROM flags
)
SELECT
    MAX(artist) AS artist,
    MAX(track) AS track,
    COUNT(*) AS repeat_count,
    MIN(date_str) AS date_str
FROM grouped
GROUP BY grp
HAVING COUNT(*) >= 2
ORDER BY repeat_count DESC, MAX(ts) DESC
LIMIT 1;

-- name: longest_binge_session
WITH ordered AS (
    SELECT
        ts,
        date_str,
        artist,
        LAG(ts) OVER (ORDER BY ts) AS prev_ts
    FROM listens
    WHERE username = :user
),
flags AS (
    SELECT
        *,
        CASE
            WHEN prev_ts IS NOT NULL AND (ts - prev_ts) <= 900 THEN 0
            ELSE 1
        END AS is_new
    FROM ordered
),
grouped AS (
    SELECT
        *,
        SUM(is_new) OVER (ORDER BY ts ROWS UNBOUNDED PRECEDING) AS grp
    FROM flags
)
SELECT
    MIN(date_str) AS date_str,
    COUNT(*) AS track_count,
    ROUND((MAX(ts) - MIN(ts)) / 60.0, 0) AS duration_min
FROM grouped
GROUP BY grp
HAVING COUNT(*) >= 3
ORDER BY track_count DESC, duration_min DESC
LIMIT 1;

-- name: early_bird_chart_picks
WITH user_first AS (
    SELECT
        norm_artist,
        norm_track,
        MAX(artist) AS artist,
        MAX(track) AS track,
        MIN(date_str) AS first_listened,
        COUNT(*) AS play_count
    FROM listens
    WHERE username = :user AND norm_artist != '' AND norm_track != ''
    GROUP BY norm_artist, norm_track
)
SELECT
    u.artist,
    u.track,
    u.first_listened,
    c.first_date AS first_charted,
    c.country,
    CAST(julianday(c.first_date) - julianday(u.first_listened) AS INTEGER) AS days_ahead,
    u.play_count
FROM user_first u
INNER JOIN chart_first_seen c
  ON u.norm_artist = c.norm_artist
 AND u.norm_track = c.norm_track
WHERE julianday(c.first_date) - julianday(u.first_listened) >= 1
ORDER BY days_ahead DESC, u.play_count DESC
LIMIT 5;

-- name: friend_compatibility
WITH my_artists AS (
    SELECT DISTINCT norm_artist
    FROM listens
    WHERE username = :user AND norm_artist != ''
),
my_tracks AS (
    SELECT DISTINCT norm_artist, norm_track
    FROM listens
    WHERE username = :user AND norm_artist != '' AND norm_track != ''
),
other_users AS (
    SELECT DISTINCT username
    FROM listens
    WHERE username != :user
),
artist_overlap AS (
    SELECT
        o.username AS friend,
        COUNT(DISTINCT CASE WHEN m.norm_artist IS NOT NULL THEN l.norm_artist END) AS shared_artists,
        COUNT(DISTINCT l.norm_artist) AS friend_artists
    FROM other_users o
    INNER JOIN listens l ON l.username = o.username AND l.norm_artist != ''
    LEFT JOIN my_artists m ON l.norm_artist = m.norm_artist
    GROUP BY o.username
),
track_overlap AS (
    SELECT
        o.username AS friend,
        COUNT(DISTINCT CASE WHEN m.norm_track IS NOT NULL THEN l.norm_artist || '|||' || l.norm_track END) AS shared_tracks
    FROM other_users o
    INNER JOIN listens l ON l.username = o.username AND l.norm_artist != '' AND l.norm_track != ''
    LEFT JOIN my_tracks m ON l.norm_artist = m.norm_artist AND l.norm_track = m.norm_track
    GROUP BY o.username
)
SELECT
    ao.friend,
    ao.shared_artists,
    COALESCE(to2.shared_tracks, 0) AS shared_tracks,
    ROUND(
        ao.shared_artists * 100.0 /
        MAX(1, (SELECT COUNT(*) FROM my_artists) + ao.friend_artists - ao.shared_artists),
        1
    ) AS match_pct
FROM artist_overlap ao
LEFT JOIN track_overlap to2 ON ao.friend = to2.friend
ORDER BY match_pct DESC, shared_tracks DESC
LIMIT 5;

-- name: friend_shared_top_track
WITH my_t AS (
    SELECT norm_artist, norm_track, MAX(artist) AS artist, MAX(track) AS track, COUNT(*) AS my_cnt
    FROM listens
    WHERE username = :user AND norm_artist != '' AND norm_track != ''
    GROUP BY norm_artist, norm_track
),
fr_t AS (
    SELECT norm_artist, norm_track, COUNT(*) AS fr_cnt
    FROM listens
    WHERE username = :friend AND norm_artist != '' AND norm_track != ''
    GROUP BY norm_artist, norm_track
)
SELECT
    m.artist,
    m.track,
    (m.my_cnt + f.fr_cnt) AS combined_plays
FROM my_t m
INNER JOIN fr_t f
  ON m.norm_artist = f.norm_artist AND m.norm_track = f.norm_track
ORDER BY combined_plays DESC
LIMIT 1;
