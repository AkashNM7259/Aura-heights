/**
 * AURA HEIGHTS RESIDENCES
 * Main Application Controller & View Orchestrator
 */

const App = {
  activeView: 'overview',
  searchQueries: {},
  filters: {},
  defaultersThreshold: 5000,

  isDashboardRoute(hash) {
    const cleanHash = (hash || '').replace(/^[/#]+/, '').trim();
    return cleanHash.startsWith('admin') ||
      cleanHash.startsWith('resident') ||
      cleanHash.startsWith('security') ||
      cleanHash.startsWith('maintenance') ||
      ['overview', 'blocks', 'residents', 'vehicles', 'billing', 'payments', 'complaints', 'staff', 'visitors', 'amenities', 'dbms-hub'].includes(cleanHash);
  },

  async init() {
    this.bindEvents();
    this.setupIcons();

    // Subscribe to state changes for automatic UI reactivity
    State.subscribe(() => {
      if (this.activeView !== 'landing') {
        this.renderActiveView();
        this.renderHeaderAndBadges();
      }
    });

    // Hydrate from Python backend -> Supabase PostgreSQL database bridge
    if (typeof SupabaseService !== 'undefined') {
      try {
        const connected = await SupabaseService.checkBackendStatus();
        if (connected) {
          await SupabaseService.syncFromBackend();
        }
      } catch (err) {
        console.warn('Backend Supabase DB sync unavailable:', err.message);
      }
    }

    // Check initial route — open dashboard directly without any login gate
    const rawHash = (window.location.hash || '').replace(/^#/, '').trim();
    const cleanHash = rawHash.replace(/^[/#]+/, '');
    const isDashboard = this.isDashboardRoute(cleanHash);

    if (isDashboard) {
      if (cleanHash.startsWith('resident')) State.setRole('resident');
      else if (cleanHash.startsWith('security')) State.setRole('security');
      else if (cleanHash.startsWith('maintenance')) State.setRole('staff');
      else if (cleanHash.startsWith('admin') || cleanHash === 'overview') State.setRole('admin');
      this.enterDashboard(rawHash);
    } else {
      const landingTarget = cleanHash && cleanHash !== 'landing' ? document.getElementById(cleanHash) : null;
      this.returnToLanding(Boolean(landingTarget));
      if (landingTarget) {
        setTimeout(() => landingTarget.scrollIntoView({ behavior: 'smooth' }), 50);
      }
    }

    // Direct URL hash navigation (no login gate)
    window.addEventListener('hashchange', () => {
      const hash = (window.location.hash || '').replace(/^#/, '').trim();
      const normalized = hash.replace(/^[/#]+/, '');
      if (!normalized || normalized === 'landing') {
        if (this.activeView !== 'landing') this.returnToLanding();
        return;
      }
      if (!this.isDashboardRoute(normalized)) {
        const target = document.getElementById(normalized);
        if (target) {
          this.returnToLanding(true);
          setTimeout(() => target.scrollIntoView({ behavior: 'smooth' }), 50);
        } else if (this.activeView !== 'landing') {
          this.returnToLanding();
        }
        return;
      }
      if (!document.body.classList.contains('dashboard-mode')) {
        document.body.classList.remove('landing-mode');
        document.body.classList.add('dashboard-mode');
      }
      this.navigateTo(hash);
    });
  },

  applySupabaseSession(session) {
    if (!session || !session.user) return null;
    const role = SupabaseService.getRoleFromUser(session.user);
    const meta = session.user.user_metadata || {};
    State.setAuth({
      id: session.user.id,
      email: session.user.email || '',
      name: meta.full_name || session.user.email || 'Authenticated User',
      role
    }, role);
    if (Array.isArray(State.data.residents)) {
      const matched = State.data.residents.find(r => r.auth_user_id === session.user.id);
      if (matched) {
        State.currentResidentId = matched.id;
        State.currentUserFlat = matched.flat_id;
      }
    }
    return role;
  },

  async restoreAuthSession() {
    if (typeof SupabaseService === 'undefined') return false;
    try {
      const session = await SupabaseService.getSession();
      if (session && session.user) {
        this.applySupabaseSession(session);
        await SupabaseService.syncRemoteToLocal();
        return true;
      }
    } catch (e) {
      console.warn('Session restoration error:', e);
    }
    State.clearAuth();
    return false;
  },

  isCloudWriteEnabled() {
    return Boolean(typeof SupabaseService !== 'undefined' && SupabaseService.backendDbConnected);
  },

  requireLiveAuth() {
    // No blocking login popup: keep operating cleanly in local browser storage
    // (real Supabase writes require an authenticated JWT via RLS).
    return true;
  },

  enterDashboard(targetView = null) {
    const route = targetView || this.getDashboardRouteForRole(State.currentRole);
    document.body.classList.remove('landing-mode');
    document.body.classList.add('dashboard-mode');
    this.closeAllModals();
    this.navigateTo(route);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    this.renderHeaderAndBadges();
    this.setupIcons();
  },

  async logout() {
    if (typeof SupabaseService !== 'undefined') {
      await SupabaseService.signOut();
    }
    State.clearAuth();
    this.closeMobileDrawer();
    this.returnToLanding();
    this.renderSidebar();
    this.showToast('You have been signed out securely.', 'info');
  },

  returnToLanding(preserveHash = false) {
    document.body.classList.remove('dashboard-mode');
    document.body.classList.add('landing-mode');
    this.activeView = 'landing';
    if (!preserveHash) {
      window.location.hash = 'landing';
    }
    this.closeAllModals();
    if (!preserveHash) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  },

  formatINR(amount) {
    const num = parseFloat(amount || 0);
    return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 0 });
  },

  formatDate(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  },

  formatDateTime(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  },

  setupIcons() {
    document.querySelectorAll('[data-icon]').forEach(el => {
      const iconName = el.getAttribute('data-icon');
      const size = parseInt(el.getAttribute('data-size') || 20);
      const cls = el.getAttribute('data-class') || '';
      el.innerHTML = Icons.get(iconName, cls, size);
    });
  },

  bindEvents() {
    // Landing Page Actions
    const btnEnter = document.getElementById('btnLandingEnterDashboard');
    if (btnEnter) {
      btnEnter.addEventListener('click', () => this.enterDashboard(this.getDashboardRouteForRole()));
    }

    const btnGetStarted = document.getElementById('btnLandingGetStarted');
    if (btnGetStarted) {
      btnGetStarted.addEventListener('click', () => this.enterDashboard(this.getDashboardRouteForRole()));
    }

    const btnReturn = document.getElementById('navReturnToLanding');
    if (btnReturn) {
      btnReturn.addEventListener('click', (e) => {
        e.preventDefault();
        this.returnToLanding();
        this.closeMobileDrawer();
      });
    }

    const mobileToggle = document.getElementById('landingMobileToggle');
    const landingNavLinks = document.getElementById('landingNavLinks');
    if (mobileToggle && landingNavLinks) {
      mobileToggle.addEventListener('click', () => {
        landingNavLinks.classList.toggle('mobile-open');
      });
    }

    // Smooth scroll for all landing page anchor links (navbar, hero CTA, brand, footer)
    document.querySelectorAll('.landing-nav-link, .btn-hero-secondary, .landing-brand, .footer-nav-links a').forEach(link => {
      link.addEventListener('click', (e) => {
        const href = link.getAttribute('href');
        if (href && href.startsWith('#') && href.length > 1) {
          const target = document.querySelector(href);
          if (target) {
            e.preventDefault();
            target.scrollIntoView({ behavior: 'smooth' });
            if (landingNavLinks) landingNavLinks.classList.remove('mobile-open');
          }
        }
      });
    });

    // Navigation Links
    document.querySelectorAll('[data-nav]').forEach(el => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        const targetView = el.getAttribute('data-nav');
        this.navigateTo(targetView);
        this.closeMobileDrawer();
      });
    });

    // Mobile Hamburger Toggle
    const menuBtn = document.getElementById('menuToggleBtn');
    const sidebar = document.getElementById('appSidebar');
    const backdrop = document.getElementById('sidebarBackdrop');

    if (menuBtn && sidebar && backdrop) {
      menuBtn.addEventListener('click', () => {
        sidebar.classList.toggle('open');
        backdrop.classList.toggle('active');
      });

      backdrop.addEventListener('click', () => {
        this.closeMobileDrawer();
      });
    }

    // Role Perspective Switcher (unlocked for direct dashboard access)
    const roleSelect = document.getElementById('globalRoleSelect');
    if (roleSelect) {
      roleSelect.value = (State.currentRole || 'admin').toLowerCase();
      roleSelect.disabled = false;
      roleSelect.addEventListener('change', (e) => {
        State.setRole(e.target.value);
        this.navigateTo(this.getDashboardRouteForRole(e.target.value));
        this.renderSidebar();
        this.showToast(`Switched view to: ${e.target.options[e.target.selectedIndex].text}`, 'info');
      });
    }

    // Modal Close Buttons
    document.querySelectorAll('.modal-close-btn, [data-modal-close]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.closeAllModals();
      });
    });

    // Backdrop click close
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          this.closeAllModals();
        }
      });
    });

    // ESC key closes modals
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeAllModals();
        this.closeMobileDrawer();
      }
    });

    // Window resize chart re-render
    window.addEventListener('resize', () => {
      if (this.activeView === 'overview') {
        Charts.renderCollectionTrends('collectionTrendsChart');
        Charts.renderOccupancyDonut('occupancyDonutChart');
      }
    });
  },

  getDashboardRouteForRole(role) {
    const r = (role || State.currentRole || 'resident').toLowerCase();
    switch (r) {
      case 'admin': return '/admin/dashboard';
      case 'security': return '/security/dashboard';
      case 'staff':
      case 'maintenance': return '/maintenance/dashboard';
      case 'resident':
      default: return '/resident/dashboard';
    }
  },

  renderSidebar() {
    const currentRole = (State.currentRole || 'resident').toLowerCase();
    const adminNav = document.getElementById('sidebarAdminNav');
    const resNav = document.getElementById('sidebarResidentNav');
    const secNav = document.getElementById('sidebarSecurityNav');
    const staffNav = document.getElementById('sidebarStaffNav');
    const roleTitle = document.getElementById('sidebarRoleTitle');
    const roleSub = document.getElementById('sidebarRoleSub');
    const roleSelect = document.getElementById('globalRoleSelect');

    if (adminNav) adminNav.style.display = currentRole === 'admin' ? 'block' : 'none';
    if (resNav) resNav.style.display = currentRole === 'resident' ? 'block' : 'none';
    if (secNav) secNav.style.display = currentRole === 'security' ? 'block' : 'none';
    if (staffNav) staffNav.style.display = (currentRole === 'staff' || currentRole === 'maintenance') ? 'block' : 'none';

    if (roleSelect) {
      roleSelect.value = currentRole.toLowerCase();
      roleSelect.disabled = false;
      roleSelect.setAttribute('aria-readonly', 'false');
    }

    // Context-sensitive topbar action button
    const topbarActionText = document.getElementById('topbarActionText');
    if (topbarActionText) {
      if (currentRole === 'security') {
        topbarActionText.textContent = 'Check-in Visitor';
      } else if (currentRole === 'resident') {
        topbarActionText.textContent = 'Lodge Ticket';
      } else if (currentRole === 'staff' || currentRole === 'maintenance') {
        topbarActionText.textContent = 'Update Work Order';
      } else {
        topbarActionText.textContent = 'Record Payment';
      }
    }

    if (roleTitle && roleSub) {
      switch (currentRole) {
        case 'resident':
          roleTitle.textContent = 'Role: Resident';
          roleSub.textContent = 'Resident Portal';
          break;
        case 'security':
          roleTitle.textContent = 'Role: Security Guard';
          roleSub.textContent = 'Gate Desk';
          break;
        case 'staff':
        case 'maintenance':
          roleTitle.textContent = 'Role: Maintenance Staff';
          roleSub.textContent = 'Facility Desk';
          break;
        case 'admin':
        default:
          roleTitle.textContent = 'Role: Admin / Manager';
          roleSub.textContent = 'Full Management Access';
          break;
      }
    }
  },

  handleTopbarAction() {
    const currentRole = (State.currentRole || 'resident').toLowerCase();
    if (currentRole === 'security') {
      this.openLogVisitorModal();
    } else if (currentRole === 'resident') {
      this.openLodgeComplaintModal();
    } else if (currentRole === 'staff' || currentRole === 'maintenance') {
      this.navigateTo('/maintenance/dashboard');
    } else {
      this.openRecordPaymentModal();
    }
  },

  navigateTo(rawRoute) {
    const currentRole = (State.currentRole || 'admin').toLowerCase();
    let route = (rawRoute || '').trim();

    // Clean leading slash / hash for normalization
    const cleanRoute = route.replace(/^[/#]+/, '');

    // 1. Strict Role-Based Route Protection & Permissions Enforcement
    if (currentRole === 'resident') {
      const allowedResidentRoutes = [
        'resident/dashboard', 'resident-dashboard', 'resident-bills',
        'resident-complaints', 'resident-visitors', 'resident-amenities', 'amenities'
      ];
      if (!allowedResidentRoutes.includes(cleanRoute) && cleanRoute !== '' && cleanRoute !== 'landing') {
        this.showToast('⛔ Access Denied: Residents cannot access Admin Management. Redirecting to your Resident Portal.', 'warning');
        route = '/resident/dashboard';
      }
    } else if (currentRole === 'security') {
      const allowedSecurityRoutes = [
        'security/dashboard', 'security-dashboard', 'security-checkin',
        'security-active', 'security-vehicles', 'security-shifts', 'visitors', 'vehicles'
      ];
      if (!allowedSecurityRoutes.includes(cleanRoute) && cleanRoute !== '' && cleanRoute !== 'landing') {
        this.showToast('⛔ Access Denied: Security staff cannot access financial or admin modules.', 'warning');
        route = '/security/dashboard';
      }
    } else if (currentRole === 'staff' || currentRole === 'maintenance') {
      const allowedStaffRoutes = [
        'maintenance/dashboard', 'maintenance-dashboard', 'maintenance-tasks',
        'maintenance-history', 'maintenance-shifts', 'complaints'
      ];
      if (!allowedStaffRoutes.includes(cleanRoute) && cleanRoute !== '' && cleanRoute !== 'landing') {
        this.showToast('⛔ Access Denied: Facility staff restricted to assigned work orders.', 'warning');
        route = '/maintenance/dashboard';
      }
    }

    // 2. Map route string to internal viewId
    let viewId = 'overview';
    if (route === '/admin/dashboard' || route === 'admin/dashboard' || route === 'overview') {
      viewId = 'overview';
      route = '/admin/dashboard';
    } else if (route === '/resident/dashboard' || route === 'resident/dashboard' || route === 'resident-dashboard' || route.startsWith('resident-')) {
      viewId = 'resident-dashboard';
      route = '/resident/dashboard';
    } else if (route === '/security/dashboard' || route === 'security/dashboard' || route === 'security-dashboard' || route.startsWith('security-')) {
      viewId = 'security-dashboard';
      route = '/security/dashboard';
    } else if (route === '/maintenance/dashboard' || route === 'maintenance/dashboard' || route === 'maintenance-dashboard' || route.startsWith('maintenance-')) {
      viewId = 'maintenance-dashboard';
      route = '/maintenance/dashboard';
    } else {
      viewId = cleanRoute || 'overview';
    }

    this.activeView = viewId;
    window.location.hash = route;

    // Update active class on nav links
    document.querySelectorAll('[data-nav]').forEach(link => {
      const navTarget = link.getAttribute('data-nav');
      if (navTarget === route || navTarget === viewId || navTarget === rawRoute) {
        link.classList.add('active');
      } else {
        link.classList.remove('active');
      }
    });

    // Update active view section
    document.querySelectorAll('.view-section').forEach(sec => {
      if (sec.id === `view-${viewId}`) {
        sec.classList.add('active');
      } else {
        sec.classList.remove('active');
      }
    });

    // Update Topbar Title
    const titles = {
      overview: { title: 'Admin / Manager Dashboard', sub: 'Aura Heights Residences - Complete society oversight' },
      'resident-dashboard': { title: 'Resident Portal', sub: 'Sunita & Vikram Malhotra • Tower A, Floor 4' },
      'security-dashboard': { title: 'Security Guard Gate Desk', sub: 'Gate 1 Entrance • Guard Bahadur Thapa on duty' },
      'maintenance-dashboard': { title: 'Maintenance Staff Portal', sub: 'Assigned Work Orders & Shift Schedule' },
      blocks: { title: 'Blocks & Flats', sub: 'Buildings, flats, floor plans & occupancy register' },
      residents: { title: 'Resident Directory', sub: 'Owner & tenant profiles, contact details & linked flats' },
      vehicles: { title: 'Vehicles & Parking', sub: 'Resident vehicle register, RFID tags & parking slots' },
      billing: { title: 'Maintenance Billing', sub: 'Monthly bills, dues, arrears & stored procedure runner' },
      payments: { title: 'Payments & Receipts', sub: 'Payment audit records, receipts & partial settlement' },
      complaints: { title: 'Complaints Service Desk', sub: 'Resident requests, priority queue & staff assignments' },
      staff: { title: 'Maintenance Staff & Shifts', sub: 'Staff directory, trade roles & active shift roster' },
      visitors: { title: 'Visitor Gate Logs', sub: 'Check-in/out, gate passes, cab & courier verification' },
      amenities: { title: 'Amenity Bookings', sub: 'Clubhouse, sports courts & community facilities' },
      'dbms-hub': { title: 'DBMS & Supabase Hub', sub: 'Payment triggers, Defaulters view, stored procedures & SQL schema' }
    };

    const cur = titles[viewId] || { title: 'Management Portal', sub: 'Smart Residential Society' };
    const pageTitle = document.getElementById('pageTitle');
    const pageSubtitle = document.getElementById('pageSubtitle');
    if (pageTitle) pageTitle.textContent = cur.title;
    if (pageSubtitle) pageSubtitle.textContent = cur.sub;

    this.renderSidebar();
    this.renderActiveView();

    const targetSubRouteMap = {
      'resident-bills': 'resBillsContainer',
      'resident-complaints': 'resComplaintsContainer',
      'resident-visitors': 'resVisitorsContainer',
      'resident-amenities': 'resAmenitiesContainer',
      'security-active': 'secActiveVisitorsTable',
      'security-vehicles': 'secVehiclesSection',
      'security-shifts': 'secShiftsSection',
      'maintenance-tasks': 'staffAssignedTasksTable',
      'maintenance-history': 'staffHistorySection',
      'maintenance-shifts': 'staffDutyRosterTable'
    };

    if (targetSubRouteMap[cleanRoute]) {
      setTimeout(() => {
        const el = document.getElementById(targetSubRouteMap[cleanRoute]);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 50);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  },

  closeMobileDrawer() {
    const sidebar = document.getElementById('appSidebar');
    const backdrop = document.getElementById('sidebarBackdrop');
    if (sidebar) sidebar.classList.remove('open');
    if (backdrop) backdrop.classList.remove('active');
  },

  handleStatusBadgeClick() {
    this.openSupabaseSettingsModal();
  },

  renderHeaderAndBadges() {
    // Update complaint badge in sidebar
    const openComplaints = State.data.complaints.filter(c => c.status === 'OPEN' || c.status === 'IN_PROGRESS');
    const badge = document.getElementById('complaintsSidebarBadge');
    if (badge) {
      badge.textContent = openComplaints.length;
      badge.style.display = openComplaints.length ? 'inline-block' : 'none';
    }

    // Update active visitors badge
    const activeVisitors = State.data.visitor_logs.filter(v => v.status === 'APPROVED' && !v.check_out_time);
    const visBadge = document.getElementById('visitorsSidebarBadge');
    if (visBadge) {
      visBadge.textContent = activeVisitors.length;
      visBadge.style.display = activeVisitors.length ? 'inline-block' : 'none';
    }

    const secBadge = document.getElementById('secActiveBadge');
    if (secBadge) {
      secBadge.textContent = activeVisitors.length;
    }

    const staffBadge = document.getElementById('staffTasksBadge');
    if (staffBadge) {
      const staffTasks = State.data.complaints.filter(c => c.status !== 'RESOLVED' && c.status !== 'CLOSED');
      staffBadge.textContent = staffTasks.length;
    }

    // System Connection Status
    const statusText = document.getElementById('systemStatusText');
    const statusBadge = document.querySelector('.system-status-badge');
    if (statusText) {
      if (this.isCloudWriteEnabled()) {
        statusText.textContent = 'Supabase DB Connected';
        if (statusBadge) {
          statusBadge.style.borderColor = '#10B981';
          statusBadge.title = 'Live connected to Supabase PostgreSQL via Python backend (/api/db/*).';
        }
      } else {
        statusText.textContent = 'Local Storage (DB Offline)';
        if (statusBadge) {
          statusBadge.style.borderColor = '#6366F1';
          statusBadge.title = 'Backend database bridge not connected. Changes stay in browser local storage.';
        }
      }
    }
  },

  renderCurrentView() {
    this.renderActiveView();
  },

  renderActiveView() {
    switch (this.activeView) {
      case 'overview':
        this.renderOverview();
        break;
      case 'resident-dashboard':
        this.renderResidentDashboard();
        break;
      case 'security-dashboard':
        this.renderSecurityDashboard();
        break;
      case 'maintenance-dashboard':
        this.renderMaintenanceDashboard();
        break;
      case 'blocks':
        this.renderBlocksAndFlats();
        break;
      case 'residents':
        this.renderResidents();
        break;
      case 'vehicles':
        this.renderVehicles();
        break;
      case 'billing':
        this.renderBilling();
        break;
      case 'payments':
        this.renderPayments();
        break;
      case 'complaints':
        this.renderComplaints();
        break;
      case 'staff':
        this.renderStaff();
        break;
      case 'visitors':
        this.renderVisitors();
        break;
      case 'amenities':
        this.renderAmenities();
        break;
      case 'dbms-hub':
        this.renderDBMSHub();
        break;
    }
    this.setupIcons();
  },

  // ==========================================================================
  // VIEW 1: OVERVIEW (DASHBOARD)
  // ==========================================================================
  renderOverview() {
    const bills = State.getMaintenanceBills();
    const payments = State.getPayments();
    const flats = State.getFlats();
    const complaints = State.getComplaints();
    const visitors = State.getVisitorLogs();

    // Financial Metrics
    const totalBilled = bills.reduce((acc, b) => acc + (b.total_amount || 0), 0);
    const totalCollected = payments.reduce((acc, p) => acc + (p.amount_paid || 0), 0);
    const outstandingDues = bills.reduce((acc, b) => acc + ((b.total_amount || 0) - (b.paid_amount || 0)), 0);
    const collectionRate = totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 100) : 0;

    // Occupancy
    const occupiedFlats = flats.filter(f => f.occupancy_status !== 'VACANT').length;
    const occupancyRate = flats.length > 0 ? Math.round((occupiedFlats / flats.length) * 100) : 0;

    // Open Complaints
    const openComplaintsCount = complaints.filter(c => c.status === 'OPEN' || c.status === 'IN_PROGRESS').length;
    const criticalComplaints = complaints.filter(c => c.priority === 'EMERGENCY' && c.status !== 'RESOLVED');

    // Update KPI HTML
    document.getElementById('kpiTotalBilled').textContent = this.formatINR(totalBilled);
    document.getElementById('kpiTotalCollected').textContent = this.formatINR(totalCollected);
    document.getElementById('kpiOutstandingDues').textContent = this.formatINR(outstandingDues);
    document.getElementById('kpiCollectionRate').textContent = `${collectionRate}%`;

    document.getElementById('kpiTotalFlats').textContent = flats.length;
    document.getElementById('kpiOccupiedFlats').textContent = `${occupiedFlats} (${occupancyRate}%)`;
    document.getElementById('kpiOpenComplaints').textContent = openComplaintsCount;

    const onCampusVisitors = visitors.filter(v => v.status === 'APPROVED' && !v.check_out_time).length;
    document.getElementById('kpiActiveVisitors').textContent = onCampusVisitors;

    // Render Canvas Charts
    setTimeout(() => {
      Charts.renderCollectionTrends('collectionTrendsChart');
      Charts.renderOccupancyDonut('occupancyDonutChart');
    }, 50);

    // Render Defaulters Mini List on Dashboard (Top 3)
    const defaulters = DBMSEngine.getDefaultersView(3000).slice(0, 4);
    const defaultersContainer = document.getElementById('overviewDefaultersList');
    if (defaultersContainer) {
      if (defaulters.length === 0) {
        defaultersContainer.innerHTML = `
          <div class="empty-state" style="padding: 20px;">
            <p>No defaulters above ₹3,000 threshold. Excellent collections!</p>
          </div>
        `;
      } else {
        defaultersContainer.innerHTML = defaulters.map(d => `
          <div style="display:flex; align-items:center; justify-content:space-between; padding:12px 14px; background:rgba(255,255,255,0.7); border-radius:var(--radius-md); border:1px solid var(--glass-border-subtle); margin-bottom:10px;">
            <div>
              <div style="font-weight:600; color:var(--text-primary); font-size:0.88rem;">
                Flat ${d.flat_number} (${d.resident_name})
              </div>
              <div style="font-size:0.75rem; color:var(--text-muted);">
                ${d.unpaid_bills_count} unpaid bills • ${d.max_days_overdue} days overdue
              </div>
            </div>
            <div style="text-align:right;">
              <div style="font-weight:700; color:#E11D48; font-size:0.95rem; font-family:var(--font-data); font-feature-settings:'tnum' 1;">
                ${this.formatINR(d.total_overdue_balance)}
              </div>
              <button class="btn btn-sm btn-glass" style="margin-top:4px;" onclick="App.openRecordPaymentModalForFlat('${d.flat_id}')">
                Pay Now
              </button>
            </div>
          </div>
        `).join('');
      }
    }

    // Render Critical / Open Complaints on Dashboard
    const urgentComplaints = complaints.filter(c => c.status !== 'RESOLVED' && c.status !== 'CLOSED').slice(0, 4);
    const complaintsContainer = document.getElementById('overviewComplaintsList');
    if (complaintsContainer) {
      if (urgentComplaints.length === 0) {
        complaintsContainer.innerHTML = `
          <div class="empty-state" style="padding: 20px;">
            <p>No open complaints currently. Everything running smoothly!</p>
          </div>
        `;
      } else {
        complaintsContainer.innerHTML = urgentComplaints.map(c => `
          <div style="display:flex; align-items:flex-start; justify-content:space-between; padding:12px 14px; background:rgba(255,255,255,0.7); border-radius:var(--radius-md); border:1px solid var(--glass-border-subtle); margin-bottom:10px; gap:12px;">
            <div style="flex:1;">
              <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
                <span class="status-badge ${c.priority.toLowerCase()}">${c.priority}</span>
                <span style="font-size:0.75rem; color:var(--text-muted); font-weight:600;">${c.ticket_number} • Flat ${c.flat ? c.flat.flat_number : 'N/A'}</span>
              </div>
              <div style="font-weight:600; font-size:0.86rem; color:var(--text-primary);">
                ${c.title}
              </div>
              <div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px;">
                Assigned: ${c.staff ? c.staff.full_name : 'Unassigned'}
              </div>
            </div>
            <button class="btn btn-sm btn-glass" onclick="App.openUpdateComplaintModal('${c.id}')">
              Manage
            </button>
          </div>
        `).join('');
      }
    }

    // Render Recent Activity Feed
    const activityContainer = document.getElementById('overviewActivityFeed');
    if (activityContainer) {
      const audits = State.getAuditLogs().slice(0, 5);
      activityContainer.innerHTML = audits.map(a => {
        let iconName = 'activity';
        let iconCls = 'lavender';
        let title = a.event_type;
        let sub = `${a.performed_by} • ${this.formatDateTime(a.created_at)}`;

        if (a.event_type === 'PAYMENT_RECORDED') {
          iconName = 'receipt';
          iconCls = 'mint';
          title = `Payment: ${this.formatINR(a.details.amount_paid)} for Flat ${a.details.flat_number || ''} (${a.details.new_status})`;
        } else if (a.event_type === 'BILL_GENERATED') {
          iconName = 'sliders';
          iconCls = 'sky';
          title = `Batch Billing: ${a.details.bills_created} bills generated (${this.formatINR(a.details.total_amount_billed)})`;
        }

        return `
          <div style="display:flex; align-items:center; gap:14px; padding:10px 0; border-bottom:1px solid rgba(226,232,240,0.6);">
            <div class="icon-tile ${iconCls}" style="width:38px; height:38px;">
              ${Icons.get(iconName, '', 18)}
            </div>
            <div style="flex:1; min-width:0;">
              <div style="font-size:0.84rem; font-weight:600; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${title}
              </div>
              <div style="font-size:0.72rem; color:var(--text-muted);">
                ${sub}
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
  },

  // ==========================================================================
  // VIEW 1B: RESIDENT DASHBOARD (DYNAMICALLY SCOPED TO SIGNED-IN RESIDENT)
  // ==========================================================================
  escapeHtml(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  renderResidentDashboard() {
    const authUser = State.authenticatedUser;
    const allResidents = State.getResidents();
    const resident = (authUser && allResidents.find(r => r.auth_user_id === authUser.id))
      || (State.currentResidentId && allResidents.find(r => r.id === State.currentResidentId))
      || (State.currentRole === 'resident' && allResidents.length === 1 ? allResidents[0] : null);

    const flatId = (resident && resident.flat_id) || State.currentUserFlat || null;
    if (resident) {
      State.currentResidentId = resident.id;
      State.currentUserFlat = resident.flat_id || null;
    }

    const flat = flatId ? State.getFlats().find(f => f.id === flatId) : null;
    const flatLabel = flat ? `Flat ${flat.flat_number}` : 'Unlinked Flat';
    const myVehicles = flatId ? State.getVehicles().filter(v => v.flat_id === flatId) : [];
    const myComplaints = flatId ? State.getComplaints().filter(c => c.flat_id === flatId) : [];
    const myBills = flatId ? State.getMaintenanceBills().filter(b => b.flat_id === flatId) : [];
    const myVisitors = flatId ? State.getVisitorLogs().filter(v => v.flat_id === flatId) : [];
    const myBookings = flatId ? State.getAmenityBookings().filter(b => b.flat_id === flatId) : [];

    // Update dynamic resident banner & subtitles (zero hardcoded A-402 / ₹2,975)
    const blockName = flat && flat.block ? flat.block.name : '';
    const bFlat = document.getElementById('resBannerFlatBadge');
    if (bFlat) bFlat.textContent = flat ? `FLAT ${flat.flat_number}${blockName ? ' • ' + blockName.toUpperCase() : ''}` : 'NO FLAT LINKED';
    const bStatus = document.getElementById('resBannerStatusBadge');
    if (bStatus) bStatus.textContent = flat ? flat.occupancy_status.replace(/_/g, ' ') : 'Pending Link';
    const bName = document.getElementById('resBannerName');
    if (bName) bName.textContent = resident ? resident.full_name : (authUser ? authUser.name : 'Resident Account');
    const bMeta = document.getElementById('resBannerMeta');
    if (bMeta) {
      const slots = myVehicles.map(v => v.parking_slot).filter(Boolean).join(' & ');
      bMeta.textContent = flat
        ? `${flat.bhk_configuration} • Floor ${flat.floor_number} • ${Number(flat.square_footage || 0).toLocaleString('en-IN')} sq.ft.${slots ? ' • Parking: ' + slots : ''}`
        : 'Ask your Society Admin to link this account to your flat.';
    }
    const payBtn = document.getElementById('resPayMaintBtn');
    if (payBtn) {
      payBtn.disabled = !flatId;
      payBtn.onclick = () => {
        if (flatId) this.openRecordPaymentModalForFlat(flatId);
        else this.showToast('No flat is linked to this account yet.', 'warning');
      };
    }

    // Compute live dues from actual unpaid/partial bills when available
    const unpaidBills = myBills.filter(b => b.status !== 'PAID');
    const computedDue = unpaidBills.reduce((s, b) => s + Math.max(0, Number(b.total_amount || 0) - Number(b.paid_amount || 0)), 0);
    const totalDue = flat ? (unpaidBills.length > 0 ? computedDue : Number(flat.current_arrears || 0)) : 0;

    // KPI values
    const duesEl = document.getElementById('resDuesValue');
    if (duesEl) duesEl.textContent = this.formatINR(totalDue);
    const duesSub = document.getElementById('resDuesSub');
    if (duesSub) {
      const nextBill = unpaidBills[0];
      duesSub.textContent = nextBill
        ? `Bill #${nextBill.bill_number} (Due: ${this.formatDate(nextBill.due_date)})`
        : (flatId ? 'No unpaid maintenance bills' : 'Account not linked to a flat');
    }
    const sbDues = document.getElementById('resSidebarDuesBadge');
    if (sbDues) {
      sbDues.textContent = this.formatINR(totalDue);
      sbDues.style.display = totalDue > 0 ? 'inline-block' : 'none';
    }

    const vehiclesEl = document.getElementById('resVehiclesCount');
    if (vehiclesEl) vehiclesEl.textContent = `${myVehicles.length} Registered`;
    const vehSub = document.getElementById('resVehiclesSub');
    if (vehSub) vehSub.textContent = myVehicles.map(v => v.make_model || v.registration_number).slice(0, 2).join(' & ') || 'No vehicles registered';

    const activeComplaints = myComplaints.filter(c => c.status !== 'RESOLVED' && c.status !== 'CLOSED');
    const compEl = document.getElementById('resComplaintsCount');
    if (compEl) compEl.textContent = `${activeComplaints.length} Active`;
    const compSub = document.getElementById('resComplaintsSub');
    if (compSub) {
      const top = activeComplaints[0];
      compSub.textContent = top ? `Latest: ${top.ticket_number} (${top.status})` : 'No active maintenance tickets';
    }

    const activeVisitors = myVisitors.filter(v => v.check_in_time && !v.check_out_time && v.status !== 'DENIED');
    const visEl = document.getElementById('resVisitorsCount');
    if (visEl) visEl.textContent = `${activeVisitors.length} Active Guest${activeVisitors.length === 1 ? '' : 's'}`;
    const visSub = document.getElementById('resVisitorsSub');
    if (visSub) {
      const g = activeVisitors[0];
      visSub.textContent = g ? `${g.pass_number} (${g.visitor_name})` : 'No active guests inside';
    }

    const billsSub = document.getElementById('resBillsSub');
    if (billsSub) billsSub.textContent = `${flatLabel} monthly assessments`;
    const visSubTitle = document.getElementById('resVisitorsSubTitle');
    if (visSubTitle) visSubTitle.textContent = `Gate entry logs for ${flatLabel}`;

    // 1. My Maintenance Bills
    const billsContainer = document.getElementById('resBillsContainer');
    if (billsContainer) {
      if (myBills.length === 0) {
        billsContainer.innerHTML = `<div class="empty-state" style="padding:20px;"><p>No bills found for ${this.escapeHtml(flatLabel)}.</p></div>`;
      } else {
        billsContainer.innerHTML = `
          <div class="table-responsive">
            <table class="aurora-table">
              <thead>
                <tr>
                  <th style="white-space:nowrap;">Bill #</th>
                  <th style="white-space:nowrap;">Month</th>
                  <th>Amount</th>
                  <th>Balance Due</th>
                  <th style="white-space:nowrap;">Status</th>
                  <th style="text-align:right; white-space:nowrap;">Action</th>
                </tr>
              </thead>
              <tbody>
                ${myBills.map(b => {
                  const pending = Math.max(0, (b.total_amount || 0) - (b.paid_amount || 0));
                  const statusBadge = b.status === 'PAID'
                    ? '<span class="status-badge paid">Paid</span>'
                    : b.status === 'PARTIAL'
                    ? '<span class="status-badge partial">Partial</span>'
                    : b.status === 'OVERDUE'
                    ? '<span class="status-badge overdue">Overdue</span>'
                    : '<span class="status-badge unpaid">Unpaid</span>';
                  return `
                    <tr>
                      <td style="white-space:nowrap;"><strong>${this.escapeHtml(b.bill_number)}</strong></td>
                      <td style="white-space:nowrap;">${this.formatDate(b.billing_month)}</td>
                      <td style="white-space:nowrap;">${this.formatINR(b.total_amount)}</td>
                      <td style="white-space:nowrap;"><span style="color:${pending > 0 ? '#E11D48' : '#059669'}; font-weight:600;">${this.formatINR(pending)}</span></td>
                      <td style="white-space:nowrap;">${statusBadge}</td>
                      <td style="text-align:right; white-space:nowrap;">
                        ${pending > 0
                          ? `<button class="btn btn-sm btn-primary" style="white-space:nowrap; padding:6px 14px;" onclick="App.openRecordPaymentModal('${b.id}')">Pay Now</button>`
                          : `<button class="btn btn-sm btn-glass" style="white-space:nowrap; padding:6px 14px;" onclick="App.openReceiptModalForBill('${b.id}')">Receipt</button>`}
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    // 2. My Complaints
    const compContainer = document.getElementById('resComplaintsContainer');
    if (compContainer) {
      if (myComplaints.length === 0) {
        compContainer.innerHTML = `<div class="empty-state" style="padding:20px;"><p>No maintenance tickets lodged.</p></div>`;
      } else {
        compContainer.innerHTML = myComplaints.map(c => `
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; padding:12px; border-bottom:1px solid rgba(226,232,240,0.6);">
            <div>
              <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
                <span class="status-badge ${c.priority.toLowerCase()}">${this.escapeHtml(c.priority)}</span>
                <span class="status-badge ${c.status.toLowerCase().replace('_', '-')}">${this.escapeHtml(c.status)}</span>
                <strong style="font-size:0.8rem; color:var(--text-muted);">${this.escapeHtml(c.ticket_number)}</strong>
              </div>
              <div style="font-weight:600; font-size:0.9rem; color:var(--text-primary);">${this.escapeHtml(c.title)}</div>
              <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">
                Assigned: ${c.staff ? this.escapeHtml(c.staff.full_name) : 'Pending Assignment'} • Lodged: ${this.formatDate(c.created_at)}
              </div>
            </div>
            <button class="btn btn-sm btn-glass" style="white-space:nowrap; padding:6px 14px;" onclick="App.openUpdateComplaintModal('${c.id}')">Track</button>
          </div>
        `).join('');
      }
    }

    // 3. My Visitors
    const visContainer = document.getElementById('resVisitorsContainer');
    if (visContainer) {
      if (myVisitors.length === 0) {
        visContainer.innerHTML = `<div class="empty-state" style="padding:20px;"><p>No visitor history for ${this.escapeHtml(flatLabel)}.</p></div>`;
      } else {
        visContainer.innerHTML = `
          <div class="table-responsive">
            <table class="aurora-table">
              <thead>
                <tr>
                  <th style="white-space:nowrap;">Pass #</th>
                  <th>Visitor</th>
                  <th>Purpose</th>
                  <th style="white-space:nowrap;">Entry</th>
                  <th style="text-align:center; white-space:nowrap;">Status</th>
                </tr>
              </thead>
              <tbody>
                ${myVisitors.map(v => `
                  <tr>
                    <td style="white-space:nowrap;"><strong>${v.pass_number || 'VIS-' + v.id}</strong></td>
                    <td style="white-space:nowrap;">${v.visitor_name}</td>
                    <td><span class="status-badge visitor">${v.purpose}</span></td>
                    <td style="white-space:nowrap;">${v.check_in_time ? this.formatDateTime(v.check_in_time) : 'Pre-Approved'}</td>
                    <td style="text-align:center; white-space:nowrap;">
                      ${v.check_in_time && !v.check_out_time
                        ? '<span class="status-badge approved"><span class="pulse-dot"></span> Inside</span>'
                        : '<span class="status-badge low">Exited</span>'}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    // 4. My Amenity Bookings
    const amenContainer = document.getElementById('resAmenitiesContainer');
    if (amenContainer) {
      if (myBookings.length === 0) {
        amenContainer.innerHTML = `<div class="empty-state" style="padding:20px;"><p>No upcoming amenity reservations.</p></div>`;
      } else {
        amenContainer.innerHTML = `
          <div class="table-responsive">
            <table class="aurora-table">
              <thead>
                <tr>
                  <th style="white-space:nowrap;">Booking #</th>
                  <th>Facility</th>
                  <th style="white-space:nowrap;">Date & Slot</th>
                  <th>Fee</th>
                  <th style="text-align:center; white-space:nowrap;">Status</th>
                </tr>
              </thead>
              <tbody>
                ${myBookings.map(b => `
                  <tr>
                    <td style="white-space:nowrap;"><strong>${b.booking_code || 'BK-' + b.id}</strong></td>
                    <td><strong>${b.amenity_name}</strong></td>
                    <td style="white-space:nowrap;">${this.formatDate(b.booking_date)} <span style="color:#4F46E5; font-weight:600;">${b.start_time} - ${b.end_time}</span></td>
                    <td style="white-space:nowrap;">${b.booking_fee > 0 ? this.formatINR(b.booking_fee) : '<span style="color:#059669; font-weight:600;">Complimentary</span>'}</td>
                    <td style="text-align:center; white-space:nowrap;"><span class="status-badge ${b.status.toLowerCase()}">${b.status}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }
    this.setupIcons();
  },

  // ==========================================================================
  // VIEW 1C: SECURITY GUARD DASHBOARD (GATE 1 DESK)
  // ==========================================================================
  renderSecurityDashboard() {
    const visitors = State.getVisitorLogs();
    const activeInside = visitors.filter(v => v.check_in_time && !v.check_out_time && v.status !== 'DENIED');
    const checkedOut = visitors.filter(v => v.check_out_time);

    // KPI Counters
    const todayEl = document.getElementById('secTodayCount');
    if (todayEl) todayEl.textContent = `${visitors.length} Passes`;

    const activeEl = document.getElementById('secActiveCount');
    if (activeEl) activeEl.textContent = `${activeInside.length} Inside`;

    const checkoutEl = document.getElementById('secCheckoutCount');
    if (checkoutEl) checkoutEl.textContent = `${checkedOut.length} Exited`;

    // Active Visitors Table
    const activeTable = document.getElementById('secActiveVisitorsTable');
    if (activeTable) {
      if (activeInside.length === 0) {
        activeTable.innerHTML = `<div class="empty-state" style="padding:24px;"><h4>No Visitors Currently Inside</h4><p>All visitors have checked out through Gate 1.</p></div>`;
      } else {
        activeTable.innerHTML = `
          <div class="table-responsive">
            <table class="aurora-table">
              <thead>
                <tr>
                  <th style="white-space:nowrap;">Pass #</th>
                  <th style="white-space:nowrap;">Visitor Name</th>
                  <th style="white-space:nowrap;">Phone</th>
                  <th style="white-space:nowrap;">Destination Flat</th>
                  <th>Purpose</th>
                  <th style="white-space:nowrap;">Vehicle #</th>
                  <th style="white-space:nowrap;">Entry Time</th>
                  <th style="text-align:right; white-space:nowrap;">Action</th>
                </tr>
              </thead>
              <tbody>
                ${activeInside.map(v => `
                  <tr>
                    <td style="white-space:nowrap;"><strong>${v.pass_number || 'VIS-' + v.id}</strong></td>
                    <td style="white-space:nowrap;"><strong>${v.visitor_name}</strong></td>
                    <td style="white-space:nowrap;">${v.phone || '-'}</td>
                    <td style="white-space:nowrap;"><span class="status-badge owner">Flat ${v.flat ? v.flat.flat_number : 'N/A'}</span></td>
                    <td style="white-space:nowrap;"><span class="status-badge visitor">${v.purpose}</span></td>
                    <td style="white-space:nowrap;">${v.vehicle_number || '<span style="color:var(--text-muted);">None (Walk-in)</span>'}</td>
                    <td style="white-space:nowrap;">${this.formatDateTime(v.check_in_time)}</td>
                    <td style="text-align:right; white-space:nowrap;">
                      <button class="btn btn-sm btn-sky" style="white-space:nowrap; padding:6px 14px;" onclick="App.checkOutVisitor('${v.id}')">
                        Check Out
                      </button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    // Complete Gate Log Table
    const allTable = document.getElementById('secAllVisitorsTable');
    if (allTable) {
      allTable.innerHTML = `
        <div class="table-responsive">
          <table class="aurora-table">
            <thead>
              <tr>
                <th style="white-space:nowrap;">Pass #</th>
                <th style="white-space:nowrap;">Visitor</th>
                <th style="white-space:nowrap;">Flat Visiting</th>
                <th>Purpose</th>
                <th style="white-space:nowrap;">In Time</th>
                <th style="white-space:nowrap;">Out Time</th>
                <th style="text-align:center; white-space:nowrap;">Status</th>
              </tr>
            </thead>
            <tbody>
              ${visitors.map(v => {
                const isOnPremises = v.check_in_time && !v.check_out_time && v.status !== 'DENIED';
                return `
                  <tr>
                    <td style="white-space:nowrap;"><strong>${v.pass_number || 'VIS-' + v.id}</strong></td>
                    <td style="white-space:nowrap;">
                      <div style="font-weight:600;">${v.visitor_name}</div>
                      <div style="font-size:0.72rem; color:var(--text-muted);">${v.phone || ''}</div>
                    </td>
                    <td style="white-space:nowrap;"><span class="status-badge owner">Flat ${v.flat ? v.flat.flat_number : 'N/A'}</span></td>
                    <td style="white-space:nowrap;"><span class="status-badge visitor">${v.purpose}</span></td>
                    <td style="white-space:nowrap;">${this.formatDateTime(v.check_in_time)}</td>
                    <td style="white-space:nowrap;">${v.check_out_time ? this.formatDateTime(v.check_out_time) : '<span style="color:#D97706; font-weight:600;">Still Inside</span>'}</td>
                    <td style="text-align:center; white-space:nowrap;">
                      ${isOnPremises
                        ? '<span class="status-badge approved"><span class="pulse-dot"></span> Inside</span>'
                        : `<span class="status-badge ${v.status.toLowerCase()}">${v.status}</span>`}
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    // Vehicle Entry Records Table for Security
    const secVehTable = document.getElementById('secVehiclesTable');
    if (secVehTable) {
      const vehicles = State.getVehicles();
      secVehTable.innerHTML = `
        <div class="table-responsive">
          <table class="aurora-table">
            <thead>
              <tr>
                <th style="white-space:nowrap;">Registration #</th>
                <th style="white-space:nowrap;">Type</th>
                <th>Make & Model</th>
                <th style="white-space:nowrap;">Assigned Slot</th>
                <th style="white-space:nowrap;">RFID Permit</th>
                <th>Flat & Resident</th>
              </tr>
            </thead>
            <tbody>
              ${vehicles.map(v => `
                <tr>
                  <td style="white-space:nowrap;"><strong>${v.registration_number}</strong></td>
                  <td style="white-space:nowrap;"><span class="status-badge" style="background:#F1F5F9; color:#334155;">${v.vehicle_type}</span></td>
                  <td>${v.make_model}</td>
                  <td style="white-space:nowrap;"><strong style="color:#4F46E5;">${v.parking_slot}</strong></td>
                  <td style="white-space:nowrap;"><span class="status-badge tenant">${v.rfid_tag}</span></td>
                  <td style="white-space:nowrap;">Flat ${v.flat ? v.flat.flat_number : 'N/A'} • ${v.resident ? v.resident.full_name : ''}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    // Security Shifts Table
    const secShiftsTable = document.getElementById('secShiftsTable');
    if (secShiftsTable) {
      secShiftsTable.innerHTML = `
        <div class="table-responsive">
          <table class="aurora-table">
            <thead>
              <tr>
                <th style="white-space:nowrap;">Guard Name</th>
                <th>Post / Gate</th>
                <th style="white-space:nowrap;">Shift Type</th>
                <th style="white-space:nowrap;">Duty Timings</th>
                <th>Barrier RFID Control</th>
                <th style="text-align:center; white-space:nowrap;">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="white-space:nowrap;"><strong>Bahadur Thapa</strong> (Chief Guard)</td>
                <td>Gate 1 Main Society Entrance</td>
                <td style="white-space:nowrap;"><span class="status-badge tenant">MORNING SHIFT</span></td>
                <td style="white-space:nowrap;"><strong>06:00 - 18:00</strong></td>
                <td><span class="status-badge approved"><span class="pulse-dot"></span> Active Control</span></td>
                <td style="text-align:center; white-space:nowrap;"><span class="status-badge low">On Duty</span></td>
              </tr>
              <tr>
                <td style="white-space:nowrap;"><strong>Arjun Gurung</strong> (Security Guard)</td>
                <td>Gate 1 Main Society Entrance</td>
                <td style="white-space:nowrap;"><span class="status-badge" style="background:#FEF3C7; color:#D97706;">NIGHT SHIFT</span></td>
                <td style="white-space:nowrap;"><strong>18:00 - 06:00</strong></td>
                <td>Auto-Barrier Night Mode</td>
                <td style="text-align:center; white-space:nowrap;"><span class="status-badge" style="background:#F1F5F9; color:#64748B;">Scheduled</span></td>
              </tr>
              <tr>
                <td style="white-space:nowrap;"><strong>Dinesh Kumar</strong> (Patrol Guard)</td>
                <td>Gate 2 Service & Delivery Gate</td>
                <td style="white-space:nowrap;"><span class="status-badge" style="background:#E0E7FF; color:#4338CA;">GENERAL SHIFT</span></td>
                <td style="white-space:nowrap;"><strong>08:00 - 20:00</strong></td>
                <td>Commercial Goods Verification</td>
                <td style="text-align:center; white-space:nowrap;"><span class="status-badge low">On Duty</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      `;
    }
    this.setupIcons();
  },

  // ==========================================================================
  // VIEW 1D: MAINTENANCE STAFF DASHBOARD (WORK ORDERS)
  // ==========================================================================
  renderMaintenanceDashboard() {
    const staffList = State.getStaff();
    const complaints = State.getComplaints();

    // Active assigned tasks exclude RESOLVED and CLOSED tickets
    const activeQueue = complaints.filter(c => c.status !== 'RESOLVED' && c.status !== 'CLOSED');
    const assignedTasks = activeQueue;
    const inProgressTasks = assignedTasks.filter(c => c.status === 'IN_PROGRESS');
    const urgentTasks = assignedTasks.filter(c => c.priority === 'HIGH' || c.priority === 'EMERGENCY');
    const resolvedTasks = complaints.filter(c => c.status === 'RESOLVED' || c.status === 'CLOSED');

    // KPI Counters
    const assignEl = document.getElementById('staffAssignedCount');
    if (assignEl) assignEl.textContent = `${assignedTasks.length} Tasks`;

    const inProgEl = document.getElementById('staffInProgressCount');
    if (inProgEl) inProgEl.textContent = `${inProgressTasks.length} Active`;

    const urgentEl = document.getElementById('staffHighCount');
    if (urgentEl) urgentEl.textContent = `${urgentTasks.length} Urgent`;

    const resEl = document.getElementById('staffResolvedCount');
    if (resEl) resEl.textContent = `${resolvedTasks.length} Resolved`;

    // Assigned Tasks Queue Table
    const tasksTable = document.getElementById('staffAssignedTasksTable');
    if (tasksTable) {
      if (assignedTasks.length === 0) {
        tasksTable.innerHTML = `<div class="empty-state" style="padding:24px;"><h4>No Active Work Orders</h4><p>All assigned maintenance tasks have been resolved.</p></div>`;
      } else {
        tasksTable.innerHTML = `
          <div class="table-responsive">
            <table class="aurora-table">
              <thead>
                <tr>
                  <th style="white-space:nowrap;">Ticket #</th>
                  <th style="white-space:nowrap;">Category</th>
                  <th style="white-space:nowrap;">Flat</th>
                  <th>Issue Details</th>
                  <th style="white-space:nowrap;">Priority</th>
                  <th style="white-space:nowrap;">Status</th>
                  <th style="white-space:nowrap;">Assigned Tech</th>
                  <th style="text-align:right; white-space:nowrap;">Action</th>
                </tr>
              </thead>
              <tbody>
                ${assignedTasks.map(c => `
                  <tr>
                    <td style="white-space:nowrap;"><strong>${c.ticket_number}</strong></td>
                    <td style="white-space:nowrap;"><span class="status-badge" style="background:#F1F5F9; color:#334155;">${c.category}</span></td>
                    <td style="white-space:nowrap;"><span class="status-badge owner">Flat ${c.flat ? c.flat.flat_number : 'N/A'}</span></td>
                    <td>
                      <div style="font-weight:600; color:var(--text-primary);">${c.title}</div>
                      <div style="font-size:0.75rem; color:var(--text-muted);">${c.description || ''}</div>
                    </td>
                    <td style="white-space:nowrap;"><span class="status-badge ${c.priority.toLowerCase()}">${c.priority}</span></td>
                    <td style="white-space:nowrap;"><span class="status-badge ${c.status.toLowerCase().replace('_', '-')}">${c.status}</span></td>
                    <td style="white-space:nowrap;">${c.staff ? c.staff.full_name : '<span style="color:#D97706;">Unassigned</span>'}</td>
                    <td style="text-align:right; white-space:nowrap;">
                      <button class="btn btn-sm btn-primary" style="white-space:nowrap; padding:6px 14px;" onclick="App.openUpdateComplaintModal('${c.id}')">
                        Update Status
                      </button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    // Staff Roster & Duty Shifts
    const rosterTable = document.getElementById('staffDutyRosterTable');
    if (rosterTable) {
      rosterTable.innerHTML = `
        <div class="table-responsive">
          <table class="aurora-table">
            <thead>
              <tr>
                <th style="white-space:nowrap;">Staff Name</th>
                <th style="white-space:nowrap;">Trade / Role</th>
                <th style="white-space:nowrap;">Shift Schedule</th>
                <th style="white-space:nowrap;">Duty Hours</th>
                <th style="white-space:nowrap;">Contact Phone</th>
                <th style="white-space:nowrap;">Active Work Orders</th>
                <th style="text-align:center; white-space:nowrap;">Status</th>
              </tr>
            </thead>
            <tbody>
              ${staffList.map(s => {
                const shift = s.shift || { shift_name: 'GENERAL', start_time: '09:00', end_time: '18:00' };
                return `
                  <tr>
                    <td style="white-space:nowrap;"><strong>${s.full_name}</strong></td>
                    <td style="white-space:nowrap;"><span class="status-badge" style="background:#E0E7FF; color:#4338CA;">${s.role}</span></td>
                    <td style="white-space:nowrap;"><span class="status-badge tenant">${shift.shift_name} SHIFT</span></td>
                    <td style="white-space:nowrap;"><strong>${shift.start_time} - ${shift.end_time}</strong></td>
                    <td style="white-space:nowrap;">${s.phone}</td>
                    <td style="white-space:nowrap;"><strong style="color:${s.activeTaskCount > 0 ? '#D97706' : '#059669'};">${s.activeTaskCount || 0} Tasks</strong></td>
                    <td style="text-align:center; white-space:nowrap;"><span class="status-badge ${s.status === 'ACTIVE' ? 'low' : 'overdue'}">${s.status}</span></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    // Completed Work History Table
    const historyTable = document.getElementById('staffHistoryTable');
    if (historyTable) {
      if (resolvedTasks.length === 0) {
        historyTable.innerHTML = `<div class="empty-state" style="padding:20px;"><p>No resolved work history on record.</p></div>`;
      } else {
        historyTable.innerHTML = `
          <div class="table-responsive">
            <table class="aurora-table">
              <thead>
                <tr>
                  <th style="white-space:nowrap;">Ticket #</th>
                  <th style="white-space:nowrap;">Category</th>
                  <th style="white-space:nowrap;">Flat</th>
                  <th>Issue Details</th>
                  <th style="white-space:nowrap;">Assigned Tech</th>
                  <th style="text-align:center; white-space:nowrap;">Resolution Status</th>
                </tr>
              </thead>
              <tbody>
                ${resolvedTasks.map(c => `
                  <tr>
                    <td style="white-space:nowrap;"><strong>${c.ticket_number}</strong></td>
                    <td style="white-space:nowrap;"><span class="status-badge" style="background:#F1F5F9; color:#334155;">${c.category}</span></td>
                    <td style="white-space:nowrap;"><span class="status-badge owner">Flat ${c.flat ? c.flat.flat_number : 'N/A'}</span></td>
                    <td>
                      <div style="font-weight:600; color:var(--text-primary);">${c.title}</div>
                      <div style="font-size:0.75rem; color:var(--text-muted);">${c.description || ''}</div>
                    </td>
                    <td style="white-space:nowrap;">${c.staff ? c.staff.full_name : 'Maintenance Team'}</td>
                    <td style="text-align:center; white-space:nowrap;"><span class="status-badge paid">Resolved</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }
    this.setupIcons();
  },

  // ==========================================================================
  // VIEW 2: BLOCKS AND FLATS
  // ==========================================================================
  renderBlocksAndFlats() {
    const blocks = State.getBlocks();
    const flats = State.getFlats();

    // Keep block filter dropdown synchronized with live database block UUIDs
    const blockFilterSelect = document.getElementById('flatsBlockFilter');
    if (blockFilterSelect) {
      const selected = this.filters['flats_block'] || 'ALL';
      blockFilterSelect.innerHTML = '<option value="ALL">All Blocks</option>' +
        blocks.map(b => `<option value="${this.escapeHtml(b.id)}">${this.escapeHtml(b.block_code)} - ${this.escapeHtml(b.name)}</option>`).join('');
      blockFilterSelect.value = blocks.some(b => b.id === selected) ? selected : 'ALL';
    }

    // Summary cards
    const summaryContainer = document.getElementById('blocksSummaryContainer');
    if (summaryContainer) {
      summaryContainer.innerHTML = blocks.map(b => {
        const blockFlats = flats.filter(f => f.block_id === b.id);
        const occupied = blockFlats.filter(f => f.occupancy_status !== 'VACANT').length;
        const totalSqft = blockFlats.reduce((acc, f) => acc + (f.square_footage || 0), 0);
        return `
          <div class="glass-card" style="padding:18px;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px;">
              <div>
                <span style="font-size:0.72rem; font-weight:700; color:var(--aurora-sky); text-transform:uppercase;">${b.block_code}</span>
                <h4 style="font-size:1.05rem; font-weight:600; letter-spacing:-0.015em; color:var(--text-primary);">${b.name}</h4>
              </div>
              <div class="icon-tile sky" style="width:36px; height:36px;">
                ${Icons.get('building', '', 18)}
              </div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; font-size:0.78rem;">
              <div><span style="color:var(--text-muted);">Floors:</span> <strong>${b.total_floors}</strong></div>
              <div><span style="color:var(--text-muted);">Flats:</span> <strong>${blockFlats.length} / ${b.total_flats}</strong></div>
              <div><span style="color:var(--text-muted);">Occupancy:</span> <strong style="color:#059669;">${occupied} (${Math.round((occupied / b.total_flats) * 100)}%)</strong></div>
              <div><span style="color:var(--text-muted);">Total Area:</span> <strong>${totalSqft.toLocaleString()} sq.ft</strong></div>
            </div>
          </div>
        `;
      }).join('');
    }

    // Filter flats
    const query = (this.searchQueries['flats'] || '').toLowerCase();
    const blockFilter = this.filters['flats_block'] || 'ALL';
    const statusFilter = this.filters['flats_status'] || 'ALL';

    const filtered = flats.filter(f => {
      const matchSearch = f.flat_number.toLowerCase().includes(query) ||
        (f.resident && f.resident.full_name.toLowerCase().includes(query)) ||
        f.bhk_configuration.toLowerCase().includes(query);
      const matchBlock = blockFilter === 'ALL' || f.block_id === blockFilter;
      const matchStatus = statusFilter === 'ALL' || f.occupancy_status === statusFilter;
      return matchSearch && matchBlock && matchStatus;
    });

    const tbody = document.getElementById('flatsTableBody');
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><h4>No flats match criteria</h4><p>Try adjusting your search or filters.</p></div></td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(f => {
      const statusLabels = {
        OWNER_OCCUPIED: '<span class="status-badge owner">Owner Occupied</span>',
        TENANT_OCCUPIED: '<span class="status-badge tenant">Tenant Occupied</span>',
        VACANT: '<span class="status-badge low">Vacant</span>'
      };

      const monthlyMaintenance = Math.round(f.square_footage * 3.50);

      return `
        <tr>
          <td><strong style="color:var(--text-primary); font-size:0.92rem;">${f.flat_number}</strong></td>
          <td>${f.block ? f.block.name : 'Tower A'}</td>
          <td>${f.floor_number} Floor</td>
          <td><strong>${f.square_footage}</strong> sq.ft <span style="font-size:0.75rem; color:var(--text-muted);">(${f.bhk_configuration})</span></td>
          <td>${statusLabels[f.occupancy_status] || f.occupancy_status}</td>
          <td>
            ${f.resident ? `
              <div class="cell-user-profile">
                <div class="avatar-badge purple" style="width:30px; height:30px; font-size:0.75rem;">
                  ${f.resident.full_name.charAt(0)}
                </div>
                <div>
                  <div class="user-name-title" style="font-size:0.82rem;">${f.resident.full_name}</div>
                  <div class="user-meta-sub">${f.resident.phone}</div>
                </div>
              </div>
            ` : '<span style="color:var(--text-muted); font-style:italic;">None (Vacant)</span>'}
          </td>
          <td>
            <div style="display:flex; gap:6px;">
              <button class="btn btn-sm btn-glass" onclick="App.openRecordPaymentModalForFlat('${f.id}')" title="Record Payment">
                ${Icons.get('creditCard', '', 14)} Pay
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  // ==========================================================================
  // VIEW 3: RESIDENTS
  // ==========================================================================
  renderResidents() {
    const residents = State.getResidents();
    const query = (this.searchQueries['residents'] || '').toLowerCase();
    const typeFilter = this.filters['residents_type'] || 'ALL';

    const filtered = residents.filter(r => {
      const matchSearch = r.full_name.toLowerCase().includes(query) ||
        r.email.toLowerCase().includes(query) ||
        r.phone.includes(query) ||
        (r.flat && r.flat.flat_number.toLowerCase().includes(query));
      const matchType = typeFilter === 'ALL' || r.resident_type === typeFilter;
      return matchSearch && matchType;
    });

    const tbody = document.getElementById('residentsTableBody');
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><h4>No residents found</h4><p>Try adjusting your search query.</p></div></td></tr>`;
      return;
    }

    const colorWheel = ['purple', 'teal', 'orange', 'sky', 'pink'];

    tbody.innerHTML = filtered.map((r, idx) => {
      const color = colorWheel[idx % colorWheel.length];
      const typeBadge = r.resident_type === 'OWNER'
        ? '<span class="status-badge owner">Owner</span>'
        : '<span class="status-badge tenant">Tenant</span>';

      const vehicleCount = r.vehicles ? r.vehicles.length : 0;

      return `
        <tr>
          <td>
            <div class="cell-user-profile">
              <div class="avatar-badge ${color}">
                ${r.full_name.charAt(0)}
              </div>
              <div>
                <div class="user-name-title">${r.full_name}</div>
                <div class="user-meta-sub">${r.email}</div>
              </div>
            </div>
          </td>
          <td><strong style="color:var(--text-primary);">${r.flat ? r.flat.flat_number : 'Unassigned'}</strong></td>
          <td>${typeBadge}</td>
          <td>
            <div>${r.phone}</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">Emerg: ${r.emergency_contact || '-'}</div>
          </td>
          <td>
            ${vehicleCount > 0
          ? `<span class="status-badge low">${vehicleCount} Vehicle${vehicleCount > 1 ? 's' : ''}</span>`
          : '<span style="color:var(--text-muted); font-size:0.75rem;">None</span>'}
          </td>
          <td>
            <span class="status-badge confirmed">Verified KYC</span>
          </td>
        </tr>
      `;
    }).join('');
  },

  // ==========================================================================
  // VIEW 4: VEHICLES
  // ==========================================================================
  renderVehicles() {
    const vehicles = State.getVehicles();
    const query = (this.searchQueries['vehicles'] || '').toLowerCase();
    const typeFilter = this.filters['vehicles_type'] || 'ALL';

    const filtered = vehicles.filter(v => {
      const matchSearch = v.registration_number.toLowerCase().includes(query) ||
        (v.resident && v.resident.full_name.toLowerCase().includes(query)) ||
        (v.flat && v.flat.flat_number.toLowerCase().includes(query)) ||
        v.parking_slot.toLowerCase().includes(query);
      const matchType = typeFilter === 'ALL' || v.vehicle_type === typeFilter;
      return matchSearch && matchType;
    });

    const tbody = document.getElementById('vehiclesTableBody');
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><h4>No vehicles match criteria</h4><p>Click 'Register Vehicle' to add one.</p></div></td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(v => {
      return `
        <tr>
          <td><strong style="color:var(--text-primary); font-family:monospace; font-size:0.95rem;">${v.registration_number}</strong></td>
          <td>
            <span class="status-badge ${v.vehicle_type.includes('EV') ? 'confirmed' : 'low'}">
              ${v.vehicle_type}
            </span>
          </td>
          <td>${v.make_model || 'Standard'}</td>
          <td><strong style="color:#0284C7;">${v.parking_slot}</strong></td>
          <td>
            <div>${v.resident ? v.resident.full_name : 'N/A'}</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">${v.flat ? 'Flat ' + v.flat.flat_number : ''}</div>
          </td>
          <td><code style="font-size:0.75rem; background:#F1F5F9; padding:2px 6px; border-radius:4px;">${v.rfid_tag || 'Active'}</code></td>
          <td>
            <span class="status-badge approved">Permit Valid</span>
          </td>
        </tr>
      `;
    }).join('');
  },

  // ==========================================================================
  // VIEW 5: MAINTENANCE BILLING
  // ==========================================================================
  renderBilling() {
    const bills = State.getMaintenanceBills();
    const query = (this.searchQueries['billing'] || '').toLowerCase();
    const statusFilter = this.filters['billing_status'] || 'ALL';

    const filtered = bills.filter(b => {
      const matchSearch = b.bill_number.toLowerCase().includes(query) ||
        (b.flat && b.flat.flat_number.toLowerCase().includes(query)) ||
        (b.resident && b.resident.full_name.toLowerCase().includes(query));
      const matchStatus = statusFilter === 'ALL' || b.status === statusFilter;
      return matchSearch && matchStatus;
    });

    const tbody = document.getElementById('billingTableBody');
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><h4>No bills found</h4><p>Run monthly procedure to generate bills.</p></div></td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(b => {
      const pending = Math.max(0, b.total_amount - (b.paid_amount || 0));
      return `
        <tr>
          <td><strong style="font-family:monospace; color:var(--text-primary);">${b.bill_number}</strong></td>
          <td>
            <strong>${b.flat ? b.flat.flat_number : 'N/A'}</strong>
            <div style="font-size:0.72rem; color:var(--text-muted);">${b.resident ? b.resident.full_name : 'Vacant'}</div>
          </td>
          <td>${this.formatDate(b.billing_month)}</td>
          <td>${this.formatINR(b.base_charge)}</td>
          <td>${b.arrears_amount > 0 ? `<span style="color:#E11D48; font-weight:600;">+${this.formatINR(b.arrears_amount)}</span>` : '₹0'}</td>
          <td><strong>${this.formatINR(b.total_amount)}</strong></td>
          <td>
            ${pending > 0
          ? `<span style="color:#D97706; font-weight:700;">${this.formatINR(pending)}</span>`
          : `<span style="color:#059669; font-weight:600;">Settled</span>`}
          </td>
          <td><span class="status-badge ${b.status.toLowerCase()}">${b.status}</span></td>
          <td>
            ${b.status !== 'PAID' ? `
              <button class="btn btn-sm btn-primary" onclick="App.openRecordPaymentModal('${b.id}')">
                Pay Bill
              </button>
            ` : `
              <button class="btn btn-sm btn-glass" onclick="App.openReceiptModalForBill('${b.id}')">
                Receipt
              </button>
            `}
          </td>
        </tr>
      `;
    }).join('');
  },

  // ==========================================================================
  // VIEW 6: PAYMENTS & RECEIPTS
  // ==========================================================================
  renderPayments() {
    const payments = State.getPayments();
    const query = (this.searchQueries['payments'] || '').toLowerCase();

    const filtered = payments.filter(p => {
      return p.receipt_number.toLowerCase().includes(query) ||
        (p.flat && p.flat.flat_number.toLowerCase().includes(query)) ||
        (p.resident && p.resident.full_name.toLowerCase().includes(query)) ||
        (p.transaction_reference && p.transaction_reference.toLowerCase().includes(query));
    });

    const tbody = document.getElementById('paymentsTableBody');
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><h4>No payment records found</h4></div></td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(p => {
      return `
        <tr>
          <td><strong style="font-family:monospace; color:var(--text-primary);">${p.receipt_number}</strong></td>
          <td>
            <strong>${p.flat ? p.flat.flat_number : 'N/A'}</strong>
            <div style="font-size:0.72rem; color:var(--text-muted);">${p.resident ? p.resident.full_name : ''}</div>
          </td>
          <td><strong style="color:#059669; font-size:0.95rem;">${this.formatINR(p.amount_paid)}</strong></td>
          <td><span class="status-badge low">${p.payment_method}</span></td>
          <td><code style="font-size:0.75rem;">${p.transaction_reference || 'N/A'}</code></td>
          <td>${this.formatDateTime(p.payment_date)}</td>
          <td>
            <button class="btn btn-sm btn-glass" onclick="App.openReceiptModal('${p.id}')">
              ${Icons.get('printer', '', 14)} Receipt
            </button>
          </td>
        </tr>
      `;
    }).join('');
  },

  // ==========================================================================
  // VIEW 7: COMPLAINTS
  // ==========================================================================
  renderComplaints() {
    const complaints = State.getComplaints();
    const query = (this.searchQueries['complaints'] || '').toLowerCase();
    const priorityFilter = this.filters['complaints_priority'] || 'ALL';
    const statusFilter = this.filters['complaints_status'] || 'ALL';

    const filtered = complaints.filter(c => {
      const matchSearch = c.ticket_number.toLowerCase().includes(query) ||
        c.title.toLowerCase().includes(query) ||
        c.category.toLowerCase().includes(query) ||
        (c.flat && c.flat.flat_number.toLowerCase().includes(query));
      const matchPriority = priorityFilter === 'ALL' || c.priority === priorityFilter;
      const matchStatus = statusFilter === 'ALL' || c.status === statusFilter;
      return matchSearch && matchPriority && matchStatus;
    });

    const tbody = document.getElementById('complaintsTableBody');
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><h4>No complaints found</h4><p>Lodge a new service ticket to get help.</p></div></td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(c => {
      return `
        <tr>
          <td><strong style="font-family:monospace; color:var(--text-primary);">${c.ticket_number}</strong></td>
          <td><span class="status-badge low">${c.category}</span></td>
          <td>
            <div style="font-weight:600; color:var(--text-primary); max-width:280px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${c.title}</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">${c.description.substring(0, 50)}...</div>
          </td>
          <td>
            <strong>${c.flat ? c.flat.flat_number : 'N/A'}</strong>
          </td>
          <td><span class="status-badge ${c.priority.toLowerCase()}">${c.priority}</span></td>
          <td><span class="status-badge ${c.status.toLowerCase()}">${c.status}</span></td>
          <td>${c.staff ? c.staff.full_name : '<span style="color:#D97706; font-style:italic;">Unassigned</span>'}</td>
          <td>
            <button class="btn btn-sm btn-glass" onclick="App.openUpdateComplaintModal('${c.id}')">
              Manage
            </button>
          </td>
        </tr>
      `;
    }).join('');
  },

  // ==========================================================================
  // VIEW 8: MAINTENANCE STAFF & SHIFTS
  // ==========================================================================
  renderStaff() {
    const staff = State.getStaff();
    const container = document.getElementById('staffGridContainer');
    if (!container) return;

    container.innerHTML = staff.map(s => {
      const shift = s.shift || { shift_name: 'GENERAL', start_time: '09:00', end_time: '18:00' };
      return `
        <div class="glass-card" style="padding:20px;">
          <div style="display:flex; align-items:center; gap:14px; margin-bottom:14px;">
            <div class="avatar-badge teal" style="width:44px; height:44px; font-size:1rem;">
              ${s.full_name.charAt(0)}
            </div>
            <div>
              <h4 style="font-size:1rem; font-weight:600; letter-spacing:-0.015em; color:var(--text-primary);">${s.full_name}</h4>
              <span class="status-badge low" style="margin-top:2px;">${s.role}</span>
            </div>
          </div>
          <div style="display:flex; flex-direction:column; gap:8px; font-size:0.8rem; margin-bottom:16px; border-top:1px solid rgba(226,232,240,0.6); padding-top:12px;">
            <div style="display:flex; justify-content:space-between;">
              <span style="color:var(--text-muted);">Phone:</span>
              <strong>${s.phone}</strong>
            </div>
            <div style="display:flex; justify-content:space-between;">
              <span style="color:var(--text-muted);">Current Shift:</span>
              <strong style="color:#4F46E5;">${shift.shift_name} (${shift.start_time} - ${shift.end_time})</strong>
            </div>
            <div style="display:flex; justify-content:space-between;">
              <span style="color:var(--text-muted);">Active Tickets:</span>
              <span class="status-badge ${s.activeTaskCount > 0 ? 'high' : 'approved'}">${s.activeTaskCount} Active</span>
            </div>
          </div>
          <button class="btn btn-sm btn-glass" style="width:100%;" onclick="App.openAssignShiftModal('${s.id}')">
            Adjust Shift Schedule
          </button>
        </div>
      `;
    }).join('');
  },

  // ==========================================================================
  // VIEW 9: VISITOR LOGS
  // ==========================================================================
  renderVisitors() {
    const visitors = State.getVisitorLogs();
    const query = (this.searchQueries['visitors'] || '').toLowerCase();
    const statusFilter = this.filters['visitors_status'] || 'ALL';

    const filtered = visitors.filter(v => {
      const matchSearch = v.visitor_name.toLowerCase().includes(query) ||
        v.phone.includes(query) ||
        v.purpose.toLowerCase().includes(query) ||
        (v.flat && v.flat.flat_number.toLowerCase().includes(query));
      const matchStatus = statusFilter === 'ALL' || v.status === statusFilter;
      return matchSearch && matchStatus;
    });

    const tbody = document.getElementById('visitorsTableBody');
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><h4>No visitor logs found</h4></div></td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(v => {
      const isOnCampus = v.status === 'APPROVED' && !v.check_out_time;

      return `
        <tr>
          <td><strong style="font-family:monospace; color:var(--text-primary);">${v.pass_number}</strong></td>
          <td>
            <strong>${v.visitor_name}</strong>
            <div style="font-size:0.72rem; color:var(--text-muted);">${v.phone}</div>
          </td>
          <td><span class="status-badge low">${v.purpose}</span></td>
          <td><strong style="color:var(--text-primary);">${v.flat ? 'Flat ' + v.flat.flat_number : 'N/A'}</strong></td>
          <td>${v.vehicle_number || '<span style="color:var(--text-muted);">Pedestrian</span>'}</td>
          <td>
            <div>In: ${this.formatDateTime(v.check_in_time)}</div>
            ${v.check_out_time ? `<div style="font-size:0.72rem; color:var(--text-muted);">Out: ${this.formatDateTime(v.check_out_time)}</div>` : ''}
          </td>
          <td>
            ${isOnCampus
          ? '<span class="status-badge approved"><span class="pulse-dot"></span> On Premises</span>'
          : `<span class="status-badge ${v.status.toLowerCase()}">${v.status}</span>`}
          </td>
          <td>
            ${isOnCampus ? `
              <button class="btn btn-sm btn-sky" onclick="App.checkOutVisitor('${v.id}')">
                Check Out
              </button>
            ` : '-'}
          </td>
        </tr>
      `;
    }).join('');
  },

  // ==========================================================================
  // VIEW 10: AMENITY BOOKINGS
  // ==========================================================================
  renderAmenities() {
    const catalog = State.data.amenities_catalog || [];
    const bookings = State.getAmenityBookings();

    // Render Amenities Showcase Cards
    const cardsContainer = document.getElementById('amenitiesCatalogCards');
    if (cardsContainer) {
      cardsContainer.innerHTML = catalog.map(am => `
        <div class="glass-card amenity-card">
          <div class="amenity-image-header ${am.class}">
            <span class="amenity-tag">${am.fee > 0 ? this.formatINR(am.fee) + ' ' + am.feeUnit : am.feeUnit}</span>
            <div style="color:#FFFFFF; text-shadow:0 2px 4px rgba(0,0,0,0.2);">
              ${Icons.get('sparkles', '', 36)}
            </div>
          </div>
          <div class="amenity-body">
            <h4 class="amenity-title">${am.name}</h4>
            <p class="amenity-desc">${am.description}</p>
            <div class="amenity-meta-list">
              <div class="amenity-meta-item">
                ${Icons.get('users', '', 14)} Max Capacity: <strong>${am.capacity} Guests</strong>
              </div>
              <div class="amenity-meta-item">
                ${Icons.get('clock', '', 14)} Hours: <strong>${am.hours}</strong>
              </div>
            </div>
            <button class="btn btn-primary" style="margin-top:auto;" onclick="App.openBookAmenityModal('${am.name}')">
              Book Facility
            </button>
          </div>
        </div>
      `).join('');
    }

    // Render Bookings Table
    const tbody = document.getElementById('amenitiesTableBody');
    if (!tbody) return;

    if (bookings.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><h4>No amenity reservations</h4></div></td></tr>`;
      return;
    }

    tbody.innerHTML = bookings.map(b => `
      <tr>
        <td><strong style="font-family:monospace;">${b.booking_code}</strong></td>
        <td><strong>${b.amenity_name}</strong></td>
        <td>
          <div>${b.resident ? b.resident.full_name : 'N/A'}</div>
          <div style="font-size:0.72rem; color:var(--text-muted);">${b.flat ? 'Flat ' + b.flat.flat_number : ''}</div>
        </td>
        <td>${this.formatDate(b.booking_date)}</td>
        <td><strong style="color:#4F46E5;">${b.start_time} - ${b.end_time}</strong></td>
        <td>${b.booking_fee > 0 ? this.formatINR(b.booking_fee) : '<span style="color:#059669; font-weight:600;">Complimentary</span>'}</td>
        <td><span class="status-badge ${b.status.toLowerCase()}">${b.status}</span></td>
      </tr>
    `).join('');
  },

  // ==========================================================================
  // VIEW 11: DBMS & SUPABASE HUB
  // ==========================================================================
  renderDBMSHub() {
    // 1. Defaulters View with dynamic threshold
    const threshold = this.defaultersThreshold || 5000;
    const thresholdInput = document.getElementById('defaulterThresholdRange');
    const thresholdDisplay = document.getElementById('defaulterThresholdDisplay');
    if (thresholdInput) thresholdInput.value = threshold;
    if (thresholdDisplay) thresholdDisplay.textContent = this.formatINR(threshold);

    const defaulters = DBMSEngine.getDefaultersView(threshold);
    const defaultersTbody = document.getElementById('defaultersTableBody');

    if (defaultersTbody) {
      if (defaulters.length === 0) {
        defaultersTbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><h4>No defaulters found above ${this.formatINR(threshold)}</h4></div></td></tr>`;
      } else {
        defaultersTbody.innerHTML = defaulters.map(d => {
          const sevLabels = {
            CRITICAL_90_PLUS: '<span class="status-badge emergency">90+ Days Overdue</span>',
            SERIOUS_60_PLUS: '<span class="status-badge high">60+ Days Overdue</span>',
            MODERATE_30_PLUS: '<span class="status-badge partial">30+ Days Overdue</span>',
            RECENT_OVERDUE: '<span class="status-badge low">Recent Overdue</span>'
          };

          return `
            <tr>
              <td><strong style="color:var(--text-primary); font-size:0.95rem;">${d.flat_number}</strong></td>
              <td>
                <div><strong>${d.resident_name}</strong></div>
                <div style="font-size:0.72rem; color:var(--text-muted);">${d.resident_phone}</div>
              </td>
              <td>${d.block_name}</td>
              <td><strong style="color:#E11D48; font-size:0.95rem;">${this.formatINR(d.total_overdue_balance)}</strong></td>
              <td><span class="status-badge low">${d.unpaid_bills_count} Unpaid</span></td>
              <td>${sevLabels[d.defaulter_severity] || d.defaulter_severity}</td>
              <td>
                <button class="btn btn-sm btn-primary" onclick="App.openRecordPaymentModalForFlat('${d.flat_id}')">
                  Record Recovery
                </button>
              </td>
            </tr>
          `;
        }).join('');
      }
    }

    // 2. Audit Transactions Log
    const audits = State.getAuditLogs();
    const auditTbody = document.getElementById('auditTableBody');
    if (auditTbody) {
      auditTbody.innerHTML = audits.map(a => `
        <tr>
          <td><strong style="font-family:monospace; font-size:0.78rem;">${a.id}</strong></td>
          <td><span class="status-badge low" style="font-weight:700;">${a.event_type}</span></td>
          <td><code>${a.performed_by}</code></td>
          <td>
            <div style="font-size:0.78rem; font-family:monospace; background:rgba(255,255,255,0.7); padding:6px 10px; border-radius:6px; border:1px solid #E2E8F0; max-width:420px; word-break:break-all;">
              ${JSON.stringify(a.details)}
            </div>
          </td>
          <td>${this.formatDateTime(a.created_at)}</td>
        </tr>
      `).join('');
    }
  },

  // ==========================================================================
  // MODAL CONTROLLERS & ACTIONS
  // ==========================================================================
  openRecordPaymentModal(billId = null) {
    const modal = document.getElementById('recordPaymentModal');
    const billSelect = document.getElementById('payBillSelect');
    const amountInput = document.getElementById('payAmountInput');
    const previewContainer = document.getElementById('payPreviewContainer');

    const bills = State.getMaintenanceBills().filter(b => b.status !== 'PAID');

    billSelect.innerHTML = bills.map(b => {
      const pending = b.total_amount - (b.paid_amount || 0);
      return `<option value="${b.id}" ${b.id === billId ? 'selected' : ''}>
        ${b.flat ? b.flat.flat_number : 'N/A'} - ${b.bill_number} (Pending: ${this.formatINR(pending)})
      </option>`;
    }).join('');

    const updatePreview = () => {
      const selectedId = billSelect.value;
      const targetBill = bills.find(b => b.id === selectedId);
      if (!targetBill) {
        previewContainer.innerHTML = '';
        return;
      }

      const total = targetBill.total_amount;
      const alreadyPaid = targetBill.paid_amount || 0;
      const currentPending = total - alreadyPaid;
      const paying = parseFloat(amountInput.value || 0);
      const remainingAfter = Math.max(0, currentPending - paying);
      const newStatus = remainingAfter <= 0 ? 'PAID' : (alreadyPaid + paying > 0 ? 'PARTIAL' : 'UNPAID');

      previewContainer.innerHTML = `
        <div class="payment-breakdown-box">
          <div class="breakdown-row"><span>Total Bill Amount:</span> <strong>${this.formatINR(total)}</strong></div>
          <div class="breakdown-row"><span>Previously Settled:</span> <strong>${this.formatINR(alreadyPaid)}</strong></div>
          <div class="breakdown-row"><span>Current Outstanding:</span> <strong style="color:#E11D48;">${this.formatINR(currentPending)}</strong></div>
          <div class="breakdown-row total">
            <span>Remaining Balance After Payment:</span> 
            <strong style="color:${remainingAfter === 0 ? '#059669' : '#D97706'};">${this.formatINR(remainingAfter)}</strong>
          </div>
          <div style="margin-top:8px; font-size:0.78rem;">
            Projected Status: <span class="status-badge ${newStatus.toLowerCase()}">${newStatus}</span>
          </div>
        </div>
      `;
    };

    billSelect.onchange = () => {
      const b = bills.find(x => x.id === billSelect.value);
      if (b) amountInput.value = b.total_amount - (b.paid_amount || 0);
      updatePreview();
    };

    amountInput.oninput = updatePreview;

    // Preset buttons
    document.querySelectorAll('[data-pay-preset]').forEach(btn => {
      btn.onclick = () => {
        const b = bills.find(x => x.id === billSelect.value);
        if (!b) return;
        const currentPending = b.total_amount - (b.paid_amount || 0);
        const preset = btn.getAttribute('data-pay-preset');

        if (preset === 'full') amountInput.value = currentPending;
        if (preset === 'half') amountInput.value = Math.round(currentPending / 2);
        if (preset === 'round') amountInput.value = Math.min(currentPending, 5000);

        updatePreview();
      };
    });

    // Default amount
    if (bills.length > 0) {
      const active = bills.find(b => b.id === (billId || bills[0].id));
      if (active) amountInput.value = active.total_amount - (active.paid_amount || 0);
    }

    updatePreview();
    modal.classList.add('active');
  },

  openRecordPaymentModalForFlat(flatId) {
    const bill = State.data.maintenance_bills.find(b => b.flat_id === flatId && b.status !== 'PAID');
    this.openRecordPaymentModal(bill ? bill.id : null);
  },

  async handleRecordPaymentSubmit(e) {
    e.preventDefault();
    const billId = document.getElementById('payBillSelect').value;
    const amount = parseFloat(document.getElementById('payAmountInput').value);
    const method = document.getElementById('payMethodSelect').value;
    const ref = document.getElementById('payRefInput').value;
    const notes = document.getElementById('payNotesInput').value;

    const bill = State.data.maintenance_bills.find(b => b.id === billId);
    if (!bill) {
      this.showToast('Target maintenance bill not found.', 'error');
      return;
    }
    if (isNaN(amount) || amount <= 0) {
      this.showToast('Payment amount must be greater than zero.', 'error');
      return;
    }
    const remaining = Math.max(0, Number(bill.total_amount || 0) - Number(bill.paid_amount || 0));
    if (bill.status === 'PAID' || amount > remaining) {
      this.showToast(`Payment exceeds remaining balance (${this.formatINR(remaining)}) on bill ${bill.bill_number}.`, 'error');
      return;
    }

    try {
      const receiptNum = `RCP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const txRef = ref || `TXN/${Date.now()}`;

      if (this.isCloudWriteEnabled()) {
        const supabasePayment = {
          receipt_number: receiptNum,
          bill_id: billId,
          flat_id: bill.flat_id,
          resident_id: bill.resident_id || null,
          amount_paid: amount,
          payment_method: method,
          transaction_reference: txRef,
          notes: notes || 'Maintenance payment'
        };
        const inserted = await SupabaseService.recordPayment(supabasePayment);
        await SupabaseService.syncFromBackend();
        const savedId = (Array.isArray(inserted) && inserted[0] && inserted[0].id) ? inserted[0].id : null;
        this.closeAllModals();
        this.showToast(`Payment of ${this.formatINR(amount)} saved to Supabase (Receipt ${receiptNum}).`, 'success');
        if (savedId) this.openReceiptModal(savedId);
        this.renderCurrentView();
        return;
      }

      const result = DBMSEngine.recordPayment({
        billId,
        amountPaid: amount,
        paymentMethod: method,
        transactionRef: txRef,
        notes
      });
      this.closeAllModals();
      this.showToast(`Payment of ${this.formatINR(amount)} recorded locally. Bill status: ${result.bill.status}.`, 'success');
      this.openReceiptModal(result.payment.id);
      this.renderCurrentView();
    } catch (err) {
      console.error('Payment submission failed:', err);
      this.showToast(`Payment failed: ${err.message || 'Unable to save payment.'}`, 'error');
    }
  },

  openReceiptModal(paymentId) {
    const payment = State.getPayments().find(p => p.id === paymentId);
    if (!payment) return;

    const modal = document.getElementById('receiptModal');
    const container = document.getElementById('receiptPrintContent');

    const bill = payment.bill;
    const resident = payment.resident;
    const flat = payment.flat;

    const blockLabel = (flat && flat.block && flat.block.name) ? ` (${flat.block.name})` : '';

    container.innerHTML = `
      <div class="receipt-paper">
        <div class="receipt-header">
          <div class="receipt-society-name">AURA HEIGHTS CO-OPERATIVE HOUSING SOCIETY LTD.</div>
          <div class="receipt-society-address">Plot 42, Sector 18, Aurora Enclave, Pune - 411057 • Regn No: BOM/HSG/2020/0912</div>
          <div class="receipt-badge-title">OFFICIAL MAINTENANCE PAYMENT RECEIPT</div>
        </div>

        <div class="receipt-meta-grid">
          <div class="receipt-meta-item">
            <label>Receipt Number</label>
            <span>${payment.receipt_number}</span>
          </div>
          <div class="receipt-meta-item">
            <label>Payment Date & Time</label>
            <span>${this.formatDateTime(payment.payment_date)}</span>
          </div>
          <div class="receipt-meta-item">
            <label>Resident Name</label>
            <span>${resident ? resident.full_name : 'Owner / Tenant'}</span>
          </div>
          <div class="receipt-meta-item">
            <label>Flat & Block</label>
            <span>Flat ${flat ? flat.flat_number : 'N/A'}${blockLabel}</span>
          </div>
        </div>

        <table class="receipt-table">
          <thead>
            <tr>
              <th>Particulars</th>
              <th>Period</th>
              <th style="text-align:right;">Amount (INR)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Regular Maintenance Charges (Base + Amenities)</td>
              <td>${bill ? this.formatDate(bill.billing_month) : 'Nov 2026'}</td>
              <td style="text-align:right;">${this.formatINR(bill ? bill.base_charge + bill.utility_sinking_fund : payment.amount_paid)}</td>
            </tr>
            ${bill && bill.arrears_amount > 0 ? `
              <tr>
                <td>Carried Forward Arrears</td>
                <td>Prior Cycles</td>
                <td style="text-align:right;">${this.formatINR(bill.arrears_amount)}</td>
              </tr>
            ` : ''}
          </tbody>
        </table>

        <div class="receipt-total-box">
          <div style="display:flex; justify-content:space-between; font-size:1.05rem; font-weight:700;">
            <span>Amount Received (Paid):</span>
            <span style="color:#059669;">${this.formatINR(payment.amount_paid)}</span>
          </div>
          <div style="display:flex; justify-content:space-between; font-size:0.8rem; color:#64748B; margin-top:4px;">
            <span>Payment Mode:</span>
            <span>${payment.payment_method} (${payment.transaction_reference})</span>
          </div>
          ${bill ? `
            <div style="display:flex; justify-content:space-between; font-size:0.8rem; color:#D97706; margin-top:4px;">
              <span>Remaining Balance:</span>
              <span>${this.formatINR(Math.max(0, bill.total_amount - bill.paid_amount))} (Status: ${bill.status})</span>
            </div>
          ` : ''}
        </div>

        <div class="receipt-stamp-area">
          <div class="seal-circle">
            AURA HEIGHTS<br>VERIFIED<br>STAMP
          </div>
          <div style="text-align:right; font-size:0.75rem; color:#64748B;">
            <p>Generated by Smart Society DBMS</p>
            <p style="margin-top:20px; font-weight:700; color:#0F172A;">Hon. Treasurer / Secretary</p>
          </div>
        </div>
      </div>
    `;

    modal.classList.add('active');
  },

  openReceiptModalForBill(billId) {
    const payment = State.getPayments().find(p => p.bill_id === billId);
    if (payment) {
      this.openReceiptModal(payment.id);
    } else {
      this.showToast('No payment record found for this bill.', 'warning');
    }
  },

  printCurrentReceipt() {
    window.print();
  },

  // Stored Procedure Trigger Modal
  openGenerateBillsModal() {
    const modal = document.getElementById('generateBillsModal');
    modal.classList.add('active');
  },

  async handleGenerateBillsSubmit(e) {
    e.preventDefault();
    const month = document.getElementById('genBillingMonth').value;
    const rate = parseFloat(document.getElementById('genRatePerSqft').value || 3.5);
    const utility = parseFloat(document.getElementById('genUtilityCharge').value || 1200);

    const billingMonthDate = `${month}-01`;

    if (this.isCloudWriteEnabled()) {
      try {
        const rpcRes = await SupabaseService.generateBills({
          p_billing_month: billingMonthDate,
          p_rate_per_sqft: rate,
          p_utility_charge: utility
        });
        await SupabaseService.syncFromBackend();
        const row = Array.isArray(rpcRes) && rpcRes[0] ? rpcRes[0] : null;
        const msg = row
          ? (row.generated_count === 0
            ? `Bills for ${month} already exist in Supabase for all occupied flats.`
            : `Generated ${row.generated_count} bills in Supabase (${this.formatINR(row.total_billed)}).`)
          : `Stored Procedure executed in Supabase! Bills synced.`;
        this.showToast(msg, row && row.generated_count === 0 ? 'info' : 'success');
        this.closeAllModals();
        this.renderCurrentView();
      } catch (sbErr) {
        console.error('Supabase billing RPC failed:', sbErr);
        this.showToast(`Billing procedure failed: ${sbErr.message || 'Permission denied or RPC error.'}`, 'error');
      }
      return;
    }

    const result = DBMSEngine.generateMonthlyBills({ billingMonth: month, ratePerSqft: rate, utilityCharge: utility });
    this.showToast(
      result.generatedCount === 0
        ? `Bills for ${month} already generated for all occupied flats.`
        : `Generated ${result.generatedCount} bills totaling ${this.formatINR(result.totalBilled)} (local).`,
      result.generatedCount === 0 ? 'info' : 'success'
    );
    this.closeAllModals();
    this.renderCurrentView();
  },

  // Lodge Complaint Modal
  openLodgeComplaintModal() {
    const modal = document.getElementById('lodgeComplaintModal');
    const flatSelect = document.getElementById('complaintFlatSelect');
    const flats = State.getFlats().filter(f => f.occupancy_status !== 'VACANT');

    flatSelect.innerHTML = flats.map(f => `
      <option value="${f.id}">${f.flat_number} (${f.resident ? f.resident.full_name : 'Resident'})</option>
    `).join('');

    modal.classList.add('active');
  },

  async handleLodgeComplaintSubmit(e) {
    e.preventDefault();
    const flatId = document.getElementById('complaintFlatSelect').value;
    const category = document.getElementById('complaintCategorySelect').value;
    const priority = document.getElementById('complaintPrioritySelect').value;
    const title = document.getElementById('complaintTitleInput').value;
    const desc = document.getElementById('complaintDescInput').value;

    const flat = State.data.flats.find(f => f.id === flatId);
    const resident = flat ? State.data.residents.find(r => r.flat_id === flat.id) : null;
    const ticketNum = `CMP-2026-${Math.floor(100 + Math.random() * 900)}`;
    const uuid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('c_' + Date.now());

    const complaintPayload = {
      ticket_number: ticketNum,
      flat_id: flatId,
      resident_id: resident ? resident.id : null,
      assigned_staff_id: null,
      category,
      title,
      description: desc,
      priority,
      status: 'OPEN',
      resolution_notes: ''
    };

    const cloudSaved = this.isCloudWriteEnabled();
    if (cloudSaved) {
      try {
        await SupabaseService.createComplaint(complaintPayload);
        await SupabaseService.syncFromBackend();
      } catch (err) {
        console.error('Supabase complaint insert failed:', err);
        this.showToast(`Could not submit complaint: ${err.message || 'Database rejected request.'}`, 'error');
        return;
      }
      this.closeAllModals();
      this.showToast(`Complaint ${complaintPayload.ticket_number} saved to Supabase!`, 'success');
      this.renderCurrentView();
      return;
    }
    complaintPayload.id = uuid;
    complaintPayload.created_at = new Date().toISOString();

    State.data.complaints.unshift(complaintPayload);
    State.save();

    this.closeAllModals();
    this.showToast(
      cloudSaved
        ? `Complaint ${complaintPayload.ticket_number} saved to Supabase!`
        : `Complaint ${complaintPayload.ticket_number} lodged and saved locally.`,
      'success'
    );
    this.renderCurrentView();
  },

  openUpdateComplaintModal(complaintId) {
    const c = State.getComplaints().find(x => x.id === complaintId);
    if (!c) return;

    const modal = document.getElementById('updateComplaintModal');
    document.getElementById('editComplaintId').value = c.id;
    document.getElementById('editComplaintTicket').textContent = c.ticket_number;
    document.getElementById('editComplaintTitle').textContent = c.title;
    document.getElementById('editComplaintStatus').value = c.status;
    document.getElementById('editComplaintNotes').value = c.resolution_notes || '';

    const staffSelect = document.getElementById('editComplaintStaff');
    staffSelect.innerHTML = '<option value="">-- Unassigned --</option>' +
      State.data.maintenance_staff.map(s => `
        <option value="${s.id}" ${s.id === c.assigned_staff_id ? 'selected' : ''}>
          ${s.full_name} (${s.role})
        </option>
      `).join('');

    modal.classList.add('active');
  },

  async handleUpdateComplaintSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('editComplaintId').value;
    const status = document.getElementById('editComplaintStatus').value;
    const staffId = document.getElementById('editComplaintStaff').value || null;
    const notes = document.getElementById('editComplaintNotes').value;

    const c = State.data.complaints.find(x => x.id === id);
    if (c) {
      const nowIso = new Date().toISOString();
      const cloudSaved = this.isCloudWriteEnabled();
      if (cloudSaved) {
        try {
          const updatePayload = {
            status,
            assigned_staff_id: staffId,
            resolution_notes: notes
          };
          await SupabaseService.updateComplaint(id, updatePayload);
          await SupabaseService.syncFromBackend();
        } catch (err) {
          console.error('Supabase complaint update failed:', err);
          this.showToast(`Could not update complaint: ${err.message || 'Permission denied.'}`, 'error');
          return;
        }
        this.closeAllModals();
        this.showToast(`Complaint ${c.ticket_number} updated to ${status} in Supabase.`, 'success');
        this.renderCurrentView();
        return;
      }

      c.status = status;
      c.assigned_staff_id = staffId;
      c.resolution_notes = notes;
      if (status === 'RESOLVED') {
        c.resolved_at = nowIso;
      }

      State.save();
      this.closeAllModals();
      this.showToast(`Complaint ${c.ticket_number} updated to ${status}${cloudSaved ? ' in Supabase' : ' locally'}.`, 'success');
      this.renderCurrentView();
    }
  },

  // Visitor Log Modals
  openLogVisitorModal() {
    const modal = document.getElementById('logVisitorModal');
    const flatSelect = document.getElementById('visitorFlatSelect');
    flatSelect.innerHTML = State.getFlats().map(f => `
      <option value="${f.id}">${f.flat_number} (${f.resident ? f.resident.full_name : 'Vacant'})</option>
    `).join('');
    modal.classList.add('active');
  },

  async handleLogVisitorSubmit(e) {
    e.preventDefault();
    const flatId = document.getElementById('visitorFlatSelect').value;
    const name = document.getElementById('visitorNameInput').value;
    const phone = document.getElementById('visitorPhoneInput').value;
    const purpose = document.getElementById('visitorPurposeSelect').value;
    const vehicle = document.getElementById('visitorVehicleInput').value;

    const flat = State.data.flats.find(f => f.id === flatId);
    const resident = flat ? State.data.residents.find(r => r.flat_id === flat.id) : null;
    const passNum = `VIS-2026-${Math.floor(100 + Math.random() * 900)}`;
    const uuid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('vl_' + Date.now());

    const visitorPayload = {
      pass_number: passNum,
      flat_id: flatId,
      resident_id: resident ? resident.id : null,
      visitor_name: name,
      phone,
      purpose,
      vehicle_number: vehicle,
      status: 'APPROVED'
    };

    const cloudSaved = this.isCloudWriteEnabled();
    if (cloudSaved) {
      try {
        await SupabaseService.createVisitor(visitorPayload);
        await SupabaseService.syncFromBackend();
      } catch (err) {
        console.error('Supabase visitor insert failed:', err);
        this.showToast(`Could not register visitor: ${err.message || 'Permission denied.'}`, 'error');
        return;
      }
      this.closeAllModals();
      this.showToast(`Visitor pass ${visitorPayload.pass_number} saved to Supabase for Flat ${flat ? flat.flat_number : ''}.`, 'success');
      this.renderCurrentView();
      return;
    }
    visitorPayload.id = uuid;
    visitorPayload.check_in_time = new Date().toISOString();
    visitorPayload.check_out_time = null;

    State.data.visitor_logs.unshift(visitorPayload);
    State.save();

    this.closeAllModals();
    this.showToast(`Visitor pass ${visitorPayload.pass_number} recorded${cloudSaved ? ' in Supabase' : ' locally'} for Flat ${flat ? flat.flat_number : ''}.`, 'success');
    this.renderCurrentView();
  },

  async checkOutVisitor(id) {
    const v = State.data.visitor_logs.find(x => x.id === id);
    if (v) {
      const nowTime = new Date().toISOString();

      const cloudSaved = this.isCloudWriteEnabled();
      if (cloudSaved) {
        try {
          await SupabaseService.checkoutVisitor(id);
          await SupabaseService.syncFromBackend();
        } catch (err) {
          console.error('Supabase visitor checkout failed:', err);
          this.showToast(`Checkout failed: ${err.message || 'Permission denied.'}`, 'error');
          return;
        }
        this.showToast(`Visitor ${v.visitor_name} checked out in Supabase.`, 'info');
        this.renderCurrentView();
        return;
      }

      v.check_out_time = nowTime;
      v.status = 'CHECKED_OUT';
      State.save();
      this.showToast(`Visitor ${v.visitor_name} checked out${cloudSaved ? ' in Supabase' : ' locally'}.`, 'info');
      this.renderCurrentView();
    }
  },

  // Amenity Booking Modals
  openBookAmenityModal(amenityName = '') {
    const modal = document.getElementById('bookAmenityModal');
    const amenitySelect = document.getElementById('bookingAmenitySelect');
    const flatSelect = document.getElementById('bookingFlatSelect');

    const catalog = State.data.amenities_catalog || [];
    amenitySelect.innerHTML = catalog.map(am => `
      <option value="${am.name}" ${am.name === amenityName ? 'selected' : ''}>
        ${am.name} (${am.fee > 0 ? this.formatINR(am.fee) : 'Free'})
      </option>
    `).join('');

    flatSelect.innerHTML = State.getFlats().filter(f => f.occupancy_status !== 'VACANT').map(f => `
      <option value="${f.id}">${f.flat_number} (${f.resident ? f.resident.full_name : 'Resident'})</option>
    `).join('');

    modal.classList.add('active');
  },

  async handleBookAmenitySubmit(e) {
    e.preventDefault();
    const amenityName = document.getElementById('bookingAmenitySelect').value;
    const flatId = document.getElementById('bookingFlatSelect').value;
    const date = document.getElementById('bookingDateInput').value;
    const startTime = document.getElementById('bookingStartInput').value;
    const endTime = document.getElementById('bookingEndInput').value;
    const guests = parseInt(document.getElementById('bookingGuestsInput').value || 1);

    // Conflict Check
    const conflict = State.data.amenity_bookings.some(b =>
      b.amenity_name === amenityName &&
      b.booking_date === date &&
      b.status === 'CONFIRMED' &&
      ((startTime >= b.start_time && startTime < b.end_time) ||
        (endTime > b.start_time && endTime <= b.end_time))
    );

    if (conflict) {
      alert(`CONFLICT: ${amenityName} is already booked on ${date} during that time window. Please pick another slot.`);
      return;
    }

    const flat = State.data.flats.find(f => f.id === flatId);
    const resident = flat ? State.data.residents.find(r => r.flat_id === flat.id) : null;
    const catalogItem = (State.data.amenities_catalog || []).find(a => a.name === amenityName);
    const fee = catalogItem ? catalogItem.fee : 0;
    const bookingCode = `BK-2026-${Math.floor(100 + Math.random() * 900)}`;
    const uuid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('ab_' + Date.now());

    const bookingPayload = {
      booking_code: bookingCode,
      amenity_name: amenityName,
      flat_id: flatId,
      resident_id: resident ? resident.id : null,
      booking_date: date,
      start_time: startTime,
      end_time: endTime,
      guest_count: guests,
      booking_fee: fee,
      status: 'CONFIRMED'
    };

    const cloudSaved = this.isCloudWriteEnabled();
    if (cloudSaved) {
      if (!bookingPayload.resident_id) {
        this.showToast('Selected flat has no linked resident profile required for booking.', 'error');
        return;
      }
      try {
        await SupabaseService.createBooking(bookingPayload);
        await SupabaseService.syncFromBackend();
      } catch (err) {
        console.error('Supabase booking insert failed:', err);
        this.showToast(`Booking failed: ${err.message || 'Database rejected request.'}`, 'error');
        return;
      }
      this.closeAllModals();
      this.showToast(`Booking ${bookingPayload.booking_code} saved to Supabase!`, 'success');
      this.renderCurrentView();
      return;
    }
    bookingPayload.id = uuid;

    State.data.amenity_bookings.unshift(bookingPayload);
    State.save();

    this.closeAllModals();
    this.showToast(`Booking ${bookingPayload.booking_code} confirmed${cloudSaved ? ' in Supabase' : ' locally'}!`, 'success');
    this.renderCurrentView();
  },

  // Add Resident Modal
  openAddResidentModal() {
    const modal = document.getElementById('addResidentModal');
    const flatSelect = document.getElementById('resFlatSelect');
    flatSelect.innerHTML = State.getFlats().map(f => `
      <option value="${f.id}">${f.flat_number} (${f.occupancy_status})</option>
    `).join('');
    modal.classList.add('active');
  },

  async handleAddResidentSubmit(e) {
    e.preventDefault();
    const flatId = document.getElementById('resFlatSelect').value;
    const name = document.getElementById('resNameInput').value;
    const email = document.getElementById('resEmailInput').value;
    const phone = document.getElementById('resPhoneInput').value;
    const emerg = document.getElementById('resEmergInput').value;
    const type = document.getElementById('resTypeSelect').value;

    const uuid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('r_' + Date.now());
    const moveInDate = new Date().toISOString().substring(0, 10);

    const residentPayload = {
      flat_id: flatId,
      full_name: name,
      email,
      phone,
      emergency_contact: emerg || null,
      resident_type: type,
      move_in_date: moveInDate,
      kyc_verified: true
    };

    const cloudSaved = this.isCloudWriteEnabled();
    const flat = State.data.flats.find(f => f.id === flatId);
    if (cloudSaved) {
      try {
        const result = await SupabaseService.createResident(residentPayload);
        await SupabaseService.syncFromBackend();
        this.closeAllModals();
        if (result && result.warning) {
          this.showToast(result.warning, 'warning');
        } else {
          this.showToast(`Resident ${name} saved to Supabase! Linked to Flat ${flat ? flat.flat_number : ''}.`, 'success');
        }
        this.renderCurrentView();
      } catch (err) {
        console.error('Supabase resident insert failed:', err);
        this.showToast(`Could not register resident: ${err.message || 'Permission denied.'}`, 'error');
      }
      return;
    }
    residentPayload.id = uuid;

    State.data.residents.unshift(residentPayload);

    // Update flat occupancy locally
    if (flat) {
      flat.occupancy_status = type === 'OWNER' ? 'OWNER_OCCUPIED' : 'TENANT_OCCUPIED';
    }

    State.save();
    this.closeAllModals();
    this.showToast(`Resident ${name} saved${cloudSaved ? ' to Supabase' : ' locally'}! Linked to Flat ${flat ? flat.flat_number : ''}.`, 'success');
    this.renderCurrentView();
  },

  // Add Vehicle Modal
  openAddVehicleModal() {
    const modal = document.getElementById('addVehicleModal');
    const resSelect = document.getElementById('vehResidentSelect');
    resSelect.innerHTML = State.getResidents().map(r => `
      <option value="${r.id}">${r.full_name} (${r.flat ? 'Flat ' + r.flat.flat_number : ''})</option>
    `).join('');
    modal.classList.add('active');
  },

  async handleAddVehicleSubmit(e) {
    e.preventDefault();
    const resId = document.getElementById('vehResidentSelect').value;
    const regNo = document.getElementById('vehRegInput').value.toUpperCase();
    const type = document.getElementById('vehTypeSelect').value;
    const makeModel = document.getElementById('vehModelInput').value;
    const slot = document.getElementById('vehSlotInput').value;

    const resident = State.data.residents.find(r => r.id === resId);
    const uuid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('v_' + Date.now());
    const rfidTag = `TAG-${Math.floor(10000 + Math.random() * 90000)}`;

    const vehiclePayload = {
      resident_id: resId,
      flat_id: resident ? resident.flat_id : null,
      registration_number: regNo,
      vehicle_type: type,
      make_model: makeModel,
      parking_slot: slot,
      rfid_tag: rfidTag
    };

    const cloudSaved = this.isCloudWriteEnabled();
    if (cloudSaved) {
      try {
        await SupabaseService.createVehicle(vehiclePayload);
        await SupabaseService.syncFromBackend();
      } catch (err) {
        console.error('Supabase vehicle insert failed:', err);
        this.showToast(`Could not register vehicle: ${err.message || 'Permission denied.'}`, 'error');
        return;
      }
      this.closeAllModals();
      this.showToast(`Vehicle ${regNo} saved to Supabase in slot ${slot}.`, 'success');
      this.renderCurrentView();
      return;
    }
    vehiclePayload.id = uuid;

    State.data.vehicles.unshift(vehiclePayload);
    State.save();
    this.closeAllModals();
    this.showToast(`Vehicle ${regNo} registered${cloudSaved ? ' in Supabase' : ' locally'} in slot ${slot}.`, 'success');
    this.renderCurrentView();
  },

  // Staff Shift Modal
  openAssignShiftModal(staffId) {
    const s = State.getStaff().find(x => x.id === staffId);
    if (!s) return;

    const modal = document.getElementById('assignShiftModal');
    document.getElementById('shiftStaffId').value = s.id;
    document.getElementById('shiftStaffName').textContent = s.full_name;
    const shift = s.shift || { shift_name: 'GENERAL', start_time: '09:00', end_time: '18:00' };
    document.getElementById('shiftNameSelect').value = shift.shift_name;
    document.getElementById('shiftStartTime').value = shift.start_time;
    document.getElementById('shiftEndTime').value = shift.end_time;

    modal.classList.add('active');
  },

  async handleAssignShiftSubmit(e) {
    e.preventDefault();
    const staffId = document.getElementById('shiftStaffId').value;
    const name = document.getElementById('shiftNameSelect').value;
    const start = document.getElementById('shiftStartTime').value;
    const end = document.getElementById('shiftEndTime').value;

    let shift = State.data.staff_shifts.find(ss => ss.staff_id === staffId);
    const hasRemoteId = shift && shift.id && !String(shift.id).startsWith('ss_');

    const cloudSaved = this.isCloudWriteEnabled();
    if (cloudSaved) {
      try {
        if (hasRemoteId) {
          await SupabaseService.updateShift(shift.id, {
            shift_name: name,
            start_time: start,
            end_time: end
          });
        } else {
          await SupabaseService.createShift({
            staff_id: staffId,
            shift_name: name,
            start_time: start,
            end_time: end
          });
        }
        await SupabaseService.syncFromBackend();
      } catch (err) {
        console.error('Supabase shift update failed:', err);
        this.showToast(`Could not update shift: ${err.message || 'Permission denied.'}`, 'error');
        return;
      }
      this.closeAllModals();
      this.showToast(`Shift updated in Supabase to ${name} (${start} - ${end}).`, 'success');
      this.renderCurrentView();
      return;
    }

    if (!shift) {
      shift = { id: 'ss_' + Date.now(), staff_id: staffId, shift_name: name, start_time: start, end_time: end };
      State.data.staff_shifts.push(shift);
    } else {
      shift.shift_name = name;
      shift.start_time = start;
      shift.end_time = end;
    }

    State.save();
    this.closeAllModals();
    this.showToast(`Shift updated${cloudSaved ? ' in Supabase' : ' locally'} to ${name} (${start} - ${end}).`, 'success');
    this.renderCurrentView();
  },

  // Supabase Settings Modal
  openSupabaseSettingsModal() {
    const modal = document.getElementById('supabaseSettingsModal');
    const cfg = SupabaseConfig.getConfig();
    document.getElementById('supabaseUrlInput').value = cfg.url;
    document.getElementById('supabaseAnonKeyInput').value = cfg.anonKey;
    const statusBox = document.getElementById('supabaseConnectionStatusBox');
    if (statusBox) statusBox.style.display = 'none';
    modal.classList.add('active');
  },

  async testSupabaseConnection() {
    const statusBox = document.getElementById('supabaseConnectionStatusBox');
    if (!statusBox) return;

    statusBox.style.display = 'block';
    statusBox.style.background = 'rgba(238, 242, 255, 0.8)';
    statusBox.style.border = '1px solid #C7D2FE';
    statusBox.style.color = '#3730A3';
    statusBox.innerHTML = 'Testing connection to Supabase cloud project...';

    const url = document.getElementById('supabaseUrlInput').value;
    const anon = document.getElementById('supabaseAnonKeyInput').value;

    try {
      SupabaseConfig.saveConfig(url, anon);
      const res = await SupabaseService.testConnection();

      if (res.tablesReady) {
        statusBox.style.background = 'rgba(209, 250, 229, 0.85)';
        statusBox.style.border = '1px solid #A7F3D0';
        statusBox.style.color = '#065F46';
        statusBox.innerHTML = `<strong>✅ Live Connected:</strong> ${res.message}`;
      } else if (res.connected) {
        statusBox.style.background = 'rgba(254, 243, 199, 0.85)';
        statusBox.style.border = '1px solid #FDE68A';
        statusBox.style.color = '#92400E';
        statusBox.innerHTML = `<strong>⚡ Project Reached:</strong> API keys verified! Tables are not yet created in PostgreSQL. Run <code>setup_complete.sql</code> in SQL Editor to populate tables and data.`;
      } else {
        statusBox.style.background = 'rgba(254, 226, 226, 0.85)';
        statusBox.style.border = '1px solid #FECACA';
        statusBox.style.color = '#991B1B';
        statusBox.innerHTML = `<strong>❌ Connection Error:</strong> ${res.message}`;
      }
      this.renderHeaderAndBadges();
    } catch (e) {
      statusBox.style.background = 'rgba(254, 226, 226, 0.85)';
      statusBox.style.border = '1px solid #FECACA';
      statusBox.style.color = '#991B1B';
      statusBox.innerHTML = `<strong>❌ Error:</strong> ${e.message}`;
    }
  },

  handleSaveSupabaseConfig(e) {
    e.preventDefault();
    const url = document.getElementById('supabaseUrlInput').value;
    const anon = document.getElementById('supabaseAnonKeyInput').value;

    try {
      SupabaseConfig.saveConfig(url, anon);
      this.closeAllModals();
      this.showToast('Supabase connection parameters saved successfully!', 'success');
      this.renderHeaderAndBadges();
    } catch (err) {
      alert(err.message);
    }
  },

  handleClearSupabaseConfig() {
    SupabaseConfig.clearConfig();
    this.closeAllModals();
    this.showToast('Cleared Supabase credentials. Reverted to Local DBMS simulation.', 'info');
    this.renderHeaderAndBadges();
  },

  closeAllModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
  },

  // Toast Notification System
  showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
      <div style="flex-shrink:0;">
        ${type === 'success' ? Icons.get('check', '', 18) : Icons.get('bell', '', 18)}
      </div>
      <div style="flex:1;">${message}</div>
    `;

    container.appendChild(toast);
    setTimeout(() => toast.classList.add('show'), 10);

    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 400);
    }, 4000);
  },

  // Filters & Search handlers
  handleSearch(entity, val) {
    this.searchQueries[entity] = val;
    this.renderActiveView();
  },

  handleFilter(key, val) {
    this.filters[key] = val;
    this.renderActiveView();
  },

  updateDefaultersThreshold(val) {
    this.defaultersThreshold = parseInt(val);
    const display = document.getElementById('defaulterThresholdDisplay');
    if (display) display.textContent = this.formatINR(this.defaultersThreshold);
    this.renderDBMSHub();
  },

  async resetDemoData() {
    if (this.isCloudWriteEnabled()) {
      try {
        await SupabaseService.syncFromBackend();
        this.renderCurrentView();
        this.showToast('Synced latest live records from Supabase PostgreSQL.', 'success');
      } catch (err) {
        this.showToast(`Sync failed: ${err.message}`, 'error');
      }
      return;
    }
    if (confirm('Reset local society data back to initial records?')) {
      State.reset();
      this.renderCurrentView();
      this.showToast('Local data reset to initial records.', 'info');
    }
  }
};

// Initialize App when DOM is loaded
window.addEventListener('DOMContentLoaded', () => {
  App.init();
});
