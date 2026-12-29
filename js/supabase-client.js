/**
 * Supabase Client Integration & Auth/Connection Manager
 * Connects directly to Supabase Cloud using the public publishable key
 * and authenticated user JWTs. Row Level Security (RLS) is strictly enforced.
 * No privileged server-side proxy or service-role key is used.
 */

const ALLOWED_ROLES = ['admin', 'resident', 'security', 'staff'];

const SupabaseConfig = {
  URL_KEY: 'aura_supabase_url',
  ANON_KEY: 'aura_supabase_anon_key',

  // Public client configuration (safe for browser use with RLS enabled)
  DEFAULT_URL: 'https://nihqzuhwutjsrkaiinto.supabase.co',
  DEFAULT_ANON_KEY: 'sb_publishable_hiCZzlZ-KmoHaaO7Cf35pg_-j6BQP5k',

  getConfig() {
    return {
      url: localStorage.getItem(this.URL_KEY) || this.DEFAULT_URL,
      anonKey: localStorage.getItem(this.ANON_KEY) || this.DEFAULT_ANON_KEY
    };
  },

  isConnected() {
    const config = this.getConfig();
    return Boolean(config.url && config.anonKey);
  },

  saveConfig(url, anonKey) {
    if (!url || !anonKey) {
      throw new Error('Both Supabase URL and Publishable Public Key are required.');
    }

    const trimmedKey = anonKey.trim();

    // Security Check: Guard against service_role / secret keys on client side!
    if (trimmedKey.startsWith('sb_secret_') || trimmedKey.toLowerCase().includes('service_role')) {
      throw new Error('SECURITY VIOLATION: Never enter your Secret / Service Role Key into browser frontend code. Please use the Public Publishable Key ("sb_publishable_..." or "anon") only!');
    }

    // Legacy JWT check if applicable
    if (trimmedKey.includes('.')) {
      try {
        const payload = JSON.parse(atob(trimmedKey.split('.')[1]));
        if (payload.role === 'service_role') {
          throw new Error('SECURITY VIOLATION: Never enter your SUPABASE_SERVICE_ROLE_KEY into browser frontend code. Please use the public "anon" key only!');
        }
      } catch (e) {
        if (e.message.includes('SECURITY VIOLATION')) throw e;
      }
    }

    localStorage.setItem(this.URL_KEY, url.trim().replace(/\/+$/, ''));
    localStorage.setItem(this.ANON_KEY, trimmedKey);
    SupabaseService.init();
    return true;
  },

  clearConfig() {
    localStorage.removeItem(this.URL_KEY);
    localStorage.removeItem(this.ANON_KEY);
    SupabaseService.client = null;
    SupabaseService.accessToken = null;
  }
};

const SupabaseService = {
  client: null,
  isLive: false,
  tablesExist: false,
  backendDbConnected: false,
  lastSyncAt: null,
  accessToken: null,
  currentSession: null,

  init() {
    const { url, anonKey } = SupabaseConfig.getConfig();
    if (!url || !anonKey) {
      this.client = null;
      this.isLive = false;
      this.accessToken = null;
      this.currentSession = null;
      return;
    }

    try {
      if (window.supabase && typeof window.supabase.createClient === 'function') {
        this.client = window.supabase.createClient(url, anonKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true
          }
        });
      }
      this.isLive = true;
    } catch (e) {
      console.warn('Supabase JS initialization warning:', e);
      this.isLive = Boolean(this.client);
    }
  },

  async checkBackendStatus() {
    try {
      const resp = await fetch('/api/status', { method: 'GET', cache: 'no-store' });
      if (!resp.ok) {
        this.backendDbConnected = false;
        return false;
      }
      const data = await resp.json();
      this.backendDbConnected = Boolean(data && data.db_connected);
      return this.backendDbConnected;
    } catch (e) {
      this.backendDbConnected = false;
      return false;
    }
  },

  _num(val, fallback = 0) {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  },

  _normalizeSyncedData(raw) {
    const arr = (k) => Array.isArray(raw[k]) ? raw[k] : [];
    return {
      blocks: arr('blocks'),
      flats: arr('flats').map(f => ({
        ...f,
        square_footage: this._num(f.square_footage),
        current_arrears: this._num(f.current_arrears)
      })),
      residents: arr('residents'),
      vehicles: arr('vehicles'),
      maintenance_bills: arr('maintenance_bills').map(b => ({
        ...b,
        base_charge: this._num(b.base_charge),
        utility_sinking_fund: this._num(b.utility_sinking_fund),
        arrears_amount: this._num(b.arrears_amount),
        total_amount: this._num(b.total_amount),
        paid_amount: this._num(b.paid_amount)
      })),
      payments: arr('payments').map(p => ({
        ...p,
        amount_paid: this._num(p.amount_paid)
      })),
      audit_transactions: arr('audit_transactions'),
      maintenance_staff: arr('maintenance_staff'),
      staff_shifts: arr('staff_shifts'),
      complaints: arr('complaints'),
      visitor_logs: arr('visitor_logs'),
      amenity_bookings: arr('amenity_bookings').map(ab => ({
        ...ab,
        guest_count: this._num(ab.guest_count, 1),
        booking_fee: this._num(ab.booking_fee)
      }))
    };
  },

  _resolveResidentBinding() {
    if (!Array.isArray(State.data.residents) || !Array.isArray(State.data.flats)) return;
    const existsRes = State.data.residents.some(r => r.id === State.currentResidentId);
    const existsFlat = State.data.flats.some(f => f.id === State.currentUserFlat);
    if (existsRes && existsFlat) return;

    const preferredFlat = State.data.flats.find(f => f.flat_number === 'A-402');
    const matchedResident = (preferredFlat && State.data.residents.find(r => r.flat_id === preferredFlat.id))
      || State.data.residents.find(r => Boolean(r.flat_id))
      || State.data.residents[0]
      || null;

    if (matchedResident) {
      State.currentResidentId = matchedResident.id;
      State.currentUserFlat = matchedResident.flat_id || null;
    }
  },

  async syncFromBackend() {
    const resp = await fetch('/api/db/sync', { method: 'GET', cache: 'no-store' });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || !body || !body.connected || !body.data) {
      this.backendDbConnected = false;
      throw new Error((body && body.error) || `Backend sync failed (HTTP ${resp.status})`);
    }

    const normalized = this._normalizeSyncedData(body.data);
    Object.keys(normalized).forEach(k => {
      if (Array.isArray(body.data[k])) {
        State.data[k] = normalized[k];
      }
    });

    this.backendDbConnected = true;
    this.tablesExist = true;
    this.lastSyncAt = body.synced_at || new Date().toISOString();
    this._resolveResidentBinding();
    State.save();

    if (window.App && typeof window.App.renderHeaderAndBadges === 'function') {
      window.App.renderHeaderAndBadges();
    }
    return true;
  },

  async _backendRequest(method, path, payload = null) {
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store'
    };
    if (payload !== null) {
      opts.body = JSON.stringify(payload);
    }
    const resp = await fetch(path, opts);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error((data && data.error) || `Database request failed (HTTP ${resp.status})`);
    }
    return data;
  },

  fetchDefaulters(threshold = 0) {
    return this._backendRequest('GET', `/api/db/defaulters?threshold=${encodeURIComponent(threshold)}`);
  },

  recordPayment(payload) {
    return this._backendRequest('POST', '/api/db/payments', payload);
  },

  generateBills(payload) {
    return this._backendRequest('POST', '/api/db/billing/generate', payload);
  },

  createComplaint(payload) {
    return this._backendRequest('POST', '/api/db/complaints', payload);
  },

  updateComplaint(id, payload) {
    return this._backendRequest('PATCH', `/api/db/complaints/${encodeURIComponent(id)}`, payload);
  },

  createVisitor(payload) {
    return this._backendRequest('POST', '/api/db/visitors', payload);
  },

  checkoutVisitor(id) {
    return this._backendRequest('PATCH', `/api/db/visitors/${encodeURIComponent(id)}/checkout`, {});
  },

  createBooking(payload) {
    return this._backendRequest('POST', '/api/db/bookings', payload);
  },

  createResident(payload) {
    return this._backendRequest('POST', '/api/db/residents', payload);
  },

  createVehicle(payload) {
    return this._backendRequest('POST', '/api/db/vehicles', payload);
  },

  createShift(payload) {
    return this._backendRequest('POST', '/api/db/shifts', payload);
  },

  updateShift(id, payload) {
    return this._backendRequest('PATCH', `/api/db/shifts/${encodeURIComponent(id)}`, payload);
  },

  /**
   * Resolves the authenticated role strictly from trusted server-controlled
   * app_metadata (never from user_metadata or client-editable state).
   * Defaults to least-privilege 'resident' if missing or unrecognized.
   */
  getRoleFromUser(user) {
    const rawRole = (user && user.app_metadata && user.app_metadata.role)
      ? String(user.app_metadata.role).trim().toLowerCase()
      : '';
    if (rawRole === 'maintenance') return 'staff';
    if (ALLOWED_ROLES.includes(rawRole)) return rawRole;
    return 'resident';
  },

  async getSession() {
    if (!this.client || !this.client.auth) return null;
    const { data, error } = await this.client.auth.getSession();
    if (error) {
      console.warn('Session check error:', error.message);
      this.currentSession = null;
      this.accessToken = null;
      return null;
    }
    this.currentSession = data ? data.session : null;
    this.accessToken = this.currentSession ? this.currentSession.access_token : null;
    return this.currentSession;
  },

  onAuthStateChange(callback) {
    if (!this.client || !this.client.auth) return null;
    const { data } = this.client.auth.onAuthStateChange((event, session) => {
      this.currentSession = session || null;
      this.accessToken = session ? session.access_token : null;
      if (typeof callback === 'function') callback(event, session);
    });
    return data && data.subscription ? data.subscription : null;
  },

  async signIn(email, password) {
    if (!this.client || !this.client.auth) {
      throw new Error('Supabase Auth SDK is not available. Please check your connection and reload.');
    }
    const { data, error } = await this.client.auth.signInWithPassword({
      email: String(email || '').trim(),
      password: String(password || '')
    });
    if (error) {
      throw new Error(error.message || 'Invalid email or password.');
    }
    this.currentSession = data.session || null;
    this.accessToken = this.currentSession ? this.currentSession.access_token : null;
    return data;
  },

  async signUp({ email, password, fullName, flatNumber, residentType }) {
    if (!this.client || !this.client.auth) {
      throw new Error('Supabase Auth SDK is not available. Please check your connection and reload.');
    }
    const { data, error } = await this.client.auth.signUp({
      email: String(email || '').trim(),
      password: String(password || ''),
      options: {
        data: {
          full_name: String(fullName || '').trim(),
          flat_number: String(flatNumber || '').trim(),
          resident_type: String(residentType || 'OWNER').trim()
        }
      }
    });
    if (error) {
      throw new Error(error.message || 'Account registration failed.');
    }
    if (data && data.session) {
      this.currentSession = data.session;
      this.accessToken = data.session.access_token;
    }
    return data;
  },

  async signOut() {
    this.currentSession = null;
    this.accessToken = null;
    if (this.client && this.client.auth) {
      const { error } = await this.client.auth.signOut();
      if (error) {
        console.warn('Supabase sign-out warning:', error.message);
      }
    }
  },

  async resetPassword(email) {
    if (!this.client || !this.client.auth) {
      throw new Error('Supabase Auth SDK is not available. Please check your connection and reload.');
    }
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail) {
      throw new Error('Please enter your email address.');
    }
    const { error } = await this.client.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: `${window.location.origin}/`
    });
    if (error) {
      throw new Error(error.message || 'Could not send password reset email.');
    }
    return true;
  },

  getHeaders() {
    const { anonKey } = SupabaseConfig.getConfig();
    const bearer = this.accessToken || anonKey;
    return {
      'apikey': anonKey,
      'Authorization': `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    };
  },

  async checkSchemaStatus() {
    try {
      const res = await this.testConnection();
      this.tablesExist = res.tablesReady;
      if (this.tablesExist && this.accessToken) {
        await this.syncRemoteToLocal();
      }
      if (window.App && typeof window.App.renderHeaderAndBadges === 'function') {
        window.App.renderHeaderAndBadges();
      }
    } catch (e) {
      console.warn('Schema check:', e);
    }
  },

  /**
   * Tests connection to the Supabase endpoint using the public key / current JWT
   */
  async testConnection() {
    const { url, anonKey } = SupabaseConfig.getConfig();
    if (!url || !anonKey) {
      return { connected: false, tablesReady: false, message: 'Supabase credentials not configured' };
    }

    const testUrl = `${url}/rest/v1/blocks?select=count`;
    try {
      const resp = await fetch(testUrl, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (resp.ok) {
        return {
          connected: true,
          tablesReady: true,
          message: 'Connected to Supabase! Live database tables are active.'
        };
      }

      if (resp.status === 404) {
        const errorData = await resp.json().catch(() => ({}));
        if (errorData.code === 'PGRST205' || (errorData.message && errorData.message.includes('schema cache'))) {
          return {
            connected: true,
            tablesReady: false,
            message: 'Project connected! Tables not found in schema cache. Run setup_complete.sql in your Supabase SQL Editor.'
          };
        }
      }

      return {
        connected: false,
        tablesReady: false,
        message: `HTTP ${resp.status}: ${resp.statusText}`
      };
    } catch (err) {
      return {
        connected: false,
        tablesReady: false,
        message: err.message || 'Network connection failed'
      };
    }
  },

  /**
   * Authenticated PostgREST Query (enforced by PostgreSQL RLS)
   */
  async query(table, queryString = '') {
    const { url } = SupabaseConfig.getConfig();
    const endpoint = `${url}/rest/v1/${table}${queryString ? '?' + queryString : ''}`;
    const resp = await fetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders()
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ message: resp.statusText }));
      throw new Error(err.message || `Query failed for ${table}`);
    }

    return await resp.json();
  },

  /**
   * Authenticated PostgREST Insert (enforced by PostgreSQL RLS — no privileged proxy)
   */
  async insert(table, data) {
    if (!this.accessToken) {
      throw new Error('Authentication required: please sign in to perform this action.');
    }
    const { url } = SupabaseConfig.getConfig();
    const endpoint = `${url}/rest/v1/${table}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(data)
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ message: resp.statusText }));
      throw new Error(err.message || `Insert failed for ${table} (HTTP ${resp.status})`);
    }

    return await resp.json();
  },

  /**
   * Authenticated PostgREST Update (enforced by PostgreSQL RLS — no privileged proxy)
   */
  async update(table, filterQuery, data) {
    if (!this.accessToken) {
      throw new Error('Authentication required: please sign in to perform this action.');
    }
    const { url } = SupabaseConfig.getConfig();
    const endpoint = `${url}/rest/v1/${table}?${filterQuery}`;
    const resp = await fetch(endpoint, {
      method: 'PATCH',
      headers: this.getHeaders(),
      body: JSON.stringify(data)
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ message: resp.statusText }));
      throw new Error(err.message || `Update failed for ${table} (HTTP ${resp.status})`);
    }

    return await resp.json();
  },

  /**
   * Authenticated PostgREST Delete (enforced by PostgreSQL RLS — no privileged proxy)
   */
  async delete(table, filterQuery) {
    if (!this.accessToken) {
      throw new Error('Authentication required: please sign in to perform this action.');
    }
    const { url } = SupabaseConfig.getConfig();
    const endpoint = `${url}/rest/v1/${table}?${filterQuery}`;
    const resp = await fetch(endpoint, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ message: resp.statusText }));
      throw new Error(err.message || `Delete failed for ${table} (HTTP ${resp.status})`);
    }
    return true;
  },

  /**
   * Authenticated RPC Stored Procedure call (enforced by PostgreSQL privileges/RLS)
   */
  async callRpc(functionName, params = {}) {
    if (!this.accessToken) {
      throw new Error('Authentication required: please sign in to run stored procedures.');
    }
    const { url } = SupabaseConfig.getConfig();
    const endpoint = `${url}/rest/v1/rpc/${functionName}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(params)
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ message: resp.statusText }));
      throw new Error(err.message || `RPC call failed for ${functionName}`);
    }

    return await resp.json();
  },

  /**
   * Synchronize RLS-permitted Supabase records into local reactive store.
   * Only runs when a verified Supabase Auth session is active.
   */
  async syncRemoteToLocal() {
    if (!this.accessToken) return;

    try {
      const [
        blocks, flats, residents, vehicles, bills,
        payments, complaints, staff, shifts, visitors, bookings
      ] = await Promise.all([
        this.query('blocks', 'select=*').catch(() => []),
        this.query('flats', 'select=*').catch(() => []),
        this.query('residents', 'select=*').catch(() => []),
        this.query('vehicles', 'select=*').catch(() => []),
        this.query('maintenance_bills', 'select=*').catch(() => []),
        this.query('payments', 'select=*').catch(() => []),
        this.query('complaints', 'select=*').catch(() => []),
        this.query('maintenance_staff', 'select=*').catch(() => []),
        this.query('staff_shifts', 'select=*').catch(() => []),
        this.query('visitor_logs', 'select=*').catch(() => []),
        this.query('amenity_bookings', 'select=*').catch(() => [])
      ]);

      // Replace local state strictly with RLS-authorized results so restricted tables stay empty
      State.data.blocks = blocks || [];
      State.data.flats = flats || [];
      State.data.residents = residents || [];
      State.data.vehicles = vehicles || [];
      State.data.maintenance_bills = bills || [];
      State.data.payments = payments || [];
      State.data.complaints = complaints || [];
      State.data.maintenance_staff = staff || [];
      State.data.staff_shifts = shifts || [];
      State.data.visitor_logs = visitors || [];
      State.data.amenity_bookings = bookings || [];

      this.tablesExist = true;

      // Dynamically bind the authenticated resident's real DB flat UUID & resident ID
      const authUser = this.currentSession && this.currentSession.user ? this.currentSession.user : null;
      if (authUser && Array.isArray(State.data.residents)) {
        const matchedResident = State.data.residents.find(r => r.auth_user_id === authUser.id)
          || (State.currentRole === 'resident' && State.data.residents.length === 1 ? State.data.residents[0] : null);
        State.currentResidentId = matchedResident ? matchedResident.id : null;
        State.currentUserFlat = matchedResident ? matchedResident.flat_id : null;
      }

      State.save();

      if (window.App && typeof window.App.renderCurrentView === 'function') {
        window.App.renderCurrentView();
      }
    } catch (e) {
      console.warn('Error syncing authorized remote data:', e);
    }
  }
};

// Auto initialize on load
SupabaseService.init();
