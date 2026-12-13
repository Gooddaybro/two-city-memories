import { CLOUD_CONFIG } from '../data/cloud-config.js';
import {
  validateClaimPasscode,
  isPrivateAccessGranted,
  computeCloudSyncFingerprint,
  applyCloudSyncDraft
} from './utils/stage3-logic.js';
import { createSseParser, deriveAgentBaseUrl } from './utils/stage4-agent-logic.js';
import {
  ACTIVE_SYNC_INTERVAL_MS,
  IDLE_SYNC_INTERVAL_MS,
  computeAdaptivePollInterval
} from './utils/stage5-signal-logic.js';
import { normalizeState } from './schema.js';

const IDENTITY_KEY = 'two_city_identity_v1';
const CUSTOM_API_KEY = 'two_city_cloud_api_override_v1';
const CUSTOM_AGENT_API_KEY = 'two_city_agent_api_override_v1';
const DEFAULT_POLL_INTERVAL_MS = IDLE_SYNC_INTERVAL_MS;

export class CloudBridge {
  constructor(store) {
    this.store = store;
    this.identity = this.#loadIdentity();
    this.syncListeners = new Set();
    this.lastSyncAt = null;
    this.online = false;
    this.authExpired = false;
    this.hasPaginatedHistory = false;
    this._syncPromise = null;
    this._pollTimer = null;
    this._pollIntervalMs = DEFAULT_POLL_INTERVAL_MS;
    this._lastActivityAt = 0;
    this._autoSyncActive = false;
    this._lifecycleBound = false;
  }

  getApiBaseUrl() {
    let override = '';
    try {
      override = window.localStorage.getItem(CUSTOM_API_KEY) || '';
    } catch {
      override = '';
    }
    const raw = (override || CLOUD_CONFIG.apiBaseUrl || '').trim();
    return raw.replace(/\/+$/, '');
  }

  isCloudConfigured() {
    return Boolean(this.getApiBaseUrl());
  }

  getAgentBaseUrl() {
    let override = '';
    try {
      override = window.localStorage.getItem(CUSTOM_AGENT_API_KEY) || '';
    } catch {
      override = '';
    }
    return deriveAgentBaseUrl({
      apiBaseUrl: this.getApiBaseUrl(),
      agentBaseUrl: override || CLOUD_CONFIG.agentBaseUrl || ''
    });
  }

  isAgentConfigured() {
    return Boolean(this.getAgentBaseUrl());
  }

  getRoutineBaseUrl() {
    const apiBase = this.getApiBaseUrl();
    if (!apiBase) return '';
    return apiBase.replace(/\/two-city-api$/, '/two-city-routine');
  }

  async #requestRoutine(path, options = {}) {
    const base = this.getRoutineBaseUrl();
    if (!base) throw new Error('Routine API not configured');
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (this.identity?.token) {
      headers.Authorization = `Bearer ${this.identity.token}`;
    }
    const resp = await fetch(`${base}${path}`, { ...options, headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.error || `日课同步失败 (${resp.status})`);
    }
    return data;
  }

  getIdentity() {
    return this.identity;
  }

  isPrivateUnlocked() {
    return isPrivateAccessGranted({
      cloudConfigured: this.isCloudConfigured(),
      identity: this.identity
    });
  }

  #loadIdentity() {
    try {
      const raw = window.localStorage.getItem(IDENTITY_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || (parsed.partner !== 'beijing' && parsed.partner !== 'lyg')) {
        return null;
      }
      // If cloud sync is now enabled, discard stale local-only identity that lacks an HMAC token
      if (this.isCloudConfigured() && !parsed.token) {
        window.localStorage.removeItem(IDENTITY_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  #saveIdentity(identity) {
    this.identity = identity;
    try {
      if (identity) {
        window.localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
      } else {
        window.localStorage.removeItem(IDENTITY_KEY);
      }
    } catch {
      // Ignore private-mode storage error
    }
    this.#notifyStatus();
  }

  logout({ clearPrivate = true, expired = false } = {}) {
    this.online = false;
    this.lastSyncAt = null;
    this.authExpired = Boolean(expired);
    this.hasPaginatedHistory = false;
    if (clearPrivate && this.isCloudConfigured()) {
      this.store.clearPrivateCache?.();
    }
    this.#saveIdentity(null);
  }

  onStatusChange(fn) {
    this.syncListeners.add(fn);
    return () => this.syncListeners.delete(fn);
  }

  #notifyStatus() {
    const status = {
      identity: this.identity,
      cloudConfigured: this.isCloudConfigured(),
      privateUnlocked: this.isPrivateUnlocked(),
      online: this.online,
      lastSyncAt: this.lastSyncAt,
      authExpired: this.authExpired
    };
    for (const fn of this.syncListeners) fn(status);
  }

  async #request(path, options = {}) {
    const base = this.getApiBaseUrl();
    if (!base) throw new Error('Cloud API not configured');
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (this.identity?.token) {
      headers.Authorization = `Bearer ${this.identity.token}`;
    }
    const resp = await fetch(`${base}${path}`, { ...options, headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const isAuthEndpoint = path === '/auth/claim' || path === '/auth/verify';
      if (resp.status === 401 && !isAuthEndpoint && this.identity?.token) {
        this.logout({ clearPrivate: true, expired: true });
      }
      throw new Error(data?.error || `云端请求失败 (${resp.status})`);
    }
    return data;
  }

  async verifyPasscode(passcode) {
    const code = String(passcode ?? '').trim();
    if (!code) throw new Error('请输入密码');
    if (!this.isCloudConfigured()) {
      const expected = String(this.store.getState().couple.passcode || '').trim();
      if (!expected || code !== expected) {
        throw new Error('密码错误，请重试');
      }
      return { ok: true, mode: 'local' };
    }

    await this.#request('/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ passcode: code })
    });
    return { ok: true, mode: 'cloud' };
  }

  async claimIdentity(partner, passcode) {
    const expected = this.store.getState().couple.passcode || '';
    if (!this.isCloudConfigured()) {
      const check = validateClaimPasscode(partner, passcode, expected);
      if (!check.ok) throw new Error(check.error);
      this.authExpired = false;
      this.#saveIdentity({ partner, token: '', mode: 'local', claimedAt: new Date().toISOString() });
      return { ok: true, mode: 'local', partner };
    }

    const res = await this.#request('/auth/claim', {
      method: 'POST',
      body: JSON.stringify({ partner, passcode })
    });
    this.authExpired = false;
    this.online = true;
    this.#saveIdentity({
      partner: res.partner,
      token: res.token,
      mode: 'cloud',
      claimedAt: new Date().toISOString()
    });
    return { ok: true, mode: 'cloud', partner: res.partner };
  }

  async syncFromCloud() {
    if (!this.isCloudConfigured()) {
      this.#notifyStatus();
      return false;
    }
    if (!this.identity?.token) {
      this.online = false;
      this.#notifyStatus();
      return false;
    }
    if (this._syncPromise) {
      return this._syncPromise;
    }

    this._syncPromise = (async () => {
      try {
        const [data, routineResp] = await Promise.all([
          this.#request('/sync', { method: 'GET' }),
          this.#requestRoutine('/sync', { method: 'GET' }).catch(() => null)
        ]);
        if (routineResp?.routine && typeof routineResp.routine === 'object') {
          data.routine = routineResp.routine;
        }
        if (data.refreshedToken && this.identity) {
          this.#saveIdentity({
            ...this.identity,
            token: data.refreshedToken,
            refreshedAt: new Date().toISOString()
          });
        }

        const currentState = this.store.getState();
        const candidateDraft = JSON.parse(JSON.stringify(currentState));
        applyCloudSyncDraft(candidateDraft, data, { preserveOlder: this.hasPaginatedHistory });
        const normalizedCandidate = normalizeState(candidateDraft);

        const changed =
          computeCloudSyncFingerprint(currentState) !==
          computeCloudSyncFingerprint(normalizedCandidate);

        if (changed) {
          this.store.update((draft) => {
            applyCloudSyncDraft(draft, data, { preserveOlder: this.hasPaginatedHistory });
          });
        }

        const wasOnline = this.online;
        this.online = true;
        this.authExpired = false;
        this.lastSyncAt = new Date().toISOString();
        if (!wasOnline || changed) {
          this.#notifyStatus();
        }
        return true;
      } catch {
        const wasOnline = this.online;
        this.online = false;
        if (wasOnline) {
          this.#notifyStatus();
        }
        return false;
      } finally {
        this._syncPromise = null;
      }
    })();

    return this._syncPromise;
  }

  markActive() {
    this._lastActivityAt = Date.now();
    if (this._autoSyncActive) {
      this.#scheduleNextPoll();
    }
  }

  getCurrentPollIntervalMs() {
    return computeAdaptivePollInterval({
      nowMs: Date.now(),
      lastActivityAtMs: this._lastActivityAt,
      activeIntervalMs: ACTIVE_SYNC_INTERVAL_MS,
      idleIntervalMs: this._pollIntervalMs
    });
  }

  #scheduleNextPoll() {
    if (this._pollTimer) {
      window.clearTimeout(this._pollTimer);
      this._pollTimer = null;
    }
    if (!this._autoSyncActive) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;

    const delay = this.getCurrentPollIntervalMs();
    this._pollTimer = window.setTimeout(async () => {
      this._pollTimer = null;
      if (
        this._autoSyncActive &&
        document.visibilityState === 'visible' &&
        navigator.onLine !== false &&
        this.isPrivateUnlocked()
      ) {
        await this.syncFromCloud();
      }
      if (this._autoSyncActive && document.visibilityState === 'visible') {
        this.#scheduleNextPoll();
      }
    }, delay);
  }

  startAutoSync(intervalMs = DEFAULT_POLL_INTERVAL_MS) {
    if (!this.isCloudConfigured()) return;
    this._pollIntervalMs = Math.max(15_000, Number(intervalMs) || DEFAULT_POLL_INTERVAL_MS);
    this._autoSyncActive = true;

    if (this.isPrivateUnlocked()) {
      this.syncFromCloud();
    }
    this.#scheduleNextPoll();

    if (!this._lifecycleBound && typeof document !== 'undefined') {
      this._lifecycleBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this._lastActivityAt = Date.now();
          if (this.isPrivateUnlocked()) {
            this.syncFromCloud();
          }
          if (this._autoSyncActive) {
            this.#scheduleNextPoll();
          }
        } else if (this._pollTimer) {
          window.clearTimeout(this._pollTimer);
          this._pollTimer = null;
        }
      });
      window.addEventListener('online', () => {
        if (document.visibilityState === 'visible' && this.isPrivateUnlocked()) {
          this.markActive();
          this.syncFromCloud();
        }
      });
    }
  }

  stopAutoSync() {
    this._autoSyncActive = false;
    if (this._pollTimer) {
      window.clearTimeout(this._pollTimer);
      this._pollTimer = null;
    }
  }

  async fetchSignalsPage({ before = '', limit = 30, from = '', q = '', sid = '' } = {}) {
    if (!this.isCloudConfigured() || !this.identity?.token) {
      return { localOnly: true, signals: [], hasMore: false, nextCursor: null };
    }
    const qs = new URLSearchParams();
    if (sid) {
      qs.set('sid', String(sid));
    } else {
      if (before) qs.set('before', String(before));
      if (limit) qs.set('limit', String(limit));
      if (from === 'beijing' || from === 'lyg') qs.set('from', from);
      if (q) qs.set('q', String(q).trim().slice(0, 30));
    }
    this.markActive();
    const queryStr = qs.toString();
    return this.#request(`/signals${queryStr ? `?${queryStr}` : ''}`, { method: 'GET' });
  }

  async pushNextMeet(nextMeet) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/settings/next-meet', { method: 'POST', body: JSON.stringify(nextMeet) });
  }

  async pushMood(moodPayload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/mood', { method: 'POST', body: JSON.stringify(moodPayload) });
  }

  async pushSignal(signalPayload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    this.markActive();
    return this.#request('/signals', { method: 'POST', body: JSON.stringify(signalPayload) });
  }

  async uploadSignalImage({ blob, mimeType = 'image/jpeg' }) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    const signed = await this.#request('/signals/upload-url', {
      method: 'POST',
      body: JSON.stringify({ mimeType })
    });
    const uploadResp = await fetch(signed.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': signed.contentType || mimeType || 'image/jpeg',
        'x-upsert': 'false'
      },
      body: blob
    });
    if (!uploadResp.ok) {
      throw new Error(`附图上传失败 (${uploadResp.status})`);
    }
    return { ok: true, id: signed.id, storagePath: signed.storagePath };
  }

  async recallSignal(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    this.markActive();
    return this.#request('/signals/recall', { method: 'POST', body: JSON.stringify({ id }) });
  }

  async reactToSignal(id, emoji) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    this.markActive();
    return this.#request('/signals/react', { method: 'POST', body: JSON.stringify({ id, emoji }) });
  }

  async markSignalsRead(upTo = '') {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/signals/read', {
      method: 'POST',
      body: JSON.stringify(upTo ? { upTo } : {})
    });
  }

  async saveSignalPresets(presets) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true, customPresets: presets };
    return this.#request('/settings/signal-presets', {
      method: 'POST',
      body: JSON.stringify({ presets })
    });
  }

  async scheduleSignal(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    this.markActive();
    return this.#request('/signals/schedule', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async cancelScheduledSignal(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request(`/signals/schedule/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async fetchShortcutTokenStatus() {
    if (!this.isCloudConfigured() || !this.identity?.token) {
      return {
        localOnly: true,
        configured: false,
        prefix: '',
        createdAt: null,
        lastUsedAt: null,
        schemaMigrated: true
      };
    }
    return this.#request('/auth/shortcut-token', { method: 'GET' });
  }

  async rotateShortcutToken() {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/auth/shortcut-token', {
      method: 'POST',
      body: JSON.stringify({})
    });
  }

  async revokeShortcutToken() {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/auth/shortcut-token', { method: 'DELETE' });
  }

  async pushHugBack(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    this.markActive();
    return this.#request('/signals/hug', { method: 'POST', body: JSON.stringify({ id }) });
  }

  async pushWishAdd(wish) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/wishes', { method: 'POST', body: JSON.stringify(wish) });
  }

  async pushWishToggle(wish) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/wishes/toggle', { method: 'POST', body: JSON.stringify(wish) });
  }

  async pushWishDelete(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request(`/wishes/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async uploadWishPhoto({ blob, mimeType = 'image/jpeg' }) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    const signed = await this.#request('/wishes/upload-url', {
      method: 'POST',
      body: JSON.stringify({ mimeType })
    });
    const uploadResp = await fetch(signed.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': signed.contentType || mimeType || 'image/jpeg',
        'x-upsert': 'false'
      },
      body: blob
    });
    if (!uploadResp.ok) {
      throw new Error(`心愿打卡照片上传失败 (${uploadResp.status})`);
    }
    return { ok: true, id: signed.id, storagePath: signed.storagePath };
  }

  async pushTicketAdd(ticket) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/tickets', { method: 'POST', body: JSON.stringify(ticket) });
  }

  async pushTicketToggle(ticket) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/tickets/toggle', { method: 'POST', body: JSON.stringify(ticket) });
  }

  async pushTicketDelete(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request(`/tickets/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async pushProfileUpdate(profilePatch) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/settings/profile', { method: 'POST', body: JSON.stringify(profilePatch) });
  }

  async pushMilestoneAdd(milestone) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/milestones', { method: 'POST', body: JSON.stringify(milestone) });
  }

  async pushMilestoneDelete(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request(`/milestones/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async submitDailyQaAnswer(answer) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    this.markActive();
    return this.#request('/daily-qa/answer', { method: 'POST', body: JSON.stringify({ answer }) });
  }

  async createShopTask(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/shop/tasks', { method: 'POST', body: JSON.stringify(payload) });
  }

  async completeShopTask(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    this.markActive();
    return this.#request('/shop/tasks/complete', { method: 'POST', body: JSON.stringify({ id }) });
  }

  async deleteShopTask(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request(`/shop/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async createShopCoupon(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/shop/coupons', { method: 'POST', body: JSON.stringify(payload) });
  }

  async deleteShopCoupon(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request(`/shop/coupons/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async redeemShopCoupon(couponId, note = '') {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    this.markActive();
    return this.#request('/shop/redeem', { method: 'POST', body: JSON.stringify({ couponId, note }) });
  }

  async useShopRedemption(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/shop/redemptions/use', { method: 'POST', body: JSON.stringify({ id }) });
  }

  async pushCapsuleCreate(capsule) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/capsules', { method: 'POST', body: JSON.stringify(capsule) });
  }

  async pushCapsuleOpen(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/capsules/open', { method: 'POST', body: JSON.stringify({ id }) });
  }

  async pushCapsuleReceipt(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/capsules/receipt', { method: 'POST', body: JSON.stringify(payload) });
  }

  async pushLetterUpdate(author, text) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/letters/update', { method: 'POST', body: JSON.stringify({ author, text }) });
  }

  async pushLetterReceipt(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request('/letters/receipt', { method: 'POST', body: JSON.stringify(payload) });
  }

  async uploadCloudPhoto({ blob, mimeType, city, date, title, caption }) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };

    const signed = await this.#request('/photos/upload-url', {
      method: 'POST',
      body: JSON.stringify({ mimeType })
    });

    const uploadResp = await fetch(signed.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': signed.contentType || mimeType || 'image/webp',
        'x-upsert': 'false'
      },
      body: blob
    });
    if (!uploadResp.ok) {
      throw new Error(`云端照片上传失败 (${uploadResp.status})`);
    }

    return this.#request('/photos', {
      method: 'POST',
      body: JSON.stringify({
        id: signed.id,
        storagePath: signed.storagePath,
        city,
        date,
        title,
        caption
      })
    });
  }

  async deleteCloudPhoto(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#request(`/photos/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async #agentRequest(path, options = {}) {
    const base = this.getAgentBaseUrl();
    if (!base) throw new Error('AI 助手服务地址未配置');
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (this.identity?.token) {
      headers.Authorization = `Bearer ${this.identity.token}`;
    }
    const resp = await fetch(`${base}${path}`, { ...options, headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data?.error || `小邮差请求失败 (${resp.status})`);
      err.status = resp.status;
      err.code = data?.code || '';
      err.quota = data?.quota || null;
      throw err;
    }
    return data;
  }

  async fetchAgentHealth() {
    return this.#agentRequest('/health', { method: 'GET' });
  }

  async fetchAgentHistory() {
    if (!this.isAgentConfigured() || !this.identity?.token) {
      return { ok: false, messages: [], quota: null };
    }
    return this.#agentRequest('/history', { method: 'GET' });
  }

  async clearAgentHistory() {
    if (!this.isAgentConfigured() || !this.identity?.token) return { ok: false };
    return this.#agentRequest('/history', { method: 'DELETE' });
  }

  async updateAgentActionStatus(payload) {
    if (!this.isAgentConfigured() || !this.identity?.token) return { ok: false };
    return this.#agentRequest('/history/action-status', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async streamAgentChat({ message, clientContext, onEvent, signal } = {}) {
    const base = this.getAgentBaseUrl();
    if (!base) throw new Error('AI 助手服务地址未配置');
    if (!this.identity?.token) {
      throw new Error('请先认领「小狗」或「小猪」身份后再和双城小邮差对话');
    }

    const resp = await fetch(`${base}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.identity.token}`
      },
      body: JSON.stringify({ message, clientContext }),
      signal
    });

    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      const err = new Error(data?.error || `小邮差暂时不可用 (${resp.status})`);
      err.status = resp.status;
      err.code = data?.code || '';
      err.quota = data?.quota || null;
      throw err;
    }

    if (!resp.body) {
      throw new Error('当前浏览器不支持流式响应');
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    const parser = createSseParser((evt) => onEvent?.(evt));

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
    parser.flush();
  }

  async pushRoutineSchedule(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#requestRoutine('/routine/schedule', { method: 'POST', body: JSON.stringify(payload) });
  }

  async pushRoutineTaskSave(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#requestRoutine('/routine/tasks', { method: 'POST', body: JSON.stringify(payload) });
  }

  async pushRoutineTaskDelete(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#requestRoutine(`/routine/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async pushRoutineCheckin(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#requestRoutine('/routine/checkin', { method: 'POST', body: JSON.stringify(payload) });
  }

  async pushRoutineNoteCreate(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#requestRoutine('/routine/notes', { method: 'POST', body: JSON.stringify(payload) });
  }

  async pushRoutineNoteDelete(id) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#requestRoutine(`/routine/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async pushRoutineTestPush(payload) {
    if (!this.isCloudConfigured() || !this.identity?.token) return { localOnly: true };
    return this.#requestRoutine('/routine/test-push', { method: 'POST', body: JSON.stringify(payload) });
  }
}
