/**
 * Zero-Dependency Aurora Canvas Chart Renderer
 * Custom lightweight canvas visualizations inspired by aurora borealis colors.
 */

const Charts = {
  renderCollectionTrends(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const width = rect.width;
    const height = rect.height;
    const padding = { top: 30, right: 30, bottom: 40, left: 60 };

    // Aggregate real billing & payment totals by month (in ₹ Thousands)
    const bills = (typeof State !== 'undefined' && State.getMaintenanceBills) ? State.getMaintenanceBills() : [];
    const payments = (typeof State !== 'undefined' && State.getPayments) ? State.getPayments() : [];

    const billedByMonth = new Map();
    const collectedByMonth = new Map();

    bills.forEach(b => {
      if (!b.billing_month) return;
      const ym = String(b.billing_month).slice(0, 7); // YYYY-MM
      billedByMonth.set(ym, (billedByMonth.get(ym) || 0) + parseFloat(b.total_amount || 0));
      collectedByMonth.set(ym, (collectedByMonth.get(ym) || 0) + parseFloat(b.paid_amount || 0));
    });

    // Include standalone payment month totals only if bills had no paid_amount map
    if (billedByMonth.size === 0 && payments.length > 0) {
      payments.forEach(p => {
        if (!p.payment_date) return;
        const ym = String(p.payment_date).slice(0, 7);
        collectedByMonth.set(ym, (collectedByMonth.get(ym) || 0) + parseFloat(p.amount_paid || 0));
      });
    }

    const months = Array.from(new Set([...billedByMonth.keys(), ...collectedByMonth.keys()])).sort().slice(-6);

    ctx.clearRect(0, 0, width, height);

    if (months.length === 0) {
      ctx.fillStyle = '#64748B';
      ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No billing or payment records available yet', width / 2, height / 2);
      return;
    }

    const labels = months.map(ym => {
      const [y, m] = ym.split('-').map(Number);
      const d = new Date(y, (m || 1) - 1, 1);
      return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    });
    const billedData = months.map(ym => Math.round((billedByMonth.get(ym) || 0) / 1000 * 10) / 10);
    const collectedData = months.map(ym => Math.round((collectedByMonth.get(ym) || 0) / 1000 * 10) / 10);

    const allVals = [...billedData, ...collectedData];
    const rawMax = Math.max(...allVals, 10);
    const maxVal = Math.ceil((rawMax * 1.15) / 10) * 10;
    const minVal = 0;

    // Draw horizontal grid lines
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.6)';
    ctx.font = '500 11px Inter, sans-serif';
    ctx.fillStyle = '#94A3B8';
    ctx.textAlign = 'right';

    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const val = minVal + ((maxVal - minVal) / steps) * i;
      const y = height - padding.bottom - ((val - minVal) / (maxVal - minVal)) * (height - padding.top - padding.bottom);

      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(width - padding.right, y);
      ctx.stroke();

      ctx.fillText(`₹${Math.round(val)}k`, padding.left - 10, y + 4);
    }

    const getX = (index) => labels.length === 1
      ? width / 2
      : padding.left + (index / (labels.length - 1)) * (width - padding.left - padding.right);
    const getY = (val) => height - padding.bottom - ((val - minVal) / (maxVal - minVal)) * (height - padding.top - padding.bottom);

    // 1. Draw Billed Area & Line (Sky Aurora)
    const billedGradient = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
    billedGradient.addColorStop(0, 'rgba(14, 165, 233, 0.25)');
    billedGradient.addColorStop(1, 'rgba(14, 165, 233, 0.01)');

    ctx.beginPath();
    ctx.moveTo(getX(0), getY(billedData[0]));
    for (let i = 1; i < billedData.length; i++) {
      ctx.lineTo(getX(i), getY(billedData[i]));
    }
    ctx.lineTo(getX(billedData.length - 1), height - padding.bottom);
    ctx.lineTo(getX(0), height - padding.bottom);
    ctx.closePath();
    ctx.fillStyle = billedGradient;
    ctx.fill();

    // Billed Line
    ctx.beginPath();
    ctx.moveTo(getX(0), getY(billedData[0]));
    for (let i = 1; i < billedData.length; i++) {
      ctx.lineTo(getX(i), getY(billedData[i]));
    }
    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // 2. Draw Collected Area & Line (Mint Aurora)
    const collectedGradient = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
    collectedGradient.addColorStop(0, 'rgba(16, 185, 129, 0.35)');
    collectedGradient.addColorStop(1, 'rgba(16, 185, 129, 0.01)');

    ctx.beginPath();
    ctx.moveTo(getX(0), getY(collectedData[0]));
    for (let i = 1; i < collectedData.length; i++) {
      ctx.lineTo(getX(i), getY(collectedData[i]));
    }
    ctx.lineTo(getX(collectedData.length - 1), height - padding.bottom);
    ctx.lineTo(getX(0), height - padding.bottom);
    ctx.closePath();
    ctx.fillStyle = collectedGradient;
    ctx.fill();

    // Collected Line
    ctx.beginPath();
    ctx.moveTo(getX(0), getY(collectedData[0]));
    for (let i = 1; i < collectedData.length; i++) {
      ctx.lineTo(getX(i), getY(collectedData[i]));
    }
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Data points & X-axis labels
    ctx.textAlign = 'center';
    for (let i = 0; i < labels.length; i++) {
      const x = getX(i);
      const yBilled = getY(billedData[i]);
      const yCollected = getY(collectedData[i]);

      // X Label
      ctx.fillStyle = '#64748B';
      ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(labels[i], x, height - 14);

      // Points
      ctx.beginPath();
      ctx.arc(x, yBilled, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, yCollected, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  },

  renderOccupancyDonut(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const width = rect.width;
    const height = rect.height;
    const centerX = width / 2;
    const centerY = height / 2;
    const outerRadius = Math.min(centerX, centerY) - 20;
    if (outerRadius <= 0) return;
    const innerRadius = outerRadius * 0.65;

    // Flats data
    const flats = State.getFlats();
    const ownerCount = flats.filter(f => f.occupancy_status === 'OWNER_OCCUPIED').length;
    const tenantCount = flats.filter(f => f.occupancy_status === 'TENANT_OCCUPIED').length;
    const vacantCount = flats.filter(f => f.occupancy_status === 'VACANT').length;
    const total = flats.length || 1;

    const slices = [
      { label: 'Owner Occupied', count: ownerCount, color: '#6366F1' },
      { label: 'Tenant Occupied', count: tenantCount, color: '#0EA5E9' },
      { label: 'Vacant', count: vacantCount, color: '#CBD5E1' }
    ];

    ctx.clearRect(0, 0, width, height);

    let startAngle = -Math.PI / 2;

    slices.forEach(slice => {
      const sliceAngle = (slice.count / total) * (Math.PI * 2);
      ctx.beginPath();
      ctx.arc(centerX, centerY, outerRadius, startAngle, startAngle + sliceAngle);
      ctx.arc(centerX, centerY, innerRadius, startAngle + sliceAngle, startAngle, true);
      ctx.closePath();

      ctx.fillStyle = slice.color;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();

      startAngle += sliceAngle;
    });

    // Center Text
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 24px Inter, sans-serif';
    const occupancyRate = Math.round(((ownerCount + tenantCount) / total) * 100);
    ctx.fillText(`${occupancyRate}%`, centerX, centerY - 6);

    ctx.fillStyle = '#64748B';
    ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Occupied', centerX, centerY + 14);
  }
};
