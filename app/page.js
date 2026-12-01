'use client';

import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { showUndoToast } from './components/ui/undo-toast';
import { extractSubgroupNumber, extractSubgroupKey, formatRooms } from './utils/subgroups';
import { useTheme } from './utils/useTheme';
import { createVirtualKeyboardState, isTextEditableTarget } from './utils/virtualKeyboardState';
import {
  hasLocalCustomData,
  areConfigsEquivalent,
  areCustomEventsEquivalent,
  areCustomCategoriesEquivalent,
  areLessonOverridesEquivalent,
  mergeConfigs,
  mergeCustomEvents,
  mergeCustomCategories,
  mergeLessonOverrides,
} from './utils/syncUtils';
import {
  LESSON_OVERRIDES_STORAGE_KEY,
  getStoredLessonOverrides,
  saveStoredLessonOverrides,
  applyLessonOverrides,
  setLessonOverride,
  resolveDrift,
  swapLessons,
  formatTime,
  reconcileLessonOverrides,
  areLessonsIdentical,
} from './utils/lessonOverrides';
import { toast } from 'sonner';
import {
  captureLessonOverrideRemoval,
  captureLessonUnswap,
  restoreLessonOverrideEntries,
  captureCustomEventRemoval,
  restoreCustomEventSnapshot,
  captureGroupRemoval,
  restoreGroupSnapshot,
  captureConfigRemoval,
  restoreConfigSnapshot,
  captureCustomColorsReset,
  restoreCustomColorsSnapshot,
} from './utils/undoHelpers';
import {
  getResolvedTargetDate,
  getAcademicYearBounds,
  toDateNumber,
  getDynamicWeekDates,
  getWeekMonday,
  getNextDayContextual,
  getPrevDayContextual,
} from './utils/dayLogic';
import { resolveSubjectColors, swapSubjectColor, getSubjectColorStyle } from './utils/colorLogic';
import { Settings as SettingsIcon, Calendar as CalendarIcon, User as UserIcon, CalendarSearch, Plus, ArrowUpDown, X, Layers } from 'lucide-react';
import posthog from 'posthog-js';
import {
  getStoredCustomEvents,
  saveStoredCustomEvents,
  getStoredCustomCategories,
  saveStoredCustomCategories,
  expandCustomEventsForDates,
  saveCustomEventInstance,
  suggestEventColor,
} from './utils/customEvents';

import LessonModal from './components/LessonModal';
import EditLessonModal from './components/EditLessonModal';
import SwapLessonModal from './components/SwapLessonModal';
import CustomEventModal from './components/CustomEventModal';
import CustomEventDetailModal from './components/CustomEventDetailModal';
import GroupSearch from './components/GroupSearch';
import WeekHeader from './components/WeekHeader';
import SettingsView from './components/SettingsView';
import ProfileView from './components/ProfileView';
import WelcomeView from './components/WelcomeView';
import WidgetsLaunchBanner from './components/WidgetsLaunchBanner';

const WeekCalendar = dynamic(() => import('./components/WeekCalendar'), { ssr: false });
const LAST_TIMETABLE_CACHE_KEY = 'ehuntis_timetable_last_v3';

// ─── Date helpers ─────────────────────────────────────────────────────────────

function isSameDay(a, b) {
  if (!a || !b) return false;
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}


function readStoredJson(key, fallback) {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function getInitialSemesterTimetable(cfgs, activeId) {
  if (typeof window === 'undefined') return [];
  try {
    const list = Array.isArray(cfgs) && cfgs.length > 0 ? cfgs : getInitialConfigs();
    const id = activeId || getInitialActiveConfigId(list);
    const activeCfg = list.find(c => c.id === id) || list[0];
    if (activeCfg) {
      const activeGroups = (activeCfg.selectedGroups || []).filter(
        g => !(activeCfg.disabledGroupIds || []).includes(String(g.uniqueId || g.id))
      );
      if (activeGroups.length > 0) {
        const today = new Date();
        const month = today.getMonth();
        const year = today.getFullYear();
        const startYear = month >= 7 ? year : year - 1;
        const startDate = new Date(startYear, 8, 1);
        const ids = activeGroups.flatMap(g => Array.isArray(g.id) ? g.id : [g.id]).sort().join(',');
        const cacheKey = `ehuntis_timetable_cache_v3_${ids}_${startDate.getFullYear()}_${startDate.getMonth()}`;
        const cached = readStoredJson(cacheKey, null);
        if (Array.isArray(cached?.data)) {
          return cached.data;
        }
      }
    }
  } catch (_) {}
  const parsedLast = readStoredJson(LAST_TIMETABLE_CACHE_KEY, null);
  return Array.isArray(parsedLast?.data) ? parsedLast.data : [];
}

function parseDegreeAndLanguage(rawLongName, rawName) {
  let text = (rawLongName || rawName || '').trim();
  text = text.replace(/^[0-9A-Z]+-[0-9A-Z]+\s+/i, '').trim();

  const langRegex = /\s*\(?(Castellano|Euskera|Ingl[ée]s|Alem[aá]n|Franc[eé]s|Italiano|Ruso|[AÁ]rabe|Catal[aá]n|Gallego|Castellan|Castella|Ing)\)?\.?$/i;
  const match = text.match(langRegex);
  let language = 'Castellano';
  let degree = text;
  if (match) {
    const rawLang = match[1].toLowerCase().replace(/[()]/g, '');
    if (rawLang.startsWith('eusk')) language = 'Euskera';
    else if (rawLang.startsWith('ing')) language = 'Inglés';
    else if (rawLang.startsWith('cast')) language = 'Castellano';
    else if (rawLang.startsWith('alem')) language = 'Alemán';
    else if (rawLang.startsWith('franc')) language = 'Francés';
    else if (rawLang.startsWith('ital')) language = 'Italiano';
    else if (rawLang.startsWith('rus')) language = 'Ruso';
    else if (rawLang.startsWith('arab') || rawLang.startsWith('árab')) language = 'Árabe';
    else if (rawLang.startsWith('catal')) language = 'Catalán';
    else if (rawLang.startsWith('galleg')) language = 'Gallego';
    else language = match[1];

    degree = text.substring(0, match.index).trim();
  }
  return { degree, language };
}

// ─── Main App ─────────────────────────────────────────────────────────────────

const CONFIGS_STORAGE_KEY = 'ehuntis_configs_v3';
const ACTIVE_CONFIG_ID_STORAGE_KEY = 'ehuntis_active_config_id_v3';
const USERNAME_STORAGE_KEY = 'ehuntis_username_v1';

function createDefaultConfig(id = `cfg_${Date.now()}`, name = 'Configuración 1') {
  return {
    id,
    name,
    selectedGroups: [],
    disabledGroupIds: [],
    disabledSubjectsByGroup: {},
    disabledSubgroupsBySubject: {},
    showDimmedSubgroups: false,
    customColors: {},
  };
}

function getInitialConfigs() {
  const saved = readStoredJson(CONFIGS_STORAGE_KEY, null);
  if (Array.isArray(saved) && saved.length > 0) {
    return saved;
  }

  // Legacy migration from v2
  const legacyGroups = readStoredJson('ehuntis_groups_v2', null);
  const legacyDisabledSubjects = readStoredJson('ehuntis_disabled_v2', {});
  const legacyDisabledGroups = readStoredJson('ehuntis_disabled_groups_v2', []);

  if (Array.isArray(legacyGroups) && legacyGroups.length > 0) {
    const migrated = {
      id: `cfg_${Date.now()}`,
      name: 'Configuración 1',
      selectedGroups: legacyGroups,
      disabledGroupIds: legacyDisabledGroups || [],
      disabledSubjectsByGroup: legacyDisabledSubjects || {},
      disabledSubgroupsBySubject: {},
      showDimmedSubgroups: false,
    };
    return [migrated];
  }

  return [createDefaultConfig()];
}

function getInitialActiveConfigId(configs) {
  if (typeof window === 'undefined') return configs[0]?.id || '';
  try {
    const savedId = localStorage.getItem(ACTIVE_CONFIG_ID_STORAGE_KEY);
    if (savedId && configs.some(c => c.id === savedId)) {
      return savedId;
    }
  } catch (_) {}
  return configs[0]?.id || '';
}

function getInitialActiveTab() {
  if (typeof window === 'undefined') return 'horarios';
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('feedback')) return 'info';
    const tabParam = params.get('tab')?.toLowerCase();
    if (tabParam === 'info' || tabParam === 'ajustes' || tabParam === 'horarios') {
      return tabParam;
    }
  } catch (_) {}
  return 'horarios';
}

function getInitialProfileAuthPanel() {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const authParam = params.get('auth')?.toLowerCase();
    if (authParam === 'login' || authParam === 'register') {
      return authParam;
    }
  } catch (_) {}
  return null;
}

function getInitialFeedbackState() {
  if (typeof window === 'undefined') {
    return { open: false, source: 'info_tab', os: null };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const feedback = params.get('feedback');
    const os = params.get('os')?.toLowerCase();
    if (feedback) {
      const source = feedback === 'widgets' ? 'widgets_faq' : 'info_tab';
      const validOs = os === 'android' || os === 'ios' ? os : null;
      return { open: true, source, os: validOs };
    }
  } catch (_) {}
  return { open: false, source: 'info_tab', os: null };
}

function TabUrlSync({ onTabChange, onAuthPanelChange, onFeedbackTrigger }) {
  const searchParams = useSearchParams();

  useEffect(() => {
    const feedback = searchParams.get('feedback');
    const os = searchParams.get('os')?.toLowerCase();
    if (feedback) {
      onTabChange('info');
      onFeedbackTrigger?.({
        open: true,
        source: feedback === 'widgets' ? 'widgets_faq' : 'info_tab',
        os: os === 'android' || os === 'ios' ? os : null,
      });

      try {
        const currentUrl = new URL(window.location.href);
        currentUrl.searchParams.delete('feedback');
        currentUrl.searchParams.delete('os');
        const nextQuery = currentUrl.searchParams.toString();
        window.history.replaceState({}, '', currentUrl.pathname + (nextQuery ? `?${nextQuery}` : ''));
      } catch (_) {}
    } else {
      const tab = searchParams.get('tab')?.toLowerCase();
      if (tab === 'info' || tab === 'ajustes' || tab === 'horarios') {
        onTabChange(tab);
      }
    }

    const auth = searchParams.get('auth')?.toLowerCase();
    if (auth === 'login' || auth === 'register') {
      onAuthPanelChange(auth);
    }
  }, [searchParams, onTabChange, onAuthPanelChange, onFeedbackTrigger]);

  return null;
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function Home() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const [activeTab, setActiveTab] = useState(getInitialActiveTab);
  const [profileInitialAuthPanel, setProfileInitialAuthPanel] = useState(getInitialProfileAuthPanel);
  const [feedbackModalState, setFeedbackModalState] = useState(getInitialFeedbackState);
  const [allClasses, setAllClasses] = useState([]);

  // Limpiar parámetros de feedback / os de la URL si se cargó en frío
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('feedback')) {
        params.delete('feedback');
        params.delete('os');
        const nextQuery = params.toString();
        window.history.replaceState({}, '', window.location.pathname + (nextQuery ? `?${nextQuery}` : ''));
      }
    } catch (_) {}
  }, []);

  // Configurations (profiles) state
  const [configs, setConfigs] = useState(() => getInitialConfigs());
  const [activeConfigId, setActiveConfigId] = useState(() => getInitialActiveConfigId(configs));

  const activeConfig = useMemo(() => {
    return configs.find(c => c.id === activeConfigId) || configs[0] || createDefaultConfig();
  }, [configs, activeConfigId]);

  const selectedGroups = activeConfig.selectedGroups || [];
  const disabledGroupIds = activeConfig.disabledGroupIds || [];
  const disabledSubjectsByGroup = activeConfig.disabledSubjectsByGroup || {};
  const disabledSubgroupsBySubject = activeConfig.disabledSubgroupsBySubject || {};

  const activeGroupNames = useMemo(() => {
    const groups = activeConfig.selectedGroups || [];
    const disabled = activeConfig.disabledGroupIds || [];
    return groups
      .filter(g => !disabled.includes(String(g.uniqueId || g.id)))
      .map(g => g.name || g.code || String(g.id || ''))
      .filter(Boolean);
  }, [activeConfig.selectedGroups, activeConfig.disabledGroupIds]);

  const [semesterTimetable, setSemesterTimetable] = useState(() => getInitialSemesterTimetable(configs, activeConfigId));
  const [loadingTimetable, setLoadingTimetable] = useState(false);
  const [lastTimetableUpdate, setLastTimetableUpdate] = useState(() => {
    const parsedLast = readStoredJson(LAST_TIMETABLE_CACHE_KEY, null);
    return typeof parsedLast?.timestamp === 'number' ? parsedLast.timestamp : null;
  });
  const [initDone] = useState(true);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  // ── Cloud sync state ────────────────────────────────────────────────────────
  const [username, setUsername] = useState(() => {
    if (typeof window === 'undefined') return '';
    try { return localStorage.getItem(USERNAME_STORAGE_KEY) || ''; } catch (_) { return ''; }
  });
  const [syncStatus, setSyncStatus] = useState('idle'); // 'idle'|'syncing'|'synced'|'error'
  const [syncError, setSyncError] = useState(null);
  const syncDebounceRef = useRef(null);
  const isUserDirtyRef = useRef(false);

  const [currentMonday, setCurrentMonday] = useState(() => {
    const cachedTimetable = getInitialSemesterTimetable();
    const target = getResolvedTargetDate(new Date(), cachedTimetable);
    return getWeekMonday(target);
  });
  const forceNextFetchRef = useRef(false);
  const manualRefreshRef = useRef(false);
  const [selectedDay, setSelectedDay] = useState(null);
  const [isDayView, setIsDayView] = useState(false);

  const [activeLesson, setActiveLesson] = useState(null);
  const [editingLesson, setEditingLesson] = useState(null);
  const [calendarSwapOrigin, setCalendarSwapOrigin] = useState(null);
  const [calendarSwapTarget, setCalendarSwapTarget] = useState(null);
  const [lessonOverrides, setLessonOverrides] = useState(() => {
    if (typeof window === 'undefined') return {};
    return getStoredLessonOverrides();
  });
  const [showGroupSearch, setShowGroupSearch] = useState(false);
  const [customEvents, setCustomEvents] = useState(() => {
    if (typeof window === 'undefined') return [];
    return getStoredCustomEvents();
  });
  const [hadScheduleOnMount] = useState(() => {
    const initialActive = configs.find(c => c.id === activeConfigId) || configs[0];
    const initialGroups = initialActive?.selectedGroups || [];
    const initialDisabled = initialActive?.disabledGroupIds || [];
    const hasInitialActiveGroup = initialGroups.some(
      g => !initialDisabled.includes(String(g.uniqueId || g.id))
    );
    return hasInitialActiveGroup || customEvents.length > 0;
  });
  const [selectedCustomEvent, setSelectedCustomEvent] = useState(null);
  const [editingCustomEvent, setEditingCustomEvent] = useState(null);
  const [showNewEventModal, setShowNewEventModal] = useState(false);

  const [newEventData, setNewEventData] = useState(null);
  const canSwipePrev = true;
  const canSwipeNext = true;


  const groupKey = (g) => String(g.uniqueId || g.id);
  const activeGroups = useMemo(
    () => selectedGroups.filter(g => !disabledGroupIds.includes(groupKey(g))),
    [selectedGroups, disabledGroupIds]
  );

  // ── Telemetry: Report active groups to PostHog ───────────────────────────
  const reportedGroupsRef = useRef('');

  useEffect(() => {
    if (typeof window === 'undefined' || !activeGroups || activeGroups.length === 0) return;
    const currentSignature = activeGroups.map(g => g.name).sort().join(',');
    if (reportedGroupsRef.current === currentSignature) return;
    reportedGroupsRef.current = currentSignature;

    try {
      const isPwa = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
      const plataforma = isPwa ? '📱 App Móvil (PWA)' : '🌐 Navegador Web';
      const degreeNames = [];
      const groupCodes = [];

      activeGroups.forEach(g => {
        const { degree, language } = parseDegreeAndLanguage(g.longName, g.name);
        const groupCode = g.name;
        degreeNames.push(degree);
        groupCodes.push(groupCode);

        posthog.capture('student_group_active', {
          degree,
          language,
          group: groupCode,
          degree_and_group: `${degree} - ${groupCode}`,
          degree_language_group: `${degree} [${language}] (${groupCode})`,
          raw_degree: g.longName || g.name,
          is_pwa: isPwa,
          plataforma: plataforma,
          action: 'viewed',
        });
      });

      if (posthog && typeof posthog.setPersonProperties === 'function') {
        posthog.setPersonProperties({
          carrera_principal: degreeNames[0] || 'Desconocida',
          carreras: degreeNames,
          grupos: groupCodes,
          plataforma: plataforma,
        });
      }
    } catch (_) {}
  }, [activeGroups]);

  // ── Visibility sync for background/foreground switching ────────────────────
  useEffect(() => {
    if (typeof window === 'undefined') return;

    try {
      sessionStorage.removeItem('ehuntis_ph_reported_groups');
      sessionStorage.removeItem('ehuntis_reloaded_version');
    } catch (_) {}

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        reportedGroupsRef.current = '';
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleVisibility);
    };
  }, []);

  // ── Persistence ────────────────────────────────────────────────────────────
  useEffect(() => {
    fetch('/api/classes')
      .then(r => r.json())
      .then(d => { if (!d.error) setAllClasses(d); })
      .catch(console.error);
  }, []);

  useEffect(() => {
    if (initDone && typeof window !== 'undefined') {
      try {
        localStorage.setItem(CONFIGS_STORAGE_KEY, JSON.stringify(configs));
        localStorage.setItem(ACTIVE_CONFIG_ID_STORAGE_KEY, activeConfig.id);
      } catch (_) {}
    }
  }, [configs, activeConfig.id, initDone]);

  useEffect(() => {
    if (initDone && typeof window !== 'undefined') {
      saveStoredCustomEvents(customEvents);
    }
  }, [customEvents, initDone]);

  useEffect(() => {
    if (initDone && typeof window !== 'undefined') {
      saveStoredLessonOverrides(lessonOverrides);
    }
  }, [lessonOverrides, initDone]);

  const updateActiveConfig = useCallback((updater) => {
    isUserDirtyRef.current = true;
    setConfigs(prev => prev.map(c => {
      if (c.id === activeConfig.id) {
        return typeof updater === 'function' ? updater(c) : { ...c, ...updater };
      }
      return c;
    }));
  }, [activeConfig.id]);

  // Refs to always access fresh state in background/network event listeners
  const usernameRef = useRef(username);
  const configsRef = useRef(configs);
  const activeConfigIdRef = useRef(activeConfig.id);
  const customEventsRef = useRef(customEvents);
  const lessonOverridesRef = useRef(lessonOverrides);
  const syncStatusRef = useRef(syncStatus);

  useEffect(() => {
    usernameRef.current = username;
    configsRef.current = configs;
    activeConfigIdRef.current = activeConfig.id;
    customEventsRef.current = customEvents;
    lessonOverridesRef.current = lessonOverrides;
    syncStatusRef.current = syncStatus;
  });

  // ── Cloud sync helpers ──────────────────────────────────────────────────────
  // Push local configs and custom events to Supabase via the REST API
  const pushToCloud = useCallback(async (uname, cfgsSnapshot, activeIdSnapshot, eventsSnapshot, categoriesSnapshot, overridesSnapshot) => {
    if (!uname) return;
    try {
      setSyncStatus('syncing');
      setSyncError(null);
      const res = await fetch(`/api/user/${encodeURIComponent(uname)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          configs: cfgsSnapshot,
          active_config_id: activeIdSnapshot,
          custom_events: eventsSnapshot !== undefined ? eventsSnapshot : customEventsRef.current,
          custom_categories: categoriesSnapshot !== undefined ? categoriesSnapshot : getStoredCustomCategories(),
          lesson_overrides: overridesSnapshot !== undefined ? overridesSnapshot : lessonOverridesRef.current,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setSyncStatus('synced');
    } catch (err) {
      setSyncError(err.message);
      setSyncStatus('error');
    }
  }, []);

  // Flag to know when an update comes from the cloud (to avoid re-pushing it back in debounce)
  const isRemoteUpdateRef = useRef(false);
  const lastSyncCheckTimeRef = useRef(0);

  // Pull latest cloud configs if user is logged in
  const pullFromCloud = useCallback(async ({ force = false } = {}) => {
    const uname = usernameRef.current;
    if (!uname) return;

    // Throttle checks unless forced (e.g. tab switch to Ajustes)
    const now = Date.now();
    if (!force && now - lastSyncCheckTimeRef.current < 2500) {
      return;
    }
    lastSyncCheckTimeRef.current = now;

    // Do NOT pull if currently pushing or if there is a pending local debounce
    // to avoid overwriting recent local configuration changes with stale cloud data
    if (!force && (syncStatusRef.current === 'syncing' || syncDebounceRef.current)) {
      return;
    }

    try {
      const res = await fetch(`/api/user/${encodeURIComponent(uname)}?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache',
        },
      });
      if (res.status === 404) {
        // User in localStorage but not in cloud — treat as logged out (edge case)
        try { localStorage.removeItem(USERNAME_STORAGE_KEY); } catch (_) {}
        setUsername('');
        try {
          if (typeof window !== 'undefined' && posthog && typeof posthog.reset === 'function') {
            posthog.reset();
          }
        } catch (_) {}
        return;
      }
      if (!res.ok) return;

      const data = await res.json();
      const cloudConfigs = data.configs;
      const cloudActiveId = data.active_config_id;
      const cloudCustomEvents = data.custom_events;
      const cloudCustomCategories = data.custom_categories;
      const cloudLessonOverrides = data.lesson_overrides;

      let hasConfigChanges = false;
      let hasEventChanges = false;
      let hasOverrideChanges = false;

      if (Array.isArray(cloudConfigs) && cloudConfigs.length > 0) {
        const currentConfigs = configsRef.current;
        const currentActiveId = activeConfigIdRef.current;
        const isEquivalent = areConfigsEquivalent(currentConfigs, cloudConfigs);
        const isSameActiveId = currentActiveId === cloudActiveId;

        if (!isEquivalent || !isSameActiveId) {
          hasConfigChanges = true;
          isRemoteUpdateRef.current = true;
          setConfigs(cloudConfigs);
          if (cloudActiveId && cloudConfigs.some(c => c.id === cloudActiveId)) {
            setActiveConfigId(cloudActiveId);
          } else {
            setActiveConfigId(cloudConfigs[0].id);
          }
        }
      }

      if (Array.isArray(cloudCustomEvents)) {
        const isEventsEquivalent = areCustomEventsEquivalent(customEventsRef.current, cloudCustomEvents);
        if (!isEventsEquivalent) {
          hasEventChanges = true;
          isRemoteUpdateRef.current = true;
          setCustomEvents(cloudCustomEvents);
          saveStoredCustomEvents(cloudCustomEvents);
        }
      }

      if (Array.isArray(cloudCustomCategories)) {
        const isCatsEquivalent = areCustomCategoriesEquivalent(getStoredCustomCategories(), cloudCustomCategories);
        if (!isCatsEquivalent) {
          saveStoredCustomCategories(cloudCustomCategories);
        }
      }

      if (cloudLessonOverrides && typeof cloudLessonOverrides === 'object') {
        const isOverridesEquivalent = areLessonOverridesEquivalent(lessonOverridesRef.current, cloudLessonOverrides);
        if (!isOverridesEquivalent) {
          hasOverrideChanges = true;
          isRemoteUpdateRef.current = true;
          setLessonOverrides(cloudLessonOverrides);
          saveStoredLessonOverrides(cloudLessonOverrides);
        }
      }

      if (hasConfigChanges || hasEventChanges || hasOverrideChanges) {
        setSyncStatus('synced');
        setSyncError(null);
      }
    } catch (_) {
      // Network error — silently use local data
    }
  }, []);

  // Multi-device and multi-tab synchronization listeners
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const checkStaleTimetableAndRevalidate = () => {
      try {
        const lastCacheRaw = localStorage.getItem(LAST_TIMETABLE_CACHE_KEY);
        if (lastCacheRaw) {
          const lastCache = JSON.parse(lastCacheRaw);
          if (lastCache?.timestamp && Date.now() - lastCache.timestamp > 2 * 60 * 60 * 1000) {
            setRefreshTrigger(prev => prev + 1);
          }
        }
      } catch (_) {}
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        reportedGroupsRef.current = '';
        pullFromCloud({ force: false });
        checkStaleTimetableAndRevalidate();
      }
    };

    const handleFocus = () => {
      pullFromCloud({ force: false });
      checkStaleTimetableAndRevalidate();
    };

    const handleOnline = () => {
      if (usernameRef.current && (syncStatusRef.current === 'error' || syncStatusRef.current === 'syncing')) {
        pushToCloud(
          usernameRef.current,
          configsRef.current,
          activeConfigIdRef.current,
          customEventsRef.current,
          getStoredCustomCategories(),
          lessonOverridesRef.current
        );
      } else {
        pullFromCloud({ force: true });
      }
    };

    // Instant sync across multiple tabs in the same browser
    const handleStorageChange = (e) => {
      if (e.key === CONFIGS_STORAGE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed) && parsed.length > 0) {
            if (!areConfigsEquivalent(configsRef.current, parsed)) {
              isRemoteUpdateRef.current = true;
              setConfigs(parsed);
            }
          }
        } catch (_) {}
      }
      if (e.key === ACTIVE_CONFIG_ID_STORAGE_KEY && e.newValue) {
        if (activeConfigIdRef.current !== e.newValue) {
          isRemoteUpdateRef.current = true;
          setActiveConfigId(e.newValue);
        }
      }
      if (e.key === LESSON_OVERRIDES_STORAGE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed && typeof parsed === 'object') {
            if (!areLessonOverridesEquivalent(lessonOverridesRef.current, parsed)) {
              isRemoteUpdateRef.current = true;
              setLessonOverrides(parsed);
            }
          }
        } catch (_) {}
      }
      if (e.key === USERNAME_STORAGE_KEY) {
        const newUname = e.newValue || '';
        if (usernameRef.current !== newUname) {
          setUsername(newUname);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pageshow', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('storage', handleStorageChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pageshow', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [pullFromCloud, pushToCloud]);

  // Debounced auto-sync: fires 800ms after an explicit local user edit to configs/activeConfigId.
  // Never fires on initial boot/mount, preventing stale local state from overwriting fresh cloud configs.
  useEffect(() => {
    if (!username || !initDone) return;

    // If this update was triggered by pulling from cloud, do NOT push it back!
    if (isRemoteUpdateRef.current) {
      isRemoteUpdateRef.current = false;
      isUserDirtyRef.current = false;
      return;
    }

    // Only push if there has been an explicit local user edit in this session!
    // Prevents overwriting newer cloud configs with older local configs on mount/reboot.
    if (!isUserDirtyRef.current) {
      return;
    }

    if (syncDebounceRef.current) clearTimeout(syncDebounceRef.current);
    syncDebounceRef.current = setTimeout(() => {
      syncDebounceRef.current = null;
      isUserDirtyRef.current = false;
      pushToCloud(username, configs, activeConfig.id, customEvents, getStoredCustomCategories(), lessonOverrides);
    }, 800);
    return () => {
      if (syncDebounceRef.current) {
        clearTimeout(syncDebounceRef.current);
        syncDebounceRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configs, activeConfig.id, customEvents, lessonOverrides, username, initDone]);

  // Flush-on-hide: when the user switches away from the app (iOS kills tabs aggressively),
  // cancel the debounce and immediately push via fetch with keepalive:true, which survives
  // page unload/suspension on iOS Safari. This is the only reliable way to guarantee
  // the save reaches Supabase before the process is frozen.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const flushPendingSync = () => {
      const uname = usernameRef.current;
      const cfgs = configsRef.current;
      const activeId = activeConfigIdRef.current;
      const evts = customEventsRef.current;
      const cats = getStoredCustomCategories();
      if (!uname || !syncDebounceRef.current) return;

      // Cancel the debounce — we're flushing it now
      clearTimeout(syncDebounceRef.current);
      syncDebounceRef.current = null;
      isUserDirtyRef.current = false;

      // Use fetch with keepalive — survives iOS backgrounding / pagehide
      try {
        fetch(`/api/user/${encodeURIComponent(uname)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            configs: cfgs,
            active_config_id: activeId,
            custom_events: evts,
            custom_categories: cats,
            lesson_overrides: lessonOverridesRef.current,
          }),
          keepalive: true,
        }).catch(() => {});
      } catch (_) {}
    };

    // pagehide is more reliable than beforeunload on iOS
    const handleVisibilityHide = () => {
      if (document.visibilityState === 'hidden') flushPendingSync();
    };
    window.addEventListener('pagehide', flushPendingSync);
    document.addEventListener('visibilitychange', handleVisibilityHide);

    return () => {
      window.removeEventListener('pagehide', flushPendingSync);
      document.removeEventListener('visibilitychange', handleVisibilityHide);
    };
  }, []);

  // ── Detección de teclado virtual en móviles (Android / iOS) ────────────────
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const getViewportHeight = () =>
      window.visualViewport ? window.visualViewport.height : window.innerHeight;

    const keyboardState = createVirtualKeyboardState({
      height: getViewportHeight(),
      width: window.innerWidth,
    });

    let pendingFallbackTimer = null;
    let desktopCheckTimer = null;
    let focusOutTimers = [];

    const setKeyboardOpenAttr = (open) => {
      if (open) {
        document.documentElement.setAttribute('data-keyboard-open', 'true');
        document.body?.setAttribute('data-keyboard-open', 'true');
      } else {
        document.documentElement.removeAttribute('data-keyboard-open');
        document.body?.removeAttribute('data-keyboard-open');
      }
    };

    const clearPendingFallbackTimer = () => {
      if (pendingFallbackTimer !== null) {
        clearTimeout(pendingFallbackTimer);
        pendingFallbackTimer = null;
      }
    };

    const clearDesktopCheckTimer = () => {
      if (desktopCheckTimer !== null) {
        clearTimeout(desktopCheckTimer);
        desktopCheckTimer = null;
      }
    };

    const clearFocusOutTimers = () => {
      for (const timerId of focusOutTimers) {
        clearTimeout(timerId);
      }
      focusOutTimers = [];
    };

    const applyResult = (result) => {
      setKeyboardOpenAttr(result.keyboardOpenAttr);
      if (result.cancelPendingFallback) {
        clearPendingFallbackTimer();
      }
      if (result.shouldBlurActive) {
        // Si el teclado físicamente abierto se acaba de cerrar (p. ej. botón atrás en Android),
        // desenfocar el campo activo para evitar cursor huérfano y devolver la barra inferior.
        const active = document.activeElement;
        if (isTextEditableTarget(active)) {
          active.blur();
        }
      }
    };

    const updateKeyboardState = () => {
      const result = keyboardState.onViewportChange({
        height: getViewportHeight(),
        width: window.innerWidth,
      });
      applyResult(result);
    };

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateKeyboardState);
      window.visualViewport.addEventListener('scroll', updateKeyboardState);
    }
    window.addEventListener('resize', updateKeyboardState);

    const handleFocusIn = (e) => {
      if (!isTextEditableTarget(e.target)) return;

      // Cancelar cualquier comprobación atrasada de un focusout/focusin previo
      clearFocusOutTimers();
      clearPendingFallbackTimer();
      clearDesktopCheckTimer();

      // En móviles o dispositivos táctiles, ocultar la barra sincrónicamente al instante (0ms)
      // para evitar el microparpadeo mientras el teclado virtual se despliega
      const isTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches ||
        (('ontouchstart' in window) && !window.matchMedia('(hover: hover)').matches);

      const result = keyboardState.onFocusIn({ isTouch });
      setKeyboardOpenAttr(result.keyboardOpenAttr);

      if (result.schedulePendingFallback) {
        // Si tras 450ms no ha habido contracción física del viewport (p. ej. teclado físico bluetooth), restaurar sin blur()
        pendingFallbackTimer = setTimeout(() => {
          pendingFallbackTimer = null;
          const fallbackRes = keyboardState.onPendingFallback({ height: getViewportHeight() });
          setKeyboardOpenAttr(fallbackRes.keyboardOpenAttr);
        }, 450);
      } else if (result.scheduleDesktopCheck) {
        desktopCheckTimer = setTimeout(() => {
          desktopCheckTimer = null;
          updateKeyboardState();
        }, 150);
      }
    };

    const handleFocusOut = (e) => {
      // Solo reaccionar cuando sale el foco de un campo editable y no va directo a otro campo editable
      if (!isTextEditableTarget(e.target)) return;
      if (isTextEditableTarget(e.relatedTarget)) return;

      clearFocusOutTimers();
      const scheduleCheck = (delayMs) => {
        const timerId = setTimeout(() => {
          const result = keyboardState.onFocusOutCheck({
            height: getViewportHeight(),
            width: window.innerWidth,
            hasActiveTextInput: isTextEditableTarget(document.activeElement),
          });
          setKeyboardOpenAttr(result.keyboardOpenAttr);
        }, delayMs);
        focusOutTimers.push(timerId);
      };

      scheduleCheck(100);
      scheduleCheck(300);
    };

    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('focusout', handleFocusOut);

    return () => {
      clearPendingFallbackTimer();
      clearDesktopCheckTimer();
      clearFocusOutTimers();
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', updateKeyboardState);
        window.visualViewport.removeEventListener('scroll', updateKeyboardState);
      }
      window.removeEventListener('resize', updateKeyboardState);
      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  // Stale-while-revalidate on mount: load cloud configs if user is logged in
  useEffect(() => {
    if (!username) return;

    // POSTHOG: Identify session if username is saved in localStorage
    try {
      if (typeof window !== 'undefined' && posthog && typeof posthog.identify === 'function') {
        posthog.identify(username, {
          is_registered: true,
          account_username: username,
        });
      }
    } catch (_) {}

    // Initial pull from cloud (deferred to microtask to avoid sync setState in effect)
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) {
        pullFromCloud({ force: true });
      }
    });
    return () => {
      cancelled = true;
    };
  // Only run once on mount (username stable)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Auth handlers ────────────────────────────────────────────────────────────
  const handleRegister = useCallback(async (newUsername) => {
    // Check that the username does NOT already exist
    const checkRes = await fetch(`/api/user/${encodeURIComponent(newUsername)}?t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache',
      },
    });
    if (checkRes.ok) {
      throw new Error('Ese identificador ya está en uso. Si ya tienes una cuenta, usa "Iniciar sesión".');
    }
    if (checkRes.status !== 404) {
      const errData = await checkRes.json().catch(() => ({}));
      throw new Error(errData.error || `Error inesperado al comprobar el identificador (HTTP ${checkRes.status}).`);
    }
    // Create the account by pushing current configs, custom events, and lesson overrides
    const putRes = await fetch(`/api/user/${encodeURIComponent(newUsername)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        configs,
        active_config_id: activeConfig.id,
        custom_events: customEvents,
        custom_categories: getStoredCustomCategories(),
        lesson_overrides: lessonOverridesRef.current,
      }),
    });
    if (!putRes.ok) {
      const data = await putRes.json().catch(() => ({}));
      throw new Error(data.error || `No se pudo crear la cuenta (HTTP ${putRes.status}).`);
    }
    try { localStorage.setItem(USERNAME_STORAGE_KEY, newUsername); } catch (_) {}
    setUsername(newUsername);
    setSyncStatus('synced');
    setSyncError(null);

    // POSTHOG: Identify user and capture account registration
    try {
      if (typeof window !== 'undefined' && posthog) {
        posthog.identify(newUsername, {
          is_registered: true,
          account_username: newUsername,
          configs_count: configs.length,
          account_created_at: new Date().toISOString(),
        });
        posthog.capture('account_registered', {
          username: newUsername,
          configs_count: configs.length,
          groups_count: (activeConfig?.selectedGroups || []).length,
        });
      }
    } catch (_) {}
  }, [configs, activeConfig, customEvents]);

  const handleLogin = useCallback(async (newUsername, resolutionChoice = null, conflictCloudData = null) => {
    // Helper to identify in posthog and capture login event
    const trackPosthogLogin = (finalConfigsCount, hadConflict, resolution) => {
      try {
        if (typeof window !== 'undefined' && posthog) {
          posthog.identify(newUsername, {
            is_registered: true,
            account_username: newUsername,
            configs_count: finalConfigsCount,
          });
          posthog.capture('account_logged_in', {
            username: newUsername,
            had_conflict: hadConflict,
            conflict_resolution: resolution,
            configs_count: finalConfigsCount,
          });
        }
      } catch (_) {}
    };

    // 1. If resolutionChoice is passed, user resolved conflict via modal
    if (resolutionChoice && conflictCloudData) {
      if (resolutionChoice === 'cloud') {
        // Option 1: Adopt cloud configs, events, and lesson overrides (overwrite local)
        const { configs: cConfigs, active_config_id: cActiveId, custom_events: cEvents, custom_categories: cCats, lesson_overrides: cOverrides } = conflictCloudData;
        if (Array.isArray(cConfigs) && cConfigs.length > 0) {
          setConfigs(cConfigs);
          setActiveConfigId(cActiveId && cConfigs.some(c => c.id === cActiveId) ? cActiveId : cConfigs[0].id);
        }
        if (Array.isArray(cEvents)) {
          setCustomEvents(cEvents);
          saveStoredCustomEvents(cEvents);
        }
        if (Array.isArray(cCats)) {
          saveStoredCustomCategories(cCats);
        }
        if (cOverrides && typeof cOverrides === 'object') {
          setLessonOverrides(cOverrides);
          saveStoredLessonOverrides(cOverrides);
        }
        try { localStorage.setItem(USERNAME_STORAGE_KEY, newUsername); } catch (_) {}
        setUsername(newUsername);
        setSyncStatus('synced');
        setSyncError(null);
        trackPosthogLogin(cConfigs?.length || 1, true, 'cloud');
        return { success: true };
      }

      if (resolutionChoice === 'local') {
        // Option 2: Keep local configs, events, and overrides (overwrite cloud)
        try { localStorage.setItem(USERNAME_STORAGE_KEY, newUsername); } catch (_) {}
        setUsername(newUsername);
        setSyncStatus('synced');
        setSyncError(null);
        await pushToCloud(newUsername, configs, activeConfig.id, customEvents, getStoredCustomCategories(), lessonOverridesRef.current);
        trackPosthogLogin(configs.length, true, 'local');
        return { success: true };
      }

      if (resolutionChoice === 'merge') {
        // Option 3: Merge both (combine local + cloud configs, events, and overrides)
        const merged = mergeConfigs(configs, conflictCloudData.configs, conflictCloudData.active_config_id);
        const mergedEvents = mergeCustomEvents(customEvents, conflictCloudData.custom_events || []);
        const mergedCats = mergeCustomCategories(getStoredCustomCategories(), conflictCloudData.custom_categories || []);
        const mergedOverrides = mergeLessonOverrides(lessonOverridesRef.current, conflictCloudData.lesson_overrides || {});

        setConfigs(merged.configs);
        setActiveConfigId(merged.activeConfigId);
        setCustomEvents(mergedEvents);
        saveStoredCustomEvents(mergedEvents);
        saveStoredCustomCategories(mergedCats);
        setLessonOverrides(mergedOverrides);
        saveStoredLessonOverrides(mergedOverrides);

        try { localStorage.setItem(USERNAME_STORAGE_KEY, newUsername); } catch (_) {}
        setUsername(newUsername);
        setSyncStatus('synced');
        setSyncError(null);
        await pushToCloud(newUsername, merged.configs, merged.activeConfigId, mergedEvents, mergedCats, mergedOverrides);
        trackPosthogLogin(merged.configs.length, true, 'merge');
        return { success: true };
      }
    }

    // 2. Initial login check
    const checkRes = await fetch(`/api/user/${encodeURIComponent(newUsername)}?t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache',
      },
    });
    if (checkRes.status === 404) {
      throw new Error('No existe ninguna cuenta con ese identificador. Si eres nuevo, usa "Crear cuenta".');
    }
    if (!checkRes.ok) {
      const errData = await checkRes.json().catch(() => ({}));
      throw new Error(errData.error || `Error al buscar la cuenta (HTTP ${checkRes.status}).`);
    }
    const data = await checkRes.json();
    const cloudConfigs = data.configs || [];
    const cloudActiveId = data.active_config_id;
    const cloudCustomEvents = data.custom_events || [];
    const cloudCustomCategories = data.custom_categories || [];
    const cloudLessonOverrides = data.lesson_overrides || {};

    // Check if there is a conflict:
    // Only conflict if local has actual custom data AND differs from cloud
    const hasLocal = hasLocalCustomData(configs, customEvents, lessonOverridesRef.current);
    const isConfigsEquivalent = areConfigsEquivalent(configs, cloudConfigs);
    const isEventsEquivalent = areCustomEventsEquivalent(customEvents, cloudCustomEvents);
    const isOverridesEquivalent = areLessonOverridesEquivalent(lessonOverridesRef.current, cloudLessonOverrides);

    if (hasLocal && (!isConfigsEquivalent || !isEventsEquivalent || !isOverridesEquivalent)) {
      return {
        conflict: true,
        username: newUsername,
        cloudConfigs,
        cloudActiveId,
        cloudCustomEvents,
        cloudCustomCategories,
        cloudLessonOverrides,
        localConfigs: configs,
        localCustomEvents: customEvents,
        localLessonOverrides: lessonOverridesRef.current,
      };
    }

    // No conflict: adopt cloud configs, events, and overrides directly
    if (Array.isArray(cloudConfigs) && cloudConfigs.length > 0) {
      setConfigs(cloudConfigs);
      if (cloudActiveId && cloudConfigs.some(c => c.id === cloudActiveId)) {
        setActiveConfigId(cloudActiveId);
      } else {
        setActiveConfigId(cloudConfigs[0].id);
      }
    }
    if (Array.isArray(cloudCustomEvents)) {
      setCustomEvents(cloudCustomEvents);
      saveStoredCustomEvents(cloudCustomEvents);
    }
    if (Array.isArray(cloudCustomCategories)) {
      saveStoredCustomCategories(cloudCustomCategories);
    }
    if (cloudLessonOverrides && typeof cloudLessonOverrides === 'object') {
      setLessonOverrides(cloudLessonOverrides);
      saveStoredLessonOverrides(cloudLessonOverrides);
    }

    try { localStorage.setItem(USERNAME_STORAGE_KEY, newUsername); } catch (_) {}
    setUsername(newUsername);
    setSyncStatus('synced');
    setSyncError(null);
    trackPosthogLogin(cloudConfigs.length || configs.length, false, 'direct');
    return { success: true };
  }, [configs, activeConfig.id, customEvents, pushToCloud]);

  const handleLogout = useCallback(() => {
    const previousUsername = username;
    try { localStorage.removeItem(USERNAME_STORAGE_KEY); } catch (_) {}
    setUsername('');
    setSyncStatus('idle');
    setSyncError(null);

    // POSTHOG: Capture logout and reset distinct ID
    try {
      if (typeof window !== 'undefined' && posthog) {
        posthog.capture('account_logged_out', {
          previous_username: previousUsername,
        });
        if (typeof posthog.reset === 'function') {
          posthog.reset();
        }
      }
    } catch (_) {}
  }, [username]);

  const handleTabChange = useCallback((newTab) => {
    if (newTab !== 'info') {
      setProfileInitialAuthPanel(null);
    }
    setActiveTab(newTab);
    try {
      if (typeof window !== 'undefined' && posthog) {
        posthog.capture('tab_viewed', { tab: newTab });
      }
    } catch (_) {}

    // Flush any pending debounced save to cloud immediately
    if (syncDebounceRef.current && usernameRef.current) {
      clearTimeout(syncDebounceRef.current);
      syncDebounceRef.current = null;
      isUserDirtyRef.current = false;
      pushToCloud(usernameRef.current, configsRef.current, activeConfigIdRef.current);
    } else if (newTab === 'ajustes' || newTab === 'horarios') {
      pullFromCloud({ force: false });
    }
  }, [pullFromCloud, pushToCloud]);

  const handleSelectConfig = useCallback((id) => {
    isUserDirtyRef.current = true;
    setActiveConfigId(id);

    // Instant switch to cached timetable if available for this config, or clear to []
    // to guarantee the UI never shows the previous configuration's schedule
    const targetConfig = configs.find(c => c.id === id);
    if (targetConfig) {
      const targetActiveGroups = (targetConfig.selectedGroups || []).filter(
        g => !(targetConfig.disabledGroupIds || []).includes(String(g.uniqueId || g.id))
      );
      if (targetActiveGroups.length === 0) {
        setSemesterTimetable([]);
      } else {
        const today = new Date();
        const month = today.getMonth();
        const year = today.getFullYear();
        const startYear = month >= 7 ? year : year - 1;
        const startDate = new Date(startYear, 8, 1);
        const tIds = targetActiveGroups.flatMap(g => Array.isArray(g.id) ? g.id : [g.id]).sort().join(',');
        const cacheKey = `ehuntis_timetable_cache_v3_${tIds}_${startDate.getFullYear()}_${startDate.getMonth()}`;
        try {
          const cached = localStorage.getItem(cacheKey);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed?.data)) {
              setSemesterTimetable(parsed.data);
            } else {
              setSemesterTimetable([]);
            }
          } else {
            setSemesterTimetable([]);
          }
        } catch (_) {
          setSemesterTimetable([]);
        }
      }
    }

    // Flush active config change immediately to Supabase
    if (syncDebounceRef.current) {
      clearTimeout(syncDebounceRef.current);
      syncDebounceRef.current = null;
    }
    if (usernameRef.current) {
      isUserDirtyRef.current = false;
      pushToCloud(usernameRef.current, configs, id);
    }
  }, [configs, pushToCloud]);

  const handleCreateConfig = useCallback((customName) => {
    isUserDirtyRef.current = true;
    const newId = `cfg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newName = customName || `Configuración ${configs.length + 1}`;
    const newCfg = createDefaultConfig(newId, newName);
    setConfigs(prev => [...prev, newCfg]);
    setActiveConfigId(newId);
  }, [configs.length]);

  const handleRenameConfig = useCallback((id, newName) => {
    if (!newName?.trim()) return;
    isUserDirtyRef.current = true;
    setConfigs(prev => prev.map(c => c.id === id ? { ...c, name: newName.trim() } : c));
  }, []);

  const handleDuplicateConfig = useCallback((id) => {
    const target = configs.find(c => c.id === id);
    if (!target) return;
    isUserDirtyRef.current = true;
    const newId = `cfg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const cloned = {
      ...JSON.parse(JSON.stringify(target)),
      id: newId,
      name: `${target.name} - copia`,
    };
    setConfigs(prev => [...prev, cloned]);
    setActiveConfigId(newId);
  }, [configs]);

  const handleDeleteConfig = useCallback((id) => {
    const { snapshot, nextConfigs, nextActiveConfigId } = captureConfigRemoval(
      configsRef.current,
      activeConfigIdRef.current,
      id,
      createDefaultConfig
    );
    if (!snapshot) return;

    isUserDirtyRef.current = true;
    configsRef.current = nextConfigs;
    activeConfigIdRef.current = nextActiveConfigId;
    setConfigs(nextConfigs);
    setActiveConfigId(nextActiveConfigId);

    showUndoToast({
      message: `Horario "${snapshot.deletedConfig.name}" eliminado`,
      onUndo: () => {
        isUserDirtyRef.current = true;
        const restored = restoreConfigSnapshot(configsRef.current, snapshot);
        if (!restored) return;
        configsRef.current = restored.nextConfigs;
        activeConfigIdRef.current = restored.nextActiveConfigId;
        setConfigs(restored.nextConfigs);
        setActiveConfigId(restored.nextActiveConfigId);
      },
    });
  }, []);

  // ── Subject Custom Colors resolution & swap handler ────────────────────────
  const resolvedSubjectColors = useMemo(() => {
    return resolveSubjectColors(semesterTimetable, activeConfig.customColors || {});
  }, [semesterTimetable, activeConfig.customColors]);

  const handleSetSubjectColor = useCallback((subjectId, newColorIndex) => {
    updateActiveConfig(prev => {
      const currentCustom = prev.customColors || {};
      const updatedCustom = swapSubjectColor({
        targetSubjectId: subjectId,
        newColorIndex,
        lessons: semesterTimetable,
        customColors: currentCustom,
      });
      return {
        ...prev,
        customColors: updatedCustom,
      };
    });
  }, [semesterTimetable, updateActiveConfig]);

  const handleResetSubjectColors = useCallback(() => {
    const currentConfigs = configsRef.current;
    const targetConfig =
      currentConfigs.find(c => c.id === activeConfigIdRef.current) || currentConfigs[0];
    if (!targetConfig) return;

    const { previousColors } = captureCustomColorsReset(targetConfig);
    if (!previousColors) return;

    const targetConfigId = targetConfig.id;
    isUserDirtyRef.current = true;
    setConfigs(prev => {
      const next = prev.map(c => (c.id === targetConfigId ? { ...c, customColors: {} } : c));
      configsRef.current = next;
      return next;
    });

    showUndoToast({
      message: 'Colores restablecidos',
      onUndo: () => {
        isUserDirtyRef.current = true;
        setConfigs(prev => {
          const next = prev.map(c =>
            c.id === targetConfigId ? restoreCustomColorsSnapshot(c, previousColors) : c
          );
          configsRef.current = next;
          return next;
        });
      },
    });
  }, []);

  const handleResetSingleSubjectColor = useCallback((subjectId) => {
    updateActiveConfig(prev => {
      const current = { ...(prev.customColors || {}) };
      delete current[subjectId];
      delete current[String(subjectId)];
      return {
        ...prev,
        customColors: current,
      };
    });
  }, [updateActiveConfig]);

  const toggleShowDimmedSubgroups = useCallback(() => {
    updateActiveConfig(cfg => ({
      ...cfg,
      showDimmedSubgroups: !cfg.showDimmedSubgroups
    }));
  }, [updateActiveConfig]);

  // ── Timetable fetching ────────────────────────────────────────────────────
  useEffect(() => {
    if (!initDone) return;

    const abortController = new AbortController();

    Promise.resolve().then(() => {
      if (abortController.signal.aborted) return;

      if (activeGroups.length === 0) {
        setSemesterTimetable([]);
        setLoadingTimetable(false);
        return;
      }

      const today = new Date();
      const month = today.getMonth();
      const year = today.getFullYear();
      const startYear = month >= 7 ? year : year - 1;

      const startDate = new Date(startYear, 8, 1); // Sept 1
      const endDate = new Date(startYear + 1, 5, 30); // June 30

      const ids = activeGroups.flatMap(g => Array.isArray(g.id) ? g.id : [g.id]).sort().join(',');
      const cacheKey = `ehuntis_timetable_cache_v3_${ids}_${startDate.getFullYear()}_${startDate.getMonth()}`;

      const isForce = forceNextFetchRef.current;
      forceNextFetchRef.current = false;
      const isManual = manualRefreshRef.current;
      manualRefreshRef.current = false;

      let hasFreshCache = false;

      if (!isForce) {
        try {
          const cached = localStorage.getItem(cacheKey);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed?.data)) {
              setSemesterTimetable(parsed.data);
              if (typeof parsed.timestamp === 'number') {
                setLastTimetableUpdate(parsed.timestamp);
              }
              // Stale-While-Revalidate: si la caché local tiene menos de 2 horas, se considera fresca.
              // Si tiene más de 2 horas, mostramos parsed.data inmediatamente (0ms)
              // y a continuación revalidamos en segundo plano con la API de Vercel.
              if (Date.now() - parsed.timestamp < 2 * 60 * 60 * 1000) {
                hasFreshCache = true;
              }
            }
          }
        } catch (_) {}
      }

      if (hasFreshCache) {
        setLoadingTimetable(false);
        return;
      }

      setLoadingTimetable(true);

      const startStr = startDate.toISOString();
      const endStr = endDate.toISOString();
      const forceQuery = isForce ? `&force=1&t=${Date.now()}` : '';

      // Usar 'no-store' en el fetch del cliente para que Vercel CDN no sirva su propia caché
      // y vaya directamente a buscar datos frescos de WebUntis.
      // Sin esto, Vercel puede devolver datos con hasta 6h de antigüedad aunque el
      // localStorage local tenga más de 2h y haya lanzado este fetch de revalidación.
      fetch(`/api/timetable?classIds=${ids}&startDate=${startStr}&endDate=${endStr}${forceQuery}`, {
        signal: abortController.signal,
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache',
        },
      })
        .then(r => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then(d => {
          if (abortController.signal.aborted) return;
          if (!d.error && Array.isArray(d)) {
            // Guard: do NOT overwrite a valid cache with an empty/suspicious response.
            // If the API returns fewer than 10 lessons for the whole year, something is wrong
            // (e.g. new academic year IDs not yet published in WebUntis, or a transient error).
            // In that case, keep the previous cached data and do NOT update the cache timestamp.
            if (d.length < 10) {
              console.warn('[EHUntis] Timetable fetch returned suspiciously few lessons (' + d.length + '). Not overwriting cache.');
              setSemesterTimetable(prev => prev.length === 0 ? d : prev);
              if (isManual) {
                toast.warning('WebUntis devolvió datos incompletos; se mantiene tu horario guardado');
              }
              return;
            }
            const now = Date.now();
            setSemesterTimetable(d);
            setLastTimetableUpdate(now);
            try {
              const cachePayload = {
                timestamp: now,
                data: d
              };
              localStorage.setItem(cacheKey, JSON.stringify(cachePayload));
              localStorage.setItem(LAST_TIMETABLE_CACHE_KEY, JSON.stringify(cachePayload));
            } catch (_) {}
            if (isManual) {
              toast.success('Horario actualizado');
            }
          }
        })
        .catch(err => {
          if (err.name === 'AbortError') return;
          console.error('Timetable fetch error:', err);
          if (isManual) {
            toast.error('No se pudo actualizar el horario. Revisa tu conexión e inténtalo de nuevo.');
          }
        })
        .finally(() => {
          if (!abortController.signal.aborted) {
            setLoadingTimetable(false);
          }
        });
    });

    return () => {
      abortController.abort();
    };
  }, [activeGroups, initDone, refreshTrigger]);

  // Revalidación periódica automática: comprueba si el horario sigue fresco cada 2 horas.
  // Sin esto, si la pestaña lleva mucho tiempo abierta sin navegar, el useEffect de fetching
  // no se vuelve a ejecutar y el horario puede quedarse desactualizado indefinidamente.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const REVALIDATION_INTERVAL = 2 * 60 * 60 * 1000; // 2 horas
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && activeGroups.length > 0) {
        setRefreshTrigger(prev => prev + 1);
      }
    }, REVALIDATION_INTERVAL);
    return () => clearInterval(timer);
  }, [activeGroups]);

  const timetable = useMemo(() => {
    return semesterTimetable;
  }, [semesterTimetable]);

  const forceRefreshTimetable = useCallback(() => {
    if (loadingTimetable || activeGroups.length === 0) return;
    forceNextFetchRef.current = true;
    manualRefreshRef.current = true;
    setRefreshTrigger(prev => prev + 1);
  }, [loadingTimetable, activeGroups.length]);

  // ── Subjects & Subgroups Index across entire year/semester ──────────────────
  const { timetableByGroup, availableSubgroupsBySubject } = useMemo(() => {
    const subjectsMap = {};
    const subgroupsMap = {};

    activeGroups.forEach(g => {
      const key = groupKey(g);
      subjectsMap[key] = new Map();
      subgroupsMap[key] = {};
    });

    semesterTimetable.forEach(lesson => {
      const matchingGroups = activeGroups.filter(g => {
        const gIds = Array.isArray(g.id) ? g.id : [g.id];
        return lesson.classIds?.some(id => gIds.includes(id)) || (lesson.classId && gIds.includes(lesson.classId));
      });

      matchingGroups.forEach(g => {
        const key = groupKey(g);
        const subKey = extractSubgroupKey(lesson.type);

        lesson.subjectIds?.forEach((subjId, idx) => {
          if (!subjectsMap[key].has(subjId)) {
            subjectsMap[key].set(subjId, {
              id: subjId,
              name: lesson.subjects?.[idx] || lesson.subjectShortNames?.[idx] || String(subjId),
              shortName: lesson.subjectShortNames?.[idx] || '',
            });
          }

          if (subKey) {
            if (!subgroupsMap[key][subjId]) {
              subgroupsMap[key][subjId] = new Set();
            }
            subgroupsMap[key][subjId].add(subKey);
          }
        });
      });
    });

    const finalSubjects = {};
    const finalSubgroups = {};

    activeGroups.forEach(g => {
      const key = groupKey(g);
      finalSubjects[key] = Array.from(subjectsMap[key].values()).sort((a, b) => a.name.localeCompare(b.name));
      
      finalSubgroups[key] = {};
      Object.keys(subgroupsMap[key] || {}).forEach(subjId => {
        finalSubgroups[key][subjId] = Array.from(subgroupsMap[key][subjId]).sort((a, b) => {
          return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
        });
      });
    });

    return { timetableByGroup: finalSubjects, availableSubgroupsBySubject: finalSubgroups };
  }, [activeGroups, semesterTimetable]);

  // ── Filtered timetable ────────────────────────────────────────────────────
  const filteredTimetable = useMemo(() => {
    const showDimmed = Boolean(activeConfig.showDimmedSubgroups);

    return timetable.map(lesson => {
      const ownerGroups = activeGroups.filter(g => {
        const gIds = Array.isArray(g.id) ? g.id : [g.id];
        return lesson.classIds?.some(id => gIds.includes(id)) || (lesson.classId && gIds.includes(lesson.classId));
      });

      if (ownerGroups.length === 0) return null;

      let isVisible = false;
      let isDimmed = false;

      for (const g of ownerGroups) {
        const key = groupKey(g);
        const disabledSubjs = disabledSubjectsByGroup[key] || [];
        const disabledSubgroupsBySubj = disabledSubgroupsBySubject[key] || {};

        // If subject is disabled, completely hide
        if (lesson.subjectIds?.some(id => disabledSubjs.includes(id))) {
          continue;
        }

        // Check if subgroup is disabled for this subject
        const subKey = extractSubgroupKey(lesson.type);
        const isSubgroupDisabled = Boolean(subKey && lesson.subjectIds?.length > 0 && lesson.subjectIds.every(subjId => {
          const disabledForThisSub = disabledSubgroupsBySubj[subjId] || [];
          return disabledForThisSub.includes(subKey);
        }));

        if (!isSubgroupDisabled) {
          isVisible = true;
          isDimmed = false;
          break;
        } else {
          if (showDimmed) {
            isVisible = true;
            isDimmed = true;
          }
        }
      }

      if (!isVisible) return null;
      return { ...lesson, isDimmed };
    }).filter(Boolean);
  }, [timetable, activeGroups, disabledSubjectsByGroup, disabledSubgroupsBySubject, activeConfig.showDimmedSubgroups]);

  // ── Custom Events expansion and combined timetable ───────────────────────
  const customEventsPreviewDates = useMemo(() => {
    // Expandir fechas en un rango de ±4 semanas alrededor del lunes activo
    // para que el carrusel de swipe tanto en vista semanal como diaria
    // muestre de forma instantánea la vista previa de eventos personalizados sin parpadeos.
    const dates = [];
    const baseMonday = getWeekMonday(currentMonday);
    for (let offset = -28; offset <= 28; offset++) {
      const d = new Date(baseMonday);
      d.setDate(baseMonday.getDate() + offset);
      dates.push(d);
    }
    return dates;
  }, [currentMonday]);

  const expandedCustomEvents = useMemo(() => {
    return expandCustomEventsForDates(customEvents, customEventsPreviewDates);
  }, [customEvents, customEventsPreviewDates]);

  const timetableWithOverrides = useMemo(() => {
    return applyLessonOverrides(filteredTimetable, lessonOverrides);
  }, [filteredTimetable, lessonOverrides]);

  // Reconciliación automática 3-way de overrides contra el horario oficial de WebUntis:
  // elimina overrides convergentes, limpia campos no conflictivos/convergentes, avanza snapshot y migra claves
  useEffect(() => {
    if (!semesterTimetable || semesterTimetable.length === 0) return;
    if (!lessonOverrides || Object.keys(lessonOverrides).length === 0) return;

    const reconciled = reconcileLessonOverrides(lessonOverrides, semesterTimetable);
    if (reconciled !== lessonOverrides) {
      let cancelled = false;
      Promise.resolve().then(() => {
        if (cancelled) return;
        isUserDirtyRef.current = true;
        setLessonOverrides(reconciled);
        saveStoredLessonOverrides(reconciled);
      });
      return () => {
        cancelled = true;
      };
    }
  }, [semesterTimetable, lessonOverrides]);

  const combinedTimetable = useMemo(() => {
    return [...timetableWithOverrides, ...expandedCustomEvents];
  }, [timetableWithOverrides, expandedCustomEvents]);

  const weekDates = useMemo(() => {
    return getDynamicWeekDates(currentMonday, combinedTimetable);
  }, [currentMonday, combinedTimetable]);

  const prevWeekDates = useMemo(() => {
    const prevMonday = new Date(currentMonday);
    prevMonday.setDate(prevMonday.getDate() - 7);
    return getDynamicWeekDates(prevMonday, combinedTimetable);
  }, [currentMonday, combinedTimetable]);

  const nextWeekDates = useMemo(() => {
    const nextMonday = new Date(currentMonday);
    nextMonday.setDate(nextMonday.getDate() + 7);
    return getDynamicWeekDates(nextMonday, combinedTimetable);
  }, [currentMonday, combinedTimetable]);

  const handleOpenNewEventModal = useCallback((customDate = null) => {
    let date = customDate;
    if (!date) {
      if (isDayView) {
        date = selectedDay || currentMonday;
      } else {
        const today = new Date();
        const currentWeekMonday = getWeekMonday(today);
        date = isSameDay(currentMonday, currentWeekMonday) ? today : currentMonday;
      }
    }
    setNewEventData({ date });
    setShowNewEventModal(true);
  }, [isDayView, selectedDay, currentMonday]);

  const handleCellDoubleClick = useCallback((date, clampedMinutes) => {
    const startH = Math.floor(clampedMinutes / 60);
    const startM = clampedMinutes % 60;
    const endMinutes = clampedMinutes + 60;
    const endH = Math.floor(endMinutes / 60);
    const endM = endMinutes % 60;
    const pad = (n) => String(n).padStart(2, '0');
    const startStr = `${pad(startH)}:${pad(startM)}`;
    const endStr = `${pad(endH)}:${pad(endM)}`;
    setNewEventData({
      date,
      startTimeStr: startStr,
      endTimeStr: endStr,
    });
    setShowNewEventModal(true);
  }, []);

  const suggestedEventColor = useMemo(() => {
    return suggestEventColor(semesterTimetable, customEvents, activeConfig.customColors || {});
  }, [semesterTimetable, customEvents, activeConfig.customColors]);

  const handleSaveCustomEvent = useCallback((eventData, mode) => {
    isUserDirtyRef.current = true;
    const targetDateNum = editingCustomEvent?.date || toDateNumber(selectedDay || currentMonday);
    setCustomEvents(prev => saveCustomEventInstance(prev, eventData, targetDateNum, mode));
    setEditingCustomEvent(null);
    setSelectedCustomEvent(null);
    setShowNewEventModal(false);
    setNewEventData(null);
  }, [editingCustomEvent, selectedDay, currentMonday]);

  const handleDeleteCustomEvent = useCallback((eventId, dateNum, mode) => {
    const { snapshot, nextEvents } = captureCustomEventRemoval(
      customEventsRef.current,
      eventId,
      dateNum,
      mode
    );
    if (!snapshot) return;

    isUserDirtyRef.current = true;
    customEventsRef.current = nextEvents;
    setCustomEvents(nextEvents);
    setEditingCustomEvent(null);
    setSelectedCustomEvent(null);

    const message =
      mode === 'single' && snapshot.isWeekly
        ? 'Instancia eliminada'
        : snapshot.isWeekly
          ? 'Serie semanal eliminada'
          : 'Evento eliminado';

    showUndoToast({
      message,
      onUndo: () => {
        isUserDirtyRef.current = true;
        setCustomEvents(prev => {
          const restored = restoreCustomEventSnapshot(prev, snapshot);
          if (!restored) return prev;
          customEventsRef.current = restored;
          return restored;
        });
      },
    });
  }, []);

  const handleLessonClick = useCallback((lesson) => {
    if (calendarSwapOrigin) {
      if (lesson?.isCustomEvent) {
        return;
      }
      const isOrigin = (
        (lesson.lessonKey && lesson.lessonKey === calendarSwapOrigin.lessonKey) ||
        (lesson.id && calendarSwapOrigin.id && lesson.id === calendarSwapOrigin.id)
      );
      if (isOrigin) {
        setCalendarSwapOrigin(null);
        return;
      }
      if (areLessonsIdentical(calendarSwapOrigin, lesson)) {
        toast.info('No se pueden intercambiar dos clases idénticas (misma asignatura, tipo, profesor y aula)');
        return;
      }
      setCalendarSwapTarget(lesson);
      return;
    }

    if (lesson?.isCustomEvent) {
      setSelectedCustomEvent(lesson);
    } else {
      setActiveLesson(lesson);
    }
  }, [calendarSwapOrigin]);

  // Derives the currently displayed lesson with its active overrides without requiring a cascading setState effect
  const displayedActiveLesson = useMemo(() => {
    if (!activeLesson) return null;
    return timetableWithOverrides.find(l => 
      (l.lessonKey && l.lessonKey === activeLesson.lessonKey) || 
      (l.id !== undefined && activeLesson.id !== undefined && l.id === activeLesson.id)
    ) || activeLesson;
  }, [activeLesson, timetableWithOverrides]);

  const handleToggleLessonCancelled = useCallback((lesson) => {
    isUserDirtyRef.current = true;
    const nextCancelled = !lesson.isUserCancelled;
    setLessonOverrides(prev => {
      const updated = setLessonOverride(prev, lesson, { userCancelled: nextCancelled });
      saveStoredLessonOverrides(updated);
      return updated;
    });
  }, []);

  const handleSaveLessonOverride = useCallback((lesson, patch) => {
    isUserDirtyRef.current = true;
    setLessonOverrides(prev => {
      const updated = setLessonOverride(prev, lesson, patch);
      saveStoredLessonOverrides(updated);
      return updated;
    });
    setEditingLesson(null);
  }, []);

  const handleRemoveLessonOverride = useCallback((lessonOrKey) => {
    const { removedEntries, nextOverrides } = captureLessonOverrideRemoval(
      lessonOverridesRef.current,
      lessonOrKey
    );
    if (!removedEntries) return null;

    isUserDirtyRef.current = true;
    lessonOverridesRef.current = nextOverrides;
    setLessonOverrides(nextOverrides);
    saveStoredLessonOverrides(nextOverrides);

    showUndoToast({
      message: 'Clase restablecida al horario oficial',
      onUndo: () => {
        isUserDirtyRef.current = true;
        setLessonOverrides(prev => {
          const restored = restoreLessonOverrideEntries(prev, removedEntries);
          if (!restored) return prev;
          lessonOverridesRef.current = restored;
          saveStoredLessonOverrides(restored);
          return restored;
        });
      },
    });

    return removedEntries;
  }, []);

  const handleResetAllLessonOverrides = useCallback(() => {
    const current = lessonOverridesRef.current;
    if (!current || Object.keys(current).length === 0) return;

    const previousOverrides = JSON.parse(JSON.stringify(current));
    isUserDirtyRef.current = true;
    lessonOverridesRef.current = {};
    setLessonOverrides({});
    saveStoredLessonOverrides({});

    showUndoToast({
      message: 'Clases restablecidas al horario oficial',
      onUndo: () => {
        isUserDirtyRef.current = true;
        setLessonOverrides(prev => {
          const restored = restoreLessonOverrideEntries(prev, previousOverrides);
          if (!restored) return prev;
          lessonOverridesRef.current = restored;
          saveStoredLessonOverrides(restored);
          return restored;
        });
      },
    });
  }, []);

  const handleResolveLessonDrift = useCallback((lesson, action) => {
    isUserDirtyRef.current = true;
    setLessonOverrides(prev => {
      const updated = resolveDrift(prev, lesson, action);
      saveStoredLessonOverrides(updated);
      return updated;
    });
  }, []);

  const handleSwapLessons = useCallback((lessonA, lessonB, options = {}) => {
    isUserDirtyRef.current = true;
    setLessonOverrides(prev => {
      const updated = swapLessons(prev, lessonA, lessonB, options);
      lessonOverridesRef.current = updated;
      saveStoredLessonOverrides(updated);
      return updated;
    });
    setCalendarSwapOrigin(null);
    setCalendarSwapTarget(null);
  }, []);

  const handleUnswapLesson = useCallback((lessonOrKey) => {
    const { previousEntries, nextOverrides } = captureLessonUnswap(
      lessonOverridesRef.current,
      lessonOrKey
    );
    if (!previousEntries) return null;

    isUserDirtyRef.current = true;
    lessonOverridesRef.current = nextOverrides;
    setLessonOverrides(nextOverrides);
    saveStoredLessonOverrides(nextOverrides);

    showUndoToast({
      message: 'Intercambio deshecho',
      onUndo: () => {
        isUserDirtyRef.current = true;
        setLessonOverrides(prev => {
          const restored = restoreLessonOverrideEntries(prev, previousEntries);
          if (!restored) return prev;
          lessonOverridesRef.current = restored;
          saveStoredLessonOverrides(restored);
          return restored;
        });
      },
    });

    return previousEntries;
  }, []);

  // ── Group and Subgroup management ──────────────────────────────────────────
  const addGroup = useCallback((c) => {
    updateActiveConfig(cfg => {
      const exists = cfg.selectedGroups.some(g => (g.uniqueId && g.uniqueId === c.uniqueId) || g.id === c.id);
      if (exists) return cfg;
      return {
        ...cfg,
        selectedGroups: [...cfg.selectedGroups, c]
      };
    });

    try {
      const isPwa = typeof window !== 'undefined' &&
        (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true);
      const plataforma = isPwa ? '📱 App Móvil (PWA)' : '🌐 Navegador Web';
      const { degree, language } = parseDegreeAndLanguage(c.longName, c.name);
      const groupCode = c.name;
      posthog.capture('student_group_active', {
        degree,
        language,
        group: groupCode,
        degree_and_group: `${degree} - ${groupCode}`,
        degree_language_group: `${degree} [${language}] (${groupCode})`,
        raw_degree: c.longName || c.name,
        is_pwa: isPwa,
        plataforma: plataforma,
        action: 'added',
      });
    } catch (_) {}
  }, [updateActiveConfig]);

  const removeGroup = useCallback((g, options = {}) => {
    const currentConfigs = configsRef.current;
    const targetConfig =
      currentConfigs.find(c => c.id === activeConfigIdRef.current) || currentConfigs[0];
    if (!targetConfig) return;

    const key = groupKey(g);
    const { snapshot, nextConfig } = captureGroupRemoval(targetConfig, g, key);
    if (!snapshot) return;

    const targetConfigId = targetConfig.id;
    isUserDirtyRef.current = true;
    setConfigs(prev => {
      const next = prev.map(c => (c.id === targetConfigId ? nextConfig : c));
      configsRef.current = next;
      return next;
    });

    if (options.withUndo) {
      showUndoToast({
        message: `Grupo ${g.name} eliminado`,
        onUndo: () => {
          isUserDirtyRef.current = true;
          setConfigs(prev => {
            const next = prev.map(c =>
              c.id === targetConfigId ? restoreGroupSnapshot(c, snapshot) : c
            );
            configsRef.current = next;
            return next;
          });
        },
      });
    }
  }, []);

  const toggleGroupDisabled = useCallback((gKey) => {
    updateActiveConfig(cfg => {
      const disabled = cfg.disabledGroupIds.includes(gKey);
      return {
        ...cfg,
        disabledGroupIds: disabled ? cfg.disabledGroupIds.filter(id => id !== gKey) : [...cfg.disabledGroupIds, gKey]
      };
    });
  }, [updateActiveConfig]);

  const toggleSubjectForGroup = useCallback((gKey, subjectId) => {
    updateActiveConfig(cfg => {
      const current = cfg.disabledSubjectsByGroup[gKey] || [];
      const next = current.includes(subjectId)
        ? current.filter(id => id !== subjectId)
        : [...current, subjectId];
      return {
        ...cfg,
        disabledSubjectsByGroup: {
          ...cfg.disabledSubjectsByGroup,
          [gKey]: next
        }
      };
    });
  }, [updateActiveConfig]);

  const toggleSubgroupForSubject = useCallback((gKey, subjectId, subKey) => {
    updateActiveConfig(cfg => {
      const groupSubgroups = cfg.disabledSubgroupsBySubject[gKey] || {};
      const currentSubDisabled = groupSubgroups[subjectId] || [];
      const nextSubDisabled = currentSubDisabled.includes(subKey)
        ? currentSubDisabled.filter(k => k !== subKey)
        : [...currentSubDisabled, subKey];

      return {
        ...cfg,
        disabledSubgroupsBySubject: {
          ...cfg.disabledSubgroupsBySubject,
          [gKey]: {
            ...groupSubgroups,
            [subjectId]: nextSubDisabled
          }
        }
      };
    });
  }, [updateActiveConfig]);

  const toggleAllSubgroupsForGroup = useCallback((gKey, enableAll) => {
    updateActiveConfig(cfg => {
      const groupSubgroups = cfg.disabledSubgroupsBySubject[gKey] || {};
      const nextGroupSubgroups = { ...groupSubgroups };
      const availableForGroup = availableSubgroupsBySubject[gKey] || {};

      Object.keys(availableForGroup).forEach(subjId => {
        if (enableAll) {
          nextGroupSubgroups[subjId] = [];
        } else {
          nextGroupSubgroups[subjId] = [...(availableForGroup[subjId] || [])];
        }
      });

      return {
        ...cfg,
        disabledSubgroupsBySubject: {
          ...cfg.disabledSubgroupsBySubject,
          [gKey]: nextGroupSubgroups
        }
      };
    });
  }, [updateActiveConfig, availableSubgroupsBySubject]);

  // ── Week navigation ────────────────────────────────────────────────────────

  const goToPrevWeek = useCallback(() => {
    setCurrentMonday(prev => {
      const d = new Date(prev);
      d.setDate(d.getDate() - 7);
      return d;
    });
  }, []);

  const goToNextWeek = useCallback(() => {
    setCurrentMonday(prev => {
      const d = new Date(prev);
      d.setDate(d.getDate() + 7);
      return d;
    });
  }, []);

  const handlePrevDay = useCallback(() => {
    const base = selectedDay || currentMonday;
    const targetDate = getPrevDayContextual(base, combinedTimetable);
    setSelectedDay(targetDate);
    const newMonday = getWeekMonday(targetDate);
    if (newMonday.getTime() !== currentMonday.getTime()) {
      setCurrentMonday(newMonday);
    }
  }, [selectedDay, currentMonday, combinedTimetable]);

  const handleNextDay = useCallback(() => {
    const base = selectedDay || currentMonday;
    const targetDate = getNextDayContextual(base, combinedTimetable);
    setSelectedDay(targetDate);
    const newMonday = getWeekMonday(targetDate);
    if (newMonday.getTime() !== currentMonday.getTime()) {
      setCurrentMonday(newMonday);
    }
  }, [selectedDay, currentMonday, combinedTimetable]);

  const calendarRef = useRef(null);
  const targetMondayRef = useRef(currentMonday);
  const targetDayRef = useRef(selectedDay || currentMonday);
  const pendingNavQueueRef = useRef([]);

  const handleSwipeCommit = useCallback((direction) => {
    pendingNavQueueRef.current = [];
    if (isDayView) {
      if (direction === 'next') handleNextDay();
      else handlePrevDay();
    } else {
      if (direction === 'next') goToNextWeek();
      else goToPrevWeek();
    }
  }, [isDayView, handleNextDay, handlePrevDay, goToNextWeek, goToPrevWeek]);

  const handleSlide = useCallback((direction) => {
    if (isDayView) {
      const base = targetDayRef.current || selectedDay || currentMonday;
      const targetDate = direction === 'next'
        ? getNextDayContextual(base, combinedTimetable)
        : getPrevDayContextual(base, combinedTimetable);

      targetDayRef.current = targetDate;

      // If a slide is already running, queue this transition cleanly
      if (calendarRef.current?.isSliding?.()) {
        if (pendingNavQueueRef.current.length < 3) {
          pendingNavQueueRef.current.push({ type: 'day', target: targetDate });
        }
        return;
      }

      if (calendarRef.current?.triggerSlideTo) {
        calendarRef.current.triggerSlideTo([targetDate], () => {
          setSelectedDay(targetDate);
          setCurrentMonday(getWeekMonday(targetDate));
        });
      } else {
        setSelectedDay(targetDate);
        setCurrentMonday(getWeekMonday(targetDate));
      }
    } else {
      const base = targetMondayRef.current || currentMonday;
      const targetMonday = new Date(base);
      if (direction === 'next') {
        targetMonday.setDate(targetMonday.getDate() + 7);
      } else {
        targetMonday.setDate(targetMonday.getDate() - 7);
      }

      targetMondayRef.current = targetMonday;

      // If a slide is already running, queue this transition cleanly
      if (calendarRef.current?.isSliding?.()) {
        if (pendingNavQueueRef.current.length < 3) {
          pendingNavQueueRef.current.push({ type: 'week', target: targetMonday });
        }
        return;
      }

      const targetWeekDates = getDynamicWeekDates(targetMonday, combinedTimetable);
      if (calendarRef.current?.triggerSlideTo) {
        calendarRef.current.triggerSlideTo(targetWeekDates, () => {
          setCurrentMonday(targetMonday);
        });
      } else {
        setCurrentMonday(targetMonday);
      }
    }
  }, [isDayView, selectedDay, currentMonday, combinedTimetable]);

  // Drain pending queued slides sequentially as each completes and state commits
  useEffect(() => {
    if (pendingNavQueueRef.current.length > 0) {
      const nextNav = pendingNavQueueRef.current.shift();
      if (nextNav.type === 'week') {
        const targetWeekDates = getDynamicWeekDates(nextNav.target, combinedTimetable);
        if (calendarRef.current?.triggerSlideTo) {
          calendarRef.current.triggerSlideTo(targetWeekDates, () => {
            setCurrentMonday(nextNav.target);
          });
        } else {
          setCurrentMonday(nextNav.target);
        }
      } else if (nextNav.type === 'day') {
        if (calendarRef.current?.triggerSlideTo) {
          calendarRef.current.triggerSlideTo([nextNav.target], () => {
            setSelectedDay(nextNav.target);
            setCurrentMonday(getWeekMonday(nextNav.target));
          });
        } else {
          setSelectedDay(nextNav.target);
          setCurrentMonday(getWeekMonday(nextNav.target));
        }
      }
    } else {
      targetMondayRef.current = currentMonday;
      targetDayRef.current = selectedDay || currentMonday;
    }
  }, [currentMonday, selectedDay, combinedTimetable]);

  const handleNavClick = useCallback((direction) => {
    handleSlide(direction);
  }, [handleSlide]);

  // Keyboard navigation on PC (ArrowLeft / ArrowRight / Escape)
  useEffect(() => {
    const handleKeyDown = (e) => {
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.isContentEditable) {
        return;
      }

      if (e.key === 'Escape') {
        if (calendarSwapOrigin) {
          setCalendarSwapOrigin(null);
          setCalendarSwapTarget(null);
          return;
        }
        if (activeLesson) {
          setActiveLesson(null);
          return;
        }
        if (showGroupSearch) {
          setShowGroupSearch(false);
          return;
        }
      }

      if (activeTab !== 'horarios' || activeLesson || showGroupSearch) {
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleNavClick('prev');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNavClick('next');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, activeLesson, showGroupSearch, calendarSwapOrigin, handleNavClick]);

  const handleSelectDay = useCallback((date) => {
    pendingNavQueueRef.current = [];
    targetDayRef.current = date;
    targetMondayRef.current = getWeekMonday(date);

    if (isDayView && selectedDay && isSameDay(selectedDay, date)) {
      setIsDayView(false);
      setSelectedDay(null);
    } else if (isDayView && selectedDay && !isSameDay(selectedDay, date)) {
      if (calendarRef.current?.triggerSlideTo) {
        calendarRef.current.triggerSlideTo([date], () => setSelectedDay(date));
      } else {
        setSelectedDay(date);
      }
    } else {
      setSelectedDay(date);
      setIsDayView(true);
    }
  }, [isDayView, selectedDay]);

  const handlePickDate = useCallback((pickedDate) => {
    pendingNavQueueRef.current = [];
    const date = new Date(pickedDate);
    date.setHours(0, 0, 0, 0);

    targetMondayRef.current = getWeekMonday(date);
    targetDayRef.current = date;

    const targetDates = isDayView ? [date] : getDynamicWeekDates(getWeekMonday(date), combinedTimetable);

    if (calendarRef.current?.triggerSlideTo) {
      calendarRef.current.triggerSlideTo(targetDates, () => {
        if (isDayView) {
          setSelectedDay(date);
          setCurrentMonday(getWeekMonday(date));
        } else {
          setCurrentMonday(getWeekMonday(date));
        }
      });
    } else {
      if (isDayView) {
        setSelectedDay(date);
        setCurrentMonday(getWeekMonday(date));
      } else {
        setCurrentMonday(getWeekMonday(date));
      }
    }
  }, [isDayView, combinedTimetable]);

  const displayedWeekDates = useMemo(
    () => (isDayView && selectedDay ? [selectedDay] : weekDates),
    [isDayView, selectedDay, weekDates]
  );

  const academicBounds = useMemo(() => getAcademicYearBounds(), []);
  const handleNavPrev = useCallback(() => handleNavClick('prev'), [handleNavClick]);
  const handleNavNext = useCallback(() => handleNavClick('next'), [handleNavClick]);
  const handleSwipeLeft = useCallback(() => handleSwipeCommit('next'), [handleSwipeCommit]);
  const handleSwipeRight = useCallback(() => handleSwipeCommit('prev'), [handleSwipeCommit]);

  // ── Render ────────────────────────────────────────────────────────────────
  if (!initDone) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="spinner" />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <Suspense fallback={null}>
        <TabUrlSync
          onTabChange={setActiveTab}
          onAuthPanelChange={setProfileInitialAuthPanel}
          onFeedbackTrigger={setFeedbackModalState}
        />
      </Suspense>
      {/* Content */}
      {activeTab === 'horarios' && (
        <>
          <WidgetsLaunchBanner
            hasSchedule={hadScheduleOnMount && (activeGroups.length > 0 || customEvents.length > 0)}
            isSwapModeActive={Boolean(calendarSwapOrigin)}
          />

          {(activeGroups.length > 0 || customEvents.length > 0) && (
            <WeekHeader
              weekDates={weekDates}
              prevWeekDates={prevWeekDates}
              nextWeekDates={nextWeekDates}
              selectedDay={selectedDay}
              isDayView={isDayView}
              onSelectDay={handleSelectDay}
              onPrevWeek={handleNavPrev}
              onNextWeek={handleNavNext}
              onPrevDay={handleNavPrev}
              onNextDay={handleNavNext}
              onPickDate={handlePickDate}
              minDate={academicBounds.minDate}
              maxDate={academicBounds.maxDate}
            />
          )}

          {calendarSwapOrigin && (() => {
            const originColorIdx = resolvedSubjectColors?.[calendarSwapOrigin.subjectIds?.[0]] ?? 0;
            const originColor = getSubjectColorStyle(originColorIdx, isDark);
            const originDateObj = (() => {
              if (!calendarSwapOrigin.date) return null;
              const y = Math.floor(calendarSwapOrigin.date / 10000);
              const m = Math.floor((calendarSwapOrigin.date % 10000) / 100) - 1;
              const d = calendarSwapOrigin.date % 100;
              return new Date(y, m, d);
            })();
            const dayName = originDateObj ? ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][originDateObj.getDay()] : '';

            return (
              <div className="swap-banner-wrap" aria-live="polite">
                <div className="swap-banner">
                  <div className="swap-banner-header">
                    <div className="swap-banner-badge">
                      <ArrowUpDown size={12} />
                      <span>Modo intercambio</span>
                    </div>
                    <button
                      type="button"
                      className="swap-banner-btn cancel-btn"
                      onClick={() => {
                        setCalendarSwapOrigin(null);
                        setCalendarSwapTarget(null);
                      }}
                      title="Cancelar intercambio"
                    >
                      <X size={13} />
                      <span>Cancelar</span>
                    </button>
                  </div>

                  <div className="swap-banner-text">
                    Pulsa en una clase del horario para intercambiar con:
                  </div>

                  <div className="swap-banner-origin-card">
                    <span
                      className="swap-banner-dot"
                      style={{
                        background: originColor.bg,
                        border: `1.5px solid ${originColor.border || 'currentColor'}`,
                      }}
                    />
                    <div className="swap-banner-origin-content">
                      <div className="swap-banner-origin-title">
                        {calendarSwapOrigin.subjects?.[0] || 'Clase'}
                      </div>
                      <div className="swap-banner-origin-meta">
                        {calendarSwapOrigin.type && (
                          <span className="swap-banner-type-tag">
                            {calendarSwapOrigin.type}
                          </span>
                        )}
                        <span className="swap-banner-time-tag">
                          {dayName ? `${dayName} ` : ''}{formatTime(calendarSwapOrigin.startTime)}–{formatTime(calendarSwapOrigin.endTime)}
                        </span>
                        {calendarSwapOrigin.rooms && calendarSwapOrigin.rooms.length > 0 && (
                          <span className="swap-banner-room-tag">
                            · {formatRooms(calendarSwapOrigin.rooms)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {loadingTimetable && activeGroups.length > 0 && (
            <div className="updating-pill" aria-live="polite">
              <div className="spinner" style={{ width: 14, height: 14, borderLeftColor: 'var(--accent)' }} />
              Actualizando...
            </div>
          )}

          {!loadingTimetable && activeGroups.length === 0 && customEvents.length === 0 && (
            selectedGroups.length === 0 ? (
              <WelcomeView
                onAddGroup={() => setShowGroupSearch(true)}
                onLoginClick={() => {
                  setProfileInitialAuthPanel('login');
                  setActiveTab('info');
                }}
                onCreateEvent={() => handleOpenNewEventModal()}
              />
            ) : (
              <div className="disabled-groups-state">
                <div className="disabled-groups-card">
                  <div style={{ color: 'var(--text-muted)', marginBottom: 14, display: 'flex', justifyContent: 'center' }}>
                    <Layers size={38} strokeWidth={1.5} />
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6 }}>
                    Todos tus grupos están desactivados
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 20 }}>
                    Tienes {selectedGroups.length} {selectedGroups.length === 1 ? 'grupo configurado' : 'grupos configurados'}, pero están apagados en Ajustes.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 9, width: '100%' }}>
                    <button
                      type="button"
                      className="welcome-btn-primary"
                      onClick={() => {
                        updateActiveConfig(cfg => ({ ...cfg, disabledGroupIds: [] }));
                      }}
                    >
                      Reactivar todos los grupos
                    </button>
                    <button
                      type="button"
                      className="welcome-btn-secondary"
                      onClick={() => setActiveTab('ajustes')}
                    >
                      Gestionar en Ajustes
                    </button>
                    <button
                      type="button"
                      className="welcome-btn-ghost"
                      onClick={() => handleOpenNewEventModal()}
                    >
                      + Crear evento personal
                    </button>
                  </div>
                </div>
              </div>
            )
          )}

          {(activeGroups.length > 0 || customEvents.length > 0) && (
            <WeekCalendar
              ref={calendarRef}
              lessons={combinedTimetable}
              customColors={activeConfig.customColors}
              onLessonClick={handleLessonClick}
              weekDates={displayedWeekDates}
              isDayView={isDayView}
              selectedDay={selectedDay}
              fullWeekDates={weekDates}
              prevWeekDates={prevWeekDates}
              nextWeekDates={nextWeekDates}
              isDark={isDark}
              canSwipeNext={canSwipeNext}
              canSwipePrev={canSwipePrev}
              onSwipeLeft={handleSwipeLeft}
              onSwipeRight={handleSwipeRight}
              onCellDoubleClick={handleCellDoubleClick}
              swapOriginLesson={calendarSwapOrigin}
            />
          )}

          {/* Floating Action Button (FAB) para crear eventos personales */}
          {(activeGroups.length > 0 || customEvents.length > 0) && (
            <button
              className="fab-add-event"
              onClick={() => handleOpenNewEventModal()}
              aria-label="Añadir evento personal"
              title="Añadir evento personal"
            >
              <Plus size={24} strokeWidth={2.5} />
            </button>
          )}
        </>
      )}

      {activeTab === 'ajustes' && (
        <SettingsView
          theme={theme}
          onThemeChange={setTheme}
          configs={configs}
          activeConfigId={activeConfigId}
          onSelectConfig={handleSelectConfig}
          onCreateConfig={handleCreateConfig}
          onRenameConfig={handleRenameConfig}
          onDuplicateConfig={handleDuplicateConfig}
          onDeleteConfig={handleDeleteConfig}

          onForceRefresh={forceRefreshTimetable}
          isRefreshingTimetable={loadingTimetable}
          hasActiveGroups={activeGroups.length > 0}
          lastTimetableUpdate={lastTimetableUpdate}
          timetableByGroup={timetableByGroup}
          availableSubgroupsBySubject={availableSubgroupsBySubject}

          showDimmedSubgroups={Boolean(activeConfig.showDimmedSubgroups)}
          onToggleShowDimmedSubgroups={toggleShowDimmedSubgroups}
          onToggleAllSubgroupsForGroup={toggleAllSubgroupsForGroup}
          onToggleGroupDisabled={toggleGroupDisabled}
          onToggleSubjectForGroup={toggleSubjectForGroup}
          onToggleSubgroupForSubject={toggleSubgroupForSubject}
          onRemoveGroup={(g) => removeGroup(g, { withUndo: true })}
          onAddGroup={() => setShowGroupSearch(true)}

          customColors={activeConfig.customColors || {}}
          resolvedSubjectColors={resolvedSubjectColors}
          onSetSubjectColor={handleSetSubjectColor}
          onResetSingleSubjectColor={handleResetSingleSubjectColor}
          onResetSubjectColors={handleResetSubjectColors}
          isDark={isDark}

          customEvents={customEvents}
          onCreateCustomEvent={() => {
            setEditingCustomEvent(null);
            setNewEventData(null);
            setShowNewEventModal(true);
          }}
          onEditCustomEvent={(evt) => {
            setEditingCustomEvent(evt);
          }}
          onDeleteCustomEvent={handleDeleteCustomEvent}
          lessonOverrides={lessonOverrides}
          timetable={combinedTimetable}
          onResetLessonOverride={handleRemoveLessonOverride}
          onResetAllLessonOverrides={handleResetAllLessonOverrides}
        />
      )}

      {activeTab === 'info' && (
        <ProfileView
          username={username}
          syncStatus={syncStatus}
          syncError={syncError}
          onRegister={handleRegister}
          onLogin={handleLogin}
          onLogout={handleLogout}
          initialAuthPanel={profileInitialAuthPanel}
          onLoginSuccess={() => setActiveTab('horarios')}
          feedbackModalOpen={feedbackModalState.open}
          onFeedbackModalOpenChange={(open) =>
            setFeedbackModalState((prev) => ({ ...prev, open }))
          }
          feedbackInitialSource={feedbackModalState.source}
          feedbackInitialOs={feedbackModalState.os}
          activeGroups={activeGroupNames}
          viewMode={isDayView ? 'day' : 'week'}
          theme={theme}
        />
      )}

      {/* Tab bar */}
      <nav className="tab-bar">
        <button
          className={`tab-btn${activeTab === 'ajustes' ? ' active' : ''}`}
          onClick={() => handleTabChange('ajustes')}
          id="tab-ajustes"
        >
          <span className="tab-icon" style={{ display: 'flex', alignItems: 'center' }}><SettingsIcon size={20} strokeWidth={2} /></span>
          <span className="tab-label">Ajustes</span>
        </button>
        <button
          className={`tab-btn${activeTab === 'horarios' ? ' active' : ''}`}
          onClick={() => handleTabChange('horarios')}
          id="tab-horarios"
        >
          <span className="tab-icon" style={{ display: 'flex', alignItems: 'center' }}><CalendarIcon size={20} strokeWidth={2} /></span>
          <span className="tab-label">Horarios</span>
        </button>
        <button
          className={`tab-btn${activeTab === 'info' ? ' active' : ''}`}
          onClick={() => handleTabChange('info')}
          id="tab-info"
        >
          <span className="tab-icon" style={{ display: 'flex', alignItems: 'center' }}><UserIcon size={20} strokeWidth={2} /></span>
          <span className="tab-label">Info</span>
        </button>
      </nav>

      {/* Modals */}
      {displayedActiveLesson && (
        <LessonModal
          lesson={displayedActiveLesson}
          isDark={isDark}
          onClose={() => setActiveLesson(null)}
          onToggleCancelled={handleToggleLessonCancelled}
          onOpenEdit={(lesson) => setEditingLesson(lesson)}
          onOpenSwap={(lesson) => {
            setActiveLesson(null);
            setCalendarSwapOrigin(lesson);
          }}
          onUnswap={handleUnswapLesson}
          onResetOverride={handleRemoveLessonOverride}
          onResolveDrift={handleResolveLessonDrift}
        />
      )}

      {editingLesson && (
        <EditLessonModal
          lesson={editingLesson}
          isDark={isDark}
          onSave={handleSaveLessonOverride}
          onResetOverride={handleRemoveLessonOverride}
          onClose={() => setEditingLesson(null)}
        />
      )}

      {calendarSwapOrigin && calendarSwapTarget && (
        <SwapLessonModal
          key={`${calendarSwapOrigin.lessonKey || calendarSwapOrigin.id}_${calendarSwapTarget.lessonKey || calendarSwapTarget.id}`}
          lesson={calendarSwapOrigin}
          targetLesson={calendarSwapTarget}
          onSelectAnother={() => {
            setCalendarSwapTarget(null);
          }}
          onSwap={handleSwapLessons}
          onClose={() => {
            setCalendarSwapOrigin(null);
            setCalendarSwapTarget(null);
          }}
          isDark={isDark}
        />
      )}

      {selectedCustomEvent && !editingCustomEvent && (
        <CustomEventDetailModal
          event={selectedCustomEvent}
          isDark={isDark}
          onEdit={() => {
            const evt = selectedCustomEvent;
            setSelectedCustomEvent(null);
            setEditingCustomEvent(evt);
          }}
          onDelete={handleDeleteCustomEvent}
          onClose={() => setSelectedCustomEvent(null)}
        />
      )}

      {(showNewEventModal || editingCustomEvent) && (
        <CustomEventModal
          event={editingCustomEvent}
          targetDate={editingCustomEvent ? undefined : newEventData?.date}
          initialStartTimeStr={newEventData?.startTimeStr}
          initialEndTimeStr={newEventData?.endTimeStr}
          suggestedColor={suggestedEventColor}
          onSave={handleSaveCustomEvent}
          onDelete={handleDeleteCustomEvent}
          onClose={() => {
            setShowNewEventModal(false);
            setEditingCustomEvent(null);
            setNewEventData(null);
          }}
          isDark={isDark}
        />
      )}

      {showGroupSearch && (
        <GroupSearch
          allClasses={allClasses}
          selectedGroups={selectedGroups}
          onAdd={addGroup}
          onRemove={removeGroup}
          onClose={() => setShowGroupSearch(false)}
        />
      )}
    </div>
  );
}
