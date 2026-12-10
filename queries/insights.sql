-- ============================================================================
-- Music-log SQL Deep Analytics Queries (SQLite)
-- build_insights.py 에서 로드하여 인메모리 SQLite DB로 실행됩니다.
-- ============================================================================

-- name: melon_pokedex_summary
SELECT
    COUNT(DISTINCT m.year || '|||' || m.norm_artist || '|||' || m.norm_track) AS collected_entries,
    COUNT(DISTINCT m.norm_artist || '|||' || m.norm_track) AS unique_tracks,
    (SELECT COUNT(*) FROM melon_yearly) AS total_entries
FROM melon_yearly m
INNER JOIN (
    SELECT DISTINCT norm_artist, norm_track
    FROM listens
    WHERE norm_artist != '' AND norm_track != ''
) l
  ON m.norm_artist = l.norm_artist
 AND m.norm_track = l.norm_track;

-- name: melon_pokedex_by_year
SELECT
    m.year,
    COUNT(DISTINCT m.norm_artist || '|||' || m.norm_track) AS matched_tracks,
    (SELECT COUNT(*) FROM melon_yearly m2 WHERE m2.year = m.year) AS year_total,
    ROUND(
        COUNT(DISTINCT m.norm_artist || '|||' || m.norm_track) * 100.0 /
        MAX(1, (SELECT COUNT(*) FROM melon_yearly m2 WHERE m2.year = m.year)),
        1
    ) AS pct
FROM melon_yearly m
INNER JOIN (
    SELECT DISTINCT norm_artist, norm_track
    FROM listens
    WHERE norm_artist != '' AND norm_track != ''
) l
  ON m.norm_artist = l.norm_artist
 AND m.norm_track = l.norm_track
GROUP BY m.year
ORDER BY matched_tracks DESC, m.year DESC
LIMIT 6;

-- name: top_marathon_days
WITH day_counts AS (
    SELECT
        date_str,
        COUNT(*) AS plays,
        COUNT(DISTINCT norm_artist) AS unique_artists
    FROM listens
    GROUP BY date_str
),
day_top_artist AS (
    SELECT
        date_str,
        artist,
        COUNT(*) AS artist_plays,
        ROW_NUMBER() OVER (PARTITION BY date_str ORDER BY COUNT(*) DESC, artist ASC) AS rn
    FROM listens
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
GROUP BY weekday
ORDER BY weekday ASC;
