/**
 * ============================================================================
 * [js/core.js] 핵심 상태 · 설정 · 테마 · 공통 유틸 · ListenBrainz API 동기화
 * - 로컬 스토리지(settings, artworkCache, genreCache, bookmarks) 및 전역 state
 * - 초보자/숙련자 모드 전환, 스킨/다크모드 적용, 브랜드 로고 렌더링
 * - 토스트 알림, 클립보드, 날짜/시간 포맷, YT Music 링크 생성, 찜(북마크)
 * - 앨범 커버/장르 비동기 검색 및 캐시(Cover Art Archive / iTunes)
 * - ListenBrainz 공식 통계 및 재생 기록(일괄/추가) 동기화
 * ============================================================================
 */

        /**
         * ====================================================================
         * ListenBrainz KR v3 — 멀티유저 · 발견(추천/레이더/TOP100/찜/아카이브) · 장르/궁합 통합 웹앱
         * ====================================================================
         */

        const safeStorage = {
            get(key, fallback) {
                try {
                    const raw = localStorage.getItem(key);
                    return raw ? JSON.parse(raw) : fallback;
                } catch { return fallback; }
            },
            set(key, val) {
                try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
            },
            remove(key) {
                try { localStorage.removeItem(key); } catch {}
            }
        };

        const DEFAULT_WIDGETS = {
            quickPlaylists: true, jukebox: true, goalStreak: true, milestone: true,
            shelves: true, kpis: true, insights: true, heatmap: true, rhythm: true,
        };
        const DEFAULT_JUKEBOX_PREFS = {
            jukeboxMinYear: 2000,
            jukeboxMaxYear: 2025,
            jukeboxUsMinYear: 1990,
            jukeboxUsMaxYear: 2025,
            jukeboxJpMinYear: 1990,
            jukeboxJpMaxYear: 2025,
            jukeboxIncDaily: true,
            jukeboxIncMelon: true,
            jukeboxIncUs: true,
            jukeboxIncJp: true,
        };
        const DEFAULT_SETTINGS = {
            username: '',
            dailyGoal: 15,
            autoRefresh: true,
            fetchArtwork: true,
            ytmPackage: '',
            ghRepo: '',
            ghToken: '',
            themeMode: 'system',
            uiSkin: 'spotify',
            ...DEFAULT_JUKEBOX_PREFS,
            jukeboxByAccount: {},
            homeWidgets: { ...DEFAULT_WIDGETS },
            recapBgIndex: 0,
            appMode: 'expert',
            statsSourceMode: 'server', // 'server' | 'realtime' (기본: 서버연동)
            macroWebhookUrl: '',
            macroCooldownSec: 60,
        };
        const _savedSettings = safeStorage.get('lbkr_settings_v2', {});
        const settings = Object.assign({}, DEFAULT_SETTINGS, _savedSettings, {
            homeWidgets: Object.assign({}, DEFAULT_WIDGETS, _savedSettings.homeWidgets || {}),
            jukeboxByAccount: Object.assign({}, _savedSettings.jukeboxByAccount || {})
        });
        let artworkCache = safeStorage.get('lbkr_art_cache_v1', {});
        let genreCache = safeStorage.get('lbkr_genre_cache_v1', {});
        let bookmarks = safeStorage.get('lbkr_bookmarks_v1', []);

        const urlParams = new URLSearchParams(window.location.search);
        const sharedUserParam = (urlParams.get('user') || '').trim();
        const modeParam = (urlParams.get('mode') || '').trim().toLowerCase();
        if (modeParam === 'easy' || modeParam === 'beginner') {
            settings.appMode = 'easy';
            safeStorage.set('lbkr_settings_v2', settings);
        } else if (modeParam === 'expert') {
            settings.appMode = 'expert';
            safeStorage.set('lbkr_settings_v2', settings);
        }

        function isEasyMode() {
            return settings.appMode === 'easy';
        }

        function applyAppMode() {
            const easy = isEasyMode();
            document.documentElement.dataset.appMode = easy ? 'easy' : 'expert';

            // 설정 모달 내 모드 버튼 스타일 갱신
            document.querySelectorAll('.app-mode-opt-btn').forEach(btn => {
                const active = btn.dataset.appModeOpt === (easy ? 'easy' : 'expert');
                btn.className = active
                    ? 'app-mode-opt-btn py-2.5 px-3 rounded-xl text-xs font-extrabold transition border bg-sp-green text-sp-fg border-sp-green shadow'
                    : 'app-mode-opt-btn py-2.5 px-3 rounded-xl text-xs font-bold transition border bg-lb-card text-slate-300 border-lb-border hover:bg-lb-elevated';
            });

            // 초보자 모드에서는 ListenBrainz 아이디 필수 입력 해제
            const userInput = document.getElementById('setting-username');
            if (userInput) userInput.required = !easy;

            // 내비게이션 탭 이름 직관적으로 변경
            document.querySelectorAll('[data-tab="discover"]').forEach(el => {
                const sp = el.querySelector('span');
                if (sp) sp.textContent = easy ? '추천·차트' : '발견';
                else el.textContent = easy ? '추천·차트' : '발견';
            });
            document.querySelectorAll('[data-tab="rankings"]').forEach(el => {
                const sp = el.querySelector('span');
                if (sp) sp.textContent = easy ? '멜론 랭킹' : '역대 차트';
                else el.textContent = easy ? '멜론 랭킹' : '역대 차트';
            });

            // 초보자 모드에서 숨겨진 탭에 있으면 홈으로 이동
            if (easy && (state.activeTab === 'timeline' || state.activeTab === 'studio')) {
                switchTab('home');
            }
            if (typeof applyUserAccessTier === 'function') applyUserAccessTier();
        }

        const state = {
            sharedUser: sharedUserParam,
            userTier: 'guest',
            activeTab: 'home',
            discoverSub: 'recs',
            period: 'this_week',
            chartType: 'hourly',
            searchQuery: '',
            isSyncing: false,
            autoRefreshTimer: null,
            liveData: {
                nowPlaying: null,
                listens: [],
                allTimeCount: 0,
                oldestTs: null,
                hasMore: true,
                officialStats: {},
                fetchedAt: null,
            },
            discoverData: {
                recs: [],
                recSeeds: [],
                recSource: '',
                recsLoadedFor: null,
                recsLoading: false,
                radar: [],
                radarSeeds: [],
                radarLoadedFor: null,
                radarLoading: false,
                charts: { kr: [], us: [], jp: [] },
                chartsLoaded: { kr: false, us: false, jp: false },
                chartsLoading: { kr: false, us: false, jp: false },
                chartSearch: { kr: '', us: '', jp: '' },
                chartUnheardOnly: { kr: false, us: false, jp: false },
            },
            computed: null,
        };

        const systemDarkMql = window.matchMedia('(prefers-color-scheme: dark)');

        function getResolvedMode() {
            if (settings.themeMode === 'light') return 'light';
            if (settings.themeMode === 'dark') return 'dark';
            return systemDarkMql.matches ? 'dark' : 'light';
        }

        function renderBrandLogo(skin) {
            const box = document.getElementById('brand-logo-box');
            if (!box) return;
            if (skin === 'apple') {
                box.className = 'w-9 h-9 rounded-xl bg-gradient-to-br from-[#FA243C] to-[#FB5C74] flex items-center justify-center shadow-lg shadow-[#FA243C]/30 shrink-0 transition-all duration-300';
                box.innerHTML = `
                    <svg class="w-5 h-5 keep-white text-white" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M18.5 3.2c0-.46-.43-.8-.88-.7l-8.5 1.85a.75.75 0 00-.62.74v10.02a3.1 3.1 0 101.5 2.66V9.73l7-1.52v5.4a3.1 3.1 0 101.5 2.66V3.2z"/>
                    </svg>
                `;
            } else if (skin === 'ytm') {
                box.className = 'w-9 h-9 rounded-full bg-[#FF0033] flex items-center justify-center shadow-lg shadow-[#FF0033]/30 shrink-0 transition-all duration-300';
                box.innerHTML = `
                    <svg class="w-6 h-6 keep-white text-white" viewBox="0 0 24 24" fill="none">
                        <circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.6"/>
                        <path d="M10.2 8.9L15.6 12L10.2 15.1V8.9Z" fill="currentColor"/>
                    </svg>
                `;
            } else {
                box.className = 'w-9 h-9 rounded-full bg-[#1DB954] flex items-center justify-center shadow-lg shadow-[#1DB954]/25 shrink-0 transition-all duration-300';
                box.innerHTML = `
                    <svg class="w-5 h-5 text-black" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm4.586 14.424a.622.622 0 01-.857.207c-2.348-1.435-5.304-1.76-8.785-.964a.623.623 0 01-.277-1.215c3.809-.87 7.076-.496 9.713 1.115a.623.623 0 01.206.857zm1.224-2.723a.78.78 0 01-1.072.257c-2.687-1.652-6.785-2.131-9.965-1.166a.78.78 0 01-.973-.519.781.781 0 01.52-.972c3.632-1.102 8.147-.568 11.234 1.328a.78.78 0 01.256 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71a.937.937 0 11-.543-1.793c3.532-1.072 9.404-.865 13.115 1.338a.937.937 0 01-.954 1.611z"/>
                    </svg>
                `;
            }
        }

        function updateGoalRingGradient(skin, mode) {
            const stops = document.querySelectorAll('#goalGrad stop');
            if (stops.length < 2) return;
            const pairs = {
                spotify: ['#1DB954', '#1ed760'],
                apple:   ['#FA243C', '#ff6b81'],
                ytm:     mode === 'light' ? ['#0f0f0f', '#FF0033'] : ['#ffffff', '#FF0033'],
            };
            const [c1, c2] = pairs[skin] || pairs.spotify;
            stops[0].setAttribute('stop-color', c1);
            stops[1].setAttribute('stop-color', c2);
        }

        function applyThemeAndSkin() {
            const mode = getResolvedMode();
            const skin = ['spotify', 'apple', 'ytm'].includes(settings.uiSkin) ? settings.uiSkin : 'spotify';
            const root = document.documentElement;
            root.dataset.mode = mode;
            root.dataset.skin = skin;
            root.classList.toggle('dark', mode === 'dark');

            const metaColors = {
                spotify: { dark: '#000000', light: '#f3f6f4' },
                apple: { dark: '#0b0b0f', light: '#f5f5f7' },
                ytm: { dark: '#030303', light: '#ffffff' },
            };
            const metaEl = document.querySelector('meta[name="theme-color"]');
            if (metaEl) metaEl.setAttribute('content', metaColors[skin][mode]);

            renderBrandLogo(skin);
            updateGoalRingGradient(skin, mode);

            // 팝오버 버튼 활성 상태 갱신
            document.querySelectorAll('.theme-mode-btn').forEach(btn => {
                const active = btn.dataset.themeMode === settings.themeMode;
                btn.className = active
                    ? 'theme-mode-btn py-1.5 rounded-lg text-[11px] font-extrabold bg-sp-green text-sp-fg shadow transition'
                    : 'theme-mode-btn py-1.5 rounded-lg text-[11px] font-bold text-slate-400 hover:text-white transition';
            });

            document.querySelectorAll('.ui-skin-btn').forEach(btn => {
                const active = btn.dataset.uiSkin === skin;
                btn.className = active
                    ? 'ui-skin-btn w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-extrabold bg-sp-tile text-white border border-sp-green/50 transition'
                    : 'ui-skin-btn w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold text-slate-400 hover:bg-sp-tile/60 hover:text-white border border-transparent transition';
                const chk = btn.querySelector('.skin-check');
                if (chk) chk.textContent = active ? '✓' : '';
            });

            if (state.computed && state.activeTab === 'studio') {
                renderRecapCanvas(state.computed);
            }
        }

        systemDarkMql.addEventListener('change', () => {
            if (settings.themeMode === 'system') applyThemeAndSkin();
        });

        function getActiveUsername() {
            return state.sharedUser || settings.username || '';
        }

        // ====================================================================
        // 사용자 권한 등급 판별 (owner / registered / guest)
        // - owner: 주인장 계정 (워크플로우 실행·재생목록 생성 포함 전체 기능)
        // - registered: /add 등으로 등록된 지인 (워크플로우·플리 생성만 숨김, 인사이트·리캡 사용)
        // - guest: 일반 공개용 (아이디만 입력, 실시간 통계·차트·결산카드·콜라주 등 사용)
        // ====================================================================
        const OWNER_USERNAMES = ['saveoursoul'];
        let registeredUsersSet = new Set(OWNER_USERNAMES);
        let registeredUsersLoaded = false;
        let registeredUsersLoading = null;

        function extractUsernamesFromPayload(data) {
            const found = [];
            if (!data) return found;
            if (Array.isArray(data)) {
                data.forEach(item => {
                    if (typeof item === 'string' && item.trim()) found.push(item.trim());
                    else if (item && typeof item === 'object') {
                        const u = item.username || item.user || item.id || item.listenbrainz_user;
                        if (typeof u === 'string' && u.trim()) found.push(u.trim());
                    }
                });
            } else if (typeof data === 'object') {
                if (typeof data.username === 'string' && data.username.trim()) found.push(data.username.trim());
                if (typeof data.owner === 'string' && data.owner.trim()) found.push(data.owner.trim());
                if (Array.isArray(data.users)) {
                    found.push(...extractUsernamesFromPayload(data.users));
                } else if (data.users && typeof data.users === 'object') {
                    Object.keys(data.users).forEach(k => { if (k.trim()) found.push(k.trim()); });
                }
                if (Array.isArray(data.members)) {
                    found.push(...extractUsernamesFromPayload(data.members));
                }
            }
            return found;
        }

        async function loadRegisteredUsers(force = false) {
            if (!force && registeredUsersLoaded) return registeredUsersSet;
            if (registeredUsersLoading) return registeredUsersLoading;
            const ts = Date.now();
            const candidates = ['./users.json', './insights.json', './recap-archive.json'];
            registeredUsersLoading = Promise.all(
                candidates.map(path =>
                    fetch(`${path}?t=${ts}`)
                        .then(r => (r.ok ? r.json() : null))
                        .then(d => extractUsernamesFromPayload(d))
                        .catch(() => [])
                )
            ).then(results => {
                const next = new Set(OWNER_USERNAMES);
                results.flat().forEach(u => {
                    const norm = String(u || '').trim().toLowerCase();
                    if (norm) next.add(norm);
                });
                registeredUsersSet = next;
                registeredUsersLoaded = true;
                applyUserAccessTier();
                return registeredUsersSet;
            }).finally(() => {
                registeredUsersLoading = null;
            });
            return registeredUsersLoading;
        }

        function getUserAccessTier(username = getActiveUsername()) {
            const norm = String(username || '').trim().toLowerCase();
            if (!norm) return 'guest';
            if (OWNER_USERNAMES.includes(norm)) return 'owner';
            if (registeredUsersSet.has(norm)) return 'registered';
            return 'guest';
        }

        function isOwnerUser(username = getActiveUsername()) {
            return getUserAccessTier(username) === 'owner';
        }

        function isRegisteredUser(username = getActiveUsername()) {
            const tier = getUserAccessTier(username);
            return tier === 'owner' || tier === 'registered';
        }

        function applyUserAccessTier() {
            const tier = getUserAccessTier();
            document.documentElement.dataset.userTier = tier;
            state.userTier = tier;
            return tier;
        }

        applyUserAccessTier();
        loadRegisteredUsers();

        function getJukeboxAccountKey() {
            const u = (getActiveUsername() || '').trim().toLowerCase();
            return u || '__guest__';
        }

        function applyJukeboxPrefsForActiveAccount() {
            const key = getJukeboxAccountKey();
            const map = (settings.jukeboxByAccount && typeof settings.jukeboxByAccount === 'object')
                ? settings.jukeboxByAccount
                : (settings.jukeboxByAccount = {});
            const saved = map[key];
            if (saved && typeof saved === 'object') {
                Object.keys(DEFAULT_JUKEBOX_PREFS).forEach(k => {
                    if (saved[k] !== undefined) settings[k] = saved[k];
                    else settings[k] = DEFAULT_JUKEBOX_PREFS[k];
                });
            } else {
                Object.keys(DEFAULT_JUKEBOX_PREFS).forEach(k => {
                    if (settings[k] === undefined) settings[k] = DEFAULT_JUKEBOX_PREFS[k];
                });
            }
            return key;
        }

        function saveJukeboxPrefsForActiveAccount() {
            const key = getJukeboxAccountKey();
            if (!settings.jukeboxByAccount || typeof settings.jukeboxByAccount !== 'object') {
                settings.jukeboxByAccount = {};
            }
            const snapshot = {};
            Object.keys(DEFAULT_JUKEBOX_PREFS).forEach(k => {
                snapshot[k] = settings[k] !== undefined ? settings[k] : DEFAULT_JUKEBOX_PREFS[k];
            });
            settings.jukeboxByAccount[key] = snapshot;
            safeStorage.set('lbkr_settings_v2', settings);
            return key;
        }

        applyJukeboxPrefsForActiveAccount();

        const PERIOD_LABELS = {
            this_week: '이번 주',
            this_month: '이번 달',
            this_year: '올해',
            all_time: '전체 누적'
        };
        const DAY_NAMES = ['월', '화', '수', '목', '금', '토', '일'];
        const MILESTONES = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000];

        function applyHomeWidgetVisibility() {
            applyUserAccessTier();
            const w = settings.homeWidgets || DEFAULT_WIDGETS;
            document.querySelectorAll('[data-widget]').forEach(el => {
                el.classList.toggle('hidden', w[el.dataset.widget] === false);
            });
        }

        function buildSkeletonRows(count = 6) {
            return Array.from({ length: count }).map(() => `
                <div class="flex items-center gap-3 py-2.5">
                    <div class="w-11 h-11 rounded-xl skeleton-box shrink-0"></div>
                    <div class="flex-1 space-y-2">
                        <div class="h-3.5 w-3/5 rounded-md skeleton-box"></div>
                        <div class="h-2.5 w-2/5 rounded-md skeleton-box"></div>
                    </div>
                    <div class="w-14 h-7 rounded-xl skeleton-box shrink-0"></div>
                </div>
            `).join('');
        }

        function applyDynamicAmbientFromImage(imgEl) {
            const backdrop = document.getElementById('ambient-backdrop');
            if (!backdrop || !imgEl || !imgEl.complete || !imgEl.naturalWidth) return;
            try {
                const c = document.createElement('canvas');
                c.width = 16; c.height = 16;
                const ctx = c.getContext('2d');
                ctx.drawImage(imgEl, 0, 0, 16, 16);
                const data = ctx.getImageData(0, 0, 16, 16).data;
                let r = 0, g = 0, b = 0, cnt = 0;
                for (let i = 0; i < data.length; i += 4) {
                    const br = (data[i] + data[i + 1] + data[i + 2]) / 3;
                    if (br > 25 && br < 235) { r += data[i]; g += data[i + 1]; b += data[i + 2]; cnt++; }
                }
                if (cnt > 0) {
                    r = Math.round(r / cnt); g = Math.round(g / cnt); b = Math.round(b / cnt);
                    const alpha = getResolvedMode() === 'light' ? 0.22 : 0.34;
                    backdrop.style.setProperty('--dynamic-ambient', `rgba(${r}, ${g}, ${b}, ${alpha})`);
                }
            } catch {}
        }

        function escapeHTML(str) {
            return String(str || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function showToast(message, type = 'info') {
            const container = document.getElementById('toast-container');
            const styles = {
                info: 'bg-lb-elevated/95 border-lb-purple/50 text-white',
                success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100',
                error: 'bg-rose-950/95 border-rose-500/50 text-rose-100',
            };
            while (container.children.length >= 2) {
                container.firstElementChild.remove();
            }
            const el = document.createElement('div');
            el.className = `px-4 py-2.5 rounded-2xl border shadow-2xl text-xs font-bold backdrop-blur-md transition-all duration-300 opacity-0 -translate-y-2 ${styles[type] || styles.info}`;
            el.textContent = message;
            container.appendChild(el);

            requestAnimationFrame(() => el.classList.remove('opacity-0', '-translate-y-2'));
            setTimeout(() => {
                el.classList.add('opacity-0', '-translate-y-2');
                setTimeout(() => el.remove(), 300);
            }, 2800);
        }

        function copyTextToClipboard(text, successMsg) {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(() => showToast(successMsg, 'success')).catch(() => fallbackCopy(text, successMsg));
            } else {
                fallbackCopy(text, successMsg);
            }
        }

        function fallbackCopy(text, successMsg) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
                showToast(successMsg, 'success');
            } catch {
                showToast('복사에 실패했습니다.', 'error');
            }
        }

        function formatMinutesKR(totalMinutes) {
            if (!totalMinutes || totalMinutes <= 0) return '0분';
            const h = Math.floor(totalMinutes / 60);
            const m = totalMinutes % 60;
            if (h === 0) return `${m}분`;
            return `${h.toLocaleString()}시간 ${m}분`;
        }

        function formatHourKR(hour) {
            if (hour === 0) return '자정 (0시)';
            if (hour < 6) return `새벽 ${hour}시`;
            if (hour < 12) return `오전 ${hour}시`;
            if (hour === 12) return '낮 12시';
            if (hour < 18) return `오후 ${hour - 12}시`;
            return `밤 ${hour - 12}시`;
        }

        function getPersonaByHour(hour) {
            if (hour >= 22 || hour <= 2) return '야간 몰입·감성형';
            if (hour >= 3 && hour <= 6) return '새벽 올빼미형';
            if (hour >= 7 && hour <= 10) return '모닝 출근·등교형';
            if (hour >= 11 && hour <= 17) return '낮 시간 BGM형';
            return '저녁·퇴근길 힐링형';
        }

        function formatRelativeTimeKR(unixSec) {
            const diff = Math.floor(Date.now() / 1000) - unixSec;
            if (diff < 60) return '방금 전';
            if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
            if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
            const d = new Date(unixSec * 1000);
            return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        }

        function formatExactDateKR(unixSec) {
            const d = new Date(unixSec * 1000);
            return d.toLocaleString('ko-KR', {
                year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit'
            });
        }

        function getLocalDateKey(dateObj) {
            const y = dateObj.getFullYear();
            const m = String(dateObj.getMonth() + 1).padStart(2, '0');
            const d = String(dateObj.getDate()).padStart(2, '0');
            return `${y}-${m}-${d}`;
        }

        function normalizeMatchText(str) {
            return String(str || '')
                .toLowerCase()
                .replace(/\(.*?\)|\[.*?\]/g, '')
                .replace(/[^a-z0-9가-힣ぁ-ゔァ-ヴー一-龥]/g, '')
                .trim();
        }

        // ====================================================================
        // 아티스트 표기 통합 (3대 규칙)
        // 1. 괄호 병기 자동 매핑: 한글(영문) / 영문(한글) (공백 유무 무관, feat/cover/커버/ai/& 제외)
        // 2. 대소문자·공백·특수문자 정규화 + 한/영 별칭 사전
        // 3. ListenBrainz 단독 artist_mbids 병합 (협업곡 다중 MBID 제외)
        // ====================================================================
        const ARTIST_ALIAS_MAP = {
            'gavynj': '가비엔제이',
            '가비엔제이': '가비엔제이',
            'iu': '아이유',
            '아이유': '아이유',
            'bts': '방탄소년단',
            'bangtansonyeondan': '방탄소년단',
            '방탄소년단': '방탄소년단',
            'blackpink': '블랙핑크',
            '블랙핑크': '블랙핑크',
            'newjeans': '뉴진스',
            '뉴진스': '뉴진스',
            'aespa': '에스파',
            '에스파': '에스파',
            'ive': '아이브',
            '아이브': '아이브',
            'lesserafim': '르세라핌',
            '르세라핌': '르세라핌',
            'twice': '트와이스',
            '트와이스': '트와이스',
            'seventeen': '세븐틴',
            '세븐틴': '세븐틴',
            'day6': '데이식스',
            '데이식스': '데이식스',
            'bigbang': '빅뱅',
            '빅뱅': '빅뱅',
            'gdragon': '지드래곤',
            '지드래곤': '지드래곤',
            'taeyeon': '태연',
            '태연': '태연',
            'akmu': '악뮤',
            'akdongmusician': '악뮤',
            '악동뮤지션': '악뮤',
            '악뮤': '악뮤',
            'bol4': '볼빨간사춘기',
            'bolbbalgan4': '볼빨간사춘기',
            '볼빨간사춘기': '볼빨간사춘기',
            'davichi': '다비치',
            '다비치': '다비치',
            'sgwannabe': 'SG워너비',
            'sg워너비': 'SG워너비',
            'mcthemax': '엠씨더맥스',
            'mc더맥스': '엠씨더맥스',
            '엠씨더맥스': '엠씨더맥스',
            'melomance': '멜로망스',
            '멜로망스': '멜로망스',
            'jannabi': '잔나비',
            '잔나비': '잔나비',
            '10cm': '10CM',
            '십센치': '10CM',
            'parkhyoshin': '박효신',
            '박효신': '박효신',
            'sungshikyung': '성시경',
            'sungsikyung': '성시경',
            '성시경': '성시경',
            'limyoungwoong': '임영웅',
            '임영웅': '임영웅',
            'younha': '윤하',
            '윤하': '윤하',
            'heize': '헤이즈',
            '헤이즈': '헤이즈',
            'zico': '지코',
            '지코': '지코',
            'epikhigh': '에픽하이',
            '에픽하이': '에픽하이',
            'dynamicduo': '다이나믹듀오',
            '다이나믹듀오': '다이나믹듀오',
            'browneyedsoul': '브라운아이드소울',
            '브라운아이드소울': '브라운아이드소울',
            'browneyedgirls': '브라운아이드걸스',
            '브라운아이드걸스': '브라운아이드걸스',
            'girlsgeneration': '소녀시대',
            'snsd': '소녀시대',
            '소녀시대': '소녀시대',
            'redvelvet': '레드벨벳',
            '레드벨벳': '레드벨벳',
            'mamamoo': '마마무',
            '마마무': '마마무',
            'gidle': '(여자)아이들',
            '여자아이들': '(여자)아이들',
            'illit': '아일릿',
            '아일릿': '아일릿',
            'namgyuri': '남규리',
            '남규리': '남규리',
            'seeya': '씨야',
            '씨야': '씨야',
            'tara': '티아라',
            '티아라': '티아라',
            '2ne1': '2NE1',
            '투애니원': '2NE1',
            'wondergirls': '원더걸스',
            '원더걸스': '원더걸스',
            'kara': '카라',
            '카라': '카라',
            'shinee': '샤이니',
            '샤이니': '샤이니',
            'exo': '엑소',
            '엑소': '엑소',
            'straykids': '스트레이 키즈',
            '스트레이키즈': '스트레이 키즈',
            'tomorrowxtogether': '투모로우바이투게더',
            '투모로우바이투게더': '투모로우바이투게더',
            'enhypen': '엔하이픈',
            '엔하이픈': '엔하이픈',
            'itzy': 'ITZY',
            '있지': 'ITZY',
            'nmixx': 'NMIXX',
            '엔믹스': 'NMIXX',
            'stayc': 'STAYC',
            '스테이씨': 'STAYC',
            'leemujin': '이무진',
            '이무진': '이무진',
            'leehi': '이하이',
            '이하이': '이하이',
            'baekyerin': '백예린',
            'yerinbaek': '백예린',
            '백예린': '백예린',
            'paulkim': '폴킴',
            '폴킴': '폴킴',
            'roykim': '로이킴',
            '로이킴': '로이킴',
            'kyuhyun': '규현',
            '규현': '규현',
            'kimbumsoo': '김범수',
            '김범수': '김범수',
            'naul': '나얼',
            '나얼': '나얼',
            'leesungchul': '이승철',
            '이승철': '이승철',
            'yoonjongshin': '윤종신',
            '윤종신': '윤종신',
            'kimdongryul': '김동률',
            '김동률': '김동률',
            'yoasobi': 'YOASOBI',
            '요아소비': 'YOASOBI',
            'kenshiyonezu': '요네즈 켄시',
            'yonezukenshi': '요네즈 켄시',
            '요네즈켄시': '요네즈 켄시',
            'officialhigedandism': 'Official髭男dism',
            'billieeilish': 'Billie Eilish',
            '빌리아일리시': 'Billie Eilish',
            'taylorswift': 'Taylor Swift',
            '테일러스위프트': 'Taylor Swift',
            'brunomars': 'Bruno Mars',
            '브루노마스': 'Bruno Mars',
            'coldplay': 'Coldplay',
            '콜드플레이': 'Coldplay',
            'maroon5': 'Maroon 5',
            '마룬5': 'Maroon 5',
            'charlieputh': 'Charlie Puth',
            '찰리푸스': 'Charlie Puth',
        };

        const ARTIST_PAREN_EXCLUDE_RE = /(?:^|[\s/·•\-])(?:feat\.?|ft\.?|cover|remix|ver\.?|version|live|inst\.?|instrumental|ost|mr|prod\.?)(?:$|[\s/·•\-])|(?:^|[\s/·•\-])ai(?=$|[\s/·•\-가-힣])|커버|&|＆/i;

        function normalizeArtistKey(name) {
            return String(name || '')
                .normalize('NFC')
                .toLowerCase()
                .replace(/[\s ​·•・\-_.'’`~!?,]/g, '')
                .trim();
        }

        function parseParenthesizedArtist(rawName) {
            const text = String(rawName || '').normalize('NFC').trim();
            if (!text) return null;
            // 괄호 앞 공백 유무 무관 ('가비엔제이(Gavy NJ)', '가비엔제이 (Gavy NJ)', 전각 괄호 포함)
            const m = text.match(/^(.+?)\s*[\(（]\s*([^()（）]+?)\s*[\)）]\s*$/);
            if (!m) return null;
            const outer = m[1].trim();
            const inner = m[2].trim();
            if (!outer || !inner) return null;
            if (ARTIST_PAREN_EXCLUDE_RE.test(inner)) return null;

            const hasKr = (s) => /[가-힣]/.test(s);
            const hasEn = (s) => /[a-zA-Z]/.test(s);
            const hasJp = (s) => /[ぁ-ゔァ-ヴー一-龥]/.test(s);
            const isBilingual =
                (hasKr(outer) && (hasEn(inner) || hasJp(inner))) ||
                ((hasEn(outer) || hasJp(outer)) && hasKr(inner)) ||
                (hasJp(outer) && hasEn(inner)) ||
                (hasEn(outer) && hasJp(inner));
            if (!isBilingual) return null;

            return { outer, inner };
        }

        function mergeArtistStats(entries, options = {}) {
            if (!Array.isArray(entries) || entries.length === 0) return [];
            const hints = Array.isArray(options.hints) ? options.hints : [];

            const parent = new Map();
            const find = (k) => {
                if (!parent.has(k)) parent.set(k, k);
                let cur = k;
                while (parent.get(cur) !== cur) cur = parent.get(cur);
                let walk = k;
                while (parent.get(walk) !== cur) {
                    const nxt = parent.get(walk);
                    parent.set(walk, cur);
                    walk = nxt;
                }
                return cur;
            };
            const union = (a, b) => {
                if (!a || !b) return;
                const ra = find(a);
                const rb = find(b);
                if (ra !== rb) parent.set(rb, ra);
            };

            const keyStats = new Map();
            const ensureKey = (k) => {
                find(k);
                if (!keyStats.has(k)) {
                    keyStats.set(k, {
                        count: 0,
                        rawCounts: new Map(),
                        cleanCandidates: new Set(),
                        canonicalAlias: null,
                    });
                }
                return keyStats.get(k);
            };

            const applyAliasForKey = (k) => {
                const alias = ARTIST_ALIAS_MAP[k];
                if (!alias) return;
                const aliasKey = normalizeArtistKey(alias);
                if (!aliasKey) return;
                const st = ensureKey(aliasKey);
                st.canonicalAlias = alias;
                st.cleanCandidates.add(alias);
                union(k, aliasKey);
            };

            const mbidOwner = new Map();

            const ingestEntry = (entry, isHint = false) => {
                if (!entry || !entry.name) return;
                const rawName = String(entry.name).normalize('NFC').trim();
                if (!rawName) return;
                const rawKey = normalizeArtistKey(rawName);
                if (!rawKey) return;

                const cnt = isHint ? 0 : (Number(entry.count) || 0);
                const st = ensureKey(rawKey);
                if (cnt > 0) {
                    st.count += cnt;
                    st.rawCounts.set(rawName, (st.rawCounts.get(rawName) || 0) + cnt);
                }

                // 규칙 2: 별칭 사전 매핑
                applyAliasForKey(rawKey);

                // 규칙 1: 괄호 병기 자동 매핑 (공백 유무 무관, 원본·외부·내부 모두 동일 그룹으로 병합)
                const parsed = parseParenthesizedArtist(rawName);
                if (parsed) {
                    const outerKey = normalizeArtistKey(parsed.outer);
                    const innerKey = normalizeArtistKey(parsed.inner);
                    if (outerKey) {
                        const ost = ensureKey(outerKey);
                        ost.cleanCandidates.add(parsed.outer);
                        union(rawKey, outerKey);
                        applyAliasForKey(outerKey);
                    }
                    if (innerKey) {
                        const ist = ensureKey(innerKey);
                        ist.cleanCandidates.add(parsed.inner);
                        union(rawKey, innerKey);
                        applyAliasForKey(innerKey);
                    }
                } else {
                    st.cleanCandidates.add(rawName);
                }

                // 규칙 3: ListenBrainz 단독 artist_mbids 병합 (다중 MBID 협업곡 제외)
                if (Array.isArray(entry.mbids)) {
                    const validMbids = Array.from(new Set(
                        entry.mbids
                            .map(m => String(m || '').trim().toLowerCase())
                            .filter(Boolean)
                    ));
                    if (validMbids.length === 1) {
                        const mbid = validMbids[0];
                        if (mbidOwner.has(mbid)) {
                            union(rawKey, mbidOwner.get(mbid));
                        } else {
                            mbidOwner.set(mbid, rawKey);
                        }
                    }
                }
            };

            entries.forEach(e => ingestEntry(e, false));
            hints.forEach(h => ingestEntry(h, true));

            const groups = new Map();
            for (const [k, st] of keyStats.entries()) {
                const root = find(k);
                let g = groups.get(root);
                if (!g) {
                    g = {
                        count: 0,
                        canonicalAlias: null,
                        rawCounts: new Map(),
                        cleanCandidates: new Set(),
                    };
                    groups.set(root, g);
                }
                g.count += st.count;
                if (st.canonicalAlias && !g.canonicalAlias) {
                    g.canonicalAlias = st.canonicalAlias;
                }
                for (const [rn, rc] of st.rawCounts.entries()) {
                    g.rawCounts.set(rn, (g.rawCounts.get(rn) || 0) + rc);
                }
                for (const cc of st.cleanCandidates.values()) {
                    g.cleanCandidates.add(cc);
                }
            }

            const hasKr = (s) => /[가-힣]/.test(s);
            const results = [];
            for (const g of groups.values()) {
                if (g.count <= 0) continue;

                let displayName = g.canonicalAlias;
                if (!displayName) {
                    // 괄호 병기가 아닌 깔끔한 후보들 수집 (실제 카운트 우선 + 한글 우선)
                    const candidateCounts = new Map();
                    for (const cc of g.cleanCandidates.values()) {
                        if (!parseParenthesizedArtist(cc)) {
                            candidateCounts.set(cc, g.rawCounts.get(cc) || 0);
                        }
                    }
                    for (const [rn, rc] of g.rawCounts.entries()) {
                        if (!parseParenthesizedArtist(rn)) {
                            candidateCounts.set(rn, Math.max(candidateCounts.get(rn) || 0, rc));
                        }
                    }

                    const cleanList = Array.from(candidateCounts.entries());
                    const krClean = cleanList.filter(([n]) => hasKr(n));
                    if (krClean.length > 0) {
                        krClean.sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0], 'ko'));
                        displayName = krClean[0][0];
                    } else if (cleanList.length > 0) {
                        cleanList.sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0], 'ko'));
                        displayName = cleanList[0][0];
                    } else {
                        const rawList = Array.from(g.rawCounts.entries())
                            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
                        displayName = rawList.length > 0 ? rawList[0][0] : '알 수 없는 아티스트';
                    }
                }

                results.push({ name: displayName, count: g.count });
            }

            return results.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'));
        }


        function getGradientBySeed(seed) {
            const palettes = [
                ['#7c5cff', '#1ed760'],
                ['#0ea5e9', '#6366f1'],
                ['#ec4899', '#8b5cf6'],
                ['#10b981', '#06b6d4'],
                ['#f59e0b', '#ef4444'],
                ['#6366f1', '#14b8a6'],
            ];
            let hash = 0;
            const str = String(seed || 'music');
            for (let i = 0; i < str.length; i++) {
                hash = str.charCodeAt(i) + ((hash << 5) - hash);
            }
            return palettes[Math.abs(hash) % palettes.length];
        }

        let artistChannelCache = null;
        let artistChannelCacheLoading = null;

        async function loadArtistChannelCache() {
            if (artistChannelCache) return artistChannelCache;
            if (artistChannelCacheLoading) return artistChannelCacheLoading;
            artistChannelCacheLoading = fetch(`./artist-cache.json?t=${Date.now()}`)
                .then(r => (r.ok ? r.json() : {}))
                .then(data => {
                    artistChannelCache = (data && typeof data === 'object') ? data : {};
                    return artistChannelCache;
                })
                .catch(() => {
                    artistChannelCache = {};
                    return artistChannelCache;
                })
                .finally(() => {
                    artistChannelCacheLoading = null;
                });
            return artistChannelCacheLoading;
        }

        function findArtistChannelEntry(artistName) {
            const raw = String(artistName || '').trim();
            if (!raw || !artistChannelCache) return null;

            if (artistChannelCache[raw]) {
                return { artist: raw, browseId: artistChannelCache[raw] };
            }
            const low = raw.toLowerCase();
            const norm = normalizeMatchText(raw);
            let partialMatch = null;
            for (const [k, v] of Object.entries(artistChannelCache)) {
                if (!v) continue;
                const kLow = k.toLowerCase();
                if (kLow === low) return { artist: k, browseId: v };
                const kNorm = normalizeMatchText(k);
                if (norm && kNorm && kNorm === norm) return { artist: k, browseId: v };
                if (!partialMatch && norm.length >= 2 && kNorm && (kNorm.includes(norm) || norm.includes(kNorm))) {
                    partialMatch = { artist: k, browseId: v };
                }
            }
            return partialMatch;
        }

        function buildYouTubeMusicDirectURL(pathAndQuery) {
            const cleanPath = String(pathAndQuery || '').replace(/^\/+/, '');
            const webUrl = `https://music.youtube.com/${cleanPath}`;
            const pkg = (settings.ytmPackage || '').trim();
            const isAndroid = /Android/i.test(navigator.userAgent);
            if (pkg && isAndroid) {
                return `intent://music.youtube.com/${cleanPath}#Intent;scheme=https;package=${encodeURIComponent(pkg)};S.browser_fallback_url=${encodeURIComponent(webUrl)};end`;
            }
            return webUrl;
        }

        const videoIdCacheMap = new Map();
        let videoIdCacheLoaded = false;
        let videoIdCacheLoading = null;

        function makeVideoIdKey(artist, track) {
            const a = normalizeMatchText(artist);
            const t = normalizeMatchText(track);
            if (!a || !t) return '';
            return `${a}|||${t}`;
        }

        function registerVideoId(artist, track, videoId) {
            const vid = String(videoId || '').trim();
            if (!vid) return;
            const key = makeVideoIdKey(artist, track);
            if (key && !videoIdCacheMap.has(key)) {
                videoIdCacheMap.set(key, vid);
            }
        }

        function indexChartStatsVideoIds(data) {
            if (!data || !data.countries || typeof data.countries !== 'object') return;
            Object.values(data.countries).forEach(cData => {
                if (!cData || typeof cData !== 'object') return;
                const lists = [];
                if (cData.daily) {
                    if (Array.isArray(cData.daily.rankings)) lists.push(cData.daily.rankings);
                    if (Array.isArray(cData.daily.entered)) lists.push(cData.daily.entered);
                    if (Array.isArray(cData.daily.exited)) lists.push(cData.daily.exited);
                }
                if (cData.periods && typeof cData.periods === 'object') {
                    Object.values(cData.periods).forEach(p => {
                        if (p && Array.isArray(p.tracks)) lists.push(p.tracks);
                    });
                }
                if (cData.byYear && typeof cData.byYear === 'object') {
                    Object.values(cData.byYear).forEach(y => {
                        if (y && Array.isArray(y.tracks)) lists.push(y.tracks);
                    });
                }
                if (cData.byMonth && typeof cData.byMonth === 'object') {
                    Object.values(cData.byMonth).forEach(m => {
                        if (m && Array.isArray(m.tracks)) lists.push(m.tracks);
                    });
                }
                lists.forEach(arr => {
                    arr.forEach(it => {
                        if (it && it.videoId) registerVideoId(it.artist, it.track, it.videoId);
                    });
                });
            });
        }

        function indexTrackCacheData(data) {
            if (!data) return;
            if (Array.isArray(data)) {
                data.forEach(it => {
                    if (it && it.videoId) registerVideoId(it.artist, it.track, it.videoId);
                });
            } else if (typeof data === 'object') {
                Object.entries(data).forEach(([k, v]) => {
                    const vid = typeof v === 'string' ? v.trim() : (v && v.videoId ? String(v.videoId).trim() : '');
                    if (!vid) return;
                    if (k.includes('|||')) {
                        const [a, t] = k.split('|||');
                        registerVideoId(a, t, vid);
                    }
                });
            }
        }

        function findCachedVideoId(artist, track) {
            const key = makeVideoIdKey(artist, track);
            if (!key) return null;
            return videoIdCacheMap.get(key) || null;
        }

        async function loadGlobalVideoIdCache(force = false) {
            if (!force && videoIdCacheLoaded) return videoIdCacheMap;
            if (videoIdCacheLoading) return videoIdCacheLoading;
            const ts = Date.now();
            videoIdCacheLoading = Promise.all([
                fetch(`./chart-stats.json?t=${ts}`)
                    .then(r => (r.ok ? r.json() : null))
                    .then(d => { if (d) indexChartStatsVideoIds(d); })
                    .catch(() => {}),
                fetch(`./ytm-cache.json?t=${ts}`)
                    .then(r => (r.ok ? r.json() : null))
                    .then(d => { if (d) indexTrackCacheData(d); })
                    .catch(() => {})
            ]).then(() => {
                videoIdCacheLoaded = true;
                return videoIdCacheMap;
            }).finally(() => {
                videoIdCacheLoading = null;
            });
            return videoIdCacheLoading;
        }

        loadGlobalVideoIdCache();

        function getYouTubeMusicSearchURL(artist, track) {
            if (artist && track) {
                const cachedVid = findCachedVideoId(artist, track);
                if (cachedVid) {
                    return buildYouTubeMusicDirectURL(`watch?v=${encodeURIComponent(cachedVid)}`);
                }
            }
            const q = track ? `${artist || ''} ${track}`.trim() : String(artist || '').trim();
            const encoded = encodeURIComponent(q);
            return buildYouTubeMusicDirectURL(`search?q=${encoded}`);
        }

        function getYouTubeMusicArtistURL(artistName) {
            const hit = findArtistChannelEntry(artistName);
            if (hit && hit.browseId) {
                return {
                    url: buildYouTubeMusicDirectURL(`channel/${encodeURIComponent(hit.browseId)}`),
                    isDirect: true,
                    matchedArtist: hit.artist,
                };
            }
            return {
                url: getYouTubeMusicSearchURL(artistName, ''),
                isDirect: false,
                matchedArtist: String(artistName || '').trim(),
            };
        }

        function makeBookmarkKey(artist, track) {
            return `${String(artist || '').toLowerCase().trim()}|||${String(track || '').toLowerCase().trim()}`;
        }

        function isBookmarked(artist, track) {
            const k = makeBookmarkKey(artist, track);
            return bookmarks.some(b => makeBookmarkKey(b.artist, b.track) === k);
        }

        function toggleBookmark(item) {
            const k = makeBookmarkKey(item.artist, item.track);
            const idx = bookmarks.findIndex(b => makeBookmarkKey(b.artist, b.track) === k);
            if (idx >= 0) {
                bookmarks.splice(idx, 1);
                showToast('찜 목록에서 제거했습니다.', 'info');
            } else {
                bookmarks.unshift({
                    track: item.track,
                    artist: item.artist,
                    genre: item.genre || '',
                    artworkUrl: item.artworkUrl || null,
                    savedAt: Date.now(),
                });
                showToast(`⭐ '${item.track}'을(를) 찜 목록에 저장했습니다!`, 'success');
            }
            safeStorage.set('lbkr_bookmarks_v1', bookmarks);
            updateBookmarkPill();
            if (state.activeTab === 'discover') {
                if (state.discoverSub === 'recs') renderDiscoverRecs();
                else if (state.discoverSub === 'radar') renderRadar();
                else if (state.discoverSub === 'bookmarks') renderBookmarks();
                else if (state.discoverSub === 'archive') renderChartArchive();
                else renderTopChart(state.discoverSub);
            } else if (state.activeTab === 'rankings') {
                renderMelonYearlyExplorer();
            }
        }

        function updateBookmarkPill() {
            const pill = document.getElementById('bookmark-count-pill');
            if (pill) pill.textContent = bookmarks.length;
        }

        function buildBookmarkBtnHTML(item) {
            const saved = isBookmarked(item.artist, item.track);
            const payload = escapeHTML(JSON.stringify({
                track: item.track,
                artist: item.artist,
                genre: item.genre || '',
                artworkUrl: item.artworkUrl || null
            }));
            return `
                <button type="button" data-bm='${payload}' title="${saved ? '찜 해제' : '나중에 들을 곡 저장'}"
                    class="bm-toggle-btn w-8 h-8 rounded-xl border flex items-center justify-center text-sm shrink-0 transition active:scale-90 ${saved ? 'bg-amber-500/20 border-amber-400/50 text-amber-300' : 'bg-white/5 border-white/10 text-slate-400 hover:text-amber-300 hover:border-amber-400/40'}">
                    ${saved ? '⭐' : '☆'}
                </button>
            `;
        }

        const artLookupQueue = new Map();

        function makeArtKey(artist, track) {
            return `${String(artist || '').toLowerCase().trim()}|||${String(track || '').toLowerCase().trim()}`;
        }

        function getCachedArtwork(artist, track, caaReleaseMbid, caaId, directUrl) {
            if (directUrl) return directUrl;
            if (caaReleaseMbid && caaId) {
                return `https://coverartarchive.org/release/${caaReleaseMbid}/${caaId}-250.jpg`;
            }
            const key = makeArtKey(artist, track);
            if (artworkCache[key] && artworkCache[key] !== 'NONE') {
                return artworkCache[key];
            }
            return null;
        }

        async function resolveArtworkAsync(artist, track, caaReleaseMbid, caaId) {
            const key = makeArtKey(artist, track);
            const hasCaa = Boolean(caaReleaseMbid && caaId);
            const hasGenre = Boolean(genreCache[key]);

            if (hasCaa && hasGenre) {
                return `https://coverartarchive.org/release/${caaReleaseMbid}/${caaId}-250.jpg`;
            }
            if (!settings.fetchArtwork) {
                return hasCaa ? `https://coverartarchive.org/release/${caaReleaseMbid}/${caaId}-250.jpg` : null;
            }
            if ((key in artworkCache) && hasGenre) {
                return artworkCache[key] === 'NONE' ? null : artworkCache[key];
            }
            if (artLookupQueue.has(key)) return artLookupQueue.get(key);

            const promise = (async () => {
                try {
                    const cleanArtist = String(artist || '').replace(/\(.*?\)|\[.*?\]/g, '').trim();
                    const cleanTrack = String(track || '').replace(/\(.*?\)|\[.*?\]/g, '').trim();
                    const term = `${cleanArtist || artist || ''} ${cleanTrack || track || ''}`.trim();
                    if (!term) return null;

                    const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&country=US&limit=1`);
                    if (!res.ok) return null;
                    const json = await res.json();
                    if (json.results && json.results.length > 0) {
                        const first = json.results[0];
                        if (first.primaryGenreName) {
                            genreCache[key] = first.primaryGenreName;
                            safeStorage.set('lbkr_genre_cache_v1', genreCache);
                        }
                        if (first.artworkUrl100) {
                            const hdUrl = first.artworkUrl100.replace('100x100bb', '300x300bb');
                            artworkCache[key] = hdUrl;
                            safeStorage.set('lbkr_art_cache_v1', artworkCache);
                            return hasCaa ? `https://coverartarchive.org/release/${caaReleaseMbid}/${caaId}-250.jpg` : hdUrl;
                        }
                    }
                    if (!(key in artworkCache)) {
                        artworkCache[key] = 'NONE';
                        safeStorage.set('lbkr_art_cache_v1', artworkCache);
                    }
                    return hasCaa ? `https://coverartarchive.org/release/${caaReleaseMbid}/${caaId}-250.jpg` : null;
                } catch {
                    return hasCaa ? `https://coverartarchive.org/release/${caaReleaseMbid}/${caaId}-250.jpg` : null;
                } finally {
                    artLookupQueue.delete(key);
                }
            })();

            artLookupQueue.set(key, promise);
            return promise;
        }

        async function hydrateVisibleArtworks(items) {
            if (!settings.fetchArtwork || !items || items.length === 0) return;

            const unique = [];
            const seen = new Set();
            for (const it of items) {
                const k = makeArtKey(it.artist, it.track);
                const needsArt = !(k in artworkCache) && !(it.caaReleaseMbid && it.caaId) && !it.artworkUrl;
                const needsGenre = !(k in genreCache);
                if (!seen.has(k) && (needsArt || needsGenre)) {
                    seen.add(k);
                    unique.push(it);
                }
                if (unique.length >= 15) break;
            }

            let updatedAny = false;
            for (const it of unique) {
                const url = await resolveArtworkAsync(it.artist, it.track, it.caaReleaseMbid, it.caaId);
                if (url) {
                    updatedAny = true;
                    const k = makeArtKey(it.artist, it.track);
                    document.querySelectorAll(`img[data-art-key="${CSS.escape(k)}"]`).forEach(img => {
                        img.src = url;
                        img.classList.remove('hidden');
                        if (img.previousElementSibling) img.previousElementSibling.classList.add('hidden');
                    });
                }
                await new Promise(r => setTimeout(r, 140));
            }

            if (updatedAny && state.computed) {
                if (state.activeTab === 'studio') renderCollageCanvas(state.computed);
                if (state.activeTab === 'rankings') {
                    state.computed = buildLiveAnalytics(state.period);
                    renderGenreChart(state.computed);
                }
            }
        }

        async function fetchOfficialStatsForPeriod(username, period) {
            if (!username) return;
            const base = `https://api.listenbrainz.org/1/stats/user/${encodeURIComponent(username)}`;

            const safeFetchJson = async (url) => {
                try {
                    const res = await fetch(url);
                    if (res.status === 200) return await res.json();
                    return null;
                } catch { return null; }
            };

            const [artistsJson, recordingsJson, releasesJson] = await Promise.all([
                safeFetchJson(`${base}/artists?range=${period}&count=100`),
                safeFetchJson(`${base}/recordings?range=${period}&count=50`),
                safeFetchJson(`${base}/releases?range=${period}&count=9`),
            ]);

            const artists = (artistsJson && artistsJson.payload && artistsJson.payload.artists) || null;
            const recordings = (recordingsJson && recordingsJson.payload && recordingsJson.payload.recordings) || null;
            const releases = (releasesJson && releasesJson.payload && releasesJson.payload.releases) || null;

            const lastUpdated = (artistsJson && artistsJson.payload && artistsJson.payload.last_updated)
                || (recordingsJson && recordingsJson.payload && recordingsJson.payload.last_updated)
                || 0;

            state.liveData.officialStats[period] = {
                artists,
                recordings,
                releases,
                lastUpdated,
                totalArtistCount: (artistsJson && artistsJson.payload && artistsJson.payload.total_artist_count) || 0,
                hasOfficial: Boolean((artists && artists.length) || (recordings && recordings.length))
            };
        }

        function getPeriodCutoffSec(period) {
            const now = new Date();
            if (period === 'this_week') {
                const startOfWeek = new Date(now);
                const day = (now.getDay() + 6) % 7;
                startOfWeek.setDate(now.getDate() - day);
                startOfWeek.setHours(0, 0, 0, 0);
                return Math.floor(startOfWeek.getTime() / 1000);
            }
            if (period === 'this_month') {
                return Math.floor(new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000);
            }
            if (period === 'this_year') {
                return Math.floor(new Date(now.getFullYear(), 0, 1).getTime() / 1000);
            }
            return 0; // all_time
        }

        async function fetchPeriodLogsOnce(username, period, { silent = false } = {}) {
            if (!username) return;
            const cutoffSec = getPeriodCutoffSec(period);
            const maxPages = period === 'this_week' ? 10 : (period === 'this_month' ? 25 : 40);
            const base = `https://api.listenbrainz.org/1/user/${encodeURIComponent(username)}`;

            const existingKeys = new Set(
                (state.liveData.listens || []).map(l => `${l.listened_at}_${l.recording_msid || ''}`)
            );
            let oldestTs = state.liveData.oldestTs;
            let hasMore = state.liveData.hasMore;

            // 이미 해당 기간 시작 시점(cutoffSec)까지 모두 불러와져 있으면 추가 요청 생략
            if (cutoffSec > 0 && oldestTs && oldestTs <= cutoffSec) return;
            if (!hasMore && state.liveData.listens.length > 0) return;

            const label = PERIOD_LABELS[period] || period;
            if (!silent) showToast(`⏳ ${label} 재생 기록을 한 번에 불러오는 중...`, 'info');

            let addedTotal = 0;
            for (let page = 0; page < maxPages; page++) {
                if (cutoffSec > 0 && oldestTs && oldestTs <= cutoffSec) break;
                const url = oldestTs
                    ? `${base}/listens?count=100&max_ts=${oldestTs}`
                    : `${base}/listens?count=100`;
                try {
                    const res = await fetch(url);
                    if (!res.ok) break;
                    const json = await res.json();
                    const batch = (json.payload && json.payload.listens) || [];
                    if (batch.length === 0) {
                        hasMore = false;
                        break;
                    }
                    const fresh = batch.filter(l => !existingKeys.has(`${l.listened_at}_${l.recording_msid || ''}`));
                    fresh.forEach(l => existingKeys.add(`${l.listened_at}_${l.recording_msid || ''}`));
                    state.liveData.listens = (state.liveData.listens || []).concat(fresh);
                    addedTotal += fresh.length;
                    oldestTs = batch[batch.length - 1].listened_at;
                    state.liveData.oldestTs = oldestTs;
                    if (batch.length < 100) {
                        hasMore = false;
                        break;
                    }
                } catch {
                    break;
                }
            }
            state.liveData.hasMore = hasMore;
            if (!silent && addedTotal > 0) {
                showToast(`✅ ${label} 기록 ${addedTotal.toLocaleString()}곡 추가 로드 완료! (총 ${state.liveData.listens.length.toLocaleString()}곡)`, 'success');
            }
        }

        async function syncLiveListenBrainz({ silent = false, loadMore = false } = {}) {
            const user = getActiveUsername();
            applyUserAccessTier();
            if (!user) {
                renderAll();
                return;
            }
            if (state.isSyncing) return;
            state.isSyncing = true;

            const syncIcon = document.getElementById('sync-icon');
            syncIcon.classList.add('animate-spin');

            const base = `https://api.listenbrainz.org/1/user/${encodeURIComponent(user)}`;

            try {
                if (loadMore) {
                    if (!state.liveData.oldestTs) {
                        showToast('더 불러올 이전 기록이 없습니다.', 'info');
                        return;
                    }
                    const res = await fetch(`${base}/listens?count=100&max_ts=${state.liveData.oldestTs}`);
                    if (!res.ok) throw new Error(`기록 추가 로드 실패 (${res.status})`);
                    const json = await res.json();
                    const newBatch = (json.payload && json.payload.listens) || [];

                    if (newBatch.length === 0) {
                        state.liveData.hasMore = false;
                        showToast('모든 재생 기록을 다 불러왔습니다!', 'info');
                    } else {
                        const existingKeys = new Set(state.liveData.listens.map(l => `${l.listened_at}_${l.recording_msid || ''}`));
                        const filteredNew = newBatch.filter(l => !existingKeys.has(`${l.listened_at}_${l.recording_msid || ''}`));
                        state.liveData.listens = state.liveData.listens.concat(filteredNew);
                        state.liveData.oldestTs = newBatch[newBatch.length - 1].listened_at;
                        if (newBatch.length < 100) state.liveData.hasMore = false;
                        showToast(`이전 기록 ${filteredNew.length}곡을 추가로 불러왔습니다.`, 'success');
                    }
                } else {
                    const [npRes, listensRes, countRes] = await Promise.all([
                        fetch(`${base}/playing-now`),
                        fetch(`${base}/listens?count=100`),
                        fetch(`${base}/listen-count`),
                        fetchOfficialStatsForPeriod(user, state.period),
                    ]);

                    if (listensRes.status === 404 || countRes.status === 404) {
                        throw new Error(`'${user}' 계정을 찾을 수 없습니다. 설정에서 대소문자를 확인해 주세요.`);
                    }
                    if (!listensRes.ok) {
                        throw new Error(`ListenBrainz 서버 응답 오류 (${listensRes.status})`);
                    }

                    const npJson = npRes.ok ? await npRes.json() : { payload: { listens: [] } };
                    const listensJson = await listensRes.json();
                    const countJson = countRes.ok ? await countRes.json() : { payload: { count: 0 } };

                    const freshListens = (listensJson.payload && listensJson.payload.listens) || [];
                    state.liveData.nowPlaying = (npJson.payload && npJson.payload.listens && npJson.payload.listens[0]) || null;

                    if (state.liveData.listens.length > 100 && freshListens.length > 0) {
                        const freshMap = new Map(freshListens.map(l => [`${l.listened_at}_${l.recording_msid || ''}`, l]));
                        state.liveData.listens.forEach(l => {
                            const k = `${l.listened_at}_${l.recording_msid || ''}`;
                            if (!freshMap.has(k)) freshMap.set(k, l);
                        });
                        state.liveData.listens = Array.from(freshMap.values()).sort((a, b) => (b.listened_at || 0) - (a.listened_at || 0));
                    } else {
                        state.liveData.listens = freshListens;
                    }

                    state.liveData.allTimeCount = (countJson.payload && countJson.payload.count) || state.liveData.listens.length;
                    state.liveData.oldestTs = state.liveData.listens.length > 0
                        ? state.liveData.listens[state.liveData.listens.length - 1].listened_at
                        : null;
                    state.liveData.hasMore = state.liveData.listens.length < state.liveData.allTimeCount && freshListens.length >= 100;
                    state.liveData.fetchedAt = new Date();
                    await fetchPeriodLogsOnce(user, state.period, { silent });
                }

                renderAll();
                if (!silent && !loadMore) {
                    showToast(`@${user} 실시간 동기화 완료!`, 'success');
                }
            } catch (err) {
                console.error('ListenBrainz 동기화 오류:', err);
                if (!silent) {
                    showToast(err.message || 'ListenBrainz 연결에 실패했습니다.', 'error');
                }
                renderAll();
            } finally {
                state.isSyncing = false;
                syncIcon.classList.remove('animate-spin');
            }
        }
