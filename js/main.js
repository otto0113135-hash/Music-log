/**
 * ============================================================================
 * [js/main.js] 앱 초기화 · 탭/모달 제어 · MacroDroid 웹훅 · 이벤트 바인딩
 * - 메인 탭 전환(switchTab) 및 온보딩/설정/상세 모달 제어
 * - MacroDroid 실행 신호(웹훅 + 쿨다운) 및 30초 자동 새로고침 타이머
 * - 전체 UI 버튼/폼/키보드/터치 이벤트 리스너 등록 및 앱 시작(init)
 * ============================================================================
 */

function switchTab(tabName) {
            state.activeTab = tabName;

            document.getElementById('period-bar-wrapper').classList.toggle('hidden', ['home', 'discover', 'rankings'].includes(tabName));

            ['home', 'discover', 'rankings', 'timeline', 'studio'].forEach(t => {
                document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tabName);
            });

            document.querySelectorAll('.nav-tab-btn').forEach(btn => {
                const active = btn.dataset.tab === tabName;
                btn.className = active
                    ? 'nav-tab-btn px-4 py-1.5 rounded-full text-xs font-extrabold transition bg-sp-green text-sp-fg shadow'
                    : 'nav-tab-btn px-4 py-1.5 rounded-full text-xs font-bold transition text-sp-subdued hover:text-white';
            });

            document.querySelectorAll('.mobile-nav-btn').forEach(btn => {
                const active = btn.dataset.tab === tabName;
                btn.className = active
                    ? 'mobile-nav-btn flex flex-col items-center justify-center py-1.5 rounded-2xl text-sp-green transition'
                    : 'mobile-nav-btn flex flex-col items-center justify-center py-1.5 rounded-2xl text-sp-subdued transition';
            });

            if (tabName === 'discover') {
                switchDiscoverSub(state.discoverSub);
            } else if (tabName === 'rankings') {
                loadMelonYearlyExplorer(false);
            } else if (tabName === 'studio') {
                loadRecapArchive(false);
                if (state.computed) {
                    renderRecapCanvas(state.computed);
                    renderCollageCanvas(state.computed);
                }
            }

            window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        function openOnboardingModal() {
            const m = document.getElementById('onboarding-modal');
            m.classList.remove('hidden');
            m.classList.add('flex');
        }

        function closeOnboardingModal() {
            const m = document.getElementById('onboarding-modal');
            m.classList.add('hidden');
            m.classList.remove('flex');
        }

        function openSettingsModal() {
            document.getElementById('setting-username').value = settings.username;
            document.getElementById('setting-daily-goal').value = settings.dailyGoal;
            document.getElementById('setting-goal-preview').textContent = `${settings.dailyGoal}곡`;
            document.getElementById('setting-ytm-pkg').value = settings.ytmPackage || '';
            document.getElementById('setting-macro-webhook').value = settings.macroWebhookUrl || '';
            document.getElementById('setting-macro-cooldown').value = Number(settings.macroCooldownSec) || 60;
            document.getElementById('setting-gh-repo').value = settings.ghRepo || '';
            document.getElementById('setting-gh-token').value = settings.ghToken || '';
            document.getElementById('setting-auto-refresh').checked = settings.autoRefresh;
            document.getElementById('setting-fetch-artwork').checked = settings.fetchArtwork;
            document.querySelectorAll('.widget-toggle-chk').forEach(chk => { chk.checked = (settings.homeWidgets || DEFAULT_WIDGETS)[chk.dataset.wkey] !== false; });

            const m = document.getElementById('settings-modal');
            m.classList.remove('hidden');
            m.classList.add('flex');
        }

        function closeSettingsModal() {
            const m = document.getElementById('settings-modal');
            m.classList.add('hidden');
            m.classList.remove('flex');
        }

        function openDetailModal({ type, title, subtitle, artist, track, caaReleaseMbid, caaId, metaLines }) {
            document.getElementById('detail-type-badge').textContent = type;
            document.getElementById('detail-title').textContent = title;
            document.getElementById('detail-subtitle').textContent = subtitle;
            document.getElementById('detail-art-box').innerHTML = buildArtworkThumbHTML(artist, track || title, caaReleaseMbid, caaId, 'w-full h-full rounded-none border-0');
            document.getElementById('detail-meta-box').innerHTML = (metaLines || []).map(l => `<p>${escapeHTML(l)}</p>`).join('');
            document.getElementById('detail-ytm-link').href = getYouTubeMusicSearchURL(artist, track);

            const filterBtn = document.getElementById('detail-filter-btn');
            filterBtn.onclick = () => {
                closeDetailModal();
                state.searchQuery = (track || artist || '').trim();
                const searchEl = document.getElementById('track-search-input');
                if (searchEl) searchEl.value = state.searchQuery;
                const drawerPanel = document.getElementById('personal-stats-drawer');
                const drawerBtn = document.getElementById('btn-toggle-personal-drawer');
                const drawerChevron = document.getElementById('personal-drawer-chevron');
                if (drawerPanel) drawerPanel.classList.add('hidden');
                if (drawerBtn) drawerBtn.setAttribute('aria-expanded', 'false');
                if (drawerChevron) drawerChevron.textContent = '▼';
                switchTab('timeline');
                if (state.computed) renderTimeline(state.computed);
                setTimeout(() => {
                    if (searchEl) searchEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 80);
            };

            const m = document.getElementById('detail-modal');
            m.classList.remove('hidden');
            m.classList.add('flex');
        }

        function closeDetailModal() {
            const m = document.getElementById('detail-modal');
            m.classList.add('hidden');
            m.classList.remove('flex');
        }

        let lastMacroSignalMemTs = 0;

        function sendMacroDroidLaunchSignal(reason = 'launch', force = false) {
            const rawUrl = (settings.macroWebhookUrl || '').trim();
            if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return false;
            if (!force && document.visibilityState !== 'visible') return false;

            const now = Date.now();
            const cooldownMs = Math.max(5, Number(settings.macroCooldownSec) || 60) * 1000;
            const storedTs = Number(safeStorage.get('lbkr_macro_last_sent_v1', 0)) || 0;
            const lastTs = Math.max(lastMacroSignalMemTs, storedTs);

            if (!force && (now - lastTs) < cooldownMs) return false;

            lastMacroSignalMemTs = now;
            safeStorage.set('lbkr_macro_last_sent_v1', now);

            let targetUrl = rawUrl;
            try {
                const u = new URL(rawUrl);
                u.searchParams.set('source', 'musiclog');
                u.searchParams.set('event', reason);
                u.searchParams.set('ts', String(now));
                targetUrl = u.toString();
            } catch {}

            fetch(targetUrl, { method: 'GET', mode: 'no-cors', cache: 'no-store', keepalive: true }).catch(() => {});
            return true;
        }

        function setupAutoRefresh() {
            if (state.autoRefreshTimer) {
                clearInterval(state.autoRefreshTimer);
                state.autoRefreshTimer = null;
            }
            if (settings.autoRefresh && getActiveUsername()) {
                state.autoRefreshTimer = setInterval(() => {
                    if (document.visibilityState === 'visible') {
                        syncLiveListenBrainz({ silent: true });
                    }
                }, 30000);
            }
        }


        // =====================================================================
        // 주기별 지난 기간 리캡 / 랩드 자동 안내 팝업
        // - 연말(12/16~12/31), 상반기(7/1~7/7 · 1~6월), 분기초(1·4·7·10월 1~7일),
        //   달초(매월 1~7일), 주초(매주 월~수)
        // - 우선순위 상위 1건만 기간당 1회 노출 (localStorage 기록)
        // =====================================================================
        const RECAP_POPUP_STORAGE_KEY = 'lbkr_recap_popup_state_v1';
        let activeRecapPrompt = null;

        function getRecapPopupStorage() {
            const raw = safeStorage.get(RECAP_POPUP_STORAGE_KEY, null);
            if (raw && typeof raw === 'object') {
                return {
                    seen: (raw.seen && typeof raw.seen === 'object') ? raw.seen : {},
                    snoozed: (raw.snoozed && typeof raw.snoozed === 'object') ? raw.snoozed : {}
                };
            }
            return { seen: {}, snoozed: {} };
        }

        function getLocalDateStamp(d = new Date()) {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        }

        function buildRecapPopupToken(user, type, key) {
            return `${String(user || '').trim().toLowerCase()}::${type}::${key}`;
        }

        function markRecapPopupSeen(user, type, key) {
            if (!user || !type || !key) return;
            const store = getRecapPopupStorage();
            const token = buildRecapPopupToken(user, type, key);
            store.seen[token] = Date.now();
            delete store.snoozed[token];
            safeStorage.set(RECAP_POPUP_STORAGE_KEY, store);
        }

        function snoozeRecapPopupForToday(user, type, key) {
            if (!user || !type || !key) return;
            const store = getRecapPopupStorage();
            const token = buildRecapPopupToken(user, type, key);
            store.snoozed[token] = getLocalDateStamp(new Date());
            safeStorage.set(RECAP_POPUP_STORAGE_KEY, store);
        }

        function isRecapPopupSeenOrSnoozed(user, type, key, todayStamp) {
            const store = getRecapPopupStorage();
            const token = buildRecapPopupToken(user, type, key);
            if (store.seen[token]) return true;
            if (store.snoozed[token] === todayStamp) return true;
            return false;
        }

        function getISOWeekInfo(date) {
            const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
            const dayNum = d.getUTCDay() || 7;
            d.setUTCDate(d.getUTCDate() + 4 - dayNum);
            const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
            const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
            const isoYear = d.getUTCFullYear();
            return {
                year: isoYear,
                week: weekNo,
                key: `${isoYear}-W${String(weekNo).padStart(2, '0')}`,
                altKey: `${isoYear}-W${weekNo}`
            };
        }

        function getPeriodicRecapCandidates(now = new Date()) {
            const y = now.getFullYear();
            const m = now.getMonth() + 1;
            const d = now.getDate();
            const dow = now.getDay(); // 0=일, 1=월, 2=화, 3=수
            const list = [];

            // 1순위: 연말 (12월 중순 넘어서 = 12월 16일 ~ 12월 31일)
            if (m === 12 && d >= 16) {
                list.push({
                    type: 'yearly',
                    keys: [String(y)],
                    badge: '🏆 연말 결산',
                    emoji: '🏆',
                    title: `${y}년 연말 결산이 도착했어요!`,
                    subtitle: '올 한 해를 가득 채운 음악 이야기를 감상해 보세요',
                    durationHint: '~6분'
                });
            }

            // 2순위: 반기초 (상반기 1~6월 결산 → 7월 1일 ~ 7월 7일)
            if (m === 7 && d >= 1 && d <= 7) {
                list.push({
                    type: 'halfyearly',
                    keys: [`${y}-H1`, `${y}-1H`, `${y}-S1`],
                    badge: '🌗 상반기 결산',
                    emoji: '🌗',
                    title: `${y}년 상반기(1~6월) 결산!`,
                    subtitle: '1월부터 6월까지의 음악 여정을 돌아보세요',
                    durationHint: '~5분'
                });
            }

            // 3순위: 분기초 (1·4·7·10월 1일 ~ 7일 → 직전 분기 결산)
            if (d >= 1 && d <= 7 && [1, 4, 7, 10].includes(m)) {
                const qYear = m === 1 ? y - 1 : y;
                const qNum = m === 1 ? 4 : (m === 4 ? 1 : (m === 7 ? 2 : 3));
                const qRange = { 1: '1~3월', 2: '4~6월', 3: '7~9월', 4: '10~12월' }[qNum];
                list.push({
                    type: 'quarterly',
                    keys: [`${qYear}-Q${qNum}`],
                    badge: `🍂 ${qNum}분기 결산`,
                    emoji: '🍂',
                    title: `${qYear}년 ${qNum}분기(${qRange}) 결산!`,
                    subtitle: '지난 분기 가장 사랑했던 음악을 꺼내보세요',
                    durationHint: '~3분'
                });
            }

            // 4순위: 달초 (매월 1일 ~ 7일 → 지난달 월간 결산)
            if (d >= 1 && d <= 7) {
                const prevMonth = new Date(y, m - 2, 1);
                const py = prevMonth.getFullYear();
                const pm = prevMonth.getMonth() + 1;
                const pmKey = `${py}-${String(pm).padStart(2, '0')}`;
                list.push({
                    type: 'monthly',
                    keys: [pmKey],
                    badge: `🗓️ ${pm}월 월간 결산`,
                    emoji: '🗓️',
                    title: `${py}년 ${pm}월 결산이 도착했어요!`,
                    subtitle: '지난 한 달 동안의 플레이 기록을 만나보세요',
                    durationHint: '~2분'
                });
            }

            // 5순위: 주초 (매주 월~수 → 지난주 주간 결산)
            if (dow >= 1 && dow <= 3) {
                const prevWeekDate = new Date(y, m - 1, d - 7);
                const iso = getISOWeekInfo(prevWeekDate);
                const keys = iso.key === iso.altKey ? [iso.key] : [iso.key, iso.altKey];
                list.push({
                    type: 'weekly',
                    keys,
                    badge: `📅 ${iso.week}주차 주간 결산`,
                    emoji: '📅',
                    title: `지난주(${iso.key}) 음악 결산!`,
                    subtitle: '지난 한 주 동안 가장 자주 들은 곡을 확인해 보세요',
                    durationHint: '~1분'
                });
            }

            return list;
        }

        function resolveUserRecapBuckets(rawData, username) {
            if (!rawData || typeof rawData !== 'object') return null;
            const targetLower = String(username || '').trim().toLowerCase();
            const hasBuckets = (obj) => Boolean(
                obj && typeof obj === 'object' &&
                (obj.weekly || obj.monthly || obj.quarterly || obj.halfyearly || obj.yearly)
            );

            if (rawData.users && typeof rawData.users === 'object') {
                if (rawData.users[username]) return rawData.users[username];
                const matchedKey = Object.keys(rawData.users).find(k => k.toLowerCase() === targetLower);
                if (matchedKey) return rawData.users[matchedKey];
                return null;
            }

            if (hasBuckets(rawData)) {
                const owner = String(rawData.user || rawData.username || '').trim().toLowerCase();
                if (!owner || owner === targetLower) return rawData;
                return null;
            }

            if (rawData[username] && hasBuckets(rawData[username])) return rawData[username];
            const directKey = Object.keys(rawData).find(k => k.toLowerCase() === targetLower && hasBuckets(rawData[k]));
            if (directKey) return rawData[directKey];

            return null;
        }

        function findRecapEntryInBuckets(buckets, type, candidateKeys) {
            const bucket = buckets && buckets[type];
            if (!bucket) return null;

            const isUsable = (entry) => {
                if (!entry || typeof entry !== 'object') return false;
                const plays = entry.totalPlays ?? entry.total_plays ?? entry.plays;
                if (typeof plays === 'number' && plays <= 0) return false;
                return true;
            };

            if (Array.isArray(bucket)) {
                for (const key of candidateKeys) {
                    const found = bucket.find(item =>
                        item && (item.key === key || item.id === key || item.periodKey === key)
                    );
                    if (isUsable(found)) return { key: found.key || found.id || key, record: found };
                }
                return null;
            }

            if (typeof bucket === 'object') {
                for (const key of candidateKeys) {
                    if (isUsable(bucket[key])) return { key, record: bucket[key] };
                }
            }
            return null;
        }

        function pickLatestRecapEntryInBucket(buckets, type) {
            const bucket = buckets && buckets[type];
            if (!bucket) return null;
            if (Array.isArray(bucket)) {
                const valid = bucket.filter(item => item && (item.totalPlays ?? item.total_plays ?? 1) > 0);
                if (!valid.length) return null;
                const sorted = [...valid].sort((a, b) => String(b.key || b.id || '').localeCompare(String(a.key || a.id || '')));
                return { key: sorted[0].key || sorted[0].id, record: sorted[0] };
            }
            if (typeof bucket === 'object') {
                const keys = Object.keys(bucket)
                    .filter(k => bucket[k] && (bucket[k].totalPlays ?? bucket[k].total_plays ?? 1) > 0)
                    .sort((a, b) => b.localeCompare(a));
                if (!keys.length) return null;
                return { key: keys[0], record: bucket[keys[0]] };
            }
            return null;
        }

        async function ensureRecapBucketsLoaded(username) {
            let buckets = null;
            if (typeof recapArchiveState !== 'undefined' && recapArchiveState) {
                const existing = recapArchiveState.data || recapArchiveState.archive || recapArchiveState.raw || null;
                buckets = resolveUserRecapBuckets(existing, username);
                if (!buckets && typeof loadRecapArchive === 'function') {
                    try {
                        await Promise.resolve(loadRecapArchive(false));
                    } catch {}
                    const refreshed = recapArchiveState.data || recapArchiveState.archive || recapArchiveState.raw || null;
                    buckets = resolveUserRecapBuckets(refreshed, username);
                }
            }
            if (!buckets) {
                try {
                    const res = await fetch(`./recap-archive.json?t=${Date.now()}`, { cache: 'no-store' });
                    if (res.ok) {
                        const json = await res.json();
                        buckets = resolveUserRecapBuckets(json, username);
                    }
                } catch {}
            }
            return buckets;
        }

        function openRecapPromptModal(payload) {
            const modal = document.getElementById('recap-prompt-modal');
            if (!modal || !payload) return;

            activeRecapPrompt = payload;
            const { candidate, record, key } = payload;

            const badgeEl = document.getElementById('recap-prompt-badge');
            const emojiEl = document.getElementById('recap-prompt-emoji');
            const titleEl = document.getElementById('recap-prompt-title');
            const subEl = document.getElementById('recap-prompt-subtitle');
            const previewEl = document.getElementById('recap-prompt-preview');

            if (badgeEl) {
                badgeEl.textContent = candidate.durationHint
                    ? `${candidate.badge} · ${candidate.durationHint}`
                    : candidate.badge;
            }
            if (emojiEl) emojiEl.textContent = candidate.emoji || '🎬';
            if (titleEl) titleEl.textContent = candidate.title;
            if (subEl) {
                const labelText = record && record.label ? `${record.label} · ` : '';
                subEl.textContent = `${labelText}${candidate.subtitle}`;
            }

            if (previewEl && record && typeof record === 'object') {
                const lines = [];
                const mins = Number(record.totalMinutes ?? record.total_minutes ?? 0);
                const plays = Number(record.totalPlays ?? record.total_plays ?? 0);
                if (mins > 0 || plays > 0) {
                    const parts = [];
                    if (mins > 0) parts.push(`${mins.toLocaleString()}분 감상`);
                    if (plays > 0) parts.push(`${plays.toLocaleString()}곡 재생`);
                    lines.push(`<div class="flex items-center justify-between gap-2"><span class="text-slate-400">총 감상</span><span class="font-extrabold text-white">${escapeHTML(parts.join(' · '))}</span></div>`);
                }
                const topTrack = Array.isArray(record.topTracks) && record.topTracks[0] ? record.topTracks[0] : null;
                if (topTrack && (topTrack.track || topTrack.title)) {
                    const tName = topTrack.track || topTrack.title;
                    const tArtist = topTrack.artist ? ` — ${topTrack.artist}` : '';
                    lines.push(`<div class="flex items-center justify-between gap-2"><span class="text-slate-400 shrink-0">최애곡</span><span class="font-bold text-white truncate">${escapeHTML(tName + tArtist)}</span></div>`);
                }
                const topArtist = Array.isArray(record.topArtists) && record.topArtists[0] ? record.topArtists[0] : null;
                if (topArtist && (topArtist.artist || topArtist.name)) {
                    lines.push(`<div class="flex items-center justify-between gap-2"><span class="text-slate-400 shrink-0">최애 아티스트</span><span class="font-bold text-sp-green truncate">${escapeHTML(topArtist.artist || topArtist.name)}</span></div>`);
                }
                if (record.personality && record.personality.title) {
                    const pText = `${record.personality.emoji ? record.personality.emoji + ' ' : ''}${record.personality.title}`;
                    lines.push(`<div class="flex items-center justify-between gap-2"><span class="text-slate-400 shrink-0">음악 성향</span><span class="font-bold text-lb-lavender truncate">${escapeHTML(pText)}</span></div>`);
                }

                if (lines.length) {
                    previewEl.innerHTML = lines.join('');
                    previewEl.classList.remove('hidden');
                } else {
                    previewEl.innerHTML = '';
                    previewEl.classList.add('hidden');
                }
            } else if (previewEl) {
                previewEl.innerHTML = '';
                previewEl.classList.add('hidden');
            }

            modal.classList.remove('hidden');
            modal.classList.add('flex');
        }

        function closeRecapPromptModal(action = 'dismiss') {
            const modal = document.getElementById('recap-prompt-modal');
            if (modal) {
                modal.classList.add('hidden');
                modal.classList.remove('flex');
            }
            if (activeRecapPrompt && !activeRecapPrompt.isPreview) {
                const { user, type, key } = activeRecapPrompt;
                if (action === 'later') {
                    snoozeRecapPopupForToday(user, type, key);
                } else if (action === 'dismiss' || action === 'opened') {
                    markRecapPopupSeen(user, type, key);
                }
            }
            activeRecapPrompt = null;
        }

        function launchRecapFromPrompt(chosenStyle) {
            const payload = activeRecapPrompt;
            if (!payload) return;
            const { type, key, record } = payload;

            closeRecapPromptModal('opened');

            if (typeof setRecapStyle === 'function') {
                setRecapStyle(chosenStyle);
            } else if (typeof recapArchiveState !== 'undefined' && recapArchiveState) {
                recapArchiveState.style = chosenStyle;
            }

            if (typeof recapArchiveState !== 'undefined' && recapArchiveState) {
                recapArchiveState.type = type;
            }

            switchTab('studio');
            if (typeof renderRecapArchivePanel === 'function') {
                try { renderRecapArchivePanel(); } catch {}
            }

            const storyModal = document.getElementById('recap-story-modal');
            const isStoryOpen = () => storyModal && !storyModal.classList.contains('hidden');

            // 1차 시도: openRecapStory 시그니처를 안전하게 판별해 직접 실행 (BGM 사용자 제스처 유지)
            if (typeof openRecapStory === 'function') {
                try {
                    const fnHeader = Function.prototype.toString.call(openRecapStory).slice(0, 140);
                    const match = fnHeader.match(/\(([^)]*)\)/);
                    const params = match ? match[1].split(',').map(s => s.trim()).filter(Boolean) : [];
                    if (params.length >= 2) {
                        openRecapStory(type, key);
                    } else if (params.length === 1) {
                        const p0 = params[0].toLowerCase();
                        if (p0.includes('key') || p0 === 'k' || p0 === 'id') {
                            openRecapStory(key);
                        } else {
                            openRecapStory(record || key);
                        }
                    } else {
                        openRecapStory(type, key);
                    }
                } catch {}
            }

            // 2차 폴백: 아직 스토리 모달이 안 열렸으면 스튜디오 아카이브 카드 클릭으로 열기
            if (!isStoryOpen()) {
                const grid = document.getElementById('recap-period-grid');
                if (grid) {
                    const safeKey = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(key) : key;
                    let targetCard = grid.querySelector(
                        `[data-key="${safeKey}"], [data-rkey="${safeKey}"], [data-period-key="${safeKey}"], [data-period="${safeKey}"]`
                    );
                    if (!targetCard) {
                        const labelStr = (record && record.label) ? String(record.label) : '';
                        targetCard = Array.from(grid.querySelectorAll('button, [role="button"]')).find(el => {
                            const txt = el.textContent || '';
                            return txt.includes(key) || (labelStr && txt.includes(labelStr));
                        });
                    }
                    if (targetCard) targetCard.click();
                }
            }
        }

        async function checkAndShowPeriodicRecapPopup(options = {}) {
            const { forceType = '', now = new Date() } = options || {};
            const activeUser = getActiveUsername();
            if (!activeUser) return false;
            if (typeof isEasyMode === 'function' && isEasyMode()) return false;
            if (state.sharedUser && !forceType) return false;

            const startTab = (urlParams.get('tab') || '').trim();
            const recapParam = (urlParams.get('recap') || '').trim();
            if (!forceType && (recapParam || startTab === 'studio' || startTab === 'archive')) return false;

            const blockingIds = ['onboarding-modal', 'recap-story-modal', 'drive-mode-modal', 'settings-modal'];
            if (!forceType && blockingIds.some(id => {
                const el = document.getElementById(id);
                return el && !el.classList.contains('hidden');
            })) return false;

            const buckets = await ensureRecapBucketsLoaded(activeUser);
            if (!buckets) return false;

            // 테스트/미리보기 호출 (?test_recap_popup=yearly 등 또는 previewRecapPopup('yearly'))
            if (forceType && forceType !== 'auto') {
                const metaMap = {
                    yearly: { badge: '🏆 연말 결산', emoji: '🏆', title: '연말 결산이 도착했어요!', subtitle: '올 한 해를 가득 채운 음악 이야기를 감상해 보세요', durationHint: '~6분' },
                    halfyearly: { badge: '🌗 상반기 결산', emoji: '🌗', title: '상반기(1~6월) 결산!', subtitle: '1월부터 6월까지의 음악 여정을 돌아보세요', durationHint: '~5분' },
                    quarterly: { badge: '🍂 분기 결산', emoji: '🍂', title: '지난 분기 결산!', subtitle: '지난 분기 가장 사랑했던 음악을 꺼내보세요', durationHint: '~3분' },
                    monthly: { badge: '🗓️ 월간 결산', emoji: '🗓️', title: '지난달 월간 결산!', subtitle: '지난 한 달 동안의 플레이 기록을 만나보세요', durationHint: '~2분' },
                    weekly: { badge: '📅 주간 결산', emoji: '📅', title: '지난주 주간 결산!', subtitle: '지난 한 주 동안 가장 자주 들은 곡을 확인해 보세요', durationHint: '~1분' }
                };
                const picked = pickLatestRecapEntryInBucket(buckets, forceType);
                if (!picked) {
                    showToast(`아카이브에 ${forceType} 리캡 데이터가 아직 없습니다.`, 'info');
                    return false;
                }
                openRecapPromptModal({
                    user: activeUser,
                    type: forceType,
                    key: picked.key,
                    record: picked.record,
                    candidate: metaMap[forceType] || metaMap.weekly,
                    isPreview: true
                });
                return true;
            }

            const candidates = getPeriodicRecapCandidates(now);
            if (!candidates.length) return false;

            // 우선순위가 가장 높으면서 실제 아카이브 데이터가 존재하는 1개 기간만 선정
            let topExisting = null;
            for (const cand of candidates) {
                const hit = findRecapEntryInBuckets(buckets, cand.type, cand.keys);
                if (hit) {
                    topExisting = { candidate: cand, key: hit.key, record: hit.record };
                    break;
                }
            }
            if (!topExisting) return false;

            const todayStamp = getLocalDateStamp(now);
            if (!forceType && isRecapPopupSeenOrSnoozed(activeUser, topExisting.candidate.type, topExisting.key, todayStamp)) {
                return false;
            }

            openRecapPromptModal({
                user: activeUser,
                type: topExisting.candidate.type,
                key: topExisting.key,
                record: topExisting.record,
                candidate: topExisting.candidate,
                isPreview: Boolean(forceType)
            });
            return true;
        }

        window.previewRecapPopup = (type = 'auto') => checkAndShowPeriodicRecapPopup({ forceType: type });

        function init() {
            applyThemeAndSkin();
            applyAppMode();

            document.querySelectorAll('.app-mode-opt-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    settings.appMode = btn.dataset.appModeOpt;
                    safeStorage.set('lbkr_settings_v2', settings);
                    applyAppMode();
                    renderAll();
                    showToast(
                        settings.appMode === 'easy'
                            ? '🌿 간편 모드로 전환했습니다!'
                            : '⚡ 숙련자(전체) 모드로 전환했습니다!',
                        'success'
                    );
                });
            });

            const copyEasyBtn = document.getElementById('btn-copy-easy-link');
            if (copyEasyBtn) {
                copyEasyBtn.addEventListener('click', () => {
                    const easyUrl = `${window.location.origin}${window.location.pathname}?mode=easy`;
                    copyTextToClipboard(easyUrl, '🔗 간편 링크를 복사했습니다!');
                });
            }

            document.querySelectorAll('.easy-period-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    state.period = btn.dataset.easyPeriod;
                    const activeUser = getActiveUsername();
                    if (activeUser) {
                        const tasks = [fetchPeriodLogsOnce(activeUser, state.period)];
                        if (!state.liveData.officialStats[state.period]) {
                            tasks.push(fetchOfficialStatsForPeriod(activeUser, state.period));
                        }
                        await Promise.all(tasks);
                    }
                    renderAll();
                });
            });

            // 테마·UI 스타일 팝오버 토글
            const themeBtn = document.getElementById('btn-open-theme');
            const themePopover = document.getElementById('theme-popover');
            themeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                themePopover.classList.toggle('hidden');
            });
            themePopover.addEventListener('click', (e) => e.stopPropagation());
            document.addEventListener('click', () => themePopover.classList.add('hidden'));

            document.querySelectorAll('.theme-mode-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    settings.themeMode = btn.dataset.themeMode;
                    safeStorage.set('lbkr_settings_v2', settings);
                    applyThemeAndSkin();
                });
            });
            document.querySelectorAll('.ui-skin-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    settings.uiSkin = btn.dataset.uiSkin;
                    safeStorage.set('lbkr_settings_v2', settings);
                    applyThemeAndSkin();
                });
            });

            document.querySelectorAll('.nav-tab-btn, .mobile-nav-btn').forEach(btn => {
                btn.addEventListener('click', () => switchTab(btn.dataset.tab));
            });

            // 발견 4분할 그룹 탭
            document.querySelectorAll('.discover-group-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const g = btn.dataset.group;
                    if (g === 'recs_group') switchDiscoverSub(state.discoverSub === 'radar' ? 'radar' : 'recs');
                    else if (g === 'live_chart') switchDiscoverSub(liveChartState.country || 'kr');
                    else if (g === 'archive') switchDiscoverSub('archive');
                    else if (g === 'bookmarks') switchDiscoverSub('bookmarks');
                });
            });

            // 추천 / 신곡 레이더 토글
            document.querySelectorAll('.recs-toggle-btn').forEach(btn => {
                btn.addEventListener('click', () => switchDiscoverSub(btn.dataset.sub));
            });

            // 실시간 차트 국가 드롭다운 + 검색/필터
            document.getElementById('live-chart-country-select').addEventListener('change', (e) => {
                switchDiscoverSub(e.target.value);
            });
            document.getElementById('live-chart-search').addEventListener('input', (e) => {
                const c = liveChartState.country;
                state.discoverData.chartSearch[c] = e.target.value;
                renderTopChart(c);
            });
            document.getElementById('live-chart-unheard').addEventListener('change', (e) => {
                const c = liveChartState.country;
                state.discoverData.chartUnheardOnly[c] = e.target.checked;
                renderTopChart(c);
            });

            // 발견 새로고침
            document.getElementById('btn-refresh-discover').addEventListener('click', () => {
                if (state.discoverSub === 'recs') loadRecommendations(true);
                else if (state.discoverSub === 'radar') loadRadar(true);
                else if (state.discoverSub === 'bookmarks') renderBookmarks();
                else if (state.discoverSub === 'archive') loadChartArchive(true);
                else loadTopChart(state.discoverSub, true);
            });

            // 아카이브 국가/모드 드롭다운 + 최근 기간 4분할
            document.getElementById('archive-country-select').addEventListener('change', (e) => {
                archiveState.country = e.target.value;
                renderChartArchive();
                renderChartTrendsBox();
            });
            document.getElementById('archive-mode-select').addEventListener('change', (e) => {
                archiveState.mode = e.target.value;
                renderChartArchive();
            });
            document.querySelectorAll('.archive-rp-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    archiveState.rollingPeriod = btn.dataset.rp;
                    document.querySelectorAll('.archive-rp-btn').forEach(b => {
                        const active = b.dataset.rp === archiveState.rollingPeriod;
                        b.className = active
                            ? 'archive-rp-btn py-1.5 rounded-xl text-xs font-bold bg-white text-lb-bg transition'
                            : 'archive-rp-btn py-1.5 rounded-xl text-xs font-bold text-slate-400 hover:text-white transition';
                    });
                    renderChartArchive();
                });
            });

            ['tab-discover', 'tab-rankings'].forEach(tabId => {
                const el = document.getElementById(tabId);
                if (!el) return;
                el.addEventListener('click', (e) => {
                    const btn = e.target.closest('.bm-toggle-btn');
                    if (!btn) return;
                    e.preventDefault();
                    e.stopPropagation();
                    try {
                        const item = JSON.parse(btn.dataset.bm);
                        toggleBookmark(item);
                    } catch {}
                });
            });

            document.getElementById('btn-clear-bookmarks').addEventListener('click', () => {
                bookmarks = [];
                safeStorage.set('lbkr_bookmarks_v1', bookmarks);
                renderBookmarks();
                showToast('찜 목록을 비웠습니다.', 'info');
            });

            document.getElementById('compat-form').addEventListener('submit', (e) => {
                e.preventDefault();
                const friend = document.getElementById('compat-friend-input').value.trim();
                if (friend) runFriendCompatibility(friend);
            });

            document.getElementById('btn-share-profile').addEventListener('click', () => {
                const user = getActiveUsername();
                const baseUrl = `${window.location.origin}${window.location.pathname}`;
                const shareUrl = user ? `${baseUrl}?user=${encodeURIComponent(user)}` : baseUrl;
                copyTextToClipboard(
                    shareUrl,
                    user ? `@${user} 프로필 공유 링크를 복사했습니다!` : '앱 주소를 복사했습니다!'
                );
            });

            document.getElementById('btn-exit-shared').addEventListener('click', () => {
                state.sharedUser = '';
                window.history.replaceState({}, '', window.location.pathname);
                state.liveData = { nowPlaying: null, listens: [], allTimeCount: 0, oldestTs: null, hasMore: true, officialStats: {}, fetchedAt: null };
                loadQuickPlaylists();
                if (settings.username) {
                    syncLiveListenBrainz({ silent: false });
                } else {
                    renderAll();
                    openOnboardingModal();
                }
            });

            document.querySelectorAll('.period-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    state.period = btn.dataset.period;
                    document.querySelectorAll('.period-btn').forEach(b => {
                        b.className = 'period-btn px-4 py-1.5 rounded-full text-xs font-bold transition shrink-0 bg-sp-tile text-white hover:bg-sp-hover';
                    });
                    btn.className = 'period-btn px-4 py-1.5 rounded-full text-xs font-extrabold transition shrink-0 bg-sp-green text-sp-fg shadow';

                    const activeUser = getActiveUsername();
                    if (activeUser) {
                        const tasks = [fetchPeriodLogsOnce(activeUser, state.period)];
                        if (!state.liveData.officialStats[state.period]) {
                            tasks.push(fetchOfficialStatsForPeriod(activeUser, state.period));
                        }
                        await Promise.all(tasks);
                    }
                    renderAll();
                });
            });

            document.getElementById('btn-sync-now').addEventListener('click', () => {
                if (!getActiveUsername()) {
                    openSettingsModal();
                    return;
                }
                syncLiveListenBrainz({ silent: false });
            });

            const tabH = document.getElementById('chart-tab-hourly');
            const tabD = document.getElementById('chart-tab-daily');
            tabH.addEventListener('click', () => {
                state.chartType = 'hourly';
                tabH.className = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-lb-elevated text-white transition';
                tabD.className = 'px-3 py-1.5 rounded-xl text-xs font-bold text-slate-400 hover:text-white transition';
                renderChart(state.computed);
            });
            tabD.addEventListener('click', () => {
                state.chartType = 'daily';
                tabD.className = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-lb-elevated text-white transition';
                tabH.className = 'px-3 py-1.5 rounded-xl text-xs font-bold text-slate-400 hover:text-white transition';
                renderChart(state.computed);
            });

            const searchInput = document.getElementById('track-search-input');
            searchInput.addEventListener('input', (e) => {
                state.searchQuery = e.target.value;
                renderTimeline(state.computed);
            });
            document.getElementById('btn-clear-search').addEventListener('click', () => {
                state.searchQuery = '';
                searchInput.value = '';
                renderTimeline(state.computed);
            });
            document.getElementById('btn-load-more').addEventListener('click', () => {
                syncLiveListenBrainz({ silent: false, loadMore: true });
            });

            document.getElementById('btn-export-csv').addEventListener('click', () => exportLogs('csv'));
            document.getElementById('btn-export-json').addEventListener('click', () => exportLogs('json'));

            document.getElementById('btn-redraw-recap').addEventListener('click', () => {
                if (state.computed) renderRecapCanvas(state.computed);
                showToast('결산 카드를 최신 데이터로 다시 그렸습니다.', 'info');
            });
            document.getElementById('btn-download-recap').addEventListener('click', () => {
                downloadCanvasAsPNG('recap-canvas', `music_recap_${getActiveUsername() || 'user'}_${state.period}.png`);
            });
            document.getElementById('btn-copy-recap-text').addEventListener('click', copyRecapText);
            document.getElementById('btn-redraw-collage').addEventListener('click', () => {
                if (state.computed) renderCollageCanvas(state.computed);
                showToast('3×3 콜라주를 새로 생성했습니다.', 'info');
            });
            document.getElementById('collage-show-labels').addEventListener('change', () => {
                if (state.computed) renderCollageCanvas(state.computed);
            });
            document.getElementById('btn-download-collage').addEventListener('click', () => {
                downloadCanvasAsPNG('collage-canvas', `music_collage_3x3_${getActiveUsername() || 'user'}.png`);
            });

            document.getElementById('onboarding-form').addEventListener('submit', (e) => {
                e.preventDefault();
                const name = document.getElementById('onboarding-username').value.trim();
                if (!name) return;
                settings.username = name;
                safeStorage.set('lbkr_settings_v2', settings);
                closeOnboardingModal();
                loadQuickPlaylists();
                syncLiveListenBrainz({ silent: false });
                setupAutoRefresh();
            });
            document.getElementById('btn-onboarding-skip').addEventListener('click', () => {
                closeOnboardingModal();
                switchTab('discover');
                switchDiscoverSub('kr');
            });

            document.getElementById('btn-open-settings').addEventListener('click', openSettingsModal);
            document.getElementById('btn-edit-goal').addEventListener('click', openSettingsModal);
            document.getElementById('btn-close-settings').addEventListener('click', closeSettingsModal);
            document.getElementById('settings-modal').addEventListener('click', (e) => {
                if (e.target.id === 'settings-modal') closeSettingsModal();
            });
            document.getElementById('setting-daily-goal').addEventListener('input', (e) => {
                document.getElementById('setting-goal-preview').textContent = `${e.target.value}곡`;
            });
            document.getElementById('btn-clear-cache').addEventListener('click', () => {
                artworkCache = {};
                genreCache = {};
                safeStorage.remove('lbkr_art_cache_v1');
                safeStorage.remove('lbkr_genre_cache_v1');
                showToast('앨범 커버 및 장르 캐시를 초기화했습니다.', 'info');
            });
            document.getElementById('settings-form').addEventListener('submit', (e) => {
                e.preventDefault();
                const newUsername = document.getElementById('setting-username').value.trim();
                const userChanged = newUsername && newUsername !== settings.username;

                settings.username = newUsername;
                settings.dailyGoal = Number(document.getElementById('setting-daily-goal').value) || 15;
                settings.ytmPackage = document.getElementById('setting-ytm-pkg').value.trim();
                settings.macroWebhookUrl = document.getElementById('setting-macro-webhook').value.trim();
                settings.macroCooldownSec = Math.max(5, Number(document.getElementById('setting-macro-cooldown').value) || 60);
                settings.ghRepo = document.getElementById('setting-gh-repo').value.trim();
                settings.ghToken = document.getElementById('setting-gh-token').value.trim();
                settings.autoRefresh = document.getElementById('setting-auto-refresh').checked;
                settings.fetchArtwork = document.getElementById('setting-fetch-artwork').checked;
                const nextW = { ...DEFAULT_WIDGETS };
                document.querySelectorAll('.widget-toggle-chk').forEach(chk => { nextW[chk.dataset.wkey] = chk.checked; });
                settings.homeWidgets = nextW;
                safeStorage.set('lbkr_settings_v2', settings);
                applyHomeWidgetVisibility();

                if (userChanged) {
                    state.sharedUser = '';
                    window.history.replaceState({}, '', window.location.pathname);
                    state.liveData = {
                        nowPlaying: null, listens: [], allTimeCount: 0,
                        oldestTs: null, hasMore: true, officialStats: {}, fetchedAt: null
                    };
                }

                setupAutoRefresh();
                loadQuickPlaylists();
                closeSettingsModal();
                syncLiveListenBrainz({ silent: false });
            });

            const btnTestMacro = document.getElementById('btn-test-macro-webhook');
            if (btnTestMacro) {
                btnTestMacro.addEventListener('click', () => {
                    const urlVal = (document.getElementById('setting-macro-webhook').value || '').trim();
                    if (!urlVal || !/^https?:\/\//i.test(urlVal)) {
                        showToast('먼저 MacroDroid 웹훅 URL(https://...)을 입력해 주세요.', 'error');
                        return;
                    }
                    settings.macroWebhookUrl = urlVal;
                    settings.macroCooldownSec = Math.max(5, Number(document.getElementById('setting-macro-cooldown').value) || 60);
                    safeStorage.set('lbkr_settings_v2', settings);
                    sendMacroDroidLaunchSignal('test', true);
                    showToast('📡 MacroDroid 테스트 신호를 전송했습니다!', 'success');
                });
            }

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    sendMacroDroidLaunchSignal('resume', false);
                }
            });
            window.addEventListener('pageshow', (e) => {
                if (e.persisted && document.visibilityState === 'visible') {
                    sendMacroDroidLaunchSignal('pageshow', false);
                }
            });
            sendMacroDroidLaunchSignal('launch', false);

            document.getElementById('btn-close-detail').addEventListener('click', closeDetailModal);
            document.getElementById('detail-modal').addEventListener('click', (e) => {
                if (e.target.id === 'detail-modal') closeDetailModal();
            });

            // 기록·랭킹 탭 내 '내 통계·랭킹' 접이식 서랍
            const drawerBtn = document.getElementById('btn-toggle-personal-drawer');
            const drawerPanel = document.getElementById('personal-stats-drawer');
            const drawerChevron = document.getElementById('personal-drawer-chevron');
            if (drawerBtn && drawerPanel) {
                drawerBtn.addEventListener('click', () => {
                    const isOpen = !drawerPanel.classList.contains('hidden');
                    drawerPanel.classList.toggle('hidden', isOpen);
                    drawerBtn.setAttribute('aria-expanded', String(!isOpen));
                    if (drawerChevron) drawerChevron.textContent = isOpen ? '▼' : '▲';
                });
            }

            // 역대 차트(멜론 연도별) 검색·필터·새로고침
            const mSearchEl = document.getElementById('melon-yearly-search');
            const mUnheardEl = document.getElementById('melon-yearly-unheard');
            const mRefreshEl = document.getElementById('btn-refresh-melon-yearly');
            if (mSearchEl) {
                mSearchEl.addEventListener('input', (e) => {
                    melonExplorerState.search = e.target.value;
                    renderMelonYearlyExplorer();
                });
            }
            if (mUnheardEl) {
                mUnheardEl.addEventListener('change', (e) => {
                    melonExplorerState.unheardOnly = e.target.checked;
                    renderMelonYearlyExplorer();
                });
            }
            if (mRefreshEl) {
                mRefreshEl.addEventListener('click', () => loadMelonYearlyExplorer(true));
            }

            // 리캡 / 랩드 스타일 전환 & 5분할 기간 탭 전환 이벤트
            document.querySelectorAll('.recap-style-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    setRecapStyle(btn.dataset.rstyle);
                });
            });
            document.querySelectorAll('.recap-type-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    recapArchiveState.type = btn.dataset.rtype;
                    renderRecapArchivePanel();
                });
            });
            const btnStoryStyleSwitch = document.getElementById('btn-story-style-switch');
            if (btnStoryStyleSwitch) {
                btnStoryStyleSwitch.addEventListener('click', (e) => {
                    e.stopPropagation();
                    switchActiveStoryStyle();
                });
            }
            const btnRefRecap = document.getElementById('btn-refresh-recap-archive');
            if (btnRefRecap) btnRefRecap.addEventListener('click', () => loadRecapArchive(true));
            const btnTrigWf = document.getElementById('btn-trigger-recap-wf');
            if (btnTrigWf) btnTrigWf.addEventListener('click', triggerRecapWorkflowFromApp);

            const storyStage = document.getElementById('story-stage');
            let touchStartX = 0;
            if (storyStage) {
                storyStage.addEventListener('click', (e) => {
                    if (e.target.closest('[data-story-interactive], .wrapped-bottom-sheet, button, a')) return;
                    if (typeof WrappedEngine !== 'undefined' && WrappedEngine.isSheetOpen()) return;
                    const rect = storyStage.getBoundingClientRect();
                    const xRatio = (e.clientX - rect.left) / rect.width;
                    stepRecapStory(xRatio < 0.35 ? -1 : 1);
                });
                storyStage.addEventListener('touchstart', (e) => {
                    if (e.target.closest('[data-story-interactive], .wrapped-bottom-sheet')) { touchStartX = 0; return; }
                    if (e.touches && e.touches[0]) touchStartX = e.touches[0].clientX;
                }, { passive: true });
                storyStage.addEventListener('touchend', (e) => {
                    if (!touchStartX || !e.changedTouches || !e.changedTouches[0]) return;
                    if (typeof WrappedEngine !== 'undefined' && WrappedEngine.isSheetOpen()) return;
                    const dx = e.changedTouches[0].clientX - touchStartX;
                    if (Math.abs(dx) > 45) stepRecapStory(dx < 0 ? 1 : -1);
                }, { passive: true });
            }
            const btnCloseStory = document.getElementById('btn-close-story');
            if (btnCloseStory) btnCloseStory.addEventListener('click', closeRecapStory);
            const btnStoryPrev = document.getElementById('btn-story-prev');
            if (btnStoryPrev) btnStoryPrev.addEventListener('click', () => stepRecapStory(-1));
            const btnStoryNext = document.getElementById('btn-story-next');
            if (btnStoryNext) btnStoryNext.addEventListener('click', () => stepRecapStory(1));
            const btnToggleTrends = document.getElementById('btn-toggle-trends-box');
            const trendsBox = document.getElementById('chart-trends-box');
            const trendsChevron = document.getElementById('trends-toggle-chevron');
            const trendsPill = document.getElementById('trends-summary-pill');
            if (btnToggleTrends && trendsBox) {
                btnToggleTrends.addEventListener('click', () => {
                    const isHidden = trendsBox.classList.contains('hidden');
                    trendsBox.classList.toggle('hidden', !isHidden);
                    btnToggleTrends.setAttribute('aria-expanded', String(isHidden));
                    if (trendsChevron) trendsChevron.textContent = isHidden ? '▲ 닫기' : '▼ 열기';
                    if (trendsPill) trendsPill.textContent = isHidden ? '펼침' : '접힘';
                });
            }

            const btnStoryPng = document.getElementById('btn-story-save-png');
            if (btnStoryPng) btnStoryPng.addEventListener('click', exportStorySummaryPNG);
            const btnStoryShare = document.getElementById('btn-story-share');
            if (btnStoryShare) {
                btnStoryShare.addEventListener('click', () => {
                    const r = recapArchiveState.activeStory;
                    if (!r) return;
                    const t1 = (r.topTracks && r.topTracks[0]) ? `${r.topTracks[0].track} - ${r.topTracks[0].artist}` : '-';
                    const a1 = (r.topArtists && r.topArtists[0]) ? r.topArtists[0].artist : '-';
                    const p = r.personality ? `${r.personality.emoji} ${r.personality.title}` : '';
                    const isW = recapArchiveState.style === 'wrapped';
                    const txt = `${isW ? '✨' : '🎬'} [${r.label} Music ${isW ? 'Wrapped' : 'Recap'}]
• 총 감상: ${(r.totalMinutes || 0).toLocaleString()}분 (${r.totalPlays || 0}곡 · 최장 ${r.longestStreak || 0}일 연속)
• 최애곡: ${t1}
• 최애 아티스트: ${a1}
• 음악 성향: ${p}`;
                    copyTextToClipboard(txt, '리캡 요약을 클립보드에 복사했습니다!');
                });
            }
            document.addEventListener('keydown', (e) => {
                const m = document.getElementById('recap-story-modal');
                if (!m || m.classList.contains('hidden')) return;
                if (e.key === 'ArrowRight' || e.key === ' ') stepRecapStory(1);
                else if (e.key === 'ArrowLeft') stepRecapStory(-1);
                else if (e.key === 'Escape') closeRecapStory();
            });

            applyHomeWidgetVisibility();
            initJukeboxData();
            loadInsightsData();
            document.querySelectorAll('.insight-tab-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    insightsState.activeTab = btn.dataset.itab;
                    renderInsightsWidget();
                });
            });
            document.querySelectorAll('.trend-tab-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    insightsState.trendTab = btn.dataset.trendTab;
                    renderChartTrendsBox();
                });
            });

            const btnJbOpt = document.getElementById('btn-jukebox-toggle-opt');
            const jbOptPanel = document.getElementById('jukebox-options-panel');
            if (btnJbOpt && jbOptPanel) btnJbOpt.addEventListener('click', () => jbOptPanel.classList.toggle('hidden'));
            const btnJbPlay = document.getElementById('btn-jukebox-play');
            if (btnJbPlay) btnJbPlay.addEventListener('click', playRandomJukeboxPlaylist);

            ['jukebox-min-year', 'jukebox-max-year', 'jukebox-inc-daily', 'jukebox-inc-melon'].forEach(id => {
                const el = document.getElementById(id);
                if (!el) return;
                el.addEventListener('change', () => {
                    settings.jukeboxMinYear = Number(document.getElementById('jukebox-min-year').value) || 2000;
                    settings.jukeboxMaxYear = Number(document.getElementById('jukebox-max-year').value) || 2025;
                    settings.jukeboxIncDaily = document.getElementById('jukebox-inc-daily').checked;
                    settings.jukeboxIncMelon = document.getElementById('jukebox-inc-melon').checked;
                    safeStorage.set('lbkr_settings_v2', settings);
                    updateJukeboxBadge();
                });
            });

            const btnCycleRecapBg = document.getElementById('btn-cycle-recap-bg');
            if (btnCycleRecapBg) {
                btnCycleRecapBg.addEventListener('click', () => {
                    settings.recapBgIndex = ((settings.recapBgIndex || 0) + 1) % 6;
                    safeStorage.set('lbkr_settings_v2', settings);
                    if (state.computed) renderRecapCanvas(state.computed);
                    showToast('🎨 결산 카드 배경 테마를 변경했습니다!', 'info');
                });
            }

            const btnStoryTheme = document.getElementById('btn-story-theme-next');
            if (btnStoryTheme) {
                btnStoryTheme.addEventListener('click', () => {
                    if (!recapArchiveState.activeStory) return;
                    if (recapArchiveState.style === 'wrapped' && typeof WrappedEngine !== 'undefined') {
                        const pal = WrappedEngine.cyclePalette();
                        renderStorySlide();
                        showToast(`🎨 랩드 오로라 테마: ${pal.name}`, 'info');
                        return;
                    }
                    recapArchiveState.themeIndex = (recapArchiveState.themeIndex + 1) % STORY_THEMES.length;
                    recapArchiveState.slides = buildStorySlides(recapArchiveState.activeStory);
                    renderStorySlide();
                    showToast(`🎨 리캡 테마: ${STORY_THEMES[recapArchiveState.themeIndex].name}`, 'info');
                });
            }
            const btnStoryPause = document.getElementById('btn-story-pause');
            if (btnStoryPause) btnStoryPause.addEventListener('click', () => toggleStoryPause());
            const btnStoryBgm = document.getElementById('btn-story-bgm');
            if (btnStoryBgm) btnStoryBgm.addEventListener('click', toggleStoryBGM);

            const btnOpenGS = document.getElementById('btn-open-global-search');
            const btnCloseGS = document.getElementById('btn-close-global-search');
            const gsModal = document.getElementById('global-search-modal');
            const gsInput = document.getElementById('global-search-input');
            if (btnOpenGS) btnOpenGS.addEventListener('click', openGlobalSearchModal);
            if (btnCloseGS) btnCloseGS.addEventListener('click', closeGlobalSearchModal);
            if (gsModal) gsModal.addEventListener('click', (e) => { if (e.target.id === 'global-search-modal') closeGlobalSearchModal(); });
            if (gsInput) gsInput.addEventListener('input', (e) => runGlobalSearch(e.target.value));

            const btnCloseAH = document.getElementById('btn-close-ah');
            const ahModal = document.getElementById('artist-history-modal');
            if (btnCloseAH) btnCloseAH.addEventListener('click', closeArtistHistoryModal);
            if (ahModal) ahModal.addEventListener('click', (e) => { if (e.target.id === 'artist-history-modal') closeArtistHistoryModal(); });
            document.addEventListener('click', (e) => {
                const ahBtn = e.target.closest('.ah-open-btn');
                if (!ahBtn) return;
                e.preventDefault(); e.stopPropagation();
                openArtistHistoryModal(ahBtn.dataset.ahArtist);
            });

            // 최초 진입 로직 (?tab=archive 파라미터 지원)
            updateSpotifyGreeting();
            loadQuickPlaylists();
            fetch(`./chart-stats.json?t=${Date.now()}`).then(r => r.ok ? r.json() : null).then(d => {
                if (d) {
                    archiveState.data = d;
                    if (state.activeTab === 'discover') {
                        if (state.discoverSub === 'archive') renderChartArchive();
                        else if (['kr', 'us', 'jp'].includes(state.discoverSub)) renderTopChart(state.discoverSub);
                    }
                }
            }).catch(() => {});
            renderAll();
            const startTabParam = (urlParams.get('tab') || '').trim();
            if (getActiveUsername()) {
                syncLiveListenBrainz({ silent: true });
                setupAutoRefresh();
            } else if (!isEasyMode() && startTabParam !== 'archive') {
                openOnboardingModal();
            }
            if (startTabParam === 'archive') {
                switchTab('discover');
                switchDiscoverSub('archive');
            } else if (startTabParam === 'studio' || urlParams.get('recap')) {
                switchTab('studio');
            }
        
            // 주기별 리캡 / 랩드 자동 안내 팝업 이벤트 바인딩 및 체크
            const recapPromptModal = document.getElementById('recap-prompt-modal');
            const btnCloseRecapPrompt = document.getElementById('btn-close-recap-prompt');
            const btnRecapPromptYtm = document.getElementById('btn-recap-prompt-ytm');
            const btnRecapPromptWrapped = document.getElementById('btn-recap-prompt-wrapped');
            const btnRecapPromptLater = document.getElementById('btn-recap-prompt-later');
            const btnRecapPromptDismiss = document.getElementById('btn-recap-prompt-dismiss');

            if (btnCloseRecapPrompt) btnCloseRecapPrompt.addEventListener('click', () => closeRecapPromptModal('dismiss'));
            if (btnRecapPromptLater) btnRecapPromptLater.addEventListener('click', () => closeRecapPromptModal('later'));
            if (btnRecapPromptDismiss) btnRecapPromptDismiss.addEventListener('click', () => closeRecapPromptModal('dismiss'));
            if (btnRecapPromptYtm) btnRecapPromptYtm.addEventListener('click', () => launchRecapFromPrompt('ytm'));
            if (btnRecapPromptWrapped) btnRecapPromptWrapped.addEventListener('click', () => launchRecapFromPrompt('wrapped'));
            if (recapPromptModal) {
                recapPromptModal.addEventListener('click', (e) => {
                    if (e.target.id === 'recap-prompt-modal') closeRecapPromptModal('later');
                });
            }
            document.addEventListener('keydown', (e) => {
                if (e.key !== 'Escape') return;
                const pm = document.getElementById('recap-prompt-modal');
                if (pm && !pm.classList.contains('hidden')) closeRecapPromptModal('later');
            });

            const testRecapPopupParam = (urlParams.get('test_recap_popup') || '').trim().toLowerCase();
            if (getActiveUsername()) {
                setTimeout(() => {
                    checkAndShowPeriodicRecapPopup({
                        forceType: testRecapPopupParam || ''
                    });
                }, 900);
            }

            // 실시간 / 서버연동 전환 버튼 (기본: 서버연동, 실시간 전환 시 현재 주/월/년 탭 조건만큼 한 번에 로드)
            document.addEventListener('click', async (e) => {
                const modeBtn = e.target.closest('.stats-mode-btn');
                if (!modeBtn) return;
                e.preventDefault();
                e.stopPropagation();
                const targetMode = modeBtn.dataset.statsMode === 'realtime' ? 'realtime' : 'server';
                settings.statsSourceMode = targetMode;
                safeStorage.set('lbkr_settings_v2', settings);
                const activeUser = getActiveUsername();
                if (activeUser) {
                    if (targetMode === 'server' && !state.liveData.officialStats[state.period]) {
                        await fetchOfficialStatsForPeriod(activeUser, state.period);
                    } else if (targetMode === 'realtime') {
                        await fetchPeriodLogsOnce(activeUser, state.period);
                    }
                }
                renderAll();
                const labelMap = {
                    realtime: '⚡ 실시간 로그 집계 (탭 기간 자동 일괄 로드)',
                    server: '🌐 서버연동 공식 통계 (기본)',
                };
                showToast(`${labelMap[settings.statsSourceMode]} 모드로 변경했습니다.`, 'info');
            });
}



        window.addEventListener('DOMContentLoaded', init);
